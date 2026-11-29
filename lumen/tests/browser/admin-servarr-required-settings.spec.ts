import { expect, test, type Page } from '@playwright/test';
import { load } from 'js-yaml';
import { readFileSync } from 'node:fs';
import { testAppPath } from './testAppPath';

type Schema = {
  $ref?: string;
  required?: string[];
  allOf?: Schema[];
};
const schemas = (
  load(
    readFileSync(new URL('../../../seerr-api.yml', import.meta.url), 'utf8')
  ) as {
    components: { schemas: Record<string, Schema> };
  }
).components.schemas;
const requiredFields = (schema: Schema): string[] => [
  ...(schema.required ?? []),
  ...(schema.$ref
    ? requiredFields(schemas[schema.$ref.split('/').at(-1)!])
    : []),
  ...(schema.allOf?.flatMap(requiredFields) ?? []),
];
const providers = [
  ['radarr', 'Radarr', 'RadarrSettings'],
  ['sonarr', 'Sonarr', 'SonarrSettings'],
  ['lidarr', 'Lidarr', 'LidarrSettings'],
  ['readarr', 'Book and Audiobook', 'ReadarrSettings'],
  ['whisparr', 'Whisparr', 'WhisparrSettings'],
] as const;

async function fixture(page: Page, provider: string, schemaName: string) {
  const writes: Record<string, unknown>[] = [];
  const saved: Record<string, unknown>[] = [];
  let rejectNext = false;
  const required = requiredFields(schemas[schemaName]);
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname
      .replace(/^\/lumen/, '')
      .replace(/^\/api\/v1/, '');
    if (pathname === '/auth/me')
      return route.fulfill({
        json: { id: 1, displayName: 'Admin', permissions: 2 },
      });
    if (pathname === '/user/1/settings/main')
      return route.fulfill({ json: { locale: 'en' } });
    if (pathname === `/settings/${provider}/test`)
      return route.fulfill({
        json: {
          profiles: [{ id: 1, name: 'Standard' }],
          rootFolders: [{ id: 1, path: '/media' }],
          metadataProfiles: [{ id: 1, name: 'Standard Metadata' }],
          tags: [],
          languageProfiles: [],
        },
      });
    if (pathname === `/settings/${provider}`) {
      if (request.method() === 'GET') return route.fulfill({ json: saved });
      const body = request.postDataJSON();
      writes.push(body);
      const missing = required.filter((field) => body[field] === undefined);
      if (missing.length)
        return route.fulfill({
          status: 400,
          json: {
            message: `Missing required settings: ${missing.join(', ')}.`,
          },
        });
      if (rejectNext) {
        rejectNext = false;
        return route.fulfill({
          status: 400,
          json: {
            message:
              'A service with this name already exists. Choose another name.',
          },
        });
      }
      const service = { ...body, id: 1, apiKey: '[REDACTED]' };
      saved.push(service);
      return route.fulfill({ json: service });
    }
    return route.fulfill({ json: {} });
  });
  return {
    writes,
    required,
    rejectNextSave: () => {
      rejectNext = true;
    },
  };
}

async function configure(page: Page, provider: string, label: string) {
  await page.goto(testAppPath(`/admin/${provider}`));
  await page.getByRole('button', { name: `Add ${label}`, exact: true }).click();
  await page.getByLabel('Service Name', { exact: true }).fill(`${label} Main`);
  await page.getByLabel('Hostname', { exact: true }).fill('service.internal');
  await page.getByLabel('API Key', { exact: true }).fill('fixture-api-key');
  await page
    .getByRole('button', { name: `Test ${label}`, exact: true })
    .click();
  await page
    .getByRole('combobox', { name: 'Quality Profile', exact: true })
    .selectOption('1');
  await page
    .getByRole('combobox', { name: 'Root Folder', exact: true })
    .selectOption('/media');
  if (provider === 'lidarr' || provider === 'readarr')
    await page
      .getByRole('combobox', { name: 'Metadata Profile', exact: true })
      .selectOption('1');
}

async function settlePresentation(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      document
        .getAnimations()
        .filter(
          (animation) =>
            animation.effect?.getComputedTiming().iterations !== Infinity
        )
        .map((animation) => animation.finished.catch(() => undefined))
    );
  });
}

for (const [provider, label, schema] of providers) {
  test(`new ${provider} service sends untouched required settings`, async ({
    page,
  }, info) => {
    const state = await fixture(page, provider, schema);
    await configure(page, provider, label);
    await page
      .getByRole('button', { name: `Save ${label}`, exact: true })
      .click();
    await expect.poll(() => state.writes.length).toBe(1);
    await settlePresentation(page);
    await page.screenshot({
      path: info.outputPath('service-save.png'),
      fullPage: true,
    });
    const body = state.writes[0];
    expect(state.required.filter((field) => body[field] === undefined)).toEqual(
      []
    );
    expect(body.isDefault).toBe(provider === 'whisparr');
    expect(body.is4k).toBe(false);
    expect(body.syncEnabled).toBe(false);
    expect(body.preventSearch).toBe(false);
    expect(body.tagRequests).toBe(false);
    expect(body.tags).toEqual([]);
    if (provider === 'whisparr') expect(body.overrideRule).toEqual([]);
    if (provider === 'sonarr') expect(body.enableSeasonFolders).toBe(false);
    await expect(
      page.getByRole('button', { name: `Edit ${label} Main`, exact: true })
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(page.viewportSize()!.width);
  });
}

test('selected Sonarr checkboxes survive normalization', async ({ page }) => {
  const state = await fixture(page, 'sonarr', 'SonarrSettings');
  await configure(page, 'sonarr', 'Sonarr');
  for (const name of [
    'Default Server',
    '4K Server',
    'Sync Library',
    'Skip Automatic Search',
    'Tag Requests',
    'Enable Season Folders',
  ])
    await page.getByRole('checkbox', { name, exact: true }).check();
  await page.getByRole('button', { name: 'Save Sonarr', exact: true }).click();
  await expect.poll(() => state.writes.length).toBe(1);
  for (const name of [
    'isDefault',
    'is4k',
    'syncEnabled',
    'preventSearch',
    'tagRequests',
    'enableSeasonFolders',
  ])
    expect(state.writes[0][name]).toBe(true);
});

test('service validation details preserve the draft for correction', async ({
  page,
}, info) => {
  const state = await fixture(page, 'radarr', 'RadarrSettings');
  state.rejectNextSave();
  await configure(page, 'radarr', 'Radarr');
  await page.getByRole('button', { name: 'Save Radarr', exact: true }).click();
  await expect(
    page.getByText(
      'A service with this name already exists. Choose another name.',
      { exact: true }
    )
  ).toBeVisible();
  await expect(page.getByLabel('API Key', { exact: true })).toHaveValue(
    'fixture-api-key'
  );
  await expect(
    page.getByRole('combobox', { name: 'Quality Profile', exact: true })
  ).toHaveValue('1');
  await settlePresentation(page);
  await page.screenshot({
    path: info.outputPath('service-validation-detail.png'),
    fullPage: true,
  });
  await page
    .getByLabel('Service Name', { exact: true })
    .fill('Radarr Alternative');
  await page.getByRole('button', { name: 'Save Radarr', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Edit Radarr Alternative', exact: true })
  ).toBeVisible();
  expect(state.writes).toHaveLength(2);
});
