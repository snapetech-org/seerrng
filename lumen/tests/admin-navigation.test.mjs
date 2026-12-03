import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import {
  ADMIN_RAIL_SECTIONS,
  adminSectionOrderMatchesRegistry,
  getAdminSection,
  isValidAdminSectionSlug,
  resolveAdminSection,
  sectionHubHref,
} from '../src/settings/adminNavigation.ts';
import { ADMIN_SECTIONS, SETTINGS_REGISTRY } from '../src/settings/registry.ts';

const root = resolve(import.meta.dirname, '..');

test('Administration rail exposes all 10 sections in registry order', () => {
  assert.equal(ADMIN_RAIL_SECTIONS.length, 10);
  assert.equal(adminSectionOrderMatchesRegistry(), true);
  assert.deepEqual(
    ADMIN_RAIL_SECTIONS.map((s) => s.title),
    [...ADMIN_SECTIONS]
  );
});

test('every admin page belongs to exactly one section and resolves back cleanly', () => {
  const seenPaths = new Set();
  for (const section of ADMIN_RAIL_SECTIONS) {
    assert.ok(isValidAdminSectionSlug(section.slug));
    assert.equal(section.href, sectionHubHref(section.slug));
    assert.equal(getAdminSection(section.slug).slug, section.slug);
    assert.ok(section.pages.length > 0, `${section.slug} has pages`);

    for (const page of section.pages) {
      const [basePath] = page.path.split('?');
      assert.equal(
        seenPaths.has(basePath),
        false,
        `duplicate admin route in rail: ${basePath}`
      );
      seenPaths.add(basePath);
      assert.equal(
        resolveAdminSection(basePath),
        section.slug,
        `${basePath} maps back to ${section.slug}`
      );
    }
  }

  for (const slug of ADMIN_RAIL_SECTIONS.map((s) => s.slug)) {
    if (slug !== 'overview') {
      assert.equal(resolveAdminSection(`/admin/section/${slug}`), slug);
    }
  }
  assert.equal(resolveAdminSection('/admin/users/42/permissions'), 'people');
  assert.equal(
    resolveAdminSection('/admin/notifications/discord'),
    'notifications'
  );
  assert.equal(resolveAdminSection('/admin/section/unknown'), 'overview');
});

test('canonical topic paths and anchors are accurately registered in SETTINGS_REGISTRY', async () => {
  const byId = new Map(SETTINGS_REGISTRY.map((entry) => [entry.id, entry]));

  for (const id of [
    'admin-age-gate',
    'admin-age-gate-default',
    'admin-age-gate-country',
    'admin-include-adult',
  ]) {
    const entry = byId.get(id);
    assert.ok(entry, `missing registry entry ${id}`);
    assert.equal(entry.path, '/admin/age-rating');
    assert.equal(entry.section, 'People & access');
  }

  const quotas = byId.get('admin-default-quotas');
  assert.ok(quotas);
  assert.equal(quotas.path, '/admin/request-limits');
  assert.equal(quotas.anchor, 'default-request-quotas');
  assert.equal(quotas.section, 'People & access');

  const requestRules = byId.get('admin-request-defaults');
  const streamingPolicy = byId.get('admin-streaming-policy');
  const enable4k = byId.get('admin-4k-requests');
  assert.equal(requestRules?.path, '/admin/requests');
  assert.equal(enable4k?.path, '/admin/requests');
  assert.equal(enable4k?.anchor, 'enable4k');
  assert.equal(streamingPolicy?.path, '/admin/requests');
  assert.equal(streamingPolicy?.anchor, 'streaming-request-policy');
  assert.equal(streamingPolicy?.section, 'Requests & categories');

  const swipeAi = byId.get('admin-ai-provider');
  const visionAi = byId.get('admin-vision-ai');
  assert.equal(swipeAi?.path, '/admin/ai');
  assert.equal(swipeAi?.anchor, 'swipe-ai-provider');
  assert.equal(swipeAi?.section, 'Discovery & metadata');
  assert.equal(visionAi?.path, '/admin/ai');
  assert.equal(visionAi?.anchor, 'vision-ai-provider');
  assert.equal(visionAi?.section, 'Discovery & metadata');

  const overrides = JSON.parse(
    await readFile(resolve(root, 'i18n-overrides.json'), 'utf8')
  );
  for (const id of [
    'admin-include-adult',
    'admin-ai-provider',
    'admin-vision-ai',
  ]) {
    const entry = byId.get(id);
    assert.ok(entry);
    for (const locale of ['en', 'fr', 'ar']) {
      assert.equal(typeof overrides[locale][entry.titleKey], 'string');
      assert.equal(typeof overrides[locale][entry.helpKey], 'string');
    }
  }
});
