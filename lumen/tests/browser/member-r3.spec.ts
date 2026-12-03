import { expect, test, type Page } from '@playwright/test';
import { suggestFixtures } from './searchFixtures';
import { testAppPath } from './testAppPath';

// Third member pass: no download buttons that can't work, History that tells what happened,
// a confirm before a series download starts, the right Top result, and no music menus for
// accounts without music access.
const REQUEST_MOVIE = 262144;
const REQUEST_TV = 524288;
// above 2^32: combine with + (a bitwise | would drop it)
const REQUEST_MUSIC = 4294967296;
const AUTO_APPROVE_TV = 512;

const apiPath = (pathname: string) =>
  pathname.slice(pathname.indexOf('/api/v1') + '/api/v1'.length);
const paged = (results: unknown[]) => ({
  page: 1,
  totalPages: 1,
  totalResults: results.length,
  results,
});

async function member(
  page: Page,
  permissions: number,
  settings: Record<string, unknown> = {},
  handle?: (
    path: string,
    method: string,
    body: unknown
  ) => Record<string, unknown> | undefined
) {
  const posts: { path: string; body: unknown }[] = [];
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const path = apiPath(new URL(request.url()).pathname);
    const method = request.method();
    const body = method === 'GET' ? undefined : request.postDataJSON();
    if (method !== 'GET') posts.push({ path, body });
    const answer = handle?.(path, method, body);
    if (answer) return route.fulfill({ json: answer });
    if (path === '/auth/me')
      return route.fulfill({
        json: { id: 7, displayName: 'Household', permissions },
      });
    if (path === '/settings/public')
      return route.fulfill({
        json: {
          mediaServerType: 1,
          enabledMediaCategories: { movie: true, tv: true, music: true },
          ...settings,
        },
      });
    if (path === '/user/7/settings/main')
      return route.fulfill({
        json: {
          enabledMediaCategories: { movie: true, tv: true, music: true },
        },
      });
    if (path === '/request' || path === '/request/status')
      return route.fulfill({
        json: { pageInfo: { pages: 1, results: 0 }, results: [] },
      });
    if (path === '/request/count') return route.fulfill({ json: { total: 0 } });
    if (
      path.startsWith('/genres/') ||
      path.startsWith('/service/') ||
      path.startsWith('/discover/genreslider') ||
      path === '/settings/discover'
    )
      return route.fulfill({ json: [] });
    return route.fulfill({ json: paged([]) });
  });
  return posts;
}

const availableMovie = {
  request: {
    id: 780,
    type: 'movie',
    status: 2,
    is4k: false,
    requestedBy: { id: 7, displayName: 'Household' },
    media: { mediaType: 'movie', tmdbId: 55, status: 5 },
  },
  current: {
    stage: 'available',
    attempt: 1,
    message: 'The requested media is available.',
  },
  history: {
    total: 5,
    // newest first: a Failed step the same attempt got past, then Available
    results: [
      {
        id: 5,
        stage: 'available',
        attempt: 1,
        createdAt: '2026-12-01T16:15:02Z',
        message: 'The requested media is available.',
      },
      {
        id: 4,
        stage: 'downloading',
        attempt: 1,
        percent: 60,
        createdAt: '2026-12-01T16:14:40Z',
        message: 'A usable release is downloading.',
      },
      {
        id: 3,
        stage: 'failed',
        attempt: 1,
        createdAt: '2026-12-01T16:14:21Z',
        message:
          "We couldn't get this one. You can try again, and if it still doesn't work, let your admin know.",
      },
      {
        id: 2,
        stage: 'downloading',
        attempt: 1,
        percent: 0,
        createdAt: '2026-12-01T16:13:01Z',
        message: "It's in line to download and will start soon.",
      },
      {
        id: 1,
        stage: 'approved',
        attempt: 0,
        createdAt: '2026-12-01T16:12:29Z',
        message: 'Your request was approved. It will start soon.',
      },
    ],
  },
};

test('History hides a Failed step the request got past and says Queued', async ({
  page,
}) => {
  await member(page, REQUEST_MOVIE, { requestDownloadTypes: [] }, (path) =>
    path === '/request/status/780' ? availableMovie : undefined
  );
  await page.goto(testAppPath('/requests?requestId=780'));
  const history = page.getByRole('dialog', { name: 'History' });
  await expect(history.getByText('Current status: Available')).toBeVisible();
  await expect(history.getByText('Failed', { exact: true })).toHaveCount(0);
  await expect(history.getByText(/We couldn.t get this one/)).toHaveCount(0);
  await expect(history.getByText('Queued', { exact: true })).toBeVisible();
  await expect(history.getByText(/waiting to be dispatched/)).toHaveCount(0);
  // this server can't hand out movie files: no button that always ends in "none found"
  await expect(
    history.getByRole('button', { name: 'Find Download Files' })
  ).toHaveCount(0);
});

test('History offers request files only where the server can hand them out', async ({
  page,
}) => {
  await member(
    page,
    REQUEST_MOVIE,
    { requestDownloadTypes: ['movie'] },
    (path) =>
      path === '/request/status/780'
        ? availableMovie
        : path === '/request/status/780/downloads'
          ? {
              results: [
                {
                  id: 'a'.repeat(43),
                  name: 'Member Movie (2024).mkv',
                },
              ],
              hadErrors: false,
            }
          : undefined
  );
  await page.goto(testAppPath('/requests?requestId=780'));
  const history = page.getByRole('dialog', { name: 'History' });
  await history.getByRole('button', { name: 'Find Download Files' }).click();
  await expect(
    history.getByRole('link', { name: 'Member Movie (2024).mkv' })
  ).toBeVisible();
});

test('History counts one download and leaves out a passed estimate', async ({
  page,
}) => {
  await member(page, REQUEST_MOVIE, {}, (path) =>
    path === '/request/status/781'
      ? {
          request: {
            id: 781,
            type: 'movie',
            status: 2,
            requestedBy: { id: 7, displayName: 'Household' },
            media: { mediaType: 'movie', tmdbId: 56, status: 3 },
          },
          current: {
            stage: 'downloading',
            attempt: 1,
            percent: 0,
            downloadCount: 1,
            estimatedCompletionTime: '2020-01-01T00:00:00Z',
            message: "It's in line to download and will start soon.",
          },
          history: { total: 0, results: [] },
        }
      : undefined
  );
  await page.goto(testAppPath('/requests?requestId=781'));
  const history = page.getByRole('dialog', { name: 'History' });
  await expect(history.getByText('Current status: Queued')).toBeVisible();
  await expect(history.getByText('1 download', { exact: true })).toBeVisible();
  await expect(history.getByText('1 downloads')).toHaveCount(0);
  await expect(history.getByText(/Estimated completion/)).toHaveCount(0);
});

const series = {
  id: 84773,
  name: 'The Rings of Power',
  overview: 'Rings.',
  genres: [],
  externalIds: { tvdbId: 80 },
  firstAirDate: '2022-09-01',
  numberOfSeasons: 2,
  seasons: [
    {
      seasonNumber: 0,
      episodeCount: 36,
      name: 'Specials',
      airDate: '2022-09-03',
    },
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
  mediaInfo: { status: 1, seasons: [], requests: [] },
};

test('a member confirms a series request that starts at once, without Specials', async ({
  page,
}) => {
  const posts = await member(
    page,
    REQUEST_TV | AUTO_APPROVE_TV,
    { enableSpecialEpisodes: true, partialRequestsEnabled: true },
    (path, method) => {
      if (path === '/tv/84773') return series;
      if (/^\/tv\/84773\/season\/\d+$/.test(path)) return { episodes: [] };
      if (path === '/user/7/settings/episode-queue')
        return { status: 'off', defaultEpisodeCount: 0 };
      if (path === '/user/7/settings/tv-season-watch-gate')
        return { status: 'off', globallyEnabled: false };
      if (path === '/request' && method === 'POST')
        return { id: 44, status: 2, seasons: [{ seasonNumber: 1 }] };
      return undefined;
    }
  );
  await page.goto(testAppPath('/tv/84773'));
  await page.getByRole('button', { name: 'Select entire series' }).click();
  const request = page.getByRole('button', { name: /Request entire series/ });
  await expect(request).toBeVisible();
  await request.click();
  const confirm = page.getByRole('alertdialog', {
    name: /Request all \d+ seasons of The Rings of Power\?/,
  });
  await expect(confirm).toBeVisible();
  expect(posts.filter(({ path }) => path === '/request')).toHaveLength(0);
  await confirm.getByRole('button', { name: 'Request', exact: true }).click();
  await expect
    .poll(() => posts.filter(({ path }) => path === '/request').length)
    .toBe(1);
  const body = posts.find(({ path }) => path === '/request')!.body as {
    seasons: number[] | 'all';
  };
  // the numbered seasons; Specials only when ticked
  expect(body.seasons).toEqual([1, 2]);
});

test('Music leaves the menus for an account without music access', async ({
  page,
}) => {
  const wide = (page.viewportSize()?.width ?? 0) >= 760;
  test.skip(!wide, 'the sidebar lists the extras on wide screens');
  await member(page, REQUEST_MOVIE | REQUEST_TV, { musicEnabled: true });
  await page.goto(testAppPath('/'));
  await expect(
    page.getByRole('link', { name: 'Movies' }).first()
  ).toBeVisible();
  await expect(
    page.locator('.navchips').getByRole('link', { name: 'Music', exact: true })
  ).toHaveCount(0);
});

test('Music stays in the menus for an account with music access', async ({
  page,
}) => {
  const wide = (page.viewportSize()?.width ?? 0) >= 760;
  test.skip(!wide, 'the sidebar lists the extras on wide screens');
  await member(page, REQUEST_MOVIE + REQUEST_TV + REQUEST_MUSIC, {
    musicEnabled: true,
  });
  await page.goto(testAppPath('/'));
  await expect(
    page
      .locator('.navchips')
      .getByRole('link', { name: 'Music', exact: true })
      .first()
  ).toBeVisible();
});

const ndjson = (events: unknown[]) =>
  events.map((event) => JSON.stringify(event)).join('\n') + '\n';

async function searchFixtures(
  page: Page,
  events: unknown[],
  books: unknown[] = []
) {
  await suggestFixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'SeerrNG',
        musicEnabled: true,
        booksEnabled: true,
        ebookServiceEnabled: true,
        enabledMediaCategories: {
          movie: true,
          tv: true,
          music: true,
          ebook: true,
        },
      },
    })
  );
  await page.route('**/api/v1/discover/books**', (route) =>
    route.fulfill({ json: paged(books) })
  );
  await page.route('**/api/v1/search/stream**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/x-ndjson',
      body: ndjson(events),
    })
  );
}

const intent = (query: string, extra: Record<string, unknown> = {}) => ({
  type: 'intent',
  query,
  intent: {
    kind: 'title',
    entity: query,
    sections: ['movie', 'tv', 'person', 'album', 'artist', 'author', 'book'],
    matched: [],
  },
  ...extra,
});

test('"the bear": the series takes the top card from an album that answered first', async ({
  page,
}) => {
  const album = {
    id: 'bear-album',
    mediaType: 'album',
    title: 'The Bear',
    'artist-credit': [{ name: 'Element Eighty' }],
    matchScore: 92,
  };
  const show = {
    id: 136315,
    mediaType: 'tv',
    name: 'The Bear',
    firstAirDate: '2022-06-23',
    popularity: 120,
    matchScore: 90,
  };
  await searchFixtures(page, [
    intent('the bear'),
    {
      type: 'results',
      group: 'music',
      page: 1,
      totalPages: 1,
      totalResults: 1,
      results: [album],
      topResult: {
        kind: 'title',
        reason: 'match',
        item: album,
        works: [],
        rank: 92,
      },
    },
    {
      type: 'results',
      group: 'video',
      page: 1,
      totalPages: 1,
      totalResults: 1,
      results: [show],
      topResult: {
        kind: 'title',
        reason: 'match',
        item: show,
        works: [],
        rank: 2090,
      },
    },
    {
      type: 'done',
      totalPages: 1,
      partial: false,
      failedSources: [],
      elapsedMs: 40,
    },
  ]);
  await page.goto(testAppPath('/search?q=the%20bear'));
  const top = page.getByRole('region', { name: 'Top result' });
  await expect(top.getByText('Series', { exact: false })).toBeVisible();
  await expect(top.getByText('The Bear', { exact: true })).toBeVisible();
});

test('"saga brian k vaughan" leads with the book, with no spelling correction', async ({
  page,
}) => {
  await searchFixtures(
    page,
    [
      intent('saga brian k vaughan', { didYouMean: 'sara brian k vaughan' }),
      {
        type: 'results',
        group: 'music',
        page: 1,
        totalPages: 1,
        totalResults: 2,
        results: [
          {
            id: 'brian',
            mediaType: 'album',
            title: 'Brian',
            'artist-credit': [{ name: 'Brian K' }],
          },
          {
            id: 'saga',
            mediaType: 'album',
            title: 'Saga',
            'artist-credit': [{ name: 'Saga' }],
          },
        ],
      },
      {
        type: 'done',
        totalPages: 1,
        partial: false,
        failedSources: [],
        elapsedMs: 40,
      },
    ],
    [
      {
        id: 'OL2W',
        provider: 'openlibrary',
        mediaType: 'book',
        bookFormat: 'ebook',
        title: 'Saga',
        author: 'Brian K. Vaughan',
      },
    ]
  );
  await page.goto(testAppPath('/search?q=saga%20brian%20k%20vaughan'));
  const top = page.getByRole('region', { name: 'Top result' });
  await expect(top.getByText('Saga', { exact: true })).toBeVisible();
  await expect(page.getByText(/Did you mean/)).toHaveCount(0);
});
