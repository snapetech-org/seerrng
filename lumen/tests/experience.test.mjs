/* eslint-disable no-relative-import-paths/no-relative-import-paths */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EXPERIENCE_LIMITS,
  EXPERIENCE_TEMPLATES,
  buildResolvedFromServerView,
  cloneTemplateToProfile,
  countAssignmentChanges,
  countUsersPerProfile,
  duplicateExperienceProfile,
  generateProfileId,
  isUserJoinedThisMonth,
  migrateLegacyConfig,
  normalizeExperienceConfig,
  resolveExperience,
} from '../src/experience.ts';

const ADMIN = 2;
const MANAGE_SETTINGS = 4;
const MEMBER = 32;

test('built-in Simple template hides advanced menus, pickers, popovers and advanced You sections while keeping core areas', () => {
  const simpleFeatures = EXPERIENCE_TEMPLATES.simple.features();
  const simpleSettings = EXPERIENCE_TEMPLATES.simple.settings();

  for (const hiddenMenu of [
    'swipe',
    'calendar',
    'comingSoon',
    'providers',
    'watchSessions',
    'collectorPicks',
    'following',
    'games',
    'patches',
    'software',
    'share',
    'bookRecommendations',
  ]) {
    assert.equal(simpleFeatures.menu[hiddenMenu], false);
  }

  for (const keptMenu of ['discover', 'search', 'requests', 'you']) {
    assert.equal(simpleFeatures.menu[keptMenu], true);
  }

  assert.equal(simpleFeatures.discover.rows.comingSoon, false);
  assert.equal(simpleFeatures.discover.rows.hero, true);
  assert.equal(simpleFeatures.discover.ratingsPopover, false);

  assert.equal(simpleFeatures.requesting.serverQualityPicker, false);
  assert.equal(simpleFeatures.requesting.seasonPicker, false);
  assert.equal(simpleFeatures.requesting.narratorChoice, false);
  assert.equal(simpleFeatures.requesting.quickRequestOptions, false);
  assert.equal(simpleFeatures.requesting.quickRequest, true);

  assert.equal(simpleFeatures.youPage.hidePage, false);
  assert.equal(simpleFeatures.youPage.sections.requestLimits, true);
  assert.equal(simpleFeatures.youPage.sections.libraryTools, false);
  assert.equal(simpleFeatures.youPage.sections.importLists, false);
  assert.equal(simpleFeatures.youPage.sections.requesting, false);
  assert.ok(simpleSettings.hidden.includes('you-discover-rows'));
});

test('cloning templates and duplicating profiles produce unique IDs and independent copies', () => {
  const first = cloneTemplateToProfile('simple', 'Kids', []);
  assert.equal(first.id, 'kids');
  assert.equal(first.basedOn, 'simple');

  const second = cloneTemplateToProfile('simple', 'Kids', [first.id]);
  assert.equal(second.id, 'kids-2');

  first.features.menu.music = false;
  const dup = duplicateExperienceProfile(first, 'Kids Copy', [
    first.id,
    second.id,
  ]);
  assert.equal(dup.id, 'kids-copy');
  assert.equal(dup.features.menu.music, false);
  dup.features.menu.music = true;
  assert.equal(first.features.menu.music, false);
  assert.equal(generateProfileId('  !!!  ', ['profile']), 'profile-2');
});

test('migrateLegacyConfig converts legacy youPage, defaults and locked prefs into the default profile', () => {
  const migrated = migrateLegacyConfig({
    defaults: {
      theme: 'light',
      narratorChoice: false,
      rows: { genres: false },
    },
    locked: ['theme', 'narratorChoice', 'rows.genres'],
    youPage: {
      hidePage: false,
      hideSections: ['play', 'more'],
    },
  });

  assert.equal(migrated.profiles.length, 1);
  const profile = migrated.profiles[0];
  assert.equal(migrated.defaultProfileId, profile.id);
  assert.equal(profile.basedOn, 'standard');
  assert.equal(profile.features.youPage.sections.play, false);
  assert.equal(profile.features.youPage.sections.more, false);
  assert.equal(profile.features.youPage.sections.requestLimits, true);
  assert.equal(profile.features.discover.rows.genres, false);
  assert.equal(profile.features.requesting.narratorChoice, false);
  assert.equal(profile.settings.defaults.theme, 'light');
  assert.ok(profile.settings.hidden.includes('you-theme'));
  assert.ok(profile.settings.hidden.includes('you-narrator-choice'));
});

test('resolveExperience follows assignment -> default -> Standard -> overrides and keeps Admins unrestricted unless previewing', () => {
  const kids = cloneTemplateToProfile('simple', 'Kids', []);
  kids.settings.defaults.theme = 'light';
  const family = cloneTemplateToProfile('standard', 'Family', [kids.id]);
  family.features.menu.swipe = false;

  const adminConfig = {
    experience: {
      profiles: [kids, family],
      defaultProfileId: family.id,
      assignments: {
        10: {
          profileId: kids.id,
          overrides: {
            features: {
              menu: { swipe: true },
              requesting: { narratorChoice: true },
            },
            hidden: ['you-theme'],
            shown: ['you-discover-rows'],
            defaults: { theme: 'dark' },
          },
        },
      },
    },
  };

  // 1) Assigned member (user 10 -> Kids + overrides)
  const user10 = resolveExperience({
    adminConfig,
    permissions: MEMBER,
    userId: 10,
  });
  assert.equal(user10.profileId, kids.id);
  assert.equal(user10.features.menu.swipe, true);
  assert.equal(user10.features.menu.calendar, false);
  assert.equal(user10.features.requesting.narratorChoice, true);
  assert.equal(user10.hiddenSettings.has('you-theme'), true);
  assert.equal(user10.hiddenSettings.has('you-discover-rows'), false);
  assert.equal(user10.defaults.theme, 'dark');

  // 2) Unassigned member -> default profile (Family)
  const user99 = resolveExperience({
    adminConfig,
    permissions: MANAGE_SETTINGS,
    userId: 99,
  });
  assert.equal(user99.profileId, family.id);
  assert.equal(user99.features.menu.swipe, false);
  assert.equal(user99.features.menu.calendar, true);

  // 3) Admin always gets Full when not previewing
  const adminNormal = resolveExperience({
    adminConfig,
    permissions: ADMIN,
    userId: 1,
  });
  assert.equal(adminNormal.isAdmin, true);
  assert.equal(adminNormal.isPreview, false);
  assert.equal(adminNormal.features.menu.swipe, true);
  assert.equal(adminNormal.youView.page, true);
  assert.equal(adminNormal.youView.sections.libraryTools, true);

  // 4) Admin previewing a user or profile sees exact member restrictions
  const adminPreviewUser = resolveExperience({
    adminConfig,
    permissions: ADMIN,
    userId: 1,
    preview: { kind: 'user', userId: 10, displayName: 'Alex' },
  });
  assert.equal(adminPreviewUser.isAdmin, false);
  assert.equal(adminPreviewUser.isPreview, true);
  assert.equal(adminPreviewUser.profileName, 'Alex');
  assert.equal(adminPreviewUser.features.menu.calendar, false);

  const adminPreviewTemplate = resolveExperience({
    adminConfig,
    permissions: ADMIN,
    userId: 1,
    preview: { kind: 'template', templateId: 'simple' },
  });
  assert.equal(adminPreviewTemplate.isPreview, true);
  assert.equal(adminPreviewTemplate.features.discover.ratingsPopover, false);

  // 5) Absent experience falls back to Standard + legacy youPage
  const legacyFallback = resolveExperience({
    adminConfig: { youPage: { hideSections: ['play'] } },
    permissions: MEMBER,
    userId: 42,
  });
  assert.equal(legacyFallback.templateId, 'standard');
  assert.equal(legacyFallback.youView.sections.play, false);
  assert.equal(legacyFallback.features.menu.swipe, true);
});

test('countAssignmentChanges, countUsersPerProfile, isUserJoinedThisMonth and normalizeExperienceConfig compute accurate counts', () => {
  const kids = cloneTemplateToProfile('simple', 'Kids', []);
  const standard = cloneTemplateToProfile('standard', 'Standard', [kids.id]);
  const assignment = {
    profileId: standard.id,
    overrides: {
      features: { menu: { swipe: false, games: false } },
      hidden: ['you-theme'],
      defaults: { theme: 'light' },
    },
  };
  assert.equal(countAssignmentChanges(assignment, standard), 4);
  assert.equal(countAssignmentChanges(undefined, standard), 0);

  const normalized = normalizeExperienceConfig({
    profiles: [kids, standard],
    defaultProfileId: standard.id,
    assignments: {
      2: { profileId: kids.id },
      3: { profileId: 'missing-id' },
    },
  });
  assert.ok(normalized);
  assert.equal(normalized.assignments['3'].profileId, standard.id);

  const counts = countUsersPerProfile(
    [
      { id: 1, permissions: ADMIN },
      { id: 2, permissions: MEMBER },
      { id: 3, permissions: MEMBER },
      { id: 4, permissions: MEMBER },
    ],
    normalized
  );
  assert.deepEqual(counts, {
    [kids.id]: 1,
    [standard.id]: 2,
  });

  const ref = new Date('2026-12-15T12:00:00Z');
  assert.equal(isUserJoinedThisMonth('2026-12-01T00:00:00Z', ref), true);
  assert.equal(isUserJoinedThisMonth('2026-11-30T23:59:59Z', ref), false);
  assert.equal(isUserJoinedThisMonth('invalid-date', ref), false);

  // Security & hardening bounds: profile IDs <= 40 chars matching ^[a-z0-9-]{1,40}$
  const longName =
    'A very long household member experience profile name exceeds sixty characters';
  const createdLong = cloneTemplateToProfile('standard', longName, []);
  assert.ok(createdLong.name.length <= EXPERIENCE_LIMITS.maxNameLength);
  assert.ok(/^[a-z0-9-]{1,40}$/.test(createdLong.id));
  const collision = generateProfileId(longName, [createdLong.id]);
  assert.ok(/^[a-z0-9-]{1,40}$/.test(collision));

  // Server /me view builder isolates member view from admin Full and falls back only when unconfigured
  const memberView = buildResolvedFromServerView(
    {
      configured: true,
      source: 'profile',
      templateId: 'simple',
      profileId: 'kids',
      profileName: 'Kids',
      features: EXPERIENCE_TEMPLATES.simple.features(),
      hiddenSettings: ['you-discover-rows'],
      defaults: { theme: 'light' },
    },
    { permissions: MEMBER }
  );
  assert.equal(memberView.isAdmin, false);
  assert.equal(memberView.profileId, 'kids');
  assert.equal(memberView.features.menu.swipe, false);
  assert.equal(memberView.hiddenSettings.has('you-discover-rows'), true);
  assert.equal(memberView.defaults.theme, 'light');

  const adminView = buildResolvedFromServerView(
    {
      configured: true,
      source: 'template',
      templateId: 'full',
      profileId: null,
      profileName: 'Full',
      features: EXPERIENCE_TEMPLATES.full.features(),
      hiddenSettings: [],
      defaults: {},
    },
    { permissions: ADMIN }
  );
  assert.equal(adminView.isAdmin, true);
  assert.equal(adminView.templateId, 'full');

  const legacyFallbackView = buildResolvedFromServerView(
    { configured: false },
    {
      permissions: MEMBER,
      legacyAdminConfig: { youPage: { hideSections: ['play'] } },
    }
  );
  assert.equal(legacyFallbackView.templateId, 'standard');
  assert.equal(legacyFallbackView.youView.sections.play, false);
});
