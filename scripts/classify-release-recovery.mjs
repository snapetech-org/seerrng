import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const macArmJob = 'Build release assets / Build macos arm64';
const assetUploadJob = 'Build release assets / Upload release assets';
const macArmArtifact = 'seerrng-macos-arm64';
const sharedJobs = [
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
  ].map((name) => `Build release assets / Build ${name}`),
  assetUploadJob,
];
const artifactsRequired = [
  'seerrng-linux-x64',
  'seerrng-linux-arm64',
  macArmArtifact,
  'seerrng-macos-x64',
  'seerrng-windows-x64',
  'seerrng-windows-arm64',
  'seerrng-android',
  'seerrng-ios-simulator',
  'seerrng-jellyfin-plugin',
];

export function latestExecutedJobs(jobs) {
  const selected = new Map();
  for (const job of [...jobs].sort(
    (a, b) =>
      (a.run_attempt ?? 0) - (b.run_attempt ?? 0) || (a.id ?? 0) - (b.id ?? 0)
  )) {
    if (job.conclusion === 'skipped' && selected.has(job.name)) continue;
    selected.set(job.name, job);
  }
  return [...selected.values()];
}

export function validatePublishedImageRecovery(recovery, reusePublishedImage) {
  if (!recovery.partial_build_recovery) {
    assert.equal(
      reusePublishedImage,
      true,
      'Completed asset or package recovery must reuse the published image'
    );
  }
}

export function classifyRecovery({
  run,
  jobs,
  artifacts,
  repository,
  tag,
  releaseSha,
}) {
  assert.match(repository, /^[\w.-]+\/[\w.-]+$/);
  assert.match(tag, /^v[0-9][0-9A-Za-z._+-]{0,126}$/);
  assert.match(releaseSha, /^[a-f0-9]{40}$/);
  assert.equal(run.repository?.full_name, repository);
  assert.equal(run.path, '.github/workflows/release.yml');
  assert.equal(run.status, 'completed');
  assert(Number.isSafeInteger(run.id));
  assert.match(run.head_sha, /^[a-f0-9]{40}$/);
  assert(
    (run.event === 'push' &&
      run.head_branch === tag &&
      run.head_sha === releaseSha) ||
      (run.event === 'workflow_dispatch' &&
        run.head_branch === 'main' &&
        run.display_title === `action:release:pool:public:tag:${tag}`),
    'Previous run is not the matching trusted release'
  );
  assert(Number.isSafeInteger(run.repository.id));
  // A dispatch runs main's workflow. Its head SHA need not be the built tag.
  // A previous run on another main revision must prove which tag it checked out.
  const sourceChecks = jobs.filter(
    (j) => j.name === 'Build release assets / Validate release tag' &&
      j.conclusion === 'success'
  );
  for (const check of sourceChecks) {
    const stamps = (check.steps ?? []).filter((step) =>
      step.name?.startsWith('Qualified release source ')
    );
    if (run.head_sha !== releaseSha || stamps.length) {
      assert(
        stamps.length === 1 && stamps[0].conclusion === 'success' &&
          stamps[0].name === `Qualified release source ${releaseSha}`,
        'Original run does not prove the exact release source'
      );
    }
  }
  jobs = latestExecutedJobs(jobs);
  const failed = jobs
    .filter((job) => job.conclusion === 'failure')
    .map((job) => job.name);
  const macArmBuild = jobs.find((job) => job.name === macArmJob);
  const builderJobs = sharedJobs.filter((name) =>
    name.startsWith('Build release assets / Build ')
  );
  const failedBuilders = failed.filter((name) => builderJobs.includes(name));
  const partialBuildRecovery =
    run.conclusion === 'cancelled' &&
    failed.length === 1 &&
    failedBuilders.length === 1 &&
    [
      'Validate main release tag',
      'Generate changelog',
      'Create draft release',
      'Build release assets / Validate release tag',
    ].every((name) =>
      jobs.some((job) => job.name === name && job.conclusion === 'success')
    );
  const packageDispatch = jobs.find(
    (job) => job.name === 'Dispatch package channels'
  );
  const completedAssetRecoveryCandidate =
    run.conclusion === 'cancelled' &&
    ((failed.length === 0 && packageDispatch?.conclusion === 'cancelled') ||
      (failed.length === 1 &&
        failed[0] === 'Dispatch package channels' &&
        packageDispatch?.conclusion === 'failure')) &&
    builderJobs.every((name) =>
      jobs.some((job) => job.name === name && job.conclusion === 'success')
    ) &&
    jobs.some(
      (job) => job.name === assetUploadJob && job.conclusion === 'success'
    );
  const recoverMacArm =
    run.conclusion === 'cancelled' &&
    run.head_sha === releaseSha &&
    failed.length === 0 &&
    macArmBuild?.conclusion === 'cancelled' &&
    !macArmBuild.runner_name &&
    macArmBuild.steps?.length === 0 &&
    !artifacts.some((artifact) => artifact.name === macArmArtifact);
  const releaseFiles = artifacts.filter(({ name }) => name.startsWith('seerrng-'));
  assert.equal(
    new Set(releaseFiles.map(({ name }) => name)).size, releaseFiles.length,
    'Ambiguous duplicate release artifact'
  );
  const reusableArtifacts = releaseFiles
    .filter((artifact) => {
      const builders = {
        'seerrng-linux-x64': 'linux x64',
        'seerrng-linux-arm64': 'linux arm64',
        'seerrng-macos-arm64': 'macos arm64',
        'seerrng-macos-x64': 'macos x64',
        'seerrng-windows-x64': 'windows x64',
        'seerrng-windows-arm64': 'windows arm64',
        'seerrng-android': 'Android APK',
        'seerrng-ios-simulator': 'iOS Simulator release package',
        'seerrng-ios-adhoc': 'iOS Simulator release package',
        'seerrng-ios-appstore': 'iOS Simulator release package',
        'seerrng-jellyfin-plugin': 'optional Jellyfin plugin',
      };
      if (!Object.hasOwn(builders, artifact.name)) return false;
      const builder = `Build release assets / Build ${builders[artifact.name]}`;
      const successfulBuilder = jobs.some(
        (job) => job.name === builder && job.conclusion === 'success'
      );
      return (
        successfulBuilder &&
        artifact.expired === false &&
        artifact.workflow_run?.id === run.id &&
        artifact.workflow_run?.head_sha === run.head_sha &&
        /^sha256:[a-f0-9]{64}$/.test(artifact.digest ?? '') &&
        artifact.workflow_run?.repository_id === run.repository?.id &&
        artifact.workflow_run?.head_repository_id === run.repository?.id
      );
    })
    .map((artifact) => artifact.name);
  const completedAssetRecovery =
    completedAssetRecoveryCandidate &&
    artifactsRequired.every((name) => reusableArtifacts.includes(name));
  const reusableAssetRecovery = partialBuildRecovery || completedAssetRecovery;
  if (!recoverMacArm && !reusableAssetRecovery) {
    assert.equal(run.conclusion, 'failure');
    assert.equal(
      failed.length,
      1,
      'Recovery requires exactly one failed stage'
    );
    assert(
      [
        'Verify signatures and attestations',
        'Dispatch package channels',
      ].includes(failed[0]),
      'Recovery supports completed assets with verifier or package-dispatch failure'
    );
  }
  const reverify =
    recoverMacArm ||
    reusableAssetRecovery ||
    failed[0] === 'Verify signatures and attestations';
  const required = [
    ...sharedJobs.filter(
      (name) =>
        (!recoverMacArm || ![macArmJob, assetUploadJob].includes(name)) &&
        (!reusableAssetRecovery ||
          [
            'Validate main release tag',
            'Generate changelog',
            'Create draft release',
            'Build release assets / Validate release tag',
          ].includes(name))
    ),
    ...(reverify ? [] : ['Verify signatures and attestations']),
  ];
  for (const name of required)
    assert(
      jobs.some((job) => job.name === name && job.conclusion === 'success'),
      `Required qualified stage missing: ${name}`
    );
  const announcementJob = jobs.find(
    (job) => job.name === 'Announce release to Discord'
  );
  for (const name of artifactsRequired
    .filter((name) => !recoverMacArm || name !== macArmArtifact)
    .filter(
      (name) => !reusableAssetRecovery || reusableArtifacts.includes(name)
    ))
    assert(
      reusableArtifacts.includes(name),
      `Required unexpired artifact missing: ${name}`
    );
  if (!partialBuildRecovery) {
    assert.equal(reusableArtifacts.length, releaseFiles.length,
      'An archive does not belong to the validated source run');
  }
  return {
    // Even package-only recovery must enter the normal downstream gates.
    // Prior package failures still require the previous verifier above.
    reverify_existing_image: true,
    reuse_complete_set: !partialBuildRecovery && !recoverMacArm,
    recover_macos_arm64: recoverMacArm,
    announce_discord_required: announcementJob?.conclusion !== 'success',
    reuse_windows_x64_artifact: reusableArtifacts.includes(
      'seerrng-windows-x64'
    ),
    reuse_windows_arm64_artifact: reusableArtifacts.includes(
      'seerrng-windows-arm64'
    ),
    reuse_asset_artifacts: JSON.stringify(reusableArtifacts),
    partial_build_recovery: partialBuildRecovery,
    completed_asset_recovery: completedAssetRecovery,
  };
}

// A single-archive recovery can complete the build and fail while assembling
// the release. Only reuse an immutable artifact from that exact tagged source.
export function matchingMacRecovery(run, repository, tag, releaseSha) {
  return (
    run.repository?.full_name === repository &&
    run.head_repository?.full_name === repository &&
    run.path === '.github/workflows/release.yml' &&
    run.event === 'workflow_dispatch' &&
    run.head_branch === 'main' &&
    run.head_sha === releaseSha &&
    run.status === 'completed' &&
    run.conclusion === 'failure' &&
    Number.isSafeInteger(run.id) &&
    run.display_title === `action:release:pool:public:tag:${tag}`
  );
}

export function reusableMacArtifact(jobs, artifacts, releaseSha) {
  const latest = latestExecutedJobs(jobs);
  const archives = artifacts.filter((a) => a.name === macArmArtifact);
  return (
    [
      macArmJob,
      'Validate main release tag',
      'Build release assets / Validate release tag',
      'Verify signatures and attestations',
    ].every((name) =>
      latest.some((j) => j.name === name && j.conclusion === 'success')
    ) &&
    latest.some(
      (j) => j.name === assetUploadJob && j.conclusion === 'failure'
    ) &&
    latest.every(
      (j) => j.conclusion !== 'failure' || j.name === assetUploadJob
    ) &&
    archives.length === 1 &&
    archives[0].expired === false &&
    archives[0].workflow_run?.head_sha === releaseSha &&
    /^sha256:[a-f0-9]{64}$/.test(archives[0].digest)
  );
}

function main() {
  const repository = process.env.REPO,
    id = process.env.REUSE_FROM_RUN_ID,
    tag = process.env.RELEASE_TAG;
  assert.match(repository ?? '', /^[\w.-]+\/[\w.-]+$/);
  assert.match(id ?? '', /^\d+$/);
  const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' }).trim();
  const git = (...args) =>
    execFileSync('git', args, { encoding: 'utf8' }).trim();
  assert.match(tag ?? '', /^v[0-9][0-9A-Za-z._+-]{0,126}$/);
  const releaseSha = git('rev-parse', `refs/tags/${tag}^{commit}`);
  assert.equal(git('rev-parse', 'HEAD'), releaseSha);
  const run = JSON.parse(gh('api', `repos/${repository}/actions/runs/${id}`));
  assert.equal(String(run.id), id);
  const jobs = JSON.parse(
    gh(
      'api',
      `repos/${repository}/actions/runs/${id}/jobs?filter=all&per_page=100`,
      '--paginate',
      '--slurp'
    )
  ).flatMap((page) => page.jobs);
  const artifacts = JSON.parse(
    gh(
      'api',
      `repos/${repository}/actions/runs/${id}/artifacts?per_page=100`,
      '--paginate',
      '--slurp'
    )
  ).flatMap((page) => page.artifacts);
  const result = classifyRecovery({
    run,
    jobs,
    artifacts,
    repository,
    tag,
    releaseSha,
  });
  validatePublishedImageRecovery(
    result,
    process.env.REUSE_PUBLISHED_IMAGE === 'true'
  );
  if (result.recover_macos_arm64) {
    const candidates = JSON.parse(
      gh(
        'api',
        `repos/${repository}/actions/workflows/release.yml/runs?head_sha=${releaseSha}&event=workflow_dispatch&status=failure&per_page=100`
      )
    ).workflow_runs;
    for (const candidate of candidates) {
      if (!matchingMacRecovery(candidate, repository, tag, releaseSha))
        continue;
      const base = `repos/${repository}/actions/runs/${candidate.id}`;
      const builds = JSON.parse(
        gh('api', base + '/jobs?filter=all&per_page=100')
      );
      if (builds.total_count !== builds.jobs.length) continue;
      const files = JSON.parse(gh('api', base + '/artifacts?per_page=100'));
      if (
        files.total_count !== files.artifacts.length ||
        !reusableMacArtifact(builds.jobs, files.artifacts, releaseSha)
      )
        continue;
      result.mac_archive_run_id = String(candidate.id);
      break;
    }
  }
  git('merge-base', '--is-ancestor', releaseSha, run.head_sha);
  git('merge-base', '--is-ancestor', run.head_sha, 'origin/main');
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    Object.entries(result)
      .map(([key, value]) => `${key}=${value}\n`)
      .join('')
  );
  console.log(
    `Validated matching release artifacts; fresh image verification required: ${result.reverify_existing_image}`
  );
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main();
