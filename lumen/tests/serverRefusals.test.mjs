/* eslint-disable no-relative-import-paths/no-relative-import-paths */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setLiveTranslator } from '../src/i18n/liveMessages.ts';
import {
  SERVER_REFUSALS,
  localizeServerMessage,
} from '../src/serverRefusals.ts';

const repo = new URL('../../', import.meta.url);
// SERVER_SOURCE points at a SeerrNG checkout when Lumen is tested on its own.
const serverRoot = process.env.SERVER_SOURCE
  ? new URL(`file://${process.env.SERVER_SOURCE.replace(/\/?$/, '/')}`)
  : repo;
const read = (file) => readFileSync(new URL(file, repo), 'utf8');
const overrides = JSON.parse(read('lumen/i18n-overrides.json'));
const keys = new Set(JSON.parse(read('lumen/i18n-keys.json')));

test('every mapped refusal is a sentence the server really sends', (t) => {
  const readServer = (file) => readFileSync(new URL(file, serverRoot), 'utf8');
  let gate;
  try {
    gate = readServer('server/lib/experienceRequestGate.ts');
  } catch {
    t.skip('no SeerrNG server source here (set SERVER_SOURCE)');
    return;
  }
  const server = [
    gate,
    readServer('server/entity/MediaRequest.ts'),
    readServer('server/lib/liveTv/recordings.ts'),
  ].join('\n');
  for (const sentence of Object.keys(SERVER_REFUSALS))
    assert.ok(server.includes(sentence), `server no longer sends: ${sentence}`);
  // and every profile sentence the gate sends is mapped
  for (const [, sentence] of gate.matchAll(/return '(Your profile[^']+)'/g))
    assert.ok(
      SERVER_REFUSALS[sentence],
      `not translated in Lumen: ${sentence}`
    );
});

test('refusals have English, French and Arabic text', () => {
  for (const id of Object.values(SERVER_REFUSALS)) {
    assert.ok(keys.has(id), `${id} missing from i18n-keys.json`);
    for (const locale of ['en', 'fr', 'ar'])
      assert.ok(overrides[locale]?.[id], `${id} has no ${locale} text`);
  }
});

test('known refusals are translated, other messages pass through', () => {
  setLiveTranslator((id, fallback) => overrides.fr[id] ?? fallback);
  assert.equal(
    localizeServerMessage('Your profile does not allow requesting music.'),
    overrides.fr['lumen.refusal.music']
  );
  assert.equal(localizeServerMessage('Something else.'), 'Something else.');
  setLiveTranslator((_id, fallback) => fallback);
  assert.equal(
    localizeServerMessage('Your profile does not allow requesting music.'),
    'Your profile does not allow requesting music.'
  );
});
