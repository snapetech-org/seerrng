// Setting help is plain TypeScript run straight from src (node strips types).
/* eslint-disable no-relative-import-paths/no-relative-import-paths */
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { SETTINGS_REGISTRY } from '../src/settings/registry.ts';
import {
  resolveSettingHelp,
  SETTING_HELP,
} from '../src/settings/settingHelp.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repo = resolve(root, '..');
const keys = new Set(
  JSON.parse(await readFile(resolve(root, 'i18n-keys.json'), 'utf8'))
);
const overrides = JSON.parse(
  await readFile(resolve(root, 'i18n-overrides.json'), 'utf8')
);
const native = Object.fromEntries(
  await Promise.all(
    ['en', 'fr', 'ar'].map(async (locale) => [
      locale,
      JSON.parse(
        await readFile(resolve(repo, `src/i18n/locale/${locale}.json`), 'utf8')
      ),
    ])
  )
);
const translated = (locale, key) =>
  typeof overrides[locale]?.[key] === 'string' ||
  typeof native[locale]?.[key] === 'string';
const registryById = new Map(SETTINGS_REGISTRY.map((item) => [item.id, item]));

async function sourceFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await sourceFiles(file)));
    else if (/\.tsx?$/.test(entry.name)) files.push(file);
  }
  return files;
}

test('every setting help entry has a short help line and a detail text', () => {
  assert.ok(SETTING_HELP.size >= 250);
  for (const [id, spec] of SETTING_HELP) {
    assert.equal(spec.id, id);
    assert.ok(spec.help.trim(), `${id} has a help line`);
    assert.ok(spec.details.trim(), `${id} has details`);
    assert.ok(
      !/<\/?[a-z][^>]*>/i.test(spec.help + spec.details),
      `${id} is plain text`
    );
    assert.ok(
      spec.help.length <= 160,
      `${id} help line stays one short line (${spec.help.length})`
    );
  }
});

test('registry help is the single source for rows that have a registry entry', () => {
  for (const [id, spec] of SETTING_HELP) {
    if (!spec.registryId) continue;
    const entry = registryById.get(spec.registryId);
    assert.ok(entry, `${id} points at a registry entry`);
    assert.equal(spec.helpKey, entry.helpKey, `${id} reuses the registry key`);
    assert.equal(spec.help, entry.help, `${id} reuses the registry text`);
  }
  const t = (_key, fallback) => fallback;
  const sample = SETTINGS_REGISTRY.find((entry) => SETTING_HELP.has(entry.id));
  assert.ok(sample);
  assert.equal(
    resolveSettingHelp({ t, registryId: sample.id }).help,
    sample.help
  );
});

test('help text is registered and translated in English, French, and Arabic', () => {
  for (const [id, spec] of SETTING_HELP) {
    for (const key of [spec.helpKey, spec.detailsKey]) {
      assert.ok(keys.has(key), `${id}: ${key} is registered`);
      for (const locale of ['en', 'fr', 'ar'])
        assert.ok(translated(locale, key), `${id}: ${locale} ${key}`);
    }
  }
  for (const key of [
    'lumen.helpTip.aria',
    'lumen.helpTip.detailsAria',
    'lumen.helpTip.close',
    'lumen.helpTip.thisSetting',
  ])
    for (const locale of ['en', 'fr', 'ar'])
      assert.ok(translated(locale, key), `${locale} ${key}`);
});

test('resolveSettingHelp prefers explicit text, then the catalog, then the help line', () => {
  const t = (key, fallback, values) =>
    (fallback ?? key).replace(/\{(\w+)\}/g, (_, name) => values?.[name] ?? '');
  const [id, spec] = [...SETTING_HELP].find(([, item]) => !item.registryId);
  assert.deepEqual(resolveSettingHelp({ t, helpId: id }), {
    help: spec.help,
    details: spec.details,
  });
  assert.deepEqual(
    resolveSettingHelp({
      t,
      helpId: id,
      helpKey: 'lumen.test.only',
      help: 'Only {count}.',
      helpValues: { count: 3 },
    }),
    { help: 'Only 3.', details: spec.details }
  );
  assert.deepEqual(resolveSettingHelp({ t, help: 'Just this.' }), {
    help: 'Just this.',
    details: 'Just this.',
  });
  assert.deepEqual(resolveSettingHelp({ t }), { help: '', details: '' });
});

test('every helpId and registryId used by a setting row exists', async () => {
  const unknown = [];
  let rows = 0;
  for (const file of await sourceFiles(resolve(root, 'src'))) {
    const source = await readFile(file, 'utf8');
    for (const match of source.matchAll(
      /\b(helpId|registryId)=["']([^"']+)["']/g
    )) {
      rows++;
      const [, kind, id] = match;
      const known =
        kind === 'helpId'
          ? SETTING_HELP.has(id)
          : registryById.has(id) || SETTING_HELP.has(id);
      if (!known) unknown.push(`${file.slice(root.length)}: ${kind}=${id}`);
    }
  }
  assert.ok(rows > 150, `setting rows found (${rows})`);
  assert.deepEqual(unknown, []);
});
