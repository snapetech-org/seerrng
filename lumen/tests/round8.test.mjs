/* eslint-disable no-relative-import-paths/no-relative-import-paths */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EXPERIENCE_TEMPLATES,
  parsePreviewTarget,
  parsePreviewTargetJson,
  sanitizePreviewReturnTo,
} from '../src/experience.ts';
import {
  getAdminSection,
  sectionHubHref,
  singlePageSectionRedirect,
} from '../src/settings/adminNavigation.ts';
import { SETTINGS_REGISTRY, searchSettings } from '../src/settings/registry.ts';

const ids = (query) =>
  searchSettings(query, SETTINGS_REGISTRY).results.map((m) => m.entry.id);

test('every template survives a reload, Kids included, with its return page', () => {
  for (const templateId of Object.keys(EXPERIENCE_TEMPLATES)) {
    assert.deepEqual(
      parsePreviewTargetJson(
        JSON.stringify({
          kind: 'template',
          templateId,
          returnTo: '/admin/users#bulk',
        })
      ),
      { kind: 'template', templateId, returnTo: '/admin/users#bulk' }
    );
  }
  assert.equal(
    parsePreviewTarget({ kind: 'template', templateId: 'nope' }),
    null
  );
  assert.equal(
    parsePreviewTarget({ kind: 'user', userId: 0, displayName: 'x' }),
    null
  );
});

test('the return page is only ever a path inside Lumen', () => {
  assert.equal(sanitizePreviewReturnTo('/admin/lumen'), '/admin/lumen');
  for (const bad of [
    '//evil.example',
    'https://evil.example',
    'admin',
    '',
    '/a\nb',
    '/admin\\settings',
    '/admin\u0000settings',
    42,
  ])
    assert.equal(sanitizePreviewReturnTo(bad), undefined);
  assert.equal(
    parsePreviewTarget({ kind: 'profile', profileId: 'p1', returnTo: '//x' })
      .returnTo,
    undefined
  );
});

test('sections with one page open it directly', () => {
  assert.equal(sectionHubHref('experience'), '/admin/lumen');
  const experience = getAdminSection('experience');
  assert.equal(
    singlePageSectionRedirect(experience, 0),
    experience.pages.length === 1 ? experience.pages[0].path : null
  );
  assert.equal(
    singlePageSectionRedirect({ pages: [{ path: '/admin/a' }] }, 1),
    null
  );
  assert.equal(
    singlePageSectionRedirect({ pages: [{ path: '/a' }, { path: '/b' }] }, 0),
    null
  );
});

test('settings search finds the download inbox, request visibility and preview in everyday words', () => {
  assert.ok(ids('download inbox').includes('admin-experience-download-inbox'));
  assert.ok(ids('download inbox').includes('admin-default-permissions'));
  for (const q of [
    "everyone's requests",
    "other people's requests",
    'see all requests',
  ])
    assert.ok(ids(q).includes('admin-default-permissions'), q);
  assert.ok(ids('preview as member').includes('admin-experience-preview'));
});
