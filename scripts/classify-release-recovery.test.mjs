import { load } from 'js-yaml';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  classifyRecovery,
  latestExecutedJobs,
  matchingMacRecovery,
  reusableMacArtifact,
  validatePublishedImageRecovery,
} from './classify-release-recovery.mjs';
const fixture = () => ({
  repository: 'snapetech-org/seerrng',
  tag: 'v3.72.25',
  releaseSha: 'b'.repeat(40),
  run: {
    id: 123,
    repository: { full_name: 'snapetech-org/seerrng', id: 42 },
    path: '.github/workflows/release.yml',
    status: 'completed',
    conclusion: 'failure',
    event: 'workflow_dispatch',
    head_branch: 'main',
    head_sha: 'b'.repeat(40),
    display_title: 'action:release:pool:public:tag:v3.72.25',
  },
  jobs: [
    ...[
      'Validate main release tag',
      'Generate changelog',
      'Create draft release',
      'Publish multi-arch manifests',
      'Scan release image (linux/amd64)',
      'Scan release image (linux/arm64)',
      'Sign images and create SBOM attestations',
      'Build release assets / Validate release tag',
      ...[
        'linux x64',
        'linux arm64',
        'macos arm64',
        'macos x64',
        'windows x64',
        'windows arm64',
        'Android APK',
        'iOS Simulator release package',
        'optional Jellyfin plugin',
      ].map((x) => `Build release assets / Build ${x}`),
      'Build release assets / Upload release assets',
    ].map((name) => ({ name, conclusion: 'success' })),
    { name: 'Verify signatures and attestations', conclusion: 'failure' },
  ],
  artifacts: [
    'linux-x64',
    'linux-arm64',
    'macos-arm64',
    'macos-x64',
    'windows-x64',
    'windows-arm64',
    'android',
    'ios-simulator',
    'jellyfin-plugin',
  ].map((x) => ({
    name: 'seerrng-' + x,
    expired: false,
    digest: 'sha256:' + 'd'.repeat(64),
    workflow_run: {
      id: 123,
      head_sha: 'b'.repeat(40),
      repository_id: 42,
      head_repository_id: 42,
    },
  })),
});
test('completed signed/scanned assets permit verifier recovery only with fresh cryptographic verification', () => {
  const result = classifyRecovery(fixture());
  assert.equal(result.reverify_existing_image, true);
  assert.equal(result.announce_discord_required, true);
});
test('package recovery requires earlier successful signature verification', () => {
  const f = fixture();
  f.jobs.at(-1).conclusion = 'success';
  f.jobs.push({ name: 'Dispatch package channels', conclusion: 'failure' });
  const result = classifyRecovery(f);
  assert.equal(result.reverify_existing_image, true);
  assert.equal(result.reuse_complete_set, true);
  const verify = f.jobs.at(-2);
  verify.conclusion = 'skipped';
  assert.throws(() => classifyRecovery(f));
  verify.conclusion = 'success';
  assert.equal(result.announce_discord_required, true);
  f.jobs.push({ name: 'Announce release to Discord', conclusion: 'success' });
  assert.equal(classifyRecovery(f).announce_discord_required, false);
  f.jobs.at(-2).conclusion = 'skipped';
  assert.throws(() => classifyRecovery(f));
});
test('partial build recovery may reuse an exact-tag published image, while completed-stage recovery must', () => {
  const partial = classifyRecovery({
    ...fixture(),
    run: { ...fixture().run, conclusion: 'cancelled' },
    jobs: fixture().jobs.map((job) =>
      job.name === 'Build release assets / Build Android APK'
        ? { ...job, conclusion: 'failure' }
        : job.name === 'Verify signatures and attestations'
          ? { ...job, conclusion: 'success' }
          : job
    ),
  });
  assert.equal(partial.partial_build_recovery, true);
  assert.doesNotThrow(() => validatePublishedImageRecovery(partial, false));
  assert.doesNotThrow(() => validatePublishedImageRecovery(partial, true));

  const completed = classifyRecovery(fixture());
  assert.equal(completed.partial_build_recovery, false);
  assert.doesNotThrow(() => validatePublishedImageRecovery(completed, true));
  assert.throws(() => validatePublishedImageRecovery(completed, false));
});
test('failed or cancelled package dispatch can reuse complete assets from that exact validated run', () => {
  const f = fixture();
  f.run.conclusion = 'cancelled';
  f.run.head_sha = 'c'.repeat(40);
  recordSource(f);
  f.jobs.at(-1).conclusion = 'success';
  f.jobs.push({ name: 'Dispatch package channels', conclusion: 'failure' });
  for (const artifact of f.artifacts)
    artifact.workflow_run.head_sha = f.run.head_sha;

  const result = classifyRecovery(f);
  assert.equal(result.completed_asset_recovery, true);
  assert.equal(result.reverify_existing_image, true);
  assert.deepEqual(
    JSON.parse(result.reuse_asset_artifacts),
    f.artifacts.map(({ name }) => name)
  );
  assert.doesNotThrow(() => validatePublishedImageRecovery(result, true));

  f.artifacts[0].workflow_run.id += 1;
  assert.throws(() => classifyRecovery(f));
});
test('each required scan, signature, native platform and upload must have succeeded', () => {
  for (let i = 0; i < fixture().jobs.length - 1; i++) {
    const f = fixture();
    f.jobs[i].conclusion = 'skipped';
    assert.throws(() => classifyRecovery(f), f.jobs[i].name);
  }
});
test('every mandatory artifact must exist and remain unexpired', () => {
  for (let i = 0; i < fixture().artifacts.length; i++) {
    const f = fixture();
    f.artifacts[i].expired = true;
    assert.throws(() => classifyRecovery(f), f.artifacts[i].name);
  }
  const f = fixture();
  f.artifacts.pop();
  assert.throws(() => classifyRecovery(f));
});
test('rejects incomplete, unrelated, wrong-tag, fork and multiple-failure runs', () => {
  for (const patch of [
    { status: 'in_progress' },
    { conclusion: 'success' },
    { repository: { full_name: 'attacker/seerrng' } },
    { path: '.github/workflows/untrusted.yml' },
    { event: 'pull_request' },
    { head_branch: 'feature' },
    { display_title: 'action:release:pool:public:tag:v3.72.24' },
  ]) {
    const f = fixture();
    Object.assign(f.run, patch);
    assert.throws(() => classifyRecovery(f));
  }
  const f = fixture();
  f.jobs.push({ name: 'Something Else', conclusion: 'failure' });
  assert.throws(() => classifyRecovery(f));
});
test('legacy tag-triggered runs must match the exact release commit', () => {
  const f = fixture();
  Object.assign(f.run, { event: 'push', head_branch: f.tag });
  assert.equal(classifyRecovery(f).reverify_existing_image, true);
  f.run.head_sha = 'c'.repeat(40);
  assert.throws(() => classifyRecovery(f));
});
test('local actions are checked out at their used path with sibling verification helpers available', () => {
  const workflow = load(readFileSync('.github/workflows/release.yml', 'utf8'));
  for (const [name, job] of Object.entries(workflow.jobs)) {
    if (!job.steps) continue;
    const checkouts = [];
    for (const step of job.steps) {
      if (step.uses?.startsWith('actions/checkout@')) checkouts.push(step);
      if (!step.uses?.startsWith('./')) continue;
      const target = step.uses.slice(2);
      const matches = checkouts.filter(
        (x) => !x.with?.path || target.startsWith(x.with.path + '/')
      );
      assert(matches.length, `${name}: ${target} has no checkout`);
      const checkout = matches.at(-1),
        prefix = checkout.with?.path ? checkout.with.path + '/' : '';
      const relative = target.slice(prefix.length);
      assert(
        existsSync(relative + '/action.yml'),
        `${name}: ${relative} missing`
      );
      const sparse = checkout.with?.['sparse-checkout'];
      if (sparse)
        assert(
          sparse
            .split(/\s+/)
            .some((p) => relative === p || relative.startsWith(p + '/')),
          `${name}: sparse checkout omits ${relative}`
        );
    }
  }
});
test('verifier recovery cannot publish or dispatch packages without fresh verification', () => {
  const w = load(readFileSync('.github/workflows/release.yml', 'utf8'));
  for (const name of ['publish-release', 'dispatch-package-channels']) {
    assert.match(w.jobs[name].if, /reverify_existing_image/);
    assert.match(w.jobs[name].if, /needs\.verify\.result == 'success'/);
  }
  assert.match(w.jobs.verify.if, /needs\.publish\.result == 'success'/);
  assert.match(w.jobs.verify.if, /reverify_existing_image/);
});

test('a targeted retry uses the newest executed job and never masks a fresh failure with an old success', () => {
  const original = {
    name: 'iOS',
    id: 1,
    run_attempt: 1,
    conclusion: 'failure',
  };
  const retry = { name: 'iOS', id: 2, run_attempt: 2, conclusion: 'success' };
  assert.deepEqual(latestExecutedJobs([retry, original]), [retry]);
  const skipped = { ...retry, id: 3, run_attempt: 3, conclusion: 'skipped' };
  assert.deepEqual(latestExecutedJobs([skipped, original]), [original]);
  const failed = { ...retry, id: 4, run_attempt: 4, conclusion: 'failure' };
  assert.deepEqual(latestExecutedJobs([failed, retry, original]), [failed]);
});

test('a cancelled and unassigned macOS ARM64 build alone is eligible for archive recovery', () => {
  const f = fixture();
  f.run.conclusion = 'cancelled';
  const mac = f.jobs.find((job) => job.name.endsWith('Build macos arm64'));
  Object.assign(mac, { conclusion: 'cancelled', runner_name: '', steps: [] });
  f.jobs.find((job) => job.name.endsWith('Upload release assets')).conclusion =
    'skipped';
  f.jobs.at(-1).conclusion = 'success';
  f.artifacts = f.artifacts.filter(
    ({ name }) => name !== 'seerrng-macos-arm64'
  );
  const result = classifyRecovery(f);
  assert.equal(result.recover_macos_arm64, true);
  assert.equal(result.reverify_existing_image, true);

  mac.runner_name = 'GitHub Actions';
  assert.throws(() => classifyRecovery(f));
  mac.runner_name = '';
  f.run.head_sha = 'c'.repeat(40);
  assert.throws(() => classifyRecovery(f));
  f.run.head_sha = f.releaseSha;
  f.artifacts[0].expired = true;
  assert.throws(() => classifyRecovery(f));
});

test('cancelled single-platform failure reuses only a successful exact-source artifact', () => {
  const f = fixture();
  f.run.conclusion = 'cancelled';
  const android = f.jobs.find((job) => job.name.endsWith('Build Android APK'));
  android.conclusion = 'failure';
  for (const job of f.jobs) {
    if (
      job.name.startsWith('Build release assets / Build ') &&
      job !== android &&
      !job.name.endsWith('optional Jellyfin plugin')
    )
      job.conclusion = 'cancelled';
    if (job.name === 'Build release assets / Upload release assets')
      job.conclusion = 'cancelled';
    if (job.name === 'Verify signatures and attestations')
      job.conclusion = 'cancelled';
    if (
      [
        'Publish multi-arch manifests',
        'Scan release image (linux/amd64)',
        'Scan release image (linux/arm64)',
        'Sign images and create SBOM attestations',
      ].includes(job.name)
    )
      job.conclusion = 'cancelled';
  }
  f.artifacts = f.artifacts.filter(
    (artifact) => artifact.name === 'seerrng-jellyfin-plugin'
  );
  f.artifacts.push({
    name: 'seerrng-linux-arm64',
    expired: false,
    digest: 'sha256:' + 'd'.repeat(64),
    workflow_run: {
      id: f.run.id,
      head_sha: 'b'.repeat(40),
      repository_id: 42,
      head_repository_id: 42,
    },
  });
  const result = classifyRecovery(f);
  assert.equal(result.reverify_existing_image, true);
  assert.deepEqual(JSON.parse(result.reuse_asset_artifacts), [
    'seerrng-jellyfin-plugin',
  ]);
  assert.equal(result.reuse_windows_x64_artifact, false);
  f.artifacts[0].workflow_run.head_sha = 'c'.repeat(40);
  assert.deepEqual(JSON.parse(classifyRecovery(f).reuse_asset_artifacts), []);
});

test('dispatch recovery reuses successful assets from the exact validated run even when its main SHA differs from the tag', () => {
  const f = fixture();
  f.run.conclusion = 'cancelled';
  f.run.head_sha = 'c'.repeat(40);
  recordSource(f);
  const ios = f.jobs.find((job) =>
    job.name.endsWith('Build iOS Simulator release package')
  );
  const successfulBuilders = new Set([
    'Build release assets / Build linux x64',
    'Build release assets / Build linux arm64',
    'Build release assets / Build windows x64',
    'Build release assets / Build windows arm64',
    'Build release assets / Build Android APK',
    'Build release assets / Build optional Jellyfin plugin',
  ]);
  ios.conclusion = 'failure';
  for (const job of f.jobs) {
    if (
      job.name.startsWith('Build release assets / Build ') &&
      job !== ios &&
      !successfulBuilders.has(job.name)
    )
      job.conclusion = 'cancelled';
    if (job.name === 'Build release assets / Upload release assets')
      job.conclusion = 'cancelled';
    if (job.name === 'Verify signatures and attestations')
      job.conclusion = 'success';
  }
  f.artifacts = f.artifacts.filter(({ name }) =>
    [
      'seerrng-linux-x64',
      'seerrng-linux-arm64',
      'seerrng-windows-x64',
      'seerrng-windows-arm64',
      'seerrng-android',
      'seerrng-jellyfin-plugin',
    ].includes(name)
  );
  for (const artifact of f.artifacts)
    artifact.workflow_run.head_sha = f.run.head_sha;

  const result = classifyRecovery(f);
  assert.equal(result.partial_build_recovery, true);
  assert.equal(result.reverify_existing_image, true);
  assert.deepEqual(
    JSON.parse(result.reuse_asset_artifacts),
    f.artifacts.map(({ name }) => name)
  );

  f.artifacts[0].workflow_run.id += 1;
  assert.equal(
    JSON.parse(classifyRecovery(f).reuse_asset_artifacts).includes(
      f.artifacts[0].name
    ),
    false
  );
  f.artifacts[1].workflow_run.head_sha = f.releaseSha;
  assert.equal(
    JSON.parse(classifyRecovery(f).reuse_asset_artifacts).includes(
      f.artifacts[1].name
    ),
    false
  );
});

test('single archive recovery requires the same trusted tag, successful builder and live artifact', () => {
  const { run, repository, tag, releaseSha, jobs } = fixture();
  Object.assign(run, { id: 123, head_repository: { full_name: repository } });
  assert.ok(matchingMacRecovery(run, repository, tag, releaseSha));
  for (const patch of [
    { event: 'pull_request' },
    { head_sha: 'c'.repeat(40) },
    { head_repository: { full_name: 'other/fork' } },
    { head_branch: 'feature' },
    { display_title: 'another tag' },
  ])
    assert.equal(
      matchingMacRecovery({ ...run, ...patch }, repository, tag, releaseSha),
      false
    );
  jobs.at(-1).conclusion = 'success';
  jobs.at(-2).conclusion = 'failure';
  const artifact = {
    name: 'seerrng-macos-arm64',
    expired: false,
    digest: 'sha256:' + 'd'.repeat(64),
    workflow_run: { head_sha: releaseSha },
  };
  assert.ok(reusableMacArtifact(jobs, [artifact], releaseSha));
  for (const files of [
    [],
    [artifact, artifact],
    [{ ...artifact, expired: true }],
    [{ ...artifact, digest: null }],
    [{ ...artifact, workflow_run: {} }],
  ])
    assert.equal(reusableMacArtifact(jobs, files, releaseSha), false);
  jobs.find((j) => j.name.endsWith('Build macos arm64')).conclusion =
    'cancelled';
  assert.equal(reusableMacArtifact(jobs, [artifact], releaseSha), false);
});
test('single downloads keep the archive owner directory used by inventory checks', () => {
  const { jobs } = load(
    readFileSync('.github/workflows/release-assets.yml', 'utf8')
  );
  const step = jobs.publish.steps.find(
    (step) => step.with?.name === 'seerrng-macos-arm64'
  );
  assert.equal(step.with.path, 'dist-release/downloaded/seerrng-macos-arm64');
  assert.match(
    step.with['run-id'],
    /inputs.mac_archive_run_id \|\| github.run_id/
  );
  assert.match(jobs.build.if, /inputs.mac_archive_run_id == ''/);
});

function recordSource(f) {
  const gate = f.jobs.find((job) =>
    job.name === 'Build release assets / Validate release tag'
  );
  gate.steps = [
    { name: 'Qualified release source ' + f.releaseSha, conclusion: 'success' },
  ];
  return gate;
}

test('recovery on a later main revision requires evidence for that exact tag commit', () => {
  const f = fixture();
  f.run.head_sha = 'c'.repeat(40);
  for (const file of f.artifacts) file.workflow_run.head_sha = f.run.head_sha;
  assert.throws(() => classifyRecovery(f), /exact release source/);
  const gate = recordSource(f);
  assert.equal(classifyRecovery(f).reuse_complete_set, true);
  gate.steps[0].name = 'Qualified release source ' + 'd'.repeat(40);
  assert.throws(() => classifyRecovery(f), /exact release source/);
});

test('complete-set reuse rejects duplicate, foreign or unverified archives', () => {
  for (const invalid of [
    (f) => f.artifacts.push(f.artifacts[0]),
    (f) => { f.artifacts[0].workflow_run.id++; },
    (f) => { f.artifacts[0].workflow_run.repository_id++; },
    (f) => { f.artifacts[0].digest = ''; },
    (f) => { f.artifacts.push({ name: 'seerrng-ios-appstore', expired: false }); },
  ]) {
    const f = fixture();
    invalid(f);
    assert.throws(() => classifyRecovery(f));
  }
});

test('complete sets skip all builders but still pass inventory and fresh verification', () => {
  const release = load(readFileSync('.github/workflows/release.yml', 'utf8')).jobs;
  const assets = load(readFileSync('.github/workflows/release-assets.yml', 'utf8')).jobs;
  for (const id of ['build', 'build-android', 'build-ios', 'build-jellyfin-plugin']) {
    assert.match(assets[id].if, /inputs\.reuse_complete_set != true/);
    assert.ok(assets.publish.if.includes("needs." + id + ".result == 'skipped'"));
  }
  assert.match(release['build-release-assets'].with.reuse_complete_set, /outputs\.reuse_complete_set/);
  assert.match(release.verify.if, /needs\.sign\.result == 'success' &&/);
  assert.ok(assets.publish.steps.some((s) => s.name === 'Verify archive inventory and checksums'));
  const download = assets.publish.steps.find((s) => s.name.startsWith('Download completed archives'));
  assert.match(download.if, /inputs\.reuse_complete_set/);
  assert.match(download.with['run-id'], /inputs\.reuse_from_run_id/);
});
