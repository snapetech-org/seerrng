/* eslint-disable no-relative-import-paths/no-relative-import-paths */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EXPERIENCE_REQUEST_TYPE_KEYS,
  EXPERIENCE_TEMPLATES,
  TEMPLATE_ORDER,
  buildResolvedFromServerView,
  cloneTemplateToProfile,
  normalizeExperienceConfig,
  resolveExperience,
} from '../src/experience.ts';
import { SETTINGS_REGISTRY, searchSettings } from '../src/settings/registry.ts';
import { SERVICE_CARD_CATALOG } from '../src/settings/serviceStatus.ts';
import {
  LEGACY_SETTING_ANCHORS,
  SETTINGS_PATH_RE,
  SETTING_HIT_DURATION_MS,
  legacySettingTarget,
} from '../src/settings/settingAnchor.ts';

const ADMIN = 2;
const MEMBER = 32;

test('the Kids template limits ratings, blocks adult, sports and software, and keeps the Simple menu', () => {
  assert.ok(TEMPLATE_ORDER.includes('kids'));
  const kids = EXPERIENCE_TEMPLATES.kids.features();
  assert.deepEqual(kids.contentRating, { maxMovie: 'PG', maxTv: 'TV-PG' });
  assert.equal(kids.requestTypes.adult, false);
  assert.equal(kids.requestTypes.sports, false);
  assert.equal(kids.requestTypes.software, false);
  assert.equal(kids.requestTypes.movie, true);
  assert.deepEqual(kids.menu, EXPERIENCE_TEMPLATES.simple.features().menu);

  // Simple keeps today's behaviour: no rating limit and every type allowed
  const simple = EXPERIENCE_TEMPLATES.simple.features();
  assert.deepEqual(simple.contentRating, {});
  for (const key of EXPERIENCE_REQUEST_TYPE_KEYS) {
    assert.equal(simple.requestTypes[key], true);
  }

  const profile = cloneTemplateToProfile('kids', 'Kids', []);
  assert.equal(profile.basedOn, 'kids');
  assert.deepEqual(profile.features.contentRating, {
    maxMovie: 'PG',
    maxTv: 'TV-PG',
  });
});

test('assignments keep their source and may name a built-in template', () => {
  const config = normalizeExperienceConfig({
    profiles: [cloneTemplateToProfile('standard', 'Family', [])],
    defaultProfileId: 'family',
    assignments: {
      7: { profileId: 'kids', source: 'invite' },
      8: { profileId: 'family', source: 'admin' },
      9: { profileId: 'family', source: 'bogus' },
    },
  });
  assert.ok(config);
  assert.deepEqual(config.assignments['7'], {
    profileId: 'kids',
    source: 'invite',
  });
  assert.equal(config.assignments['8'].source, 'admin');
  assert.equal('source' in config.assignments['9'], false);

  const child = resolveExperience({
    adminConfig: { experience: config },
    permissions: MEMBER,
    userId: 7,
  });
  assert.equal(child.isAdmin, false);
  assert.equal(child.features.requestTypes.adult, false);
  assert.equal(child.features.requestTypes.software, false);

  const admin = resolveExperience({
    adminConfig: { experience: config },
    permissions: ADMIN,
    userId: 1,
  });
  for (const key of EXPERIENCE_REQUEST_TYPE_KEYS) {
    assert.equal(admin.features.requestTypes[key], true);
  }
});

test('the member view uses the server rating limit and request types as sent', () => {
  const view = buildResolvedFromServerView(
    {
      configured: true,
      source: 'profile',
      templateId: 'kids',
      profileId: 'p',
      profileName: 'P',
      features: {
        contentRating: {},
        requestTypes: { tv: false },
      },
    },
    { permissions: MEMBER }
  );
  // no limit from the server means none, not the template's PG
  assert.deepEqual(view.features.contentRating, {});
  assert.equal(view.features.requestTypes.tv, false);
  assert.equal(view.features.requestTypes.movie, true);
});

test('deep links: settings paths, a shared 2 s highlight, legacy anchors and service cards', () => {
  assert.equal(SETTINGS_PATH_RE.test('/admin'), true);
  assert.equal(SETTINGS_PATH_RE.test('/admin/general'), true);
  assert.equal(SETTINGS_PATH_RE.test('/me'), true);
  assert.equal(SETTINGS_PATH_RE.test('/discover'), false);
  assert.equal(SETTING_HIT_DURATION_MS, 2000);

  assert.equal(
    legacySettingTarget('/admin/lumen', '#lumen-signin-methods'),
    '/admin/general#local-login'
  );
  assert.equal(
    legacySettingTarget('/admin/lumen/', '#lumen-lock-non-admins'),
    '/admin/general#lock-lumen-for-non-admins'
  );
  assert.equal(legacySettingTarget('/admin/lumen', '#music-apps'), undefined);
  assert.equal(legacySettingTarget('/admin/lumen', ''), undefined);
  for (const target of Object.values(LEGACY_SETTING_ANCHORS)) {
    assert.match(target, /^\/admin\/[a-z-]+#[a-z0-9-]+$/);
  }

  for (const card of SERVICE_CARD_CATALOG) {
    assert.match(
      card.path,
      /^\/admin\/[a-z0-9/-]+#[a-z0-9-]+$/i,
      `service card ${card.id} must open a specific setting`
    );
  }
});

test('settings search finds the Hardcover token and Looking for never repeats a result', () => {
  const hardcover = SETTINGS_REGISTRY.find(
    (entry) => entry.id === 'admin-metadata-hardcover'
  );
  assert.ok(hardcover);
  assert.equal(hardcover.path, '/admin/metadata');
  assert.equal(hardcover.anchor, 'hardcover-trending');
  assert.ok(
    searchSettings('hardcover', SETTINGS_REGISTRY).results.some(
      (match) => match.entry.id === 'admin-metadata-hardcover'
    )
  );

  for (const query of ['books', 'book', 'hardcover', 'audiobook', 'music']) {
    const { results, lookingFor } = searchSettings(query, SETTINGS_REGISTRY);
    const shown = new Set(results.map((match) => match.entry.id));
    for (const entry of lookingFor) {
      assert.equal(
        shown.has(entry.id),
        false,
        `"${query}" repeats ${entry.id} under Looking for`
      );
    }
  }

  const guide = SETTINGS_REGISTRY.find(
    (entry) => entry.id === 'admin-setup-guide'
  );
  assert.equal(guide.path, '/admin');
  assert.equal(guide.anchor, 'setup-checklist');
});
