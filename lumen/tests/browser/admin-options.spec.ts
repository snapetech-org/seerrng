import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { openDiscoveryFilters, openSections } from './discoveryFilters';
import { openPhoneSections } from './phoneSections';

// Family-install feedback: plain sign-in form, 4K-only library glyphs, server and
// folder choice on poster quick requests, custom logo/tab icon, and the admin page
// that writes lumen-config.json.
const movie = (id: number, title: string, mediaInfo?: object) => ({
  id,
  title,
  mediaType: 'movie',
  releaseDate: '2020-01-01',
  posterPath: `/p${id}.png`,
  voteAverage: 7,
  mediaInfo,
});
const paged = (results: unknown[]) => ({
  page: 1,
  totalPages: 1,
  totalResults: results.length,
  results,
});
const testMount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
const testAppPath = (path: string) => `${testMount}${path}`;
const testApiPath = (url: string) =>
  new URL(url).pathname.replace(/^\/lumen(?=\/)/, '').replace(/^\/api\/v1/, '');
const requestEditBaseline = process.env.LUMEN_REQUEST_EDIT_BASELINE === '1';

async function fixtures(
  page: Page,
  opts: { config?: object; permissions?: number; signedIn?: boolean } = {}
) {
  let signedIn = opts.signedIn ?? true;
  const posts: { path: string; body: Record<string, unknown> }[] = [];
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('https://**/*', (r) => r.abort());
  await page.route(/\/(imageproxy|branding)\//, (r) =>
    r.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#e05"/></svg>',
    })
  );
  await page.route('**/lumen-config.json', (r) =>
    r.fulfill({ json: opts.config || {} })
  );
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const path = testApiPath(req.url());
    if (req.method() === 'POST')
      posts.push({ path, body: req.postDataJSON() ?? {} });
    let status = 200;
    let json: unknown = {};
    if (path === '/lumen/configuration') json = opts.config || {};
    else if (path === '/lumen/config')
      json = req.method() === 'PUT' ? { ok: true } : { canSave: true };
    else if (path === '/lumen/experience')
      json =
        req.method() === 'PUT'
          ? (req.postDataJSON() ?? {})
          : { profiles: [], defaultProfileId: '', assignments: {} };
    else if (path === '/lumen/experience/me')
      json = {
        configured: false,
        source: 'template',
        templateId: 'standard',
        profileId: null,
        profileName: 'Standard',
      };
    else if (path === '/settings/public')
      json = {
        applicationTitle: 'Seerr',
        mediaServerType: 2,
        mediaServerLogin: true,
        localLogin: true,
        enabledMediaCategories: {},
      };
    else if (path === '/request/status') {
      status = 404;
      json = { message: 'Legacy fixture endpoint' };
    } else if (path === '/auth/me') {
      status = signedIn ? 200 : 401;
      json = signedIn
        ? { id: 1, displayName: 'fam', permissions: opts.permissions ?? 2 }
        : {};
    } else if (path === '/auth/jellyfin') signedIn = true;
    else if (path === '/discover/movies' || path === '/discover/trending')
      json = paged([
        movie(301, 'Only In 4K', { id: 1, status: 1, status4k: 5 }),
        movie(302, 'Fresh Pick'),
      ]);
    else if (path === '/discover/genreslider/movie') json = [];
    else if (path === '/languages')
      json = [{ iso_639_1: 'en', english_name: 'English' }];
    else if (path === '/watchproviders/regions')
      json = [{ iso_3166_1: 'US', english_name: 'United States' }];
    else if (/^\/discover\//.test(path) || path === '/media') json = paged([]);
    else if (path === '/service/radarr')
      json = [
        { id: 0, name: 'Radarr HD', is4k: false, isDefault: true },
        { id: 1, name: 'Radarr Kids', is4k: false, isDefault: false },
        { id: 2, name: 'Radarr UHD', is4k: true, isDefault: true },
      ];
    else if (/^\/service\/radarr\/\d$/.test(path))
      json = {
        profiles: [
          { id: 4, name: 'HD-1080p' },
          { id: 6, name: 'Any' },
        ],
        rootFolders: [
          { id: 1, path: '/movies' },
          { id: 2, path: '/movies-kids' },
        ],
        server: { activeProfileId: 4, activeDirectory: '/movies' },
      };
    else if (path === '/request' && req.method() === 'POST') json = { id: 9 };
    else if (path === '/request')
      json = { pageInfo: { pages: 1, results: 0 }, results: [] };
    else if (path === '/request/count') json = { total: 0 };
    else if (/^\/user\/\d+\/settings\/main$/.test(path))
      json = { enabledMediaCategories: {} };
    else if (/^\/user\/\d+\/quota$/.test(path)) json = {};
    else if (!path.startsWith('/auth/')) {
      status = 404;
      json = { message: 'Unspecified QA endpoint' };
    }
    await route.fulfill({ status, json });
  });
  return { posts, errors };
}

async function quickRequest(page: Page, title: string) {
  const poster = page.locator('.poster', { hasText: title }).first();
  await poster.scrollIntoViewIfNeeded();
  await poster.hover();
  await settleVisuals(page);
  await poster
    .getByRole('button', { name: /^Request/ })
    .filter({ visible: true })
    .first()
    .click();
}

async function settleVisuals(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      document
        .getAnimations()
        .filter((animation) =>
          Number.isFinite(animation.effect?.getComputedTiming().endTime)
        )
        .map((animation) => animation.finished.catch(() => {}))
    );
  });
}

test('Everyone reports a failed load and retries instead of claiming there are no requests', async ({
  page,
}, info) => {
  await fixtures(page);
  let failed = true;
  await page.route('**/api/v1/request?*', (route) =>
    route.fulfill({
      status: failed ? 503 : 200,
      json: failed
        ? { message: 'Temporary request service failure' }
        : { pageInfo: { pages: 1, results: 0 }, results: [] },
    })
  );
  await page.goto(testAppPath('/requests?tab=everyone'));
  await expect(page.getByRole('alert')).toContainText('Couldn’t load requests');
  await expect(
    page.getByText('Nobody has asked for anything.', { exact: true })
  ).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('everyone-load-failure.png') });
  failed = false;
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(
    page.getByText('No requests yet', { exact: true })
  ).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('disabled core categories block their direct routes before catalog requests', async ({
  page,
}, info) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'Seerr',
        mediaServerType: 2,
        mediaServerLogin: true,
        localLogin: true,
        enabledMediaCategories: {
          movie: true,
          tv: true,
          ebook: true,
          audiobook: true,
        },
      },
    })
  );
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({
      json: {
        enabledMediaCategories: {
          movie: false,
          tv: false,
          ebook: false,
          audiobook: false,
        },
      },
    })
  );
  const catalogRequests: string[] = [];
  page.on('request', (request) => {
    if (!request.url().includes('/api/v1/')) return;
    const path = testApiPath(request.url());
    if (
      /^\/(discover\/(movies|tv|books|list|upcoming|genreslider|trending)|movie\/|tv\/|person\/|association\/|franchise\/|book\/|book-series|media)/.test(
        path
      )
    )
      catalogRequests.push(path);
  });

  await page.goto(testAppPath('/'));
  await expect(page.locator('.navchips')).toBeVisible();
  for (const path of ['/movies', '/series', '/books', '/audiobooks']) {
    await expect(page.locator(`.navchips a[href="${path}"]`)).toHaveCount(0);
  }

  for (const [path, label] of [
    ['/movies', 'Movies'],
    ['/movies/genres', 'Movies'],
    ['/movie/1', 'Movies'],
    ['/movie/1/similar', 'Movies'],
    ['/series', 'Series'],
    ['/series/genres', 'Series'],
    ['/tv/1', 'Series'],
    ['/tv/1/recommendations', 'Series'],
    ['/books', 'Books'],
    ['/audiobooks', 'Audiobooks'],
    ['/book/1', 'Books'],
    ['/book/1?f=audio', 'Audiobooks'],
    ['/books/recommendations?format=audiobook', 'Audiobooks'],
    ['/author/1', 'Books or Audiobooks'],
    ['/book-series', 'Books or Audiobooks'],
    ['/book-series/catalog', 'Books or Audiobooks'],
    ['/book-series/1', 'Books or Audiobooks'],
    ['/book-series/requests', 'Books or Audiobooks'],
  ]) {
    await page.goto(testAppPath(path));
    await expect(
      page.locator('main').getByText(label, { exact: true })
    ).toBeVisible();
    await expect(
      page.getByText('This category is turned off for your account.')
    ).toBeVisible();
    if (path === '/movies') {
      await page.screenshot({
        path: info.outputPath('disabled-movie-category.png'),
        fullPage: true,
      });
    }
  }
  for (const path of [
    '/trending',
    '/person/1',
    '/soon',
    '/list/1',
    '/associations/movie/1',
    '/associations/tv/1',
    '/franchise/tv/1',
  ]) {
    await page.goto(testAppPath(path));
    await expect(
      page.getByText('This category is turned off for your account.')
    ).toBeVisible();
  }
  for (const label of ['Movies', 'Series', 'Books', 'Audiobooks']) {
    await expect(
      page
        .getByRole('navigation', { name: 'Main navigation' })
        .getByRole('link', { name: label })
    ).toHaveCount(0);
  }
  expect(catalogRequests).toEqual([]);
});

test('Search hides disabled scopes and does not query their catalogs', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'Seerr',
        mediaServerType: 2,
        mediaServerLogin: true,
        localLogin: true,
        ebookServiceEnabled: false,
        audiobookServiceEnabled: true,
        enabledMediaCategories: {
          movie: true,
          tv: true,
          ebook: true,
          audiobook: true,
          comic: true,
          music: true,
          magazine: true,
          sports: true,
          game: true,
          adult: true,
        },
        lumenPreferences: { showBooks: true },
      },
    })
  );
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({
      json: {
        enabledMediaCategories: {
          movie: false,
          tv: true,
          ebook: false,
          audiobook: true,
          comic: true,
          music: true,
          magazine: true,
          sports: true,
          game: true,
          adult: true,
        },
        lumenPreferences: { showBooks: true },
      },
    })
  );
  const categoryQueries: string[] = [];
  page.on('request', (request) => {
    if (!request.url().includes('/api/v1/')) return;
    const path = testApiPath(request.url());
    if (/^\/(discover\/(trending|movies|tv|books)|search)/.test(path))
      categoryQueries.push(path);
  });

  await page.goto(testAppPath('/search'));
  await expect(page.getByRole('group', { name: 'Search in' })).toBeVisible();
  for (const label of ['Movies', 'Books']) {
    await expect(
      page
        .getByRole('group', { name: 'Search in' })
        .getByRole('button', { name: label, exact: true })
    ).toHaveCount(0);
  }
  for (const label of ['Series', 'Audiobooks']) {
    await expect(
      page
        .getByRole('group', { name: 'Search in' })
        .getByRole('button', { name: label, exact: true })
    ).toBeVisible();
  }
  await page.goto(testAppPath('/search?q=night&f=movie'));
  await expect(
    page.getByText('This category is turned off for your account.')
  ).toBeVisible();
  await page.goto(testAppPath('/search?q=night&f=ebook'));
  await expect(
    page.getByText('This category is turned off for your account.')
  ).toBeVisible();
  expect(categoryQueries).not.toContain('/discover/movies');
  expect(categoryQueries).not.toContain('/discover/books');
  expect(categoryQueries).not.toContain('/search');
  expect(categoryQueries).toContain('/discover/trending');
});

test('associations hide disabled movie and series edge types', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'Seerr',
        enabledMediaCategories: { movie: true, tv: true },
      },
    })
  );
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({
      json: { enabledMediaCategories: { movie: true, tv: false } },
    })
  );
  await page.route('**/api/v1/association/movie/1**', (route) =>
    route.fulfill({
      json: {
        root: { title: 'Root Movie' },
        edges: [
          {
            type: 'recommended',
            reason: 'movie edge',
            node: { id: 2, mediaType: 'movie', title: 'Movie Only' },
          },
          {
            type: 'recommended',
            reason: 'series edge',
            node: { id: 3, mediaType: 'tv', title: 'Series Only' },
          },
        ],
      },
    })
  );
  await page.goto(testAppPath('/associations/movie/1'));
  await expect(page.getByRole('link', { name: 'Movie Only' })).toBeVisible();
  await expect(page.getByText('Series Only')).toHaveCount(0);
});

test('person credits and movie request shortcut follow enabled categories', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'Seerr',
        personMovieBulkRequestsEnabled: true,
        enabledMediaCategories: { movie: true, tv: true },
      },
    })
  );
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({
      json: { enabledMediaCategories: { movie: true, tv: false } },
    })
  );
  await page.route('**/api/v1/person/1', (route) =>
    route.fulfill({
      json: { id: 1, name: 'Credit Actor', knownForDepartment: 'Acting' },
    })
  );
  await page.route('**/api/v1/person/1/combined_credits', (route) =>
    route.fulfill({
      json: {
        cast: [
          {
            ...movie(2, 'Movie Credit'),
            character: 'Lead',
          },
          {
            id: 3,
            name: 'Series Credit',
            mediaType: 'tv',
            firstAirDate: '2020-01-01',
            voteAverage: 7,
            voteCount: 10,
          },
        ],
        crew: [],
      },
    })
  );
  await page.goto(testAppPath('/person/1'));
  await expect(page.getByRole('link', { name: 'Movie Credit' })).toBeVisible();
  await expect(page.getByText('Series Credit')).toHaveCount(0);
  await expect(page.getByRole('option', { name: 'Series' })).toHaveCount(0);
});

test('calendar hides disabled media filters and skips a disabled direct scope', async ({
  page,
}, info) => {
  await fixtures(page);
  let movieEnabled = true;
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'Seerr',
        enabledMediaCategories: { movie: true, tv: true },
      },
    })
  );
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({
      json: { enabledMediaCategories: { movie: movieEnabled, tv: true } },
    })
  );
  await page.route('**/api/v1/calendar**', (route) =>
    route.fulfill({
      json: { partialSources: [], truncated: false, results: [] },
    })
  );
  const calendarRequests: string[] = [];
  page.on('request', (request) => {
    if (!request.url().includes('/api/v1/')) return;
    if (testApiPath(request.url()).startsWith('/calendar'))
      calendarRequests.push(request.url());
  });
  await page.goto(testAppPath('/calendar'));
  await expect(
    page.getByText('No releases match this month and scope.')
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath('calendar-enabled-baseline.png'),
    fullPage: true,
  });
  movieEnabled = false;
  calendarRequests.length = 0;
  await page.goto(testAppPath('/calendar?mediaType=movie'));
  await expect(
    page.getByText('This category is turned off for your account.')
  ).toBeVisible();
  await expect(page.getByRole('option', { name: 'Movies' })).toHaveCount(0);
  await page.screenshot({
    path: info.outputPath('calendar-disabled-candidate.png'),
    fullPage: true,
  });
  expect(calendarRequests).toEqual([]);
});

test('calendar mixed results omit the account-disabled media type', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'Seerr',
        enabledMediaCategories: { movie: true, tv: true },
      },
    })
  );
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({
      json: { enabledMediaCategories: { movie: false, tv: true } },
    })
  );
  await page.route('**/api/v1/calendar**', (route) =>
    route.fulfill({
      json: {
        partialSources: [],
        truncated: false,
        results: [
          {
            id: 'movie:1',
            title: 'Disabled Movie Release',
            startsAt: '2026-11-25T00:00:00.000Z',
            allDay: true,
            dateType: 'digital',
            mediaType: 'movie',
            available: false,
            is4k: false,
            tmdbId: 1,
          },
          {
            id: 'tv:2',
            title: 'Enabled Series Release',
            startsAt: '2026-11-26T00:00:00.000Z',
            allDay: true,
            dateType: 'air',
            mediaType: 'tv',
            available: false,
            is4k: false,
            tmdbId: 2,
          },
        ],
      },
    })
  );
  await page.goto(testAppPath('/calendar'));
  await expect(page.getByText('Enabled Series Release')).toBeVisible();
  await expect(page.getByText('Disabled Movie Release')).toHaveCount(0);
});

test('trending filters disabled movies and movie collections', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'Seerr',
        enabledMediaCategories: { movie: true, tv: true },
      },
    })
  );
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({
      json: { enabledMediaCategories: { movie: false, tv: true } },
    })
  );
  await page.route('**/api/v1/discover/trending**', (route) =>
    route.fulfill({
      json: paged([
        movie(301, 'Disabled Movie'),
        {
          id: 302,
          title: 'Enabled Series',
          name: 'Enabled Series',
          mediaType: 'tv',
          firstAirDate: '2020-01-01',
        },
        {
          id: 303,
          title: 'Disabled Movie Collection',
          mediaType: 'collection',
        },
      ]),
    })
  );
  await page.goto(testAppPath('/trending'));
  await expect(
    page.getByRole('link', { name: 'Enabled Series' })
  ).toBeVisible();
  await expect(page.getByText('Disabled Movie')).toHaveCount(0);
  await expect(page.getByText('Disabled Movie Collection')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Movies', exact: true })
  ).toHaveCount(0);
});

test('watchlist filters categories disabled for the signed-in account', async ({
  page,
}, info) => {
  await fixtures(page);
  let movieEnabled = true;
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'Seerr',
        enabledMediaCategories: { movie: true, tv: true },
      },
    })
  );
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({
      json: { enabledMediaCategories: { movie: movieEnabled, tv: true } },
    })
  );
  await page.route('**/api/v1/user/1/watchlist**', (route) =>
    route.fulfill({
      json: {
        results: [
          {
            source: 'plex',
            id: 1,
            ratingKey: 'movie-1',
            mediaType: 'movie',
            title: 'Hidden Movie',
            tmdbId: 1,
          },
          {
            source: 'plex',
            id: 2,
            ratingKey: 'tv-2',
            mediaType: 'tv',
            title: 'Visible Series',
            tmdbId: 2,
          },
        ],
        totalPages: 1,
        filtersSupported: true,
      },
    })
  );
  await page.goto(testAppPath('/watchlist'));
  await expect(page.getByText('Hidden Movie')).toBeVisible();
  await expect(page.getByText('Visible Series')).toBeVisible();
  await page.screenshot({
    path: info.outputPath('watchlist-enabled-baseline.png'),
    fullPage: true,
  });
  movieEnabled = false;
  await page.goto(testAppPath('/watchlist'));
  await expect(page.getByText('Hidden Movie')).toHaveCount(0);
  await expect(page.getByText('Visible Series')).toBeVisible();
  await expect(page.getByRole('option', { name: 'Movies' })).toHaveCount(0);
  await page.screenshot({
    path: info.outputPath('watchlist-disabled-candidate.png'),
    fullPage: true,
  });
});

test('My Media hides movies disabled for the signed-in account', async ({
  page,
}, info) => {
  await fixtures(page);
  let movieEnabled = true;
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'Seerr',
        enabledMediaCategories: { movie: true, tv: true },
      },
    })
  );
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({
      json: { enabledMediaCategories: { movie: movieEnabled, tv: true } },
    })
  );
  await page.route('**/api/v1/integrations/discovery/accounts', (route) =>
    route.fulfill({
      json: {
        accounts: [],
        mediaServer: { provider: 'plex', connected: true },
      },
    })
  );
  await page.route('**/api/v1/integrations/discovery/library/plex**', (route) =>
    route.fulfill({
      json: {
        allowWrites: false,
        items: [
          { id: 'movie-1', title: 'Hidden Library Movie', mediaType: 'movie' },
          { id: 'tv-2', title: 'Visible Library Series', mediaType: 'tv' },
        ],
        libraries: [{ id: 'library-1', name: 'Main Library' }],
        hasMore: false,
        missingMappings: 0,
        truncated: false,
      },
    })
  );
  await page.goto(testAppPath('/library?source=plex'));
  await expect(page.getByText('Hidden Library Movie')).toBeVisible();
  await expect(page.getByText('Visible Library Series')).toBeVisible();
  await page.screenshot({
    path: info.outputPath('library-enabled-baseline.png'),
    fullPage: true,
  });
  movieEnabled = false;
  await page.goto(testAppPath('/library?source=plex'));
  await expect(page.getByText('Visible Library Series')).toBeVisible();
  await expect(page.getByText('Hidden Library Movie')).toHaveCount(0);
  await page.screenshot({
    path: info.outputPath('library-disabled-candidate.png'),
    fullPage: true,
  });
});

for (const [locale, message] of [
  ['fr', 'Cette catégorie est désactivée pour votre compte.'],
  ['ar', 'هذه الفئة متوقفة لحسابك.'],
]) {
  test(`disabled core category notice follows the ${locale} account locale`, async ({
    page,
  }, info) => {
    await fixtures(page);
    await page.route('**/api/v1/user/1/settings/main', (route) =>
      route.fulfill({
        json: { locale, enabledMediaCategories: { movie: false } },
      })
    );
    await page.goto(testAppPath('/movies'));
    await expect(page.getByText(message)).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute(
      'dir',
      locale === 'ar' ? 'rtl' : 'ltr'
    );
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth
      )
    ).toBe(true);
    await page.screenshot({
      path: info.outputPath(`disabled-category-${locale}.png`),
      fullPage: true,
    });
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`review settings, destination sheet and family sign-in in ${theme}`, async ({
    page,
  }, info) => {
    await fixtures(page, { config: { defaults: { theme } } });
    await page.goto(testAppPath('/me/lumen'));
    await openSections(page);
    await expect(
      page.getByRole('heading', { name: 'Member experience' })
    ).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await settleVisuals(page);
    await page.screenshot({
      path: info.outputPath('settings.png'),
      fullPage: true,
    });
    await page.goto(testAppPath('/movies'));
    await quickRequest(page, 'Fresh Pick');
    const sheet = page.getByRole('dialog', { name: 'Request Fresh Pick' });
    await expect(sheet.getByLabel('Quality')).toBeVisible();
    await sheet.evaluate(async (element) => {
      await Promise.all(
        element
          .getAnimations({ subtree: true })
          .map((animation) => animation.finished.catch(() => {}))
      );
    });
    await expect(
      sheet.getByRole('button', { name: 'Request', exact: true })
    ).toBeInViewport();
    await expect(
      sheet.getByRole('button', { name: 'Cancel', exact: true })
    ).toBeInViewport();
    await settleVisuals(page);
    await page.screenshot({
      path: info.outputPath('request-sheet.png'),
      fullPage: true,
    });
    await sheet.getByRole('button', { name: 'Cancel', exact: true }).click();
    await fixtures(page, {
      signedIn: false,
      config: { loginStyle: 'form', defaults: { theme } },
    });
    await page.goto(testAppPath('/'));
    await expect(page.getByLabel('Username', { exact: true })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await page.locator('.login-card').evaluate(async (element) => {
      await Promise.all(
        element
          .getAnimations({ subtree: true })
          .map((animation) => animation.finished.catch(() => {}))
      );
    });
    await settleVisuals(page);
    await page.screenshot({
      path: info.outputPath('family-sign-in.png'),
      fullPage: true,
    });
  });
}

test('quick request waits for destination details and ignores stale server replies', async ({
  page,
}) => {
  const { posts, errors } = await fixtures(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let firstStarted = false;
  await page.route('**/api/v1/service/radarr/0', async (route) => {
    firstStarted = true;
    await gate;
    await route.fulfill({
      json: {
        profiles: [{ id: 99, name: 'Old server quality' }],
        rootFolders: [{ id: 99, path: '/old-server' }],
        server: { activeProfileId: 99, activeDirectory: '/old-server' },
      },
    });
  });
  await page.goto(testAppPath('/movies'));
  await quickRequest(page, 'Fresh Pick');
  const sheet = page.getByRole('dialog', { name: 'Request Fresh Pick' });
  await expect.poll(() => firstStarted).toBe(true);
  await expect(
    sheet.getByRole('button', { name: 'Request', exact: true })
  ).toBeDisabled();
  await sheet.getByLabel('Server').selectOption('1');
  await expect(sheet.getByLabel('Quality')).toHaveValue('4');
  release();
  await expect(sheet.getByLabel('Quality')).toHaveValue('4');
  await expect(sheet.getByLabel('Folder')).toHaveValue('/movies');
  await sheet.getByRole('button', { name: 'Request', exact: true }).click();
  await expect
    .poll(() => posts.filter((p) => p.path === '/request').length)
    .toBe(1);
  const body = posts.find((p) => p.path === '/request')?.body;
  expect(body).toMatchObject({
    serverId: 1,
    requesterSelectedOptions: {
      profile: false,
      rootFolder: false,
      tags: false,
      languageProfile: false,
    },
  });
  expect(body).not.toHaveProperty('profileId');
  expect(body).not.toHaveProperty('rootFolder');
  expect(errors).toEqual([]);
});

test('malformed admin preferences do not blank the application', async ({
  page,
}) => {
  const { errors } = await fixtures(page, {
    config: {
      locked: {},
      defaults: { rows: null, theme: {}, showBooks: 'false' },
    },
  });
  await page.goto(testAppPath('/movies'));
  await expect(
    page.getByRole('heading', { name: 'Movies', exact: true })
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test('malformed category probe storage does not break navigation', async ({
  page,
}) => {
  const { errors } = await fixtures(page);
  await page.addInitScript(() =>
    sessionStorage.setItem('lumen-probes:1', 'null')
  );
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        mediaServerType: 2,
        enabledMediaCategories: { comic: true },
        comicsEnabled: true,
      },
    })
  );
  await page.goto(testAppPath('/movies'));
  await expect(
    page.getByRole('heading', { name: 'Movies', exact: true })
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem('lumen-probes:1')))
    .not.toBe('null');
  expect(errors).toEqual([]);
});

test('disabled personal categories do not mount optional catalog pages or fetch their data', async ({
  page,
}) => {
  const catalogReads: string[] = [];
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        mediaServerType: 2,
        enabledMediaCategories: {
          music: true,
          comic: true,
          magazine: true,
          game: true,
          retro: true,
          modern: true,
          sports: true,
          adult: true,
        },
        musicEnabled: true,
        comicsEnabled: true,
        magazinesEnabled: true,
        softwareEnabled: true,
        romarrEnabled: true,
        sportsEnabled: true,
        adultEnabled: true,
      },
    })
  );
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({
      json: {
        enabledMediaCategories: {
          music: false,
          comic: false,
          magazine: false,
          game: false,
          retro: false,
          modern: false,
          sports: false,
          adult: false,
        },
      },
    })
  );
  await page.route(
    /\/api\/v1\/(?:discover\/(?:music|comics|magazines|sports)|adult\/|request\/software\/catalog)/,
    (route) => {
      const path = new URL(route.request().url()).pathname.slice(
        '/api/v1'.length
      );
      catalogReads.push(path);
      return route.fulfill({ json: { results: [], page: 1, totalPages: 1 } });
    }
  );

  for (const [path, heading] of [
    ['/music', 'Music'],
    ['/music/playlist-import', 'Music'],
    ['/music/collectors', 'Music'],
    ['/music/1', 'Music'],
    ['/collections/music/example', 'Music'],
    ['/artist/1', 'Music'],
    ['/identify', 'Music'],
    ['/track-requests', 'Music'],
    ['/comics', 'Comics/Manga'],
    ['/comic/1', 'Comics/Manga'],
    ['/magazines', 'Magazines'],
    ['/magazine/Example', 'Magazines'],
    ['/games', 'Games'],
    ['/games/discovery', 'Games'],
    ['/game/retro/1', 'Games'],
    ['/patches', 'Games'],
    ['/patches/example', 'Games'],
    ['/software?category=retro&game=1', 'Games'],
    ['/sports', 'Sports'],
    ['/sportarr/1', 'Sports'],
    ['/adult', 'Adult'],
    ['/adult/1', 'Adult'],
  ]) {
    await page.goto(testAppPath(path));
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
    await expect(page.getByText('is turned off on this server')).toBeVisible();
  }
  expect(catalogReads).toEqual([]);
});

for (const locale of ['en', 'fr', 'ar'] as const) {
  test(`server-disabled optional categories localize in ${locale}`, async ({
    page,
  }, info) => {
    const isBaseline = process.env.LUMEN_EXTRA_GATE_BASELINE === 'true';
    const categories = [
      { path: '/music', en: 'Music', fr: 'Musique', ar: 'الموسيقى' },
      {
        path: '/comics',
        en: 'Comics/Manga',
        fr: 'BD/Manga',
        ar: 'قصص مصورة/مانغا',
      },
      { path: '/magazines', en: 'Magazines', fr: 'Magazines', ar: 'المجلات' },
      { path: '/games', en: 'Games', fr: 'Jeux', ar: 'ألعاب' },
      { path: '/sports', en: 'Sports', fr: 'Sports', ar: 'الرياضة' },
      { path: '/adult', en: 'Adult', fr: 'Adulte', ar: 'للبالغين' },
    ] as const;
    const expected = (english: string, french: string, arabic: string) =>
      isBaseline
        ? english
        : locale === 'en'
          ? english
          : locale === 'fr'
            ? french
            : arabic;
    await fixtures(page);
    await page.route('**/api/v1/user/1/settings/main', (route) =>
      route.fulfill({ json: { locale } })
    );
    for (const category of categories) {
      await page.goto(testAppPath(category.path));
      const name = expected(category.en, category.fr, category.ar);
      await expect(
        page.getByRole('heading', { name, exact: true })
      ).toBeVisible();
      const notice = page.locator('.empty');
      await expect(
        page.getByText(
          isBaseline
            ? `${category.en} is turned off on this server`
            : locale === 'en'
              ? `${category.en} is turned off on this server.`
              : locale === 'fr'
                ? `La catégorie ${category.fr} est désactivée sur ce serveur.`
                : `تم إيقاف فئة ${category.ar} على هذا الخادم.`,
          { exact: true }
        )
      ).toBeVisible();
      await expect(notice).toContainText(
        expected(
          isBaseline
            ? 'An admin can turn it on in SeerrNG under Settings › General › Media categories.'
            : 'An admin can enable it in SeerrNG under Settings › General › Media categories.',
          'Un administrateur peut l’activer dans SeerrNG sous Paramètres › Général › Catégories de médias.',
          'يمكن للمسؤول تفعيلها في SeerrNG ضمن الإعدادات › عام › فئات الوسائط.'
        )
      );
      await expect(
        page.getByRole('link', {
          name: expected(
            'Back to Discover',
            'Retour à Découvrir',
            'العودة إلى الاستكشاف'
          ),
          exact: true,
        })
      ).toBeVisible();
      await expect(
        page.getByRole('link', {
          name: expected(
            'open full SeerrNG',
            'ouvrir SeerrNG en entier',
            'فتح واجهة SeerrNG كاملة'
          ),
          exact: true,
        })
      ).toBeVisible();
      if (
        category.path === '/music' &&
        ['desktop', 'iphone'].includes(info.project.name)
      ) {
        await page.screenshot({
          path: info.outputPath(
            `disabled-music-${isBaseline ? 'baseline' : 'candidate'}.png`
          ),
          fullPage: true,
        });
      }
    }
  });
}

test('failed personal category settings block category data until retried', async ({
  page,
}) => {
  let failed = true;
  const catalogReads: string[] = [];
  await fixtures(page);
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill(
      failed
        ? { status: 503, json: { message: 'Temporary settings failure' } }
        : { json: { enabledMediaCategories: { movie: true } } }
    )
  );
  await page.route('**/api/v1/discover/movies**', (route) => {
    catalogReads.push(route.request().url());
    return route.fulfill({ json: paged([movie(1, 'After retry')]) });
  });

  await page.goto(testAppPath('/movies'));
  await expect(page.getByRole('alert')).toContainText(
    'Couldn’t load media categories'
  );
  expect(catalogReads).toEqual([]);

  failed = false;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(
    page.getByRole('heading', { name: 'Movies', exact: true })
  ).toBeVisible();
  await expect.poll(() => catalogReads.length).toBeGreaterThan(0);
});

test('category-gated pages explain failed account settings reads', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({
      status: 503,
      json: { message: 'Temporary settings failure' },
    })
  );

  for (const path of ['/search', '/calendar', '/library', '/watchlist']) {
    await page.goto(testAppPath(path));
    const notice = page
      .getByRole('alert')
      .filter({ hasText: 'Couldn’t load media categories' });
    await expect(notice).toBeVisible();
    await expect(notice.getByRole('button', { name: 'Retry' })).toBeVisible();
  }
});

test('late category probes remain scoped to the account that started them', async ({
  page,
}) => {
  await fixtures(page);
  let account = 1;
  let started = false;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        mediaServerType: 2,
        enabledMediaCategories: { comic: true },
        comicsEnabled: true,
      },
    })
  );
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: { id: account, displayName: `viewer${account}`, permissions: 2 },
    })
  );
  await page.route('**/api/v1/auth/logout', (route) => {
    account = 2;
    return route.fulfill({ json: {} });
  });
  await page.route('**/api/v1/discover/comics/status', async (route) => {
    if (!started) {
      started = true;
      await gate;
      await route.fulfill({ status: 403, json: {} });
    } else
      await route.fulfill({ json: { results: [], comicVineConfigured: true } });
  });
  await page.goto(testAppPath('/me'));
  await openPhoneSections(page);
  await expect.poll(() => started).toBe(true);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page
    .getByRole('button', { name: 'Continue with Jellyfin', exact: true })
    .click();
  await page.getByLabel('Jellyfin Username', { exact: true }).fill('viewer2');
  await page.getByLabel('Password', { exact: true }).fill('fixture-password');
  await page
    .getByRole('button', { name: 'Sign In with Jellyfin', exact: true })
    .click();
  const cached = (id: number) =>
    page.evaluate(
      (id) =>
        JSON.parse(sessionStorage.getItem(`lumen-probes:${id}`) || '{}')[
          '/discover/comics/status'
        ]?.[0],
      id
    );
  await expect.poll(() => cached(2)).toBe(true);
  const late = page.waitForResponse(
    (response) =>
      response.url().includes('/api/v1/discover/comics/status') &&
      response.status() === 403
  );
  release();
  await (await late).finished();
  // Let response parsing/cache callbacks settle, then prove logout data stayed
  // absent and the current account's successful result was not overwritten.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  );
  expect(await cached(1)).toBeUndefined();
  expect(await cached(2)).toBe(true);
});

test('sign-in form without media server names', async ({ page }) => {
  const { posts } = await fixtures(page, {
    signedIn: false,
    config: { loginStyle: 'form' },
  });
  await page.goto(testAppPath('/'));
  await expect(page.getByLabel('Username', { exact: true })).toBeVisible();
  await expect(page.getByText(/Jellyfin/)).toHaveCount(0);
  await page.getByLabel('Username', { exact: true }).fill('grandma');
  await page.getByLabel('Password').fill('pw');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Discover', exact: true })
  ).toBeVisible();
  expect(posts.find((p) => p.path === '/auth/jellyfin')?.body).toMatchObject({
    username: 'grandma',
  });
});

test('titles only in the 4K library still show the library glyph', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto(testAppPath('/movies'));
  const poster = page.locator('.poster', { hasText: 'Only In 4K' }).first();
  await expect(poster.locator('.glyph.ok')).toHaveCount(1);
  await expect(
    page.locator('.poster', { hasText: 'Fresh Pick' }).first().locator('.glyph')
  ).toHaveCount(0);
});

test('admins choose server, quality and folder on poster quick requests', async ({
  page,
}) => {
  const { posts, errors } = await fixtures(page, { permissions: 2 });
  await page.goto(testAppPath('/movies'));
  await quickRequest(page, 'Fresh Pick');
  const sheet = page.getByRole('dialog', { name: 'Request Fresh Pick' });
  await expect(sheet).toBeVisible();
  await sheet.getByLabel('Server').selectOption('1');
  await expect(sheet.getByLabel('Folder')).toBeVisible();
  await sheet.getByLabel('Quality').selectOption('6');
  await sheet.getByLabel('Folder').selectOption('/movies-kids');
  expect(posts.some((p) => p.path === '/request')).toBe(false);
  await sheet.getByRole('button', { name: 'Request', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  expect(posts.find((p) => p.path === '/request')?.body).toEqual({
    mediaType: 'movie',
    mediaId: 302,
    serverId: 1,
    profileId: 6,
    rootFolder: '/movies-kids',
    requesterSelectedOptions: {
      profile: true,
      rootFolder: true,
      tags: false,
      languageProfile: false,
    },
  });
  expect(errors).toEqual([]);
});

test('a regular user can route a quick request to a granted server with ID zero', async ({
  page,
}, info) => {
  const { posts, errors } = await fixtures(page, { permissions: 32 });
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: {
        id: 1,
        displayName: 'fam',
        permissions: 32,
        requestServices: ['radarr:0'],
      },
    })
  );
  await page.route('**/api/v1/service/radarr', (route) =>
    route.fulfill({
      json: [
        { id: 0, name: 'Kids', requestButtonLabel: 'Family', isDefault: false },
        { id: 1, name: 'Main', isDefault: true },
        {
          id: 2,
          name: 'Private',
          requestButtonLabel: 'Private',
          isDefault: false,
        },
      ],
    })
  );
  await page.goto(testAppPath('/movies'));
  await quickRequest(page, 'Fresh Pick');
  const picker = page.getByRole('alertdialog');
  await expect(picker.locator('option')).toHaveText(['Main', 'Family (Kids)']);
  await picker.getByRole('combobox').selectOption({ label: 'Family (Kids)' });
  expect(posts.some((p) => p.path === '/request')).toBe(false);
  await page.screenshot({
    path: info.outputPath('granted-destination.png'),
    animations: 'disabled',
  });
  await picker.getByRole('button', { name: 'Request', exact: true }).click();
  await expect
    .poll(() => posts.filter((p) => p.path === '/request').map((p) => p.body))
    .toEqual([{ mediaType: 'movie', mediaId: 302, requestServiceServerId: 0 }]);
  expect(errors).toEqual([]);
});

test('regular users and admins who turn it off keep one-click requests', async ({
  page,
}) => {
  const { posts } = await fixtures(page, {
    permissions: 32, // REQUEST only
  });
  await page.goto(testAppPath('/movies'));
  await quickRequest(page, 'Fresh Pick');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect
    .poll(() => posts.filter((p) => p.path === '/request').length)
    .toBe(1);
});

test('admin default can switch the request sheet off', async ({ page }) => {
  const { posts } = await fixtures(page, {
    permissions: 2,
    config: { defaults: { requestOptions: false } },
  });
  await page.goto(testAppPath('/movies'));
  await quickRequest(page, 'Fresh Pick');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect
    .poll(() => posts.filter((p) => p.path === '/request').length)
    .toBe(1);
});

test('My Books connects a personal account and displays unmatched imports', async ({
  page,
}, info) => {
  await fixtures(page, { permissions: 32 });
  let connected = false;
  await page.route('**/api/v1/my-books/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path.endsWith('/sources'))
      return route.fulfill({
        json: {
          sources: [
            {
              id: 'audiobookshelf',
              name: 'Audiobookshelf',
              formats: ['ebook', 'audiobook'],
              isDefault: false,
              connected,
            },
          ],
          preferredSourceId: 'auto',
          defaultSourceId: 'audiobookshelf',
        },
      });
    if (path.endsWith('/source')) return route.fulfill({ status: 204 });
    if (path.endsWith('/connection')) {
      if (req.method() === 'POST') {
        expect(req.postDataJSON()).toEqual({
          username: 'member',
          password: 'fixture',
        });
        connected = true;
        return route.fulfill({ status: 204 });
      }
      if (req.method() === 'DELETE') {
        connected = false;
        return route.fulfill({ status: 204 });
      }
      return route.fulfill({ json: { configured: true, connected } });
    }
    if (!connected) return route.fulfill({ status: 401 });
    if (path.endsWith('/libraries'))
      return route.fulfill({
        json: [{ id: 'member-books', name: 'Member Books' }],
      });
    if (path.endsWith('/cover'))
      return route.fulfill({
        contentType: 'image/png',
        body: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
          'base64'
        ),
      });
    return route.fulfill({
      json: {
        items: [
          {
            id: 'import-1',
            title: 'Personal Import',
            author: 'Member Author',
            audio: true,
            cover: '/api/v1/my-books/items/import-1/cover',
            url: 'https://abs.example.test/item/import-1',
          },
        ],
        hasMore: false,
      },
    });
  });
  await page.goto(testAppPath('/my-books'));
  await page.getByLabel('Username').fill('member');
  await page.getByLabel('Password').fill('fixture');
  await page
    .getByRole('button', { name: 'Connect Audiobookshelf', exact: true })
    .click();
  await expect(page.getByLabel('Book Library')).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Personal Import', exact: true })
  ).toHaveAttribute('href', 'https://abs.example.test/item/import-1');
  await expect(page.locator('.poster img')).toHaveAttribute(
    'src',
    '/api/v1/my-books/items/import-1/cover'
  );
  await expect(
    page.getByRole('link', { name: 'SeerrNG Details', exact: true })
  ).toHaveCount(0);
  await page.screenshot({
    path: info.outputPath('my-books.png'),
    animations: 'disabled',
  });
  await page
    .getByRole('button', { name: 'Disconnect Audiobookshelf', exact: true })
    .click();
  await expect(page.getByLabel('Username')).toBeVisible();
  await expect(page.getByText('Personal Import', { exact: true })).toHaveCount(
    0
  );
});

test('My Books sends each book list only the parameters it accepts', async ({
  page,
}) => {
  await fixtures(page, { permissions: 32 });
  const lists: string[] = [];
  await page.route('**/api/v1/my-books/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/items')) {
      lists.push(url.pathname.split('/my-books/')[1] + url.search);
      return route.fulfill({ json: { items: [], hasMore: false } });
    }
    if (url.pathname.endsWith('/connection'))
      return route.fulfill({ json: { configured: true, connected: true } });
    if (url.pathname.endsWith('/libraries'))
      return route.fulfill({
        json: [{ id: 'member-books', name: 'Member Books' }],
      });
    if (url.pathname.endsWith('/source')) return route.fulfill({ status: 204 });
    return route.fulfill({
      json: {
        sources: ['audiobookshelf', 'service:7'].map((id) => ({
          id,
          name: id,
          formats: ['ebook'],
          isDefault: false,
          connected: true,
        })),
        preferredSourceId: 'audiobookshelf',
        defaultSourceId: 'audiobookshelf',
      },
    });
  });

  await page.goto(testAppPath('/my-books'));
  await expect
    .poll(() => lists.at(-1))
    .toBe('libraries/member-books/items?page=0&format=all');
  await page.getByLabel('Preferred Book Library').selectOption('auto');
  await expect
    .poll(() => lists.at(-1))
    .toBe('sources/auto/items?page=0&format=all&library=member-books');
  await page.getByPlaceholder('Search My Books').fill('dune');
  await page.locator('.main').getByRole('button', { name: 'Search' }).click();
  await expect
    .poll(() => lists.at(-1))
    .toBe(
      'sources/auto/items?page=0&format=all&query=dune&library=member-books'
    );
});

test('My Books saves a per-user source and falls back for unsupported formats', async ({
  page,
}, info) => {
  await fixtures(page, { permissions: 32 });
  let preferred = 'auto';
  await page.route('**/api/v1/my-books/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path.endsWith('/sources') && req.method() === 'GET')
      return route.fulfill({
        json: {
          sources: [
            {
              id: 'service:7',
              name: 'BookOrbit',
              formats: ['ebook'],
              isDefault: true,
              connected: true,
            },
            {
              id: 'service:8',
              name: 'Bindery',
              formats: ['audiobook'],
              isDefault: false,
              connected: true,
            },
          ],
          preferredSourceId: preferred,
          defaultSourceId: 'service:7',
        },
      });
    if (path.endsWith('/source') && req.method() === 'PUT') {
      preferred = req.postDataJSON().sourceId;
      return route.fulfill({ status: 204 });
    }
    if (path.endsWith('/connection'))
      return route.fulfill({ json: { configured: false, connected: false } });
    if (path.includes('/sources/'))
      return route.fulfill({
        json: {
          items: [
            {
              id: 'ebook-7',
              sourceId: 'service:7',
              title: 'BookOrbit Ebook',
              author: 'Ebook Author',
              ebook: true,
              audio: false,
            },
            {
              id: 'audio-8',
              sourceId: 'service:8',
              title: 'Bindery Audiobook',
              author: 'Audio Author',
              ebook: false,
              audio: true,
            },
          ],
          hasMore: false,
          resolvedSources: [
            { format: 'ebook', sourceId: 'service:7', name: 'BookOrbit' },
            { format: 'audiobook', sourceId: 'service:8', name: 'Bindery' },
          ],
        },
      });
    return route.fulfill({ status: 404 });
  });

  await page.goto(testAppPath('/my-books'));
  await expect(
    page.getByText('BookOrbit Ebook', { exact: true })
  ).toBeVisible();
  await expect(
    page.getByText(
      'A different configured library is supplying a format your preferred source does not support.'
    )
  ).toBeVisible();
  await page.getByLabel('Preferred Book Library').selectOption('service:7');
  await expect(
    page.getByText('Bindery Audiobook', { exact: true })
  ).toBeVisible();
  await expect(
    page.getByText(
      'A different configured library is supplying a format your preferred source does not support.'
    )
  ).toBeVisible();
  await expect.poll(() => preferred).toBe('service:7');
  await page.screenshot({
    path: info.outputPath('my-books-multi-source.png'),
    animations: 'disabled',
  });
});

test('connected shelves browse the configured source without touching acquisition', async ({
  page,
}, info) => {
  const { posts } = await fixtures(page, { permissions: 32 });
  await page.route('**/api/v1/library-sources', (route) =>
    route.fulfill({
      json: [
        {
          id: 'romm',
          label: 'Household Games',
          category: 'game',
          provider: 'romm',
        },
        {
          id: 'komga',
          label: 'Household Comics',
          category: 'comic',
          provider: 'komga',
        },
      ],
    })
  );
  await page.route('**/api/v1/library-sources/*/items?*', (route) => {
    const url = new URL(route.request().url());
    const comic = url.pathname.includes('/komga/');
    return route.fulfill({
      json: {
        items: [
          {
            id: '1',
            title: comic ? 'Library Comic' : 'Library Game',
            url: comic
              ? 'https://komga.example.test/series/1'
              : 'https://romm.example.test/rom/1',
          },
        ],
        hasMore: false,
      },
    });
  });
  await page.goto(testAppPath('/library-sources'));
  await expect(page.getByRole('link', { name: 'Library Game' })).toBeVisible();
  await page.getByLabel('Library Source').selectOption('komga');
  await expect(
    page.getByRole('link', { name: 'Library Comic' })
  ).toHaveAttribute('href', 'https://komga.example.test/series/1');
  const search = page.getByRole('searchbox', {
    name: 'Search Connected Library',
  });
  await search.fill('Comic');
  const searched = page.waitForRequest(
    (request) => new URL(request.url()).searchParams.get('query') === 'Comic'
  );
  await page
    .getByRole('button', { name: 'Search', exact: true })
    .filter({ visible: true })
    .last()
    .click();
  await searched;
  await page.screenshot({
    path: info.outputPath('connected-libraries.png'),
    animations: 'disabled',
  });
  expect(posts).toEqual([]);
});

test('Lumen name styling previews, saves, and resets without changing the browser title', async ({
  page,
}) => {
  const config = { branding: { name: 'MediaNest' } };
  await fixtures(page, { config });
  let saved: Record<string, unknown> | undefined;
  await page.route('**/lumen/config', (route) => {
    if (route.request().method() !== 'PUT')
      return route.fulfill({ json: { canSave: true, folder: 'ok' } });
    saved = route.request().postDataJSON();
    Object.assign(config, saved);
    return route.fulfill({ json: { saved: true } });
  });
  await page.goto(testAppPath('/me/lumen'));
  await openSections(page);
  const color = page.getByLabel('Name Color', { exact: true });
  await color.fill('#ffffff');
  await page.getByLabel('Accent Color', { exact: true }).fill('#a78bfa');
  await page.getByLabel('Accent Text', { exact: true }).fill('Nest');
  await page.getByLabel('Name Weight', { exact: true }).selectOption('600');
  await page.getByLabel('Name Size', { exact: true }).selectOption('20');
  const preview = page.locator('.cfg-preview .brand-name');
  await expect(preview).toHaveText('MediaNest');
  await expect(preview).toHaveCSS('font-weight', '600');
  await expect(preview).toHaveCSS('font-size', '20px');
  await expect(preview.getByText('Nest')).toHaveCSS(
    'color',
    'rgb(167, 139, 250)'
  );
  const save = page.getByRole('button', {
    name: 'Save for everyone',
    exact: true,
  });
  await save.click();
  await expect
    .poll(() => saved?.branding)
    .toEqual({
      name: 'MediaNest',
      nameStyle: {
        color: '#ffffff',
        accentColor: '#a78bfa',
        accentText: 'Nest',
        weight: 600,
        size: 20,
      },
    });
  await page.reload();
  await openSections(page);
  await expect(page).toHaveTitle('MediaNest');
  await page
    .getByRole('button', { name: 'Reset Name Styling', exact: true })
    .click();
  await expect(color).toHaveValue('');
  await save.click();
  await expect.poll(() => saved?.branding).toEqual({ name: 'MediaNest' });
});

test('custom name, logo and tab icon', async ({ page }, info) => {
  await fixtures(page, {
    signedIn: false,
    config: {
      branding: {
        name: 'Movie Night',
        logo: '/branding/logo.svg',
        icon: '/branding/icon.svg',
      },
    },
  });
  await page.goto(testAppPath('/'));
  await expect(page.locator('.login-card .brand')).toHaveText('Movie Night');
  await expect(page.locator('.login-card .brand img')).toHaveAttribute(
    'src',
    '/branding/logo.svg'
  );
  const capture = process.env.LUMEN_BRANDING_CAPTURE_DIR;
  if (capture && ['desktop', 'iphone'].includes(info.project.name)) {
    await page.screenshot({
      path: `${capture}/${info.project.name}.png`,
      fullPage: true,
      animations: 'disabled',
    });
  }
  await expect(page).toHaveTitle('Movie Night');
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute(
    'href',
    '/branding/icon.svg'
  );
});

test('unsafe branding addresses are ignored', async ({ page }) => {
  await fixtures(page, {
    signedIn: false,
    config: {
      branding: { logo: 'javascript:alert(1)', icon: '//evil.example/x.png' },
    },
  });
  await page.goto(testAppPath('/'));
  await expect(page.locator('.login-card .brand img')).toHaveCount(0);
  const mark = page.locator('.login-card .brand .mark-own');
  await expect(mark).toHaveCSS('background-image', /mark-large-(light|dark)/);
  await expect(mark).toHaveCSS('width', '76px');
  await expect(mark).toHaveCSS('height', '76px');
  await expect(mark).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute(
    'href',
    testAppPath('/favicon-32.png?v=round')
  );
  await expect(page).toHaveTitle('SeerrNG');
});

test('the standard icon has a picture for each theme and place', async ({
  page,
}) => {
  const pixels = (el: Element) =>
    (async () => {
      const image = new Image();
      image.src = getComputedStyle(el).backgroundImage.slice(5, -2);
      await image.decode();
      return image.naturalWidth;
    })();
  await fixtures(page, { signedIn: false });
  await page.goto(testAppPath('/'));
  const signIn = page.locator('.login-card .brand .mark-own');
  await expect(signIn).toBeVisible();
  for (const theme of ['dark', 'light']) {
    await page.evaluate(
      (t) => (document.documentElement.dataset.theme = t),
      theme
    );
    await expect(signIn).toHaveCSS(
      'background-image',
      new RegExp(`mark-large-${theme}`)
    );
    expect(await signIn.evaluate(pixels)).toBe(288);
  }
  // the tab and home screen icons are the sizes they claim to be
  for (const [file, size] of [
    ['favicon-32.png', 32],
    ['apple-touch-icon.png', 180],
    ['icon-192.png', 192],
    ['icon-512.png', 512],
    ['icon-maskable-512.png', 512],
  ] as const) {
    const png = await (await page.request.get(testAppPath(`/${file}`))).body();
    expect([png.readUInt32BE(16), png.readUInt32BE(20)], file).toEqual([
      size,
      size,
    ]);
  }
});

test('the sidebar shows the round icon for the theme in use', async ({
  page,
}, info) => {
  test.skip(info.project.name !== 'desktop', 'the sidebar is a desktop layout');
  await fixtures(page, {});
  await page.goto(testAppPath('/'));
  const mark = page.locator('.side .brand .mark-own');
  await expect(mark).toBeVisible();
  await expect(mark).toHaveCSS('width', '36px');
  for (const theme of ['dark', 'light']) {
    await page.evaluate(
      (t) => (document.documentElement.dataset.theme = t),
      theme
    );
    await expect(mark).toHaveCSS(
      'background-image',
      new RegExp(`mark-${theme}`)
    );
  }
});

test('admin settings page builds lumen-config.json', async ({ page }) => {
  await fixtures(page, {
    permissions: 2,
    config: { seerrPublicUrl: 'https://seerr.example.com', custom: 1 },
  });
  await page.goto(testAppPath('/admin'));
  await openPhoneSections(page);
  await page
    .getByRole('link', { name: 'Open Member experience', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Member experience' })
  ).toBeVisible();
  await openSections(page);
  await page
    .getByRole('combobox', { name: 'Sign-in page', exact: true })
    .selectOption('form');
  await page
    .getByRole('combobox', { name: 'Media server', exact: true })
    .selectOption('jellyfin');
  await page.getByPlaceholder('/branding/logo.png').fill('/branding/logo.png');
  await page
    .locator('.exp-profile-card')
    .first()
    .getByRole('button', { name: 'Edit', exact: true })
    .click();
  await page.getByRole('tab', { name: 'Settings' }).click();
  const row = page.locator('.exp-toggle-row', {
    hasText: 'Show books and audiobooks',
  });
  await expect(
    row.getByRole('button', { name: 'Members see', exact: true })
  ).toHaveAttribute('aria-pressed', 'true');
  await row.getByRole('button', { name: 'Hidden', exact: true }).click();
  await expect(
    row.getByRole('button', { name: 'Hidden', exact: true })
  ).toHaveAttribute('aria-pressed', 'true');
  await page
    .getByRole('button', { name: 'Back to experience profiles' })
    .click();
  const json = JSON.parse(
    await page.locator('textarea[aria-label="lumen-config.json"]').inputValue()
  );
  expect(json).toEqual({
    seerrPublicUrl: 'https://seerr.example.com',
    custom: 1,
    loginStyle: 'form',
    mediaServer: 'jellyfin',
    branding: { logo: '/branding/logo.png' },
  });
  const download = page.waitForEvent('download');
  await page
    .getByRole('button', { name: 'Download lumen-config.json' })
    .click();
  expect((await download).suggestedFilename()).toBe('lumen-config.json');
});

test('admin settings page is admins only', async ({ page }) => {
  await fixtures(page, { permissions: 32 });
  await page.goto(testAppPath('/me'));
  await openPhoneSections(page);
  await expect(page.getByText('Member experience')).toHaveCount(0);
  await page.goto(testAppPath('/me/lumen'));
  // the old address forwards to Member experience, which members can't open
  await expect(page).toHaveURL(/\/admin\/lumen$/);
  await expect(
    page.getByRole('heading', { name: 'This page is for admins' })
  ).toBeVisible();
});

test('admin settings page opened directly starts from the current config', async ({
  page,
}) => {
  await fixtures(page, {
    permissions: 2,
    config: { loginStyle: 'form', locked: ['theme'] },
  });
  await page.goto(testAppPath('/me/lumen'));
  await openSections(page);
  await expect
    .poll(async () =>
      JSON.parse(
        await page
          .locator('textarea[aria-label="lumen-config.json"]')
          .inputValue()
      )
    )
    .toEqual({ loginStyle: 'form', locked: ['theme'] });
  await expect(
    page.getByRole('combobox', { name: 'Sign-in page', exact: true })
  ).toHaveValue('form');
});

test('request sheet buttons do not overlap', async ({ page }) => {
  await fixtures(page, { permissions: 2 });
  await page.goto(testAppPath('/movies'));
  await quickRequest(page, 'Fresh Pick');
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Folder').waitFor();
  // measure both buttons in one frame, after the sheet's slide-up animation
  await sheet.evaluate((el) =>
    Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished))
  );
  const overlap = await sheet.evaluate((el) => {
    const [a, b] = [...el.querySelectorAll('.pk-foot button')].map((x) =>
      x.getBoundingClientRect()
    );
    return (
      !(b.top >= a.bottom || b.bottom <= a.top) &&
      !(b.left >= a.right || b.right <= a.left)
    );
  });
  expect(overlap).toBe(false);
  await sheet.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(sheet).toHaveCount(0);
});

test('sign-in card fits narrow phones', async ({ page }) => {
  await fixtures(page, { signedIn: false });
  await page.goto(testAppPath('/'));
  await page.locator('.login-card').waitFor();
  const box = await page.locator('.login-card').boundingBox();
  const width = page.viewportSize()!.width;
  expect(box!.x + box!.width).toBeLessThanOrEqual(width);
});

test('a rate-limited settings call is retried instead of blocking Lumen', async ({
  page,
}) => {
  await fixtures(page, { signedIn: false });
  let calls = 0;
  await page.route('**/api/v1/settings/public', (route) =>
    ++calls === 1
      ? route.fulfill({
          status: 429,
          headers: { 'Retry-After': '1' },
          body: 'Too many requests',
        })
      : route.fallback()
  );
  await page.goto(testAppPath('/'));
  await expect(
    page.getByRole('button', { name: 'Continue with Jellyfin' })
  ).toBeVisible({ timeout: 8000 });
  await expect(page.getByText('Couldn’t load sign-in options.')).toHaveCount(0);
  expect(calls).toBe(2);
});

test('filtered Movies view stops after a few pages and offers to look further', async ({
  page,
}) => {
  await fixtures(page);
  let pages = 0;
  await page.route('**/api/v1/discover/movies?*', (route) => {
    pages++;
    const n = Number(new URL(route.request().url()).searchParams.get('page'));
    return route.fulfill({
      json: {
        page: n,
        totalPages: 500,
        totalResults: 10000,
        results: Array.from({ length: 20 }, (_, i) => ({
          id: n * 100 + i,
          title: `Popular ${n}-${i}`,
          mediaType: 'movie',
          releaseDate: '2020-01-01',
        })),
      },
    });
  });
  await page.goto(testAppPath('/movies?show=have&language=ja'));
  await expect(
    page.getByRole('button', { name: 'Look further' })
  ).toBeVisible();
  await page.waitForTimeout(1500);
  expect(pages).toBe(5);
  await page.getByRole('button', { name: 'Look further' }).click();
  await expect.poll(() => pages).toBe(10);
  await page.waitForTimeout(1000);
  expect(pages).toBe(10);
});

test('a filtered view that keeps finding titles keeps loading as you scroll', async ({
  page,
}) => {
  await fixtures(page);
  let pages = 0;
  // a big library: most popular movies are on the server, a few per page are not
  await page.route('**/api/v1/discover/movies?*', (route) => {
    pages++;
    const n = Number(new URL(route.request().url()).searchParams.get('page'));
    return route.fulfill({
      json: {
        page: n,
        totalPages: 500,
        totalResults: 10000,
        results: Array.from({ length: 20 }, (_, i) => ({
          id: n * 100 + i,
          title: `Popular ${n}-${i}`,
          mediaType: 'movie',
          releaseDate: '2020-01-01',
          ...(i < 16 ? { mediaInfo: { status: 5 } } : {}),
        })),
      },
    });
  });
  await page.goto(testAppPath('/movies?show=not'));
  await expect
    .poll(() => page.locator('.grid .poster').count())
    .toBeGreaterThanOrEqual(20);
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, 20000);
    await page.waitForTimeout(400);
  }
  await expect.poll(() => pages).toBeGreaterThan(10);
  await expect(page.getByRole('button', { name: 'Look further' })).toHaveCount(
    0
  );
  // and it stops once the screen is full instead of walking every page
  // A page triggered by the last wheel event can still be in flight.
  // Wait for the completed batch to render before measuring idle requests.
  await expect
    .poll(
      async () => {
        const start = pages;
        const posters = await page.locator('.grid .poster').count();
        await page.waitForTimeout(500);
        return (
          pages === start &&
          (await page.locator('.grid .poster').count()) === posters
        );
      },
      { timeout: 10000 }
    )
    .toBe(true);
  const settled = pages;
  await page.waitForTimeout(1500);
  expect(pages).toBe(settled);
  expect(pages).toBeLessThan(60);
});

test('people without "View Recently Added" get no New on row and no 403s', async ({
  page,
}) => {
  const media: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/api/v1/media') media.push(r.url());
  });
  await fixtures(page, { permissions: 32 });
  await page.goto(testAppPath('/'));
  await expect(
    page.getByRole('heading', { name: 'Discover', exact: true })
  ).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.getByText('New on Jellyfin')).toHaveCount(0);
  expect(media).toEqual([]);
});

test('category checks are not repeated on every page load', async ({
  page,
}) => {
  await fixtures(page);
  const probes: string[] = [];
  await page.route(/\/api\/v1\/discover\/sports/, (route) => {
    probes.push(route.request().url());
    return route.fulfill({ status: 503, json: {} });
  });
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'Seerr',
        mediaServerType: 2,
        mediaServerLogin: true,
        localLogin: true,
        enabledMediaCategories: { movie: true, tv: true, sports: true },
      },
    })
  );
  await page.goto(testAppPath('/'));
  await expect.poll(() => probes.length).toBe(1);
  // The route handler counts the request before the app receives its 503.
  // Wait for the tab to remember that result before unloading the page.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(sessionStorage.getItem('lumen-probes:1') || '{}')[
            '/discover/sports'
          ]?.[0]
      )
    )
    .toBe(false);
  await page.goto(testAppPath('/movies'));
  await page.goto(testAppPath('/me'));
  await openPhoneSections(page);
  await page.waitForTimeout(800);
  expect(probes.length).toBe(1);
});

test('a page that crashes keeps the menus and offers a reload', async ({
  page,
}, info: TestInfo) => {
  await fixtures(page);
  let locale = 'en';
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { locale } })
  );
  // a malformed answer that makes the Discover genre row throw
  await page.route('**/api/v1/discover/genreslider/movie', (route) =>
    route.fulfill({ json: { not: 'a list' } })
  );
  const labels = {
    en: {
      title: 'Something went wrong on this page',
      body: 'The rest of Lumen still works. Try again, or pick another page.',
      reload: 'Reload',
    },
    fr: {
      title: 'Une erreur s’est produite sur cette page',
      body: 'Le reste de Lumen fonctionne toujours. Réessayez ou choisissez une autre page.',
      reload: 'Recharger',
    },
    ar: {
      title: 'حدث خطأ في هذه الصفحة',
      body: 'لا يزال باقي Lumen يعمل. حاول مجددًا أو اختر صفحة أخرى.',
      reload: 'إعادة التحميل',
    },
  } as const;
  const captureDir = process.env.LUMEN_PAGE_BOUNDARY_CAPTURE_DIR;
  const baseline = process.env.LUMEN_PAGE_BOUNDARY_BASELINE === '1';
  for (const selected of ['en', 'fr', 'ar'] as const) {
    locale = selected;
    await page.goto(testAppPath('/'));
    const expected = baseline ? labels.en : labels[selected];
    const alert = page.getByRole('alert');
    await expect(
      alert.getByText(expected.title, { exact: true })
    ).toBeVisible();
    await expect(alert).toContainText(expected.body);
    await expect(
      alert.getByRole('button', { name: expected.reload, exact: true })
    ).toBeVisible();
    if (captureDir && ['desktop', 'iphone'].includes(info.project.name))
      await page.screenshot({
        path: `${captureDir}/page-boundary-${selected}-${info.project.name}.png`,
        fullPage: true,
        animations: 'disabled',
      });
    // The global shell remains available after the route crashes.
    await page
      .locator(`a[href="${testAppPath('/me')}"]`)
      .filter({ visible: true })
      .first()
      .click();
    await page.waitForURL((url) => url.pathname === testAppPath('/me'));
  }
});

test('categories without a connected service stay out of the menus', async ({
  page,
}) => {
  await fixtures(page);
  // a fresh SeerrNG: every category on, no book/music/magazine service connected
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'Seerr',
        mediaServerType: 2,
        mediaServerLogin: true,
        localLogin: true,
        booksEnabled: false,
        ebookServiceEnabled: false,
        audiobookServiceEnabled: false,
        musicEnabled: false,
        magazinesEnabled: false,
        comicsEnabled: false,
        sportsEnabled: false,
        softwareEnabled: false,
        enabledMediaCategories: {
          movie: true,
          tv: true,
          music: true,
          ebook: true,
          audiobook: true,
          comic: true,
          magazine: true,
          sports: true,
          game: true,
          retro: true,
          modern: true,
        },
      },
    })
  );
  const extraCalls: string[] = [];
  page.on('request', (r) => {
    if (
      /discover\/(sports|comics|magazines|books)|software\/catalog/.test(
        r.url()
      )
    )
      extraCalls.push(r.url());
  });
  await page.goto(testAppPath('/'));
  await expect(
    page.getByRole('heading', { name: 'Discover', exact: true })
  ).toBeVisible();
  await page.waitForTimeout(800);
  for (const href of [
    '/books',
    '/audiobooks',
    '/music',
    '/magazines',
    '/comics',
    '/sports',
    '/games',
  ])
    await expect(
      page.locator(`a[href="${testAppPath(href)}"]`).filter({ visible: true })
    ).toHaveCount(0);
  expect(extraCalls).toEqual([]);
  await page.goto(testAppPath('/me'));
  await openPhoneSections(page);
  await expect(page.getByText('Show books and audiobooks')).toHaveCount(0);
  await expect(page.locator('.quota').getByText('Books')).toHaveCount(0);
});

test('sign-in errors are written in words', async ({ page }) => {
  await fixtures(page, { signedIn: false, config: { loginStyle: 'form' } });
  await page.route('**/api/v1/auth/jellyfin', (route) =>
    route.fulfill({ status: 401, json: { message: 'INVALID_CREDENTIALS' } })
  );
  await page.goto(testAppPath('/'));
  await page.getByLabel('Username', { exact: true }).fill('grandma');
  await page.getByLabel('Password').fill('nope');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText(
    'That username or password isn’t right.'
  );
});

test('fast typing in search keeps every letter', async ({ page }) => {
  // desktop searches from the top bar; this box is the phone/tablet one
  test.skip(page.viewportSize()!.width >= 1040, 'phone and tablet search box');
  await fixtures(page);
  await page.goto(testAppPath('/search'));
  const box = page.locator('#sq');
  await box.click();
  await box.pressSequentially('night of the living dead', { delay: 0 });
  await page.waitForTimeout(800);
  await expect(box).toHaveValue('night of the living dead');
  // A history entry may repeat a query already typed in this mounted component.
  // POP must restore it even though stale REPLACE updates are ignored.
  await page.evaluate(() =>
    history.pushState(history.state, '', location.href)
  );
  await box.fill('second search');
  await expect(page).toHaveURL(/q=second\+search/);
  await page.goBack();
  await expect(box).toHaveValue('night of the living dead');
  // Back to an empty search still clears the box (the address drives it then)
  await page.goto(testAppPath('/search?q=sintel'));
  await expect(box).toHaveValue('sintel');
});

test('Back closes the request sheet and stays on the page', async ({
  page,
}) => {
  await fixtures(page, { permissions: 2 });
  await page.goto(testAppPath('/movies'));
  await quickRequest(page, 'Fresh Pick');
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/\/movies$/);
  // closing with Cancel leaves no extra history entry behind
  await quickRequest(page, 'Fresh Pick');
  await sheet.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/\/movies$/);
});

test('a failed page stops endless scrolling until Retry', async ({ page }) => {
  await fixtures(page);
  const asked: number[] = [];
  let failed = false;
  await page.route('**/api/v1/discover/movies?*', (route) => {
    const n = Number(new URL(route.request().url()).searchParams.get('page'));
    asked.push(n);
    if (n === 2 && !failed) {
      failed = true;
      return route.fulfill({ status: 429, body: 'Too many requests' });
    }
    return route.fulfill({
      json: {
        page: n,
        totalPages: 2,
        totalResults: 40,
        results: Array.from({ length: 20 }, (_, i) => ({
          id: n * 100 + i,
          title: `Popular ${n}-${i}`,
          mediaType: 'movie',
          releaseDate: '2020-01-01',
        })),
      },
    });
  });
  await page.goto(testAppPath('/movies'));
  await expect(page.getByRole('link', { name: 'Popular 1-0' })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const retry = page
    .getByRole('alert')
    .filter({ hasText: 'Couldn’t load more.' })
    .getByRole('button', { name: 'Retry', exact: true });
  await expect(retry).toBeVisible();
  await page.waitForTimeout(1500);
  // asked for page 2 once, not over and over
  expect(asked.filter((n) => n === 2)).toHaveLength(1);
  await retry.click();
  await expect(page.getByRole('link', { name: 'Popular 2-0' })).toBeVisible();
  await expect(retry).toHaveCount(0);
  expect(asked.filter((n) => n === 2)).toHaveLength(2);
});

test('a Discover row that fails to load says so', async ({ page }) => {
  await fixtures(page);
  await page.route('**/api/v1/discover/tv**', (route) =>
    route.fulfill({ status: 500, json: { message: 'Server error' } })
  );
  await page.goto(testAppPath('/'));
  const row = page.locator('section', {
    has: page.getByRole('heading', { name: 'Popular series' }),
  });
  await expect(
    row.getByText('This section could not be loaded.')
  ).toBeVisible();
  await expect(row.locator('.skel')).toHaveCount(0);
});

test('"open full SeerrNG" works without a configured address', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto(testAppPath('/no-such-page'));
  await expect(
    page.getByRole('link', { name: 'open full SeerrNG' })
  ).toHaveAttribute('href', '/seerrng');
});

test('a stale failed page cannot block a newly selected filter', async ({
  page,
}) => {
  await fixtures(page);
  let releaseOld: (() => Promise<void>) | undefined;
  let oldStarted: (() => void) | undefined;
  const oldRequest = new Promise<void>((resolve) => {
    oldStarted = resolve;
  });
  await page.route('**/api/v1/discover/movies?*', async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('sortBy') === 'popularity.desc') {
      releaseOld = () =>
        route.fulfill({ status: 429, body: 'Old filter failed' });
      oldStarted?.();
      return;
    }
    await route.fulfill({ json: paged([movie(901, 'New filter result')]) });
  });
  await page.goto(testAppPath('/movies'));
  await oldRequest;
  await openDiscoveryFilters(page);
  await page
    .getByRole('combobox', { name: 'Sort', exact: true })
    .selectOption('vote_average.desc');
  // The new filter must start without waiting for the obsolete request.
  await expect(
    page.getByRole('link', { name: 'New filter result', exact: true })
  ).toBeVisible();
  await releaseOld?.();
  await page.waitForTimeout(200);
  await expect(
    page.getByRole('link', { name: 'New filter result', exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Retry', exact: true })
  ).toHaveCount(0);
});

test('a stale game page cannot overwrite loading or errors after a new search', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'SeerrNG',
        enabledMediaCategories: { game: true },
        softwareEnabled: true,
        mediaServerType: 2,
        localLogin: true,
      },
    })
  );
  let releaseOld: (() => Promise<void>) | undefined;
  let started: (() => void) | undefined;
  const old = new Promise<void>((resolve) => {
    started = resolve;
  });
  await page.route('**/api/v1/request/software/catalog/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('limit') === '1')
      return route.fulfill({ json: { results: [] } });
    if (url.pathname.endsWith('/popular')) {
      releaseOld = () =>
        route.fulfill({ status: 429, body: 'Old games failed' });
      started?.();
      return;
    }
    return route.fulfill({
      json: {
        results: [
          {
            id: '901',
            catalogProvider: 'igdb',
            catalogId: '901',
            title: 'New game search',
            summary: '',
            coverUrl: '',
            releaseDate: '2026-01-01',
            platforms: [],
            genres: [],
          },
        ],
        nextCursor: null,
      },
    });
  });
  await page.goto(testAppPath('/games'));
  await old;
  await page.getByPlaceholder('Search PC games…').fill('new');
  await expect(
    page.getByRole('link', { name: 'New game search', exact: true })
  ).toBeVisible();
  await releaseOld?.();
  await page.waitForTimeout(200);
  await expect(
    page.getByRole('link', { name: 'New game search', exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Retry', exact: true })
  ).toHaveCount(0);
});

test('Games shows with only ROMarrNG, and only the consoles it serves', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'SeerrNG',
        enabledMediaCategories: { game: true, retro: true, modern: true },
        softwareEnabled: false,
        romarrEnabled: true,
        mediaServerType: 2,
        localLogin: true,
      },
    })
  );
  const asked: string[] = [];
  await page.route('**/api/v1/request/software/catalog/**', (route) => {
    const url = new URL(route.request().url());
    asked.push(url.search);
    // PC games need QuestarrNG, which isn't connected
    if (url.searchParams.get('category') === 'game')
      return route.fulfill({
        status: 503,
        json: { error: 'QuestarrNG is not configured.' },
      });
    return route.fulfill({
      json: {
        results:
          url.searchParams.get('limit') === '1'
            ? []
            : [
                {
                  id: '77',
                  catalogProvider: 'igdb',
                  catalogId: '77',
                  title: `Console pick ${url.searchParams.get('category')}`,
                  summary: '',
                  coverUrl: '',
                  releaseDate: '2026-01-01',
                  platforms: [],
                  genres: [],
                },
              ],
        nextCursor: null,
      },
    });
  });
  await page.goto(testAppPath('/'));
  await expect(
    page.getByRole('link', { name: 'Games', exact: true }).first()
  ).toBeVisible();
  await page.goto(testAppPath('/games'));
  const platform = page.getByRole('group', { name: 'Platform' });
  await expect(
    platform.getByRole('button', { name: 'Retro consoles' })
  ).toBeVisible();
  await expect(
    platform.getByRole('button', { name: 'Modern consoles' })
  ).toBeVisible();
  await expect(platform.getByRole('button', { name: 'PC games' })).toHaveCount(
    0
  );
  await expect(
    page.getByRole('link', { name: 'Console pick retro', exact: true })
  ).toBeVisible();
  // the dead PC games list is only ever probed, never loaded
  expect(
    asked.filter((q) => q.includes('category=game') && !q.includes('limit=1'))
  ).toEqual([]);
});

test('Discover reuses saved rows when reopened, and asks again after a request', async ({
  page,
}) => {
  const { posts } = await fixtures(page, { permissions: 32 });
  const rowCalls = () =>
    asked.filter(
      (u) =>
        new URL(u).pathname === '/api/v1/discover/movies' && !new URL(u).search
    ).length;
  const asked: string[] = [];
  page.on('request', (r) => asked.push(r.url()));
  await page.goto(testAppPath('/'));
  await expect(
    page.getByRole('link', { name: 'Fresh Pick' }).first()
  ).toBeVisible();
  expect(rowCalls()).toBe(1);
  await page.waitForTimeout(700); // saved after a short pause
  // reopened (new page load): rows show from the saved copy, nothing asked again
  await page.goto(testAppPath('/'));
  await expect(
    page.getByRole('link', { name: 'Fresh Pick' }).first()
  ).toBeVisible();
  await page.waitForTimeout(500);
  expect(rowCalls()).toBe(1);
  // a request marks saved answers stale: the next visit asks again
  await page.goto(testAppPath('/movies'));
  await quickRequest(page, 'Fresh Pick');
  await expect
    .poll(() => posts.filter((p) => p.path === '/request').length)
    .toBe(1);
  await page.waitForTimeout(700);
  await page.goto(testAppPath('/'));
  await expect(
    page.getByRole('link', { name: 'Fresh Pick' }).first()
  ).toBeVisible();
  await expect.poll(rowCalls).toBe(2);
});

test('signing out drops the saved answers', async ({ page }) => {
  await fixtures(page);
  await page.goto(testAppPath('/'));
  await expect(
    page.getByRole('link', { name: 'Fresh Pick' }).first()
  ).toBeVisible();
  await page.waitForTimeout(700);
  expect(
    await page.evaluate(() => !!localStorage.getItem('lumen-cache:1'))
  ).toBe(true);
  await page.goto(testAppPath('/me'));
  await openPhoneSections(page);
  await page.getByRole('button', { name: /Sign out/ }).click();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('lumen-cache:1')))
    .toBeNull();
});

// ---- tester feedback (Tatsu): requests from everyone, request as, library badge, saving ----
const details301 = {
  id: 301,
  title: 'Only In 4K',
  genres: [],
  releaseDate: '2020-01-01',
  posterPath: '/p301.png',
  backdropPath: '/b301.png',
  overview: 'A title for the tests.',
  mediaInfo: { id: 1, status: 5 },
};
const waitingRequest = {
  id: 77,
  status: 1,
  type: 'movie',
  is4k: false,
  createdAt: '2026-11-06T10:00:00.000Z',
  seasons: [],
  requestedBy: { id: 5, displayName: 'Sam' },
  media: { mediaType: 'movie', tmdbId: 301, status: 2 },
};
async function requestRoutes(page: Page, quotaException = false) {
  const asked: string[] = [];
  await page.route('**/api/v1/request**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.slice(7);
    if (req.method() !== 'GET') return route.fallback();
    asked.push(path + url.search);
    if (path === '/request/count')
      return route.fulfill({ json: { total: 1, pending: 1 } });
    if (path === '/request/status/77' && quotaException)
      return route.fulfill({
        json: {
          request: { ...waitingRequest, quotaException },
          current: { stage: 'requested', attempt: 1 },
          history: { results: [], total: 0 },
        },
      });
    if (path !== '/request') return route.fallback();
    const mine = url.searchParams.has('requestedBy');
    const pending = url.searchParams.get('filter') === 'pending';
    return route.fulfill({
      json: {
        pageInfo: { pages: 1, results: 1 },
        results:
          !mine && pending ? [{ ...waitingRequest, quotaException }] : [],
      },
    });
  });
  await page.route('**/api/v1/movie/301', (route) =>
    route.fulfill({ json: details301 })
  );
  return asked;
}

test('admins see everyone’s requests and approve or decline them', async ({
  page,
}, info) => {
  const { posts, errors } = await fixtures(page, { permissions: 2 });
  await requestRoutes(page, true);
  await page.route('**/api/v1/request/77/*', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    posts.push({
      path: new URL(route.request().url()).pathname.slice(7),
      body: {},
    });
    return route.fulfill({ json: {} });
  });
  await page.goto(testAppPath('/requests'));
  const tab = page.getByRole('button', { name: /Everyone/ });
  await expect(tab).toContainText('1');
  await tab.click();
  const row = page.locator('.rq', { hasText: 'Only In 4K' });
  await expect(row).toContainText('Sam');
  await expect(row).toContainText('Waiting for approval');
  await expect(row.getByText('Over Quota', { exact: true })).toBeVisible();
  await row.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('quota-review-list.png') });
  await row.getByRole('button', { name: 'History' }).click();
  const history = page.getByRole('dialog', { name: 'History' });
  await expect(history.getByText('Over Quota', { exact: true })).toBeVisible();
  await settleVisuals(page);
  await page.screenshot({ path: info.outputPath('quota-review-history.png') });
  await history.getByRole('button', { name: 'Close' }).click();
  await row.getByRole('button', { name: 'Approve' }).click();
  await expect
    .poll(() => posts.map((p) => p.path))
    .toContain('/request/77/approve');
  await row.getByRole('button', { name: 'Decline' }).click();
  await page.getByRole('button', { name: 'Decline request' }).click();
  await expect
    .poll(() => posts.map((p) => p.path))
    .toContain('/request/77/decline');
  expect(errors).toEqual([]);
});

test('people who can’t manage requests get no Everyone tab', async ({
  page,
}) => {
  await fixtures(page, { permissions: 32 }); // REQUEST only
  const asked = await requestRoutes(page);
  await page.goto(testAppPath('/requests?tab=everyone'));
  await expect(page.getByRole('button', { name: /^Active/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Everyone/ })).toHaveCount(0);
  await expect(page.locator('.rq', { hasText: 'Sam' })).toHaveCount(0);
  expect(asked.some((a) => a.startsWith('/request/count'))).toBe(false);
  expect(
    asked.some((a) => a.startsWith('/request?') && !a.includes('requestedBy'))
  ).toBe(false);
});

test('admins can request on someone else’s behalf', async ({ page }) => {
  const { posts } = await fixtures(page, { permissions: 2 });
  await page.route('**/api/v1/user?*', (route) =>
    route.fulfill({
      json: {
        pageInfo: { pages: 1, results: 2 },
        results: [
          { id: 1, displayName: 'fam' },
          { id: 5, displayName: 'Sam' },
        ],
      },
    })
  );
  await page.goto(testAppPath('/movies'));
  await quickRequest(page, 'Fresh Pick');
  const sheet = page.getByRole('dialog', { name: 'Request Fresh Pick' });
  const who = sheet.getByLabel('Request as');
  await expect(who).toHaveValue('1');
  await expect(who.locator('option')).toHaveText(['Me (fam)', 'Sam']);
  await who.selectOption('5');
  await expect(sheet.getByLabel('Folder')).toBeVisible();
  await sheet.getByRole('button', { name: 'Request', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  expect(posts.find((p) => p.path === '/request')?.body).toMatchObject({
    mediaType: 'movie',
    mediaId: 302,
    userId: 5,
  });
});

test('quota override clears when the selected requester changes', async ({
  page,
}, info) => {
  const { posts } = await fixtures(page, { permissions: 2 });
  let allowQuota!: () => void;
  const heldQuota = new Promise<void>((resolve) => {
    allowQuota = resolve;
  });
  await page.route('**/api/v1/user/1/quota', async (route) => {
    await heldQuota;
    await route.fulfill({
      json: { movie: { limit: 1, remaining: 0, restricted: true } },
    });
  });
  await page.route('**/api/v1/user?*', (route) =>
    route.fulfill({
      json: { results: [{ id: 5, displayName: 'Sam', permissions: 32 }] },
    })
  );
  await page.goto(testAppPath('/movies'));
  await quickRequest(page, 'Fresh Pick');
  const sheet = page.getByRole('dialog', { name: 'Request Fresh Pick' });
  const who = sheet.getByLabel('Request as');
  await expect(who).toHaveValue('1');
  await expect(sheet.getByLabel('Folder')).toBeVisible();
  await settleVisuals(page);
  await page.screenshot({
    path: info.outputPath('quota-override-baseline.png'),
  });
  allowQuota();
  const override = sheet.getByRole('checkbox', {
    name: 'Ignore Request Quota',
  });
  await expect(override).not.toBeChecked();
  await override.check();
  await page.screenshot({
    path: info.outputPath('quota-override-checked.png'),
  });
  await who.selectOption('5');
  await expect(override).toHaveCount(0);
  await who.selectOption('1');
  await expect(override).not.toBeChecked();
  await override.check();
  await sheet.getByRole('button', { name: 'Request', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  expect(posts.find((post) => post.path === '/request')?.body).toMatchObject({
    mediaType: 'movie',
    mediaId: 302,
    ignoreQuota: true,
  });
});

test('request managers without Manage Users get no Request as', async ({
  page,
}) => {
  const asked: string[] = [];
  await fixtures(page, { permissions: 32 | 16 }); // REQUEST + MANAGE_REQUESTS, without MANAGE_USERS
  await page.route('**/api/v1/user?*', (route) => {
    asked.push(route.request().url());
    return route.fulfill({
      json: { results: [{ id: 5, displayName: 'Sam' }] },
    });
  });
  await page.goto(testAppPath('/movies'));
  await quickRequest(page, 'Fresh Pick');
  const sheet = page.getByRole('dialog', { name: 'Request Fresh Pick' });
  await expect(sheet.getByLabel('Folder')).toBeVisible();
  await expect(sheet.getByLabel('Request as')).toHaveCount(0);
  expect(asked).toEqual([]);
});

test('Request 4K is offered before the HD copy exists, and goes to the 4K server', async ({
  page,
}) => {
  const { posts } = await fixtures(page, {
    permissions: 2,
    config: { defaults: { requestOptions: false } },
  });
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'Seerr',
        mediaServerType: 2,
        mediaServerLogin: true,
        localLogin: true,
        enabledMediaCategories: {},
        movie4kEnabled: true,
      },
    })
  );
  const state: { status4k?: number } = {};
  await page.route('**/api/v1/movie/302', (route) =>
    route.fulfill({
      json: {
        ...details301,
        id: 302,
        title: 'Fresh Pick',
        mediaInfo: state.status4k
          ? { id: 2, status: 1, status4k: state.status4k }
          : undefined,
      },
    })
  );
  await page.route('**/api/v1/movie/302/recommendations', (route) =>
    route.fulfill({ json: paged([]) })
  );
  await page.goto(testAppPath('/movie/302'));
  await expect(page.locator('.dtitle h1')).toHaveText('Fresh Pick');
  const fourK = page
    .getByRole('button', { name: 'Request 4K' })
    .filter({ visible: true })
    .first();
  await expect(
    page.getByRole('button', { name: 'Request', exact: true })
  ).toBeVisible();
  await expect(fourK).toBeVisible();
  // the admin's Advanced options belong to the HD server; the 4K request must not reuse them
  await page.getByText('Advanced Request Options').click();
  await expect(page.getByLabel('Folder')).toBeVisible();
  state.status4k = 2;
  await fourK.click();
  await expect
    .poll(() => posts.filter((p) => p.path === '/request').length)
    .toBe(1);
  const body = posts.find((p) => p.path === '/request')!.body;
  expect(body).toMatchObject({ mediaType: 'movie', mediaId: 302, is4k: true });
  expect(body.serverId).toBeUndefined();
  expect(body.profileId).toBeUndefined();
  expect(body.rootFolder).toBeUndefined();
  // once requested, the button goes and the facts say so
  await expect(
    page.getByRole('button', { name: 'Request 4K' }).filter({ visible: true })
  ).toHaveCount(0);
  // phone facts, or the status chip beside the title on wide pages
  await expect(
    page
      .locator('aside, .dstatus')
      .filter({ visible: true, hasText: 'Requested' })
      .first()
  ).toBeVisible();
});

const with4k = (page: Page) =>
  page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'Seerr',
        mediaServerType: 2,
        mediaServerLogin: true,
        localLogin: true,
        enabledMediaCategories: {},
        movie4kEnabled: true,
      },
    })
  );

test('poster request asks 1080p or 4K for people who may request 4K', async ({
  page,
}) => {
  // Request + Request 4K, no Manage Requests: no server choices, just the quality
  const { posts } = await fixtures(page, { permissions: 32 | 1024 });
  await with4k(page);
  await page.goto(testAppPath('/'));
  await quickRequest(page, 'Fresh Pick');
  const sheet = page.getByRole('dialog', { name: 'Request Fresh Pick' });
  const quality = sheet.getByRole('group', { name: 'Quality' });
  await expect(quality.getByRole('button', { name: '1080p' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(sheet.getByLabel('Server')).toHaveCount(0);
  await quality.getByRole('button', { name: '4K' }).click();
  await sheet.getByRole('button', { name: 'Request in 4K' }).click();
  await expect
    .poll(() => posts.filter((p) => p.path === '/request').length)
    .toBe(1);
  const body = posts.find((p) => p.path === '/request')!.body;
  expect(body).toMatchObject({ mediaType: 'movie', mediaId: 302, is4k: true });
  expect(body.serverId).toBeUndefined();
  await expect(sheet).toHaveCount(0);
});

test('a failed sign-out says so instead of failing silently', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await fixtures(page);
  await page.route('**/api/v1/auth/logout', (route) =>
    route.fulfill({ status: 503, json: { message: 'Unavailable' } })
  );
  await page.goto(testAppPath('/me'));
  await openPhoneSections(page);
  const signOut = page.getByRole('button', { name: 'Sign out', exact: true });
  await signOut.click();
  await expect(page.getByText('Couldn’t sign out. Try again.')).toBeVisible();
  await expect(signOut).toBeVisible();
  expect(errors).toEqual([]);
});

test('signing out when the session already ended still signs out', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/auth/logout', (route) =>
    route.fulfill({ status: 401, json: { message: 'Not signed in' } })
  );
  await page.goto(testAppPath('/me'));
  await openPhoneSections(page);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Sign out', exact: true })
  ).toHaveCount(0);
});

for (const quality of ['1080p', '4K'] as const) {
  test(`tapping the already picked ${quality} quality keeps Request working`, async ({
    page,
  }) => {
    const { posts } = await fixtures(page, { permissions: 2 });
    await with4k(page);
    await page.goto(testAppPath('/'));
    await quickRequest(page, 'Fresh Pick');
    const sheet = page.getByRole('dialog', { name: 'Request Fresh Pick' });
    await expect(sheet.getByLabel('Folder')).toBeVisible();
    const choice = sheet
      .getByRole('group', { name: 'Quality' })
      .getByRole('button', { name: quality, exact: true });
    if (quality === '4K') await choice.click();
    const send = sheet.getByRole('button', {
      name: quality === '4K' ? 'Request in 4K' : 'Request',
      exact: true,
    });
    await expect(send).toBeEnabled();
    await expect(choice).toHaveAttribute('aria-pressed', 'true');
    await choice.click();
    await expect(send).toBeEnabled();
    await send.click();
    await expect
      .poll(() => posts.filter((p) => p.path === '/request').length)
      .toBe(1);
    const body = posts.find((p) => p.path === '/request')!.body;
    if (quality === '4K') expect(body.is4k).toBe(true);
    else expect(body).not.toHaveProperty('is4k');
    await expect(sheet).toHaveCount(0);
  });
}

test('a busy sign-in visibly disables the shared primary action', async ({
  page,
}, info) => {
  await fixtures(page, { signedIn: false, config: { loginStyle: 'form' } });
  let release!: () => void;
  const response = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/v1/auth/jellyfin', async (route) => {
    await response;
    await route.fallback();
  });
  await page.goto(testAppPath('/'));
  await page.getByLabel('Username', { exact: true }).fill('grandma');
  await page.getByLabel('Password').fill('pw');
  const submit = page.getByRole('button', { name: 'Sign In', exact: true });
  await expect(submit).toHaveCSS('opacity', '1');
  await submit.click();
  try {
    await expect(submit).toBeDisabled();
    await expect(submit).toHaveCSS('opacity', '0.5');
    await expect(submit).toHaveCSS('transform', 'none');
    await page.screenshot({
      path: info.outputPath('busy-sign-in.png'),
      fullPage: true,
    });
  } finally {
    release();
  }
  await expect(
    page.getByRole('heading', { name: 'Discover', exact: true })
  ).toBeVisible();
});

test('poster request stays one tap for people without 4K', async ({ page }) => {
  const { posts } = await fixtures(page, { permissions: 32 });
  await with4k(page);
  await page.goto(testAppPath('/'));
  await quickRequest(page, 'Fresh Pick');
  await expect
    .poll(() => posts.filter((p) => p.path === '/request').length)
    .toBe(1);
  const body = posts.find((p) => p.path === '/request')!.body;
  expect(body).toMatchObject({ mediaId: 302 });
  expect(body.is4k).toBeFalsy();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('an admin choosing 4K on a poster gets the 4K servers', async ({
  page,
}) => {
  const { posts } = await fixtures(page, { permissions: 2 });
  await with4k(page);
  await page.goto(testAppPath('/'));
  await quickRequest(page, 'Fresh Pick');
  const sheet = page.getByRole('dialog', { name: 'Request Fresh Pick' });
  await expect(sheet.getByLabel('Server')).toContainText('Radarr HD');
  await expect(sheet.getByLabel('Server')).not.toContainText('Radarr UHD');
  await sheet
    .getByRole('group', { name: 'Quality' })
    .getByRole('button', { name: '4K' })
    .click();
  await expect(sheet.getByLabel('Server')).toContainText('Radarr UHD');
  await expect(sheet.getByLabel('Server')).not.toContainText('Radarr HD');
  await expect(sheet.getByLabel('Folder')).toBeVisible();
  await sheet.getByRole('button', { name: 'Request in 4K' }).click();
  await expect
    .poll(() => posts.filter((p) => p.path === '/request').length)
    .toBe(1);
  expect(posts.find((p) => p.path === '/request')!.body).toMatchObject({
    is4k: true,
    serverId: 2,
  });
});

test('Advanced options on a movie list the 4K server, and picking it requests 4K', async ({
  page,
}) => {
  const { posts } = await fixtures(page, { permissions: 2 });
  await with4k(page);
  await page.route('**/api/v1/movie/302', (route) =>
    route.fulfill({
      json: {
        ...details301,
        id: 302,
        title: 'Fresh Pick',
        mediaInfo: undefined,
      },
    })
  );
  await page.route('**/api/v1/movie/302/recommendations', (route) =>
    route.fulfill({ json: paged([]) })
  );
  await page.goto(testAppPath('/movie/302'));
  await page.getByRole('button', { name: 'Request', exact: true }).click();
  const sheet = page.getByRole('alertdialog', { name: 'Request Fresh Pick' });
  const server = sheet.getByLabel('Server');
  await expect(server).toContainText('Radarr UHD');
  await expect(server.locator('option[value="2"]')).toHaveText(
    'Radarr UHD · 4K (default)'
  );
  await server.selectOption('2');
  await expect(sheet.getByLabel('Folder')).toBeVisible();
  expect(posts.filter((p) => p.path === '/request')).toHaveLength(0);
  await sheet.getByRole('button', { name: 'Request', exact: true }).click();
  await expect
    .poll(() => posts.filter((p) => p.path === '/request').length)
    .toBe(1);
  expect(posts.find((p) => p.path === '/request')!.body).toMatchObject({
    is4k: true,
    serverId: 2,
  });
});

test('Request 4K stays hidden from people without 4K permission', async ({
  page,
}) => {
  await fixtures(page, { permissions: 32 });
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'Seerr',
        mediaServerType: 2,
        localLogin: true,
        enabledMediaCategories: {},
        movie4kEnabled: true,
      },
    })
  );
  await page.route('**/api/v1/movie/302', (route) =>
    route.fulfill({
      json: {
        ...details301,
        id: 302,
        title: 'Fresh Pick',
        mediaInfo: undefined,
      },
    })
  );
  await page.route('**/api/v1/movie/302/recommendations', (route) =>
    route.fulfill({ json: paged([]) })
  );
  await page.goto(testAppPath('/movie/302'));
  await expect(
    page.getByRole('button', { name: 'Request', exact: true })
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Request 4K' })).toHaveCount(0);
});

test('a title in the library shows the check on its page too', async ({
  page,
}) => {
  await fixtures(page);
  await requestRoutes(page);
  await page.goto(testAppPath('/movie/301'));
  await expect(page.locator('.dposter .glyph.ok')).toBeVisible();
  await page.route('**/api/v1/movie/301', (route) =>
    route.fulfill({ json: { ...details301, mediaInfo: undefined } })
  );
  // let the waiting cache save land first: a save still waiting is written on reload
  await page.waitForTimeout(500);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator('.dtitle h1')).toHaveText('Only In 4K');
  await expect(page.locator('.dposter .glyph')).toHaveCount(0);
});

test('admin settings page saves for everyone when the server can', async ({
  page,
}) => {
  await fixtures(page, { permissions: 2, config: { custom: 1 } });
  const saved: { body: string; type: string }[] = [];
  const savedExp: string[] = [];
  await page.route('**/lumen/experience', (route) => {
    const req = route.request();
    if (req.method() === 'PUT') {
      savedExp.push(req.postData() || '');
      return route.fulfill({ json: JSON.parse(req.postData() || '{}') });
    }
    return route.fulfill({
      json: { profiles: [], defaultProfileId: '', assignments: {} },
    });
  });
  await page.route('**/lumen/config', (route) => {
    const req = route.request();
    if (req.method() === 'PUT') {
      saved.push({
        body: req.postData() || '',
        type: req.headers()['content-type'] || '',
      });
      return route.fulfill({ json: { saved: true } });
    }
    return route.fulfill({ json: { canSave: true, folder: 'ok' } });
  });
  await page.goto(testAppPath('/me/lumen'));
  await openSections(page);
  await page
    .locator('.exp-profile-card')
    .first()
    .getByRole('button', { name: 'Edit', exact: true })
    .click();
  await page.getByRole('tab', { name: 'Settings' }).click();
  const row = page.locator('.exp-toggle-row', {
    hasText: 'Show books and audiobooks',
  });
  await expect(
    row.getByRole('button', { name: 'Members see', exact: true })
  ).toHaveAttribute('aria-pressed', 'true');
  await row.getByRole('button', { name: 'Hidden', exact: true }).click();
  await page.getByRole('button', { name: 'Save for everyone' }).click();
  await expect(page.getByText(/^Saved\./)).toBeVisible();
  expect(savedExp).toHaveLength(1);
  expect(
    (
      JSON.parse(savedExp[0]) as {
        profiles: { settings: { hidden: string[] } }[];
      }
    ).profiles[0].settings.hidden
  ).toContain('you-show-books');
  expect(saved).toHaveLength(1);
  expect(saved[0].type).toBe('application/json');
  expect(JSON.parse(saved[0].body)).toEqual({
    custom: 1,
  });
  // the download stays as a backup
  await expect(
    page.getByRole('button', { name: 'Download lumen-config.json' })
  ).toBeVisible();
});

test('admin settings page explains a folder it can’t write', async ({
  page,
}) => {
  await fixtures(page, { permissions: 2 });
  await page.route('**/lumen/config', (route) =>
    route.fulfill({
      json: { canSave: false, folder: 'readonly', uid: 1000, gid: 1000 },
    })
  );
  await page.goto(testAppPath('/me/lumen'));
  await openSections(page);
  await expect(
    page.getByRole('button', { name: 'Download lumen-config.json' })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Save for everyone' })
  ).toBeDisabled();
  await expect(
    page.getByText(
      testMount
        ? 'SeerrNG runs as UID 1000 and GID 1000.'
        : /give its host folder to UID:GID 1000:1000/
    )
  ).toBeVisible();
});

test('downloads that have started show even when far down the history', async ({
  page,
}) => {
  await fixtures(page, { permissions: 2 });
  await requestRoutes(page);
  const download = (sizeLeft: number) => ({
    ...waitingRequest,
    status: 2,
    requestedBy: { id: 1, displayName: 'fam' },
    media: {
      ...waitingRequest.media,
      status: 3,
      downloadStatus: [{ size: 100, sizeLeft, timeLeft: '00:03:00' }],
    },
  });
  // newest requests: one queued download; the running one is only in the in-progress list
  await page.route('**/api/v1/request?*', (route) => {
    const q = new URL(route.request().url()).searchParams;
    const filter = q.get('filter');
    const results =
      filter === 'processing'
        ? [
            { ...download(100), id: 80 },
            { ...download(40), id: 81 },
          ]
        : filter === 'all'
          ? [{ ...download(100), id: 80 }]
          : [];
    return route.fulfill({ json: { pageInfo: { pages: 1 }, results } });
  });
  await page.goto(testAppPath('/requests?tab=active'));
  await expect(page.locator('.rq')).toHaveCount(2);
  await expect(page.locator('.rq').getByText('Downloading 60%')).toBeVisible();
  await expect(page.locator('.rq').getByText('Queued')).toBeVisible();
  await page.getByRole('button', { name: /Everyone/ }).click();
  await expect(page.locator('.rq')).toHaveCount(2);
  await expect(page.locator('.rq').first()).toContainText('Downloading 60%');
  await expect(page.locator('.rq').nth(1)).toContainText('Queued');
});

// ---- admin request actions: change, approve with options, retry, remove ----
async function adminActionRoutes(page: Page, list: unknown[]) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  await page.route('**/api/v1/request?*', (route) => {
    const q = new URL(route.request().url()).searchParams;
    const mine = q.has('requestedBy');
    const results = !mine && q.get('filter') === 'pending' ? list : [];
    return route.fulfill({ json: { pageInfo: { pages: 1 }, results } });
  });
  await page.route(/\/api\/v1\/request\/7\d(\/|$)/, (route) => {
    const req = route.request();
    calls.push({
      method: req.method(),
      path: new URL(req.url()).pathname.slice(7),
      body: req.postDataJSON?.() ?? null,
    });
    return route.fulfill(
      req.method() === 'DELETE' ? { status: 204, body: '' } : { json: {} }
    );
  });
  await page.route('**/api/v1/user?*', (route) =>
    route.fulfill({
      json: {
        results: [
          { id: 1, displayName: 'fam' },
          { id: 5, displayName: 'Sam' },
        ],
      },
    })
  );
  return calls;
}

test('admins change a waiting request, then approve it', async ({ page }) => {
  await fixtures(page, { permissions: 2 });
  await requestRoutes(page);
  const calls = await adminActionRoutes(page, [waitingRequest]);
  await page.goto(testAppPath('/requests?tab=everyone'));
  const row = page.locator('.rq', { hasText: 'Only In 4K' });
  await row.getByRole('button', { name: 'Change' }).click();
  const sheet = page.getByRole('dialog', {
    name: 'Change request for Only In 4K',
  });
  await expect(sheet.getByLabel('Request as')).toHaveValue('5');
  await sheet.getByLabel('Server').selectOption('1');
  await sheet.getByLabel('Folder').selectOption('/movies-kids');
  await sheet.getByRole('button', { name: 'Approve' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByText('Request approved')).toBeVisible();
  expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
    'PUT /request/77',
    'POST /request/77/approve',
  ]);
  expect(calls[0].body).toMatchObject({
    mediaType: 'movie',
    serverId: 1,
    rootFolder: '/movies-kids',
    userId: 5,
  });
});

test('changing a series request picks its seasons', async ({ page }, info) => {
  await fixtures(page, { permissions: 2 });
  await requestRoutes(page);
  const series = {
    ...waitingRequest,
    id: 79,
    type: 'tv',
    seasons: [
      { seasonNumber: 1, episodeNumbers: [2, 5] },
      { seasonNumber: 2, status: 3 },
    ],
    media: { mediaType: 'tv', tmdbId: 400, status: 2 },
  };
  const calls = await adminActionRoutes(page, [series]);
  await page.route('**/api/v1/tv/400', (route) =>
    route.fulfill({
      json: {
        id: 400,
        name: 'Long Show',
        seasons: [
          { seasonNumber: 0, name: 'Specials', episodeCount: 3 },
          { seasonNumber: 1, name: 'Season 1', episodeCount: 8 },
          { seasonNumber: 2, name: 'Season 2', episodeCount: 8 },
        ],
      },
    })
  );
  await page.route('**/api/v1/service/sonarr', (route) =>
    route.fulfill({
      json: [{ id: 0, name: 'Sonarr', is4k: false, isDefault: true }],
    })
  );
  await page.route('**/api/v1/service/sonarr/0', (route) =>
    route.fulfill({
      json: {
        profiles: [{ id: 1, name: 'HD' }],
        rootFolders: [{ id: 1, path: '/tv' }],
        server: { activeProfileId: 1, activeDirectory: '/tv' },
      },
    })
  );
  await page.goto(testAppPath('/requests?tab=everyone'));
  await page
    .locator('.rq', { hasText: 'Long Show' })
    .getByRole('button', { name: 'Change' })
    .click();
  const sheet = page.getByRole('dialog', {
    name: 'Change request for Long Show',
  });
  const seasons = sheet.getByRole('group', { name: 'Seasons' });
  await expect(seasons.getByRole('checkbox')).toHaveCount(2); // no Specials
  await expect(
    seasons.getByRole('checkbox', { name: /Season 1/ })
  ).toHaveAttribute('aria-checked', 'true');
  await expect(
    seasons.getByRole('checkbox', { name: /Season 1/ })
  ).toContainText('2 requested episodes');
  const season2 = seasons.getByRole('checkbox', { name: /Season 2/ });
  await expect(season2).toHaveAttribute('aria-checked', 'false');
  await settleVisuals(page);
  await page.screenshot({ path: info.outputPath('edit-series-episodes.png') });
  await season2.click();
  await expect(sheet.getByLabel('Folder')).toBeVisible();
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toHaveCount(0);
  expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
    'PUT /request/79',
  ]);
  expect(calls[0].body).toMatchObject({
    mediaType: 'tv',
    seasons: [1, 2],
    seasonRequests: [
      { seasonNumber: 1, episodeNumbers: [2, 5] },
      { seasonNumber: 2 },
    ],
  });
});

test('series request editor labels follow the saved locale', async ({
  page,
}, info) => {
  await fixtures(page, { permissions: 2 });
  await requestRoutes(page);
  const series = {
    ...waitingRequest,
    id: 79,
    type: 'tv',
    seasons: [{ seasonNumber: 1, episodeNumbers: [2, 5] }],
    media: { mediaType: 'tv', tmdbId: 400, status: 2 },
  };
  await adminActionRoutes(page, [series]);
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { locale: 'fr' } })
  );
  await page.route('**/api/v1/tv/400', (route) =>
    route.fulfill({
      json: {
        id: 400,
        name: 'Long Show',
        seasons: [{ seasonNumber: 1, name: 'Season 1', episodeCount: 8 }],
      },
    })
  );
  await page.route('**/api/v1/service/sonarr', (route) =>
    route.fulfill({
      json: [{ id: 0, name: 'Sonarr', is4k: false, isDefault: true }],
    })
  );
  await page.route('**/api/v1/service/sonarr/0', (route) =>
    route.fulfill({
      json: {
        profiles: [{ id: 1, name: 'HD' }],
        rootFolders: [{ id: 1, path: '/tv' }],
        server: { activeProfileId: 1, activeDirectory: '/tv' },
      },
    })
  );
  await page.goto(testAppPath('/requests?tab=everyone'));
  await page
    .locator('.rq', { hasText: 'Long Show' })
    .getByRole('button', { name: 'Modifier' })
    .click();
  const copy = requestEditBaseline
    ? {
        title: 'Change request for Long Show',
        group: 'Seasons',
        requested: '2 requested episodes',
        approve: 'Approve',
        save: 'Save',
        cancel: 'Cancel',
      }
    : {
        title: 'Modifier la demande pour Long Show',
        group: 'Saisons',
        requested: '2 épisodes demandés',
        approve: 'Approuver',
        save: 'Enregistrer',
        cancel: 'Annuler',
      };
  const sheet = page.getByRole('dialog', { name: copy.title });
  const seasons = sheet.getByRole('group', { name: copy.group });
  await expect(seasons.getByRole('checkbox')).toHaveCount(1);
  await expect(seasons.getByRole('checkbox')).toContainText(copy.requested);
  await expect(sheet.getByRole('button', { name: copy.approve })).toBeVisible();
  await expect(sheet.getByRole('button', { name: copy.save })).toBeVisible();
  await expect(sheet.getByRole('button', { name: copy.cancel })).toBeVisible();
  await settleVisuals(page);
  const captureDir = process.env.LUMEN_REQUEST_EDIT_CAPTURE_DIR;
  if (captureDir && ['desktop', 'iphone'].includes(info.project.name))
    await sheet.screenshot({
      path: `${captureDir}/${requestEditBaseline ? 'baseline' : 'candidate'}-${info.project.name}.png`,
      animations: 'disabled',
    });
});

test('failed requests can be retried, and Remove asks in a dialog', async ({
  page,
}) => {
  await fixtures(page, { permissions: 2 });
  await requestRoutes(page);
  const failed = { ...waitingRequest, id: 78, status: 4 };
  const calls = await adminActionRoutes(page, [failed]);
  await page.goto(testAppPath('/requests?tab=everyone'));
  const row = page.locator('.rq', { hasText: 'Only In 4K' });
  await expect(row.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await row.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('Request sent again')).toBeVisible();
  await row.getByRole('button', { name: 'Remove' }).click();
  const ask = page.getByRole('alertdialog');
  await expect(ask).toBeVisible();
  expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
  // dismissing sends nothing
  await ask.getByRole('button', { name: 'Keep it' }).click();
  await expect(ask).toHaveCount(0);
  expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
  await row.getByRole('button', { name: 'Remove' }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Remove request' })
    .click();
  await expect(page.getByText('Request removed')).toBeVisible();
  expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
    'POST /request/78/retry',
    'DELETE /request/78',
  ]);
});

test('admins upload a logo, and only the logo is saved straight away', async ({
  page,
}) => {
  await fixtures(page, {
    permissions: 2,
    config: { custom: 1, branding: { name: 'Movie Night' } },
  });
  const puts: { path: string; body: string; type: string }[] = [];
  let experiencePuts = 0;
  await page.route('**/lumen/experience', (route) => {
    const req = route.request();
    if (req.method() === 'PUT') {
      experiencePuts += 1;
      return route.fulfill({ json: JSON.parse(req.postData() || '{}') });
    }
    return route.fulfill({
      json: { profiles: [], defaultProfileId: '', assignments: {} },
    });
  });
  await page.route('**/lumen/config', (route) => {
    const req = route.request();
    if (req.method() !== 'PUT')
      return route.fulfill({ json: { canSave: true, folder: 'ok' } });
    puts.push({ path: 'config', body: req.postData() || '', type: '' });
    return route.fulfill({ json: { saved: true } });
  });
  await page.route('**/lumen/branding/*', (route) => {
    const req = route.request();
    puts.push({
      path: new URL(req.url()).pathname,
      body: String(req.postDataBuffer()?.length || 0),
      type: req.headers()['content-type'] || '',
    });
    return route.fulfill({ json: { url: '/branding/logo-123.png' } });
  });
  await page.goto(testAppPath('/me/lumen'));
  await openSections(page);
  // an unsaved change elsewhere must not be saved by the upload
  await page
    .locator('.exp-profile-card')
    .first()
    .getByRole('button', { name: 'Edit', exact: true })
    .click();
  await page.getByRole('tab', { name: 'Settings' }).click();
  const row = page.locator('.exp-toggle-row', {
    hasText: 'Show books and audiobooks',
  });
  await row.getByRole('button', { name: 'Hidden', exact: true }).click();
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );
  await page
    .getByLabel('Upload logo')
    .setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: png });
  await expect(
    page.getByText('Logo uploaded and saved for everyone.')
  ).toBeVisible();
  expect(experiencePuts).toBe(0);
  expect(puts.map((p) => p.path)).toEqual([
    testMount ? '/api/v1/lumen/branding/logo' : '/lumen/branding/logo',
    'config',
  ]);
  expect(puts[0].type).toBe('image/png');
  expect(JSON.parse(puts[1].body)).toEqual({
    custom: 1,
    branding: { name: 'Movie Night', logo: '/branding/logo-123.png' },
  });
  await expect(page.getByLabel('Logo address')).toHaveValue(
    '/branding/logo-123.png'
  );
  // the page still holds the unsaved change for Save
  await expect(
    row.getByRole('button', { name: 'Hidden', exact: true })
  ).toHaveAttribute('aria-pressed', 'true');
});

test('no upload buttons when the server can’t keep files', async ({ page }) => {
  await fixtures(page, { permissions: 2 });
  await page.route('**/lumen/config', (route) =>
    route.fulfill({ json: { canSave: false, folder: 'missing' } })
  );
  await page.goto(testAppPath('/me/lumen'));
  await openSections(page);
  await expect(page.getByLabel('Logo address')).toBeVisible();
  await expect(page.getByLabel('Upload logo')).toHaveCount(0);
  await expect(page.getByLabel('Upload tab icon')).toHaveCount(0);
});

test('admins rename the media server everywhere', async ({ page }) => {
  await fixtures(page, { config: { mediaServerName: 'Tatsuflix' } });
  await page.goto(testAppPath('/movies'));
  await expect(
    page.getByRole('button', { name: 'On Tatsuflix', exact: true })
  ).toBeVisible();
  await expect(page.getByText(/Jellyfin/)).toHaveCount(0);
});

for (const [shape, radius, width] of [
  ['rounded', '9px', 72],
  ['circle', '50%', 72],
  ['raw', '0px', null],
] as const)
  test(`logo shape "${shape}" frames the sign-in logo correctly`, async ({
    page,
  }) => {
    await fixtures(page, {
      signedIn: false,
      config: {
        branding: {
          name: 'Requests',
          logo: '/branding/wide.svg',
          ...(shape === 'rounded' ? {} : { logoShape: shape }),
        },
      },
    });
    await page.route('**/branding/wide.svg', (route) =>
      route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><rect width="120" height="40" fill="#0af"/></svg>',
      })
    );
    await page.goto(testAppPath('/'));
    const logo = page.locator('.login-card .brand img.mark');
    await expect(logo).toBeVisible();
    const look = await logo.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        radius: cs.borderTopLeftRadius,
        bg: cs.backgroundColor,
        width: el.getBoundingClientRect().width,
      };
    });
    // the sign-in card's accent square must not show behind a custom logo
    expect(look.bg).toBe('rgba(0, 0, 0, 0)');
    if (shape === 'circle') expect(look.radius).not.toBe('9px');
    else expect(look.radius).toBe(radius);
    if (width) expect(Math.round(look.width)).toBe(width);
    else expect(look.width).toBeGreaterThan(60); // a wide logo keeps its width
  });

test('admin page picks the logo shape with a live preview', async ({
  page,
}) => {
  await fixtures(page, {
    permissions: 2,
    config: { branding: { name: 'Requests', logo: '/branding/logo.png' } },
  });
  await page.goto(testAppPath('/me/lumen'));
  await openSections(page);
  const preview = page.getByLabel('Logo preview').locator('img');
  await expect(preview).toHaveClass(/mark-rounded/);
  const shapes = page.getByRole('group', { name: 'Logo shape' });
  await expect(
    shapes.getByRole('button', { name: 'Rounded square' })
  ).toHaveAttribute('aria-pressed', 'true');
  await shapes.getByRole('button', { name: 'As uploaded' }).click();
  await expect(preview).toHaveClass(/mark-raw/);
  await shapes.getByRole('button', { name: 'Circle' }).click();
  await expect(preview).toHaveClass(/mark-circle/);
  await page.getByPlaceholder('Jellyfin').fill('Tatsuflix');
  const json = JSON.parse(
    await page.locator('textarea[aria-label="lumen-config.json"]').inputValue()
  );
  expect(json).toMatchObject({
    branding: { logoShape: 'circle' },
    mediaServerName: 'Tatsuflix',
  });
  // back to the default: nothing written
  await shapes.getByRole('button', { name: 'Rounded square' }).click();
  expect(
    JSON.parse(
      await page
        .locator('textarea[aria-label="lumen-config.json"]')
        .inputValue()
    ).branding
  ).toEqual({ name: 'Requests', logo: '/branding/logo.png' });
});

test('Everyone shows more on request and filters by status', async ({
  page,
}) => {
  await fixtures(page, { permissions: 2 });
  await requestRoutes(page);
  await page.route(/\/api\/v1\/request\/status\/users(?:\?|$)/, (route) =>
    route.fulfill({
      json: {
        results: [{ id: 5, displayName: 'Sam' }],
        pageInfo: { page: 1, pages: 1, results: 1 },
      },
    })
  );
  const asked: string[] = [];
  const many = Array.from({ length: 45 }, (_, i) => ({
    ...waitingRequest,
    id: 100 + i,
    status: 2,
    createdAt: `2026-11-0${(i % 9) + 1}T10:00:00.000Z`,
  }));
  await page.route('**/api/v1/request?*', (route) => {
    const q = new URL(route.request().url()).searchParams;
    asked.push(`${q.get('filter')}:${q.get('skip')}:${q.get('take')}`);
    if (q.has('requestedBy') || q.get('filter') !== 'all')
      return route.fulfill({
        json: { pageInfo: { pages: 1, results: 0 }, results: [] },
      });
    const skip = Number(q.get('skip'));
    const take = Number(q.get('take'));
    return route.fulfill({
      json: {
        pageInfo: { pages: 1, results: many.length },
        results: many.slice(skip, skip + take),
      },
    });
  });
  await page.goto(testAppPath('/requests?tab=everyone'));
  await expect(page.locator('.rq')).toHaveCount(20);
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(page.locator('.rq')).toHaveCount(40);
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(page.locator('.rq')).toHaveCount(45);
  await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0);
  // filters use SeerrNG's own, with its counts
  const filters = page.getByRole('group', { name: 'Which requests' });
  await expect(filters.getByRole('button', { name: /Waiting/ })).toContainText(
    '1'
  );
  await expect(
    page.getByRole('button', { name: 'Retry Loading Users' })
  ).toHaveCount(0);
  await openDiscoveryFilters(page);
  await expect(page.getByLabel('Requester')).toContainText('Sam');
  if ((page.viewportSize()?.width ?? 1440) < 700) {
    await page.locator('.sheet-scrim').click({ position: { x: 1, y: 1 } });
  }
  const capture = process.env.LUMEN_REQUEST_FILTER_CAPTURE;
  if (capture) {
    await page.screenshot({
      path: `${capture}-${test.info().project.name}.png`,
      fullPage: true,
    });
  }
  await filters.getByRole('button', { name: /Failed/ }).click();
  await expect(page).toHaveURL(/show=failed/);
  await expect(page.getByText('Nothing here')).toBeVisible();
  // pages of at most 15 keep SeerrNG's per-response availability check complete
  expect(asked).toContain('failed:0:15');
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(test.info().project.use.viewport?.width ?? 1440);
});

test('a temporary configured game probe failure keeps that platform and Retry reachable', async ({
  page,
}, info) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'SeerrNG',
        enabledMediaCategories: { game: true, retro: true, modern: true },
        softwareEnabled: false,
        romarrEnabled: true,
        mediaServerType: 2,
        localLogin: true,
      },
    })
  );
  let failures = 0;
  await page.route('**/api/v1/request/software/catalog/**', (route) => {
    const url = new URL(route.request().url());
    const category = url.searchParams.get('category');
    if (category === 'game')
      return route.fulfill({
        status: 503,
        json: { error: 'QuestarrNG is not configured.' },
      });
    if (
      category === 'modern' &&
      (url.searchParams.get('limit') === '1' || failures++ === 0)
    )
      return route.fulfill({
        status: 503,
        json: { error: 'Temporary provider failure.' },
      });
    return route.fulfill({
      json: {
        results:
          url.searchParams.get('limit') === '1'
            ? []
            : [
                {
                  id: '77',
                  catalogProvider: 'igdb',
                  catalogId: '77',
                  title: `Recovered ${category} console game`,
                  summary: '',
                  coverUrl: '',
                  releaseDate: '2026-01-01',
                  platforms: [],
                  genres: [],
                },
              ],
        nextCursor: null,
      },
    });
  });
  await page.addInitScript(() =>
    sessionStorage.setItem(
      'lumen-probes:1',
      JSON.stringify({
        '/request/software/catalog/popular?category=modern&limit=1': [
          false,
          Date.now(),
        ],
      })
    )
  );
  await page.goto(testAppPath('/games'));
  const platform = page.getByRole('group', { name: 'Platform' });
  await platform.getByRole('button', { name: 'Modern consoles' }).click();
  const retry = page.getByRole('button', { name: 'Retry', exact: true });
  await expect(retry).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(1);
  await expect(page.getByRole('alert')).toContainText('Couldn’t load games');
  await expect(page.getByRole('alert')).toContainText(
    'Temporary provider failure.'
  );
  await expect(
    page.getByText('Couldn’t load more.', { exact: false })
  ).toHaveCount(0);
  await page.screenshot({
    path: info.outputPath('temporary-platform-error.png'),
    animations: 'disabled',
  });
  await retry.click();
  await expect(
    page.getByRole('link', {
      name: 'Recovered modern console game',
      exact: true,
    })
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath('recovered-platform.png'),
    animations: 'disabled',
  });
});

test('configured game services still hide a platform explicitly denied by the API', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'SeerrNG',
        enabledMediaCategories: { game: true, retro: true, modern: true },
        softwareEnabled: false,
        romarrEnabled: true,
        mediaServerType: 2,
        localLogin: true,
      },
    })
  );
  const loaded: string[] = [];
  await page.route('**/api/v1/request/software/catalog/**', (route) => {
    const url = new URL(route.request().url());
    const category = url.searchParams.get('category');
    if (url.searchParams.get('limit') !== '1') loaded.push(category || '');
    if (category === 'retro')
      return route.fulfill({ status: 403, json: { error: 'Access denied.' } });
    if (category === 'game')
      return route.fulfill({
        status: 503,
        json: { error: 'QuestarrNG is not configured.' },
      });
    return route.fulfill({
      json: {
        results:
          url.searchParams.get('limit') === '1'
            ? []
            : [
                {
                  id: '78',
                  catalogProvider: 'igdb',
                  catalogId: '78',
                  title: 'Allowed modern console game',
                  summary: '',
                  coverUrl: '',
                  releaseDate: '2026-01-01',
                  platforms: [],
                  genres: [],
                },
              ],
        nextCursor: null,
      },
    });
  });
  await page.goto(testAppPath('/games'));
  await expect(
    page.getByRole('link', {
      name: 'Allowed modern console game',
      exact: true,
    })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Retro consoles', exact: true })
  ).toHaveCount(0);
  expect(loaded).not.toContain('retro');
  expect(loaded).not.toContain('game');
});

test('a later game-page failure retains loaded games and retries only that page', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'SeerrNG',
        enabledMediaCategories: { game: true },
        softwareEnabled: true,
        romarrEnabled: false,
        mediaServerType: 2,
        localLogin: true,
      },
    })
  );
  let later = 0;
  await page.route('**/api/v1/request/software/catalog/**', (route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('limit') === '1')
      return route.fulfill({ json: { results: [] } });
    const next = url.searchParams.get('offset') === '24';
    if (next && later++ === 0)
      return route.fulfill({
        status: 503,
        json: { error: 'Temporary later-page failure.' },
      });
    return route.fulfill({
      json: {
        results: [
          {
            id: next ? '82' : '81',
            catalogProvider: 'igdb',
            catalogId: next ? '82' : '81',
            title: next ? 'Recovered later game' : 'Retained first game',
            summary: '',
            coverUrl: '',
            releaseDate: '2026-01-01',
            platforms: [],
            genres: [],
          },
        ],
        nextOffset: next ? null : 24,
      },
    });
  });
  await page.goto(testAppPath('/games'));
  await expect(
    page.getByRole('link', { name: 'Retained first game', exact: true })
  ).toBeVisible();
  const error = page.getByRole('alert');
  await expect(error).toHaveCount(1);
  await expect(error).toContainText('Couldn’t load more.');
  await error.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(
    page.getByRole('link', { name: 'Recovered later game', exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Retained first game', exact: true })
  ).toBeVisible();
});

test('game capability denials expire during in-app navigation after the documented cache interval', async ({
  page,
}) => {
  await page.clock.install();
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'SeerrNG',
        enabledMediaCategories: { game: true, retro: true, modern: true },
        softwareEnabled: false,
        romarrEnabled: true,
        mediaServerType: 2,
        localLogin: true,
      },
    })
  );
  let modernAllowed = false,
    modernProbes = 0;
  await page.route('**/api/v1/request/software/catalog/**', (route) => {
    const url = new URL(route.request().url());
    const category = url.searchParams.get('category');
    if (category === 'modern' && url.searchParams.get('limit') === '1')
      modernProbes++;
    if (category === 'modern' && !modernAllowed)
      return route.fulfill({ status: 403, json: { error: 'Access denied.' } });
    return route.fulfill({
      json: {
        results:
          url.searchParams.get('limit') === '1'
            ? []
            : [
                {
                  id: '83',
                  catalogProvider: 'igdb',
                  catalogId: '83',
                  title: `Now available ${category}`,
                  summary: '',
                  coverUrl: '',
                  releaseDate: '2026-01-01',
                  platforms: [],
                  genres: [],
                },
              ],
        nextCursor: null,
      },
    });
  });
  await page.goto(testAppPath('/games'));
  await expect(
    page.getByRole('link', { name: 'Now available retro', exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Modern consoles', exact: true })
  ).toHaveCount(0);
  modernAllowed = true;
  await page.clock.fastForward(600001);
  if ((page.viewportSize()?.width ?? 0) < 1040) {
    await page
      .locator('.tabbar')
      .getByRole('link', { name: 'Discover', exact: true })
      .click();
    await page.getByRole('button', { name: 'More navigation' }).click();
  } else {
    await page.getByRole('link', { name: 'SeerrNG home' }).click();
  }
  const gamesGroup = page
    .locator('.side details.nav-group')
    .filter({ hasText: 'Games' });
  await gamesGroup.locator('summary').click();
  await page.getByRole('link', { name: 'Browse Games', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Modern consoles', exact: true })
  ).toBeVisible();
  expect(modernProbes).toBeGreaterThanOrEqual(2);
});

for (const permissions of [-1, 2.5, '2']) {
  test(`malformed permission mask ${permissions} fails closed for requests`, async ({
    page,
  }) => {
    const { posts } = await fixtures(page, {
      permissions: permissions as number,
    });
    await with4k(page);
    await page.goto(testAppPath('/movies'));
    const poster = page.locator('.poster', { hasText: 'Fresh Pick' });
    await expect(poster).toBeVisible();
    await expect(poster.getByRole('button', { name: /^Request/ })).toHaveCount(
      0
    );
    expect(posts.filter((p) => p.path === '/request')).toHaveLength(0);
  });
}

test('4K poster feedback names the requested tier', async ({ page }, info) => {
  const { posts } = await fixtures(page, { permissions: 32 | 1024 });
  await with4k(page);
  await page.goto(testAppPath('/movies'));
  await quickRequest(page, 'Fresh Pick');
  const sheet = page.getByRole('dialog');
  await sheet
    .getByRole('group', { name: 'Quality' })
    .getByRole('button', { name: '4K' })
    .click();
  await sheet.getByRole('button', { name: 'Request in 4K' }).click();
  await expect(sheet).toHaveCount(0);
  expect(posts.filter((p) => p.path === '/request')).toHaveLength(1);
  await expect(
    page
      .locator('.poster', { hasText: 'Fresh Pick' })
      .getByRole('img', { name: '4K: Requested' })
  ).toHaveCount(1);
  await page.screenshot({
    path: info.outputPath('4k-poster-feedback.png'),
    fullPage: true,
  });
});

test('HD controls reset after a 4K advanced request becomes pending', async ({
  page,
}, info) => {
  const { posts } = await fixtures(page);
  await with4k(page);
  let pending = false;
  await page.route('**/api/v1/movie/302', (r) =>
    r.fulfill({
      json: {
        ...details301,
        id: 302,
        title: 'Fresh Pick',
        mediaInfo: pending ? { id: 2, status: 1, status4k: 2 } : undefined,
      },
    })
  );
  await page.route('**/api/v1/movie/302/recommendations', (r) =>
    r.fulfill({ json: paged([]) })
  );
  await page.route('**/api/v1/service/radarr/2', (r) =>
    r.fulfill({
      json: {
        profiles: [{ id: 44, name: 'UHD only' }],
        rootFolders: [{ id: 4, path: '/uhd' }],
        server: { activeProfileId: 44, activeDirectory: '/uhd' },
      },
    })
  );
  await page.goto(testAppPath('/movie/302'));
  const request = page.getByRole('button', { name: 'Request', exact: true });
  const sheet = page.getByRole('alertdialog', { name: 'Request Fresh Pick' });
  await request.click();
  await sheet.getByLabel('Server').selectOption('2');
  await expect(sheet.getByLabel('Folder')).toHaveValue('/uhd');
  pending = true;
  await sheet.getByRole('button', { name: 'Request', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Request 4K' })).toHaveCount(0);
  await request.click();
  await expect(page.getByLabel('Server')).toHaveValue('0');
  await expect(page.getByLabel('Folder')).toHaveValue('/movies');
  await page.screenshot({
    path: info.outputPath('hd-selection-after-4k.png'),
    fullPage: true,
  });
  await sheet.getByRole('button', { name: 'Request', exact: true }).click();
  await expect
    .poll(() => posts.filter((p) => p.path === '/request').length)
    .toBe(2);
  const bodies = posts.filter((p) => p.path === '/request').map((p) => p.body);
  expect(bodies[0]).toMatchObject({
    is4k: true,
    serverId: 2,
    requesterSelectedOptions: { profile: false, rootFolder: false },
  });
  expect(bodies[1]).toMatchObject({
    is4k: false,
    serverId: 0,
    requesterSelectedOptions: { profile: false, rootFolder: false },
  });
  for (const body of bodies) {
    expect(body).not.toHaveProperty('profileId');
    expect(body).not.toHaveProperty('rootFolder');
  }
  await page.screenshot({
    path: info.outputPath('hd-after-4k.png'),
    fullPage: true,
  });
});

test('4K series selection uses 4K season ownership even when every HD season is available', async ({
  page,
}, info) => {
  let ready = false;
  let detailReads = 0;
  await page.clock.install();
  const { posts } = await fixtures(page);
  await page.route('**/api/v1/settings/public', (r) =>
    r.fulfill({
      json: {
        mediaServerType: 2,
        enabledMediaCategories: {},
        series4kEnabled: true,
        partialRequestsEnabled: true,
      },
    })
  );
  await page.route('**/api/v1/tv/400', (r) => {
    detailReads++;
    return r.fulfill({
      json: {
        id: 400,
        name: 'Tiered Show',
        genres: [],
        seasons: [
          // aired seasons: whole-series defaults leave unaired ones unticked
          {
            seasonNumber: 1,
            name: 'Season 1',
            episodeCount: 8,
            airDate: '2020-01-01',
          },
          {
            seasonNumber: 2,
            name: 'Season 2',
            episodeCount: 8,
            airDate: '2021-01-01',
          },
        ],
        mediaInfo: {
          id: 44,
          status: 5,
          status4k: 4,
          seasons: [
            { seasonNumber: 1, status: 5, status4k: ready ? 5 : 3 },
            { seasonNumber: 2, status: 5, status4k: 1 },
          ],
        },
      },
    });
  });
  await page.route('**/api/v1/tv/400/recommendations', (r) =>
    r.fulfill({ json: paged([]) })
  );
  await page.route('**/api/v1/service/sonarr', (r) =>
    r.fulfill({
      json: [
        { id: 0, name: 'Sonarr HD', is4k: false, isDefault: true },
        { id: 2, name: 'Sonarr UHD', is4k: true, isDefault: true },
      ],
    })
  );
  await page.route('**/api/v1/service/sonarr/*', (r) =>
    r.fulfill({
      json: {
        profiles: [{ id: 22, name: 'UHD' }],
        rootFolders: [{ id: 1, path: '/tv4k' }],
        server: { activeProfileId: 22, activeDirectory: '/tv4k' },
      },
    })
  );
  await page.goto(testAppPath('/tv/400?quality=4k&source=request#season-2'));
  const quality = page.getByRole('group', { name: 'Quality' });
  await expect(quality.getByRole('button', { name: '4K' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(page.locator('#season-2')).toBeInViewport();
  ready = true;
  await page.clock.fastForward(30_100);
  await expect.poll(() => detailReads).toBe(2);
  await quality.getByRole('button', { name: '1080p' }).click();
  await expect(page).toHaveURL(testAppPath('/tv/400?source=request#season-2'));
  await quality.getByRole('button', { name: '4K' }).click();
  await expect(page).toHaveURL(
    testAppPath('/tv/400?source=request&quality=4k#season-2')
  );
  // phones and tablets show request options once a season is picked
  const narrow = (page.viewportSize()?.width ?? 0) < 1040;
  if (narrow) await page.locator('#season-2').click();
  await page.getByText('Advanced Request Options').click();
  await expect(page.getByLabel('Server')).toHaveValue('2');
  await expect(page.getByLabel('Folder')).toHaveValue('/tv4k');
  if (narrow) await page.locator('#season-2').click();
  await page.screenshot({
    path: info.outputPath('4k-season-selection.png'),
    fullPage: true,
  });
  await page
    .getByRole('button', {
      name: 'Request 1 missing season in 4K',
      exact: true,
    })
    .click();
  const sheet = page.getByRole('alertdialog');
  await expect(sheet.getByLabel('Server')).toHaveValue('2');
  await expect(sheet.getByLabel('Folder')).toHaveValue('/tv4k');
  expect(posts.filter((p) => p.path === '/request')).toHaveLength(0);
  // With no TVDB identity and no queue settings endpoint, the ordinary
  // 4K request is still valid and must not acquire an episode override.
  await expect(
    sheet.getByText('Episode Queue requires a TVDB match.')
  ).toBeVisible();
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('unmatched-4k.png'),
  });
  await sheet.getByRole('button', { name: 'Request', exact: true }).click();
  await expect
    .poll(() => posts.filter((p) => p.path === '/request').length)
    .toBe(1);
  expect(posts.find((p) => p.path === '/request')?.body).toMatchObject({
    mediaType: 'tv',
    mediaId: 400,
    is4k: true,
    seasons: [2],
    serverId: 2,
  });
  const request = posts.find((p) => p.path === '/request')?.body;
  expect(request).not.toHaveProperty('watchAheadEpisodeCount');
  expect(request).not.toHaveProperty('seasonRequests');
  await page.screenshot({
    path: info.outputPath('4k-seasons.png'),
    fullPage: true,
  });
});

test('a configured full SeerrNG address explicitly selects the native interface', async ({
  page,
}) => {
  await fixtures(page, {
    config: { seerrPublicUrl: 'https://seerr.example.com/?source=lumen' },
  });
  await page.goto(testAppPath('/no-such-page'));
  await expect(
    page.getByRole('link', { name: 'open full SeerrNG' })
  ).toHaveAttribute(
    'href',
    'https://seerr.example.com/?source=lumen&interface=classic'
  );
});

test('unsafe full-interface URLs fall back to the same-origin native entry', async ({
  page,
}) => {
  await fixtures(page, { config: { seerrPublicUrl: 'javascript:alert(1)' } });
  await page.goto(testAppPath('/no-such-page'));
  await expect(
    page.getByRole('link', { name: 'open full SeerrNG' })
  ).toHaveAttribute('href', '/seerrng');
});

test('a page of posters asks for the server settings once, not once per poster', async ({
  page,
}) => {
  // SeerrNG allows each address 600 calls a minute, and behind a tunnel a household shares it
  await fixtures(page);
  const shows = Array.from({ length: 40 }, (_, i) => ({
    id: 500 + i,
    name: `Show ${i}`,
    mediaType: 'tv',
    firstAirDate: '2020-01-01',
    posterPath: `/s${i}.png`,
  }));
  await page.route('**/api/v1/discover/tv?*', (route) =>
    route.fulfill({ json: paged(shows) })
  );
  const asked: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/api/v1/')) asked.push(u.pathname.slice(7));
  });
  await page.goto(testAppPath('/series'));
  await expect(page.locator('.poster', { hasText: 'Show 39' })).toHaveCount(1);
  await page.waitForTimeout(500);
  const settingsCalls = () =>
    asked.filter((p) => p === '/settings/public').length;
  expect(settingsCalls()).toBeLessThanOrEqual(2);
  // moving to another list right away reuses the answer
  const before = settingsCalls();
  const moviesPath = testAppPath('/movies');
  await page.evaluate((path) => {
    history.pushState({}, '', path);
    dispatchEvent(new PopStateEvent('popstate'));
  }, moviesPath);
  await expect(
    page.getByRole('heading', { name: 'Movies', level: 1 })
  ).toBeVisible();
  await page.waitForTimeout(500);
  expect(settingsCalls() - before).toBeLessThanOrEqual(1);
});

test('the request sheet still requests when no Radarr server is set up', async ({
  page,
}) => {
  const { posts, errors } = await fixtures(page);
  await page.route('**/api/v1/service/radarr', (route) =>
    route.fulfill({ json: [] })
  );
  await page.goto(testAppPath('/movies'));
  await quickRequest(page, 'Fresh Pick');
  const sheet = page.getByRole('dialog', { name: 'Request Fresh Pick' });
  await expect(sheet.getByText('No Radarr server to choose')).toBeVisible();
  const send = sheet.getByRole('button', { name: 'Request', exact: true });
  await expect(send).toBeEnabled();
  await send.click();
  await expect(sheet).toHaveCount(0);
  expect(posts.filter((p) => p.path === '/request')).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('storage recovery keeps the draft and enables visible Save and Upload controls', async ({
  page,
}) => {
  await fixtures(page, { permissions: 2 });
  let writable = false;
  await page.route('**/lumen/config', (route) =>
    route.fulfill({
      json: {
        canSave: writable,
        folder: writable ? 'ok' : 'readonly',
        uid: 1000,
        gid: 1000,
      },
    })
  );
  await page.goto(testAppPath('/me/lumen'));
  await openSections(page);
  const save = page.getByRole('button', {
    name: 'Save for everyone',
    exact: true,
  });
  await expect(save).toBeVisible();
  await expect(save).toBeDisabled();
  await expect(
    page.getByRole('button', { name: 'Upload', exact: true }).first()
  ).toBeDisabled();
  await page
    .getByPlaceholder('SeerrNG', { exact: true })
    .fill('Keep this draft');
  await expect(
    page.getByText(
      testMount ? 'SeerrNG runs as UID 1000 and GID 1000.' : /UID:GID 1000:1000/
    )
  ).toBeVisible();
  writable = true;
  await page.getByRole('button', { name: 'Check storage again' }).click();
  await expect(save).toBeEnabled();
  await expect(page.getByLabel('Upload logo')).toBeEnabled();
  await expect(page.getByPlaceholder('SeerrNG', { exact: true })).toHaveValue(
    'Keep this draft'
  );
});

test('a movie over quota offers approval on its detail page', async ({
  page,
}, info) => {
  const { posts } = await fixtures(page, { permissions: 32 });
  await page.route('**/api/v1/user/1/quota', (route) =>
    route.fulfill({
      json: { movie: { limit: 1, remaining: 0, restricted: true } },
    })
  );
  await page.route('**/api/v1/movie/302', (route) =>
    route.fulfill({ json: { ...movie(302, 'Fresh Pick'), genres: [] } })
  );
  await page.route('**/api/v1/request', (route) => {
    posts.push({ path: '/request', body: route.request().postDataJSON() });
    return route.fulfill({ json: { id: 44, status: 1, quotaException: true } });
  });
  await page.goto(testAppPath('/movie/302'));
  const approval = page.getByRole('button', {
    name: 'Request Approval',
    exact: true,
  });
  await expect(approval).toBeVisible();
  await approval.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('movie-quota-approval.png') });
  await approval.click();
  await expect(
    page.getByText('Approval requested for Fresh Pick')
  ).toBeVisible();
  expect(posts).toEqual([
    {
      path: '/request',
      body: {
        mediaType: 'movie',
        mediaId: 302,
        is4k: false,
        requestQuotaApproval: true,
      },
    },
  ]);
});

test('a poster quota denial offers an explicit approval request', async ({
  page,
}, info) => {
  await fixtures(page, { permissions: 32 });
  const writes: unknown[] = [];
  await page.route('**/api/v1/request', (route) => {
    const body = route.request().postDataJSON();
    writes.push(body);
    return route.fulfill(
      body.requestQuotaApproval
        ? { status: 201, json: { id: 30, quotaException: true } }
        : {
            status: 403,
            json: {
              code: 'REQUEST_QUOTA_EXCEEDED',
              message: 'Movie Quota exceeded.',
            },
          }
    );
  });
  await page.goto(testAppPath('/movies'));
  await quickRequest(page, 'Fresh Pick');
  const sheet = page.getByRole('dialog', { name: 'Request Fresh Pick' });
  const approve = sheet.getByRole('button', { name: 'Request Approval' });
  await expect(approve).toBeVisible();
  expect(writes).toEqual([{ mediaType: 'movie', mediaId: 302 }]);
  await settleVisuals(page);
  await page.screenshot({ path: info.outputPath('poster-quota-approval.png') });
  await approve.click();
  await expect(
    page.getByText('Approval requested for Fresh Pick')
  ).toBeVisible();
  expect(writes).toEqual([
    { mediaType: 'movie', mediaId: 302 },
    { mediaType: 'movie', mediaId: 302, requestQuotaApproval: true },
  ]);
});
