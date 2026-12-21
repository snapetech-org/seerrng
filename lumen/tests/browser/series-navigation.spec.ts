import { expect, test, type Page } from '@playwright/test';
import { testAppPath } from './testAppPath';

async function setup(page: Page, enabled = false, showAnime?: boolean) {
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: { animeShortcut: enabled } })
  );
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname.split('/api/v1')[1];
    if (path === '/auth/me')
      return route.fulfill({
        json: { id: 1, displayName: 'Alex', permissions: 2, userType: 2 },
      });
    if (path === '/settings/public')
      return route.fulfill({
        json: { initialized: true, ebookServiceEnabled: true },
      });
    if (path === '/user/1/settings/main')
      return route.fulfill({ json: { lumenPreferences: { showAnime } } });
    return route.fulfill({ json: { results: [], page: 1, totalPages: 1 } });
  });
}

test('book series pages use the shared Back control', async ({ page }) => {
  await setup(page);
  await page.goto(testAppPath('/book-series'));
  await expect(
    page.getByRole('button', { name: 'Back', exact: true })
  ).toBeVisible();
  await page.goto(
    testAppPath('/book-series/catalog?serverId=0&scope=main&providerId=hc%3A42')
  );
  await expect(
    page.getByRole('button', { name: 'Back', exact: true })
  ).toBeVisible();
});

for (const [enabled, showAnime, visible] of [
  [false, true, false],
  [true, undefined, true],
  [true, false, false],
] as const) {
  test(`Anime shortcut server=${enabled} viewer=${showAnime}`, async ({
    page,
  }) => {
    await setup(page, enabled, showAnime);
    await page.goto(testAppPath('/movies'));
    if (page.viewportSize()!.width < 1040)
      await page.getByRole('button', { name: 'More navigation' }).click();
    const nav = page.locator('nav.side');
    await expect(
      nav.getByRole('link', { name: 'Series', exact: true })
    ).toBeVisible();
    const anime = nav.getByRole('link', { name: 'Anime', exact: true });
    await expect(anime).toHaveCount(visible ? 1 : 0);
    if (visible) {
      await anime.click();
      await expect(page).toHaveURL(/\/series\?keywords=210024$/);
    }
  });
}

test('admin offers the shortcut and viewers can opt out', async ({ page }) => {
  await setup(page, true);
  await page.goto(testAppPath('/admin/lumen#experience-profiles'));
  const gate = page.getByRole('switch', { name: 'Offer Anime under Series' });
  await expect(gate).toBeChecked();
  await gate.click();
  await expect(gate).not.toBeChecked();
  await page.goto(testAppPath('/me#you-requests'));
  const toggle = page.getByRole('switch', { name: 'Show Anime under Series' });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
});
