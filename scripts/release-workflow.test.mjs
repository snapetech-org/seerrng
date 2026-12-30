import * as yaml from 'js-yaml';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { assertHostedRunner } from './assert-hosted-runner.mjs';
import {
  splitDiscordReleaseBody,
  verifyDiscordReleaseResponse,
} from './discord-release-notes.mjs';

const rootDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);
const require = createRequire(import.meta.url);
const workflowDirectory = path.join(rootDirectory, '.github', 'workflows');
const readWorkflow = (name) =>
  yaml.load(fs.readFileSync(path.join(workflowDirectory, name), 'utf8'));
const ghCliSetupRef = '${{ github.sha }}';
const ghCliSetupPath = './.github-actions/.github/actions/setup-gh-cli';

test('trusted image publishers and their scans do not restore shared caches', () => {
  for (const [workflowName, jobs] of [
    ['ci.yml', ['publish', 'scan-main-image']],
    ['release.yml', ['publish', 'scan-release-image']],
    ['preview.yml', ['publish']],
    ['trivy-scan.yml', ['trivy']],
    ['lumen-release.yml', ['native-image', 'manifest', 'stable-alias']],
    ['promote-container-aliases.yml', ['promote']],
  ]) {
    const workflow = readWorkflow(workflowName);
    for (const { steps = [] } of Object.values(workflow.jobs)) {
      for (const step of steps) {
        if (step.uses?.startsWith('docker/setup-buildx-action@'))
          assert.equal(step.with?.['cache-binary'], false, workflowName);
        if (step.uses?.startsWith('docker/setup-qemu-action@'))
          assert.equal(step.with?.['cache-image'], false, workflowName);
      }
    }
    for (const job of jobs) {
      const source = workflow.jobs[job];
      assert.ok(source, `${workflowName}: ${job}`);
      assert.doesNotMatch(
        JSON.stringify(source),
        /--cache-(?:from|to) type=gha|"cache-(?:from|to)"\s*:\s*"type=gha|actions\/cache(?:\/[^@]+)?@/u,
        `${workflowName}: ${job}`
      );
    }
  }
});

test('main-pinned owner PR validation keeps its checkout and cache trust boundary', () => {
  const ci = readWorkflow('ci.yml');
  assert.deepEqual(ci.permissions, { contents: 'read' });
  const dispatch = ci.jobs['dispatch-owner-pr'];
  for (const condition of [
    "github.event_name == 'pull_request_target'",
    "github.actor == 'snapetech'",
    "github.event.pull_request.user.login == 'snapetech'",
    'github.event.pull_request.head.repo.id == github.repository_id',
    "github.event.pull_request.base.ref == 'main'",
  ]) {
    assert.ok(dispatch.if.includes(condition), condition);
  }
  assert.ok(dispatch.steps.every(({ uses }) => !uses));

  for (const name of [
    'i18n-and-tooling',
    'test',
    'unit-test',
    'node-test',
    'jellyfin-plugin',
    'playwright',
  ]) {
    const job = ci.jobs[name];
    assertHostedRunner(job['runs-on'], 'ubuntu-24.04', name);
    assert.ok(job.if.includes("github.actor == 'github-actions[bot]'"), name);
    assert.doesNotMatch(JSON.stringify(job), /actions\/cache|secrets\./u, name);
    for (const { uses, with: inputs } of job.steps) {
      if (uses?.startsWith('actions/checkout@'))
        assert.equal(inputs['persist-credentials'], false, name);
      if (uses?.startsWith('actions/setup-node@'))
        assert.equal(inputs['package-manager-cache'], false, name);
      if (
        uses?.startsWith('pnpm/action-setup@') ||
        uses?.startsWith('actions/setup-dotnet@')
      )
        assert.equal(inputs?.cache ?? false, false, name);
    }
  }
});

const archiveRunner =
  "${{ inputs.recover_macos_arm64 && inputs.private_apple_archive_recovery && 'private-apple' || matrix.runner_label }}";
function normalArchives(build) {
  const expression = build.strategy.matrix.include;
  const matrices = Array.from(
    expression.matchAll(/'(\[[^']+\])'/gu),
    ([, json]) => JSON.parse(json)
  );
  assert.equal(matrices.length, 3);
  assert.match(expression, /inputs\.recover_macos_arm64 &&/u);
  assert.deepEqual(
    matrices
      .slice(0, 2)
      .map((rows) =>
        rows.map(({ os, arch, runner_label }) => [os, arch, runner_label])
      ),
    [[['macos', 'arm64', 'macos-15']], [['macos', 'arm64', 'macos-26']]]
  );
  return matrices[2];
}

test('release workflows use GitHub-hosted runners, including Windows packaging', () => {
  for (const workflowName of ['release.yml', 'release-assets.yml']) {
    const source = fs.readFileSync(
      path.join(workflowDirectory, workflowName),
      'utf8'
    );
    assert.match(source, /^# ng-runner-policy: github-hosted-primary-v1$/mu);
    assert.doesNotMatch(
      source,
      /self-hosted|packer-windows|private-apple-builds/u
    );
  }
  const assets = readWorkflow('release-assets.yml');
  assert.equal(assets.jobs.build['runs-on'], archiveRunner);
  const chocolatey = readWorkflow('release-chocolatey.yml');
  assert.equal(
    chocolatey.jobs['publish-chocolatey']['runs-on'],
    'windows-2025'
  );
  assert.match(
    fs.readFileSync(
      path.join(workflowDirectory, 'release-chocolatey.yml'),
      'utf8'
    ),
    /^# ng-runner-policy: github-hosted-primary-v1$/mu
  );
});

test('Lumen release uses available capacity without a duplicate release trigger', () => {
  const publisher = readWorkflow('lumen-release.yml');
  assert.deepEqual(Object.keys(publisher.on).sort(), [
    'workflow_call',
    'workflow_dispatch',
  ]);
  assert.equal(
    publisher.jobs.validate.if,
    "github.repository == 'snapetech-org/seerrng' && github.ref == 'refs/heads/main'"
  );

  for (const jobName of ['validate', 'manifest', 'stable-alias']) {
    const runner = publisher.jobs[jobName]['runs-on'];
    assert.match(runner, /NG_JIT_READY/u, jobName);
    assert.match(runner, /NG_PAID_LINUX_READY/u, jobName);
    assert.match(runner, /NG_PAID_LINUX_LABEL/u, jobName);
    assert.match(runner, /ubuntu-24\.04/u, jobName);
  }

  for (const job of Object.values(publisher.jobs)) {
    const selector = job['runs-on'];
    assert.match(selector, /NG_LUMEN_JIT_RESERVATION == format/u);
    assert.match(selector, /NG_LUMEN_PAID_RESERVATION == format/u);
    assert.ok(
      selector.includes(
        'github.workflow, github.run_number, github.run_attempt, github.sha, inputs.tag, vars.NG_PAID_LINUX_LABEL'
      )
    );
  }

  const nativeImage = publisher.jobs['native-image'];
  assert.deepEqual(
    nativeImage.strategy.matrix.include.map(({ arch }) => arch),
    ['amd64', 'arm64']
  );
  assert.equal(
    nativeImage['runs-on'].includes(
      "matrix.arch == 'arm64' && 'ubuntu-24.04-arm'"
    ),
    true
  );
  assert.match(nativeImage['runs-on'], /NG_JIT_READY/u);
  assert.match(nativeImage['runs-on'], /NG_PAID_LINUX_READY/u);
  assert.match(nativeImage['runs-on'], /ubuntu-24\.04/u);
});

test('every release job that calls GitHub CLI installs the pinned CLI first', () => {
  const release = readWorkflow('release.yml');
  const ghJobs = Object.entries(release.jobs).filter(([, job]) =>
    (job.steps ?? []).some((step) =>
      /\bgh\s+(?:api|attestation|release|workflow)\b|latest-published-release-tag\.sh/u.test(
        step.run ?? ''
      )
    )
  );

  assert.ok(ghJobs.length > 0, 'release workflow should exercise GitHub CLI');
  for (const [jobName, job] of ghJobs) {
    const setupIndex = job.steps.findIndex((step) =>
      [ghCliSetupPath, './.github/actions/setup-gh-cli'].includes(step.uses)
    );
    const checkoutIndex = job.steps.findIndex(
      (step) =>
        step.uses ===
          'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1' &&
        step.with?.repository === 'snapetech-org/seerrng' &&
        step.with?.ref === ghCliSetupRef &&
        [undefined, '.github-actions'].includes(step.with?.path) &&
        step.with?.['sparse-checkout']
          ?.split(/\s+/)
          .some(
            (path) =>
              path === '.github/actions' ||
              path === '.github/actions/setup-gh-cli'
          ) &&
        step.with?.['sparse-checkout-cone-mode'] === false
    );
    const commandIndex = job.steps.findIndex((step) =>
      /\bgh\s+(?:api|attestation|release|workflow)\b|latest-published-release-tag\.sh/u.test(
        step.run ?? ''
      )
    );

    assert.ok(
      checkoutIndex >= 0 &&
        checkoutIndex < setupIndex &&
        setupIndex < commandIndex,
      `${jobName} must check out and install the pinned GitHub CLI before using it`
    );
  }
});

test('release assets build while image verification runs, then package channels wait for both', () => {
  const release = readWorkflow('release.yml');
  const assetBuild = release.jobs['build-release-assets'];
  const packageDispatch = release.jobs['dispatch-package-channels'];
  const chocolateyDispatch = release.jobs['dispatch-chocolatey'];
  const publishRelease = release.jobs['publish-release'];
  const dispatchScript = packageDispatch.steps.find(
    (step) => step.name === 'Dispatch package workflows'
  ).run;
  const chocolateyDispatchScript = chocolateyDispatch.steps.find(
    (step) => step.name === 'Dispatch Chocolatey package workflow'
  ).run;

  assert.match(
    dispatchScript,
    /dispatched_run_ids\["\$workflow"\]=.*actions\/runs/u,
    'package dispatch must capture the run URL returned by GitHub CLI'
  );
  assert.match(
    dispatchScript,
    /gh api "repos\/\$REPO\/actions\/runs\/\$run_id"[\s\S]*\.path == \$workflow_path/u,
    'captured run IDs must be checked against the requested workflow before waiting'
  );

  assert.equal(
    release.on.workflow_dispatch.inputs.reuse_package_workflow_runs.default,
    '{}'
  );
  assert.equal(
    release.on.workflow_dispatch.inputs.skip_launchpad_dispatch.default,
    false
  );
  assert.equal(
    packageDispatch.steps[0].uses,
    'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1'
  );
  assert.equal(assetBuild.uses, './.github/workflows/release-assets.yml');
  assert.deepEqual(assetBuild.needs, [
    'validate-main-tag',
    'create-draft-release',
  ]);
  assert.equal(assetBuild.needs.includes('verify'), false);
  assert.equal(assetBuild.with.tag, '${{ inputs.tag || github.ref_name }}');
  assert.equal(assetBuild.permissions.actions, 'read');
  assert.deepEqual(assetBuild.secrets, {
    ANDROID_KEYSTORE_BASE64: '${{ secrets.ANDROID_KEYSTORE_BASE64 }}',
    ANDROID_KEYSTORE_PASSWORD: '${{ secrets.ANDROID_KEYSTORE_PASSWORD }}',
    ANDROID_KEY_ALIAS: '${{ secrets.ANDROID_KEY_ALIAS }}',
    ANDROID_KEY_PASSWORD: '${{ secrets.ANDROID_KEY_PASSWORD }}',
    IOS_DISTRIBUTION_CERTIFICATE_BASE64:
      '${{ secrets.IOS_DISTRIBUTION_CERTIFICATE_BASE64 }}',
    IOS_DISTRIBUTION_CERTIFICATE_PASSWORD:
      '${{ secrets.IOS_DISTRIBUTION_CERTIFICATE_PASSWORD }}',
    IOS_TEAM_ID: '${{ secrets.IOS_TEAM_ID }}',
    IOS_ADHOC_PROVISIONING_PROFILE_BASE64:
      '${{ secrets.IOS_ADHOC_PROVISIONING_PROFILE_BASE64 }}',
    IOS_APPSTORE_PROVISIONING_PROFILE_BASE64:
      '${{ secrets.IOS_APPSTORE_PROVISIONING_PROFILE_BASE64 }}',
  });
  assert.deepEqual(packageDispatch.needs, [
    'validate-main-tag',
    'verify',
    'build-release-assets',
  ]);
  assert.equal(packageDispatch['timeout-minutes'], 360);
  assert.match(dispatchScript, /--ref main/u);
  assert.match(dispatchScript, /release-linux-packages\.yml/u);
  assert.match(
    dispatchScript,
    /required_workflows=\([\s\S]*release-copr\.yml/u
  );
  assert.match(
    dispatchScript,
    /optional_workflows=\([\s\S]*release-snap\.yml/u
  );
  assert.match(dispatchScript, /-f action_tag=release/u);
  assert.match(dispatchScript, /-f runner_pool_tag=public/u);
  assert.match(chocolateyDispatchScript, /release-chocolatey\.yml/u);
  assert.match(chocolateyDispatchScript, /--ref main/u);
  assert.match(chocolateyDispatchScript, /-f action_tag=release/u);
  assert.match(chocolateyDispatchScript, /-f runner_pool_tag=public/u);
  assert.doesNotMatch(
    dispatchScript.match(/required_workflows=\(([\s\S]*?)\)/u)?.[1] ?? '',
    /release-ppa\.yml/u,
    'Launchpad publication must not gate the public release'
  );
  assert.doesNotMatch(
    dispatchScript,
    /release-ppa\.yml/u,
    'Launchpad must not start until after the announcement attempt'
  );
  assert.match(dispatchScript, /watch-github-run\.mjs/u);
  assert.match(dispatchScript, /REUSE_PACKAGE_WORKFLOW_RUNS/u);
  assert.match(
    dispatchScript,
    /repos\/\$REPO\/actions\/runs\/\$reused_run_id/u,
    'reused package runs must be fetched from this repository'
  );
  assert.match(
    dispatchScript,
    /\.status == "completed" and[\s\S]*\.conclusion == "success"/u,
    'only successful completed package runs may be reused'
  );
  assert.match(
    dispatchScript,
    /\$\(NF-1\) == "RELEASE_TAG:" && \$NF == tag/u,
    'reused package runs must prove they built the requested release tag'
  );
  assert.match(
    dispatchScript,
    /Skipping optional Snap workflow during release recovery/u
  );
  assert.match(
    dispatchScript,
    /\$REUSE_PACKAGE_WORKFLOW_RUNS" != '\{\}'/u,
    'package workflow reuse must not dispatch duplicate optional Snap builds'
  );
  assert.match(
    dispatchScript,
    /node scripts\/watch-github-run\.mjs[\s\S]*\) &/u,
    'required package channels must be monitored concurrently'
  );
  assert.match(
    dispatchScript,
    /Optional package workflow .*could not be dispatched; continuing/u
  );
  assert.match(
    dispatchScript,
    /Skipping stable package channels for pre-release/u
  );
  assert.match(
    packageDispatch.if,
    /needs\.build-release-assets\.result == 'success'/u,
    'recovery must wait for every required release asset before starting package builds'
  );
  assert.match(
    packageDispatch.if,
    /inputs\.reuse_from_run_id != '' &&\s*inputs\.announce_security_correction != true &&\s*needs\.build-release-assets\.result == 'success'/u,
    'every artifact-recovery path must require a successful complete asset build before package dispatch'
  );
  const inventoryScript = packageDispatch.steps.find(
    (step) => step.name === 'Verify release package assets'
  ).run;
  assert.match(
    inventoryScript,
    /gh release view .*--json assets/u,
    'package inventory must inspect draft releases through the GitHub CLI'
  );
  assert.deepEqual(publishRelease.needs, [
    'validate-main-tag',
    'create-draft-release',
    'verify',
    'build-release-assets',
    'dispatch-package-channels',
  ]);
  const launchpadDispatch = release.jobs['dispatch-launchpad-ppa'];
  assert.deepEqual(launchpadDispatch.needs, [
    'validate-main-tag',
    'publish-release',
    'announce-discord',
  ]);
  assert.match(launchpadDispatch.if, /!cancelled\(\)/u);
  assert.match(
    launchpadDispatch.if,
    /needs\.publish-release\.result == 'success'/u
  );
  const launchpadStep = launchpadDispatch.steps.find(
    (step) => step.name === 'Dispatch Launchpad PPA'
  );
  assert.match(launchpadStep.run, /release-ppa\.yml/u);
  assert.match(launchpadStep.run, /-f action_tag=release/u);
  assert.match(launchpadStep.run, /-f runner_pool_tag=public/u);
  assert.match(launchpadStep.run, /SKIP_LAUNCHPAD_DISPATCH/u);
  assert.match(
    launchpadStep.run,
    /could not be dispatched for the already-published release/u
  );
  assert.equal(
    release.jobs['announce-discord'].needs.includes('publish-release'),
    true
  );
  assert.match(
    release.jobs['announce-discord'].if,
    /needs\.validate-main-tag\.outputs\.announce_discord_required == 'true'/u,
    'recovery must send the announcement when the prior release run never sent it'
  );
  assert.equal(release.jobs['announce-discord'].permissions.actions, 'read');
  const releaseBodyDownload = release.jobs['announce-discord'].steps.find(
    (step) => step.name === 'Download generated release body'
  );
  assert.equal(
    releaseBodyDownload.with['run-id'],
    '${{ inputs.reuse_from_run_id || github.run_id }}',
    'recovery announcements must use the notes artifact from the original release run'
  );
  const discordStep = release.jobs['announce-discord'].steps.find(
    (step) => step.name === 'Send Discord announcement'
  );
  assert.equal(discordStep.if, undefined);
  assert.match(
    discordStep.run,
    /DISCORD_RELEASE_WEBHOOK is required to complete a release/u
  );
  assert.match(
    discordStep.run,
    /\| python3 scripts\/discord_release_route\.py/u,
    'Discord delivery must fail the announcement job when the sender fails'
  );
});

test('standalone archive recovery builds only macOS ARM64 and leaves publication to the release workflow', () => {
  const release = readWorkflow('release.yml');
  const assets = readWorkflow('release-assets.yml');
  for (const jobName of [
    'changelog',
    'create-draft-release',
    'publish',
    'scan-release-image',
    'sign',
    'build-release-assets',
    'dispatch-chocolatey',
    'announce-discord',
  ]) {
    assert.match(
      release.jobs[jobName].if,
      /github\.event_name == 'push'/u,
      `${jobName} must only run for the pushed-tag release`
    );
  }
  assert.equal(assets.on.workflow_dispatch.inputs.tag.required, true);
  const standaloneMatrix = assets.jobs.build.strategy.matrix.include.match(
    /github\.workflow == 'Build Release Assets' &&\s*'([^']+)'/
  );
  assert.ok(standaloneMatrix);
  assert.deepEqual(
    JSON.parse(standaloneMatrix[1]).map(({ os, arch }) => [os, arch]),
    [['macos', 'arm64']]
  );
  for (const job of [
    'build-android',
    'build-ios',
    'build-jellyfin-plugin',
    'publish',
  ]) {
    assert.match(
      assets.jobs[job].if,
      /github\.workflow != 'Build Release Assets'/u
    );
  }
  assert.match(
    release.jobs['dispatch-package-channels'].if,
    /inputs\.reuse_from_run_id != ''/u
  );
  assert.match(
    release.jobs['publish-release'].if,
    /inputs\.reuse_from_run_id != ''/u
  );
});

test('container workflows use the canonical lowercase GitHub Container Registry path', () => {
  const expectedImage = 'ghcr.io/snapetech-org/seerrng';
  for (const name of [
    'ci.yml',
    'helm.yml',
    'preview.yml',
    'release.yml',
    'trivy-scan.yml',
  ]) {
    const source = fs.readFileSync(path.join(workflowDirectory, name), 'utf8');
    assert.equal(readWorkflow(name).env.GHCR_IMAGE, expectedImage, name);
    assert.doesNotMatch(
      source,
      /ghcr\.io\/\$\{GITHUB_REPOSITORY\}|ghcr\.io\/\$\{\{ github\.repository \}\}/u,
      `${name} must not interpolate the case-sensitive GitHub repository name into an OCI image reference`
    );
  }
  const release = readWorkflow('release.yml');
  const digestResolver = release.jobs.publish.steps.find(
    (step) => step.name === 'Resolve manifest digest'
  );
  assert.match(digestResolver.run, /image="\$\{GHCR_IMAGE\}:\$\{VERSION\}"/u);
});

test('release retries only transient GitHub OIDC token failures for SBOM attestations', () => {
  const sign = readWorkflow('release.yml').jobs.sign;
  const attestation = sign.steps.find(
    (step) => step.name === 'Generate and attest per-platform SBOMs'
  );

  assert.ok(attestation);
  assert.match(attestation.run, /attest_with_retry\(\)/u);
  assert.match(attestation.run, /for attempt in 1 2 3/u);
  assert.match(
    attestation.run,
    /retrieving ID token\|fetching ambient OIDC credentials/u
  );
  assert.match(attestation.run, /return "\$status"/u);
});

test('AppImage pins its builder, uses the current launcher, and loads its bundled WASM compiler', () => {
  const workflow = readWorkflow('release-linux-packages.yml');
  const job = workflow.jobs.appimage;
  const launcherCheckout = job.steps.find(
    (step) => step.name === 'Checkout AppImage launcher files from main'
  );
  const build = job.steps.find((step) => step.name === 'Build AppImage');
  const smoke = job.steps.find((step) => step.name === 'Smoke-test AppImage');
  const appRun = fs.readFileSync(
    path.join(rootDirectory, 'packaging', 'appimage', 'AppRun'),
    'utf8'
  );
  const nextSwc = fs.readFileSync(
    require.resolve('next/dist/build/swc'),
    'utf8'
  );
  const applicationPackage = JSON.parse(
    fs.readFileSync(path.join(rootDirectory, 'package.json'), 'utf8')
  );
  const desktop = fs.readFileSync(
    path.join(rootDirectory, 'packaging', 'appimage', 'seerrng.desktop'),
    'utf8'
  );

  assert.equal(launcherCheckout.with.ref, 'main');
  assert.equal(launcherCheckout.with.path, 'appimage-packaging');
  assert.match(
    build.run,
    /appimagetool_url='https:\/\/github\.com\/AppImage\/appimagetool\/releases\/download\/1\.9\.1\/appimagetool-x86_64\.AppImage'/u,
    'AppImage must use a versioned appimagetool release instead of the mutable continuous asset'
  );
  assert.match(
    build.run,
    /ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0/u,
    'AppImage must verify the upstream appimagetool release digest'
  );
  assert.match(build.run, /@next\/swc-linux-x64-gnu/u);
  assert.ok(
    build.run.includes(`${applicationPackage.dependencies.next})`),
    'AppImage must pin its WASM compiler to the app’s Next.js version'
  );
  assert.match(build.run, /@next\/swc-wasm-nodejs/u);
  assert.match(
    build.run,
    /16\.4\.3\)[\s\S]*swc_wasm_integrity='sha512-vJl7V950RQTY8OqK6\/0pD3F5NbyeefYVxpa\/6u\/Y98eZ6lK7\/eUK8b4g\+EzIUBytWic8fL4MkDuK4DYDf9Wh0A=='/u,
    'AppImage must verify the official Next.js 16.4.3 WASM compiler tarball'
  );
  assert.match(
    build.run,
    /require\(require\('node:path'\)\.resolve\(process\.argv\[1\]\)\)/u,
    'AppImage must resolve the extracted Next.js package.json as a filesystem path'
  );
  assert.match(
    build.run,
    /next_directory="\$app_dir\/node_modules\/next"[\s\S]*swc_wasm_directory="\$next_directory\/wasm\/@next\/swc-wasm-nodejs"/u
  );
  assert.match(
    build.run,
    /sha512-Qbh5QIWcyzZfp\+neSFDxSaS0PjyCv7NUVipXcOaEp0\+bCAynyGAoGnZirESQyPwpn\/VXBncpZCVa0cnD\+EWDmQ==/u
  );
  assert.match(
    build.run,
    /manylinux_2_28_x86_64@sha256:[a-f0-9]{64}/u,
    'AppImage native modules must be rebuilt in the pinned glibc 2.28 environment'
  );
  assert.match(
    build.run,
    /sqlite_package_dir="\$\(node -p[\s\S]*require\.resolve\('better-sqlite3\/package\.json',[\s\S]*paths: \[process\.argv\[1\]\][\s\S]*\)" "\$app_dir"\)/u,
    'AppImage must resolve the installed SQLite package instead of hard-coding a pnpm store version'
  );
  assert.match(
    build.run,
    /sqlite_package_version[\s\S]*expected_sqlite_version[\s\S]*if \[\[ "\$sqlite_package_version" != "\$expected_sqlite_version" \]\]/u,
    'AppImage must verify its installed SQLite package matches the release source'
  );
  assert.match(
    build.run,
    /node_addon_api_dir="\$\(node -p[\s\S]*require\.resolve\('node-addon-api\/package\.json',[\s\S]*paths: \[process\.argv\[1\]\][\s\S]*\)" "\$sqlite_package_dir"\)[\s\S]*\[\[ "\$sqlite_package_dir" == \/\* && -f "\$sqlite_package_dir\/binding\.gyp" \]\][\s\S]*\[\[ "\$node_addon_api_dir" == \/\* && -f "\$node_addon_api_dir\/package\.json" \]\][\s\S]*--volume "\$sqlite_package_dir:\/sqlite-package"[\s\S]*--volume "\$node_addon_api_dir:\/node_modules\/node-addon-api:ro"[\s\S]*--workdir '\/sqlite-package'[\s\S]*export NODE_PATH=\/node_modules/u,
    'AppImage must validate and mount better-sqlite3 and its node-addon-api build dependency'
  );
  assert.match(
    build.run,
    /node-gyp rebuild --release --force_build=1 --nodedir=\/node-runtime/u,
    'AppImage must compile better-sqlite3 from source for its Node runtime'
  );
  assert.match(
    build.run,
    /npm install --global --prefix \/tmp\/node-tooling/u,
    'AppImage must keep node-gyp installation outside its read-only Node runtime mount'
  );
  assert.match(
    build.run,
    /install -m 0644 build\/Release\/better_sqlite3\.node prebuilds\/linux-x64\.node/u,
    'AppImage must replace the incompatible upstream x64 SQLite prebuild'
  );
  assert.ok(
    build.run.includes("sed -n 's/^[[:space:]]*Machine:[[:space:]]*//p'"),
    'AppImage compatibility checks must ignore ELF binaries for other architectures'
  );
  assert.match(build.run, /dpkg --compare-versions[\s\S]*gt 2\.29/u);
  assert.match(smoke.run, /--appimage-extract-and-run/u);
  assert.match(smoke.run, /api\/v1\/settings\/public/u);
  assert.match(appRun, /xdg-open[\s\S]*127\.0\.0\.1/mu);
  assert.match(appRun, /^export NEXT_TEST_WASM=1$/mu);
  assert.match(
    appRun,
    /^export NEXT_TEST_WASM_DIR="\$APP_DIR\/node_modules\/next\/wasm\/@next\/swc-wasm-nodejs"$/mu
  );
  assert.match(nextSwc, /NEXT_TEST_WASM_DIR/u);
  assert.match(nextSwc, /NEXT_TEST_WASM/u);
  assert.match(desktop, /^Exec=AppRun$/mu);
  assert.match(desktop, /^Terminal=false$/mu);
});

test('release asset publication can download artifacts from the same run', () => {
  const assets = readWorkflow('release-assets.yml');

  assert.equal(assets.jobs.publish.permissions.actions, 'read');
});

test('package workflows build the requested tag and reject tags outside main', () => {
  for (const workflowName of [
    'release-linux-packages.yml',
    'release-flatpak.yml',
    'release-ppa.yml',
    'release-copr.yml',
  ]) {
    const workflowText = fs.readFileSync(
      path.join(workflowDirectory, workflowName),
      'utf8'
    );
    assert.match(
      workflowText,
      /ref: \$\{\{ (?:github\.event\.inputs|steps\.version\.outputs)\.tag(?: \}\})?/u
    );
    assert.match(
      workflowText,
      /ensure-release-tag-on-main\.sh/u,
      `${workflowName} must verify tag ancestry before publishing`
    );
  }
});

test('Chocolatey packages only verified Windows release archives', () => {
  const workflow = readWorkflow('release-chocolatey.yml');
  const job = workflow.jobs['publish-chocolatey'];
  const steps = job.steps.map((step) => step.run ?? '').join('\n');
  const credentialStep = job.steps.find(
    (step) => step.name === 'Require Chocolatey publisher credential'
  );
  const submitStep = job.steps.find(
    (step) => step.name === 'Submit package to Chocolatey Community Repository'
  );

  assert.equal(
    workflow['run-name'],
    "${{ format('action:{0}:pool:{1}:tag:{2}', inputs.action_tag, inputs.runner_pool_tag, inputs.tag) }}"
  );
  assert.equal(workflow.on.workflow_dispatch.inputs.tag.required, true);
  assert.equal(
    workflow.on.workflow_dispatch.inputs.resubmit_existing.default,
    false
  );
  assert.equal(
    workflow.on.workflow_dispatch.inputs.resubmit_existing.type,
    'boolean'
  );
  assert.deepEqual(workflow.on.workflow_dispatch.inputs.action_tag.options, [
    'release',
  ]);
  assert.deepEqual(
    workflow.on.workflow_dispatch.inputs.runner_pool_tag.options,
    ['public']
  );
  assert.equal(
    job.if,
    "github.ref == 'refs/heads/main' && inputs.action_tag == 'release' && inputs.runner_pool_tag == 'public'"
  );
  assert.equal(job['runs-on'], 'windows-2025');
  assert.ok(credentialStep);
  assert.match(credentialStep.run, /\[guid\]::TryParse/iu);
  assert.ok(submitStep);
  assert.match(submitStep.run, /ToString\('D'\)/u);
  assert.match(submitStep.run, /--api-key \$apiKey/u);
  assert.match(
    steps,
    /merge-base --is-ancestor \$tagCommit refs\/remotes\/origin\/main/u
  );
  const packageBuilder = fs.readFileSync(
    path.join(rootDirectory, 'packaging', 'chocolatey', 'Build-Package.ps1'),
    'utf8'
  );
  assert.match(packageBuilder, /\$packageBytes -gt 200000000/u);
  assert.match(packageBuilder, /Community Repository limit/u);
  assert.doesNotMatch(steps, /190000000/u);
  const checkout = job.steps.find((step) =>
    step.uses?.startsWith('actions/checkout@')
  );
  assert.equal(checkout.with.ref, '${{ github.workflow_sha }}');
  assert.match(steps, /git rev-parse --verify "\$\(\$env:TAG\)\^\{commit\}"/u);
  assert.match(steps, /Get-FileHash[\s\S]*SHA-256 mismatch/u);
  assert.match(steps, /CHOCOLATEY_API_KEY/u);
  assert.match(steps, /choco push/u);
  assert.match(submitStep.run, /RESUBMIT_EXISTING -eq 'true'/u);
  assert.match(submitStep.run, /--force/u);
});

test('Launchpad retries for the same release tag are serialized', () => {
  const ppa = readWorkflow('release-ppa.yml');

  assert.equal(
    ppa.concurrency.group,
    'release-ppa-${{ inputs.tag || github.ref_name }}'
  );
  assert.equal(ppa.concurrency['cancel-in-progress'], false);
  assert.equal(ppa.jobs['publish-ppa']['timeout-minutes'], 360);
});

test('release asset uploaders preserve the draft until the final publish gate', () => {
  for (const workflowName of [
    'release-assets.yml',
    'release-linux-packages.yml',
    'release-flatpak.yml',
  ]) {
    const workflowText = fs.readFileSync(
      path.join(workflowDirectory, workflowName),
      'utf8'
    );
    assert.match(
      workflowText,
      /softprops\/action-gh-release@[\s\S]*?draft: true/u
    );
  }
});

test('GitHub container vulnerability scans use an available pinned Trivy release', () => {
  for (const workflowName of ['ci.yml', 'trivy-scan.yml', 'release.yml']) {
    const workflowText = fs.readFileSync(
      path.join(workflowDirectory, workflowName),
      'utf8'
    );
    assert.match(workflowText, /uses: \.\/\.github\/actions\/setup-trivy/u);
    assert.match(
      fs.readFileSync(
        path.join(workflowDirectory, '../actions/setup-trivy/action.yml'),
        'utf8'
      ),
      /default: v0\.76\.2/u
    );
    assert.doesNotMatch(workflowText, /version: 0\.58\.2/u);
    assert.match(workflowText, /--exit-code 1/u);
    assert.match(
      workflowText,
      workflowName === 'trivy-scan.yml'
        ? /--severity MEDIUM,HIGH,CRITICAL/u
        : /--severity HIGH,CRITICAL/u
    );
    assert.match(workflowText, /--ignore-unfixed/u);
  }
});

test('Jellyfin CI tests incomplete startup responses before the live smoke test', () => {
  const ci = readWorkflow('ci.yml');
  const plugin = ci.jobs['jellyfin-plugin'];
  const dotnetSetup = plugin.steps.find(
    (step) => step.name === 'Set up .NET SDK'
  );
  const startupRetryTest = plugin.steps.find(
    (step) => step.name === 'Test Jellyfin smoke-test startup retries'
  );
  const liveSmokeTest = plugin.steps.find(
    (step) => step.name === 'Smoke test plugin in Jellyfin 10.11.11'
  );

  assert.equal(
    dotnetSetup?.env?.DOTNET_INSTALL_DIR,
    '${{ runner.temp }}/dotnet'
  );
  assert.ok(startupRetryTest);
  assert.ok(liveSmokeTest);
  assert.equal(startupRetryTest.if, undefined);
  assert.match(
    startupRetryTest.run,
    /python3 -m unittest discover -s integrations\/jellyfin-plugin\/tests/u
  );
  assert.ok(
    plugin.steps.indexOf(startupRetryTest) <
      plugin.steps.indexOf(liveSmokeTest),
    'the startup-response regression test must run before the Jellyfin container smoke test'
  );
});

test('all .NET setup steps install to a runner-writable directory', () => {
  const setupSteps = ['ci.yml', 'release-assets.yml'].flatMap((workflowName) =>
    Object.values(readWorkflow(workflowName).jobs).flatMap((job) =>
      (job.steps ?? []).filter((step) =>
        step.uses?.startsWith('actions/setup-dotnet@')
      )
    )
  );

  assert.equal(setupSteps.length, 2);
  for (const step of setupSteps) {
    assert.equal(step.env?.DOTNET_INSTALL_DIR, '${{ runner.temp }}/dotnet');
  }
});

test('multi-architecture publishers perform the real build once and verify the index', () => {
  const ci = readWorkflow('ci.yml');
  const preview = readWorkflow('preview.yml');
  const release = readWorkflow('release.yml');
  const aliasPromotion = readWorkflow('promote-container-aliases.yml');

  assert.equal(ci.jobs.build, undefined);
  assert.match(ci.jobs.publish.if, /github\.ref == 'refs\/heads\/main'/u);
  assert.match(ci.jobs.publish.if, /inputs\.action == 'publish-image'/u);
  assert.match(ci.jobs.publish.if, /inputs\.runner_pool == 'public'/u);
  assert.equal(ci.jobs.publish['runs-on'], 'ubuntu-24.04');
  assert.deepEqual(ci.jobs.publish.needs, [
    'release-notes',
    'i18n-and-tooling',
    'test',
    'unit-test',
    'node-test',
    'jellyfin-plugin',
    'playwright',
    'cypress',
    'test-docs',
    'docs-links',
    'helm',
  ]);
  assert.equal(ci.on.push, undefined);
  assert.equal(Object.hasOwn(ci.on, 'workflow_dispatch'), true);
  assert.equal(Object.hasOwn(ci.on, 'pull_request'), false);
  assert.deepEqual(ci.on.pull_request_target, {
    branches: ['main'],
    types: ['labeled'],
  });
  assert.match(
    ci['run-name'],
    /owner-pr:\{0\}:\{1\}:\{2\}:action:\{3\}:pool:\{4\}/u
  );
  assert.match(
    ci['run-name'],
    /format\('action:\{0\}:pool:\{1\}', inputs\.action \|\| 'ci', inputs\.runner_pool \|\| 'public'\)/u
  );
  for (const jobName of [
    'release-notes',
    'i18n-and-tooling',
    'test',
    'unit-test',
    'node-test',
    'jellyfin-plugin',
    'playwright',
    'cypress',
    'test-docs',
    'docs-links',
    'helm',
  ]) {
    assert.match(
      ci.jobs[jobName].if,
      /github\.ref == 'refs\/heads\/main'/u,
      `${jobName} should only run from main`
    );
    assert.match(
      ci.jobs[jobName].if,
      /inputs\.action == 'ci'/u,
      `${jobName} should run for the explicit CI action`
    );
    assert.doesNotMatch(
      ci.jobs[jobName].if,
      /github\.event_name == 'push'/u,
      `${jobName} must not run automatically on pushes`
    );
  }
  assert.doesNotMatch(ci.jobs.publish.if, /github\.event_name == 'push'/u);
  assert.doesNotMatch(
    ci.jobs['scan-main-image'].if,
    /github\.event_name == 'push'/u
  );
  const releaseNoteValidation = ci.jobs['release-notes'].steps.find(
    (step) => step.name === 'Validate release-note fragment or explicit opt-out'
  );
  assert.match(releaseNoteValidation.run, /--base "\$BASE_SHA"/u);
  assert.match(releaseNoteValidation.run, /--head "\$HEAD_SHA"/u);
  assert.doesNotMatch(releaseNoteValidation.run, /GITHUB_EVENT_NAME|push/u);
  assert.equal(ci.jobs['preflight-deploy'], undefined);
  assert.equal(ci.jobs['deploy-main'], undefined);
  assert.match(
    ci.jobs.publish.steps.find(
      (step) => step.name === 'Build & Push (multi-arch, single tag)'
    ).run,
    /--platform linux\/amd64,linux\/arm64[\s\S]*--provenance mode=max/u
  );
  assert.match(
    ci.jobs.publish.steps.find(
      (step) => step.name === 'Verify published architectures'
    ).run,
    /verify-container-manifest\.sh --require-provenance/u
  );
  assert.match(
    ci.jobs['scan-main-image'].if,
    /github\.ref == 'refs\/heads\/main'[\s\S]*inputs\.pr_number == ''[\s\S]*inputs\.action == 'publish-image'[\s\S]*needs\.publish\.result == 'success'/u
  );
  assert.deepEqual(ci.jobs['scan-main-image'].needs, ['publish']);
  assert.deepEqual(ci.jobs['scan-main-image'].strategy.matrix.include, [
    { platform: 'linux/amd64', suffix: 'amd64' },
    { platform: 'linux/arm64', suffix: 'arm64' },
  ]);
  assert.match(
    ci.jobs['scan-main-image'].steps.find(
      (step) => step.name === 'Run Trivy image scan'
    ).run,
    /\$\{GHCR_IMAGE\}@\$\{IMAGE_DIGEST\}/u
  );

  assert.equal(preview.jobs.build, undefined);
  assert.equal(preview.jobs.publish.needs, 'validate-main-tag');
  assert.match(
    preview.jobs.publish.steps.find(
      (step) => step.name === 'Verify published architectures'
    ).run,
    /verify-container-manifest\.sh --require-provenance[\s\S]*linux\/amd64 linux\/arm64/u
  );

  assert.equal(release.jobs.build, undefined);
  assert.deepEqual(release.jobs.publish.needs, [
    'validate-main-tag',
    'create-draft-release',
  ]);
  const releaseCommit = release.jobs.publish.steps.find(
    (step) => step.name === 'Resolve release commit'
  );
  assert.equal(releaseCommit.id, 'release');
  assert.match(releaseCommit.run, /git rev-parse.*RELEASE_TAG/iu);
  const metadata = release.jobs.publish.steps.find(
    (step) => step.name === 'Extract metadata'
  );
  assert.match(
    metadata.with.labels,
    /org\.opencontainers\.image\.revision=\$\{\{ steps\.release\.outputs\.SHA \}\}/u,
    'release image metadata must identify the tagged source commit'
  );
  assert.equal(
    metadata.with.annotations,
    undefined,
    'release images use config labels because Docker v2 manifests do not carry OCI annotations'
  );
  const buildStep = release.jobs.publish.steps.find(
    (step) => step.name === 'Build & Push (multi-arch)'
  );
  assert.match(
    buildStep.run,
    /release_sha="\$\{\{ steps\.release\.outputs\.SHA \}\}"/u,
    'release image contents and metadata must use the same tagged source commit'
  );
  assert.match(
    buildStep.run,
    /--output type=registry,oci-mediatypes=false[\s\S]*--provenance=false/u,
    'stable release images must use Docker v2 manifest lists for older Unraid update checks'
  );
  assert.doesNotMatch(
    buildStep.run,
    /--push/u,
    'the registry exporter handles pushing the compatible multi-arch manifest'
  );
  assert.match(
    release.jobs.publish.steps.find(
      (step) =>
        step.name ===
        'Verify published architectures and Unraid-compatible manifests'
    ).run,
    /--require-docker-list/u
  );
  assert.match(
    release.jobs.publish.steps.find(
      (step) =>
        step.name ===
        'Verify published architectures and Unraid-compatible manifests'
    ).run,
    /--require-compatible-manifest/u,
    'existing published images can be reused while preserving their existing manifest format'
  );
  assert.equal(release.jobs.sign.permissions.attestations, 'write');
  assert.ok(
    release.jobs.sign.steps.some(
      (step) =>
        step.uses === 'actions/attest@1e69f48acb82d1966a394da916b4c1698aa569d6'
    ),
    'release provenance must be signed separately from the Docker v2 manifest list'
  );
  for (const stepName of [
    'Attest GHCR release image provenance',
    'Attest Docker Hub release image provenance',
  ]) {
    const attestation = release.jobs.sign.steps.find(
      (step) => step.name === stepName
    );
    assert.equal(attestation.with['push-to-registry'], true);
    assert.equal(
      attestation.with['create-storage-record'],
      false,
      'publishing provenance must not create a separate organization artifact record'
    );
  }
  assert.equal(release.jobs.verify.permissions.attestations, 'read');
  assert.match(
    release.jobs.verify.steps.find(
      (step) => step.name === 'Verify GitHub build provenance attestations'
    ).run,
    /gh attestation verify[\s\S]*--signer-workflow/u
  );
  assert.match(
    aliasPromotion.jobs.promote.steps.find(
      (step) =>
        step.name === 'Verify release manifest compatibility and version'
    ).run,
    /--require-compatible-manifest/u,
    'stable alias promotion must continue accepting prior OCI releases and new Docker v2 releases'
  );
  const digestResolver = release.jobs.publish.steps.find(
    (step) => step.name === 'Resolve manifest digest'
  );
  assert.match(
    digestResolver.run,
    /image="\$\{GHCR_IMAGE\}:\$\{VERSION\}"/u,
    'release digest resolution must use GHCR rather than the unreachable Docker Hub blob mirror'
  );
  assert.match(
    digestResolver.run,
    /docker buildx imagetools inspect "\$image"/u
  );
  assert.doesNotMatch(
    digestResolver.run,
    /DOCKER_HUB/u,
    'the digest resolver must not fetch the Docker Hub CloudFront-backed manifests'
  );
  assert.deepEqual(release.jobs['scan-release-image'].needs, [
    'validate-main-tag',
    'publish',
  ]);
  assert.deepEqual(release.jobs['scan-release-image'].strategy.matrix.include, [
    { platform: 'linux/amd64', suffix: 'amd64' },
    { platform: 'linux/arm64', suffix: 'arm64' },
  ]);
  assert.deepEqual(release.jobs.sign.needs, [
    'validate-main-tag',
    'publish',
    'scan-release-image',
  ]);
  assert.match(
    release.jobs['scan-release-image'].steps.find(
      (step) => step.name === 'Run Trivy image scan'
    ).run,
    /needs\.publish\.outputs\.image_digest/u
  );
});

test('release validation installs Node before running its alias-policy check', () => {
  const validation = readWorkflow('release.yml').jobs['validate-main-tag'];
  const nodeSetupIndex = validation.steps.findIndex((step) =>
    step.uses?.startsWith('actions/setup-node@')
  );
  const aliasPolicyIndex = validation.steps.findIndex(
    (step) => step.name === 'Verify stable container alias policy'
  );

  assert.ok(nodeSetupIndex >= 0);
  assert.equal(
    validation.steps[nodeSetupIndex].uses,
    'actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce'
  );
  assert.equal(
    validation.steps[nodeSetupIndex].with['node-version-file'],
    'package.json'
  );
  assert.equal(
    validation.steps[nodeSetupIndex].with['package-manager-cache'],
    false
  );
  assert.ok(nodeSetupIndex < aliasPolicyIndex);
});

test('main CI installs Node before running its alias-policy check', () => {
  const validation = readWorkflow('ci.yml').jobs['release-notes'];
  const nodeSetupIndex = validation.steps.findIndex((step) =>
    step.uses?.startsWith('actions/setup-node@')
  );
  const aliasPolicyIndex = validation.steps.findIndex(
    (step) => step.name === 'Verify stable container alias policy'
  );

  assert.ok(nodeSetupIndex >= 0);
  assert.equal(
    validation.steps[nodeSetupIndex].uses,
    'actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce'
  );
  assert.equal(
    validation.steps[nodeSetupIndex].with['node-version-file'],
    'package.json'
  );
  assert.equal(
    validation.steps[nodeSetupIndex].with['package-manager-cache'],
    false
  );
  assert.ok(nodeSetupIndex < aliasPolicyIndex);
});

test('main CI validates the full unpublished range with the release assembler', () => {
  const validation = readWorkflow('ci.yml').jobs['release-notes'];
  const fullRange = validation.steps.find(
    (step) => step.name === 'Validate complete unpublished release notes'
  );
  assert.equal(fullRange.if, "inputs.pr_number == ''");
  assert.match(fullRange.run, /latest-published-release-tag\.sh/u);
  assert.match(fullRange.run, /assemble-release-notes\.mjs/u);
  assert.match(fullRange.run, /--previous-tag "\$previous_tag"/u);
  assert.match(fullRange.run, /--head "\$HEAD_SHA"/u);
  assert.match(fullRange.run, /check-changelog-tags\.mjs/u);
  assert.equal(
    validation.steps.find(
      (step) =>
        step.name === 'Validate release-note fragment or explicit opt-out'
    ).if,
    "inputs.pr_number != ''"
  );
});

test('manual container recovery promotes only the latest published release from main', () => {
  const workflow = readWorkflow('promote-container-aliases.yml');
  const promotion = workflow.jobs.promote;
  const resolveRelease = promotion.steps.find(
    (step) => step.name === 'Resolve latest published stable release'
  );

  assert.deepEqual(workflow.on.workflow_dispatch.inputs.action_tag.options, [
    'promote',
  ]);
  assert.equal(promotion.if, "github.ref == 'refs/heads/main'");
  assert.equal(workflow.concurrency.group, 'seerrng-stable-container-aliases');
  assert.match(resolveRelease.run, /latest-published-release-tag\.sh/u);
  assert.match(
    promotion.steps.find(
      (step) => step.name === 'Promote and verify stable aliases'
    ).run,
    /promote-container-aliases\.sh/u
  );
});

test('release publishing is dispatched from main and uses public hosted runners', () => {
  const release = readWorkflow('release.yml');
  const validation = release.jobs['validate-main-tag'];
  const validationScript = validation.steps.find(
    (step) => step.name === 'Ensure tag is on main'
  ).run;

  assert.match(validation.if, /github\.event_name != 'workflow_dispatch'/u);
  assert.match(validation.if, /github\.ref == 'refs\/heads\/main'/u);
  assert.equal(
    release['run-name'],
    "${{ format('action:{0}:pool:{1}:tag:{2}', inputs.action_tag, inputs.runner_pool_tag, inputs.tag) }}"
  );
  assert.deepEqual(
    release.on.workflow_dispatch.inputs.runner_pool_tag.options,
    ['public']
  );
  assert.equal(validation['runs-on'], 'ubuntu-24.04');
  assert.equal(
    release.concurrency.group,
    'seerrng-release-tag-${{ inputs.tag || github.ref_name }}'
  );
  assert.equal(release.concurrency.queue, 'max');
  assert.equal(release.concurrency['cancel-in-progress'], false);
  assert.equal(release.on.push, undefined);
  assert.match(validationScript, /gh release view "\$RELEASE_TAG"/u);
  assert.match(validationScript, /already published/u);
  assert.match(validationScript, /git merge-base --is-ancestor/u);
});

test('release assets support trusted reuse and main-only manual dispatch', () => {
  const assets = readWorkflow('release-assets.yml');
  const workflowCall = assets.on.workflow_call;
  const resolve = assets.jobs.resolve;

  assert.equal(workflowCall.inputs.tag.required, true);
  assert.equal(workflowCall.inputs.tag.type, 'string');
  assert.equal(workflowCall.inputs.action_tag.required, true);
  assert.equal(workflowCall.inputs.action_tag.type, 'string');
  assert.equal(workflowCall.inputs.runner_pool_tag.required, true);
  assert.equal(workflowCall.inputs.runner_pool_tag.type, 'string');
  assert.equal(workflowCall.inputs.reuse_from_run_id.required, false);
  assert.equal(workflowCall.inputs.reuse_from_run_id.type, 'string');
  assert.equal(workflowCall.inputs.reuse_from_run_id.default, '');
  assert.equal(assets.jobs.build['timeout-minutes'], 45);
  assert.equal(
    resolve.if,
    "github.ref == 'refs/heads/main' && inputs.action_tag == 'release' && inputs.runner_pool_tag == 'public'"
  );
  assert.equal(
    assets.jobs.build.if,
    "inputs.reuse_complete_set != true && (inputs.mac_archive_run_id == '' || github.workflow == 'Build Release Assets') && github.ref == 'refs/heads/main' && inputs.action_tag == 'release' && inputs.runner_pool_tag == 'public'"
  );
  assert.equal(workflowCall.inputs.reuse_windows_x64_artifact.type, 'boolean');
  assert.equal(
    workflowCall.inputs.reuse_windows_arm64_artifact.type,
    'boolean'
  );
  assert.equal(workflowCall.inputs.reuse_windows_arm64_artifact.default, false);
  for (const name of [
    'ANDROID_KEYSTORE_BASE64',
    'ANDROID_KEYSTORE_PASSWORD',
    'ANDROID_KEY_ALIAS',
    'ANDROID_KEY_PASSWORD',
  ]) {
    assert.equal(workflowCall.secrets[name].required, false);
  }
  assert.match(
    resolve.steps.find((step) => step.name === 'Resolve version').env
      .RELEASE_TAG,
    /inputs\.tag/u
  );
});

test('release recovery validates reusable artifacts and repairs the failed release stage', () => {
  const release = readWorkflow('release.yml');
  const assets = readWorkflow('release-assets.yml');
  const inputs = release.on.workflow_dispatch.inputs;
  const recoveryValidation = release.jobs['validate-main-tag'].steps.find(
    (step) => step.name === 'Validate previous run artifacts for recovery'
  );
  const imageBuild = release.jobs.publish.steps.find(
    (step) => step.name === 'Build & Push (multi-arch)'
  );
  const imageReuse = release.jobs.publish.steps.find(
    (step) =>
      step.name ===
      'Verify and reuse published image for this exact release commit'
  );
  const assetBuild = release.jobs['build-release-assets'];
  const reusedArtifactDownload = assets.jobs.build.steps.find(
    (step) => step.name === 'Download validated artifacts from previous run'
  );

  assert.equal(inputs.reuse_from_run_id.type, 'string');
  assert.equal(assetBuild.with.action_tag, '${{ inputs.action_tag }}');
  assert.equal(
    assetBuild.with.runner_pool_tag,
    '${{ inputs.runner_pool_tag }}'
  );
  assert.equal(inputs.reuse_published_image.type, 'boolean');
  assert.equal(inputs.reuse_published_image.default, false);
  assert.equal(recoveryValidation.if, "inputs.reuse_from_run_id != ''");
  assert.equal(release.jobs['validate-main-tag'].permissions.actions, 'read');
  assert.match(
    release.jobs['validate-main-tag'].outputs.reuse_windows_x64_artifact,
    /steps\.recovery\.outputs/u
  );
  assert.match(
    release.jobs['validate-main-tag'].outputs.reuse_windows_arm64_artifact,
    /steps\.recovery\.outputs/u
  );
  assert.equal(
    recoveryValidation.run,
    'node .github-actions/scripts/classify-release-recovery.mjs'
  );
  const recoveryCheckout = release.jobs['validate-main-tag'].steps.find(
    (step) => step.with?.path === '.github-actions'
  );
  assert.equal(recoveryCheckout.with.ref, '${{ github.sha }}');
  assert.match(
    recoveryCheckout.with['sparse-checkout'],
    /scripts\/classify-release-recovery\.mjs/u
  );
  assert.equal(
    release.jobs['validate-main-tag'].outputs.reverify_existing_image,
    "${{ steps.recovery.outputs.reverify_existing_image || 'false' }}"
  );
  assert.match(release.jobs.verify.if, /needs\.publish\.result == 'success'/u);
  assert.match(release.jobs.verify.if, /reverify_existing_image/u);
  assert.match(imageBuild.if, /inputs\.reuse_published_image != true/u);
  assert.match(imageReuse.if, /inputs\.reuse_published_image == true/u);
  assert.match(imageReuse.run, /org\.opencontainers\.image\.revision/u);
  assert.match(imageReuse.run, /EXPECTED_SHA/u);
  assert.deepEqual(assetBuild.needs, [
    'validate-main-tag',
    'create-draft-release',
  ]);
  assert.deepEqual(assetBuild.secrets, {
    ANDROID_KEYSTORE_BASE64: '${{ secrets.ANDROID_KEYSTORE_BASE64 }}',
    ANDROID_KEYSTORE_PASSWORD: '${{ secrets.ANDROID_KEYSTORE_PASSWORD }}',
    ANDROID_KEY_ALIAS: '${{ secrets.ANDROID_KEY_ALIAS }}',
    ANDROID_KEY_PASSWORD: '${{ secrets.ANDROID_KEY_PASSWORD }}',
    IOS_DISTRIBUTION_CERTIFICATE_BASE64:
      '${{ secrets.IOS_DISTRIBUTION_CERTIFICATE_BASE64 }}',
    IOS_DISTRIBUTION_CERTIFICATE_PASSWORD:
      '${{ secrets.IOS_DISTRIBUTION_CERTIFICATE_PASSWORD }}',
    IOS_TEAM_ID: '${{ secrets.IOS_TEAM_ID }}',
    IOS_ADHOC_PROVISIONING_PROFILE_BASE64:
      '${{ secrets.IOS_ADHOC_PROVISIONING_PROFILE_BASE64 }}',
    IOS_APPSTORE_PROVISIONING_PROFILE_BASE64:
      '${{ secrets.IOS_APPSTORE_PROVISIONING_PROFILE_BASE64 }}',
  });
  assert.match(
    assetBuild.with.reuse_windows_x64_artifact,
    /needs\.validate-main-tag\.outputs\.reuse_windows_x64_artifact/u
  );
  assert.match(
    assetBuild.with.reuse_windows_arm64_artifact,
    /needs\.validate-main-tag\.outputs\.reuse_windows_arm64_artifact/u
  );
  assert.equal(
    assetBuild.with.reuse_from_run_id,
    "${{ inputs.reuse_from_run_id || '' }}"
  );
  assert.equal(
    reusedArtifactDownload.with['run-id'],
    '${{ inputs.reuse_from_run_id }}'
  );
  assert.match(
    reusedArtifactDownload.if,
    /contains\(fromJSON\(inputs\.reuse_asset_artifacts\)/u
  );
  assert.match(reusedArtifactDownload.if, /format\('seerrng-\{0\}-\{1\}'/u);
  assert.match(
    assets.jobs.build.steps.find((step) => step.name === 'Build archive').if,
    /matrix\.arch/u
  );
  assert.match(
    assets.jobs.build.steps.find((step) => step.name === 'Build archive').if,
    /contains\(fromJSON\(inputs\.reuse_asset_artifacts\)/u,
    'recovery builds any platform without a validated artifact'
  );
  assert.match(
    assets.jobs.build.steps.find(
      (step) => step.name === 'Install node-gyp for Visual Studio 2026'
    ).if,
    /contains\(fromJSON\(inputs\.reuse_asset_artifacts\)/u,
    'recovery skips Windows build-tool setup only when its artifact is validated'
  );
  assert.match(
    assets.jobs.build.steps.find((step) => step.name === 'Build archive').env
      .SEERRNG_RELEASE_ARCH,
    /matrix\.arch/u
  );
});

test('release assets build supported native archive platforms', () => {
  const assets = readWorkflow('release-assets.yml');
  const build = assets.jobs.build;
  const publish = assets.jobs.publish;
  const downloadAssets = publish.steps.find(
    (step) => step.name === 'Download built assets'
  );
  const flattenAssets = publish.steps.find(
    (step) => step.name === 'Flatten downloaded release assets'
  );
  const verifyInventory = publish.steps.find(
    (step) => step.name === 'Verify archive inventory and checksums'
  );
  assert.match(
    verifyInventory.env.IOS_ADHOC_SIGNING_ENABLED,
    /vars\.IOS_ADHOC_SIGNING_ENABLED/u
  );
  assert.match(
    verifyInventory.env.IOS_APPSTORE_SIGNING_ENABLED,
    /vars\.IOS_APPSTORE_SIGNING_ENABLED/u
  );
  assert.match(verifyInventory.run, /\$\{IOS_ADHOC_SIGNING_ENABLED:-\}/u);
  assert.match(verifyInventory.run, /\$\{IOS_APPSTORE_SIGNING_ENABLED:-\}/u);
  const archiveBuild = build.steps.find(
    (step) => step.name === 'Build archive'
  );
  const releaseTooling = build.steps.find(
    (step) => step.name === 'Checkout release tooling'
  );
  const buildScript = fs.readFileSync(
    path.join(rootDirectory, 'scripts', 'build-release-assets.sh'),
    'utf8'
  );

  assert.deepEqual(normalArchives(build), [
    {
      runner_label: 'ubuntu-24.04',
      os: 'linux',
      arch: 'x64',
      pnpm_version: '10.24.0',
    },
    {
      runner_label: 'ubuntu-24.04-arm',
      os: 'linux',
      arch: 'arm64',
      pnpm_version: '10.24.0',
    },
    {
      runner_label: 'xcode-27',
      os: 'macos',
      arch: 'arm64',
      pnpm_version: '10.24.0',
    },
    {
      runner_label: 'macos-26-intel',
      os: 'macos',
      arch: 'x64',
      pnpm_version: '10.24.0',
    },
    {
      runner_label: 'windows-2025',
      os: 'windows',
      arch: 'x64',
      pnpm_version: '10.24.0',
      msvs_version: '2026',
    },
    {
      runner_label: 'windows-11-vs2026-arm',
      os: 'windows',
      arch: 'arm64',
      pnpm_version: '10.24.0',
      msvs_version: '2026',
    },
  ]);
  assert.equal(
    archiveBuild.env.GYP_MSVS_VERSION,
    "${{ matrix.msvs_version || 'auto' }}"
  );
  assert.equal(archiveBuild.env.npm_config_msvs_version, undefined);
  assert.match(
    build.steps.find(
      (step) => step.name === 'Install node-gyp for Visual Studio 2026'
    ).run,
    /npm_config_msvs_version=2026/u
  );

  assert.equal(assets.jobs['build-linux-arm'], undefined);
  assert.deepEqual(publish.needs, [
    'resolve',
    'build',
    'build-android',
    'build-ios',
    'build-jellyfin-plugin',
  ]);
  const androidBuild = assets.jobs['build-android'];
  assert.equal(androidBuild.needs, 'resolve');
  assert.equal(
    androidBuild.steps.find(
      (step) =>
        step.name === 'Build, sign, and checksum the Android APK and AAB'
    ).run,
    "bash scripts/build-android-release.sh '${{ needs.resolve.outputs.tag }}' dist-release"
  );
  const androidPackageBuild = androidBuild.steps.find(
    (step) => step.name === 'Build, sign, and checksum the Android APK and AAB'
  );
  assert.deepEqual(
    Object.keys(androidPackageBuild.env).filter((name) =>
      /admob|monetization/iu.test(name)
    ),
    []
  );
  assert.equal(
    androidBuild.steps.find((step) =>
      step.uses?.startsWith('actions/upload-artifact@')
    ).with.name,
    'seerrng-android'
  );
  const iosBuild = assets.jobs['build-ios'];
  assert.equal(iosBuild.needs, 'resolve');
  assert.equal(iosBuild['runs-on'], 'xcode-27');
  const iosToolchainCheck = iosBuild.steps.find(
    (step) => step.name === 'Verify Xcode release toolchain'
  ).run;
  assert.match(iosToolchainCheck, /xcode_version_output=/u);
  assert.doesNotMatch(iosToolchainCheck, /xcodebuild -version \|/u);
  assert.equal(
    iosBuild.steps.find(
      (step) => step.name === 'Test and package iOS Simulator app'
    ).run,
    'bash .release-tooling/scripts/build-ios-release.sh "$TAG" dist-release'
  );
  const iosClientWorkflow = readWorkflow('ios.yml');
  assert.deepEqual(Object.keys(iosClientWorkflow.on), ['workflow_dispatch']);
  assert.deepEqual(
    iosClientWorkflow.on.workflow_dispatch.inputs.runner_pool_tag.options,
    ['public']
  );
  assert.equal(iosClientWorkflow.jobs.ios['runs-on'], 'xcode-27');
  const iosSetupNode = iosClientWorkflow.jobs.ios.steps.findIndex((step) =>
    step.uses?.startsWith('actions/setup-node@')
  );
  const iosBuildStep = iosClientWorkflow.jobs.ios.steps.findIndex(
    (step) =>
      step.name === 'Run iOS unit and UI tests, then package Simulator app'
  );
  assert.ok(iosSetupNode >= 0 && iosSetupNode < iosBuildStep);
  assert.equal(
    iosClientWorkflow.jobs.ios.steps[iosSetupNode].with['node-version-file'],
    'package.json'
  );
  const iosClientToolchainCheck = iosClientWorkflow.jobs.ios.steps.find(
    (step) => step.name === 'Verify Xcode release toolchain'
  ).run;
  assert.match(iosClientToolchainCheck, /xcode_version_output=/u);
  assert.doesNotMatch(iosClientToolchainCheck, /xcodebuild -version \|/u);
  assert.match(
    iosClientWorkflow.jobs.ios.steps.find(
      (step) => step.name === 'Inspect iOS Xcode project and scheme'
    ).run,
    /xcodebuild -list -project ios\/SeerrNG\.xcodeproj -scheme SeerrNG/u
  );
  assert.match(
    iosClientWorkflow.jobs.ios.steps.find(
      (step) =>
        step.name === 'Run iOS unit and UI tests, then package Simulator app'
    ).run,
    /scripts\/build-ios-release\.sh/u
  );
  const iosScheme = fs.readFileSync(
    path.join(
      rootDirectory,
      'ios/SeerrNG.xcodeproj/xcshareddata/xcschemes/SeerrNG.xcscheme'
    ),
    'utf8'
  );
  const iosProject = fs.readFileSync(
    path.join(rootDirectory, 'ios/SeerrNG.xcodeproj/project.pbxproj'),
    'utf8'
  );
  const iosInfoPlist = fs.readFileSync(
    path.join(rootDirectory, 'ios/SeerrNG/Info.plist'),
    'utf8'
  );
  assert.match(
    iosProject,
    /AA0000000000000000000003 \/\* Debug \*\/ = \{isa = XCBuildConfiguration; buildSettings = \{[^}]*ENABLE_TESTABILITY = YES;/u
  );
  assert.match(
    iosInfoPlist,
    /<key>CFBundleExecutable<\/key>\s*<string>\$\(EXECUTABLE_NAME\)<\/string>/u
  );
  const iosSigningScript = fs.readFileSync(
    path.join(rootDirectory, 'scripts/build-ios-signed-ipa.sh'),
    'utf8'
  );
  assert.match(iosSigningScript, /export_method='ad-hoc'/u);
  assert.match(iosSigningScript, /export_method='app-store-connect'/u);
  assert.match(iosSigningScript, /"method": export_method/u);
  assert.match(
    iosScheme,
    /BlueprintIdentifier\s*=\s*"A10000000000000000000002"[\s\S]*?BuildableName\s*=\s*"SeerrNG\.app"/u
  );
  assert.match(
    iosScheme,
    /BlueprintIdentifier\s*=\s*"A10000000000000000000003"[\s\S]*?BuildableName\s*=\s*"SeerrNGTests\.xctest"/u
  );
  assert.match(
    iosScheme,
    /BlueprintIdentifier\s*=\s*"A10000000000000000000004"[\s\S]*?BuildableName\s*=\s*"SeerrNGUITests\.xctest"/u
  );
  assert.match(iosScheme, /<MacroExpansion>[\s\S]*?<\/MacroExpansion>/u);
  assert.equal(downloadAssets.with.path, 'dist-release/downloaded');
  assert.equal(downloadAssets.with['merge-multiple'], undefined);
  assert.match(flattenAssets.run, /Unexpected file in release artifact/u);
  assert.match(
    flattenAssets.run,
    /Duplicate release asset filename.*collides with/u
  );
  assert.match(flattenAssets.run, /windows-arm64.*expected_archive/u);
  assert.match(flattenAssets.run, /find "\$downloads" -type f/u);
  assert.match(releaseTooling.with.ref, /github\.sha/u);
  assert.equal(releaseTooling.with.path, '.release-tooling');
  assert.equal(releaseTooling.with['sparse-checkout'], 'scripts');
  assert.match(
    archiveBuild.run,
    /\.release-tooling\/scripts\/build-release-assets\.sh/u
  );
  assert.match(buildScript, /node -p 'process\.arch'/u);
  assert.doesNotMatch(buildScript, /uname -m/u);
  assert.match(verifyInventory.run, /sha256sum -c/u);
  for (const archive of [
    'seerrng-${TAG}-macos-x64.tar.gz',
    'seerrng-${TAG}-windows-arm64.zip',
    'seerrng-${TAG}-android.apk',
    'seerrng-${TAG}-android.aab',
    'seerrng-${TAG}-ios-simulator.zip',
  ]) {
    assert.ok(
      verifyInventory.run.includes(`"${archive}"`),
      `expected the release-asset inventory check to require ${archive}`
    );
  }

  const release = readWorkflow('release.yml');
  const requiredAssets = release.jobs['dispatch-package-channels'].steps.find(
    (step) => step.name === 'Verify release package assets'
  ).run;
  for (const archive of [
    'seerrng-${TAG}-macos-x64.tar.gz',
    'seerrng-${TAG}-windows-arm64.zip',
    'seerrng-${TAG}-ios-simulator.zip',
    'seerrng-${TAG}-ios-simulator.sha256',
  ]) {
    assert.ok(
      requiredAssets.includes(`"${archive}"`),
      `expected the release gate to require ${archive}`
    );
  }
  assert.match(requiredAssets, /seerrng-\$\{TAG\}-android-aab\.sha256/u);
});

test('trusted main release retries use public hosted runners across platforms', () => {
  const release = readWorkflow('release.yml');
  const assets = readWorkflow('release-assets.yml');
  const releaseJobs = Object.values(release.jobs).filter(
    (job) => typeof job['runs-on'] === 'string'
  );
  assert.equal(releaseJobs.length, 14);
  for (const job of releaseJobs) {
    assert.equal(job['runs-on'], 'ubuntu-24.04');
  }

  for (const jobName of [
    'resolve',
    'build-android',
    'build-jellyfin-plugin',
    'publish',
  ]) {
    assert.equal(assets.jobs[jobName]['runs-on'], 'ubuntu-24.04', jobName);
  }
  assert.equal(assets.jobs['build-ios']['runs-on'], 'xcode-27');
  assert.equal(
    assets.jobs.build.steps.find((step) =>
      step.uses?.startsWith('actions/setup-node@')
    ).with.architecture,
    '${{ matrix.arch }}'
  );
  assert.ok(
    normalArchives(assets.jobs.build).some(
      ({ os, arch }) => os === 'linux' && arch === 'arm64'
    )
  );
});

test('main CI image publishing uses hosted runners without cancelling queued scans', () => {
  const ci = readWorkflow('ci.yml');
  const imagePublish = ci.jobs.publish;

  assert.equal(imagePublish['runs-on'], 'ubuntu-24.04');
  assert.equal(imagePublish.concurrency['cancel-in-progress'], false);

  for (const name of ['semgrep-community.yml', 'trivy-filesystem.yml']) {
    const workflow = readWorkflow(name);

    assert.match(workflow.concurrency['cancel-in-progress'], /pull_request/u);
    assert.match(workflow.concurrency.group, /github\.event_name/u);
    assert.match(workflow.concurrency.group, /pull_request\.number/u);
    assert.match(workflow.concurrency.group, /github\.ref/u);
    assert.doesNotMatch(workflow.concurrency.group, /github\.run_id/u);
    assert.match(
      Object.values(workflow.jobs)
        .map((job) => job['runs-on'])
        .join('\n'),
      /ubuntu-24\.04/u,
      `${name} scan must use a GitHub-hosted runner`
    );
  }
});

test('release archive platforms use native public hosted runner labels', () => {
  const build = readWorkflow('release-assets.yml').jobs.build;
  assert.equal(build['runs-on'], archiveRunner);
  const archiveBuild = build.steps.find(
    (step) => step.name === 'Build archive'
  );
  assert.equal(
    archiveBuild.env.NODE_OPTIONS,
    "${{ matrix.os == 'macos' && '--max-old-space-size=4096' || '' }}"
  );
  const runnerLabels = Object.fromEntries(
    normalArchives(build).map(({ os, arch, runner_label }) => [
      `${os}-${arch}`,
      runner_label,
    ])
  );
  assert.deepEqual(runnerLabels, {
    'linux-x64': 'ubuntu-24.04',
    'linux-arm64': 'ubuntu-24.04-arm',
    'macos-arm64': 'xcode-27',
    'macos-x64': 'macos-26-intel',
    'windows-x64': 'windows-2025',
    'windows-arm64': 'windows-11-vs2026-arm',
  });
});

test('trusted main iOS validation uses a GitHub-hosted macOS runner', () => {
  const ios = readWorkflow('ios.yml');
  assert.deepEqual(Object.keys(ios.on), ['workflow_dispatch']);
  assert.deepEqual(ios.on.workflow_dispatch.inputs.runner_pool_tag.options, [
    'public',
  ]);
  assert.equal(ios.jobs.ios['runs-on'], 'xcode-27');
});

test('release iOS package uses a GitHub-hosted macOS runner', () => {
  const releaseAssets = readWorkflow('release-assets.yml');
  assert.equal(releaseAssets.jobs['build-ios']['runs-on'], 'xcode-27');
});

test('iOS release Xcode work stays on local storage and uses current tooling', () => {
  const releaseAssets = readWorkflow('release-assets.yml');
  const ios = releaseAssets.jobs['build-ios'];
  const toolingCheckout = ios.steps.find(
    (step) => step.name === 'Checkout current release tooling'
  );
  const workspaceTest = ios.steps.find(
    (step) => step.name === 'Test local Xcode workspace guard'
  );
  const simulatorBuild = ios.steps.find(
    (step) => step.name === 'Test and package iOS Simulator app'
  );
  const diagnosticUpload = ios.steps.find(
    (step) => step.name === 'Upload iOS simulator failure diagnostics'
  );
  const workspaceGuard = fs.readFileSync(
    path.join(rootDirectory, 'scripts', 'ios-release-workspace.sh'),
    'utf8'
  );
  const simulatorScript = fs.readFileSync(
    path.join(rootDirectory, 'scripts', 'build-ios-release.sh'),
    'utf8'
  );
  const signedScript = fs.readFileSync(
    path.join(rootDirectory, 'scripts', 'build-ios-signed-ipa.sh'),
    'utf8'
  );

  assert.deepEqual(
    {
      ref: toolingCheckout.with.ref,
      path: toolingCheckout.with.path,
      sparseCheckout: toolingCheckout.with['sparse-checkout'],
      persistCredentials: toolingCheckout.with['persist-credentials'],
    },
    {
      ref: '${{ github.sha }}',
      path: '.release-tooling',
      sparseCheckout: 'scripts',
      persistCredentials: false,
    }
  );
  assert.equal(
    workspaceTest.run,
    'bash .release-tooling/scripts/ios-release-workspace.test.sh'
  );
  assert.match(
    simulatorBuild.run,
    /\.release-tooling\/scripts\/build-ios-release\.sh/u
  );
  assert.equal(diagnosticUpload.if, 'failure()');
  assert.match(diagnosticUpload.with.name, /^ios-simulator-diagnostics-/u);
  assert.doesNotMatch(diagnosticUpload.with.name, /^seerrng-/u);
  assert.match(workspaceGuard, /df -PkY/u);
  assert.match(workspaceGuard, /filesystem_type.*apfs/su);
  assert.match(simulatorScript, /-resultBundlePath "\$result_bundle"/u);
  assert.match(simulatorScript, /ios_release_create_local_workspace build/u);
  assert.match(signedScript, /ios_release_create_local_workspace signing/u);
});

test('release notes flow through artifacts without large environment variables', () => {
  const release = readWorkflow('release.yml');
  const changelog = release.jobs.changelog;
  const draft = release.jobs['create-draft-release'];
  const discord = release.jobs['announce-discord'];

  assert.equal(changelog.outputs, undefined);
  assert.match(
    changelog.steps.find((step) => step.name === 'Add curated release notes')
      .run,
    /assemble-release-notes\.mjs/u
  );
  const prepareNotes = changelog.steps.find(
    (step) => step.name === 'Add curated release notes'
  ).run;
  assert.match(prepareNotes, /preview-release-notes\.mjs/u);
  assert.match(prepareNotes, /prepare-release-body\.mjs/u);
  assert.match(prepareNotes, /--output RELEASE_BODY\.md/u);
  const releaseTooling = changelog.steps.find(
    (step) =>
      step.name === 'Checkout release tooling from the workflow revision'
  );
  assert.equal(
    releaseTooling.uses,
    'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1'
  );
  assert.equal(releaseTooling.with.ref, '${{ github.sha }}');
  assert.equal(releaseTooling.with.path, 'release-tooling');
  assert.match(
    releaseTooling.with['sparse-checkout'],
    /scripts\/prepare-release-body\.mjs/u
  );
  assert.match(
    releaseTooling.with['sparse-checkout'],
    /scripts\/preview-release-notes\.mjs/u
  );
  assert.match(
    prepareNotes,
    /node release-tooling\/scripts\/prepare-release-body\.mjs/u
  );
  const uploadReleaseBody = changelog.steps.find(
    (step) => step.name === 'Upload generated release body'
  );
  assert.equal(
    uploadReleaseBody.uses,
    'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9'
  );
  assert.equal(uploadReleaseBody.with.path, 'RELEASE_BODY.md');
  assert.deepEqual(draft.needs, ['validate-main-tag', 'changelog']);
  assert.ok(
    draft.steps.some((step) => step.name === 'Download generated release body')
  );
  const draftStep = draft.steps.find((step) => step.name === 'Draft Release');
  assert.equal(draftStep.env?.RELEASE_BODY, undefined);
  assert.match(draftStep.run, /cat release-notes\/RELEASE_BODY\.md/u);
  assert.deepEqual(discord.needs, [
    'validate-main-tag',
    'changelog',
    'publish',
    'publish-release',
    'publish-lumen',
  ]);
  assert.equal(discord.env.RELEASE_BODY, undefined);
  assert.ok(
    discord.steps.some(
      (step) => step.name === 'Download generated release body'
    )
  );
  const discordScript = discord.steps.find(
    (step) => step.name === 'Send Discord announcement'
  ).run;
  assert.match(
    discordScript,
    /--rawfile description release-notes\/RELEASE_BODY\.md/u
  );
  assert.ok(
    discord.steps.some((step) => step.name === 'Checkout release tooling')
  );
  assert.equal(
    discord.env.DISCORD_CHANGELOG_WEBHOOK,
    '${{ secrets.DISCORD_CHANGELOG_WEBHOOK }}'
  );
  assert.match(discordScript, /discord_release_route[.]py/u);
  assert.doesNotMatch(
    discordScript,
    /3797|3800/u,
    'Discord announcements must not silently truncate later release-note sections'
  );
});

test('Discord release-note chunks preserve all text and stay within the limit', () => {
  const body = '#### Security\n- Secure every copy 🛡️.\n\n'.repeat(240);
  const chunks = splitDiscordReleaseBody(body, 3600);

  assert.ok(chunks.length > 1);
  assert.equal(chunks.join(''), body);
  assert.ok(chunks.every((chunk) => chunk.length <= 3600));
  assert.ok(chunks.every((chunk) => !/[\uD800-\uDBFF]$/u.test(chunk)));
  assert.throws(
    () => splitDiscordReleaseBody('🛡️', 1),
    /cannot fit this Unicode character/u
  );
});

test('Discord confirmation accepts boundary whitespace normalization but rejects lost notes', () => {
  const payload = {
    embeds: [
      {
        title: 'Release notes',
        description:
          '  - **Action required:** Review settings.\n\nKeep this paragraph.\n',
      },
    ],
  };
  const response = {
    id: '123456789',
    embeds: [
      {
        ...payload.embeds[0],
        description: payload.embeds[0].description.trim(),
      },
    ],
  };
  assert.equal(verifyDiscordReleaseResponse(response, payload), true);
  assert.equal(
    verifyDiscordReleaseResponse({ ...response, id: undefined }, payload),
    false
  );
  assert.equal(
    verifyDiscordReleaseResponse(
      {
        ...response,
        embeds: [
          {
            ...response.embeds[0],
            description: '- **Action required:** Review settings.',
          },
        ],
      },
      payload
    ),
    false
  );
  assert.equal(
    verifyDiscordReleaseResponse(
      {
        ...response,
        embeds: [
          {
            ...response.embeds[0],
            description: response.embeds[0].description.replace(
              'settings.',
              'settings!'
            ),
          },
        ],
      },
      payload
    ),
    false
  );
  assert.equal(
    verifyDiscordReleaseResponse(
      {
        ...response,
        embeds: [{ ...response.embeds[0], title: 'Other release' }],
      },
      payload
    ),
    false
  );
  assert.equal(
    verifyDiscordReleaseResponse(
      { id: '123', embeds: [{ title: 'Release notes', description: '' }] },
      { embeds: [{ title: 'Release notes', description: '  ' }] }
    ),
    false
  );
  for (const name of ['release.yml', 'reannounce-release.yml']) {
    const workflow = readWorkflow(name);
    const posts = Object.values(workflow.jobs).filter(
      (job) => job.env?.DISCORD_PROJECT_WEBHOOK
    );
    assert.equal(posts.length, name === 'release.yml' ? 2 : 1);
    for (const job of posts) {
      assert.equal(
        job.env.DISCORD_CHANGELOG_WEBHOOK,
        '${{ secrets.DISCORD_CHANGELOG_WEBHOOK }}'
      );
      assert.ok(
        job.steps.some((step) => /discord_release_route[.]py/u.test(step.run))
      );
    }
  }
});

test('a workflow dispatch can correct omitted notes for a published release', () => {
  const release = readWorkflow('release.yml');
  const correction = release.jobs['announce-security-correction'];

  assert.equal(
    release.on.workflow_dispatch.inputs.announce_security_correction.type,
    'boolean'
  );
  assert.equal(
    correction.if,
    "github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main' && inputs.announce_security_correction == true"
  );
  assert.match(
    correction.steps.find((step) => step.name === 'Post omitted security notes')
      .run,
    /releases\/tags\/\$\{TAG\}/u
  );
});

test('release platform digest validation is portable across grep implementations', () => {
  const releaseText = fs.readFileSync(
    path.join(workflowDirectory, 'release.yml'),
    'utf8'
  );

  assert.doesNotMatch(releaseText, /grep -Eq '\^(?:amd64|arm64)\\tsha256:/u);
  assert.equal((releaseText.match(/\[\[:blank:\]\]/gu) ?? []).length, 4);
});

test('release asset checksums match the builder sidecar names', () => {
  const releaseText = fs.readFileSync(
    path.join(workflowDirectory, 'release.yml'),
    'utf8'
  );
  const assetsText = fs.readFileSync(
    path.join(workflowDirectory, 'release-assets.yml'),
    'utf8'
  );

  assert.doesNotMatch(releaseText, /(?:\\.tar\\.gz|\\.zip)\\.sha256/u);
  assert.doesNotMatch(
    assetsText,
    /checksum="dist-release\/\$archive\.sha256"/u
  );
  assert.match(assetsText, /archive_base="\$\{archive%\.tar\.gz\}"/u);
  assert.match(assetsText, /archive_base="\$\{archive_base%\.zip\}"/u);
  assert.match(assetsText, /archive_base="\$\{archive_base%\.apk\}"/u);
  assert.match(assetsText, /archive_base="\$\{archive_base%\.aab\}-aab"/u);
  assert.match(assetsText, /checksum_base="\$\{checksum_base%\.aab\}-aab"/u);
});

test('owner and main CI use resolved release-note ranges without evaluating PR bodies', () => {
  const ci = readWorkflow('ci.yml');
  const contract = ci.jobs['release-notes'];
  const resolver = contract.steps.find(
    (step) => step.name === 'Resolve validation range and PR body'
  );
  const validation = contract.steps.find(
    (step) => step.name === 'Validate release-note fragment or explicit opt-out'
  );
  assert.equal(
    resolver.run,
    'node .ci-release-tooling/scripts/prepare-release-note-validation.mjs'
  );
  assert.match(resolver.env.HEAD_SHA, /inputs\.pr_sha/u);
  assert.equal(resolver.env.PR_NUMBER, '${{ inputs.pr_number }}');
  assert.equal(
    validation.env.BASE_SHA,
    '${{ steps.release-range.outputs.base_sha }}'
  );
  assert.equal(
    validation.env.BODY_FILE,
    '${{ steps.release-range.outputs.body_file }}'
  );
  assert.match(validation.run, /--base "\$BASE_SHA"/u);
  assert.match(validation.run, /--pr-body "\$BODY_FILE"/u);
  assert.doesNotMatch(validation.run, /\$\{\{/u);
  assert.match(validation.run, /--summary-file "\$GITHUB_STEP_SUMMARY"/u);
});

test('main and owner release-note checks fetch complete comparison history and tags', () => {
  const ci = readWorkflow('ci.yml');
  const checkout = ci.jobs['release-notes'].steps.find(
    (step) => step.name === 'Checkout'
  );
  const changelogCheck = ci.jobs['release-notes'].steps.find((step) =>
    step.run?.includes('scripts/check-changelog-tags.mjs')
  );

  assert.equal(checkout?.with?.['fetch-depth'], 0);
  assert.equal(checkout?.with?.['fetch-tags'], true);
  assert.ok(changelogCheck);
});

test('containerized CI test jobs use pinned Debian images with Git available', () => {
  const ci = readWorkflow('ci.yml');
  const imagePattern = /^node:24\.24\.0-bookworm@sha256:[0-9a-f]{64}$/u;

  assert.match(ci.jobs['unit-test'].container.image, imagePattern);
  assert.match(ci.jobs['node-test'].container.image, imagePattern);
});

test('dependency advisories are audited daily on a public read-only runner', () => {
  const workflow = readWorkflow('security-advisories.yml');
  const audit = workflow.jobs.audit;
  const commands = audit.steps
    .map((step) => step.run)
    .filter(Boolean)
    .join('\n');

  assert.equal(Object.hasOwn(workflow.on, 'pull_request'), true);
  assert.deepEqual(workflow.on.push.branches, ['main']);
  assert.ok(workflow.on.schedule?.length);
  assert.equal(workflow.permissions.contents, 'read');
  assert.equal(audit['runs-on'], 'ubuntu-24.04');
  assert.match(commands, /pnpm audit --audit-level=low/u);
  assert.match(commands, /pnpm --dir gen-docs audit --audit-level=low/u);
  assert.match(
    commands,
    /pnpm --dir bin\/duplicate-detector audit --audit-level=low/u
  );
  assert.match(commands, /npm audit --prefix lumen --audit-level=low/u);
});

test('published SeerrNG images receive daily medium-or-higher vulnerability scans', () => {
  const workflow = readWorkflow('trivy-scan.yml');
  const job = workflow.jobs.trivy;
  const scan = job.steps.find((step) => step.name === 'Run Trivy image scan');

  assert.ok(workflow.on.schedule?.length);
  assert.equal(job['runs-on'], 'ubuntu-24.04');
  assert.deepEqual(
    job.strategy.matrix.include.map((entry) => entry.platform),
    ['linux/amd64', 'linux/arm64']
  );
  assert.match(scan.run, /--severity MEDIUM,HIGH,CRITICAL/u);
});

test('Cypress uses Cloud-only grouping metadata only when recording', () => {
  const workflow = readWorkflow('cypress.yml');
  const steps = workflow.jobs['cypress-run'].steps;
  const install = steps.find((step) => step.name === 'Install Cypress binary');
  const recordedRun = steps.find(
    (step) => step.name === 'Run Cypress suite with Cypress Cloud'
  );
  const localRun = steps.find(
    (step) => step.name === 'Run Cypress suite without Cypress Cloud'
  );
  const cacheDirectory = '${{ runner.temp }}/seerrng-cypress-cache';

  assert.equal(
    steps.some((step) => step.uses?.startsWith('actions/cache')),
    false
  );
  assert.equal(install?.env?.CYPRESS_CACHE_FOLDER, cacheDirectory);
  assert.match(
    install?.run ?? '',
    /pnpm exec cypress install[\s\S]*pnpm exec cypress verify/u
  );
  assert.equal(recordedRun?.env?.CYPRESS_CACHE_FOLDER, cacheDirectory);
  assert.equal(localRun?.env?.CYPRESS_CACHE_FOLDER, cacheDirectory);
  assert.equal(recordedRun?.with?.record, true);
  assert.ok(recordedRun?.with?.group);
  assert.ok(recordedRun?.with?.['ci-build-id']);
  assert.equal(localRun?.with?.record, false);
  assert.equal(Object.hasOwn(localRun?.with ?? {}, 'group'), false);
  assert.equal(Object.hasOwn(localRun?.with ?? {}, 'ci-build-id'), false);
});

test('git-cliff skips all release-preparation commits', () => {
  const cliff = fs.readFileSync(
    path.join(rootDirectory, '.github', 'cliff.toml'),
    'utf8'
  );

  assert.match(cliff, /message = '\^chore\\\(release\\\):'/u);
});

test('git-cliff omits the removed automatic tag kickoff by commit SHA', () => {
  const cliff = fs.readFileSync(
    path.join(rootDirectory, '.github', 'cliff.toml'),
    'utf8'
  );

  assert.ok(
    cliff.includes(
      '{ sha = "3872d8dd53e76ad373d8ac9b871118765e03e241", skip = true }'
    )
  );
});

test('git-cliff includes build commits in the miscellaneous release history', () => {
  const cliff = fs.readFileSync(
    path.join(rootDirectory, '.github', 'cliff.toml'),
    'utf8'
  );

  assert.match(
    cliff,
    /message = "\^build\|\^chore\|\^ci", group = "<!-- 8 -->⚙️ Miscellaneous Tasks"/u
  );
});

test('git-cliff uses stable semantic-version tags as release boundaries', () => {
  const cliff = fs.readFileSync(
    path.join(rootDirectory, '.github', 'cliff.toml'),
    'utf8'
  );
  const tagPatternLine = cliff.match(/^tag_pattern = (.+)$/mu)?.[1];

  assert.ok(tagPatternLine);

  const tagPattern = JSON.parse(tagPatternLine);
  const matchesTag = new RegExp(tagPattern);

  assert.equal(matchesTag.test('v3.63.0'), true);
  assert.equal(matchesTag.test('3.63.0'), true);
  assert.equal(matchesTag.test('mobile-v3.63.0-ci.36'), false);
  assert.equal(matchesTag.test('v3.63.0-rc.1'), false);
});

test('unavailable optional channels can be skipped without dropping required packages', () => {
  const release = readWorkflow('release.yml');
  assert.equal(
    release.on.workflow_dispatch.inputs.skip_unavailable_optional_channels
      .default,
    false
  );
  assert.match(
    release.jobs['dispatch-chocolatey'].if,
    /inputs\.skip_unavailable_optional_channels != true/u
  );
  const step = release.jobs['dispatch-package-channels'].steps.find(
    (step) => step.name === 'Dispatch package workflows'
  );
  assert.match(
    step.env.SKIP_UNAVAILABLE_OPTIONAL_CHANNELS,
    /inputs\.skip_unavailable_optional_channels/u
  );
  assert.match(
    step.env.SKIP_UNAVAILABLE_OPTIONAL_CHANNELS,
    /inputs\.skip_snap == true/u
  );
  assert.doesNotMatch(
    release.jobs['dispatch-chocolatey'].if,
    /inputs\.skip_snap/u
  );
  const required = step.run.match(
    /required_workflows=\([\s\S]*?\n[ \t]*\)/u
  )?.[0];
  const optional = step.run.match(
    /optional_workflows=\(\)[\s\S]*?\n[ \t]*fi/u
  )?.[0];
  assert.ok(required && optional);
  for (const skip of ['false', 'true']) {
    const output = execFileSync(
      'bash',
      [
        '--noprofile',
        '--norc',
        '-euc',
        `${required}\n${optional}\nfor workflow in "\${required_workflows[@]}"; do printf 'required:%s\\n' "$workflow"; done\nfor workflow in "\${optional_workflows[@]}"; do printf 'optional:%s\\n' "$workflow"; done`,
      ],
      {
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          SKIP_UNAVAILABLE_OPTIONAL_CHANNELS: skip,
        },
      }
    )
      .trim()
      .split('\n');
    assert.deepEqual(
      output.filter((line) => line.startsWith('required:')),
      [
        'required:release-linux-packages.yml',
        'required:release-flatpak.yml',
        'required:release-aur.yml',
        'required:release-copr.yml',
      ]
    );
    assert.deepEqual(
      output.filter((line) => line.startsWith('optional:')),
      skip === 'true' ? [] : ['optional:release-snap.yml']
    );
  }
});

test('failed browser checks retain their diagnostic traces and error context', () => {
  const workflow = readWorkflow('ci.yml');
  const diagnostic = workflow.jobs.playwright.steps.find(
    (step) =>
      step.name === 'Preserve failed Playwright traces and error context'
  );
  assert.ok(diagnostic);
  assert.equal(diagnostic.if, 'failure()');
  assert.match(diagnostic.uses, /^actions\/upload-artifact@[a-f0-9]{40}$/u);
  assert.equal(diagnostic.with['retention-days'], 3);
  assert.match(diagnostic.with.path, /^test-results\/\*\*\/trace\.zip$/mu);
  assert.match(
    diagnostic.with.path,
    /^test-results\/\*\*\/error-context\.md$/mu
  );
  assert.doesNotMatch(
    diagnostic.with.path,
    /runtime-config|\.env|settings\.json/u
  );
});

test('post-publication delivery survives skipped recovery ancestors but requires successful publication', () => {
  const release = readWorkflow('release.yml');
  for (const name of [
    'promote-stable-container-aliases',
    'dispatch-chocolatey',
    'announce-discord',
  ]) {
    const job = release.jobs[name];
    assert.match(job.if, /always\(\)/u);
    assert.match(job.if, /!cancelled\(\)/u);
    assert.match(job.if, /needs\.validate-main-tag\.result == 'success'/u);
    assert.match(job.if, /needs\.publish-release\.result == 'success'/u);
    assert.ok(job.needs.includes('publish-release'));
  }
});

test('every release candidate requires exact Lumen validation before publication', () => {
  const validation = readWorkflow('lumen.yml');
  assert.equal(validation.jobs.lumen['timeout-minutes'], 120);
  assert.deepEqual(validation.on.push.branches, ['main']);
  assert.ok(validation.on.push.paths.includes('package.json'));
  assert.ok(validation.on.push.paths.includes('CHANGELOG.md'));
  assert.ok(validation.on.push.paths.includes('lumen/**'));
  assert.ok(validation.on.push.paths.includes('src/i18n/locale/**'));
  assert.ok(
    validation.on.push.paths.includes('config/i18n/locale-equivalents.json')
  );
  const release = readWorkflow('release.yml');
  const preflight = release.jobs['validate-main-tag'].steps.find((step) =>
    step.name?.startsWith('Require successful main validation')
  );
  assert.match(preflight.run, /--workflow lumen.yml --branch main/u);
  assert.match(preflight.run, /--event push --commit "\$release_sha"/u);
  assert.match(preflight.run, /if \[\[ "\$status" != success/u);
  assert.equal(release.jobs['publish-lumen'].needs, 'publish-release');
  assert.equal(
    release.jobs['publish-lumen'].uses,
    './.github/workflows/lumen-release.yml'
  );
  assert.equal(
    readWorkflow('lumen-release.yml').jobs.validate.permissions.actions,
    'read'
  );
  assert.match(
    release.jobs['announce-discord'].if,
    /needs\.publish-lumen.result == 'success'/u
  );
  assert.ok(validation.on.pull_request.paths.includes('lumen/**'));
  assert.ok(validation.on.pull_request.paths.includes('src/i18n/locale/**'));
  assert.ok(
    validation.on.pull_request.paths.includes(
      'config/i18n/locale-equivalents.json'
    )
  );
  const publisher = readWorkflow('lumen-release.yml');
  const gate = publisher.jobs.validate.steps.find(
    (step) => step.id === 'release'
  ).run;
  assert.match(gate, /for attempt in \{1\.\.20\}/u);
  assert.match(gate, /--commit "\$release_sha" --status success/u);
  assert.match(gate, /sleep 15/u);
  assert.match(gate, /publication remains blocked/u);
});

test('package dispatch matches the requested release and limits wait time', () => {
  const dispatch = readWorkflow('release.yml').jobs['dispatch-package-channels'];
  const script = dispatch.steps.find(
    (step) => step.name === 'Dispatch package workflows'
  ).run;
  assert.equal(script.split('.display_title == $title').length, 3);
  assert.match(script, /Ambiguous release dispatch/u);
  for (const name of ['linux-packages', 'flatpak', 'aur', 'copr', 'ppa', 'snap']) {
    const workflow = readWorkflow('release-' + name + '.yml');
    assert.ok(workflow['run-name'].includes(':tag:{2}'));
    assert.equal(workflow.concurrency.queue, 'max');
    assert.equal(workflow.concurrency['cancel-in-progress'], false);
    for (const job of Object.values(workflow.jobs)) {
      const step = job.steps.find((item) => item.run?.includes('gh release download'));
      assert.equal(step['timeout-minutes'], 6);
      assert.match(step.run, /for attempt in 1 2 3 4; do/u);
      assert.match(step.run, /attempt < 4/u);
    }
  }
  const snap = readWorkflow('release-snap.yml').jobs['publish-snap'];
  const auth = snap.steps.findIndex((step) => step.run?.includes('snapcraft whoami'));
  const build = snap.steps.findIndex((step) => step.uses?.startsWith('snapcore/action-build@'));
  assert.ok(auth >= 0 && auth < build);
});
