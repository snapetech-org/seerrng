import { expect, test, type Page } from '@playwright/test';
import { openMainNavigation } from './mainNavigation';
import { openPhoneSections } from './phoneSections';

const testAppPath = (path: string) =>
  `${process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : ''}${path}`;

const adminRoutes = [
  '/admin',
  '/admin/override-rules',
  '/admin/logs',
  '/admin/jobs',
  '/admin/caches',
  '/admin/categories',
  '/admin/general',
  '/admin/network',
  '/admin/connection-hosts',
  '/admin/prowlarr',
  '/admin/radarr',
  '/admin/sonarr',
  '/admin/lidarr',
  '/admin/readarr',
  '/admin/lazylibrarian',
  '/admin/mylar',
  '/admin/kapowarr',
  '/admin/backissue',
  '/admin/sportarr',
  '/admin/soulseek',
  '/admin/reader-delivery',
  '/admin/software-acquisition',
  '/admin/tunerr',
  '/admin/recognition',
  '/admin/swipe',
  '/admin/download-clients',
  '/admin/readmeabook',
  '/admin/navidrome',
  '/admin/jellystat',
  '/admin/audiobookshelf',
  '/admin/kavita',
  '/admin/whisparr',
  '/admin/discovery',
  '/admin/metadata',
  '/admin/media-libraries',
  '/admin/notifications',
  '/admin/library-migration',
  '/admin/about',
  '/admin/users',
];

async function signIn(page: Page, admin: boolean) {
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname.slice(
      '/api/v1'.length
    );
    if (path === '/auth/me')
      return route.fulfill({
        json: {
          id: 1,
          displayName: admin ? 'Admin Fixture' : 'User Fixture',
          permissions: admin ? 2 : 0,
        },
      });
    if (path === '/user/1/settings/main')
      return route.fulfill({ json: { locale: 'en', lumenPreferences: {} } });
    if (path === '/settings/public')
      return route.fulfill({
        json: { applicationTitle: 'SeerrNG', mediaServerType: 1 },
      });
    return route.fulfill({ json: {} });
  });
}

test('administrator navigation matches the account role', async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page, false);
  await page.goto(testAppPath('/me'));
  await openPhoneSections(page);
  await expect(
    page.getByRole('link', { name: 'Administration', exact: true })
  ).toHaveCount(0);
  for (const path of adminRoutes) {
    await page.goto(testAppPath(path));
    // members get a plain "for admins" page instead of being sent away
    await expect(
      page.getByRole('heading', { name: 'This page is for admins' })
    ).toBeVisible();
  }

  await page.goto(testAppPath('/me'));
  await openPhoneSections(page);
  await signIn(page, true);
  await page.goto(testAppPath('/me'));
  await openPhoneSections(page);
  // Administration left the You page (settings overhaul step 4); the main
  // navigation (sidebar, or the More menu on phones) leads there
  await expect(
    page.locator('#view').getByRole('link', { name: 'Open Administration' })
  ).toHaveCount(0);
  const adminEntry = (await openMainNavigation(page)).getByRole('link', {
    name: 'Administration',
    exact: true,
  });
  await expect(adminEntry).toHaveAttribute('href', testAppPath('/admin'));
  await page.goto(testAppPath('/admin'));
  await openPhoneSections(page);
  const primaryNavigation = page.locator('#mobile-primary-navigation');
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
    )
    .toBe(true);
  // the full settings index lists each page once (the section rail and the
  // overview checklist link to some of them too)
  for (const path of adminRoutes.slice(1, -1)) {
    await expect(
      page.locator(`#view .admin-groups a[href="${testAppPath(path)}"]`)
    ).toHaveCount(1);
  }
  await expect(
    primaryNavigation.locator(`a[href="${testAppPath('/admin/users')}"]`)
  ).toHaveCount(1);
  for (const path of adminRoutes) {
    await page.goto(testAppPath(path));
    await expect(page).toHaveURL(
      new RegExp(`${testAppPath(path).replaceAll('/', '\\/')}$`)
    );
  }
});
