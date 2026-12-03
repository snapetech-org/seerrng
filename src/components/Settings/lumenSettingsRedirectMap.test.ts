import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { it as test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  CLASSIC_SETTINGS_TO_LUMEN,
  resolveClassicSettingsLumenHref,
} from './lumenSettingsRedirectMap';

// The classic (Next.js) settings pages point to Lumen; this lives with the
// classic UI so it runs where that code ships.
const repoRoot = resolve(
  fileURLToPath(new URL('.', import.meta.url)),
  '../../..'
);

test('classic settings map points every classic page to a valid fixed Lumen admin route', () => {
  assert.equal(resolveClassicSettingsLumenHref('/settings'), '/lumen/admin');
  assert.equal(
    resolveClassicSettingsLumenHref('/settings/main'),
    '/lumen/admin/general'
  );
  assert.equal(
    resolveClassicSettingsLumenHref('/settings/users'),
    '/lumen/admin/users'
  );
  assert.equal(
    resolveClassicSettingsLumenHref('/settings/categories'),
    '/lumen/admin/categories'
  );
  assert.equal(
    resolveClassicSettingsLumenHref('/settings/plex'),
    '/lumen/admin/media-libraries'
  );
  assert.equal(
    resolveClassicSettingsLumenHref('/settings/jellyfin'),
    '/lumen/admin/media-libraries'
  );
  assert.equal(
    resolveClassicSettingsLumenHref('/settings/services'),
    '/lumen/admin/section/apps'
  );
  assert.equal(
    resolveClassicSettingsLumenHref('/settings/services', 'prowlarr'),
    '/lumen/admin/prowlarr'
  );
  assert.equal(
    resolveClassicSettingsLumenHref('/settings/notifications/discord'),
    '/lumen/admin/notifications/discord'
  );

  for (const target of Object.values(CLASSIC_SETTINGS_TO_LUMEN)) {
    assert.match(target, /^\/lumen\/admin(?:\/[a-z0-9-]+)*$/);
  }
});

test('classic settings redirect map prevents open redirects or injected targets', () => {
  for (const unsafe of [
    'https://evil.example/phish',
    '//evil.example',
    'javascript:alert(1)',
    '/settings/../../etc/passwd',
    '/settings/services?next=https://evil.example',
  ]) {
    assert.equal(resolveClassicSettingsLumenHref(unsafe), '/lumen/admin');
  }
  assert.equal(
    resolveClassicSettingsLumenHref(
      '/settings/services',
      'https://evil.example/prowlarr'
    ),
    '/lumen/admin/section/apps'
  );
});

test('SettingsLayout renders the classic-to-Lumen banner and registers messages in en.json', async () => {
  const layoutSource = await readFile(
    resolve(repoRoot, 'src/components/Settings/SettingsLayout.tsx'),
    'utf8'
  );
  assert.match(layoutSource, /data-testid="lumen-settings-banner"/);
  assert.match(layoutSource, /resolveClassicSettingsLumenHref/);
  // a plain link: Lumen is a separate app, never a Next.js client route
  assert.match(layoutSource, /<a\s+href=\{lumenSettingsHref\}/);
  assert.match(layoutSource, /These settings are now managed in Lumen/);

  const english = JSON.parse(
    await readFile(resolve(repoRoot, 'src/i18n/locale/en.json'), 'utf8')
  );
  assert.equal(
    english['components.Settings.managedInLumenTitle'],
    'These settings are now managed in Lumen'
  );
  assert.equal(english['components.Settings.openInLumen'], 'Open in Lumen');
  assert.equal(
    typeof english['components.Settings.managedInLumenDescription'],
    'string'
  );
});
