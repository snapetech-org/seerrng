import { expect, test, type Page } from '@playwright/test';
import { testAppPath } from './testAppPath';

// Phones keep each page's filters to one row, the chips for filters in use, and a sheet. These
// load every page with filters set and check the always-visible part stays small.
const paged = (results: unknown[]) => ({
  page: 1,
  totalPages: 1,
  totalResults: results.length,
  results,
});

async function fixtures(page: Page) {
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname
      .replace(/^\/lumen(?=\/)/, '')
      .slice(7);
    if (path === '/lumen/configuration') return route.fulfill({ json: {} });
    if (path === '/auth/me')
      return route.fulfill({
        json: { id: 1, displayName: 'fam', permissions: 2 },
      });
    if (path === '/settings/public')
      return route.fulfill({
        json: {
          mediaServerType: 1,
          enabledMediaCategories: {
            movie: true,
            tv: true,
            ebook: true,
            audiobook: true,
            music: true,
            comic: true,
          },
        },
      });
    if (path === '/user/1/settings/main') return route.fulfill({ json: {} });
    if (path === '/podcast/status')
      return route.fulfill({ json: { configured: true } });
    if (path === '/podcast/genres')
      return route.fulfill({
        json: {
          genres: Array.from({ length: 16 }, (_, i) => ({
            id: 1300 + i,
            name: `Category ${i + 1}`,
          })),
        },
      });
    if (path.endsWith('/watchlist'))
      return route.fulfill({ json: { ...paged([]), filtersSupported: true } });
    if (
      path.startsWith('/discover/genreslider') ||
      path === '/settings/discover' ||
      path.endsWith('/discover-book-sections')
    )
      return route.fulfill({ json: [] });
    if (path === '/issue')
      return route.fulfill({
        json: { results: [], pageInfo: { pages: 1, results: 0 } },
      });
    if (path.startsWith('/genres/') || path.startsWith('/service/'))
      return route.fulfill({ json: [] });
    return route.fulfill({ json: paged([]) });
  });
}

const PHONE_AREA = '.phone-filter-row, .browse-applied';
// [name, address with filters set, what the always-visible filter area is on phones, the
// wider selector that also finds the old (pre-sheet) filter blocks, for before/after numbers]
const PAGES: [string, string, string, string, number][] = [
  ['discover', '/', '.navchips', '.navchips', 70],
  [
    'comics',
    '/comics?type=manga&genre=Action&status=ongoing&sort=trending',
    PHONE_AREA,
    '.toolbar:has(> .seg), details.more-filters',
    140,
  ],
  [
    'books',
    '/books?sort=trending&genre=fantasy',
    PHONE_AREA,
    'form[aria-label="Book Discovery Search"], section > .toolbar:has(> .seg)',
    140,
  ],
  [
    'music',
    '/music?type=album&genre=rock',
    PHONE_AREA,
    '.toolbar:has(> .sel), details.more-filters:not(.music-catalog)',
    140,
  ],
  ['podcasts', '/podcasts', '.pod-genres', '.pod-genres', 70],
  [
    'requests',
    '/requests?tab=everyone&mediaType=movie&timeFrame=7d',
    PHONE_AREA,
    '.chips.wrap[role="group"], .toolbar[role="group"]',
    140,
  ],
];

async function filterArea(page: Page, selector: string) {
  return page.evaluate((selector) => {
    const boxes = [...document.querySelectorAll(selector)]
      .filter((el) => !el.closest('.sheet-wrap'))
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0);
    if (!boxes.length) return 0;
    return Math.round(
      Math.max(...boxes.map((r) => r.bottom)) -
        Math.min(...boxes.map((r) => r.top))
    );
  }, selector);
}

for (const [name, path, phoneArea, wideArea, limit] of PAGES) {
  test(`phone filters on ${name} stay compact with filters set`, async ({
    page,
  }, info) => {
    test.skip(
      (page.viewportSize()?.width ?? 1440) >= 700 && !process.env.FILTER_SHOTS,
      'phones only'
    );
    await fixtures(page);
    if (process.env.FILTER_SHOTS)
      await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(testAppPath(path));
    await expect(page.locator('h1').first()).toBeVisible();
    await page.waitForTimeout(600);
    if (process.env.FILTER_SHOTS) {
      console.log(
        `MEASURE ${name} ${await filterArea(page, `${wideArea}, ${PHONE_AREA}`)}`
      );
      await page.screenshot({
        path: `${process.env.FILTER_SHOTS}/${process.env.FILTER_LABEL ?? 'shot'}-${name}.png`,
      });
      return;
    }
    expect(info.project.name).not.toBe('desktop');
    await expect(page.locator(phoneArea).first()).toBeVisible();
    const height = await filterArea(page, phoneArea);
    expect(height).toBeLessThan(limit);
  });
}

test('podcasts: Following narrows the chart to the shows you follow', async ({
  page,
}) => {
  await fixtures(page);
  // registered after the fixtures, so this answer wins
  await page.route('**/api/v1/podcast/discover?*', (route) =>
    route.fulfill({
      json: {
        results: [
          {
            title: 'Followed Show',
            author: 'Host A',
            feedUrl: 'https://feeds.example.com/a',
            inLibrary: true,
            libraryItemId: 'li-a',
            genres: [],
          },
          {
            title: 'Other Show',
            author: 'Host B',
            feedUrl: 'https://feeds.example.com/b',
            inLibrary: false,
            genres: [],
          },
        ],
      },
    })
  );
  await page.goto(testAppPath('/podcasts'));
  const chart = page.locator('.pod-chart');
  await expect(chart.getByText('Followed Show')).toBeVisible();
  await expect(chart.getByText('Other Show')).toBeVisible();
  const following = page.getByRole('group', { name: 'Following' });
  await following
    .getByRole('button', { name: 'Following', exact: true })
    .click();
  await expect(chart.getByText('Other Show')).toHaveCount(0);
  await expect(chart.getByText('Followed Show')).toBeVisible();
  await following.getByRole('button', { name: 'Not following' }).click();
  await expect(chart.getByText('Followed Show')).toHaveCount(0);
  await expect(chart.getByText('Other Show')).toBeVisible();
});
