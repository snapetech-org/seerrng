// The registry is plain TypeScript run straight from src (node strips types).
/* eslint-disable no-relative-import-paths/no-relative-import-paths */
import assert from 'node:assert/strict';
import test from 'node:test';
import { EXPERIENCE_TEMPLATES } from '../src/experience.ts';
import {
  ADMIN_SECTIONS,
  damerauLevenshtein,
  entryHref,
  filterSettingsEntries,
  searchSettings,
  SECTION_KEYS,
  SETTINGS_REGISTRY,
  YOU_SEARCH_SECTIONS,
} from '../src/settings/registry.ts';
import { youPageView } from '../src/youPage.ts';

const ADMIN = 2;
const MANAGE_SETTINGS = 4;
const MEMBER = 32;

test('registry entries have valid unique kebab-case ids, sections, paths, and descriptions', () => {
  const seenIds = new Set();
  const allowedAdmin = new Set(ADMIN_SECTIONS);
  const allowedYou = new Set(YOU_SEARCH_SECTIONS);

  assert.equal(ADMIN_SECTIONS.length, 10);
  assert.equal(YOU_SEARCH_SECTIONS.length, 7);
  assert.ok(SETTINGS_REGISTRY.length >= 90);

  for (const entry of SETTINGS_REGISTRY) {
    assert.match(entry.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.equal(seenIds.has(entry.id), false, `duplicate id: ${entry.id}`);
    seenIds.add(entry.id);

    assert.ok(entry.title.trim().length > 0, `empty title: ${entry.id}`);
    assert.ok(entry.titleKey.trim().length > 0, `empty titleKey: ${entry.id}`);
    assert.ok(entry.help.trim().length > 0, `empty help: ${entry.id}`);
    assert.ok(entry.helpKey.trim().length > 0, `empty helpKey: ${entry.id}`);
    assert.ok(entry.keywords.length > 0, `missing keywords: ${entry.id}`);
    assert.ok(entry.path.startsWith('/'), `invalid path: ${entry.id}`);
    assert.ok(
      SECTION_KEYS[entry.section],
      `missing section key: ${entry.section}`
    );

    if (entry.audience === 'admin' && entry.scope === 'admin') {
      assert.ok(
        allowedAdmin.has(entry.section),
        `invalid admin section ${entry.section} for ${entry.id}`
      );
    } else {
      assert.ok(
        allowedYou.has(entry.section),
        `invalid you section ${entry.section} for ${entry.id}`
      );
    }

    const href = entryHref(entry);
    assert.ok(href.startsWith('/'));
    if (entry.anchor) {
      assert.equal(href, `${entry.path}#${entry.anchor}`);
    } else {
      assert.equal(href, entry.path);
    }
  }
});

test('searchSettings ranks title matches ahead of keywords and help, capped at 8', () => {
  const customEntries = [
    {
      id: 'help-only',
      title: 'Unrelated Option',
      titleKey: 'k1',
      help: 'Adjusts proxy behavior for outbound traffic.',
      helpKey: 'h1',
      keywords: ['network'],
      path: '/admin/network',
      anchor: 'a',
      section: 'System',
      audience: 'admin',
      scope: 'admin',
    },
    {
      id: 'keyword-only',
      title: 'Outbound Routing',
      titleKey: 'k2',
      help: 'Routes external requests.',
      helpKey: 'h2',
      keywords: ['proxy'],
      path: '/admin/network',
      anchor: 'b',
      section: 'System',
      audience: 'admin',
      scope: 'admin',
    },
    {
      id: 'title-hit',
      title: 'Proxy Server',
      titleKey: 'k3',
      help: 'Configure upstream server.',
      helpKey: 'h3',
      keywords: ['network'],
      path: '/admin/network',
      anchor: 'c',
      section: 'System',
      audience: 'admin',
      scope: 'admin',
    },
  ];

  const ranked = searchSettings('proxy', customEntries);
  assert.deepEqual(
    ranked.results.map((r) => r.entry.id),
    ['title-hit', 'keyword-only', 'help-only']
  );

  const many = searchSettings('notifications', SETTINGS_REGISTRY, { limit: 8 });
  assert.ok(many.results.length <= 8);
  assert.ok(many.results.length > 0);
});

test('searchSettings finds synonym matches and offers did-you-mean typos', () => {
  const uhd = searchSettings('uhd', SETTINGS_REGISTRY);
  assert.equal(uhd.results[0]?.entry.id, 'admin-4k-requests');

  const typoTheme = searchSettings('thme', SETTINGS_REGISTRY);
  assert.ok(typoTheme.didYouMean);
  assert.equal(typoTheme.didYouMean.term.toLowerCase(), 'theme');

  const typoProwlarr = searchSettings('prowalr', SETTINGS_REGISTRY);
  assert.ok(typoProwlarr.didYouMean);
  assert.match(typoProwlarr.didYouMean.term.toLowerCase(), /prowlarr/);

  const firstEpisode = searchSettings('first episode', SETTINGS_REGISTRY);
  assert.equal(firstEpisode.results[0]?.entry.id, 'you-tv-first-episode');

  assert.equal(damerauLevenshtein('pelx', 'plex'), 1);
});

test('filterSettingsEntries restricts non-admins and honors youPage hidden sections', () => {
  const adminAll = filterSettingsEntries(SETTINGS_REGISTRY, {
    isAdmin: true,
    youView: youPageView(
      { hidePage: true, hideSections: ['appearance', 'play', 'requesting'] },
      ADMIN
    ),
  });
  assert.equal(adminAll.length, SETTINGS_REGISTRY.length);

  // Manage Settings is not treated as Admin and obeys hidden You sections
  const manageSettingsVisible = filterSettingsEntries(SETTINGS_REGISTRY, {
    isAdmin: false,
    youView: youPageView(
      { hideSections: ['appearance', 'play'] },
      MANAGE_SETTINGS
    ),
  });
  assert.equal(
    manageSettingsVisible.some((e) => e.audience === 'admin'),
    false
  );
  assert.equal(
    manageSettingsVisible.some((e) => e.youSection === 'appearance'),
    false
  );
  assert.equal(
    manageSettingsVisible.some((e) => e.youSection === 'play'),
    false
  );
  assert.equal(
    manageSettingsVisible.some((e) => e.youSection === 'requesting'),
    true
  );

  // When whole You page is hidden for members, You-page-gated entries disappear
  const hiddenPageVisible = filterSettingsEntries(SETTINGS_REGISTRY, {
    isAdmin: false,
    youView: youPageView({ hidePage: true }, MEMBER),
  });
  assert.equal(
    hiddenPageVisible.some((e) => Boolean(e.youSection)),
    false
  );
});

test('searchSettings Looking for respects member audience filtering', () => {
  const adminRequests = searchSettings('requests', SETTINGS_REGISTRY);
  assert.ok(adminRequests.lookingFor.length > 0);
  assert.ok(adminRequests.lookingFor.some((e) => e.audience === 'admin'));

  const memberVisible = filterSettingsEntries(SETTINGS_REGISTRY, {
    isAdmin: false,
    youView: youPageView({}, MEMBER),
  });
  const memberRequests = searchSettings('requests', memberVisible);
  assert.ok(memberRequests.lookingFor.length > 0);
  assert.equal(
    memberRequests.lookingFor.some((e) => e.audience === 'admin'),
    false
  );
});

test('filterSettingsEntries hides settings and disabled features per experience profile for non-admins', () => {
  const simpleFeatures = EXPERIENCE_TEMPLATES.simple.features();
  const simpleSettings = EXPERIENCE_TEMPLATES.simple.settings();
  const filtered = filterSettingsEntries(SETTINGS_REGISTRY, {
    isAdmin: false,
    youView: { page: true, sections: simpleFeatures.youPage.sections },
    hiddenSettings: simpleSettings.hidden,
    features: simpleFeatures,
  });

  const ids = new Set(filtered.map((entry) => entry.id));
  assert.equal(ids.has('you-request-limits'), true);
  assert.equal(ids.has('you-theme'), true);
  assert.equal(ids.has('you-discover-rows'), false);
  assert.equal(ids.has('you-narrator-choice'), false);
  assert.equal(ids.has('you-whole-series'), false);
  assert.equal(ids.has('you-request-options'), false);
  assert.equal(ids.has('you-music-player'), false);

  const adminFiltered = filterSettingsEntries(SETTINGS_REGISTRY, {
    isAdmin: true,
    youView: { page: true, sections: simpleFeatures.youPage.sections },
    hiddenSettings: simpleSettings.hidden,
    features: simpleFeatures,
  });
  assert.equal(adminFiltered.length, SETTINGS_REGISTRY.length);
});

test('you settings map exclusively to the 7 You sections, omit library-tools shortcut, and cascade hidden notifications', () => {
  const youEntries = SETTINGS_REGISTRY.filter((item) => item.scope === 'you');
  const sectionSet = new Set(youEntries.map((item) => item.section));
  assert.deepEqual([...sectionSet].sort(), [...YOU_SEARCH_SECTIONS].sort());
  assert.equal(
    youEntries.some((item) => item.id === 'you-library-tools'),
    false
  );

  const withoutNotifications = filterSettingsEntries(SETTINGS_REGISTRY, {
    isAdmin: false,
    youView: youPageView({}, MEMBER),
    hiddenSettings: ['you-notifications'],
  });
  assert.equal(
    withoutNotifications.some((item) => item.id.startsWith('you-notification')),
    false
  );
});
