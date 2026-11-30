import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MAX_RELEASE_BODY_LENGTH,
  prepareReleaseBody,
} from './prepare-release-body.mjs';

test('release body retains curated notes and links the full commit history', () => {
  const notes = '### User-facing changes\n\n- **Fixed:** A repaired behavior.';
  const body = prepareReleaseBody({
    tag: 'v3.72.41',
    previousTag: 'v3.72.40',
    repository: 'snapetech-org/seerrng',
    serverUrl: 'https://github.com',
    notes,
  });

  assert.ok(body.includes(notes));
  assert.ok(
    body.includes(
      'https://github.com/snapetech-org/seerrng/compare/v3.72.40...v3.72.41'
    )
  );
  assert.ok(body.length <= MAX_RELEASE_BODY_LENGTH);
});

test('release body fails before GitHub rejects an oversized body', () => {
  assert.throws(
    () =>
      prepareReleaseBody({
        tag: 'v3.72.41',
        previousTag: 'v3.72.40',
        repository: 'snapetech-org/seerrng',
        serverUrl: 'https://github.com',
        notes: 'x'.repeat(MAX_RELEASE_BODY_LENGTH),
      }),
    /maximum allowed is 120000/u
  );
});
