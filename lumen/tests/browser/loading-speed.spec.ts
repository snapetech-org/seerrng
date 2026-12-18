import { expect, test, type Page } from '@playwright/test';
import { testAppPath } from './testAppPath';

// Loading on a distant connection: the first questions start before the app has loaded and
// are asked once, each page downloads on its own behind a skeleton, request lists ask for
// their pages together and come back at once on a quick return, and the font is our own.
const requests = (count: number, requesterId = 1) =>
  Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    type: 'movie',
    status: 2,
    is4k: false,
    createdAt: new Date(Date.UTC(2026, 10, 8, 12) - i * 60_000).toISOString(),
    requestedBy: { id: requesterId, displayName: 'viewer' },
    media: { mediaType: 'movie', tmdbId: 1000 + i, status: 5 },
  }));

async function fixture(
  page: Page,
  {
    permissions = 2,
    count = 40,
    hold,
  }: {
    permissions?: number;
    count?: number;
    hold?: (url: URL) => boolean;
  } = {}
) {
  const asked: { path: string; at: number }[] = [];
  const answered: { path: string; at: number }[] = [];
  const list = requests(count);
  await page.route('https://**/*', (r) => r.abort());
  await page.route('**/lumen-config.json', (r) => r.fulfill({ json: {} }));
  await page.route('**/api/v1/**', async (r) => {
    const url = new URL(r.request().url());
    const path = url.pathname.replace(/^\/lumen(?=\/)/, '').slice(7);
    asked.push({ path: path + url.search, at: Date.now() });
    if (hold?.(url)) return; // never answered
    await new Promise((resolve) => setTimeout(resolve, 150));
    answered.push({ path: path + url.search, at: Date.now() });
    if (path === '/auth/me')
      return r.fulfill({ json: { id: 1, displayName: 'viewer', permissions } });
    if (path === '/settings/public')
      return r.fulfill({ json: { mediaServerType: 1 } });
    if (path === '/user/1/settings/main')
      return r.fulfill({ json: { locale: 'en' } });
    if (path === '/request' || path === '/request/status') {
      const take = Number(url.searchParams.get('take') || 20);
      const skip = Number(url.searchParams.get('skip') || 0);
      const filter = url.searchParams.get('filter');
      const rows = filter === 'pending' || filter === 'processing' ? [] : list;
      return r.fulfill({
        json: {
          pageInfo: {
            pages: Math.ceil(rows.length / take),
            results: rows.length,
          },
          results: rows.slice(skip, skip + take),
        },
      });
    }
    const movie = path.match(/^\/movie\/(\d+)$/);
    if (movie)
      return r.fulfill({
        json: {
          id: Number(movie[1]),
          title: `Title ${movie[1]}`,
          overview: 'A film.',
          releaseDate: '2024-03-01',
          runtime: 100,
          genres: [],
          credits: { cast: [], crew: [] },
        },
      });
    if (path.startsWith('/movie/')) return r.fulfill({ json: { results: [] } });
    return r.fulfill({ json: {} });
  });
  return { asked, answered };
}

test('the first questions start before the app loads and are each asked once', async ({
  page,
}) => {
  const fonts: string[] = [];
  page.on('request', (request) => {
    if (/fonts\.(googleapis|gstatic)\.com|\.woff2/.test(request.url()))
      fonts.push(request.url());
  });
  const { asked } = await fixture(page);
  const boot = page.waitForRequest(/\/lumen-boot\.js$/);
  await page.goto(testAppPath('/requests'));
  await boot;
  await expect(page.locator('.rq').first()).toBeVisible();
  const count = (path: string) => asked.filter((a) => a.path === path).length;
  expect(count('/auth/me')).toBe(1);
  expect(count('/settings/public')).toBe(1);
  expect(count('/user/1/settings/main')).toBe(1);
  expect(count('/request/count')).toBe(1);
  // the font comes from Lumen itself, never from Google
  expect(
    fonts.some((url) => /fonts\.(googleapis|gstatic)\.com/.test(url))
  ).toBe(false);
  expect(
    fonts.some((url) => /figtree-latin-wght-normal-.*\.woff2$/.test(url))
  ).toBe(true);
});

test('a title page reuses the account settings the menu just read', async ({
  page,
}) => {
  const { asked } = await fixture(page);
  await page.goto(testAppPath('/movie/55'));
  await expect(page.getByRole('heading', { name: 'Title 55' })).toBeVisible();
  const count = (path: string) => asked.filter((a) => a.path === path).length;
  expect(count('/user/1/settings/main')).toBe(1);
  expect(count('/movie/55')).toBe(1);
});

test('a page still downloading shows its skeleton, then the page', async ({
  page,
}) => {
  await fixture(page);
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route(/\/assets\/Requests-[\w-]+\.js$/, async (route) => {
    await released;
    await route.continue();
  });
  await page.goto(testAppPath('/requests'));
  await expect(page.locator('.page-skeleton')).toBeVisible();
  await expect(page.locator('.page-skeleton')).toHaveAttribute(
    'aria-busy',
    'true'
  );
  release();
  await expect(page.locator('.rq').first()).toBeVisible();
  await expect(page.locator('.page-skeleton')).toHaveCount(0);
});

test('Everyone asks for the small pages of its first screen together', async ({
  page,
}) => {
  const { asked, answered } = await fixture(page);
  await page.goto(testAppPath('/requests?tab=everyone'));
  await expect(page.locator('.rq').nth(19)).toBeVisible();
  const firstScreen = (list: { path: string; at: number }[]) =>
    list.filter((a) => {
      if (!a.path.startsWith('/request?')) return false;
      const q = new URLSearchParams(a.path.split('?')[1]);
      return q.get('filter') === 'all' && Number(q.get('skip')) < 20;
    });
  const sent = firstScreen(asked);
  expect(
    sent
      .map((a) => new URLSearchParams(a.path.split('?')[1]).get('skip'))
      .sort()
  ).toEqual(['0', '15']);
  // the second was asked before the first was answered
  const firstAnswer = Math.min(...firstScreen(answered).map((a) => a.at));
  expect(Math.max(...sent.map((a) => a.at))).toBeLessThan(firstAnswer);
});

test('My requests shows its newest page before the rest of the history arrives', async ({
  page,
}) => {
  // everything after the first page of the history never answers
  await fixture(page, {
    permissions: 32,
    count: 60,
    hold: (url) =>
      url.pathname.endsWith('/request') &&
      url.searchParams.get('requestedBy') === '1' &&
      Number(url.searchParams.get('skip')) > 0,
  });
  await page.goto(testAppPath('/requests?tab=all'));
  await expect(page.locator('.rq')).toHaveCount(15);
});

test('a quick return to Requests shows the list from a moment ago at once', async ({
  page,
}) => {
  let holdLists = false;
  await fixture(page, {
    hold: (url) => holdLists && /\/request(\/status)?$/.test(url.pathname),
  });
  await page.goto(testAppPath('/requests?tab=everyone'));
  // every title of the first screen looked up
  await expect(page.locator('.rq').nth(19).getByRole('link')).toHaveText(
    'Title 1019'
  );
  // leave and come back inside the app while SeerrNG is slow to answer
  holdLists = true;
  if ((page.viewportSize()?.width ?? 0) < 1040)
    await page
      .locator('.tabbar')
      .getByRole('link', { name: 'Discover', exact: true })
      .click();
  else await page.getByRole('link', { name: 'SeerrNG home' }).click();
  await expect(page.locator('.rq')).toHaveCount(0);
  await page.goBack();
  await expect(page.locator('.rq').first().getByRole('link')).toHaveText(
    'Title 1000'
  );
  await expect(page.locator('.rq')).toHaveCount(20);
});

test('Search opened from a link keeps the phone tabs until the box is tapped', async ({
  page,
}) => {
  test.skip((page.viewportSize()?.width ?? 1440) >= 700, 'phone tabs only');
  await fixture(page);
  // Search's own shelves: empty lists
  await page.route(/\/api\/v1\/(discover|search)/, (route) =>
    route.fulfill({
      json: { page: 1, totalPages: 1, totalResults: 0, results: [] },
    })
  );
  await page.goto(testAppPath('/search'));
  const box = page.locator('#sq');
  await expect(box).toBeFocused();
  const tabs = page.locator('.tabbar');
  await expect(tabs).not.toHaveAttribute('data-hidden', /.*/);
  await page.getByRole('heading', { level: 1 }).click();
  await expect(box).not.toBeFocused();
  await box.click();
  await expect(tabs).toHaveAttribute('data-hidden', 'true');
});
