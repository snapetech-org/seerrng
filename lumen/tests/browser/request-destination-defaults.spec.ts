import { expect, test } from '@playwright/test';
import { openSections } from './discoveryFilters';

const mount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
const appPath = (path: string) =>
  `${mount}${path.startsWith('./') ? path.slice(1) : path}`;

test('account request destination defaults persist and remain readable', async ({
  page,
}, testInfo) => {
  const preferences: Record<string, { serviceType: string; serverId: number }> =
    {};
  const writes: unknown[] = [];
  const destinations = [
    {
      key: 'movie',
      serviceType: 'radarr',
      serverId: 0,
      name: 'Radarr Movies',
      isDefault: true,
    },
    {
      key: 'movie',
      serviceType: 'radarr',
      serverId: 2,
      name: 'Radarr Archive',
      isDefault: false,
    },
    {
      key: 'movie4k',
      serviceType: 'radarr',
      serverId: 3,
      name: 'Radarr 4K',
      isDefault: true,
    },
    {
      key: 'tv',
      serviceType: 'sonarr',
      serverId: 5,
      name: 'Sonarr Series',
      isDefault: true,
    },
    {
      key: 'tv4k',
      serviceType: 'sonarr',
      serverId: 6,
      name: 'Sonarr 4K',
      isDefault: true,
    },
    {
      key: 'music',
      serviceType: 'lidarr',
      serverId: 4,
      name: 'Lidarr Music',
      isDefault: true,
    },
    {
      key: 'music',
      serviceType: 'aurral',
      serverId: 8,
      name: 'Aurral Lossless',
      isDefault: false,
    },
    {
      key: 'music',
      serviceType: 'droppedneedle',
      serverId: 9,
      name: 'Dropped Needle',
      isDefault: false,
    },
    {
      key: 'ebook',
      serviceType: 'readarr',
      serverId: 9,
      name: 'Readarr Ebooks',
      isDefault: false,
    },
    {
      key: 'ebook',
      serviceType: 'readarr',
      serverId: 10,
      name: 'BookOrbit Ebooks',
      isDefault: true,
    },
    {
      key: 'audiobook',
      serviceType: 'readarr',
      serverId: 11,
      name: 'BookOrbit Audiobooks',
      isDefault: true,
    },
    {
      key: 'audiobook',
      serviceType: 'readarr',
      serverId: 12,
      name: 'Bindery Audiobooks',
      isDefault: false,
    },
    {
      key: 'comic',
      serviceType: 'mylar',
      serverId: 16,
      name: 'Mylar',
      isDefault: false,
    },
    {
      key: 'comic',
      serviceType: 'kapowarr',
      serverId: 17,
      name: 'Kapowarr',
      isDefault: false,
    },
    {
      key: 'comic',
      serviceType: 'backissue',
      serverId: 12,
      name: 'BackIssue',
      isDefault: true,
    },
    {
      key: 'magazine',
      serviceType: 'lazylibrarian',
      serverId: 13,
      name: 'LazyLibrarian',
      isDefault: true,
    },
    {
      key: 'sports',
      serviceType: 'sportarr',
      serverId: 14,
      name: 'Sportarr',
      isDefault: true,
    },
    {
      key: 'adult',
      serviceType: 'whisparr',
      serverId: 15,
      name: 'Whisparr',
      isDefault: true,
    },
  ];

  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname.endsWith('/auth/me'))
      return route.fulfill({
        json: {
          id: 2,
          displayName: 'Viewer',
          permissions: 8193,
          userType: 2,
        },
      });
    if (pathname.endsWith('/settings/public'))
      return route.fulfill({ json: { applicationTitle: 'SeerrNG' } });
    if (pathname === '/api/v1/service/request-destinations')
      return route.fulfill({ json: destinations });
    if (pathname === '/api/v1/user/2/settings/main') {
      if (request.method() === 'POST') {
        const body = request.postDataJSON() as {
          requestDestinationDefaults?: typeof preferences;
        };
        writes.push(body.requestDestinationDefaults);
        Object.assign(preferences, body.requestDestinationDefaults ?? {});
      }
      return route.fulfill({
        json: { username: 'Viewer', requestDestinationDefaults: preferences },
      });
    }
    return route.fulfill({ json: {} });
  });

  await page.goto(appPath('/me/account'));
  await openSections(page);
  if (process.env.LUMEN_CAPTURE_BASELINE === 'true') {
    await expect(
      page.getByRole('heading', { name: 'Default Request Folders' })
    ).toBeVisible();
    if (process.env.LUMEN_VISUAL_CAPTURE_DIR)
      await page.screenshot({
        path: `${process.env.LUMEN_VISUAL_CAPTURE_DIR}/baseline-${testInfo.project.name}.png`,
        fullPage: true,
      });
    return;
  }

  const section = page.locator('#request-destination-defaults');
  await expect(
    section.getByRole('heading', { name: 'Default Request Destinations' })
  ).toBeVisible();
  await expect(
    section.getByText(
      'Choose which connected service receives requests in each category. Other configured services remain available in request options.'
    )
  ).toHaveCount(1);
  const movies = section.getByLabel('Movies · Standard');
  const books = section.getByLabel('Books', { exact: true });
  await expect(movies).toHaveValue('');
  await expect(movies.locator('option')).toContainText([
    'Use automatic service default',
    'Radarr Movies',
    'Radarr Archive',
  ]);
  await expect(section.getByLabel('Music').locator('option')).toContainText([
    'Use automatic service default',
    'Lidarr Music',
    'Aurral Lossless',
    'Dropped Needle',
  ]);
  await expect(books.locator('option')).toContainText([
    'Use automatic service default',
    'Readarr Ebooks',
    'BookOrbit Ebooks',
  ]);
  await expect(
    section.getByLabel('Audiobooks').locator('option')
  ).toContainText([
    'Use automatic service default',
    'BookOrbit Audiobooks',
    'Bindery Audiobooks',
  ]);
  await expect(section.getByLabel('Comics').locator('option')).toContainText([
    'Use automatic service default',
    'Mylar',
    'Kapowarr',
    'BackIssue',
  ]);

  if (
    process.env.LUMEN_VISUAL_CAPTURE_DIR &&
    ['desktop', 'iphone'].includes(testInfo.project.name)
  ) {
    await page.screenshot({
      path: `${process.env.LUMEN_VISUAL_CAPTURE_DIR}/candidate-${testInfo.project.name}.png`,
      fullPage: true,
    });
  }

  await movies.selectOption('radarr:2');
  await section.getByLabel('Music').selectOption('aurral:8');
  await books.selectOption('readarr:10');
  await section.getByLabel('Audiobooks').selectOption('readarr:11');
  await page.getByRole('button', { name: 'Save Request Destinations' }).click();
  await expect(movies).toHaveValue('radarr:2');
  expect(writes).toEqual([
    {
      movie: { serviceType: 'radarr', serverId: 2 },
      music: { serviceType: 'aurral', serverId: 8 },
      ebook: { serviceType: 'readarr', serverId: 10 },
      audiobook: { serviceType: 'readarr', serverId: 11 },
    },
  ]);
});

test('malformed destination responses do not crash account settings', async ({
  page,
}, testInfo) => {
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/api/v1/**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/api/v1/auth/me')
      return route.fulfill({
        json: {
          id: 2,
          displayName: 'Viewer',
          permissions: 8192,
          userType: 2,
        },
      });
    if (pathname === '/api/v1/settings/public')
      return route.fulfill({ json: { applicationTitle: 'SeerrNG' } });
    if (pathname === '/api/v1/service/request-destinations')
      return route.fulfill({ json: { message: 'Unexpected response shape.' } });
    if (pathname === '/api/v1/user/2/settings/main')
      return route.fulfill({ json: { username: 'Viewer' } });
    return route.fulfill({ json: {} });
  });

  await page.goto(appPath('/me/account'));
  await openSections(page);

  const section = page.locator('#request-destination-defaults');
  await expect(
    section.getByRole('heading', { name: 'Default Request Destinations' })
  ).toBeVisible();
  await expect(section.getByRole('alert')).toContainText(
    'Could not load request destinations.'
  );
  await expect(page.getByText('Something went wrong on this page')).toHaveCount(
    0
  );
  if (process.env.LUMEN_VISUAL_CAPTURE_DIR)
    await page.screenshot({
      path: `${process.env.LUMEN_VISUAL_CAPTURE_DIR}/malformed-destinations-${testInfo.project.name}.png`,
    });
});
