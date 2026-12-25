import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(
  new URL('./check-changelog-tags.mjs', import.meta.url)
);

const runCheck = (changelog) => {
  const directory = mkdtempSync(
    path.join(tmpdir(), 'seerrng-changelog-check-')
  );
  try {
    writeFileSync(
      path.join(directory, 'package.json'),
      JSON.stringify({ version: '3.0.0' })
    );
    writeFileSync(path.join(directory, 'CHANGELOG.md'), changelog);
    execFileSync('git', ['init', '-q'], { cwd: directory });
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Changelog Test',
        '-c',
        'user.email=changelog-test@example.invalid',
        'commit',
        '--allow-empty',
        '-qm',
        'test fixture',
      ],
      { cwd: directory }
    );
    execFileSync('git', ['tag', 'v3.0.0'], { cwd: directory });
    return spawnSync(process.execPath, [scriptPath], {
      cwd: directory,
      encoding: 'utf8',
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};

test('changelog tag check rejects links with an empty GitHub owner/repository', () => {
  const result = runCheck(
    '## [3.0.0](https://github.com///compare/v2.9.9..v3.0.0)\n'
  );

  assert.equal(result.status, 1);
  assert.match(result.stderr, /empty owner\/repository/u);
});

test('changelog tag check accepts complete GitHub repository links', () => {
  const result = runCheck(
    '## [3.0.0](https://github.com/snapetech-org/seerrng/compare/v2.9.9..v3.0.0)\n'
  );

  assert.equal(result.status, 0, result.stderr);
});
