import { expect, test, type Page, type Route } from '@playwright/test';
import { openMoreActions } from './discoveryFilters';
import { openPhoneSections } from './phoneSections';
import { testAppPath as mountedTestAppPath } from './testAppPath';

const testMount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';

// Review fixes on the pages: 4K for series without admin rights, light download polling,
// safe focus in confirmations, toasts outside the inert app, local dates, games while the
// catalogues are checked, owned audiobooks, comic editions, Not yet paging and retries.
const paged = (results: unknown[], page = 1, totalPages = 1) => ({
  page,
  totalPages,
  totalResults: totalPages * results.length,
  results,
});
type Handler = (
  path: string,
  url: URL,
  route: Route
) => Promise<unknown> | unknown;
type Fulfill = Parameters<Route['fulfill']>[0];

async function fixtures(
  page: Page,
  {
    handle = () => undefined,
    permissions = 2,
    pub = {},
    locale = 'en',
  }: {
    handle?: Handler;
    permissions?: number;
    pub?: Record<string, unknown>;
    locale?: string;
  } = {}
) {
  const posts: { path: string; body: unknown }[] = [];
  await page.route('https://**/*', (r) => r.abort());
  await page.route('**/lumen-config.json', (r) => r.fulfill({ json: {} }));
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.slice(7);
    if (req.method() !== 'GET') posts.push({ path, body: req.postDataJSON() });
    const custom = await handle(path, url, route);
    if (custom === 'handled') return;
    if (custom !== undefined) return route.fulfill(custom as Fulfill);
    if (path === '/lumen/configuration') return route.fulfill({ json: {} });
    if (path === '/auth/me')
      return route.fulfill({
        json: { id: 1, displayName: 'fam', permissions },
      });
    if (path === '/settings/public')
      return route.fulfill({ json: { mediaServerType: 1, ...pub } });
    if (path === '/user/1/settings/main')
      return route.fulfill({ json: { locale } });
    if (path.startsWith('/service/') || path.startsWith('/genres/'))
      return route.fulfill({ json: [] });
    return route.fulfill({ json: paged([]) });
  });
  return posts;
}

// ---- A: 4K for series ----
const show = {
  id: 84773,
  name: 'Rings',
  overview: 'Rings.',
  genres: [],
  numberOfSeasons: 2,
  firstAirDate: '2022-09-01',
  seasons: [
    {
      seasonNumber: 1,
      episodeCount: 8,
      name: 'Season 1',
      airDate: '2022-09-01',
    },
    {
      seasonNumber: 2,
      episodeCount: 8,
      name: 'Season 2',
      airDate: '2024-08-29',
    },
  ],
};

test('Request 4K Series without request management can pick 4K on the series page', async ({
  page,
}) => {
  // REQUEST (32) + REQUEST_4K_TV (4096), no admin or manage requests
  const posts = await fixtures(page, {
    permissions: 32 | 4096,
    pub: { series4kEnabled: true, partialRequestsEnabled: true },
    handle: (path) => (path === '/tv/84773' ? { json: show } : undefined),
  });
  await page.goto(mountedTestAppPath('/tv/84773'));
  const quality = page.getByRole('group', { name: 'Quality' });
  await expect(quality).toBeVisible();
  await expect(page.getByText('Advanced Request Options')).toHaveCount(0);
  await quality.getByRole('button', { name: '4K' }).click();
  await expect(quality.getByRole('button', { name: '4K' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await page
    .getByRole('button', { name: 'Select entire series', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Request entire series in 4K' })
    .filter({ visible: true })
    .click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toEqual({
    path: '/request',
    body: {
      mediaType: 'tv',
      mediaId: 84773,
      seasons: 'all',
      is4k: true,
      monitorFutureSeasons: false,
    },
  });
});

test('no 4K choice without the permission or with series 4K off', async ({
  page,
}) => {
  await fixtures(page, {
    permissions: 32,
    pub: { series4kEnabled: true },
    handle: (path) => (path === '/tv/84773' ? { json: show } : undefined),
  });
  await page.goto(mountedTestAppPath('/tv/84773'));
  await expect(page.getByRole('heading', { name: 'Seasons' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Quality' })).toHaveCount(0);
});

// ---- B: polling ----
const downloading = (left: number) => ({
  id: 7,
  type: 'movie',
  status: 2,
  is4k: false,
  createdAt: '2026-11-10T12:00:00.000Z',
  seasons: [],
  requestedBy: { id: 1, displayName: 'fam' },
  media: {
    mediaType: 'movie',
    tmdbId: 700,
    status: 3,
    downloadStatus: [{ size: 100, sizeLeft: left }],
  },
});
const done = (i: number) => ({
  id: 100 + i,
  type: 'movie',
  status: 2,
  is4k: false,
  createdAt: `2026-11-0${1 + (i % 8)}T12:00:00.000Z`,
  seasons: [],
  requestedBy: { id: 1, displayName: 'fam' },
  media: { mediaType: 'movie', tmdbId: 800 + i, status: 5 },
});

for (const everyone of [false, true]) {
  test(`a poll on ${everyone ? 'Everyone' : 'My requests'} asks only for requests in progress`, async ({
    page,
  }) => {
    await page.clock.install();
    let left = 60;
    const calls: string[] = [];
    let lastCall = Date.now();
    await fixtures(page, {
      handle: (path, url) => {
        lastCall = Date.now();
        if (path === '/request/status') return { status: 404, json: {} };
        if (path === '/request/count')
          return { json: { pending: 0, total: 31 } };
        if (path === '/request') {
          calls.push(url.searchParams.get('filter') || '');
          const filter = url.searchParams.get('filter');
          const take = Number(url.searchParams.get('take') || 20);
          const skip = Number(url.searchParams.get('skip') || 0);
          const list =
            filter === 'processing'
              ? [downloading(left)]
              : filter === 'pending'
                ? []
                : [
                    downloading(left),
                    ...Array.from({ length: 30 }, (_, i) => done(i)),
                  ];
          return {
            json: {
              pageInfo: {
                pages: Math.ceil(list.length / take),
                results: list.length,
              },
              results: list.slice(skip, skip + take),
            },
          };
        }
        if (path.startsWith('/movie/'))
          return {
            json: { id: +path.slice(7), title: `Film ${path.slice(7)}` },
          };
      },
    });
    await page.goto(
      mountedTestAppPath(
        everyone ? '/requests?tab=everyone' : '/requests?tab=active'
      )
    );
    await expect(page.getByText('Downloading 40%').first()).toBeVisible();
    // let the first load (and its title lookups) settle, then count only what one tick asks for
    await expect.poll(() => Date.now() - lastCall > 700).toBe(true);
    await page.clock.runFor(2_000);
    calls.length = 0;
    left = 20;
    await page.clock.runFor(30_000);
    await expect(page.getByText('Downloading 80%').first()).toBeVisible();
    expect(calls).toEqual(['processing']);
  });
}

// ---- C: confirmations start on the safe choice ----
test('a confirmation focuses Keep it, not the action that cannot be undone', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto(mountedTestAppPath('/me'));
  await openPhoneSections(page);
  await openPhoneSections(page);
  await page.getByRole('button', { name: 'Reset to defaults' }).click();
  const ask = page.getByRole('alertdialog', { name: 'Reset to defaults?' });
  await expect(ask.getByRole('button', { name: 'Keep it' })).toBeFocused();
});

// ---- D: toasts are announced while a sheet makes the app inert ----
test('the toast live region sits outside #root', async ({ page }) => {
  await fixtures(page);
  await page.goto(mountedTestAppPath('/me'));
  await openPhoneSections(page);
  await openPhoneSections(page);
  const toast = page.locator('.toast[role="status"]');
  await expect(toast).toHaveCount(1);
  expect(await toast.evaluate((e) => !!e.closest('#root'))).toBe(false);
  await page.getByRole('button', { name: 'Reset to defaults' }).click();
  expect(
    await page.locator('#root').evaluate((e) => (e as HTMLElement).inert)
  ).toBe(true);
  expect(await toast.evaluate((e) => !!e.closest('[inert]'))).toBe(false);
});

// ---- E: today is the viewer's date, not UTC's ----
test.describe('in the evening west of Greenwich', () => {
  test.use({ timezoneId: 'America/New_York' });
  test('a film out tomorrow is still unreleased, a season out tomorrow premieres', async ({
    page,
  }) => {
    // 23:30 on Nov 13 in New York is already Nov 14 in UTC
    await page.clock.install({ time: new Date('2026-11-14T04:30:00Z') });
    await fixtures(page, {
      permissions: 32,
      handle: (path) => {
        if (path === '/movie/55')
          return {
            json: {
              id: 55,
              title: 'Tomorrow Film',
              genres: [],
              releaseDate: '2026-11-14',
            },
          };
        if (path === '/tv/56')
          return {
            json: {
              ...show,
              id: 56,
              seasons: [
                show.seasons[0],
                { ...show.seasons[1], airDate: '2026-11-14' },
              ],
            },
          };
      },
    });
    await page.goto(mountedTestAppPath('/movie/55'));
    await expect(
      page
        .getByRole('button', { name: 'Request · downloads on release' })
        .filter({ visible: true })
    ).toBeVisible();
    await page.goto(mountedTestAppPath('/tv/56'));
    await expect(page.locator('.srow').nth(1)).toContainText(
      'Premieres Nov 14'
    );
  });
});

// ---- F: games while the catalogue checks run ----
test('Games shows placeholders while the catalogues are checked, then an error with Retry', async ({
  page,
}) => {
  let release: (() => void) | undefined;
  let fail = true;
  await fixtures(page, {
    pub: { enabledMediaCategories: { game: true }, softwareEnabled: true },
    handle: async (path, url) => {
      if (!path.startsWith('/request/software/catalog/')) return undefined;
      if (url.searchParams.get('limit') === '1') {
        if (fail) {
          await new Promise<void>((resolve) => (release = resolve));
          return { status: 404, json: {} };
        }
        return { json: { results: [] } };
      }
      return {
        json: {
          results: [
            {
              id: '9',
              catalogProvider: 'igdb',
              catalogId: '9',
              title: 'Found Game',
              summary: '',
              coverUrl: '',
              releaseDate: '2026-01-01',
              platforms: [],
              genres: [],
            },
          ],
          nextOffset: null,
        },
      };
    },
  });
  await page.goto(mountedTestAppPath('/games'));
  await expect(page.getByRole('heading', { name: 'Games' })).toBeVisible();
  await expect(
    page.locator('[aria-busy="true"][aria-label="Loading"]')
  ).toBeVisible();
  await expect(page.getByText('No games found')).toHaveCount(0);
  await expect.poll(() => !!release).toBe(true);
  fail = false;
  release!();
  await expect(page.getByText('Couldn’t load games')).toBeVisible();
  await expect(page.getByText('No games found')).toHaveCount(0);
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(
    page.getByRole('link', { name: 'Found Game', exact: true })
  ).toBeVisible();
});

test('Games gives its loading placeholder a localized accessible name', async ({
  page,
}) => {
  await fixtures(page, {
    pub: { enabledMediaCategories: { game: true }, softwareEnabled: true },
    locale: 'fr',
    handle: async (path, url) => {
      if (
        path.startsWith('/request/software/catalog/') &&
        url.searchParams.get('limit') === '1'
      ) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        return { status: 404, json: {} };
      }
      return undefined;
    },
  });
  await page.goto(mountedTestAppPath('/games'));
  await expect(
    page.locator('[aria-busy="true"][aria-label="Chargement"]')
  ).toBeVisible();
});

// ---- G, N, O, P, S: book page ----
const bookId = 'bookshelf:42:aGM6MTIzNDU'; // Hardcover work 12345
const audioMedia = {
  status: 5,
  availableEbookServiceIds: null,
  availableAudiobookServiceIds: [1],
  audiobookLibraryServiceId: 1,
  audiobookLibraryItemId: 'abs-item',
};
const book = (extra: Record<string, unknown> = {}) => ({
  id: bookId,
  mediaType: 'book',
  title: 'Owned Story',
  author: 'Ada Writer',
  description: 'A story.',
  posterPath: '/cover.jpg',
  ...extra,
});
const edition = (id: string, narrators: string[], extra = {}) => ({
  id,
  format: 'audiobook',
  language: 'en',
  narrators,
  ...extra,
});

test('an owned audiobook without the companion shows the library, not Request', async ({
  page,
}) => {
  await fixtures(page, {
    handle: (path) => {
      if (path.startsWith('/book/'))
        return { json: book({ mediaInfo: audioMedia }) };
      if (path === '/editions/book')
        return { json: { editions: [edition('hc:1', ['Jane Reader'])] } };
    },
  });
  await page.goto(
    mountedTestAppPath(`/book/${encodeURIComponent(bookId)}?f=audio`)
  );
  await expect(page.locator('.nrow').first()).toContainText('Jane Reader');
  await expect(
    page
      .getByRole('button', { name: 'In your library' })
      .filter({ visible: true })
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /^Request/ })).toHaveCount(0);
});

test('Any English narrator never pins a recording that cannot be pinned', async ({
  page,
}) => {
  const posts = await fixtures(page, {
    handle: (path, url, route) => {
      if (path.startsWith('/book/')) return { json: book() };
      if (path === '/editions/book')
        return {
          json: {
            editions: [
              edition('hc:9', ['Bob Voice'], {
                selected: true,
                requestable: false,
              }),
              edition('hc:2', ['Ann Voice']),
            ],
          },
        };
      if (path === '/request' && route.request().method() === 'POST')
        return { status: 201, json: { id: 1 } };
    },
  });
  await page.goto(
    mountedTestAppPath(`/book/${encodeURIComponent(bookId)}?f=audio`)
  );
  await page.getByRole('radio', { name: /Any English narrator/ }).click();
  await page
    .getByRole('button', { name: 'Request audiobook' })
    .filter({ visible: true })
    .click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0].body).toMatchObject({
    preferredEditionId: 'hc:2',
    editionPolicy: 'either',
  });
});

test('two quick taps on Request send one book request', async ({ page }) => {
  const posts = await fixtures(page, {
    handle: async (path, url, route) => {
      if (path.startsWith('/book/')) return { json: book({ id: 'OL7W' }) };
      if (path === '/request' && route.request().method() === 'POST') {
        await new Promise((r) => setTimeout(r, 300));
        return { status: 201, json: { id: 1 } };
      }
    },
  });
  await page.goto(mountedTestAppPath('/book/OL7W'));
  const button = page
    .getByRole('button', { name: 'Request ebook' })
    .filter({ visible: true });
  await expect(button).toBeVisible();
  // Both clicks land before React re-renders the button as busy.
  await button.evaluate((b) => {
    (b as HTMLButtonElement).click();
    (b as HTMLButtonElement).click();
  });
  await page.waitForTimeout(600);
  expect(posts.filter((p) => p.path === '/request')).toHaveLength(1);
});

test('a book id with a literal % opens instead of crashing', async ({
  page,
}) => {
  await fixtures(page, {
    handle: (path) =>
      path.startsWith('/book/')
        ? { json: book({ id: 'OL%W', title: 'Percent Book' }) }
        : undefined,
  });
  await page.goto(mountedTestAppPath('/book/OL%25W'));
  await expect(
    page.getByRole('heading', { name: 'Percent Book' })
  ).toBeVisible();
});

test.describe('phones', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  test('picking another narrator keeps Listen in Audiobookshelf on a phone', async ({
    page,
  }) => {
    await fixtures(page, {
      handle: (path) => {
        if (path.startsWith('/book/'))
          return { json: book({ mediaInfo: audioMedia }) };
        if (path === '/editions/book')
          return {
            json: {
              // Jane Reader's copy is here, Ann Voice can be added alongside it
              source: 'library',
              supportsAlongside: true,
              editions: [
                edition('hc:1', ['Jane Reader'], {
                  owned: true,
                  selected: true,
                }),
                edition('hc:2', ['Ann Voice']),
              ],
            },
          };
      },
    });
    await page.route('**/lumen-config.json', (r) =>
      r.fulfill({ json: { audiobookshelfUrl: 'https://abs.example.org' } })
    );
    await page.route('**/api/v1/lumen/configuration', (r) =>
      r.fulfill({ json: { audiobookshelfUrl: 'https://abs.example.org' } })
    );
    await page.goto(
      mountedTestAppPath(`/book/${encodeURIComponent(bookId)}?f=audio`)
    );
    await page.getByRole('radio', { name: /Ann Voice/ }).click();
    await expect(
      page
        .getByRole('button', { name: /Request another narrator/ })
        .filter({ visible: true })
    ).toBeVisible();
    await expect(
      page
        .getByRole('link', { name: 'Listen in Audiobookshelf' })
        .filter({ visible: true })
    ).toHaveCount(1);
  });
});

// ---- H, L, M, N, R: comics ----
const ed = (id: string, languageName: string, extra = {}) => ({
  id,
  title: 'Blade Saga',
  publisher: `Pub ${id}`,
  language: languageName.slice(0, 2).toLowerCase(),
  languageName,
  startYear: '2020',
  issueCount: 10,
  ...extra,
});
// part of it here and the rest downloading
const owned = {
  status: 3,
  readerUrl: 'https://manga.example.com/library/2/series/41',
  comicProgress: { owned: 3, total: 10 },
  downloadStatus: [{ percent: 50 }],
};
const work = (extra = {}) => ({
  id: 'al-1',
  mediaType: 'comic',
  kind: 'manga',
  title: 'Blade Saga',
  startYear: '2020',
  status: 'ongoing',
  genres: [],
  editions: [
    ed('11', 'English', { recommended: true, mediaInfo: owned }),
    ed('12', 'French'),
  ],
  editionsResolved: true,
  recommendedId: '11',
  mediaInfo: owned,
  mediaEditionId: '11',
  ...extra,
});
const comicPub = {
  comicsEnabled: true,
  enabledMediaCategories: { comic: true },
};

test('Kavita links require a series route', async ({ page }, info) => {
  await fixtures(page, {
    pub: comicPub,
    handle: (path) => {
      if (path.startsWith('/comic/work/') && !path.endsWith('/issues')) {
        const valid = path === '/comic/work/al-1';
        const mediaInfo = {
          ...owned,
          readerUrl: valid
            ? 'https://manga.example.com/kavita/library/2/series/41'
            : 'https://manga.example.com/settings',
        };
        return {
          json: work({
            mediaInfo,
            editions: [ed('11', 'English', { recommended: true, mediaInfo })],
          }),
        };
      }
      if (path.endsWith('/issues')) return { json: paged([]) };
    },
  });
  const read = page
    .getByRole('link', { name: 'Read in Kavita' })
    .filter({ visible: true });
  await page.goto(mountedTestAppPath('/comic/al-1'));
  await expect(read).toHaveAttribute(
    'href',
    'https://manga.example.com/kavita/library/2/series/41'
  );
  await page.screenshot({
    path: info.outputPath('kavita-series-link.png'),
    animations: 'disabled',
  });
  await page.goto(mountedTestAppPath('/comic/al-2'));
  await expect(page.getByRole('heading', { name: 'Blade Saga' })).toBeVisible();
  await expect(read).toHaveCount(0);
  await page.screenshot({
    path: info.outputPath('kavita-nonseries-link.png'),
    animations: 'disabled',
  });
});

test('an edition not in the library shows its own state, not the owned one', async ({
  page,
}) => {
  await fixtures(page, {
    pub: comicPub,
    handle: (path) => {
      if (path === '/comic/work/al-1') return { json: work() };
      if (path.endsWith('/issues')) return { json: paged([]) };
      if (path.startsWith('/comic/')) return { json: {} };
    },
  });
  await page.goto(mountedTestAppPath('/comic/al-1'));
  const read = page
    .getByRole('link', { name: 'Read in Kavita' })
    .filter({ visible: true });
  await expect(read).toHaveCount(1);
  await expect(page.locator('.dnote')).toContainText('3 of 10');
  await page.getByRole('radio', { name: /French/ }).click();
  await expect(read).toHaveCount(0);
  await expect(page.locator('.dnote')).toHaveCount(0);
  await expect(page.locator('.progress')).toHaveCount(0);
  await expect(
    page
      .getByRole('button', { name: 'Request · Pub 12, French' })
      .filter({ visible: true })
  ).toBeVisible();
});

test('comic download progress combines percentage and byte-based queue items', async ({
  page,
}, info) => {
  await page.clock.install();
  let reads = 0;
  let failing = false;
  let media = {
    ...owned,
    downloadStatus: [{ percent: 80 }, { size: 100, sizeLeft: 60 }],
  };
  await fixtures(page, {
    pub: comicPub,
    handle: (path) => {
      if (path === '/comic/work/al-1') {
        reads++;
        if (failing) return { status: 500, json: { message: 'Offline' } };
        return {
          json: work({
            mediaInfo: media,
            editions: [ed('11', 'English', { mediaInfo: media })],
          }),
        };
      }
      if (path.endsWith('/issues')) return { json: paged([]) };
      if (path.startsWith('/comic/')) return { json: {} };
    },
  });
  await page.goto(mountedTestAppPath('/comic/al-1'));
  await expect(page.locator('.dstatus')).toContainText('Downloading');
  await page.screenshot({
    path: info.outputPath('comic-progress.png'),
    fullPage: true,
  });
  await expect(page.locator('.dstatus')).toContainText('Downloading 60%');
  await expect(
    page.getByRole('progressbar', { name: 'Download progress' })
  ).toHaveAttribute('aria-valuenow', '60');
  failing = true;
  await page.clock.fastForward(60_000);
  await expect.poll(() => reads).toBe(2);
  await expect(page.locator('.dstatus')).toContainText('Downloading 60%');
  failing = false;
  media = {
    ...media,
    downloadStatus: [{ percent: 100 }, { size: 100, sizeLeft: 40 }],
  };
  await page.clock.fastForward(60_000);
  await expect(page.locator('.dstatus')).toContainText('Downloading 80%');
  await page.screenshot({
    path: info.outputPath('comic-progress-updated.png'),
    fullPage: true,
  });
  media = { ...media, status: 5, downloadStatus: [] };
  await page.clock.fastForward(60_000);
  await expect(page.locator('.dstatus')).toContainText('Complete');
  await page.clock.fastForward(120_000);
  expect(reads).toBe(4);
});

test('comic pages that fail offer Retry, volumes included', async ({
  page,
}) => {
  let workFails = true;
  let issuesFail = true;
  await fixtures(page, {
    pub: comicPub,
    handle: (path) => {
      if (path === '/comic/work/al-1')
        return workFails
          ? { status: 500, json: { message: 'boom' } }
          : { json: work() };
      if (path.endsWith('/issues'))
        return issuesFail
          ? { status: 500, json: { message: 'boom' } }
          : { json: paged([{ id: '1', issueNumber: '1', name: 'Vol. 1' }]) };
      if (path.startsWith('/comic/')) return { json: {} };
    },
  });
  await page.goto(mountedTestAppPath('/comic/al-1'));
  await expect(page.getByText('Couldn’t load this comic')).toBeVisible();
  workFails = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('Couldn’t load the volumes')).toBeVisible();
  issuesFail = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('Vol. 1')).toBeVisible();
});

test('two quick taps on a comic Request send one request', async ({ page }) => {
  const posts = await fixtures(page, {
    pub: comicPub,
    handle: async (path, url, route) => {
      if (path === '/comic/work/al-1')
        return {
          json: work({
            editions: [ed('11', 'English', { recommended: true })],
            mediaInfo: undefined,
            mediaEditionId: undefined,
          }),
        };
      if (path === '/service/comic')
        return {
          json: [
            {
              id: 11,
              name: 'Fixture Comics',
              isDefault: true,
              backendType: 'backissue',
            },
          ],
        };
      if (path.endsWith('/issues')) return { json: paged([]) };
      if (path === '/request' && route.request().method() === 'POST') {
        await new Promise((r) => setTimeout(r, 300));
        return { status: 201, json: { id: 1 } };
      }
      if (path.startsWith('/comic/')) return { json: {} };
    },
  });
  await page.goto(mountedTestAppPath('/comic/al-1'));
  const button = page
    .getByRole('button', { name: 'Request manga' })
    .filter({ visible: true });
  await expect(button).toBeVisible();
  await button.click();
  const submit = page.getByRole('alertdialog').getByRole('button').first();
  await expect(submit).toBeVisible();
  await submit.evaluate((b) => {
    (b as HTMLButtonElement).click();
    (b as HTMLButtonElement).click();
  });
  await page.waitForTimeout(600);
  expect(posts.filter((p) => p.path === '/request')).toHaveLength(1);
});

const hoverable = (name: string) => name === 'desktop';
const unresolved = {
  ...work(),
  id: 'al-2',
  title: 'Fresh Saga',
  editions: [],
  editionsResolved: false,
  recommendedId: undefined,
  mediaInfo: undefined,
  mediaEditionId: undefined,
};

test('a card quick request checks the looked-up edition first', async ({
  page,
}, info) => {
  test.skip(!hoverable(info.project.name), 'needs a mouse');
  const posts = await fixtures(page, {
    pub: comicPub,
    handle: (path) => {
      if (path === '/discover/comics/browse')
        return { json: paged([unresolved]) };
      if (path === '/discover/comics/landing') return { json: {} };
      // looked up on the tap: its English edition is already complete
      if (path === '/comic/work/al-2')
        return {
          json: {
            ...unresolved,
            editions: [
              ed('21', 'English', {
                recommended: true,
                mediaInfo: { status: 5 },
              }),
            ],
            editionsResolved: true,
            recommendedId: '21',
          },
        };
    },
  });
  await page.goto(mountedTestAppPath('/comics?type=manga'));
  const card = page.locator('.comic-grid .poster').first();
  await card.hover();
  await card.getByRole('button', { name: 'Request', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Fresh Saga: Complete');
  expect(posts).toEqual([]);
});

test('a card that goes away during its lookup does not navigate', async ({
  page,
}, info) => {
  test.skip(!hoverable(info.project.name), 'needs a mouse');
  let release: (() => void) | undefined;
  await fixtures(page, {
    pub: comicPub,
    handle: async (path) => {
      if (path === '/discover/comics/browse')
        return { json: paged([unresolved]) };
      if (path === '/discover/comics/landing') return { json: {} };
      if (path === '/comic/work/al-2') {
        await new Promise<void>((resolve) => (release = resolve));
        // no edition found: the card would open the edition picker
        return { json: { ...unresolved, editionsResolved: true } };
      }
    },
  });
  await page.goto(mountedTestAppPath('/comics?type=manga'));
  const card = page.locator('.comic-grid .poster').first();
  await card.hover();
  await card.getByRole('button', { name: 'Request', exact: true }).click();
  await expect.poll(() => !!release).toBe(true);
  await page.goto(mountedTestAppPath('/me'));
  await openPhoneSections(page);
  await openPhoneSections(page);
  await expect(page).toHaveURL(/\/me$/);
  release!();
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/\/me$/);
});

test('a library card’s duplicate page link stays out of Tab order', async ({
  page,
}) => {
  await fixtures(page, {
    pub: comicPub,
    handle: (path) => {
      if (path === '/discover/comics/browse')
        return {
          json: paged([
            work({
              mediaInfo: { status: 4 },
              editions: [ed('11', 'English', { recommended: true })],
            }),
          ]),
        };
      if (path === '/discover/comics/landing') return { json: {} };
    },
  });
  await page.goto(mountedTestAppPath('/comics?type=manga'));
  const dup = page.locator('.comic-grid .qa a.qbtn.okb');
  await expect(dup).toHaveCount(1);
  await expect(dup).toHaveAttribute('tabindex', '-1');
  await expect(dup).toHaveAttribute('aria-hidden', 'true');
});

// ---- I: Not yet stops after a run of sparse pages ----
test('Not yet asks before reading page after page of owned books', async ({
  page,
}) => {
  const feedPages: number[] = [];
  const owned = {
    status: 5,
    availableEbookServiceIds: [0],
    availableAudiobookServiceIds: null,
  };
  await fixtures(page, {
    pub: {
      booksEnabled: true,
      ebookServiceEnabled: true,
      audiobookServiceEnabled: true,
      enabledMediaCategories: { ebook: true, audiobook: true },
    },
    handle: (path, url) => {
      if (path === '/discover/books') {
        const n = Number(url.searchParams.get('page') || 1);
        feedPages.push(n);
        return {
          json: paged(
            Array.from({ length: 20 }, (_, i) => ({
              id: `bookshelf:0:p${n}b${i}`,
              mediaType: 'book',
              provider: 'bookshelf',
              title: `Book ${n}-${i}`,
              author: 'Someone',
              posterPath: '/c.jpg',
              // one new book a page, the rest already owned
              ...(i ? { mediaInfo: owned } : {}),
            })),
            n,
            50
          ),
        };
      }
      if (path === '/book/library') return { json: paged([]) };
    },
  });
  await page.goto(mountedTestAppPath('/books?show=not'));
  const more = page.getByRole('button', { name: 'Load more books' });
  await expect(more).toBeVisible();
  await page.waitForTimeout(500);
  const read = new Set(feedPages).size;
  expect(read).toBeLessThanOrEqual(6);
  await expect(page.locator('.grid .poster')).toHaveCount(read);
  await more.click();
  await expect.poll(() => new Set(feedPages).size).toBeGreaterThan(read);
});

// ---- K: the magazine search box follows the address ----
test('the magazine search box follows ?q= on Back and Forward', async ({
  page,
}) => {
  await fixtures(page, {
    pub: { enabledMediaCategories: { magazine: true } },
  });
  await page.goto(mountedTestAppPath('/magazines?q=time'));
  const box = page.getByPlaceholder('Search magazines…');
  await expect(box).toHaveValue('time');
  const newsPath = `${testMount}/magazines?q=news`;
  await page.evaluate((path) => {
    history.pushState(history.state, '', path);
    dispatchEvent(new PopStateEvent('popstate'));
  }, newsPath);
  await expect(box).toHaveValue('news');
  await page.goBack();
  await expect(box).toHaveValue('time');
});

test('comic reader shelves preview the selected edition and require empty shelf consent', async ({
  page,
}, info) => {
  const path = '/settings/reader-delivery';
  const posts = await fixtures(page, {
    pub: comicPub,
    handle: (url) => {
      if (url === '/comic/work/al-1') return { json: work() };
      if (url === path)
        return {
          json: {
            preferredProvider: 'grimmory',
            bookorbitUrl: 'https://reader.example.test',
          },
        };
      if (url === path + '/groupings/preview')
        return {
          json: {
            matchedCount: 0,
            ruleSummary: 'Series match',
            sampleTitles: [],
          },
        };
      if (url === path + '/groupings')
        return {
          json: posts.some((post) => post.path === url)
            ? {
                grouping: {
                  serviceUrl: 'https://reader.example.test',
                  countVerified: true,
                  lastMatchCount: 0,
                },
              }
            : [],
        };
      if (url.endsWith('/issues')) return { json: paged([]) };
      if (url.startsWith('/comic/')) return { json: {} };
    },
  });
  await page.goto(mountedTestAppPath('/comic/al-1'));
  await page.getByRole('radio', { name: /French/ }).click();
  await openMoreActions(page);
  await page.getByRole('button', { name: 'Manage Reader Shelf' }).click();
  const dialog = page.getByRole('dialog', { name: 'Reader Shelf' });
  await expect(dialog.getByLabel('Reader Service')).toHaveValue('bookorbit');
  await dialog.getByLabel('Sync to Kobo').check();
  await dialog.getByRole('button', { name: 'Preview Matches' }).click();
  await expect(dialog.getByText('Current matches: 0')).toBeVisible();
  const create = dialog.getByRole('button', {
    name: 'Create Shelf',
    exact: true,
  });
  await expect(create).toBeDisabled();
  await dialog.getByLabel('Create an Empty Shelf for Future Matches').check();
  await page.screenshot({ path: info.outputPath('reader-shelf.png') });
  await create.click();
  await expect(dialog.getByText('Reader shelf saved')).toBeVisible();
  await expect(
    dialog.getByRole('link', { name: 'Open BookOrbit' })
  ).toHaveAttribute('href', 'https://reader.example.test/');
  expect(posts).toEqual([
    {
      path: path + '/groupings/preview',
      body: {
        provider: 'bookorbit',
        target: { id: '12', name: 'Blade Saga', type: 'comic-series' },
      },
    },
    {
      path: path + '/groupings',
      body: {
        provider: 'bookorbit',
        target: { id: '12', name: 'Blade Saga', type: 'comic-series' },
        isPublic: true,
        allowEmpty: true,
        syncToKobo: true,
      },
    },
  ]);
});

test('settings pages stack their folded sections closely, under one chip row', async ({
  page,
}, info) => {
  await fixtures(page);
  if ((page.viewportSize()?.width ?? 1440) >= 700) {
    await page.goto(mountedTestAppPath('/me/account'));
    // wider screens keep the toolbar and open sections
    await expect(page.locator('.account-jump')).toHaveCount(0);
    await expect(
      page.locator('.toolbar').getByRole('link', { name: 'Permissions' })
    ).toBeVisible();
    return;
  }
  const measured: Record<string, number[]> = {};
  for (const path of ['/me/account', '/me/lumen']) {
    await page.goto(mountedTestAppPath(path));
    await page.locator('section.phone-fold').nth(2).waitFor();
    // consecutive collapsed sections sit 10px apart, not a full page gap
    const gaps = await page.evaluate(() => {
      const folds = [...document.querySelectorAll('section.phone-fold')];
      return folds.slice(1).flatMap((fold, i) => {
        const prev = folds[i];
        if (prev.nextElementSibling !== fold) return [];
        return [
          Math.round(
            fold.getBoundingClientRect().top -
              prev.getBoundingClientRect().bottom
          ),
        ];
      });
    });
    expect(gaps.length, path).toBeGreaterThan(1);
    for (const gap of gaps) expect(gap, path).toBeLessThanOrEqual(12);
    measured[path] = gaps;
  }
  // Account: one sideways chip row, Import lists first, nothing twice
  await page.goto(mountedTestAppPath('/me/account'));
  const row = page.locator('nav.account-jump');
  await expect(row).toHaveCount(1);
  const labels = await row.locator('.chip').allTextContents();
  expect(labels[0]).toBe('Import lists');
  expect(new Set(labels).size).toBe(labels.length);
  for (const label of [
    'Password',
    'Permissions',
    'Linked Accounts',
    'Back to You',
  ])
    expect(labels).toContain(label);
  expect((await row.boundingBox())!.height).toBeLessThanOrEqual(50);
  await expect(page.locator('.view > .toolbar')).toHaveCount(0);
  // a chip opens the folded section it points to
  await row.getByText('Password', { exact: true }).click();
  await expect(
    page.locator('#password > details.phone-section')
  ).toHaveAttribute('open', '');
  info.annotations.push({
    type: 'gaps',
    description: JSON.stringify(measured),
  });
});

test('phones fold the occasional detail actions into More, and disclosures sit close together', async ({
  page,
}, info) => {
  await fixtures(page, {
    handle: (path) => (path === '/tv/84773' ? { json: show } : undefined),
  });
  await page.goto(mountedTestAppPath('/tv/84773'));
  const report = page.getByRole('button', { name: 'Report an Issue' });
  if ((page.viewportSize()?.width ?? 1440) >= 700) {
    // wider screens keep them inline
    await expect(report).toBeVisible();
    await expect(page.locator('.more-actions-btn')).toHaveCount(0);
    return;
  }
  await expect(report).toHaveCount(0);
  await page.getByRole('button', { name: 'More actions' }).click();
  const sheet = page.getByRole('dialog', { name: 'More actions' });
  await expect(
    sheet.getByRole('button', { name: 'Report an Issue' })
  ).toBeVisible();
  await expect(sheet.getByText('Search Prowlarr')).toBeVisible();
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toHaveCount(0);
  // consecutive collapsed panels keep the page's normal spacing, no extra margin
  const gaps = await page.evaluate(() => {
    const panels = [...document.querySelectorAll('.dbody > details.adv')];
    return panels.slice(1).map((panel, i) => {
      const prev = panels[i];
      if (prev.nextElementSibling !== panel) return 0;
      return Math.round(
        panel.getBoundingClientRect().top - prev.getBoundingClientRect().bottom
      );
    });
  });
  for (const gap of gaps) expect(gap).toBeLessThanOrEqual(30);
  info.annotations.push({ type: 'gaps', description: JSON.stringify(gaps) });
});
