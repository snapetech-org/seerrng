import { expect, test, type Page } from '@playwright/test';
import { openMainNavigation } from './mainNavigation';
import { openPhoneSections } from './phoneSections';

const mount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
const appPath = (path: string) => `${mount}${path}`;

async function fixture(
  page: Page,
  globalGamesEnabled: boolean,
  userGamesEnabled = true
) {
  let gameCatalogRequests = 0;
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname
      .replace(/^\/lumen(?=\/)/, '')
      .replace(/^\/api\/v1/, '');
    if (path === '/auth/me')
      return route.fulfill({
        json: { id: 1, displayName: 'Household', permissions: 32 },
      });
    if (path === '/settings/public')
      return route.fulfill({
        json: {
          mediaServerType: 1,
          softwareEnabled: true,
          romarrEnabled: true,
          enabledMediaCategories: {
            game: globalGamesEnabled,
            retro: globalGamesEnabled,
            modern: globalGamesEnabled,
          },
        },
      });
    if (path === '/user/1/settings/main')
      return route.fulfill({
        json: {
          enabledMediaCategories: {
            game: userGamesEnabled,
            retro: userGamesEnabled,
            modern: userGamesEnabled,
          },
        },
      });
    if (path.startsWith('/request/software/catalog/popular')) {
      gameCatalogRequests++;
      return route.fulfill({ json: { results: [] } });
    }
    return route.fulfill({ json: {} });
  });
  return () => gameCatalogRequests;
}

test('globally disabled game categories omit My Games from You', async ({
  page,
}, info) => {
  const gameCatalogRequests = await fixture(page, false);
  await page.goto(appPath('/me'));
  await openPhoneSections(page);
  const link = page.getByRole('link', { name: 'Open My Games', exact: true });
  await expect(link).toHaveCount(0);
  if (info.project.name === 'iphone')
    await page.screenshot({
      path: info.outputPath('disabled-my-games-after.png'),
    });
  expect(gameCatalogRequests()).toBe(0);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test('user-disabled game categories omit My Games from You', async ({
  page,
}) => {
  const gameCatalogRequests = await fixture(page, true, false);
  await page.goto(appPath('/me'));
  await openPhoneSections(page);
  await expect(
    page.getByRole('link', { name: 'Open My Games', exact: true })
  ).toHaveCount(0);
  expect(gameCatalogRequests()).toBe(0);
});

// My Games left the You page (settings overhaul step 4); the main navigation
// (sidebar, or the More menu on phones) keeps it reachable
test('enabled game catalogs keep My Games reachable from navigation', async ({
  page,
}) => {
  const gameCatalogRequests = await fixture(page, true);
  await page.goto(appPath('/'));
  const navigation = await openMainNavigation(page);
  const myGamesLink = navigation.locator(
    `a[href="${appPath('/game-library')}"]`
  );
  await expect(myGamesLink).toBeAttached();
  const gamesGroup = navigation.locator(
    `details.nav-group:has(a[href="${appPath('/game-library')}"])`
  );
  await expect(gamesGroup).toHaveCount(1);
  await gamesGroup.evaluate((element) => {
    (element as HTMLDetailsElement).open = true;
  });
  await expect(myGamesLink).toBeVisible();
  await expect.poll(gameCatalogRequests).toBeGreaterThan(0);
});
