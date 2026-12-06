import { expect, test, type Locator, type Page } from '@playwright/test';
import { foldedDetails } from './detailLayout';
import {
  closeDiscoveryFilters,
  openAlbumMore,
  openDiscoveryFilters,
  openMoreActions,
  openSections,
} from './discoveryFilters';
import { openPhoneSections } from './phoneSections';

const testMount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
const testAppPath = (path: string) =>
  `${testMount}${path.startsWith('./') ? `/${path.slice(2)}` : path}`;
async function expectAppUrl(page: Page, pattern: RegExp) {
  await expect
    .poll(() => {
      const url = new URL(page.url());
      const path = url.pathname.replace(/^\/lumen(?=\/|$)/, '') || '/';
      return pattern.test(`${path}${url.search}${url.hash}`);
    })
    .toBe(true);
}

async function expectAppUrlNot(page: Page, pattern: RegExp) {
  await expect
    .poll(() => {
      const url = new URL(page.url());
      const path = url.pathname.replace(/^\/lumen(?=\/|$)/, '') || '/';
      return pattern.test(`${path}${url.search}${url.hash}`);
    })
    .toBe(false);
}

async function expectAppHref(locator: Locator, pattern: RegExp) {
  await expect
    .poll(async () => {
      const href = await locator.getAttribute('href');
      if (!href) return false;
      const url = new URL(href, 'http://lumen.local');
      const path = url.pathname.replace(/^\/lumen(?=\/|$)/, '') || '/';
      return pattern.test(`${path}${url.search}${url.hash}`);
    })
    .toBe(true);
}

async function expectRoutePath(link: Locator, path: string) {
  const href = await link.getAttribute('href');
  expect(href).not.toBeNull();
  expect(new URL(href!, 'http://lumen.local').pathname).toBe(testAppPath(path));
}

// These fixtures exercise the built frontend's API boundary, not provider credentials.
const movie = {
  posterPath: '/qa-poster.png',
  backdropPath: '/qa-backdrop.png',
  id: 101,
  title: 'The Test Film',
  mediaType: 'movie',
  releaseDate: '2020-01-01',
  overview:
    'A deterministic catalogue title for request and account isolation checks.',
  genres: [{ id: 18, name: 'Drama' }],
  releases: { results: [] },
  credits: { cast: [], crew: [] },
  runtime: 100,
  voteAverage: 7.5,
  voteCount: 1250,
};
const available = {
  id: 10,
  status: 5,
  mediaUrl:
    'https://app.plex.tv/desktop/#!/server/test/details?key=%2Flibrary%2Fmetadata%2F101',
  iOSPlexUrl:
    'plex://preplay/?metadataKey=%2Flibrary%2Fmetadata%2F101&server=test',
};
const paged = (results: unknown[]) => ({
  page: 1,
  totalPages: 1,
  totalResults: results.length,
  results,
});

async function fixtures(page: Page) {
  let user = 'owner';
  let holdFriend = false;
  let release: (() => void) | undefined;
  let pending: Promise<void> | undefined;
  const unknown: string[] = [];
  const errors: string[] = [];
  const requests: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('https://**/*', (route) => route.abort());
  await page.route(/(?:image\.tmdb\.org|\/imageproxy\/tmdb)\//, (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="780" height="440"><rect width="780" height="440" fill="#30405c"/><circle cx="390" cy="220" r="100" fill="#526996"/></svg>',
    })
  );
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/lumen/configuration', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice('/api/v1'.length);
    requests.push(`${request.method()} ${path}`);
    let body: unknown;
    let status = 200;
    if (path === '/request/status')
      return route.fulfill({
        status: 404,
        json: { message: 'Legacy fixture endpoint' },
      });
    if (path === '/auth/me') {
      status = user ? 200 : 401;
      body = user
        ? { id: user === 'owner' ? 1 : 2, displayName: user, permissions: 2 }
        : { message: 'Sign in' };
    } else if (path === '/lumen/configuration') {
      body = {};
    } else if (path === '/lumen/experience/me') {
      // no experience profiles configured: everyone gets Standard
      body = { configured: false };
    } else if (path === '/lumen/experience') {
      body = { profiles: [], defaultProfileId: '', assignments: {} };
    } else if (/^\/user\/\d+\/settings\/main$/.test(path)) {
      body = {};
    } else if (/^\/user\/\d+\/settings\/discover-book-sections$/.test(path)) {
      body = [];
    } else if (path === '/auth/logout') {
      user = '';
      status = 204;
    } else if (path === '/auth/local') {
      user = request.postDataJSON().email.startsWith('owner')
        ? 'owner'
        : 'friend';
      body = {};
    } else if (path === '/settings/discover') body = [];
    else if (path === '/settings/public')
      body = {
        applicationTitle: 'SeerrNG',
        enabledMediaCategories: {},
        booksEnabled: true,
        ebookServiceEnabled: true,
        audiobookServiceEnabled: true,
        movie4kEnabled: false,
      };
    else if (/^\/user\/\d+\/quota$/.test(path)) body = {};
    else if (
      /^\/user\/\d+\/availability-subscriptions\/(movie|tv)\/\d+$/.test(path)
    )
      body = { subscribed: false };
    else if (/^\/user\/\d+\/settings\/episode-queue$/.test(path))
      body = { defaultEpisodeCount: 2 };
    else if (path === '/issue/count') body = { open: 0 };
    else if (path === '/follow/events/count') body = { unseen: 0 };
    else if (path === '/status') body = {};
    else if (/^\/(movie|tv)\/\d+\/similar$/.test(path)) body = paged([]);
    else if (path === '/discover/genreslider/movie')
      body = [{ id: 18, name: 'Drama', backdrops: [] }];
    else if (/^\/discover\/(trending|movies|tv)(\/upcoming)?$/.test(path))
      body = paged(path === '/discover/tv' ? [] : [movie]);
    else if (path === '/discover/books') body = paged([]);
    else if (path === '/media') body = paged([]);
    else if (path === '/live-tv/status')
      body = { configured: false, guideReady: false, canRequest: false };
    else if (path === '/podcast/status') body = { configured: false };
    else if (path === '/blocklist/count') body = { count: 0 };
    else if (
      /^\/blocklist\/(101|202)$/.test(path) &&
      request.method() === 'GET'
    ) {
      status = 404;
      body = { message: 'Title is not blocklisted' };
    } else if (path === '/request/status/users')
      body = { pageInfo: { page: 1, pages: 1 }, results: [] };
    else if (path === '/request')
      body = { pageInfo: { pages: 1, results: 0 }, results: [] };
    else if (path === '/request/count')
      body = { total: 0, pending: 0, approved: 0, processing: 0, available: 0 };
    else if (path === '/movie/101/recommendations') body = paged([]);
    else if (path === '/tv/202/recommendations') body = paged([]);
    else if (path === '/movie/101/ratingscombined')
      body = {
        rt: {
          criticsScore: 0,
          audienceScore: 92,
          url: 'http://ratings.invalid/movie',
        },
        imdb: { criticsScore: 8.2, url: 'https://www.imdb.com/title/tt123' },
        mdblist: { metacriticRating: 77, traktRating: 7.4 },
      };
    else if (path === '/tv/202/ratingscombined')
      body = {
        rt: {
          criticsScore: 81,
          audienceScore: 88,
          url: 'https://www.rottentomatoes.com/tv/test',
        },
        imdb: { criticsScore: 11 },
        mdblist: {
          imdbId: 'tt456',
          imdbRating: 7.9,
          rtRating: 81,
          metacriticRating: 73,
          traktRating: 7.1,
        },
      };
    else if (path === '/tv/202')
      body = {
        ...movie,
        id: 202,
        name: 'The Test Series',
        title: undefined,
        firstAirDate: '2020-01-01',
        status: 'Ended',
        seasons: [
          { id: 1, seasonNumber: 1, episodeCount: 2, name: 'Season 1' },
        ],
        mediaInfo: { ...available, seasons: [{ seasonNumber: 1, status: 5 }] },
      };
    else if (path === '/movie/101') {
      const current = user;
      if (current === 'friend' && holdFriend) await pending;
      body = {
        ...movie,
        mediaInfo: current === 'owner' ? available : { status: 1 },
      };
    } else if (path === '/service/radarr') body = [];
    else if (path === '/service/music')
      body = [
        {
          id: 1,
          name: 'Fixture Music Service',
          isDefault: true,
          backendType: 'lidarr',
          musicQuality: 'flac',
        },
      ];
    else if (path === '/music/discover/recommended')
      body = { recommendations: [], trending: [] };
    else if (path === '/music/discover/playlists') body = { items: [] };
    else if (path === '/music/discover/trending') body = { items: [] };
    else if (path === '/music/discover/genres') body = [];
    else if (path.startsWith('/music/library'))
      body = { items: [], page: 1, pageSize: 36, pages: 0, total: 0 };
    else if (path === '/music/library-overview') body = {};
    else if (path === '/music/activity')
      body = { active: [], queued: [], recent: [], failed: [], queuedTotal: 0 };
    else if (path.startsWith('/music/track-requests'))
      body = { items: [], results: [], requests: [], keys: [] };
    else if (path === '/resolve/capabilities') body = { enabled: true };
    // a series page asks which catalog collections it is in as it opens
    else if (path.startsWith('/collection-catalog/tv/for-series/'))
      body = { collections: [] };
    else {
      unknown.push(`${request.method()} ${path}`);
      status = 404;
      body = { message: 'Unspecified QA endpoint' };
    }
    await route.fulfill({ status, ...(status === 204 ? {} : { json: body }) });
  });
  return {
    unknown,
    errors,
    requests,
    hold() {
      holdFriend = true;
      pending = new Promise<void>((r) => {
        release = r;
      });
    },
    release() {
      holdFriend = false;
      release?.();
    },
  };
}

async function openMoreFilters(page: Page) {
  await openDiscoveryFilters(page);
  const details = page.locator('details.more-filters');
  if (!(await details.evaluate((el) => (el as HTMLDetailsElement).open)))
    await details.locator('summary').click();
  await expect(details).toHaveJSProperty('open', true);
}

async function openMovie(page: Page) {
  await page
    .getByRole('link', { name: /The Test Film/ })
    .first()
    .click();
  await expect(
    page.getByRole('heading', { name: 'The Test Film' })
  ).toBeVisible();
}
async function profile(page: Page) {
  // Detail pages replace the phone tab bar with a playback action bar.
  if (await page.locator('.dback').isVisible()) {
    await page
      .getByRole('button', { name: 'Back', exact: true })
      .filter({ visible: true })
      .first()
      .click();
    await expect(
      page.getByRole('heading', { name: 'Discover', exact: true })
    ).toBeVisible();
  }
  await page
    .locator(`a[href="${testAppPath('/me')}"]`)
    .filter({ visible: true })
    .first()
    .click();
  await expect(
    page.getByRole('heading', { name: 'You', exact: true })
  ).toBeVisible();
}

test('catalogue, Plex device links, requests and responsive layout', async ({
  page,
}, info) => {
  const fixture = await fixtures(page);
  await page.goto(testAppPath('/'));
  await expect(
    page.getByRole('heading', { name: 'Discover', exact: true })
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath('discover.png'),
    fullPage: true,
    animations: 'disabled',
  });
  await openMovie(page);
  const link = page
    .getByRole('link', { name: 'Watch on Plex', exact: true })
    .filter({ visible: true })
    .first();
  await expect(link).toHaveAttribute(
    'href',
    info.project.name === 'android'
      ? /^intent:\/\/watch\/video\?uri=/
      : ['iphone', 'tablet'].includes(info.project.name)
        ? /^plex:\/\//
        : /^https:\/\/app\.plex\.tv\//
  );
  if (info.project.name === 'desktop')
    await expect(link).toHaveAttribute('rel', 'noreferrer');
  await page.screenshot({
    path: info.outputPath('movie.png'),
    fullPage: true,
    animations: 'disabled',
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth
    )
  ).toBeTruthy();
  await profile(page);
  await page.screenshot({
    path: info.outputPath('profile.png'),
    fullPage: info.project.name === 'desktop',
    animations: 'disabled',
  });
  if (info.project.name === 'desktop') {
    await page
      .locator(`a[href="${testAppPath('/requests')}"]`)
      .filter({ visible: true })
      .first()
      .click();
  } else {
    // Other cases exercise mobile and tablet navigation directly; this one
    // verifies the responsive Requests page after the full-page captures.
    await page.goto(testAppPath('/requests'));
  }
  await expect(
    page.getByRole('heading', { name: 'Requests', exact: true })
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath('requests.png'),
    fullPage: info.project.name === 'desktop',
    animations: 'disabled',
  });
  expect(fixture.errors).toEqual([]);
  expect(fixture.unknown).toEqual([]);
});

test('movie and TV details show valid available ratings and safe links', async ({
  page,
}) => {
  const qa = await fixtures(page);
  await page.goto(testAppPath('/movie/101'));
  // phones fold ratings after the top two
  await expect(page.getByTestId('video-ratings')).toBeVisible();
  const allRatings = page.getByRole('button', {
    name: /^Show all \d+ ratings$/,
  });
  if (await allRatings.count()) await allRatings.click();
  await expect(
    page.getByTitle('Rotten Tomatoes critics: 0%', { exact: true })
  ).toBeVisible();
  await expect(
    page.getByTitle('Rotten Tomatoes audience: 92%', { exact: true })
  ).toBeVisible();
  await expect(
    page.getByTitle('IMDb: 8.2/10', { exact: true })
  ).toHaveAttribute('href', 'https://www.imdb.com/title/tt123');
  await expect(
    page.getByTitle('Metacritic: 77%', { exact: true })
  ).toBeVisible();
  await expect(page.getByTitle('Trakt: 7.4/10', { exact: true })).toBeVisible();
  await expect(
    page.getByTitle('TMDB: 7.5/10', { exact: true })
  ).toHaveAttribute('href', 'https://www.themoviedb.org/movie/101');
  await expect(
    page.locator('a[href="http://ratings.invalid/movie"]')
  ).toHaveCount(0);
  const movieDimensions = await page.evaluate(() => ({
    viewport: window.innerWidth,
    page: document.documentElement.scrollWidth,
  }));
  expect(movieDimensions.page).toBeLessThanOrEqual(movieDimensions.viewport);
  // phones show the top two ratings; +N shows the rest in place, inside the page
  if (movieDimensions.viewport < 700) {
    await expect(
      page.getByRole('button', { name: 'Show all 6 ratings' })
    ).toHaveCount(0);
  }
  await page.goto(testAppPath('/tv/202'));
  // phones fold ratings after the top two
  await expect(page.getByTestId('video-ratings')).toBeVisible();
  const allTvRatings = page.getByRole('button', {
    name: /^Show all \d+ ratings$/,
  });
  if (await page.evaluate(() => window.innerWidth < 700)) {
    await expect(allTvRatings).toBeVisible();
    await allTvRatings.click();
  }
  await expect(
    page.getByTitle('Rotten Tomatoes critics: 81%', { exact: true })
  ).toHaveAttribute('href', 'https://www.rottentomatoes.com/tv/test');
  await expect(
    page.getByTitle('IMDb: 7.9/10', { exact: true })
  ).toHaveAttribute('href', 'https://www.imdb.com/title/tt456');
  await expect(
    page.getByTitle('TMDB: 7.5/10', { exact: true })
  ).toHaveAttribute('href', 'https://www.themoviedb.org/tv/202');
  const tvDimensions = await page.evaluate(() => ({
    viewport: window.innerWidth,
    page: document.documentElement.scrollWidth,
  }));
  expect(tvDimensions.page).toBeLessThanOrEqual(tvDimensions.viewport);
  expect(qa.unknown.filter((path) => path.includes('ratingscombined'))).toEqual(
    []
  );
  expect(qa.errors).toEqual([]);
});

test('saved French locale formats movie currency and rating numbers', async ({
  page,
}, testInfo) => {
  const baseline = process.env.LUMEN_CAPTURE_BASELINE === '1';
  const captureDir = process.env.LUMEN_FORMAT_CAPTURE_DIR;
  await fixtures(page);
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { locale: 'fr' } })
  );
  await page.route('**/api/v1/movie/101', (route) =>
    route.fulfill({
      json: {
        ...movie,
        budget: 1_000_000,
        mediaInfo: available,
      },
    })
  );
  await page.route('**/api/v1/movie/101/ratingscombined', (route) =>
    route.fulfill({ json: { mdblist: { imdbRating: 8.2 } } })
  );

  await page.goto(testAppPath('/movie/101'));
  if (foldedDetails(page))
    await page.locator('details#details > summary').click();
  const budget = await page.evaluate(
    (isBaseline) =>
      new Intl.NumberFormat(isBaseline ? undefined : 'fr', {
        style: 'currency',
        currency: 'USD',
        maximumFractionDigits: 0,
      }).format(1_000_000),
    baseline
  );
  const score = await page.evaluate(
    (isBaseline) =>
      new Intl.NumberFormat(isBaseline ? undefined : 'fr', {
        maximumFractionDigits: 1,
      }).format(8.2),
    baseline
  );
  await expect(page.getByText(budget, { exact: true })).toBeVisible();
  await expect(
    page.getByTitle(`IMDb: ${score}/10`, { exact: true })
  ).toBeVisible();
  if (captureDir && ['desktop', 'iphone'].includes(testInfo.project.name)) {
    const { mkdir } = await import('node:fs/promises');
    const { join } = await import('node:path');
    await mkdir(captureDir, { recursive: true });
    await page.screenshot({
      path: join(
        captureDir,
        `${baseline ? 'baseline' : 'candidate'}-${testInfo.project.name}.png`
      ),
      fullPage: false,
    });
  }
});

test('saved locale formats decimal scores on movie cards', async ({
  page,
}, testInfo) => {
  const baseline = process.env.LUMEN_CAPTURE_BASELINE === '1';
  const captureDir = process.env.LUMEN_FORMAT_CAPTURE_DIR;
  await fixtures(page);
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { locale: 'fr' } })
  );
  await page.goto(testAppPath('/discover/movies'));
  const card = page.locator('.poster', {
    has: page.getByLabel('The Test Film'),
  });
  await expect(card).toBeVisible();
  await card.hover();
  await expect(card.locator('.qm')).toContainText(baseline ? '7.5' : '7,5');
  if (captureDir && ['desktop', 'iphone'].includes(testInfo.project.name)) {
    const { mkdir } = await import('node:fs/promises');
    const { join } = await import('node:path');
    await mkdir(captureDir, { recursive: true });
    await page.screenshot({
      path: join(
        captureDir,
        `${baseline ? 'baseline' : 'candidate'}-${testInfo.project.name}.png`
      ),
      fullPage: false,
    });
  }
});

test('movie cards load a bounded rating popover after it is opened', async ({
  page,
}, testInfo) => {
  const qa = await fixtures(page);
  await page.clock.install();
  await page.route(/\/api\/v1\/discover\/tv(\/upcoming)?(\?|$)/, (route) =>
    route.fulfill({
      json: paged([
        {
          ...movie,
          id: 202,
          mediaType: 'tv',
          title: undefined,
          name: 'The Test Series',
          releaseDate: undefined,
          firstAirDate: '2018-01-01',
        },
      ]),
    })
  );
  await page.goto(testAppPath('/'));
  const projectWidth = page.viewportSize()?.width ?? 1440;
  const projectHeight = page.viewportSize()?.height ?? 900;
  for (const width of [...new Set([320, projectWidth])]) {
    const height = width === 320 ? 800 : projectHeight;
    await page.setViewportSize({ width, height });
    if (process.env.LUMEN_RATING_CARD_CAPTURE_DIR) {
      await page.screenshot({
        path: `${process.env.LUMEN_RATING_CARD_CAPTURE_DIR}/candidate-discover-${testInfo.project.name}-${width}.png`,
        fullPage: true,
      });
    }
    const trigger = page
      .getByRole('button', {
        name: 'Show ratings for The Test Film',
      })
      .first();
    await expect(trigger).toBeVisible();
    if (width === 320)
      expect(
        qa.requests.filter(
          (request) => request === 'GET /movie/101/ratingscombined'
        )
      ).toHaveLength(0);

    await trigger.click();
    const dialog = page.getByRole('dialog', {
      name: 'Show ratings for The Test Film',
    });
    await expect(dialog).toBeVisible();
    if (width === 320) {
      await page.clock.fastForward(299);
      expect(
        qa.requests.filter(
          (request) => request === 'GET /movie/101/ratingscombined'
        )
      ).toHaveLength(0);
      await page.clock.fastForward(1);
    } else {
      await page.clock.fastForward(300);
    }
    await expect(
      dialog.getByTitle('Rotten Tomatoes audience: 92%', { exact: true })
    ).toBeVisible();
    expect(
      qa.requests.filter(
        (request) => request === 'GET /movie/101/ratingscombined'
      )
    ).toHaveLength(1);

    const dimensions = await page.evaluate(() => {
      const popover = document.querySelector('.video-rating-popover')!;
      const rect = popover.getBoundingClientRect();
      return {
        viewport: innerWidth,
        viewportHeight: innerHeight,
        page: document.documentElement.scrollWidth,
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        content: popover.scrollWidth,
        client: popover.clientWidth,
      };
    });
    expect(dimensions.page).toBeLessThanOrEqual(dimensions.viewport);
    expect(dimensions.left).toBeGreaterThanOrEqual(0);
    expect(dimensions.right).toBeLessThanOrEqual(dimensions.viewport);
    expect(dimensions.top).toBeGreaterThanOrEqual(0);
    expect(dimensions.bottom).toBeLessThanOrEqual(dimensions.viewportHeight);
    expect(dimensions.content).toBeLessThanOrEqual(dimensions.client);
    await expect(dialog.locator('.chips.wrap')).toBeVisible();
    if (process.env.LUMEN_RATING_CARD_CAPTURE_DIR) {
      await page.screenshot({
        path: `${process.env.LUMEN_RATING_CARD_CAPTURE_DIR}/candidate-${testInfo.project.name}-${width}.png`,
      });
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(trigger).toBeFocused();

    const tvTrigger = page
      .getByRole('button', {
        name: 'Show ratings for The Test Series',
      })
      .first();
    await expect(tvTrigger).toBeVisible();
    if (width === 320)
      expect(
        qa.requests.filter(
          (request) => request === 'GET /tv/202/ratingscombined'
        )
      ).toHaveLength(0);
    await tvTrigger.click();
    const tvDialog = page.getByRole('dialog', {
      name: 'Show ratings for The Test Series',
    });
    await page.clock.fastForward(300);
    await expect(
      tvDialog.getByTitle('Rotten Tomatoes critics: 81%', { exact: true })
    ).toBeVisible();
    expect(
      qa.requests.filter((request) => request === 'GET /tv/202/ratingscombined')
    ).toHaveLength(1);
    await page.keyboard.press('Escape');
    await expect(tvDialog).toHaveCount(0);
  }
  expect(qa.errors).toEqual([]);
  expect(qa.unknown).toEqual([]);
});

test('movie cards without a score show no empty Ratings button', async ({
  page,
}) => {
  const qa = await fixtures(page);
  await page.route(/\/api\/v1\/discover\/(trending|movies)(\?|$)/, (route) =>
    route.fulfill({
      json: paged([
        { ...movie, voteAverage: undefined, voteCount: 0 },
        {
          ...movie,
          id: 102,
          title: 'The Failing Film',
          voteAverage: undefined,
          voteCount: 0,
        },
      ]),
    })
  );
  await page.goto(testAppPath('/'));
  await expect(page.getByText('The Failing Film').first()).toBeVisible();
  // no score to show: no "★ Ratings" button opening an empty popover
  await expect(
    page.getByRole('button', { name: 'Show ratings for The Failing Film' })
  ).toHaveCount(0);
  expect(qa.errors).toEqual([]);
});

test('movie card rating controls use saved French and Arabic locales', async ({
  page,
}) => {
  const qa = await fixtures(page);
  let locale = 'fr';
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { locale } })
  );
  await page.clock.install();
  for (const item of [
    {
      locale: 'fr',
      trigger: 'Afficher les évaluations de The Test Film',
      heading: 'Évaluations',
      close: 'Fermer les évaluations',
    },
    {
      locale: 'ar',
      trigger: 'عرض تقييمات The Test Film',
      heading: 'التقييمات',
      close: 'إغلاق التقييمات',
    },
  ]) {
    locale = item.locale;
    await page.goto(testAppPath('/'));
    const trigger = page.getByRole('button', { name: item.trigger }).first();
    await expect(trigger).toBeVisible();
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: item.trigger });
    await expect(dialog).toContainText(item.heading);
    await page.clock.fastForward(300);
    await expect(
      dialog.getByRole('button', { name: item.close })
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }
  expect(qa.errors).toEqual([]);
  expect(qa.unknown).toEqual([]);
});

test('New on Plex keeps all recent videos when other media types share the library', async ({
  page,
}) => {
  const fixture = await fixtures(page);
  let requestedMedia: URL | undefined;
  let detailRequests = 0;
  await page.route('**/api/v1/media?**', async (route) => {
    requestedMedia = new URL(route.request().url());
    await route.fulfill({
      json: paged(
        Array.from({ length: 19 }, (_, index) => ({
          id: index + 1,
          tmdbId: index + 1001,
          mediaType: index % 2 ? 'tv' : 'movie',
          status: 5,
          title: `Recent title ${index + 1}`,
          posterPath: '/qa-poster.png',
          mediaAddedAt: '2026-11-10T00:00:00Z',
        }))
      ),
    });
  });
  await page.route(/\/api\/v1\/(movie|tv)\/\d+$/, async (route) => {
    detailRequests += 1;
    await route.fulfill({
      status: 500,
      json: { message: 'Unexpected lookup' },
    });
  });

  await page.goto(testAppPath('/'));
  const recent = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'New on Plex' }),
  });
  await expect(
    recent.getByRole('link', { name: 'Recent title 19' })
  ).toHaveCount(1);
  await expect(recent.locator('a[aria-label^="Recent title "]')).toHaveCount(
    19
  );
  expect(requestedMedia?.searchParams.get('mediaType')).toBe('movie,tv');
  expect(detailRequests).toBe(0);
  expect(fixture.errors).toEqual([]);
});

test('account changes clear private API responses and preferences without reloading', async ({
  page,
}) => {
  const fixture = await fixtures(page);
  await page.goto(testAppPath('/'));
  await openMovie(page);
  await expect(
    page
      .getByRole('link', { name: 'Watch on Plex', exact: true })
      .filter({ visible: true })
      .first()
  ).toBeVisible();
  await profile(page);
  await openPhoneSections(page);
  const themeControls = page.getByRole('group', {
    name: 'Theme',
    exact: true,
  });
  await openPhoneSections(page);
  const darkTheme = themeControls.getByRole('button', {
    name: 'Dark',
    exact: true,
  });
  const lightTheme = themeControls.getByRole('button', {
    name: 'Light',
    exact: true,
  });
  if ((await lightTheme.getAttribute('aria-pressed')) === 'true') {
    await darkTheme.click();
    await expect(darkTheme).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(() =>
        page.evaluate(
          () => JSON.parse(localStorage.getItem('lumen-prefs:1') || '{}').theme
        )
      )
      .toBe('dark');
  }
  await lightTheme.click();
  await expect(lightTheme).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(() =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('lumen-prefs:1') || '{}').theme
      )
    )
    .toBe('light');
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page
    .getByRole('button', { name: 'Use an email and password instead' })
    .click();
  await page.getByLabel('Email', { exact: true }).fill('friend@example.test');
  await page.getByLabel('Password', { exact: true }).fill('fixture-only');
  fixture.hold();
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  // Login keeps the current route (/me); the new account must start with its own preferences.
  await openPhoneSections(page);
  await expect(
    page
      .getByRole('group', { name: 'Theme', exact: true })
      .getByRole('button', { name: 'Dark', exact: true })
  ).toHaveAttribute('aria-pressed', 'true');
  await page
    .locator(`a[href="${testAppPath('/')}"]`)
    .filter({ visible: true })
    .first()
    .click();
  await page
    .getByRole('link', { name: /The Test Film/ })
    .first()
    .click();
  await expect(page.locator('.detail-loading')).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Watch on Plex', exact: true })
  ).toHaveCount(0);
  fixture.release();
  await expect(
    page.getByRole('heading', { name: 'The Test Film' })
  ).toBeVisible();
  await expect(
    page
      .getByRole('button', { name: 'Request', exact: true })
      .filter({ visible: true })
      .first()
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Watch on Plex', exact: true })
  ).toHaveCount(0);
  expect(fixture.errors).toEqual([]);
  expect(fixture.unknown).toEqual([]);
});

test('empty and failed trending feeds finish loading', async ({ page }) => {
  const fixture = await fixtures(page);
  await page.route('**/api/v1/discover/trending**', (route) =>
    route.fulfill({ json: paged([]) })
  );
  await page.goto(testAppPath('/'));
  await expect(
    page.getByText('No popular titles available', { exact: true })
  ).toBeVisible();
  await page.route('**/api/v1/discover/trending**', (route) =>
    route.fulfill({ status: 503, json: { message: 'Provider unavailable' } })
  );
  // the saved answers survive a reload (written when the page goes away): drop them
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage))
      if (k.startsWith('lumen-cache:')) localStorage.removeItem(k);
  });
  await page.reload();
  await expect(
    page.getByText('This section could not be loaded.', { exact: true })
  ).toBeVisible();
  expect(fixture.errors).toEqual([]);
});

test('a failed Discover row can be retried', async ({ page }) => {
  const fixture = await fixtures(page);
  let fail = true;
  await page.route('**/api/v1/discover/trending**', (route) =>
    fail
      ? route.fulfill({
          status: 503,
          json: { message: 'Provider unavailable' },
        })
      : route.fallback()
  );
  await page.goto(testAppPath('/'));
  const section = page.locator('section').filter({
    has: page.getByRole('heading', {
      name: 'Popular Right Now',
      exact: true,
    }),
  });
  const retry = section.getByRole('button', { name: 'Retry', exact: true });
  await expect(retry).toBeVisible();
  fail = false;
  await retry.click();
  await expect(retry).toHaveCount(0);
  expect(fixture.errors).toEqual([]);
});

test('series details use the Android series route and retain iOS and desktop links', async ({
  page,
}, info) => {
  const fixture = await fixtures(page);
  await page.route('**/api/v1/user/1/settings/tv-season-watch-gate', (route) =>
    route.fulfill({ json: { status: 'disabled' } })
  );
  await page.goto(testAppPath('/tv/202'));
  await expect(
    page.getByRole('heading', { name: 'The Test Series', exact: true })
  ).toBeVisible();
  const link = page
    .getByRole('link', { name: 'Watch on Plex', exact: true })
    .filter({ visible: true })
    .first();
  await expect(link).toHaveAttribute(
    'href',
    info.project.name === 'android'
      ? /^intent:\/\/libraries\/test\/show\/x\/101#Intent;/
      : ['iphone', 'tablet'].includes(info.project.name)
        ? /^plex:\/\/preplay\//
        : /^https:\/\/app\.plex\.tv\//
  );
  await page.screenshot({
    path: info.outputPath('series.png'),
    fullPage: true,
    animations: 'disabled',
  });
  expect(fixture.errors).toEqual([]);
  expect(fixture.unknown).toEqual([]);
});

test('recent searches discard shared history and stay with their account', async ({
  page,
}, info) => {
  const fixture = await fixtures(page);
  await page.route('**/api/v1/search/stream**', (route) =>
    route.fulfill({
      contentType: 'application/x-ndjson',
      body: [
        JSON.stringify({
          type: 'intent',
          query: '',
          intent: {
            kind: 'title',
            entity: '',
            sections: ['movie', 'tv', 'person'],
            matched: [],
          },
        }),
        JSON.stringify({
          type: 'results',
          group: 'video',
          page: 1,
          totalPages: 1,
          totalResults: 0,
          results: [],
        }),
      ].join('\n'),
    })
  );
  await page.route('**/api/v1/book-series/search?*', (route) =>
    route.fulfill({
      json: { results: [], status: 'disabled', truncated: false },
    })
  );
  await page.addInitScript(() => {
    if (!localStorage.getItem('history-fixture-seeded')) {
      localStorage.setItem('history-fixture-seeded', 'true');
      localStorage.setItem(
        'lumen-recent-searches',
        JSON.stringify(['Legacy private query'])
      );
      localStorage.setItem(
        'lumen-recent-searches:1',
        JSON.stringify(['Owner private query'])
      );
      localStorage.setItem(
        'lumen-recent-searches:2',
        JSON.stringify(['Friend private query'])
      );
    }
  });
  await page.goto(testAppPath('/search'));
  await expect(
    page.getByRole('heading', { name: 'Search', exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Legacy private query', exact: true })
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Owner private query', exact: true })
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath('owner-search.png'),
    animations: 'disabled',
  });
  await profile(page);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page
    .getByRole('button', { name: 'Use an email and password instead' })
    .click();
  await page.getByLabel('Email', { exact: true }).fill('friend@example.test');
  await page.getByLabel('Password', { exact: true }).fill('fixture-only');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'You', exact: true })
  ).toBeVisible();
  await page.goto(testAppPath('/search'));
  await expect(
    page.getByRole('button', { name: 'Friend private query', exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Owner private query', exact: true })
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Legacy private query', exact: true })
  ).toHaveCount(0);
  await page.route('**/api/v1/search?**', (route) =>
    route.fulfill({ json: paged([]) })
  );
  const search = page
    .locator('input[type="search"]')
    .filter({ visible: true })
    .first();
  await search.fill('Friend new query');
  await search.press('Enter');
  await expect
    .poll(() =>
      page.evaluate(() =>
        JSON.parse(localStorage.getItem('lumen-recent-searches:2') || '[]')
      )
    )
    .toEqual(['Friend new query', 'Friend private query']);
  await page.goto(testAppPath('/search'));
  await expect(
    page.getByRole('button', { name: 'Friend new query', exact: true })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Recent searches', exact: true })
  ).toHaveCount(0);
  expect(
    await page.evaluate(() => localStorage.getItem('lumen-recent-searches:1'))
  ).toContain('Owner private query');
  expect(
    await page.evaluate(() => localStorage.getItem('lumen-recent-searches'))
  ).toBeNull();
  await page.screenshot({
    path: info.outputPath('friend-cleared-search.png'),
    animations: 'disabled',
  });
  expect(fixture.errors).toEqual([]);
  expect(fixture.unknown).toEqual([]);
});

test('malformed recent search storage does not crash Search', async ({
  page,
}) => {
  const fixture = await fixtures(page);
  await page.addInitScript(() => {
    localStorage.setItem('lumen-recent-searches', '{broken');
    localStorage.setItem('lumen-recent-searches:1', '{broken');
  });
  await page.goto(testAppPath('/search'));
  await expect(
    page.getByRole('heading', { name: 'Search', exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Browse', exact: true })
  ).toBeVisible();
  expect(fixture.errors).toEqual([]);
});

test('unavailable history storage still permits searching', async ({
  page,
}) => {
  const fixture = await fixtures(page);
  await page.addInitScript(() => {
    const originalGet = Storage.prototype.getItem;
    const originalSet = Storage.prototype.setItem;
    const originalRemove = Storage.prototype.removeItem;
    Storage.prototype.getItem = function (key) {
      if (key.startsWith('lumen-recent-searches'))
        throw new DOMException('Blocked fixture storage', 'SecurityError');
      return originalGet.call(this, key);
    };
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('lumen-recent-searches'))
        throw new DOMException('Blocked fixture storage', 'SecurityError');
      originalSet.call(this, key, value);
    };
    Storage.prototype.removeItem = function (key) {
      if (key.startsWith('lumen-recent-searches'))
        throw new DOMException('Blocked fixture storage', 'SecurityError');
      originalRemove.call(this, key);
    };
  });
  await page.route('**/api/v1/search?**', (route) =>
    route.fulfill({ json: paged([]) })
  );
  await page.goto(testAppPath('/search'));
  await expect(
    page.getByRole('heading', { name: 'Search', exact: true })
  ).toBeVisible();
  const search = page
    .locator('input[type="search"]')
    .filter({ visible: true })
    .first();
  await search.fill('Available search');
  await search.press('Enter');
  await expectAppUrl(page, /q=Available/);
  await expect(
    page.getByRole('heading', { name: 'Search', exact: true })
  ).toBeVisible();
  expect(fixture.errors).toEqual([]);
});

test('a partly available series can still be watched', async ({ page }) => {
  await fixtures(page);
  await page.route('**/api/v1/tv/202', (route) =>
    route.fulfill({
      json: {
        ...movie,
        id: 202,
        name: 'The Test Series',
        title: undefined,
        firstAirDate: '2020-01-01',
        status: 'Returning Series',
        seasons: [
          { id: 1, seasonNumber: 1, episodeCount: 8, name: 'Season 1' },
          { id: 2, seasonNumber: 2, episodeCount: 8, name: 'Season 2' },
        ],
        mediaInfo: {
          ...available,
          status: 4,
          seasons: [{ seasonNumber: 1, status: 4 }],
        },
      },
    })
  );
  await page.goto(testAppPath('/tv/202'));
  await expect(
    page.getByRole('heading', { name: 'The Test Series' })
  ).toBeVisible();
  await expect(
    page
      .getByRole('link', { name: 'Watch on Plex' })
      .filter({ visible: true })
      .first()
  ).toBeVisible();
  await expect(page.getByText('Partly on Plex').first()).toBeVisible();
});

test('Discover leaves out rows that came back empty', async ({ page }) => {
  await fixtures(page);
  await page.goto(testAppPath('/'));
  await expect(
    page.getByRole('heading', { name: 'Popular Movies' })
  ).toBeVisible();
  // the fixtures have no series and no books
  await expect(
    page.getByRole('heading', { name: 'Popular series' })
  ).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Popular books' })
  ).toHaveCount(0);
});

test('Coming soon says when its lists fail and retries them', async ({
  page,
}) => {
  const fixture = await fixtures(page);
  let fail = true;
  await page.route(
    /\/api\/v1\/discover\/(movies|tv)\/upcoming\?page=/,
    (route) =>
      fail
        ? route.fulfill({
            status: 503,
            json: { message: 'Provider unavailable' },
          })
        : route.fulfill({
            json: paged([{ ...movie, releaseDate: '2099-03-04' }]),
          })
  );
  await page.goto(testAppPath('/soon'));
  const movies = page
    .getByRole('alert')
    .filter({ hasText: 'Couldn’t load upcoming movies' });
  const series = page
    .getByRole('alert')
    .filter({ hasText: 'Couldn’t load upcoming series' });
  await expect(movies).toBeVisible();
  await expect(series).toBeVisible();
  await expect(page.getByText('Loading upcoming titles…')).toHaveCount(0);
  fail = false;
  await movies.getByRole('button', { name: 'Retry' }).click();
  await series.getByRole('button', { name: 'Retry' }).click();
  await expect(
    page.getByRole('link', { name: 'The Test Film' }).first()
  ).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(fixture.errors).toEqual([]);
});

test('a failed search offers Retry instead of saying nothing matched', async ({
  page,
}) => {
  const fixture = await fixtures(page);
  let fail = true;
  await page.route('**/api/v1/search?**', (route) =>
    fail
      ? route.fulfill({ status: 429, json: { message: 'Too many requests' } })
      : route.fulfill({ json: paged([movie]) })
  );
  await page.goto(testAppPath('/search?q=Test'));
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Couldn’t load search results');
  await expect(alert).toContainText('Too many requests');
  await expect(page.getByText(/No matches for/)).toHaveCount(0);
  fail = false;
  await alert.getByRole('button', { name: 'Retry' }).click();
  await expect(
    page.getByRole('heading', { name: 'Movies', exact: true })
  ).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(fixture.errors).toEqual([]);
});

test('a double click on a poster’s Request sends one request', async ({
  page,
}) => {
  const fixture = await fixtures(page);
  // a plain requester: one-click requests, no options sheet
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ json: { id: 3, displayName: 'viewer', permissions: 32 } })
  );
  const posts: unknown[] = [];
  await page.route('**/api/v1/request', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    posts.push(route.request().postDataJSON());
    await new Promise((resolve) => setTimeout(resolve, 300));
    await route.fulfill({ json: { id: 1 } });
  });
  await page.goto(testAppPath('/movies'));
  const card = page.locator('.poster', { hasText: 'The Test Film' }).first();
  await card.hover();
  const overlay = card.getByRole('button', { name: 'Request', exact: true });
  const touch = card.getByRole('button', { name: 'Request The Test Film' });
  await ((await overlay.isVisible()) ? overlay : touch).dblclick();
  await expect(page.getByText('Requested The Test Film').first()).toBeVisible();
  await page.waitForTimeout(400);
  expect(posts).toHaveLength(1);
  expect(fixture.errors).toEqual([]);
});

for (const item of [
  {
    path: '/movies',
    endpoint: '**/api/v1/discover/movies*',
    permissions: [0, 262144],
    title: 'The Test Film',
    result: movie,
  },
  {
    path: '/series',
    endpoint: '**/api/v1/discover/tv*',
    permissions: [0, 524288],
    title: 'The Test Series',
    result: {
      ...movie,
      id: 202,
      title: undefined,
      name: 'The Test Series',
      mediaType: 'tv',
      firstAirDate: '2020-01-01',
    },
  },
]) {
  for (const permissions of item.permissions) {
    test(`${item.path} poster request follows media permission (${permissions})`, async ({
      page,
    }) => {
      await fixtures(page);
      await page.route('**/api/v1/auth/me', (route) =>
        route.fulfill({
          json: { id: 1, displayName: 'Viewer', permissions },
        })
      );
      await page.route('**/api/v1/languages', (route) =>
        route.fulfill({
          json: [{ iso_639_1: 'en', english_name: 'English' }],
        })
      );
      await page.route('**/api/v1/watchproviders/regions', (route) =>
        route.fulfill({
          json: [{ iso_3166_1: 'US', english_name: 'United States' }],
        })
      );
      await page.route(item.endpoint, (route) =>
        route.fulfill({ json: paged([item.result]) })
      );
      await page.goto(testAppPath(item.path));
      const poster = page.locator('.poster', {
        has: page.getByRole('link', { name: item.title, exact: true }),
      });
      await expect(poster).toBeVisible();
      await poster.hover();
      await expect(
        poster.getByRole('button', { name: /request/i })
      ).toHaveCount(permissions === 0 ? 0 : 1);
      await page.screenshot({
        path: test
          .info()
          .outputPath(`${item.path.slice(1)}-permission-${permissions}.png`),
        fullPage: true,
        animations: 'disabled',
      });
    });
  }
}

test('movie posters distinguish or hide shared copies without offering duplicate requests', async ({
  page,
}) => {
  await fixtures(page);
  await page.clock.install();
  let mode = 'distinguish';
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({ json: { otherUsersAvailability: mode } })
  );
  await page.route(/\/api\/v1\/discover\/movies(?:\?|$)/, (route) =>
    route.fulfill({
      json: paged([
        {
          id: 90,
          title: 'Shared Movie',
          mediaType: 'movie',
          mediaInfo: {
            status: 5,
            viewerRequestCoverage: { standard: false },
            mediaUrl: 'https://plex.example.test/shared',
          },
        },
        {
          id: 91,
          title: 'Viewer Movie',
          mediaType: 'movie',
          mediaInfo: {
            status: 5,
            viewerRequestCoverage: { standard: true },
          },
        },
      ]),
    })
  );
  await page.goto(testAppPath('/movies'));
  const poster = page.locator('.poster').filter({
    has: page.getByRole('link', { name: 'Shared Movie', exact: true }),
  });
  const own = page.locator('.poster').filter({
    has: page.getByRole('link', { name: 'Viewer Movie', exact: true }),
  });
  await expect(poster.getByTitle('Available to Other Users')).toBeVisible();
  await expect(
    poster.locator('a[href*="plex.example.test/shared"]')
  ).toHaveCount(0);
  await expect(poster.getByRole('button', { name: /request/i })).toHaveCount(0);
  await expect(own.locator('.glyph.ok')).toBeVisible();

  mode = 'hide';
  await page.clock.fastForward(16_000);
  await page.reload();
  await expect(own.locator('.glyph.ok')).toBeVisible();
  await expect(poster.locator('.glyph')).toHaveCount(0);
  await expectAppHref(
    poster.getByRole('link', { name: 'Shared Movie', exact: true }),
    /^\/movie\/90(?:\?discoverContext=[^&]+)?$/
  );
  await expect(poster.getByRole('button', { name: /request/i })).toHaveCount(0);
});

test('movie cards show both independent quality statuses', async ({ page }) => {
  await fixtures(page);
  await page.route(/\/api\/v1\/discover\/movies(?:\?|$)/, (route) =>
    route.fulfill({
      json: paged([
        {
          ...movie,
          id: 90,
          title: 'Dual Quality Movie',
          mediaInfo: { status: 5, status4k: 5 },
        },
        {
          ...movie,
          id: 91,
          title: 'Mixed Quality Movie',
          mediaInfo: { status: 5, status4k: 2 },
        },
      ]),
    })
  );
  await page.goto(testAppPath('/movies'));

  const dual = page.locator('.poster').filter({
    has: page.getByRole('link', { name: 'Dual Quality Movie', exact: true }),
  });
  const mixed = page.locator('.poster').filter({
    has: page.getByRole('link', { name: 'Mixed Quality Movie', exact: true }),
  });
  await expect(dual.locator('.glyph[data-quality]')).toHaveCount(2);
  await expect(dual.locator('.glyph[data-quality="HD"]')).toHaveAttribute(
    'aria-label',
    'HD: On Plex'
  );
  await expect(dual.locator('.glyph[data-quality="4K"]')).toHaveAttribute(
    'aria-label',
    '4K: On Plex'
  );
  await expect(mixed.locator('.glyph[data-quality]')).toHaveCount(2);
  await expect(mixed.locator('.glyph[data-quality="HD"]')).toHaveAttribute(
    'aria-label',
    'HD: On Plex'
  );
  await expect(mixed.locator('.glyph[data-quality="4K"]')).toHaveAttribute(
    'aria-label',
    '4K: Requested'
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth
    )
  ).toBe(true);

  if (process.env.LUMEN_CARD_STATUS_VISUAL === '1') {
    const output = process.env.LUMEN_VISUAL_EVIDENCE;
    if (!output) throw new Error('LUMEN_VISUAL_EVIDENCE is required');
    if (process.env.LUMEN_CARD_STATUS_VIEWPORT === '320')
      await page.setViewportSize({ width: 320, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth
      )
    ).toBe(true);
    await page.screenshot({
      path: output,
      fullPage: true,
      animations: 'disabled',
    });
  }

  await page.route(/\/api\/v1\/discover\/tv(?:\?|$)/, (route) =>
    route.fulfill({
      json: paged([
        {
          ...movie,
          id: 202,
          title: 'Dual Quality Series',
          mediaType: 'tv',
          name: 'Dual Quality Series',
          mediaInfo: { status: 2, status4k: 5 },
        },
      ]),
    })
  );
  await page.goto(testAppPath('/series'));
  const series = page.locator('.poster').filter({
    has: page.getByRole('link', { name: 'Dual Quality Series', exact: true }),
  });
  await expect(series.locator('.glyph[data-quality]')).toHaveCount(2);
  await expect(series.locator('.glyph[data-quality="HD"]')).toHaveAttribute(
    'aria-label',
    'HD: Requested'
  );
  await expect(series.locator('.glyph[data-quality="4K"]')).toHaveAttribute(
    'aria-label',
    '4K: On Plex'
  );
});

test('music cards preserve format-specific status badges', async ({ page }) => {
  const qa = await fixtures(page);
  const locale = process.env.LUMEN_MUSIC_STATUS_LOCALE || 'en';
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { locale } })
  );
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'SeerrNG',
        enabledMediaCategories: { music: true },
        mediaServerType: 1,
      },
    })
  );
  await page.route('**/api/v1/service/lidarr', (route) =>
    route.fulfill({
      json: [
        { id: 1, name: 'Fixture MP3', musicQuality: 'mp3' },
        { id: 2, name: 'Fixture FLAC', musicQuality: 'flac' },
      ],
    })
  );
  await page.route(/\/api\/v1\/discover\/music(?:\?|$)/, (route) =>
    route.fulfill({
      json: paged([
        {
          id: 'fixture-album',
          mediaType: 'album',
          title: 'Dual Format Album',
          'primary-type': 'Album',
          'first-release-date': '2020-01-01',
          'artist-credit': [{ name: 'Fixture Artist' }],
          posterPath: '/qa-poster.png',
          availableQualities: ['MP3'],
          qualityStatuses: [
            { quality: 'MP3', status: 5 },
            { quality: 'FLAC', status: 2 },
          ],
          mediaInfo: { status: 5 },
        },
        {
          id: 'processing-album',
          mediaType: 'album',
          title: 'Processing Album',
          'primary-type': 'Album',
          'artist-credit': [{ name: 'Fixture Artist' }],
          qualityStatuses: [{ quality: 'FLAC', status: 3 }],
        },
        {
          id: 'fallback-album',
          mediaType: 'album',
          title: 'Fallback Album',
          'primary-type': 'Album',
          'artist-credit': [{ name: 'Fixture Artist' }],
          availableQualities: ['MP3'],
          qualityStatuses: [],
        },
        {
          id: 'aggregate-album',
          mediaType: 'album',
          title: 'Aggregate Album',
          'primary-type': 'Album',
          'artist-credit': [{ name: 'Fixture Artist' }],
          qualityStatuses: [{ quality: 'FLAC', status: 1 }],
          mediaInfo: { status: 2 },
        },
      ]),
    })
  );
  // Discover's catalogue list
  await page.goto(testAppPath('/music?catalog=1'));
  const album = page.locator('.poster').filter({
    has: page.getByRole('link', { name: 'Dual Format Album', exact: true }),
  });
  const messages = {
    en: {
      available: 'MP3: In library',
      waiting: 'FLAC: Waiting for approval',
      processing: 'FLAC: Processing',
    },
    fr: {
      available: 'MP3: Dans la bibliothèque',
      waiting: 'FLAC: En attente d’approbation',
      processing: 'FLAC: Traitement en cours',
    },
    ar: {
      available: 'MP3: في المكتبة',
      waiting: 'FLAC: بانتظار الموافقة',
      processing: 'FLAC: قيد المعالجة',
    },
  } as const;
  const expected = messages[locale as keyof typeof messages];
  await expect(album.locator('.glyph[data-quality]')).toHaveCount(2);
  await expect(album.locator('.glyph[data-quality="MP3"]')).toHaveAttribute(
    'aria-label',
    expected.available
  );
  await expect(album.locator('.glyph[data-quality="FLAC"]')).toHaveAttribute(
    'aria-label',
    expected.waiting
  );
  const processing = page.locator('.poster').filter({
    has: page.getByRole('link', { name: 'Processing Album', exact: true }),
  });
  await expect(
    processing.locator('.glyph[data-quality="FLAC"]')
  ).toHaveAttribute('aria-label', expected.processing);
  const fallback = page.locator('.poster').filter({
    has: page.getByRole('link', { name: 'Fallback Album', exact: true }),
  });
  await expect(fallback.locator('.glyph[data-quality="MP3"]')).toHaveAttribute(
    'aria-label',
    expected.available
  );
  const aggregate = page.locator('.poster').filter({
    has: page.getByRole('link', { name: 'Aggregate Album', exact: true }),
  });
  await expect(aggregate.locator('.glyph')).toHaveAttribute(
    'title',
    locale === 'en' ? 'Requested' : locale === 'fr' ? 'Demandé' : 'تم طلبه'
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth
    )
  ).toBe(true);
  expect(qa.unknown).toEqual([]);

  if (process.env.LUMEN_MUSIC_STATUS_VISUAL === '1') {
    const output = process.env.LUMEN_VISUAL_EVIDENCE;
    if (!output) throw new Error('LUMEN_VISUAL_EVIDENCE is required');
    if (process.env.LUMEN_MUSIC_STATUS_VIEWPORT === '320')
      await page.setViewportSize({ width: 320, height: 900 });
    await page.screenshot({
      path: output,
      fullPage: true,
      animations: 'disabled',
    });
  }
});

test('movie details keep shared HD and viewer 4K availability separate', async ({
  page,
}) => {
  await fixtures(page);
  await page.clock.install();
  let mode = 'distinguish';
  let own4k = false;
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: { otherUsersAvailability: mode, movie4kEnabled: true },
    })
  );
  await page.route('**/api/v1/movie/101', (route) =>
    route.fulfill({
      json: {
        ...movie,
        mediaInfo: {
          ...available,
          status4k: 5,
          mediaUrl: 'https://plex.example.test/shared-hd',
          iOSPlexUrl: undefined,
          mediaUrl4k: 'https://plex.example.test/viewer-4k',
          viewerRequestCoverage: { standard: false, fourK: own4k },
        },
      },
    })
  );
  await page.goto(testAppPath('/movie/101'));
  const status = page.locator('.dstatus');
  await expect(status.getByText('4K · Available to Other Users')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Watch on Plex' })).toHaveCount(
    0
  );
  await expect(
    page.getByRole('button', { name: 'Request', exact: true })
  ).toHaveCount(0);

  mode = 'hide';
  own4k = true;
  await page.clock.fastForward(181_000);
  await page.reload();
  // "hide" shows other users' HD copy as plain availability, so HD and the viewer's own 4K
  // read as one chip (before: an "On Plex" chip and a "4K on Plex" chip)
  await expect(status).toContainText('On Plex · HD + 4K');
  await expect(page.getByText('4K · Available to Other Users')).toHaveCount(0);
  await expect(page.locator('a[href*="shared-hd"]')).toHaveCount(0);
  await expect(
    page.getByRole('link', { name: 'Watch on Plex' }).first()
  ).toHaveAttribute('href', 'https://plex.example.test/viewer-4k');
  await expect(
    page.getByRole('button', { name: 'Request', exact: true })
  ).toHaveCount(0);
});

test('movie release type labels use the saved locale', async ({ page }) => {
  await fixtures(page);
  let locale = 'fr';
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { locale } })
  );
  await page.route('**/api/v1/movie/101', (route) =>
    route.fulfill({
      json: {
        ...movie,
        releases: {
          results: [
            {
              iso_3166_1: 'US',
              release_dates: [
                { type: 3, release_date: '2020-01-01T00:00:00.000Z' },
                { type: 4, release_date: '2020-02-01T00:00:00.000Z' },
                { type: 5, release_date: '2020-03-01T00:00:00.000Z' },
              ],
            },
          ],
        },
      },
    })
  );
  for (const item of [
    {
      locale: 'fr',
      labels: ['Sortie en salles', 'Numérique', 'Physique'],
    },
    {
      locale: 'ar',
      labels: ['إصدار سينمائي', 'رقمية', 'إصدار مادي'],
    },
  ]) {
    locale = item.locale;
    await page.goto(testAppPath('/movie/101'));
    if (foldedDetails(page))
      await page.locator('details#details > summary').click();
    for (const label of item.labels)
      await expect(page.getByText(label)).toBeVisible();
  }
});

test('movie and series language and country facts follow the saved locale', async ({
  page,
}) => {
  await fixtures(page);
  let locale = 'en';
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { locale } })
  );
  await page.route('**/api/v1/movie/101', (route) =>
    route.fulfill({
      json: {
        ...movie,
        originalLanguage: 'ja',
        productionCountries: [
          { iso_3166_1: 'US', name: 'Provider Country Name' },
        ],
        releases: {
          results: [
            {
              iso_3166_1: 'US',
              release_dates: [
                { type: 3, release_date: '2030-01-01T00:00:00.000Z' },
              ],
            },
          ],
        },
      },
    })
  );
  await page.route('**/api/v1/tv/202', (route) =>
    route.fulfill({
      json: {
        ...movie,
        id: 202,
        mediaType: 'tv',
        name: 'The Test Series',
        originalLanguage: 'ja',
        firstAirDate: '2020-01-01',
        seasons: [
          {
            id: 1,
            seasonNumber: 1,
            name: 'Season 1',
            episodeCount: 1,
            airDate: '2030-01-01',
          },
        ],
        productionCountries: [
          { iso_3166_1: 'US', name: 'Provider Country Name' },
        ],
        mediaInfo: undefined,
      },
    })
  );
  const cases = [
    {
      locale: 'en',
      language: 'Japanese',
      country: 'United States',
      date: 'Jan 1',
    },
    {
      locale: 'fr',
      language: 'japonais',
      country: 'États-Unis',
      date: '1 janv.',
    },
    {
      locale: 'ar',
      language: 'اليابانية',
      country: 'الولايات المتحدة',
      date: '1 يناير',
    },
  ];
  for (const item of cases) {
    locale = item.locale;
    for (const [path, mediaPath] of [
      ['/movie/101', '/movies'],
      ['/tv/202', '/series'],
    ]) {
      await page.goto(testAppPath(path));
      if (foldedDetails(page))
        await page.locator('details#details > summary').click();
      const language = page.getByRole('link', {
        name: item.language,
        exact: true,
      });
      const country = page.getByRole('link', {
        name: item.country,
        exact: true,
      });
      await expect(language).toHaveAttribute(
        'href',
        testAppPath(`${mediaPath}?language=ja`)
      );
      await expect(country).toHaveAttribute(
        'href',
        testAppPath(`${mediaPath}?country=US`)
      );
      await expect(page.getByText('Provider Country Name')).toHaveCount(0);
      await expect(
        path.startsWith('/movie')
          ? page.locator('#details')
          : page.locator('#seasons')
      ).toContainText(item.date);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth
        )
      ).toBe(true);
    }
  }
});

test('series details hide or mark shared seasons without reopening requests', async ({
  page,
}, info) => {
  await fixtures(page);
  await page.clock.install();
  let mode = 'distinguish';
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: { otherUsersAvailability: mode, trackEpisodeAvailability: true },
    })
  );
  await page.route('**/api/v1/tv/202', (route) =>
    route.fulfill({
      json: {
        ...movie,
        id: 202,
        name: 'The Test Series',
        firstAirDate: '2020-01-01',
        seasons: [1, 2, 3].map((seasonNumber) => ({
          id: seasonNumber,
          seasonNumber,
          episodeCount: 2,
          name: `Season ${seasonNumber}`,
        })),
        mediaInfo: {
          ...available,
          seasons: [
            { seasonNumber: 1, status: 5 },
            { seasonNumber: 2, status: 5 },
          ],
          viewerRequestCoverage: {
            standard: false,
            seasons: [
              { seasonNumber: 1, standard: true, fourK: false },
              {
                seasonNumber: 2,
                standard: false,
                fourK: false,
                episodes: [{ episodeNumber: 1, standard: true, fourK: false }],
              },
            ],
          },
        },
      },
    })
  );
  await page.route('**/api/v1/tv/202/season/*', (route) =>
    route.fulfill({
      json: {
        episodes: [
          {
            episodeNumber: 1,
            name: 'Fixture Episode',
            availabilitySources: [
              { sourceType: 'plex', hd: true, fourK: true },
              { sourceType: 'sonarr', hd: true, fourK: false },
            ],
          },
          {
            episodeNumber: 2,
            name: 'Unrequested Episode',
            availabilitySources: [
              { sourceType: 'plex', hd: true, fourK: false },
            ],
          },
        ],
      },
    })
  );
  await page.goto(testAppPath('/tv/202'));
  const shared = page.getByRole('checkbox', { name: /Season 2/ });
  const owned = page.getByRole('checkbox', { name: /Season 1/ });
  const missing = page.getByRole('checkbox', { name: /Season 3/ });
  await expect(shared.getByText('Available to Other Users')).toBeVisible();
  await expect(shared).toBeDisabled();
  await expect(owned.getByText('On Plex', { exact: true })).toBeVisible();
  await expect(missing).toBeEnabled();
  await expect(page.getByRole('link', { name: 'Watch on Plex' })).toHaveCount(
    0
  );
  const panel = page.getByText('Episode Availability', { exact: true });
  await panel.click();
  await page.getByLabel('Availability Season').selectOption('2');
  await expect(
    page.getByText('Plex HD · Sonarr HD · Shared 4K', { exact: true })
  ).toBeVisible();
  await expect(page.getByText('Shared HD', { exact: true })).toBeVisible();
  if (['desktop', 'iphone'].includes(info.project.name))
    await page.screenshot({
      path: info.outputPath('episode-availability-distinguish.png'),
      fullPage: true,
    });
  mode = 'hide';
  await page.clock.fastForward(181_000);
  await page.reload();
  await expect(owned.getByText('On Plex', { exact: true })).toBeVisible();
  await expect(shared.getByText('Available to Other Users')).toHaveCount(0);
  await expect(shared).toBeDisabled();
  await expect(missing).toBeEnabled();
  await panel.click();
  await page.getByLabel('Availability Season').selectOption('2');
  await expect(
    page.getByText('Plex HD · Sonarr HD', { exact: true })
  ).toBeVisible();
  const episodeFacts = page.locator('dl.facts2').filter({
    hasText: 'E1 Fixture Episode',
  });
  await expect(episodeFacts).toContainText('Plex HD · Sonarr HD');
  await expect(episodeFacts).not.toContainText('Shared HD');
  await expect(
    page.getByText('No visible file reported', { exact: true })
  ).toBeVisible();
  if (['desktop', 'iphone'].includes(info.project.name))
    await page.screenshot({
      path: info.outputPath('episode-availability-hide.png'),
      fullPage: true,
    });
});

test('featured video cards distinguish and hide shared availability', async ({
  page,
}) => {
  await fixtures(page);
  await page.clock.install();
  let mode = 'distinguish';
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({ json: { otherUsersAvailability: mode } })
  );
  await page.route('**/api/v1/discover/trending', (route) =>
    route.fulfill({
      json: {
        totalPages: 1,
        results: [
          {
            id: 90,
            title: 'Shared Feature',
            mediaType: 'movie',
            backdropPath: '/qa-backdrop.png',
            mediaInfo: {
              status: 5,
              viewerRequestCoverage: { standard: false },
              mediaUrl: 'https://plex.example.test/shared',
            },
          },
        ],
      },
    })
  );
  await page.goto(testAppPath('/'));
  const feature = page.locator('.feat').filter({
    has: page.getByRole('heading', { name: 'Shared Feature' }),
  });
  await expect(feature.getByText('Available to Other Users')).toBeVisible();
  await expect(feature.getByRole('link', { name: 'Watch' })).toHaveCount(0);
  await expect(feature.getByRole('button', { name: /request/i })).toHaveCount(
    0
  );
  mode = 'hide';
  await page.clock.fastForward(16_000);
  await page.reload();
  await expect(
    feature.getByRole('link', { name: 'Shared Feature' })
  ).toHaveAttribute('href', testAppPath('/movie/90'));
  await expect(feature.getByText('Available to Other Users')).toHaveCount(0);
  await expect(feature.getByRole('link', { name: 'Watch' })).toHaveCount(0);
  await expect(feature.getByRole('button', { name: /request/i })).toHaveCount(
    0
  );
});

test('a category page says when SeerrNG’s settings fail and retries', async ({
  page,
}) => {
  const fixture = await fixtures(page);
  // the app's first read (which picks the media server) works; the page's own read fails
  let calls = 0;
  let fail = true;
  await page.route('**/api/v1/settings/public', (route) =>
    ++calls > 1 && fail
      ? route.fulfill({ status: 503, json: { message: 'Starting up' } })
      : route.fallback()
  );
  // the app reads the settings once when it opens and reuses that answer; a day later the saved
  // copy has expired, so opening Music asks again, and that read fails
  await page.clock.install();
  await page.goto(testAppPath('/'));
  await expect(page.getByRole('heading', { name: 'Discover' })).toBeVisible();
  await page.clock.fastForward(25 * 60 * 60 * 1000);
  await page.evaluate((path) => {
    history.pushState({}, '', path);
    dispatchEvent(new PopStateEvent('popstate'));
  }, testAppPath('/music'));
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Couldn’t load this page');
  fail = false;
  await alert.getByRole('button', { name: 'Retry' }).click();
  await expect(
    page.getByText('Music is turned off on this server')
  ).toBeVisible();
  expect(fixture.errors).toEqual([]);
});

test('the companion sign-in screen offers native access before authentication', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/auth/me', (r) =>
    r.fulfill({ status: 401, json: { message: 'Not signed in' } })
  );
  await page.goto(testAppPath('/'));
  await expect(
    page.getByRole('link', { name: 'Open Full SeerrNG', exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Open Full SeerrNG', exact: true })
  ).toHaveAttribute('href', '/seerrng');
  await expect(
    page.getByText(
      process.env.LUMEN_TEST_MOUNT === '/lumen'
        ? 'Lumen Included with SeerrNG'
        : 'Lumen Companion',
      { exact: true }
    )
  ).toBeVisible();
});

test('card title preferences save only changed categories and apply to posters', async ({
  page,
}) => {
  await fixtures(page);
  const settings: { movie?: string } = {};
  const writes: unknown[] = [];
  let reject = false;
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: {
        id: 1,
        displayName: 'Viewer',
        permissions: 2,
        settings: { cardTextVisibilityMovie: settings.movie },
      },
    })
  );
  await page.route('**/api/v1/user/1/settings/card-text', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      writes.push(body);
      if (reject) return route.fulfill({ status: 503, json: {} });
      Object.assign(settings, body);
    }
    return route.fulfill({ json: settings });
  });

  await page.goto(testAppPath('/movies'));
  const artLink = page.getByRole('link', {
    name: 'The Test Film',
    exact: true,
  });
  const card = page.locator('.poster').filter({ has: artLink });
  const title = card.locator('.t');
  await expect(title).toHaveText('The Test Film');
  const hoverCapable = await page.evaluate(
    () => matchMedia('(hover: hover) and (pointer: fine)').matches
  );
  // movie titles show by default
  await expect(title).toBeVisible();

  await page.goto(testAppPath('/me/account'));

  await openSections(page);
  const movieSetting = page.getByRole('combobox', {
    name: 'Movies',
    exact: true,
  });
  await expect(movieSetting).toHaveValue('always');
  await expect(
    page.getByRole('combobox', { name: 'Books', exact: true })
  ).toHaveValue('always');
  await movieSetting.selectOption('hover');
  await page.getByRole('button', { name: 'Save Card Titles' }).click();
  await expect(page.getByText('Card title settings saved.')).toBeVisible();
  expect(writes).toEqual([{ movie: 'hover' }]);

  await page.goto(testAppPath('/movies'));
  if (hoverCapable) {
    await expect(title).toBeHidden();
    await artLink.focus();
    await expect(title).toBeVisible();
  } else {
    await expect(title).toBeVisible();
  }

  // Title View is a switch under Appearance on the You page
  await page.goto(testAppPath('/me'));
  await openPhoneSections(page);
  const toggle = page.getByRole('switch', { name: /Title View/ });
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  reject = true;
  await toggle.click();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: 'Could not save card title settings' })
  ).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  reject = false;
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  expect(writes).toEqual([
    { movie: 'hover' },
    { movie: 'always' },
    { movie: 'always' },
  ]);
  await page.goto(testAppPath('/movies'));
  await expect(title).toBeVisible();
});

test('video credits remember scoped pins and leave failed saves retryable', async ({
  page,
}) => {
  test.skip(
    !foldedDetails(page),
    'wide windows show credits open; detail-desktop-layout.spec.ts covers them'
  );
  await fixtures(page);
  const cast = [
    { id: 10, name: 'Fixture Actor', character: 'Lead' },
    ...Array.from({ length: 10 }, (_, index) => ({
      id: 30 + index,
      name: `Supporting Actor ${index + 1}`,
      character: 'Pilot',
    })),
  ];
  const crew = [{ id: 11, name: 'Fixture Director', job: 'Director' }];
  const settings = {
    detailDisclosureCastPinned: true,
    detailDisclosurePins: {
      movie: { cast: false, details: false, collection: false },
      tv: { cast: false, details: false, mediaServer: false },
      book: { details: false },
    },
  };
  const writes: unknown[] = [];
  let collectionReads = 0;
  let reject = true;
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: { id: 1, displayName: 'Viewer', permissions: 2, settings },
    })
  );
  await page.route('**/api/v1/movie/101', (route) =>
    route.fulfill({
      json: {
        ...movie,
        collection: { id: 77, name: 'Fixture Collection' },
        credits: { cast, crew },
      },
    })
  );
  await page.route('**/api/v1/collection/77', (route) => {
    collectionReads++;
    return route.fulfill({
      json: {
        id: 77,
        name: 'Fixture Collection',
        overview: 'A persistent movie collection summary.',
        parts: [
          { id: 101, title: 'The Test Film', mediaType: 'movie' },
          { id: 102, title: 'Another Film', mediaType: 'movie' },
        ],
      },
    });
  });
  await page.route('**/api/v1/tv/202', (route) =>
    route.fulfill({
      json: {
        ...movie,
        id: 202,
        title: undefined,
        name: 'Fixture Series',
        mediaType: 'tv',
        seasons: [],
        episodeRunTime: [42],
        overview: 'A persistent series overview.',
        credits: { cast, crew },
      },
    })
  );
  await page.route('**/api/v1/book/OL123W', (route) =>
    route.fulfill({
      json: {
        id: 'OL123W',
        title: 'Fixture Book',
        firstPublishYear: 2001,
        subjects: ['Science Fiction'],
      },
    })
  );
  await page.route(
    '**/api/v1/user/1/settings/detail-disclosures/movie',
    (route) => {
      const body = route.request().postDataJSON();
      writes.push(body);
      if (reject) return route.fulfill({ status: 503, json: {} });
      Object.assign(settings.detailDisclosurePins.movie, body);
      return route.fulfill({ json: settings.detailDisclosurePins.movie });
    }
  );
  await page.route(
    '**/api/v1/user/1/settings/detail-disclosures/tv',
    (route) => {
      const body = route.request().postDataJSON();
      writes.push(body);
      Object.assign(settings.detailDisclosurePins.tv, body);
      return route.fulfill({ json: settings.detailDisclosurePins.tv });
    }
  );
  await page.route(
    '**/api/v1/user/1/settings/detail-disclosures/book',
    (route) => {
      const body = route.request().postDataJSON();
      writes.push(body);
      Object.assign(settings.detailDisclosurePins.book, body);
      return route.fulfill({ json: settings.detailDisclosurePins.book });
    }
  );

  await page.route('**/api/v1/person/39', (route) =>
    route.fulfill({ json: { id: 39, name: 'Supporting Actor 10' } })
  );
  await page.route('**/api/v1/person/39/combined_credits', (route) =>
    route.fulfill({ json: { cast: [], crew: [] } })
  );

  await page.goto(testAppPath('/movie/101'));
  const movieCapture = process.env.LUMEN_MOVIE_COLLECTION_CAPTURE;
  await expect(
    page.getByRole('heading', { name: 'The Test Film' })
  ).toBeVisible();
  if (movieCapture) {
    await page.screenshot({
      path: `${movieCapture}-closed-${test.info().project.name}.png`,
      fullPage: true,
    });
  }
  const actor = page.locator('.person').filter({ hasText: 'Fixture Actor' });
  await expect(actor).toBeHidden();
  await page.getByText('Cast & Crew', { exact: true }).click();
  await expect(actor).toBeVisible();
  const pin = page.getByRole('button', { name: 'Keep Cast & Crew Open' });
  await pin.click();
  await expect(
    page.getByText('Could not save the credit preference. Try again.')
  ).toBeVisible();
  await expect(pin).toHaveAttribute('aria-pressed', 'false');
  reject = false;
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  expect(writes).toEqual([{ cast: true }, { cast: true }]);
  await page.reload();
  await expect(actor).toBeVisible();
  const movieDetails = page
    .locator('details.adv')
    .filter({ hasText: 'Movie Details' });
  await expect(movieDetails).toBeVisible();
  await expect(movieDetails).not.toHaveAttribute('open', '');
  await movieDetails.locator('summary').click();
  await expect(movieDetails).toContainText('Runtime');
  await expect(movieDetails.locator('summary')).toHaveText('Details');
  const movieDetailsPin = movieDetails.getByRole('button', {
    name: 'Keep Details Open',
  });
  await movieDetailsPin.click();
  await expect(movieDetailsPin).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  const restoredMovieDetails = page
    .locator('details.adv')
    .filter({ hasText: 'Movie Details' });
  await expect(restoredMovieDetails).toHaveAttribute('open', '');
  await expect(restoredMovieDetails).toContainText('Runtime');
  const collection = page.getByTestId('movie-collection');
  await expect(collection).toHaveJSProperty('open', false);
  expect(collectionReads).toBe(0);
  await collection.locator('summary').click();
  const collectionSummary = page.getByTestId('movie-collection-summary');
  await expect(collectionSummary).toContainText(
    'A persistent movie collection summary.'
  );
  await expect(collectionSummary).toContainText('Collection size: 2 movies');
  await expect(
    collectionSummary.getByRole('link', { name: 'Fixture Collection' })
  ).toHaveAttribute('href', testAppPath('/collection/77'));
  if (movieCapture) {
    await page.screenshot({
      path: `${movieCapture}-open-${test.info().project.name}.png`,
      fullPage: true,
    });
  }
  const collectionPin = collection.getByRole('button', {
    name: 'Keep Collection Open',
  });
  await collectionPin.click();
  await expect(collectionPin).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(page.getByTestId('movie-collection')).toHaveAttribute(
    'open',
    ''
  );
  await page.getByRole('button', { name: 'Keep Collection Open' }).click();
  await page.reload();
  await expect(page.getByTestId('movie-collection')).not.toHaveAttribute(
    'open',
    ''
  );
  // Starring and Crew share the Cast & Crew box, kept open from the saved cast choice
  await expect(
    page.getByRole('heading', { name: 'Crew', exact: true })
  ).toBeVisible();
  await expect(
    page.locator('.person').filter({ hasText: 'Fixture Director' })
  ).toBeVisible();

  const lastCredit = page.getByRole('link', {
    name: 'Supporting Actor 10 Pilot',
  });
  await expect(lastCredit).toHaveCount(0);
  await page.getByRole('button', { name: 'Show All 11 Credits' }).click();
  await expect(lastCredit).toBeVisible();
  await page.getByRole('button', { name: 'Show Fewer Credits' }).click();
  await expect(lastCredit).toHaveCount(0);
  await page.getByRole('button', { name: 'Show All 11 Credits' }).click();
  await lastCredit.click();
  await expectAppUrl(page, /\/person\/39$/);
  await expect(
    page.getByRole('heading', { name: 'Supporting Actor 10' })
  ).toBeVisible();

  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'SeerrNG',
        enabledMediaCategories: {},
        movie4kEnabled: false,
        mediaServerType: 2,
      },
    })
  );
  await page.route(
    '**/api/v1/tv/202/media-server-saved-item?is4k=false',
    (route) =>
      route.fulfill({
        json: {
          serverType: 2,
          kind: 'favorites',
          available: true,
          saved: false,
        },
      })
  );
  await page.route(
    '**/api/v1/tv/202/media-server-collections?is4k=false',
    (route) =>
      route.fulfill({
        json: {
          serverType: 2,
          available: true,
          collections: [
            { id: 'fixture', name: 'Fixture Collection', member: false },
          ],
        },
      })
  );
  await page.goto(testAppPath('/tv/202'));
  const mediaServerCapture = process.env.LUMEN_TV_MEDIA_SERVER_CAPTURE;
  if (mediaServerCapture) {
    await page.screenshot({
      path: `${mediaServerCapture}-closed-${test.info().project.name}.png`,
      fullPage: true,
    });
  }
  const seriesCapture = process.env.LUMEN_TV_DETAILS_CAPTURE;
  await expect(
    page.getByRole('heading', { name: 'Fixture Series' })
  ).toBeVisible();
  if (seriesCapture) {
    await page.screenshot({
      path: `${seriesCapture}-closed-${test.info().project.name}.png`,
      fullPage: true,
    });
  }
  await expect(page.getByText('Cast & Crew', { exact: true })).toBeVisible();
  await expect(actor).toBeHidden();
  // the description sits under the title, not in a folded Overview box
  await expect(page.locator('.dintro')).toContainText(
    'A persistent series overview.'
  );
  await expect(
    page.locator('details.adv').filter({ hasText: /^Overview/ })
  ).toHaveCount(0);
  const seriesDetails = page
    .locator('details.adv')
    .filter({ hasText: 'Series Details' });
  await expect(seriesDetails).toBeVisible();
  await expect(seriesDetails).not.toHaveAttribute('open', '');
  await seriesDetails.locator('summary').click();
  await expect(seriesDetails).toContainText('Episode length');
  if (seriesCapture) {
    await page.screenshot({
      path: `${seriesCapture}-open-${test.info().project.name}.png`,
      fullPage: true,
    });
  }
  const seriesDetailsPin = seriesDetails.getByRole('button', {
    name: 'Keep Details Open',
  });
  await seriesDetailsPin.click();
  await expect(seriesDetailsPin).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  const restoredSeriesDetails = page
    .locator('details.adv')
    .filter({ hasText: 'Series Details' });
  await expect(restoredSeriesDetails).toHaveAttribute('open', '');
  await expect(restoredSeriesDetails).toContainText('Episode length');
  // Media Server is a part of the Details box now
  const mediaServerPanel = page.getByTestId('tv-media-server');
  await expect(mediaServerPanel).toBeVisible();
  await expect(
    mediaServerPanel.getByRole('button', {
      name: 'Add Fixture Series to Jellyfin Favorites',
    })
  ).toBeVisible();
  await mediaServerPanel
    .getByTestId('media-server-collections')
    .locator('summary')
    .click();
  await expect(
    mediaServerPanel.getByRole('button', {
      name: 'Add to Fixture Collection',
    })
  ).toBeVisible();
  if (mediaServerCapture) {
    await page.screenshot({
      path: `${mediaServerCapture}-open-${test.info().project.name}.png`,
      fullPage: true,
    });
  }
  // closing it for good also clears the old Media Server and Subject Tags choices
  await page.getByRole('button', { name: 'Keep Details Open' }).click();
  await page.reload();
  await expect(
    page.locator('details.adv').filter({ hasText: 'Series Details' })
  ).not.toHaveAttribute('open', '');
  // a Media Server box kept open before the merge still opens Details
  settings.detailDisclosurePins.tv.mediaServer = true;
  await page.reload();
  await expect(
    page.locator('details.adv').filter({ hasText: 'Series Details' })
  ).toHaveAttribute('open', '');
  await expect(page.getByTestId('tv-media-server')).toBeVisible();
  await page.getByRole('button', { name: 'Keep Details Open' }).click();
  await page.reload();
  await expect(
    page.locator('details.adv').filter({ hasText: 'Series Details' })
  ).not.toHaveAttribute('open', '');

  await page.goto(testAppPath('/book/OL123W'));
  const bookDetails = page
    .locator('details.adv')
    .filter({ hasText: 'Book Details' });
  await expect(bookDetails).toBeVisible();
  await expect(bookDetails).not.toHaveAttribute('open', '');
  await bookDetails.locator('summary').click();
  await expect(bookDetails).toContainText('Science Fiction');
  const bookDetailsPin = bookDetails.getByRole('button', {
    name: 'Keep Details Open',
  });
  await bookDetailsPin.click();
  await expect(bookDetailsPin).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  const restoredBookDetails = page
    .locator('details.adv')
    .filter({ hasText: 'Book Details' });
  await expect(restoredBookDetails).toHaveAttribute('open', '');
  await expect(restoredBookDetails).toContainText('Science Fiction');

  for (const path of ['/movie/101#crew', '/tv/202#crew', '/tv/202#cast']) {
    await page.goto(testAppPath(path));
    const credit = path.endsWith('#cast') ? 'Starring' : 'Crew';
    const heading = page.getByRole('heading', { name: credit, exact: true });
    const person = page.getByRole('link', {
      name:
        credit === 'Crew' ? 'Fixture Director Director' : 'Fixture Actor Lead',
    });
    await expect(heading).toBeInViewport();
    await expect(person).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Keep Cast & Crew Open' })
    ).toHaveAttribute(
      'aria-pressed',
      path.startsWith('/movie') ? 'true' : 'false'
    );
    await page
      .locator('summary')
      .getByText('Cast & Crew', { exact: true })
      .click();
    await expect(person).toBeHidden();
  }
  expect(writes).toEqual([
    { cast: true },
    { cast: true },
    { details: true },
    { collection: true },
    { collection: false },
    { details: true },
    { details: false, subjectTags: false, mediaServer: false },
    { details: false, subjectTags: false, mediaServer: false },
    { details: true },
  ]);
});

test('book collections and subjects remember scoped pins', async ({ page }) => {
  await fixtures(page);
  const settings = {
    detailDisclosurePins: {
      book: { collection: false, subjectTags: false, details: false },
    },
  };
  const writes: unknown[] = [];
  let seriesReads = 0;
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: { id: 1, displayName: 'Viewer', permissions: 2, settings },
    })
  );
  await page.route('**/api/v1/book/OL123W', (route) =>
    route.fulfill({
      json: {
        id: 'OL123W',
        title: 'Fixture Book',
        subjects: ['Science Fiction', 'Fantasy'],
        series: [{ id: '550', title: 'Fixture Series', position: '1' }],
      },
    })
  );
  await page.route('**/api/v1/series/550', (route) => {
    seriesReads++;
    return route.fulfill({
      json: {
        id: '550',
        title: 'Fixture Series',
        description: 'A persistent series summary.',
        books: [
          { id: 'OL123W', title: 'Fixture Book', subjects: ['Fantasy'] },
          { id: 'OL456W', title: 'Another Book', subjects: ['Mythology'] },
        ],
      },
    });
  });
  await page.route(
    '**/api/v1/user/1/settings/detail-disclosures/book',
    (route) => {
      const body = route.request().postDataJSON();
      writes.push(body);
      Object.assign(settings.detailDisclosurePins.book, body);
      return route.fulfill({ json: settings.detailDisclosurePins.book });
    }
  );

  await page.goto(testAppPath('/book/OL123W'));
  await expect(
    page.getByRole('heading', { name: 'Fixture Book' })
  ).toBeVisible();
  const capture = process.env.LUMEN_BOOK_DISCLOSURES_CAPTURE;
  if (capture) {
    await page.screenshot({
      path: `${capture}-closed-${test.info().project.name}.png`,
      fullPage: true,
    });
  }
  expect(seriesReads).toBe(0);
  // Subjects is a part of the Details box
  const subjects = page.getByTestId('book-subject-tags');
  const bookDetails = page
    .locator('details.adv')
    .filter({ hasText: 'Book Details' });
  await expect(subjects).toBeHidden();
  await bookDetails.locator('summary').click();
  await expect(
    subjects.getByRole('link', { name: 'Science Fiction', exact: true })
  ).toHaveAttribute('href', testAppPath('/books?subject=Science%20Fiction'));
  if (capture) {
    await page.screenshot({
      path: `${capture}-subjects-open-${test.info().project.name}.png`,
      fullPage: true,
    });
  }
  // a Subjects box kept open before the merge opens Details
  settings.detailDisclosurePins.book.subjectTags = true;
  await page.reload();
  await expect(bookDetails).toHaveAttribute('open', '');
  await expect(subjects).toBeVisible();
  const detailsPin = bookDetails.getByRole('button', {
    name: 'Keep Details Open',
  });
  await expect(detailsPin).toHaveAttribute('aria-pressed', 'true');
  await detailsPin.click();
  await page.reload();
  await expect(bookDetails).not.toHaveAttribute('open', '');

  const collection = page.getByTestId('book-series-collections');
  await expect(collection).toHaveJSProperty('open', false);
  await collection.locator('summary').click();
  const summary = page.getByTestId('book-series-550');
  await expect(summary).toContainText('A persistent series summary.');
  await expect(summary).toContainText('Collection size: 2 books');
  await expect(
    summary.getByRole('link', { name: 'Fantasy', exact: true })
  ).toHaveAttribute('href', testAppPath('/books?subject=Fantasy'));
  if (capture) {
    await page.screenshot({
      path: `${capture}-collection-open-${test.info().project.name}.png`,
      fullPage: true,
    });
  }
  expect(seriesReads).toBeGreaterThan(0);
  const collectionPin = collection.getByRole('button', {
    name: 'Keep Collection Open',
  });
  await collectionPin.click();
  await expect(collectionPin).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(page.getByTestId('book-series-collections')).toHaveAttribute(
    'open',
    ''
  );
  await expect(page.getByTestId('book-series-550')).toBeVisible();
  await collectionPin.click();
  await page.reload();
  await expect(page.getByTestId('book-series-collections')).not.toHaveAttribute(
    'open',
    ''
  );
  expect(writes).toEqual([
    { details: false, subjectTags: false },
    { collection: true },
    { collection: false },
  ]);
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth
    )
  ).toBe(true);
});

test('subject tags share browser visibility and open filtered video discovery', async ({
  page,
}) => {
  await fixtures(page);
  const keywords = [{ id: 73, name: 'Space travel' }];
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: {
        id: 1,
        displayName: 'Viewer',
        permissions: 2,
        settings: {
          detailDisclosureSubjectTagsPinned: true,
          detailDisclosurePins: { tv: { subjectTags: true } },
        },
      },
    })
  );
  await page.route('**/api/v1/movie/101', (route) =>
    route.fulfill({ json: { ...movie, keywords } })
  );
  await page.route('**/api/v1/tv/202', (route) =>
    route.fulfill({
      json: {
        ...movie,
        id: 202,
        mediaType: 'tv',
        name: 'Fixture Series',
        seasons: [],
        keywords,
      },
    })
  );
  await page.goto(testAppPath('/movie/101'));
  const tag = page.getByRole('link', { name: 'Space travel' });
  const toggle = page.getByRole('button', { name: 'Show Subject Tags' });
  await expect(tag).toBeVisible();
  await toggle.click();
  await expect(tag).toBeHidden();
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(tag).toBeHidden();
  await page.goto(testAppPath('/tv/202'));
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  const filtered = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname.endsWith('/discover/tv') &&
      url.searchParams.get('keywords') === '73'
    );
  });
  await tag.click();
  await filtered;
  await expectAppUrl(page, /\/series\?keywords=73$/);
  const clear = page.getByRole('button', { name: 'Clear Subject Tag' });
  await clear.click();
  await expectAppUrl(page, /\/series$/);
});

test('music album Details and Artists remember scoped pins', async ({
  page,
}) => {
  await fixtures(page);
  const album = '397b4ce9-89a1-41f8-9599-68983ee4a767';
  const artist = '934ebb1e-9e64-4a2d-abc2-8aea39d7b50c';
  const settings = {
    detailDisclosurePins: {
      music: { details: false, artists: false, subjectTags: false },
    },
  };
  const writes: unknown[] = [];
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: { id: 1, displayName: 'Viewer', permissions: 2, settings },
    })
  );
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        musicEnabled: true,
        enabledMediaCategories: { music: true },
      },
    })
  );
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { enabledMediaCategories: { music: true } } })
  );
  await page.route('**/api/v1/service/lidarr**', (route) =>
    route.fulfill({ json: [] })
  );
  await page.route(`**/api/v1/music/${album}`, (route) =>
    route.fulfill({
      json: {
        id: album,
        title: 'Fixture Album',
        artist: { id: artist, name: 'Fixture Artist', area: 'Fixture City' },
        releaseDate: '2024-02-03',
        recordLabel: 'Fixture Records',
        type: 'Album',
        tags: {
          releaseGroup: [
            { tag: 'Progressive rock', count: 12 },
            { tag: 'Duplicate', count: 5 },
          ],
          artist: [
            { tag: 'Ambient', count: 8 },
            { tag: 'DUPLICATE', count: 7 },
          ],
        },
        'artist-credit': [{ name: 'Fixture Artist', artist: { id: artist } }],
        tracks: [
          {
            position: 1,
            name: 'Fixture Track',
            length: 180000,
            recordingMbid: 'fixture-recording-1',
            artists: [
              { mbid: artist, name: 'Fixture Artist' },
              {
                mbid: 'fixture-featured-artist',
                name: 'Featured Artist',
              },
            ],
          },
        ],
      },
    })
  );
  await page.route(
    '**/api/v1/user/1/settings/detail-disclosures/music',
    (route) => {
      const body = route.request().postDataJSON();
      writes.push(body);
      Object.assign(settings.detailDisclosurePins.music, body);
      return route.fulfill({ json: settings.detailDisclosurePins.music });
    }
  );

  await page.goto(testAppPath(`/music/${album}`));
  const details = page
    .locator('details.adv')
    .filter({ hasText: 'Album Details' });
  await expect(
    page.getByRole('heading', { name: 'Fixture Album' })
  ).toBeVisible();
  await expect(details).toBeVisible();
  await expect(details).not.toHaveAttribute('open', '');
  await details.locator('summary').click();
  await expect(details).toContainText('Fixture Records');
  // one Credits & Details box holds the facts, the artists and the tags
  await expect(details.locator('summary')).toHaveText('Credits & Details');
  const pin = details.getByRole('button', {
    name: 'Keep Credits & Details Open',
  });
  await pin.click();
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  const restored = page
    .locator('details.adv')
    .filter({ hasText: 'Album Details' });
  await expect(restored).toHaveAttribute('open', '');
  await expect(restored).toContainText('Fixture Records');

  const artists = page.getByTestId('music-artist-list');
  await expect(artists).toBeVisible();
  await expect(
    artists.getByRole('link', { name: 'Fixture Artist · Album Artist' })
  ).toHaveAttribute('href', testAppPath(`/artist/${artist}`));
  await expect(
    artists.getByRole('link', { name: 'Featured Artist · Track Artist' })
  ).toHaveAttribute('href', testAppPath('/artist/fixture-featured-artist'));
  const artistCapture = process.env.LUMEN_MUSIC_ARTISTS_PARITY_CAPTURE;
  if (artistCapture) {
    await page.screenshot({
      path: `${artistCapture}-open-${test.info().project.name}.png`,
      fullPage: true,
    });
  }
  const tags = page.getByTestId('music-subject-tags');
  const capture = process.env.LUMEN_MUSIC_SUBJECT_TAGS_CAPTURE;
  await expect(
    tags.getByRole('link', { name: 'Progressive rock', exact: true })
  ).toHaveAttribute('href', testAppPath('/music?genre=Progressive%20rock'));
  await expect(
    tags.getByRole('link', { name: 'DUPLICATE', exact: true })
  ).toHaveAttribute('href', testAppPath('/music?genre=DUPLICATE'));
  await expect(
    tags.getByRole('link', { name: 'Duplicate', exact: true })
  ).toHaveCount(0);
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth
    )
  ).toBe(true);
  if (capture) {
    await page.screenshot({
      path: `${capture}-open-${test.info().project.name}.png`,
      fullPage: true,
    });
  }
  // closing it for good also clears the old Artists and Subject Tags choices
  await pin.click();
  await expect(restored).not.toHaveAttribute('open', '');
  await page.reload();
  await expect(restored).not.toHaveAttribute('open', '');
  // an Artists box kept open before the merge still opens it
  settings.detailDisclosurePins.music.artists = true;
  await page.reload();
  await expect(restored).toHaveAttribute('open', '');
  await expect(pin).toHaveAttribute('aria-pressed', 'true');
  await pin.click();
  await page.reload();
  await expect(restored).not.toHaveAttribute('open', '');
  expect(writes).toEqual([
    { details: true },
    { details: false, artists: false, subjectTags: false },
    { details: false, artists: false, subjectTags: false },
  ]);
});

test('person filmography keeps complete cast and crew groups and sorts before filtering', async ({
  page,
}) => {
  await fixtures(page);
  const cast = Array.from({ length: 26 }, (_, index) => ({
    id: 900 + index,
    title: `Film ${index + 1}`,
    mediaType: 'movie',
    voteCount: index + 1,
    character: 'Pilot',
  }));
  await page.route('**/api/v1/person/39', (route) =>
    route.fulfill({
      json: { id: 39, name: 'Fixture Person', knownForDepartment: 'Acting' },
    })
  );
  await page.route('**/api/v1/person/39/combined_credits', (route) =>
    route.fulfill({
      json: {
        cast: [
          ...cast,
          { ...cast[0], character: 'Captain' },
          { id: 900, name: 'Fixture Series', mediaType: 'tv' },
        ],
        crew: [{ ...cast[0], job: 'Director' }],
      },
    })
  );
  await page.goto(testAppPath('/person/39'));
  const castSection = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Cast', exact: true }) })
    .filter({
      hasNot: page.getByRole('heading', { name: 'Credits', exact: true }),
    });
  // a long filmography shows its first titles; Show all opens the rest in place
  await expect(castSection.locator('.poster')).toHaveCount(12);
  await castSection.getByRole('button', { name: 'Show all (27)' }).click();
  await expect(castSection.locator('.poster')).toHaveCount(27);
  await expect(castSection.locator('a.hit').first()).toHaveAccessibleName(
    'Film 26'
  );
  await expect(castSection.locator('a.hit').last()).toHaveAccessibleName(
    'Fixture Series'
  );
  await expect(castSection.getByText('Pilot · Captain')).toBeVisible();
  await expect(page.getByText('Director', { exact: true })).toBeVisible();
  await page.getByLabel('Sort Credits').selectOption('title.asc');
  await expect(castSection.locator('a.hit').nth(1)).toHaveAccessibleName(
    'Film 2'
  );
  await page.getByLabel('Media Type').selectOption('tv');
  await expect(castSection.locator('a.hit')).toHaveCount(1);
  await expect(castSection.locator('a.hit')).toHaveAttribute(
    'href',
    testAppPath('/tv/900')
  );
  await expect(
    page.getByRole('heading', { name: 'Crew', exact: true })
  ).toHaveCount(0);
});

test('person bulk requests confirm the exact unique movie list and stop on quota', async ({
  page,
}) => {
  await fixtures(page);
  const movies = Array.from({ length: 205 }, (_, index) => ({
    id: index + 200,
    title: `Film ${index + 1}`,
    mediaType: 'movie',
  }));
  const writes: number[][] = [];
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'SeerrNG',
        personMovieBulkRequestsEnabled: true,
      },
    })
  );
  await page.route('**/api/v1/person/39', (route) =>
    route.fulfill({ json: { id: 39, name: 'Fixture Person' } })
  );
  await page.route('**/api/v1/person/39/combined_credits', (route) =>
    route.fulfill({
      json: { cast: movies, crew: [movies[0], { id: 9999, mediaType: 'tv' }] },
    })
  );
  await page.route('**/api/v1/request/person-movies', (route) => {
    const { movieIds } = route.request().postDataJSON();
    writes.push(movieIds);
    return route.fulfill({
      json:
        writes.length === 1
          ? {
              created: movieIds.slice(0, 99),
              skipped: [{ movieId: movieIds[99] }],
              failed: [],
            }
          : {
              created: [],
              skipped: [],
              failed: movieIds.map((movieId: number) => ({ movieId })),
              stoppedReason: 'Quota exhausted',
            },
    });
  });

  await page.goto(testAppPath('/person/39'));
  const open = page.getByRole('button', { name: 'Request All Movies' });
  await open.click();
  await expect(page.getByRole('alertdialog')).toContainText(
    '205 credited movies'
  );
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(writes).toHaveLength(0);
  await open.click();
  await page.getByRole('button', { name: 'Request All', exact: true }).click();
  await expect(
    page.locator('header .note').filter({
      hasText: '99 submitted · 1 skipped · 100 failed · 5 not submitted',
    })
  ).toBeVisible();
  expect(writes).toEqual([
    movies.slice(0, 100).map(({ id }) => id),
    movies.slice(100, 200).map(({ id }) => id),
  ]);
});

test('instance request settings save only changed policy flags and retain failed edits', async ({
  page,
}, info) => {
  await fixtures(page);
  let enabled = false;
  let enable4k = true;
  let admin = true;
  let reject = true;
  let staleReadback = false;
  let staleReadbackUsed = false;
  const writes: unknown[] = [];
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: { id: 1, displayName: 'Viewer', permissions: admin ? 2 : 32 },
    })
  );
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'SeerrNG',
        personMovieBulkRequestsEnabled: enabled,
        enable4k,
      },
    })
  );
  await page.route('**/api/v1/settings/main', (route) => {
    // Request Defaults reads the current settings when it opens
    if (route.request().method() !== 'POST') {
      if (staleReadback) {
        staleReadback = false;
        return route.fulfill({
          json: { personMovieBulkRequestsEnabled: false, enable4k },
        });
      }
      return route.fulfill({
        json: { personMovieBulkRequestsEnabled: enabled, enable4k },
      });
    }
    const body = route.request().postDataJSON();
    writes.push(body);
    if (reject) return route.fulfill({ status: 503, json: {} });
    enabled = body.personMovieBulkRequestsEnabled ?? enabled;
    enable4k = body.enable4k ?? enable4k;
    if (!staleReadbackUsed) {
      staleReadback = true;
      staleReadbackUsed = true;
    }
    return route.fulfill({
      json: { personMovieBulkRequestsEnabled: enabled, enable4k },
    });
  });
  await page.goto(testAppPath('/me/lumen'));
  await openSections(page);
  await page.getByRole('link', { name: 'Request Defaults' }).click();
  // the link opens the exact setting (settings round 6)
  await expectAppUrl(page, /\/admin\/requests#instance-request-settings$/);
  const flag = page.getByRole('checkbox', {
    name: 'Allow Requesting All Movies From a Person Page',
  });
  const save = page.getByRole('button', {
    name: 'Save Instance Request Settings',
  });
  await expect(flag).toBeVisible();
  await expect(flag).not.toBeChecked();
  await flag.check();
  await save.click();
  await expect(
    page.getByText('Could not save the instance request settings. Try again.')
  ).toBeVisible();
  await expect(flag).toBeChecked();
  await page.screenshot({
    path: info.outputPath('request-settings-write-failure.png'),
    fullPage: true,
  });
  reject = false;
  await save.click();
  await expect(
    page.getByText('Could not confirm the saved request settings.')
  ).toBeVisible();
  await expect(flag).toBeChecked();
  await page.screenshot({
    path: info.outputPath('request-settings-readback-failure.png'),
    fullPage: true,
  });
  await save.click();
  await expect(
    page.getByText('Instance request settings saved.')
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath('request-settings-recovered.png'),
    fullPage: true,
  });
  await expect(save).toBeDisabled();
  await flag.uncheck();
  await page
    .getByRole('checkbox', { name: 'Enable 4K', exact: true })
    .uncheck();
  await save.click();
  await expect(
    page.getByText('Instance request settings saved.')
  ).toBeVisible();
  expect(writes).toEqual([
    { personMovieBulkRequestsEnabled: true },
    { personMovieBulkRequestsEnabled: true },
    { personMovieBulkRequestsEnabled: true },
    { personMovieBulkRequestsEnabled: false, enable4k: false },
  ]);
  admin = false;
  await page.reload();
  // members get a plain "for admins" page instead of being sent away
  await expect(
    page.getByRole('heading', { name: 'This page is for admins' })
  ).toBeVisible();
  await expect(flag).toHaveCount(0);
});

test('series specials follow the instance request policy', async ({ page }) => {
  await fixtures(page);
  let specials = false;
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'SeerrNG',
        enableSpecialEpisodes: specials,
        partialRequestsEnabled: true,
      },
    })
  );
  await page.route('**/api/v1/tv/202', (route) =>
    route.fulfill({
      json: {
        ...movie,
        id: 202,
        name: 'Fixture Series',
        mediaType: 'tv',
        seasons: [
          { id: 20, seasonNumber: 0, episodeCount: 1 },
          { id: 21, seasonNumber: 1, episodeCount: 2 },
        ],
      },
    })
  );
  await page.route('**/api/v1/settings/main', (route) => {
    if (route.request().method() !== 'POST')
      return route.fulfill({ json: { enableSpecialEpisodes: specials } });
    const body = route.request().postDataJSON();
    expect(body).toEqual({ enableSpecialEpisodes: true });
    specials = true;
    return route.fulfill({ json: { enableSpecialEpisodes: specials } });
  });
  await page.goto(testAppPath('/tv/202'));
  await expect(page.getByText('Season 1', { exact: true })).toBeVisible();
  await expect(page.getByText('Specials', { exact: true })).toHaveCount(0);
  await page.goto(testAppPath('/admin/requests'));
  await page
    .getByRole('checkbox', { name: 'Allow Special Episode Requests' })
    .check();
  await page
    .getByRole('button', { name: 'Save Instance Request Settings' })
    .click();
  await expect(
    page.getByText('Instance request settings saved.')
  ).toBeVisible();
  await page.goto(testAppPath('/tv/202'));
  await expect(page.getByText('Specials', { exact: true })).toBeVisible();
});

test('episode availability loads on demand and switches source results with the season', async ({
  page,
}) => {
  await fixtures(page);
  const reads: number[] = [];
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: { applicationTitle: 'SeerrNG', trackEpisodeAvailability: true },
    })
  );
  await page.route('**/api/v1/tv/202', (route) =>
    route.fulfill({
      json: {
        ...movie,
        id: 202,
        mediaType: 'tv',
        name: 'Fixture Series',
        seasons: [
          { id: 21, seasonNumber: 1, episodeCount: 2 },
          { id: 22, seasonNumber: 2, episodeCount: 1 },
        ],
      },
    })
  );
  await page.route('**/api/v1/tv/202/season/*', (route) => {
    const season = Number(
      new URL(route.request().url()).pathname.split('/').at(-1)
    );
    reads.push(season);
    return route.fulfill({
      json: {
        episodes:
          season === 1
            ? [
                {
                  episodeNumber: 1,
                  name: 'Pilot',
                  availabilitySources: [
                    { sourceType: 'plex', hd: true, fourK: false },
                  ],
                },
                { episodeNumber: 2, name: 'Second' },
              ]
            : [
                {
                  episodeNumber: 1,
                  name: 'Return',
                  sonarrAvailability: { hd: false, fourK: true },
                },
              ],
      },
    });
  });
  await page.goto(testAppPath('/tv/202'));
  const summary = page.getByText('Episode Availability', { exact: true });
  await expect(summary).toBeVisible();
  expect(reads).toEqual([]);
  await summary.click();
  await expect(page.getByText('Plex HD', { exact: true })).toBeVisible();
  await expect(
    page.getByText('No file reported', { exact: true })
  ).toBeVisible();
  await page.getByLabel('Availability Season').selectOption('2');
  await expect(page.getByText('Sonarr 4K', { exact: true })).toBeVisible();
  await expect(page.getByText('Plex HD', { exact: true })).toHaveCount(0);
  expect(reads).toEqual([1, 2]);
});

test('episode availability labels follow the saved locale', async ({
  page,
}) => {
  await fixtures(page);
  const locales = {
    en: {
      title: 'Episode Availability',
      season: 'Availability Season',
      loading: 'Loading episodes…',
      failure: 'Could not load episode availability',
      retry: 'Retry',
      empty: 'No file reported',
      source: 'Plex HD',
    },
    fr: {
      title: 'Disponibilité des épisodes',
      season: 'Saison pour la disponibilité',
      loading: 'Chargement des épisodes…',
      failure: 'Impossible de charger la disponibilité des épisodes',
      retry: 'Réessayer',
      empty: 'Aucun fichier signalé',
      source: 'Plex HD',
    },
    ar: {
      title: 'توفر الحلقات',
      season: 'الموسم المطلوب لعرض التوفر',
      loading: 'جارٍ تحميل الحلقات…',
      failure: 'تعذر تحميل توفر الحلقات',
      retry: 'إعادة المحاولة',
      empty: 'لا يوجد ملف مُبلّغ عنه',
      source: 'Plex HD',
    },
  } as const;
  let locale: keyof typeof locales = 'en';
  let mediaId = 202;
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { locale } })
  );
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: { applicationTitle: 'SeerrNG', trackEpisodeAvailability: true },
    })
  );
  await page.route('**/api/v1/tv/*', (route) =>
    route.fulfill({
      json: {
        ...movie,
        id: mediaId,
        mediaType: 'tv',
        name: 'Fixture Series',
        seasons: [{ id: 21, seasonNumber: 1, episodeCount: 2 }],
      },
    })
  );
  let failNextEpisodeRead = true;
  let releaseEpisodeRead: (() => void) | undefined;
  await page.route('**/api/v1/tv/*/season/1', (route) => {
    if (failNextEpisodeRead) {
      failNextEpisodeRead = false;
      return new Promise<void>((resolve) => {
        releaseEpisodeRead = resolve;
      }).then(() =>
        route.fulfill({ status: 503, json: { message: 'fixture failure' } })
      );
    }
    return route.fulfill({
      json: {
        episodes: [
          {
            episodeNumber: 1,
            name: 'Pilot',
            availabilitySources: [
              { sourceType: 'plex', hd: true, fourK: false },
            ],
          },
          { episodeNumber: 2, name: 'Second' },
        ],
      },
    });
  });

  for (const [index, [entryLocale, copy]] of Object.entries(
    locales
  ).entries()) {
    // Change the fixture's saved locale before loading the detail again.
    locale = entryLocale as keyof typeof locales;
    mediaId = 202 + index;
    failNextEpisodeRead = true;
    await page.goto(testAppPath(`/tv/${mediaId}`));
    await page.getByText(copy.title, { exact: true }).click();
    await expect(page.getByText(copy.loading, { exact: true })).toBeVisible();
    releaseEpisodeRead?.();
    await expect(page.getByText(copy.failure, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: copy.retry, exact: true }).click();
    await expect(page.getByLabel(copy.season)).toBeVisible();
    await expect(page.getByText(copy.source, { exact: true })).toBeVisible();
    await expect(page.getByText(copy.empty, { exact: true })).toBeVisible();
    const capture = process.env.LUMEN_TV_AVAILABILITY_CAPTURE;
    if (capture) {
      await page
        .getByText(copy.title, { exact: true })
        .scrollIntoViewIfNeeded();
      await page.screenshot({
        path: `${capture}-${locale}-${page.context().pages().length}-${page.viewportSize()?.width}.png`,
      });
    }
  }
});

test('series watch rule keeps the rejected selection and links playback accounts', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({ json: { tvSeasonWatchGateEnabled: true } })
  );
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: {
        id: 2,
        displayName: 'Viewer',
        permissions: 32,
        tvSeasonWatchGateStatus: 'enabled',
      },
    })
  );
  await page.route('**/api/v1/tv/202', (route) =>
    route.fulfill({
      json: {
        ...movie,
        id: 202,
        name: 'Fixture Series',
        mediaType: 'tv',
        seasons: [
          { id: 21, seasonNumber: 1, episodeCount: 2 },
          { id: 22, seasonNumber: 2, episodeCount: 2 },
        ],
      },
    })
  );
  let body: unknown;
  await page.route('**/api/v1/request', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    body = route.request().postDataJSON();
    return route.fulfill({
      status: 403,
      json: {
        code: 'TV_SEASON_WATCH_GATE',
        reason: 'account-required',
        message: 'Link your playback account before requesting a later season.',
      },
    });
  });
  await page.goto(testAppPath('/tv/202'));
  await expect(
    page.getByText('Later seasons may require', { exact: false })
  ).toBeVisible();
  const first = page.getByRole('checkbox', { name: /Season 1/ });
  const second = page.getByRole('checkbox', { name: /Season 2/ });
  await expect(second).toBeVisible();
  if ((await first.getAttribute('aria-checked')) === 'true')
    await first.click();
  if ((await second.getAttribute('aria-checked')) === 'false')
    await second.click();
  await page
    .getByRole('button', { name: 'Request 1 season', exact: true })
    .filter({ visible: true })
    .first()
    .click();
  const alert = page.getByRole('alert').filter({
    hasText: 'Link your playback account before requesting a later season.',
  });
  await expect(alert).toBeVisible();
  await expect(
    alert.getByRole('link', { name: 'Link Account' })
  ).toHaveAttribute('href', testAppPath('/me/account/linked-accounts'));
  await expect(second).toHaveAttribute('aria-checked', 'true');
  expect(body).toMatchObject({ mediaType: 'tv', mediaId: 202, seasons: [2] });
  await second.click();
  await expect(alert).toHaveCount(0);
});

test('whole-series confirmation reports the seasons SeerrNG accepted', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'SeerrNG',
        partialRequestsEnabled: false,
        tvSeasonWatchGateEnabled: true,
      },
    })
  );
  await page.route('**/api/v1/tv/202', (route) =>
    route.fulfill({
      json: {
        ...movie,
        id: 202,
        name: 'Fixture Series',
        mediaType: 'tv',
        seasons: [
          { id: 21, seasonNumber: 1, episodeCount: 2 },
          { id: 22, seasonNumber: 2, episodeCount: 2 },
        ],
        mediaInfo: { status: 4, seasons: [{ seasonNumber: 1, status: 5 }] },
      },
    })
  );
  let body: unknown;
  await page.route('**/api/v1/request', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    body = route.request().postDataJSON();
    return route.fulfill({
      status: 201,
      json: { id: 77, seasons: [{ seasonNumber: 2 }] },
    });
  });
  await page.goto(testAppPath('/tv/202'));
  await page
    .getByRole('button', { name: 'Request 1 season', exact: true })
    .filter({ visible: true })
    .first()
    .click();
  await expect(
    page.getByText('Requested Fixture Series · Season 2')
  ).toBeVisible();
  expect(body).toMatchObject({ mediaType: 'tv', mediaId: 202, seasons: 'all' });
});

test('quick series requests report accepted seasons', async ({ page }) => {
  await fixtures(page);
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ json: { id: 3, displayName: 'Viewer', permissions: 32 } })
  );
  await page.route('**/api/v1/discover/tv?*', (route) =>
    route.fulfill({
      json: paged([
        {
          ...movie,
          id: 202,
          title: undefined,
          name: 'Fixture Series',
          mediaType: 'tv',
        },
      ]),
    })
  );
  await page.route('**/api/v1/request', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    expect(route.request().postDataJSON()).toMatchObject({
      mediaId: 202,
      seasons: 'all',
    });
    return route.fulfill({
      status: 201,
      json: { id: 77, seasons: [{ seasonNumber: 1 }] },
    });
  });
  await page.goto(testAppPath('/series'));
  const card = page.locator('.poster', { hasText: 'Fixture Series' }).first();
  await card.hover();
  const overlay = card.getByRole('button', { name: 'Request', exact: true });
  const touch = card.getByRole('button', {
    name: 'Request Fixture Series (entire series)',
  });
  await ((await overlay.isVisible()) ? overlay : touch).click();
  await expect(
    page.getByText('Requested Fixture Series · Season 1')
  ).toBeVisible();
});

for (const use4k of [false, true]) {
  test(`Coming Soon reports accepted seasons ${use4k ? 'through the 4K sheet' : 'from the row action'}`, async ({
    page,
  }) => {
    await fixtures(page);
    await page.route('**/api/v1/auth/me', (route) =>
      route.fulfill({
        json: {
          id: 3,
          displayName: 'Viewer',
          permissions: 32 | (use4k ? 4096 : 0),
        },
      })
    );
    await page.route('**/api/v1/settings/public', (route) =>
      route.fulfill({
        json: { applicationTitle: 'SeerrNG', series4kEnabled: use4k },
      })
    );
    await page.route('**/api/v1/discover/tv/upcoming?page=*', (route) =>
      route.fulfill({
        json: paged([
          {
            ...movie,
            id: 202,
            title: undefined,
            name: 'Upcoming Fixture',
            mediaType: 'tv',
            firstAirDate: '2099-01-01',
          },
        ]),
      })
    );
    const writes: unknown[] = [];
    await page.route('**/api/v1/request', (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      writes.push(route.request().postDataJSON());
      return route.fulfill({
        status: 201,
        json: { id: 77, seasons: [{ seasonNumber: 1 }] },
      });
    });

    await page.goto(testAppPath('/soon'));
    await page
      .locator('.si')
      .filter({ hasText: 'Upcoming Fixture' })
      .getByRole('button', { name: 'Request', exact: true })
      .click();
    if (use4k) {
      const sheet = page.getByRole('dialog', {
        name: 'Request Upcoming Fixture',
      });
      await sheet.getByRole('button', { name: '4K', exact: true }).click();
      await sheet.getByRole('button', { name: 'Request in 4K' }).click();
    }
    await expect(
      page.getByText(
        `Requested Upcoming Fixture${use4k ? ' in 4K' : ''} · Season 1`
      )
    ).toBeVisible();
    expect(writes).toEqual([
      {
        mediaType: 'tv',
        mediaId: 202,
        seasons: 'all',
        // the 4K sheet asks members to choose new seasons on the series page
        ...(use4k ? { is4k: true, monitorFutureSeasons: false } : {}),
      },
    ]);
  });
}

test('featured series can retry a watch-rule rejection and confirm accepted seasons', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({ json: { tvSeasonWatchGateEnabled: true } })
  );
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ json: { id: 3, displayName: 'Viewer', permissions: 32 } })
  );
  await page.route('**/api/v1/discover/trending', (route) =>
    route.fulfill({
      json: paged([
        {
          ...movie,
          id: 202,
          title: undefined,
          name: 'Featured Series',
          mediaType: 'tv',
        },
      ]),
    })
  );
  const writes: unknown[] = [];
  await page.route('**/api/v1/request', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    writes.push(route.request().postDataJSON());
    return writes.length === 1
      ? route.fulfill({
          status: 403,
          json: {
            code: 'TV_SEASON_WATCH_GATE',
            message: 'Finish the previous season first.',
          },
        })
      : route.fulfill({
          status: 201,
          json: { id: 77, seasons: [{ seasonNumber: 2 }] },
        });
  });

  await page.goto(testAppPath('/'));
  const card = page.locator('.feat').filter({ hasText: 'Featured Series' });
  const request = card.getByRole('button', {
    name: 'Request Series',
    exact: true,
  });
  await request.click();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: 'Finish the previous season first.' })
  ).toBeVisible();
  await expect(request).toBeEnabled();
  await request.click();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: 'Requested Featured Series · Season 2' })
  ).toBeVisible();
  await expect(request).toHaveCount(0);
  // members' one-tap series requests leave new seasons for the series page
  const expected = {
    mediaType: 'tv',
    mediaId: 202,
    seasons: 'all',
    monitorFutureSeasons: false,
  };
  expect(writes).toEqual([expected, expected]);
});

test('Coming Soon applies shared availability without reopening requests', async ({
  page,
}) => {
  await fixtures(page);
  await page.clock.install();
  let mode = 'distinguish';
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({ json: { otherUsersAvailability: mode } })
  );
  await page.route('**/api/v1/discover/movies/upcoming?page=*', (route) =>
    route.fulfill({
      json: paged([
        {
          ...movie,
          releaseDate: '2099-01-01',
          mediaInfo: {
            ...available,
            viewerRequestCoverage: { standard: false },
          },
        },
        {
          ...movie,
          id: 102,
          title: 'Unrequested Film',
          releaseDate: '2099-01-02',
        },
      ]),
    })
  );
  await page.goto(testAppPath('/soon?media=movie'));
  const row = page
    .locator('.si')
    .filter({ has: page.getByRole('link', { name: movie.title }) });
  await expect(row.getByText('Available to Other Users')).toBeVisible();
  await expect(row.getByRole('button', { name: 'Request' })).toHaveCount(0);
  mode = 'hide';
  await page.clock.fastForward(16_000);
  await page.reload();
  await expect(row.getByRole('link', { name: movie.title })).toBeVisible();
  await expect(row.getByText('Available to Other Users')).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Request' })).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Request', exact: true })
  ).toBeVisible();
});

test('adult scene details keep the catalog and default request sources distinct', async ({
  page,
}) => {
  await fixtures(page);
  const scene = '12345678-1234-4123-8123-123456789abc';
  const writes: unknown[] = [];
  const reads: string[] = [];
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: { id: 3, displayName: 'Viewer', permissions: 140737488355328 },
    })
  );
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: { adultEnabled: true, enabledMediaCategories: { adult: true } },
    })
  );
  await page.route('**/api/v1/service/whisparr', (route) =>
    route.fulfill({
      json: [
        { id: 1, isDefault: true },
        { id: 2, isDefault: false },
      ],
    })
  );
  await page.route(`**/api/v1/adult/${scene}?*`, (route) => {
    const source =
      new URL(route.request().url()).searchParams.get('serverId') ?? '';
    reads.push(source);
    return route.fulfill({
      json: {
        id: scene,
        mediaType: 'adult',
        title: source === '2' ? 'Catalog Scene' : 'Default Scene',
        serviceId: Number(source),
        performers: [],
        mediaInfo: undefined,
      },
    });
  });
  await page.route('**/api/v1/request', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    writes.push(route.request().postDataJSON());
    return route.fulfill({ json: { id: 4 } });
  });
  await page.goto(testAppPath(`/adult/${scene}?serverId=2`));
  await expect(
    page.getByRole('heading', { name: 'Catalog Scene' })
  ).toBeVisible();
  const actions = page.getByRole('button', { name: 'Request', exact: true });
  await actions.filter({ visible: true }).click();
  await page
    .getByRole('alertdialog', { name: 'Request Adult Scene' })
    .getByRole('button', { name: 'Request', exact: true })
    .click();
  await expect
    .poll(() => writes)
    .toEqual([{ mediaType: 'adult', mediaId: scene }]);
  expect(reads.sort()).toEqual(['1', '2']);
});

for (const format of ['audiobook', 'both'] as const) {
  test(`book requests reopen the Bookshelf title for ${format}`, async ({
    page,
  }) => {
    await fixtures(page);
    await page.route('**/api/v1/request?*', (route) =>
      route.fulfill({
        json: {
          pageInfo: { pages: 1, results: 1 },
          results: [
            {
              id: 615,
              type: 'book',
              status: 1,
              bookFormat: format,
              is4k: false,
              seasons: [],
              createdAt: '2026-11-08T12:00:00Z',
              requestedBy: { id: 1, displayName: 'Owner' },
              media: {
                mediaType: 'book',
                status: 1,
                identifiers: [
                  { provider: 'bookshelf', value: 'bookshelf:1:fixture' },
                ],
              },
            },
          ],
        },
      })
    );
    await page.route('**/api/v1/book/bookshelf%3A1%3Afixture', (route) =>
      route.fulfill({
        json: { id: 'bookshelf:1:fixture', title: 'Requested Audiobook' },
      })
    );
    await page.route('**/api/v1/request/status/615', (route) =>
      route.fulfill({
        json: {
          request: {
            id: 615,
            type: 'book',
            status: 1,
            bookFormat: format,
            seasons: [],
            requestedBy: { id: 1, displayName: 'Owner' },
            media: {
              mediaType: 'book',
              status: 1,
              identifiers: [
                { provider: 'bookshelf', value: 'bookshelf:1:fixture' },
              ],
            },
          },
          current: { stage: 'requested', attempt: 1 },
          history: { results: [], total: 0 },
        },
      })
    );
    await page.goto(testAppPath('/requests?tab=active'));
    await expect(
      page.getByText(
        format === 'both' ? /^Ebook and Audiobook · / : /^Audiobook · /
      )
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Requested Audiobook', exact: true })
    ).toHaveAttribute(
      'href',
      testAppPath(
        `/book/bookshelf%3A1%3Afixture?${format === 'audiobook' ? 'f=audio&' : ''}lookupTitle=Requested+Audiobook`
      )
    );
    await page.goto(testAppPath('/requests?requestId=615'));
    const history = page.getByRole('dialog', { name: 'History' });
    await expect(
      history.getByRole('link', { name: 'Open Title' })
    ).toHaveAttribute(
      'href',
      testAppPath(
        `/book/bookshelf%3A1%3Afixture?${format === 'audiobook' ? 'f=audio&' : ''}lookupTitle=Requested+Audiobook`
      )
    );
    await expect(
      history.getByText(
        format === 'both' ? 'Ebook and Audiobook' : 'Audiobook',
        { exact: true }
      )
    ).toBeVisible();
  });
}

test('adult request links use the saved Whisparr destination', async ({
  page,
}) => {
  await fixtures(page);
  const scene = '12345678-1234-4123-8123-123456789abc';
  await page.route('**/api/v1/request?*', (route) =>
    route.fulfill({
      json: {
        pageInfo: { pages: 1, results: 1 },
        results: [
          {
            id: 614,
            type: 'adult',
            status: 1,
            serverId: 2,
            is4k: false,
            seasons: [],
            createdAt: '2026-11-08T12:00:00Z',
            requestedBy: { id: 1, displayName: 'Owner' },
            media: {
              mediaType: 'adult',
              status: 1,
              identifiers: [{ provider: 'stashdb', value: scene }],
            },
          },
        ],
      },
    })
  );
  await page.route(`**/api/v1/adult/${scene}?serverId=2`, (route) =>
    route.fulfill({
      json: { id: scene, title: 'Destination Scene', serviceId: 2 },
    })
  );
  await page.goto(testAppPath('/requests?tab=active'));
  await expect(
    page.getByRole('link', { name: 'Destination Scene', exact: true })
  ).toHaveAttribute('href', testAppPath(`/adult/${scene}?serverId=2`));
});

test('Sportarr league details show paginated event availability', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: { sportsEnabled: true, enabledMediaCategories: { sports: true } },
    })
  );
  await page.route('**/api/v1/sportarr/lg-000123', (route) =>
    route.fulfill({
      json: {
        id: 'lg-000123',
        title: 'Fixture League',
        mediaType: 'sports',
        libraryState: 'monitored',
        eventsAvailable: true,
      },
    })
  );
  await page.route('**/api/v1/sportarr/lg-000123/events?*', (route) => {
    const requestedPage = Number(
      new URL(route.request().url()).searchParams.get('page')
    );
    const second = requestedPage === 2;
    return route.fulfill({
      json: {
        eventsAvailable: true,
        totalPages: 2,
        totalRecords: 51,
        results:
          requestedPage > 2
            ? []
            : [
                {
                  id: second ? 2 : 1,
                  title: second ? 'Final' : 'Opening Match',
                  monitored: true,
                  hasFile: !second,
                  fileCount: second ? 0 : 3,
                  quality: second ? undefined : 'HDTV',
                },
              ],
      },
    });
  });
  await page.goto(testAppPath('/sportarr/lg-000123'));
  await expect(
    page.getByRole('heading', { name: 'Fixture League' })
  ).toBeVisible();
  await expect(page.getByText('Opening Match')).toBeVisible();
  await expect(page.getByText('In Library · 3 files · HDTV')).toBeVisible();
  await expect(page.getByText('51 events', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Next Page' }).click();
  await expect(page.getByText('Final', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next Page' })).toBeDisabled();
  await expectAppUrl(page, /eventPage=2$/);
  await page.reload();
  await expect(page.getByText('Final', { exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.getByText('Opening Match')).toBeVisible();
  await page.goto(testAppPath('/sportarr/lg-000123?eventPage=9'));
  await expectAppUrl(page, /eventPage=2$/);
  await expect(page.getByText('Final', { exact: true })).toBeVisible();
});

test('Coming Soon restores its media scope and loads only the selected feeds', async ({
  page,
}) => {
  await fixtures(page);
  const reads: string[] = [];
  await page.route('**/api/v1/discover/*/upcoming?page=*', (route) => {
    const series = new URL(route.request().url()).pathname.includes('/tv/');
    reads.push(series ? 'tv' : 'movie');
    return route.fulfill({
      json: paged(
        series
          ? [
              {
                ...movie,
                id: 202,
                title: undefined,
                name: 'Upcoming Fixture Series',
                firstAirDate: '2099-01-01',
              },
            ]
          : [movie]
      ),
    });
  });
  await page.goto(testAppPath('/soon?media=tv'));
  const filters = page.getByRole('navigation', { name: 'Upcoming Media' });
  const series = page.getByRole('link', { name: 'Upcoming Fixture Series' });
  const film = page.getByRole('link', { name: 'The Test Film', exact: true });
  await expect(series).toBeVisible();
  await expect(filters.getByRole('link', { name: 'Series' })).toHaveAttribute(
    'aria-current',
    'page'
  );
  expect(reads).toEqual(['tv']);
  await filters.getByRole('link', { name: 'Movies' }).click();
  await expectAppUrl(page, /media=movie$/);
  await expect(film).toBeVisible();
  await expect(series).toHaveCount(0);
  expect(reads).toEqual(['tv', 'movie']);
  await page.goBack();
  await expect(series).toBeVisible();
  await expect(film).toHaveCount(0);
  await filters.getByRole('link', { name: 'All', exact: true }).click();
  await expect(film).toBeVisible();
  await expect(series).toBeVisible();
});

test('Coming Soon retries a failed series feed without dropping movies', async ({
  page,
}) => {
  await fixtures(page);
  let seriesReads = 0;
  let movieReads = 0;
  await page.route('**/api/v1/discover/movies/upcoming?page=*', (route) => {
    movieReads++;
    return route.fulfill({ json: paged([movie]) });
  });
  await page.route('**/api/v1/discover/tv/upcoming?page=*', (route) => {
    seriesReads++;
    return seriesReads === 1
      ? route.fulfill({
          status: 503,
          json: { message: 'Series feed unavailable.' },
        })
      : route.fulfill({
          json: paged([
            {
              ...movie,
              id: 202,
              title: undefined,
              name: 'Recovered Series',
              firstAirDate: '2099-01-01',
            },
          ]),
        });
  });

  await page.goto(testAppPath('/soon'));
  const title = page.getByRole('link', { name: 'The Test Film', exact: true });
  const alert = page
    .getByRole('alert')
    .filter({ hasText: 'Couldn’t load upcoming series' });
  await expect(title).toBeVisible();
  await expect(alert).toBeVisible();
  await expect(page.getByText('No upcoming titles found.')).toHaveCount(0);
  await alert.getByRole('button', { name: 'Retry' }).click();
  await expect(
    page.getByRole('link', { name: 'Recovered Series' })
  ).toBeVisible();
  await expect(title).toBeVisible();
  await expect(alert).toHaveCount(0);
  expect(movieReads).toBe(1);
});

test('movie genre exclusion survives reload and clears with All genres', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/genres/movie', (route) =>
    route.fulfill({ json: [{ id: 18, name: 'Drama' }] })
  );
  await page.goto(testAppPath('/movies?genre=18'));
  await openDiscoveryFilters(page);
  await page.getByRole('button', { name: 'Genres: Drama' }).click();
  const exclude = page.getByRole('button', { name: 'Exclude Selected Genres' });
  const query = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname.endsWith('/discover/movies') &&
      url.searchParams.get('excludeGenre') === 'true' &&
      url.searchParams.get('genre') === '18'
    );
  });
  await exclude.click();
  await query;
  await page.reload();
  await openDiscoveryFilters(page);
  await page.getByRole('button', { name: 'Genres: Exclude Drama' }).click();
  await expect(exclude).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'All genres', exact: true }).click();
  await expect(exclude).toBeDisabled();
  await expectAppUrl(page, /\/movies$/);
});

test('series discovery applies and clears decimal rating bounds', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto(testAppPath('/series?genre=18&excludeGenre=true'));
  await openMoreFilters(page);
  await page.getByLabel('Minimum Rating').fill('8.7');
  await page.getByLabel('Maximum Rating').fill('7.1');
  const apply = page.getByRole('button', { name: 'Apply Filters' });
  await expect(apply).toBeDisabled();
  await page.getByLabel('Minimum Rating').fill('6.2');
  const filtered = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname.endsWith('/discover/tv') &&
      url.searchParams.get('voteAverageGte') === '6.2' &&
      url.searchParams.get('voteAverageLte') === '7.1' &&
      url.searchParams.get('excludeGenre') === 'true'
    );
  });
  await apply.click();
  await filtered;
  await page.reload();
  await openMoreFilters(page);
  await expect(page.getByLabel('Minimum Rating')).toHaveValue('6.2');
  await page.getByLabel('Minimum Rating').fill('');
  await page.getByLabel('Maximum Rating').fill('');
  await apply.click();
  await expectAppUrl(page, /\/series\?genre=18&excludeGenre=true$/);
});

test('series streaming exclusion sends the selected providers and region', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/user/*/settings/main', (route) =>
    route.fulfill({ json: { streamingRegion: 'GB' } })
  );
  await page.route('**/api/v1/watchproviders/tv?watchRegion=CA', (route) =>
    route.fulfill({
      json: [
        { id: 8, name: 'Fixture Stream' },
        { id: 9, name: 'Second Stream' },
      ],
    })
  );
  await page.goto(testAppPath('/series?genre=18'));
  await openMoreFilters(page);
  await page
    .getByRole('button', { name: 'Streaming Services', exact: true })
    .click();
  await expect(page.getByLabel('Streaming Region')).toHaveValue('GB');
  await page.getByLabel('Streaming Region').fill('ca');
  const providers = page.getByRole('group', {
    name: 'Streaming Services',
    exact: true,
  });
  await providers.getByRole('checkbox', { name: 'Fixture Stream' }).check();
  await providers.getByRole('checkbox', { name: 'Second Stream' }).check();
  await page.getByLabel('Provider Match').selectOption('exclude');
  const query = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname.endsWith('/discover/tv') &&
      url.searchParams.get('watchProviders') === '8|9' &&
      url.searchParams.get('watchRegion') === 'CA' &&
      url.searchParams.get('watchProviderMode') === 'exclude'
    );
  });
  await page.getByRole('button', { name: 'Apply Streaming Filter' }).click();
  await query;
  await page.reload();
  await openMoreFilters(page);
  await page
    .getByRole('button', { name: 'Streaming Services (2)', exact: true })
    .click();
  await expect(page.getByLabel('Streaming Region')).toHaveValue('CA');
  await expect(page.getByLabel('Provider Match')).toHaveValue('exclude');
  await page.getByRole('button', { name: 'Clear Streaming Filter' }).click();
  await expectAppUrl(page, /\/series\?genre=18$/);
});

test('shared discovery links retain multiple included and excluded subject tags', async ({
  page,
}) => {
  await fixtures(page);
  const filtered = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname.endsWith('/discover/movies') &&
      url.searchParams.get('keywords') === '73,84' &&
      url.searchParams.get('excludeKeywords') === '99'
    );
  });
  await page.goto(
    testAppPath('/movies?keywords=73,84,73&excludeKeywords=99&genre=18')
  );
  await filtered;
  await page.getByRole('button', { name: 'Clear Subject Tag' }).click();
  await expectAppUrl(page, /\/movies\?genre=18$/);
});

test('discovery searches for subject tags and moves a tag between include and exclude', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/search/keyword?query=space', (route) =>
    route.fulfill({
      json: { results: [{ id: 73, name: 'Space travel' }], total_pages: 2 },
    })
  );
  await page.route('**/api/v1/search/keyword?query=space&page=2', (route) =>
    route.fulfill({
      json: { results: [{ id: 84, name: 'Space station' }], total_pages: 2 },
    })
  );
  await page.goto(testAppPath('/movies?genre=18'));
  await openMoreFilters(page);
  await page.getByRole('button', { name: 'Subject Tags', exact: true }).click();
  await page.getByLabel('Find Subject Tags').fill('space');
  await page.getByRole('button', { name: 'Find Tags' }).click();
  const tag = page.getByRole('button', { name: 'Space travel', exact: true });
  await tag.click();
  await expectAppUrl(page, /keywords=73/);
  await expect(tag).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Next Tag Page' }).click();
  await expect(
    page.getByRole('button', { name: 'Space station' })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Remove included Space travel' })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Previous Tag Page' }).click();
  await expect(tag).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('Tag Match').selectOption('exclude');
  await tag.click();
  await expectAppUrl(page, /\/movies\?genre=18&excludeKeywords=73$/);
  await page
    .getByRole('button', { name: 'Remove excluded Space travel' })
    .click();
  await expectAppUrl(page, /\/movies\?genre=18$/);
});

test('series status can be excluded and cleared without removing genre filters', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto(testAppPath('/series?genre=18'));
  await openDiscoveryFilters(page);
  const status = page.getByLabel('Series Status', { exact: true });
  await expect(status).toBeVisible();
  const exclude = page.getByRole('button', { name: 'Exclude Status' });
  await expect(exclude).toBeDisabled();
  await status.selectOption('0');
  const query = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname.endsWith('/discover/tv') &&
      url.searchParams.get('status') === '0' &&
      url.searchParams.get('excludeStatus') === 'true' &&
      url.searchParams.get('genre') === '18'
    );
  });
  await exclude.click();
  await query;
  await page.reload();
  await openDiscoveryFilters(page);
  await expect(exclude).toHaveAttribute('aria-pressed', 'true');
  await status.selectOption('');
  await expectAppUrl(page, /\/series\?genre=18$/);
});

test('series release dates use first-air bounds and clear independently', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto(testAppPath('/series?genre=18'));
  await openMoreFilters(page);
  await page.getByLabel('Released On or After').fill('2024-01-01');
  await page.getByLabel('Released On or Before').fill('2023-12-31');
  const apply = page.getByRole('button', { name: 'Apply Filters' });
  await expect(apply).toBeDisabled();
  await page.getByLabel('Released On or Before').fill('2024-12-31');
  const query = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname.endsWith('/discover/tv') &&
      url.searchParams.get('firstAirDateGte') === '2024-01-01' &&
      url.searchParams.get('firstAirDateLte') === '2024-12-31'
    );
  });
  await apply.click();
  await query;
  await page.reload();
  await openMoreFilters(page);
  await expect(page.getByLabel('Released On or After')).toHaveValue(
    '2024-01-01'
  );
  await page.getByLabel('Released On or After').fill('');
  await page.getByLabel('Released On or Before').fill('');
  await apply.click();
  await expectAppUrl(page, /\/series\?genre=18$/);
});

test('movie runtime filters use minute bounds and clear independently', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto(testAppPath('/movies?genre=18'));
  await openMoreFilters(page);
  await page.getByLabel('Minimum Runtime (Minutes)').fill('90');
  await page.getByLabel('Maximum Runtime (Minutes)').fill('120');
  const query = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname.endsWith('/discover/movies') &&
      url.searchParams.get('withRuntimeGte') === '90' &&
      url.searchParams.get('withRuntimeLte') === '120' &&
      url.searchParams.get('genre') === '18'
    );
  });
  await page.getByRole('button', { name: 'Apply Filters' }).click();
  await query;
  await page.reload();
  await openMoreFilters(page);
  await expect(page.getByLabel('Maximum Runtime (Minutes)')).toHaveValue('120');
  await page.getByLabel('Minimum Runtime (Minutes)').fill('');
  await page.getByLabel('Maximum Runtime (Minutes)').fill('');
  await page.getByRole('button', { name: 'Apply Filters' }).click();
  await expectAppUrl(page, /\/movies\?genre=18$/);
});

test('explicit series vote counts override the Top rated default and reset cleanly', async ({
  page,
}) => {
  await fixtures(page);
  const defaultQuery = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname.endsWith('/discover/tv') &&
      url.searchParams.get('sortBy') === 'vote_average.desc' &&
      url.searchParams.get('voteCountGte') === '50'
    );
  });
  await page.goto(testAppPath('./series?sort=vote_average.desc'));
  await defaultQuery;
  await openMoreFilters(page);
  await page.getByLabel('Minimum Votes').fill('10');
  await page.getByLabel('Maximum Votes').fill('50');
  const query = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname.endsWith('/discover/tv') &&
      url.searchParams.get('voteCountGte') === '10' &&
      url.searchParams.get('voteCountLte') === '50'
    );
  });
  await page.getByRole('button', { name: 'Apply Filters' }).click();
  await query;
  await page.reload();
  await openMoreFilters(page);
  await expect(page.getByLabel('Minimum Votes')).toHaveValue('10');
  await page.getByLabel('Minimum Votes').fill('');
  await page.getByLabel('Maximum Votes').fill('');
  await page.getByRole('button', { name: 'Apply Filters' }).click();
  await expectAppUrl(page, /\/series\?sort=vote_average.desc$/);
});

test('original language distinguishes all languages from the saved default', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/languages', (route) =>
    route.fulfill({ json: [{ iso_639_1: 'ja', english_name: 'Japanese' }] })
  );
  await page.goto(testAppPath('/series?genre=18'));
  await openMoreFilters(page);
  const language = page.getByLabel('Original Language', { exact: true });
  await language.selectOption({ label: 'Japanese' });
  await expectAppUrl(page, /language=ja/);
  await page.reload();
  // phones: the reload closes the filter sheet
  await openMoreFilters(page);
  await expect(language).toHaveValue('ja');
  const all = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname.endsWith('/discover/tv') &&
      url.searchParams.get('language') === 'all'
    );
  });
  await language.selectOption('all');
  await all;
  await language.selectOption('');
  await expectAppUrl(page, /\/series\?genre=18$/);
});

test('movie origin country sends the server filter and clears independently', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/watchproviders/regions', (route) =>
    route.fulfill({ json: [{ iso_3166_1: 'CA', english_name: 'Canada' }] })
  );
  await page.goto(testAppPath('/movies?genre=18'));
  await openMoreFilters(page);
  const country = page.getByLabel('Country of Origin', { exact: true });
  const query = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname.endsWith('/discover/movies') &&
      url.searchParams.get('country') === 'CA'
    );
  });
  await country.selectOption({ label: 'Canada' });
  await query;
  await page.reload();
  // phones: the reload closes the filter sheet
  await openMoreFilters(page);
  await expect(country).toHaveValue('CA');
  await country.selectOption('');
  await expectAppUrl(page, /\/movies\?genre=18$/);
});

test('production country links open the matching movie and series filters', async ({
  page,
}) => {
  await fixtures(page);
  const productionCountries = [
    { iso_3166_1: 'CA', name: 'Canada' },
    { iso_3166_1: 'JP', name: 'Japan' },
  ];
  await page.route('**/api/v1/movie/101', (route) =>
    route.fulfill({ json: { ...movie, productionCountries } })
  );
  await page.route('**/api/v1/tv/202', (route) =>
    route.fulfill({
      json: {
        ...movie,
        id: 202,
        name: 'Fixture Series',
        mediaType: 'tv',
        seasons: [],
        productionCountries,
      },
    })
  );
  await page.goto(testAppPath('/movie/101'));
  if (foldedDetails(page))
    await page.locator('summary').getByText('Details', { exact: true }).click();
  await page.getByRole('link', { name: 'Canada', exact: true }).click();
  await expectAppUrl(page, /\/movies\?country=CA$/);
  await page.goto(testAppPath('/tv/202'));
  if (foldedDetails(page))
    await page.locator('summary').getByText('Details', { exact: true }).click();
  await page.getByRole('link', { name: 'Japan', exact: true }).click();
  await expectAppUrl(page, /\/series\?country=JP$/);
});

test('series network details open the matching discovery query', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/tv/202', (route) =>
    route.fulfill({
      json: {
        ...movie,
        id: 202,
        name: 'Fixture Series',
        mediaType: 'tv',
        seasons: [],
        networks: [
          { id: 42, name: 'Fixture Network' },
          { name: 'Unmapped Network' },
        ],
      },
    })
  );
  await page.route('**/api/v1/network/42', (route) =>
    route.fulfill({ json: { id: 42, name: 'Fixture Network' } })
  );
  await page.goto(testAppPath('/tv/202'));
  if (foldedDetails(page))
    await page.locator('summary').getByText('Details', { exact: true }).click();
  await expect(
    page.getByText('Unmapped Network', { exact: false })
  ).toBeVisible();
  const query = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname.endsWith('/discover/tv') &&
      url.searchParams.get('network') === '42'
    );
  });
  await page
    .getByRole('link', { name: 'Fixture Network', exact: true })
    .click();
  await query;
  await expectAppUrl(page, /\/series\?network=42$/);
  await page
    .getByRole('button', { name: 'Clear Network Fixture Network' })
    .click();
  await expectAppUrl(page, /\/series$/);
});

test('series discovery selects a network from the native catalog', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto(testAppPath('/series?genre=18'));
  await openDiscoveryFilters(page);
  const network = page.getByLabel('Network', { exact: true });
  const query = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname.endsWith('/discover/tv') &&
      url.searchParams.get('network') === '213' &&
      url.searchParams.get('genre') === '18'
    );
  });
  await network.selectOption({ label: 'Netflix' });
  await query;
  await page.reload();
  await openDiscoveryFilters(page);
  await expect(network).toHaveValue('213');
  await network.selectOption('');
  await expectAppUrl(page, /\/series\?genre=18$/);
});

test('movie studio details open the matching discovery query', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/movie/101', (route) =>
    route.fulfill({
      json: {
        ...movie,
        productionCompanies: [{ id: 42, name: 'Fixture Studio' }],
      },
    })
  );
  await page.route('**/api/v1/studio/42', (route) =>
    route.fulfill({ json: { id: 42, name: 'Fixture Studio' } })
  );
  await page.goto(testAppPath('/movie/101'));
  if (foldedDetails(page))
    await page.locator('summary').getByText('Details', { exact: true }).click();
  const query = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname.endsWith('/discover/movies') &&
      url.searchParams.get('studio') === '42'
    );
  });
  await page.getByRole('link', { name: 'Fixture Studio', exact: true }).click();
  await query;
  await expectAppUrl(page, /\/movies\?studio=42$/);
  await page
    .getByRole('button', { name: 'Clear Studio Fixture Studio' })
    .click();
  await expectAppUrl(page, /\/movies$/);
});

test('native studio and network bookmarks show company artwork in Browse', async ({
  page,
}, info) => {
  await fixtures(page);
  await page.route('**/api/v1/studio/42', (route) =>
    route.fulfill({
      json: {
        id: 42,
        name: 'Fixture Studio',
        logoPath: '/fixture-studio.png',
      },
    })
  );
  await page.route('**/imageproxy/tmdb/t/p/w780/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="780" height="440" viewBox="0 0 780 440"><text x="390" y="240" fill="#f1f3f7" font-family="Arial" font-size="72" font-weight="700" text-anchor="middle">COMPANY</text></svg>',
    })
  );
  await page.route('**/api/v1/languages', (route) =>
    route.fulfill({ json: [] })
  );
  await page.route('**/api/v1/watchproviders/regions', (route) =>
    route.fulfill({
      json: [{ iso_3166_1: 'US', english_name: 'United States' }],
    })
  );
  await page.goto(testAppPath('/movies?studio=42'));
  const studioImage = page.getByRole('img', { name: 'Fixture Studio' });
  await expect(studioImage).toBeVisible();
  await expect(studioImage).toHaveAttribute(
    'src',
    '/imageproxy/tmdb/t/p/w780/fixture-studio.png'
  );
  await openDiscoveryFilters(page);
  await expect(
    page.getByRole('button', { name: 'Clear Studio Fixture Studio' })
  ).toBeVisible();
  const moreFilters = page.locator('details.more-filters');
  await expect(moreFilters).not.toHaveAttribute('open', '');
  await page.screenshot({
    path: info.outputPath('studio-company-banner.png'),
    fullPage: true,
  });
  await moreFilters.locator('summary').click();
  await expect(
    page.getByRole('button', { name: 'Production Studios' })
  ).toBeVisible();

  await page.goto(testAppPath('/series?network=213'));
  const networkImage = page.getByRole('img', { name: 'Netflix' });
  await expect(networkImage).toBeVisible();
  await expect(networkImage).toHaveAttribute(
    'src',
    '/imageproxy/tmdb/t/p/w780/wwemzKWzjKYJFfCeiB57q3r4Bcm.png'
  );
  await openDiscoveryFilters(page);
  await expect(
    page.getByRole('button', { name: 'Clear Network Netflix' })
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath('network-company-banner.png'),
    fullPage: true,
  });
});

test('movie studio search can select and exclude a studio', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/search/company?query=fixture&page=1', (route) =>
    route.fulfill({
      json: { results: [{ id: 42, name: 'Fixture Studio' }], total_pages: 1 },
    })
  );
  await page.route('**/api/v1/studio/42', (route) =>
    route.fulfill({ json: { id: 42, name: 'Fixture Studio' } })
  );
  await page.goto(testAppPath('/movies?genre=18'));
  await openMoreFilters(page);
  await page.getByRole('button', { name: 'Production Studios' }).click();
  await page.getByLabel('Find Production Studios').fill('fixture');
  await page.getByRole('button', { name: 'Find Studios' }).click();
  await page
    .getByRole('button', { name: 'Fixture Studio', exact: true })
    .click();
  const query = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname.endsWith('/discover/movies') &&
      url.searchParams.get('studio') === '42' &&
      url.searchParams.get('excludeStudio') === 'true'
    );
  });
  await page
    .getByRole('button', { name: 'Exclude Studio', exact: true })
    .click();
  await query;
  if (page.viewportSize()!.width < 700) {
    // phones: Clear sits in the filter sheet's footer
    await expect(
      page
        .locator('.browse-filter-sheet')
        .getByRole('button', { name: 'Clear Discovery Filters' })
    ).toBeInViewport();
  } else if (page.viewportSize()!.width <= 1039) {
    await page.evaluate(() => window.scrollTo(0, 0));
    const clearFilters = page.getByRole('button', {
      name: 'Clear Discovery Filters',
    });
    const clearBounds = await clearFilters.boundingBox();
    const tabsBounds = await page.locator('.tabbar').boundingBox();
    expect(clearBounds).not.toBeNull();
    expect(tabsBounds).not.toBeNull();
    expect(clearBounds!.y).toBeGreaterThanOrEqual(0);
    expect(clearBounds!.y + clearBounds!.height).toBeLessThan(tabsBounds!.y);
  }
  await page.reload();
  await openDiscoveryFilters(page);
  await expect(
    page.getByRole('button', { name: 'Exclude Studio', exact: true })
  ).toHaveAttribute('aria-pressed', 'true');
  await closeDiscoveryFilters(page);
  await page
    .getByRole('button', { name: 'Clear Studio Fixture Studio' })
    .click();
  await expectAppUrl(page, /\/movies\?genre=18$/);
});

test('clearing discovery resets applied filters and unapplied range edits', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto(
    testAppPath(
      '/series?genre=18&excludeGenre=true&network=213&status=3&excludeStatus=true&sort=vote_average.desc&watchProviders=8&watchRegion=CA&watchProviderMode=exclude&firstAirDateGte=2024-01-01&keep=1'
    )
  );
  await openDiscoveryFilters(page);
  const rating = page.getByLabel('Minimum Rating');
  await rating.fill('7.1');
  const clear = page.getByRole('button', { name: 'Clear Discovery Filters' });
  await clear.click();
  await expectAppUrl(page, /\/series\?keep=1$/);
  await expect(clear).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByLabel('Network', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Released On or After')).toHaveValue('');
  await expect(rating).toHaveValue('');
});

test('movie discovery gives a single retry for a failed initial page', async ({
  page,
}) => {
  await fixtures(page);
  let reads = 0;
  await page.route('**/api/v1/discover/movies?*', (route) => {
    reads++;
    return reads === 1
      ? route.fulfill({
          status: 503,
          json: { message: 'Discovery is temporarily unavailable.' },
        })
      : route.fulfill({ json: paged([movie]) });
  });
  await page.goto(testAppPath('/movies?genre=18'));
  const alert = page
    .getByRole('alert')
    .filter({ hasText: 'Couldn’t load movies' });
  await expect(alert).toBeVisible();
  await expect(
    page.getByText('Couldn’t load more.', { exact: false })
  ).toHaveCount(0);
  await alert.getByRole('button', { name: 'Retry' }).click();
  await expect(
    page.getByRole('link', { name: 'The Test Film', exact: true })
  ).toBeVisible();
  await expect(alert).toHaveCount(0);
  expect(reads).toBe(2);
});

test('movie availability can distinguish HD and 4K', async ({ page }) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({ json: { applicationTitle: 'SeerrNG', enable4k: true } })
  );
  const queries: (string | null)[] = [];
  await page.route('**/api/v1/discover/movies?*', (route) => {
    const quality = new URL(route.request().url()).searchParams.get(
      'availability'
    );
    queries.push(quality);
    return route.fulfill({
      json: paged(
        [
          {
            ...movie,
            id: 201,
            title: 'HD Fixture',
            mediaInfo: { status: 5, status4k: 1 },
          },
          {
            ...movie,
            id: 202,
            title: '4K Fixture',
            mediaInfo: { status: 1, status4k: 5 },
          },
        ].filter(({ mediaInfo }) =>
          quality === 'hd'
            ? mediaInfo.status === 5
            : quality === '4k'
              ? mediaInfo.status4k === 5
              : true
        )
      ),
    });
  });
  await page.goto(testAppPath('/movies?show=have'));
  const hd = page.getByRole('link', { name: 'HD Fixture', exact: true });
  const fourK = page.getByRole('link', { name: '4K Fixture', exact: true });
  const quality = page.getByLabel('Availability Quality');
  await expect(hd).toBeVisible();
  await expect(fourK).toHaveCount(0);
  await openDiscoveryFilters(page);
  await quality.selectOption('4k');
  await expect(fourK).toBeVisible();
  await expect(hd).toHaveCount(0);
  await page.reload();
  await openDiscoveryFilters(page);
  await expect(quality).toHaveValue('4k');
  await expect(fourK).toBeVisible();
  await closeDiscoveryFilters(page);
  await page.getByRole('button', { name: /^Not on / }).click();
  await expect(hd).toBeVisible();
  await expect(fourK).toHaveCount(0);
  expect(queries).toEqual(expect.arrayContaining(['hd', '4k', null]));
});

test('available series use the library query and retain quality with catalog filters', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({ json: { applicationTitle: 'SeerrNG', enable4k: true } })
  );
  const queries: [string | null, string | null][] = [];
  await page.route('**/api/v1/discover/tv?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const availability = params.get('availability');
    queries.push([availability, params.get('status')]);
    const series = { ...movie, title: undefined, mediaType: 'tv' };
    return route.fulfill({
      json: paged(
        availability
          ? [
              {
                ...series,
                id: 201,
                name: 'Library Series',
                mediaInfo: { status: 1, status4k: 5 },
              },
            ]
          : [
              {
                ...series,
                id: 202,
                name: 'Catalog 4K Series',
                mediaInfo: { status: 1, status4k: 5 },
              },
              {
                ...series,
                id: 203,
                name: 'Catalog HD Series',
                mediaInfo: { status: 5, status4k: 1 },
              },
            ]
      ),
    });
  });
  await page.goto(testAppPath('/series?show=have&quality=4k'));
  const library = page.getByRole('link', {
    name: 'Library Series',
    exact: true,
  });
  await expect(library).toBeVisible();
  await expect.poll(() => queries).toContainEqual(['4k', null]);
  await openDiscoveryFilters(page);
  const status = page.getByLabel('Series Status', { exact: true });
  await status.selectOption('0');
  await expect(
    page.getByRole('link', { name: 'Catalog 4K Series', exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Catalog HD Series', exact: true })
  ).toHaveCount(0);
  await expect(library).toHaveCount(0);
  expect(queries).toContainEqual([null, '0']);
  await status.selectOption('');
  await expect(library).toBeVisible();
  await expect(page.getByLabel('Availability Quality')).toHaveValue('4k');
});

test('discovery retries a failed second page without replacing existing titles', async ({
  page,
}) => {
  await fixtures(page);
  const reads: number[] = [];
  await page.route('**/api/v1/discover/movies?*', (route) => {
    const number = Number(
      new URL(route.request().url()).searchParams.get('page')
    );
    reads.push(number);
    if (number === 2 && reads.filter((read) => read === 2).length === 1)
      return route.fulfill({
        status: 503,
        json: { message: 'Page unavailable.' },
      });
    return route.fulfill({
      json: {
        page: number,
        totalPages: 2,
        results:
          number === 1
            ? [movie]
            : [{ ...movie, id: 202, title: 'Second Page Film' }],
      },
    });
  });
  await page.goto(testAppPath('/movies'));
  const first = page.getByRole('link', { name: 'The Test Film', exact: true });
  const alert = page
    .getByRole('alert')
    .filter({ hasText: 'Couldn’t load more.' });
  await expect(first).toBeVisible();
  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight)
  );
  await expect(alert).toBeVisible();
  await expect(first).toBeVisible();
  await alert.getByRole('button', { name: 'Retry' }).click();
  await expect(
    page.getByRole('link', { name: 'Second Page Film', exact: true })
  ).toBeVisible();
  await expect(first).toBeVisible();
  expect(reads).toEqual([1, 2, 2]);
});

test('Discover restores a movie shelf offset after browser Back', async ({
  page,
}) => {
  await fixtures(page);
  const movies = Array.from({ length: 20 }, (_, index) => ({
    ...movie,
    id: 100 + index,
    title: `Shelf Movie ${index}`,
  }));
  await page.route('**/api/v1/discover/movies', (route) =>
    route.fulfill({ json: paged(movies) })
  );
  await page.goto(testAppPath('/'));
  const rail = page
    .locator('section')
    .filter({
      has: page.getByRole('heading', { name: 'Popular Movies', exact: true }),
    })
    .locator('.rail');
  await expect(
    rail.getByRole('link', { name: 'Shelf Movie 1', exact: true })
  ).toBeVisible();
  await rail.evaluate((element) => {
    element.scrollLeft = 460;
  });
  await expect
    .poll(() => rail.evaluate((element) => element.scrollLeft))
    .toBeGreaterThan(0);
  const offset = await rail.evaluate((element) => element.scrollLeft);
  await rail.evaluate((element, routePrefix) => {
    element
      .querySelector<HTMLAnchorElement>(`a.hit[href^="${routePrefix}"]`)
      ?.click();
  }, testAppPath('/movie/101'));
  await expectAppUrl(page, /\/movie\/101(?:\?|$)/);
  await page.goBack();
  await expect
    .poll(() => rail.evaluate((element) => element.scrollLeft))
    .toBeCloseTo(offset, 0);
});

test('related video lists preserve media type, paginate, and retry', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/tv/202', (route) =>
    route.fulfill({
      json: {
        ...movie,
        id: 202,
        name: 'Fixture Series',
        title: undefined,
        firstAirDate: '2020-01-01',
        status: 'Returning Series',
        seasons: [],
        mediaInfo: null,
      },
    })
  );
  let pageTwoAttempts = 0;
  await page.route(
    /\/api\/v1\/(movie\/101|tv\/202)\/(similar|recommendations)(?:\?|$)/,
    (route) => {
      const url = new URL(route.request().url());
      const tv = url.pathname.includes('/tv/');
      const relation = url.pathname.endsWith('/similar')
        ? 'Similar'
        : 'Recommended';
      const number = Number(url.searchParams.get('page') || 1);
      if (
        !tv &&
        relation === 'Similar' &&
        number === 2 &&
        ++pageTwoAttempts === 1
      ) {
        return route.fulfill({ status: 503, json: {} });
      }
      const label = `${relation} ${tv ? 'Series' : 'Film'} ${number}`;
      return route.fulfill({
        json: {
          ...paged([
            { id: 300 + number, ...(tv ? { name: label } : { title: label }) },
          ]),
          page: number,
          totalPages: !tv && relation === 'Similar' ? 2 : 1,
        },
      });
    }
  );

  await page.goto(testAppPath('/movie/101'));
  await expect(
    page.getByRole('heading', { name: 'The Test Film' })
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Similar Movies', exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Similar Film 1' })
  ).toHaveAttribute('href', testAppPath('/movie/301'));
  await expect(
    page.getByRole('link', { name: 'Recommended Film 1' })
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth
    )
  ).toBeTruthy();
  if (process.env.LUMEN_MOVIE_SIMILAR_CAPTURE) {
    await page.screenshot({
      path: `${process.env.LUMEN_MOVIE_SIMILAR_CAPTURE}-${test.info().project.name}.png`,
      fullPage: true,
    });
  }
  await page.getByRole('link', { name: 'Similar Movies' }).click();
  await expect(
    page.getByRole('heading', { name: 'Similar Movies' })
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Similar Film 1' })
  ).toHaveAttribute('href', testAppPath('/movie/301'));
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(
    page.getByRole('link', { name: 'Similar Film 2' })
  ).toBeVisible();
  expect(pageTwoAttempts).toBe(2);
  await page.getByRole('link', { name: 'Back to Details' }).click();
  await page
    .getByRole('link', { name: 'Recommendations', exact: true })
    .click();
  await expect(
    page.getByRole('link', { name: 'Recommended Film 1' })
  ).toBeVisible();

  await page.goto(testAppPath('/tv/202'));
  await expect(
    page.getByRole('heading', { name: 'Fixture Series' })
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Similar Series', exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Similar Series 1' })
  ).toHaveAttribute('href', testAppPath('/tv/301'));
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth
    )
  ).toBeTruthy();
  if (process.env.LUMEN_MOVIE_SIMILAR_CAPTURE) {
    await page.screenshot({
      path: `${process.env.LUMEN_MOVIE_SIMILAR_CAPTURE}-tv-${test.info().project.name}.png`,
      fullPage: true,
    });
  }

  await page.goto(testAppPath('/tv/202/recommendations'));
  await expect(
    page.getByRole('link', { name: 'Recommended Series 1' })
  ).toHaveAttribute('href', testAppPath('/tv/301'));
  await page.goto(testAppPath('/tv/202/similar'));
  await expect(
    page.getByRole('link', { name: 'Similar Series 1' })
  ).toHaveAttribute('href', testAppPath('/tv/301'));
});

test('Coming soon scopes results and network requests by media', async ({
  page,
}) => {
  await fixtures(page);
  let movieLoads = 0;
  await page.route('**/api/v1/discover/movies/upcoming?page=*', (route) => {
    movieLoads++;
    return route.fulfill({
      json: paged([{ ...movie, title: 'Upcoming Film' }]),
    });
  });
  await page.route('**/api/v1/discover/tv/upcoming?page=*', (route) =>
    route.fulfill({
      json: paged([
        { id: 202, name: 'Upcoming Series', firstAirDate: '2030-01-01' },
      ]),
    })
  );
  await page.goto(testAppPath('/soon?media=tv'));
  await expect(
    page.getByRole('link', { name: 'Upcoming Series' })
  ).toBeVisible();
  expect(movieLoads).toBe(0);
  const media = page.getByRole('navigation', { name: 'Upcoming Media' });
  await media.getByRole('link', { name: 'Movies' }).click();
  await expect(page.getByRole('link', { name: 'Upcoming Film' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Upcoming Series' })).toHaveCount(
    0
  );
  await media.getByRole('link', { name: 'All' }).click();
  await expect(page.getByRole('link', { name: 'Upcoming Film' })).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Upcoming Series' })
  ).toBeVisible();
});

test('Trending preserves mixed title identities and sends scoped filters', async ({
  page,
}) => {
  await fixtures(page);
  const requests: URLSearchParams[] = [];
  await page.route(/\/api\/v1\/discover\/trending\?/, (route) => {
    const query = new URL(route.request().url()).searchParams;
    requests.push(query);
    const number = Number(query.get('page'));
    const tv = { id: movie.id, name: 'Trending Series', mediaType: 'tv' };
    const mixed = query.get('mediaType') === 'all';
    const results =
      mixed && number === 1
        ? [
            { ...movie, title: 'Trending Film' },
            {
              id: movie.id,
              mediaType: 'collection',
              title: 'Trending Collection',
            },
          ]
        : [tv];
    return route.fulfill({
      json: { ...paged(results), page: number, totalPages: mixed ? 2 : 1 },
    });
  });

  await page.goto(testAppPath('/trending'));
  await expect(page.getByRole('link', { name: 'Trending Film' })).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Trending Collection' })
  ).toHaveAttribute('href', testAppPath('/collection/101'));
  await expectRoutePath(
    page.getByRole('link', { name: 'Trending Series' }),
    '/tv/101'
  );
  await page.getByRole('button', { name: 'Series', exact: true }).click();
  await page.getByRole('button', { name: 'Weekly', exact: true }).click();
  await expect
    .poll(() => Object.fromEntries(requests.at(-1) ?? []))
    .toMatchObject({ mediaType: 'tv', timeWindow: 'week', page: '1' });
  await expect(page.getByRole('link', { name: 'Trending Film' })).toHaveCount(
    0
  );
  await expect(
    page.getByRole('link', { name: 'Trending Series' })
  ).toBeVisible();
});

test('public TMDB lists show the named list and retain exact identities across pages', async ({
  page,
}) => {
  await fixtures(page);
  let secondPage = 0;
  await page.route('**/api/v1/discover/list/12345?*', (route) => {
    const number = Number(
      new URL(route.request().url()).searchParams.get('page')
    );
    if (number === 2 && ++secondPage === 1) {
      return route.fulfill({
        status: 502,
        json: { message: 'Unable to retrieve TMDB list.' },
      });
    }
    return route.fulfill({
      json: {
        ...paged(
          number === 1
            ? [
                { ...movie, title: 'List Film' },
                { id: movie.id, name: 'List Series', mediaType: 'tv' },
              ]
            : []
        ),
        page: number,
        totalPages: 2,
        list: { name: 'Public Fixture List', description: 'A curated list' },
      },
    });
  });
  await page.goto(testAppPath('/list/12345'));
  await expect(
    page.getByRole('heading', { name: 'Public Fixture List' })
  ).toBeVisible();
  await expectRoutePath(
    page.getByRole('link', { name: 'List Film' }),
    '/movie/101'
  );
  await expectRoutePath(
    page.getByRole('link', { name: 'List Series' }),
    '/tv/101'
  );
  await page.getByRole('button', { name: 'Next Page' }).click();
  await expect(page.getByRole('link', { name: 'List Film' })).toHaveCount(0);
  const error = page
    .getByRole('alert')
    .filter({ hasText: 'Unable to retrieve TMDB list.' });
  await error.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('No titles on this page.')).toBeVisible();
  await expectAppUrl(page, /\?page=2$/);
  expect(secondPage).toBe(2);
  await page.getByRole('button', { name: 'Previous Page' }).click();
  await expect(page.getByRole('link', { name: 'List Series' })).toBeVisible();
});

test('Discover displays enabled TMDB list shelves in configured order', async ({
  page,
}) => {
  await fixtures(page);
  const requests: string[] = [];
  await page.route('**/api/v1/settings/discover', (route) =>
    route.fulfill({
      json: [
        {
          id: 2,
          type: 28,
          order: 20,
          enabled: true,
          title: 'Second Curated Shelf',
          data: '22',
        },
        {
          id: 3,
          type: 28,
          order: 5,
          enabled: false,
          title: 'Disabled Shelf',
          data: '33',
        },
        {
          id: 1,
          type: 28,
          order: 10,
          enabled: true,
          title: 'First Curated Shelf',
          data: '11',
        },
      ],
    })
  );
  await page.route(/\/api\/v1\/discover\/list\//, (route) => {
    const listId = new URL(route.request().url()).pathname.split('/').at(-1)!;
    requests.push(listId);
    return route.fulfill({
      json: {
        ...paged([{ ...movie, title: `Curated Film ${listId}` }]),
        list: { name: `Public List ${listId}`, description: '' },
      },
    });
  });
  await page.goto(testAppPath('/'));
  const first = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'First Curated Shelf' }),
  });
  const second = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Second Curated Shelf' }),
  });
  await first.scrollIntoViewIfNeeded();
  await expect(
    first.getByRole('link', { name: 'Curated Film 11' })
  ).toBeVisible();
  await second.scrollIntoViewIfNeeded();
  await expect(
    second.getByRole('link', { name: 'Curated Film 22' })
  ).toBeVisible();
  expect(
    await page.getByRole('heading', { name: /Curated Shelf/ }).allTextContents()
  ).toEqual(['First Curated Shelf', 'Second Curated Shelf']);
  expect(requests).not.toContain('33');
  await first.getByRole('link', { name: 'See all' }).click();
  await expect(
    page.getByRole('heading', { name: 'Public List 11' })
  ).toBeVisible();
});

test('configured video shelves preserve keyword and streaming filters', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: { hideAvailable: true, hideRequested: true, hideBlocklisted: true },
    })
  );
  const reads: string[] = [];
  await page.route('**/api/v1/settings/discover', (route) =>
    route.fulfill({
      json: [
        {
          id: 1,
          type: 13,
          title: 'Keyword Shelf',
          enabled: true,
          data: '12,34',
          order: 2,
        },
        {
          id: 2,
          type: 21,
          title: 'Streaming Shelf',
          enabled: true,
          data: 'US,8|9',
          order: 1,
        },
        {
          id: 3,
          type: 18,
          title: 'Invalid Shelf',
          enabled: true,
          data: '42?extra=true',
          order: 3,
        },
      ],
    })
  );
  await page.route(/\/api\/v1\/discover\/(movies|tv)\?/, (route) => {
    const url = new URL(route.request().url());
    reads.push(url.pathname + url.search);
    return route.fulfill({
      json: paged([
        url.pathname.endsWith('/tv')
          ? { id: 88, mediaType: 'tv', name: 'Streaming Fixture' }
          : { ...movie, title: 'Keyword Fixture' },
        { ...movie, id: 501, title: 'Available Fixture', mediaInfo: available },
        {
          ...movie,
          id: 502,
          title: 'Requested Fixture',
          mediaInfo: { status: 2, hasActiveRequest: true },
        },
        {
          ...movie,
          id: 503,
          title: 'Blocklisted Fixture',
          mediaInfo: { status: 6 },
        },
      ]),
    });
  });
  await page.goto(testAppPath('/'));
  const streaming = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Streaming Shelf' }) });
  const keywords = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Keyword Shelf' }) });
  await streaming.scrollIntoViewIfNeeded();
  await expectAppHref(
    streaming.getByRole('link', { name: 'Streaming Fixture' }),
    /^\/tv\/88(?:\?|$)/
  );
  await expect(
    streaming.getByRole('link', { name: 'See all' })
  ).toHaveAttribute(
    'href',
    testAppPath('/series?watchRegion=US&watchProviders=8%7C9')
  );
  await keywords.scrollIntoViewIfNeeded();
  await expect(
    keywords.getByRole('link', { name: 'Keyword Fixture' })
  ).toBeVisible();
  for (const shelf of [streaming, keywords]) {
    for (const title of [
      'Available Fixture',
      'Requested Fixture',
      'Blocklisted Fixture',
    ])
      await expect(shelf.getByRole('link', { name: title })).toHaveCount(0);
  }
  await expect(keywords.getByRole('link', { name: 'See all' })).toHaveAttribute(
    'href',
    testAppPath('/movies?keywords=12%2C34')
  );
  expect(reads).toContain('/api/v1/discover/movies?keywords=12%2C34&page=1');
  expect(reads).toContain(
    '/api/v1/discover/tv?watchRegion=US&watchProviders=8%7C9&page=1'
  );
  await expect(
    page.getByRole('heading', { name: 'Invalid Shelf' })
  ).toHaveCount(0);
});

test('configured search shelves link mixed results and preserve the search term', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({ json: { hideRequested: true } })
  );
  await page.route('**/api/v1/settings/discover', (route) =>
    route.fulfill({
      json: [
        {
          id: 9,
          type: 17,
          order: 1,
          enabled: true,
          title: 'Search Shelf',
          data: 'A & B',
        },
      ],
    })
  );
  const queries: string[] = [];
  await page.route(/\/api\/v1\/search\?/, (route) => {
    const term = new URL(route.request().url()).searchParams.get('query');
    queries.push(term ?? '');
    return route.fulfill({
      json: paged([
        {
          ...movie,
          title: 'Shelf Film',
          mediaInfo: { status: 2, hasActiveRequest: true },
        },
        { id: 101, mediaType: 'tv', name: 'Shelf Series' },
        { id: 101, mediaType: 'person', name: 'Shelf Person' },
        { id: 101, mediaType: 'collection', title: 'Shelf Collection' },
        { id: 101, mediaType: 'artist', name: 'Other Category' },
      ]),
    });
  });
  await page.goto(testAppPath('/'));
  const shelf = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Search Shelf' }) });
  await shelf.scrollIntoViewIfNeeded();
  for (const [label, path] of [
    ['Shelf Film', '/movie/101'],
    ['Shelf Series', '/tv/101'],
    ['Shelf Person', '/person/101'],
    ['Shelf Collection', '/collection/101'],
  ]) {
    await expectAppHref(
      shelf.getByRole('link', { name: label }),
      new RegExp(`^${path.replaceAll('/', '\\/')}(?:\\?|$)`)
    );
  }
  await expect(shelf.getByText('Other Category')).toHaveCount(0);
  expect(queries).toEqual(['A & B']);
  const all = shelf.getByRole('link', { name: 'See all' });
  await expect(all).toHaveAttribute('href', testAppPath('/search?q=A+%26+B'));
  await all.click();
  await expectAppUrl(page, /\/search\?q=A\+%26\+B$/);
  await expect(
    page.getByRole('link', { name: 'Shelf Collection' })
  ).toBeVisible();
});

test('configured book shelves carry an arbitrary subject into both book formats', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        booksEnabled: true,
        ebookServiceEnabled: true,
        audiobookServiceEnabled: true,
      },
    })
  );
  await page.route('**/api/v1/settings/discover', (route) =>
    route.fulfill({
      json: [
        {
          id: 24,
          type: 24,
          order: 1,
          enabled: true,
          title: 'Local History Shelf',
          data: 'local history',
        },
      ],
    })
  );
  const reads: URLSearchParams[] = [];
  await page.route(/\/api\/v1\/discover\/books\?/, (route) => {
    const query = new URL(route.request().url()).searchParams;
    reads.push(query);
    const audio = query.get('format') === 'audiobook';
    return route.fulfill({
      json: paged(
        query.has('subject')
          ? [
              {
                id: 'OL123W',
                title: audio ? 'Local History Audio' : 'Local History Book',
                mediaType: 'book',
                bookFormat: audio ? 'audiobook' : 'ebook',
              },
            ]
          : []
      ),
    });
  });
  await page.goto(testAppPath('/'));
  const shelf = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Local History Shelf' }),
  });
  await shelf.scrollIntoViewIfNeeded();
  await expect(
    shelf.getByRole('link', { name: 'Local History Book' })
  ).toBeVisible();
  await shelf.getByRole('link', { name: 'See all' }).click();
  await expectAppUrl(page, /\/books\?subject=local\+history$/);
  await expect(
    page.getByRole('link', { name: 'Local History Book' })
  ).toBeVisible();
  await page
    .getByRole('group', { name: 'Format' })
    .getByRole('link', { name: 'Audiobooks' })
    .click();
  await expect(
    page.getByRole('link', { name: 'Local History Audio' })
  ).toBeVisible();
  expect(
    reads.some(
      (q) =>
        q.get('subject') === 'local history' && q.get('format') === 'audiobook'
    )
  ).toBe(true);
  await page.getByRole('button', { name: 'Clear Subject' }).click();
  await expectAppUrl(page, /\/audiobooks\?sort=ranked$/);
});

test('comic catalogue indexing refreshes into filtered results', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({ json: { enabledMediaCategories: { comic: true } } })
  );
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { enabledMediaCategories: { comic: true } } })
  );
  let reads = 0;
  await page.route('**/api/v1/discover/comics?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get('publisher')).toBe('Image');
    expect(params.get('page')).toBe('1');
    reads += 1;
    if (reads < 3) {
      return route.fulfill({
        json: {
          ...paged([]),
          totalPages: 0,
          indexing: true,
          indexedResults: 6 * reads,
          expectedResults: 20,
          indexError: reads === 1 ? 'unstable-order' : undefined,
        },
      });
    }
    return route.fulfill({
      json: paged([{ id: '1234', mediaType: 'comic', title: 'Indexed Comic' }]),
    });
  });
  await page.clock.install();
  await page.goto(testAppPath('/comics?publisher=Image'));
  await expect(
    page.getByRole('status').filter({ hasText: 'Building comic index' })
  ).toContainText('6 of 20 volumes indexed');
  await expect(page.getByText('No comics found')).toHaveCount(0);
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect(
    page.getByText('12 of 20 volumes indexed', { exact: false })
  ).toBeVisible();
  await page.clock.fastForward(15000);
  await expect(
    page.getByRole('link', { name: 'Indexed Comic' })
  ).toHaveAttribute('href', testAppPath('/comic/1234'));
  await expect(page.getByText('Comic catalogue indexing')).toHaveCount(0);
});

test('comic details show open issues only to issue readers', async ({
  page,
}) => {
  await fixtures(page);
  // 2 is Admin, who reads every issue; 32 (Request) is a member who can't.
  let permissions = 32;
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({ json: { enabledMediaCategories: { comic: true } } })
  );
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { enabledMediaCategories: { comic: true } } })
  );
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ json: { id: 1, displayName: 'Viewer', permissions } })
  );
  await page.route('**/api/v1/comic/work/al-42', (route) =>
    route.fulfill({
      json: {
        id: 'al-42',
        mediaType: 'comic',
        kind: 'comic',
        title: 'Night Tales',
        editions: [{ id: '1234', title: 'Night Tales', issueCount: 10 }],
        recommendedId: '1234',
        editionsResolved: true,
      },
    })
  );
  await page.route('**/api/v1/comic/1234', (route) =>
    route.fulfill({
      json: {
        id: '1234',
        mediaType: 'comic',
        title: 'Night Tales',
        issueCount: 10,
        mediaInfo: {
          id: 7,
          status: 5,
          issues: [
            {
              id: 71,
              status: 1,
              issueType: 3,
              issueSubtype: 'missing_issue',
              createdAt: '2026-11-20T12:00:00.000Z',
              createdBy: { id: 17, displayName: 'Issue Reporter' },
              comments: [{ message: 'Captions are missing.' }],
            },
            { id: 72, status: 2, issueType: 4, comments: [] },
          ],
        },
      },
    })
  );
  await page.route('**/api/v1/comic/1234/issues?*', (route) =>
    route.fulfill({ json: paged([]) })
  );
  const discussionComments = [
    {
      id: 1,
      message: 'Captions are missing.',
      createdAt: '2026-11-20T12:00:00.000Z',
      user: { id: 17, displayName: 'Issue Reporter' },
    },
  ];
  await page.route('**/api/v1/issue/71', (route) =>
    route.fulfill({
      json: {
        id: 71,
        status: 1,
        issueType: 3,
        issueSubtype: 'missing_issue',
        createdAt: '2026-11-20T12:00:00.000Z',
        createdBy: { id: 17, displayName: 'Issue Reporter' },
        comments: discussionComments,
      },
    })
  );
  await page.route('**/api/v1/issue/71/comment', async (route) => {
    const body = route.request().postDataJSON() as { message: string };
    discussionComments.push({
      id: discussionComments.length + 1,
      message: body.message,
      createdAt: '2026-11-21T12:00:00.000Z',
      user: { id: 1, displayName: 'Viewer' },
    });
    await route.fulfill({ json: {} });
  });
  await page.goto(testAppPath('/comic/al-42'));
  await expect(
    page.getByRole('heading', { name: 'Night Tales', level: 1 })
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Open Issues' })).toHaveCount(
    0
  );
  permissions = 7340032;
  await page.reload();
  const panel = page.getByRole('region', { name: 'Open Issues' });
  await expect(
    panel.getByRole('link', { name: 'Subtitles #71' })
  ).toHaveAttribute('href', testAppPath('/issues/71'));
  await expect(panel).toContainText('Captions are missing.');
  await expect(panel).toContainText('Reason: Missing issue');
  await expect(panel).toContainText('Created Date: Nov 20, 2026');
  await expect(panel).toContainText('Created By: Issue Reporter');
  await expect(
    panel.getByRole('link', { name: 'Issue Reporter' })
  ).toHaveAttribute('href', testAppPath('/users/17'));
  await expect(panel.getByRole('link', { name: /#72/ })).toHaveCount(0);
  await panel.getByRole('button', { name: 'View Discussion' }).click();
  const embeddedDiscussion = panel.getByRole('region', {
    name: 'Issue Details',
  });
  await expect(embeddedDiscussion).toContainText('Captions are missing.');
  await expect(
    panel.getByRole('button', { name: 'Hide Details' })
  ).toHaveAttribute('aria-expanded', 'true');
  await expect(
    embeddedDiscussion.getByRole('button', { name: 'Delete Issue' })
  ).toHaveCount(0);
  await embeddedDiscussion.getByLabel('Comment').fill('I will investigate.');
  await embeddedDiscussion.getByRole('button', { name: 'Add Comment' }).click();
  await expect(embeddedDiscussion).toContainText('I will investigate.');
  const capture = process.env.LUMEN_COMIC_OPEN_ISSUES_CAPTURE;
  if (capture) {
    await embeddedDiscussion.getByLabel('Comment').scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `${capture}-expanded-${test.info().project.name}.png`,
    });
  }
  permissions = 4194304;
  await page.reload();
  const restrictedReporterPanel = page.getByRole('region', {
    name: 'Open Issues',
  });
  await expect(restrictedReporterPanel).toContainText(
    'Created By: Not available'
  );
  await expect(
    restrictedReporterPanel.getByRole('link', { name: 'Issue Reporter' })
  ).toHaveCount(0);
  permissions = 7340032;
  await page.reload();
  const visibleReporterPanel = page.getByRole('region', {
    name: 'Open Issues',
  });
  if (capture) {
    await visibleReporterPanel.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `${capture}-${test.info().project.name}.png`,
    });
  }
});

test('magazine details show open issues only to issue readers', async ({
  page,
}) => {
  await fixtures(page);
  // 2 is Admin, who reads every issue; 32 (Request) is a member who can't.
  let permissions = 32;
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ json: { id: 1, displayName: 'Viewer', permissions } })
  );
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({ json: { enabledMediaCategories: { magazine: true } } })
  );
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { enabledMediaCategories: { magazine: true } } })
  );
  await page.route('**/api/v1/magazine/*', (route) =>
    route.fulfill({
      json: {
        id: 'fixture-monthly',
        title: 'Fixture Monthly',
        provider: 'lazylibrarian',
        issueCount: 12,
        mediaInfo: {
          id: 8,
          status: 5,
          issues: [
            {
              id: 81,
              status: 1,
              issueType: 4,
              issueSubtype: 'wrong_issue',
              comments: [{ message: 'The cover is missing.' }],
            },
            { id: 82, status: 2, issueType: 1, comments: [] },
          ],
        },
      },
    })
  );
  await page.goto(testAppPath('/magazine/Fixture%20Monthly'));
  await expect(
    page.getByRole('heading', { name: 'Fixture Monthly', level: 1 })
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Open Issues' })).toHaveCount(
    0
  );
  permissions = 7340032;
  await page.reload();
  const panel = page.getByRole('region', { name: 'Open Issues' });
  await expect(panel.getByRole('link', { name: 'Other #81' })).toHaveAttribute(
    'href',
    testAppPath('/issues/81')
  );
  await expect(panel).toContainText('The cover is missing.');
  await expect(panel).toContainText('Reason: Wrong issue or date');
  await expect(panel.getByRole('link', { name: /#82/ })).toHaveCount(0);
  const capture = process.env.LUMEN_MAGAZINE_OPEN_ISSUES_CAPTURE;
  if (capture) {
    await page.screenshot({
      path: `${capture}-${test.info().project.name}.png`,
      fullPage: true,
    });
  }
});

test('book and music details show open issues only to issue readers', async ({
  page,
}) => {
  await fixtures(page);
  // 2 is Admin, who reads every issue; 32 (Request) is a member who can't
  let permissions = 32;
  const album = '397b4ce9-89a1-41f8-9599-68983ee4a767';
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ json: { id: 1, displayName: 'Viewer', permissions } })
  );
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        musicEnabled: true,
        enabledMediaCategories: { book: true, music: true },
      },
    })
  );
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({
      json: { enabledMediaCategories: { book: true, music: true } },
    })
  );
  await page.route('**/api/v1/book/OL123W*', (route) =>
    route.fulfill({
      json: {
        id: 'OL123W',
        provider: 'openlibrary',
        title: 'Fixture Book',
        author: 'Fixture Author',
        authorId: 'author-1',
        mediaInfo: {
          id: 9,
          status: 5,
          issues: [
            {
              id: 91,
              status: 1,
              issueType: 1,
              issueSubtype: 'wrong_edition',
              comments: [{ message: 'The audiobook is incomplete.' }],
            },
          ],
        },
      },
    })
  );
  await page.route('**/api/v1/book/OL123W/ratings*', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route(`**/api/v1/music/${album}`, (route) =>
    route.fulfill({
      json: {
        id: album,
        title: 'Fixture Album',
        artist: { id: 'artist-1', name: 'Fixture Artist' },
        tracks: [],
        mediaInfo: {
          id: 10,
          status: 5,
          issues: [
            {
              id: 92,
              status: 1,
              issueType: 2,
              comments: [{ message: 'The track audio is distorted.' }],
            },
          ],
        },
      },
    })
  );

  await page.goto(testAppPath('/book/OL123W'));
  await expect(
    page.getByRole('heading', { name: 'Fixture Book', level: 1 })
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Open Issues' })).toHaveCount(
    0
  );
  permissions = 7340032;
  await page.reload();
  const bookIssues = page.getByRole('region', { name: 'Open Issues' });
  await expect(
    bookIssues.getByRole('link', { name: 'Video #91' })
  ).toHaveAttribute('href', testAppPath('/issues/91'));
  await expect(bookIssues).toContainText('The audiobook is incomplete.');
  await expect(bookIssues).toContainText('Reason: Wrong edition or variant');
  const capture = process.env.LUMEN_BOOK_MUSIC_OPEN_ISSUES_CAPTURE;
  if (capture) {
    await bookIssues.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `${capture}-book-${test.info().project.name}.png`,
    });
  }

  permissions = 32;
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Fixture Book', level: 1 })
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Open Issues' })).toHaveCount(
    0
  );
  await page.goto(testAppPath(`/music/${album}`));
  await expect(
    page.getByRole('heading', { name: 'Fixture Album' })
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Open Issues' })).toHaveCount(
    0
  );
  permissions = 7340032;
  await page.reload();
  const musicIssues = page.getByRole('region', { name: 'Open Issues' });
  await expect(
    musicIssues.getByRole('link', { name: 'Audio #92' })
  ).toHaveAttribute('href', testAppPath('/issues/92'));
  await expect(musicIssues).toContainText('The track audio is distorted.');
  if (capture) {
    await musicIssues.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `${capture}-music-${test.info().project.name}.png`,
    });
  }
});

test('Classic comic discovery bookmarks restore catalogue filters and results', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({ json: { enabledMediaCategories: { comic: true } } })
  );
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { enabledMediaCategories: { comic: true } } })
  );
  await page.route('**/api/v1/discover/comics/landing', (route) =>
    route.fulfill({
      json: { comicVineConfigured: true, genres: [], publishers: [] },
    })
  );
  await page.route('**/api/v1/discover/comics/browse?*', (route) =>
    route.fulfill({
      json: paged([
        {
          id: 'al-42',
          mediaType: 'comic',
          kind: 'manga',
          title: 'Fixture Manga',
          editions: [],
          editionsResolved: false,
        },
      ]),
    })
  );
  const reads: URLSearchParams[] = [];
  await page.route('**/api/v1/discover/comics?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    reads.push(params);
    if (params.get('group') === 'works') {
      return route.fulfill({
        json: paged([
          {
            id: 'al-42',
            mediaType: 'comic',
            kind: 'manga',
            title: 'Fixture Manga',
            editions: [],
            editionsResolved: false,
          },
        ]),
      });
    }
    return route.fulfill({
      json: paged([
        {
          id: '1234',
          mediaType: 'comic',
          title: 'Night Tales',
          publisher: 'Image',
        },
      ]),
    });
  });
  await page.goto(
    testAppPath(
      '/comics?query=Night&publisher=Image&startYear=2010&minIssues=1&maxIssues=12'
    )
  );
  const filterForm = page.getByRole('form', {
    name: 'Comics Catalogue Filters',
  });
  await expect(page.getByRole('link', { name: 'Night Tales' })).toHaveAttribute(
    'href',
    testAppPath('/comic/1234')
  );
  await openMoreFilters(page);
  await expect(
    filterForm.getByRole('searchbox', { name: 'Publisher' })
  ).toHaveValue('Image');
  expect(Object.fromEntries(reads[0])).toMatchObject({
    query: 'Night',
    publisher: 'Image',
    startYear: '2010',
    minIssues: '1',
    maxIssues: '12',
  });
  await filterForm
    .getByRole('spinbutton', { name: /Max(?:imum)? issues/i })
    .fill('20');
  await filterForm.getByRole('button', { name: 'Search Comics' }).click();
  await expect.poll(() => reads.at(-1)?.get('maxIssues')).toBe('20');
  await filterForm
    .getByRole('button', { name: 'Back to Comics and Manga' })
    .click();
  await expectAppUrl(page, /\/comics$/);
  await expect(
    page.getByRole('heading', { name: 'Popular manga', exact: true })
  ).toBeVisible();
  await openMoreFilters(page);
  await expect(
    filterForm.getByRole('searchbox', { name: 'Publisher' })
  ).toHaveValue('');
  await expect(
    page.getByRole('heading', { name: 'Comics Catalogue', exact: true })
  ).toHaveCount(0);
  await filterForm
    .getByRole('searchbox', { name: 'Keyword Search', exact: true })
    .fill('Fixture Manga');
  await filterForm.getByRole('button', { name: 'Search Comics' }).click();
  await expect
    .poll(() => reads.some((params) => params.get('group') === 'works'))
    .toBe(true);
  await expect(
    page.getByRole('link', { name: 'Fixture Manga' })
  ).toHaveAttribute('href', testAppPath('/comic/al-42'));
});

test('Classic music discovery bookmarks retain catalogue filters', async ({
  page,
}) => {
  await fixtures(page);
  const locale = ['fr', 'ar'].includes(process.env.LUMEN_MUSIC_LOCALE ?? '')
    ? (process.env.LUMEN_MUSIC_LOCALE as 'fr' | 'ar')
    : 'en';
  const copy = {
    en: {
      title: 'Music',
      subtitle: 'Request an album and it lands in your music library.',
      search: 'Search albums and artists…',
      sort: 'Sort',
      releaseTypes: 'Release Types',
      anyReleaseType: 'Any Release Type',
      filters: 'Music Discovery Filters',
      artist: 'Artist',
      releasedFrom: 'Released From',
      releasedThrough: 'Released Through',
      inLibrary: 'In Library',
      apply: 'Apply Music Filters',
      clear: 'Clear Music Filters',
      done: 'Done',
      soundtrack: 'Soundtrack',
      compilation: 'Compilation',
    },
    fr: {
      title: 'Musique',
      subtitle:
        'Demandez un album pour l’ajouter à votre bibliothèque musicale.',
      search: 'Rechercher des albums et des artistes…',
      sort: 'Trier',
      releaseTypes: 'Types de sorties',
      anyReleaseType: 'Tous les types de sorties',
      filters: 'Filtres de découverte musicale',
      artist: 'Artiste',
      releasedFrom: 'Sortie à partir du',
      releasedThrough: 'Sortie jusqu’au',
      inLibrary: 'Dans la bibliothèque',
      apply: 'Appliquer les filtres musicaux',
      clear: 'Effacer les filtres musicaux',
      done: 'Terminé',
      soundtrack: 'Bande originale',
      compilation: 'Compilation',
    },
    ar: {
      title: 'الموسيقى',
      subtitle: 'اطلب ألبومًا لإضافته إلى مكتبتك الموسيقية.',
      search: 'ابحث عن الألبومات والفنانين…',
      sort: 'الترتيب',
      releaseTypes: 'أنواع الإصدارات',
      anyReleaseType: 'أي نوع إصدار',
      filters: 'فلاتر اكتشاف الموسيقى',
      artist: 'الفنان',
      releasedFrom: 'صدر من',
      releasedThrough: 'صدر حتى',
      inLibrary: 'في المكتبة',
      apply: 'تطبيق فلاتر الموسيقى',
      clear: 'مسح فلاتر الموسيقى',
      done: 'تم',
      soundtrack: 'موسيقى تصويرية',
      compilation: 'تجميعة',
    },
  }[locale];
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { locale, enabledMediaCategories: { music: true } } })
  );
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: { musicEnabled: true, enabledMediaCategories: { music: true } },
    })
  );
  const artistId = '5b36cb67-befa-41ca-a91d-a6dcf1f68062';
  const filters = {
    query: 'Jazz',
    artist: 'Fixture Artist',
    artistId,
    availability: 'flac',
    primaryReleaseDateGte: '1990-01-01',
    primaryReleaseDateLte: '2000-12-31',
    genre: 'jazz',
    sortBy: 'release_date.asc',
  };
  const observed: URLSearchParams[] = [];
  await page.route('**/api/v1/discover/music?*', (route) => {
    observed.push(new URL(route.request().url()).searchParams);
    return route.fulfill({ json: paged([]) });
  });
  const { query, ...bookmark } = filters;
  const params = new URLSearchParams({
    ...bookmark,
    search: query,
    releaseType: 'EP,Soundtrack',
  });
  await page.goto(testAppPath('/music?' + params));
  await expect(page.getByRole('heading', { name: copy.title })).toBeVisible();
  await expect(page.getByText(copy.subtitle)).toBeVisible();
  await expect(page.getByPlaceholder(copy.search)).toHaveValue(query);
  await openDiscoveryFilters(page);
  await expect(
    page.getByRole('combobox', { name: copy.sort, exact: true })
  ).toHaveValue(filters.sortBy);
  await expect(page.getByRole('form', { name: copy.filters })).toBeVisible();
  await expect
    .poll(() =>
      observed.some(
        (read) =>
          read.get('releaseType') === 'ep,soundtrack' &&
          Object.entries(filters).every(
            ([key, value]) => read.get(key) === value
          )
      )
    )
    .toBe(true);
  await closeDiscoveryFilters(page);
  await page.getByRole('button', { name: /EP \+ 1$/ }).click();
  const releaseTypes = page.getByRole('dialog', { name: copy.releaseTypes });
  await expect(
    releaseTypes.getByRole('button', { name: 'EP', exact: true })
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    releaseTypes.getByRole('button', { name: copy.soundtrack, exact: true })
  ).toHaveAttribute('aria-pressed', 'true');
  await releaseTypes
    .getByRole('button', { name: copy.compilation, exact: true })
    .click();
  await expect
    .poll(() => observed.at(-1)?.get('releaseType'))
    .toBe('ep,soundtrack,compilation');
  await releaseTypes
    .getByRole('button', { name: copy.anyReleaseType, exact: true })
    .click();
  await expect.poll(() => observed.at(-1)?.get('releaseType')).toBeNull();
  await releaseTypes
    .getByRole('button', { name: copy.done, exact: true })
    .click();
  const form = page.getByRole('form', { name: copy.filters });
  await openDiscoveryFilters(page);
  await expect(form.getByRole('searchbox', { name: copy.artist })).toHaveValue(
    filters.artist
  );
  await expect(
    form.getByRole('combobox', { name: copy.inLibrary })
  ).toHaveValue('flac');
  await form.getByRole('searchbox', { name: copy.artist }).fill('New Artist');
  await form.getByLabel(copy.releasedFrom).fill('2001-01-01');
  await form.getByLabel(copy.releasedThrough).fill('2010-12-31');
  await form
    .getByRole('combobox', { name: copy.inLibrary })
    .selectOption('mp3');
  await form.getByRole('button', { name: copy.apply }).click();
  await expect
    .poll(() => Object.fromEntries(observed.at(-1) ?? []))
    .toMatchObject({
      artist: 'New Artist',
      availability: 'mp3',
      primaryReleaseDateGte: '2001-01-01',
      primaryReleaseDateLte: '2010-12-31',
      query,
    });
  expect(observed.at(-1)?.has('artistId')).toBe(false);
  await form.getByRole('button', { name: copy.clear }).click();
  await expect.poll(() => observed.at(-1)?.has('availability')).toBe(false);
  expect(observed.at(-1)?.get('query')).toBe(query);
  if (process.env.LUMEN_MUSIC_BASELINE_CAPTURE) {
    await page.screenshot({
      path: `${process.env.LUMEN_MUSIC_BASELINE_CAPTURE}-${test.info().project.name}.png`,
      fullPage: true,
    });
  }
  if (process.env.LUMEN_MUSIC_CAPTURE) {
    await page.screenshot({
      path: `${process.env.LUMEN_MUSIC_CAPTURE}-${locale}-${test.info().project.name}.png`,
      fullPage: true,
    });
  }
});

test('Music discovery localizes provider failure and empty recovery states', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/service/music', (route) =>
    route.fulfill({ json: [] })
  );
  const locale = ['fr', 'ar'].includes(process.env.LUMEN_MUSIC_LOCALE ?? '')
    ? (process.env.LUMEN_MUSIC_LOCALE as 'fr' | 'ar')
    : 'en';
  const copy = {
    en: {
      title: 'Could not load music',
      loadMore: 'Couldn’t load more.',
      retry: 'Retry',
      empty: 'Nothing here',
    },
    fr: {
      title: 'Impossible de charger la musique',
      loadMore: 'Impossible de charger la suite.',
      retry: 'Réessayer',
      empty: 'Aucun résultat',
    },
    ar: {
      title: 'تعذر تحميل الموسيقى',
      loadMore: 'تعذر تحميل المزيد.',
      retry: 'إعادة المحاولة',
      empty: 'لا توجد نتائج',
    },
  }[locale];
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { locale, enabledMediaCategories: { music: true } } })
  );
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: { musicEnabled: true, enabledMediaCategories: { music: true } },
    })
  );
  let attempts = 0;
  await page.route('**/api/v1/discover/music?*', (route) =>
    ++attempts === 1
      ? route.fulfill({ status: 503, json: { message: 'temporary failure' } })
      : route.fulfill({ json: paged([]) })
  );
  await page.goto(testAppPath('/music'));
  await expect(page.getByText(copy.title)).toBeVisible();
  const recovery = page.getByRole('alert').filter({ hasText: copy.loadMore });
  await expect(recovery).toBeVisible();
  await recovery.getByRole('button', { name: copy.retry }).click();
  await expect(page.getByText(copy.empty)).toBeVisible();
  expect(attempts).toBe(2);
});

test('Music album and artist details localize their controls and metadata', async ({
  page,
}) => {
  await fixtures(page);
  const locale = ['fr', 'ar'].includes(
    process.env.LUMEN_MUSIC_DETAIL_LOCALE ?? ''
  )
    ? (process.env.LUMEN_MUSIC_DETAIL_LOCALE as 'fr' | 'ar')
    : 'en';
  const copy = {
    en: {
      request: 'Request FLAC',
      discography: 'View Discography',
      tracks: 'Tracks',
      plays: '1.2K listens',
      trackCount: '1 song',
      artist: 'Artist',
      released: 'Released',
      label: 'Label',
      type: 'Type',
      albums: 'Albums',
      since: 'Since 1990',
      releaseCount: '21 releases',
      showAll: 'Show All',
      filter: 'Filter Music by Artist',
      search: 'Search Prowlarr',
      associations: 'Explore Associations',
      albumDetails: 'Album Details',
      similarArtists: 'Similar Artists',
      blocklist: 'Add to Blocklist',
      blocklistQuestion: 'Add to the Blocklist?',
      cancel: 'Cancel',
      editionCompare: 'Compare Editions',
      missingTracks: 'Missing tracks: Bonus Track',
      extraTracks: 'Additional tracks: Bonus Track, Demo',
      requestEdition: 'Request this edition',
      libraryHealth: 'Library Health',
      healthIssue: 'Suspected transcode',
      healthReason: 'The lossless file may be transcoded.',
      healthFix: 'Fix 1 issue with Soulseek',
      musicBrainzRating: 'MusicBrainz: 4.2/5 from 128 votes',
      discogsFailure: 'Discogs: temporarily unavailable',
    },
    fr: {
      request: 'Demander FLAC',
      discography: 'Voir la discographie',
      tracks: 'Pistes',
      plays: '1K écoutes',
      trackCount: '1 chanson',
      artist: 'Artiste',
      released: 'Date de sortie',
      label: 'Label',
      type: 'Type',
      albums: 'Albums',
      since: 'Depuis 1990',
      releaseCount: '21 sorties',
      showAll: 'Tout afficher',
      filter: 'Filtrer la musique par artiste',
      search: 'Rechercher avec Prowlarr',
      associations: 'Explorer les associations',
      albumDetails: 'Détails de l’album',
      similarArtists: 'Artistes similaires',
      blocklist: 'Ajouter à la liste de blocage',
      blocklistQuestion: 'Ajouter à la liste de blocage ?',
      cancel: 'Annuler',
      editionCompare: 'Comparer les éditions',
      missingTracks: 'Pistes manquantes : Bonus Track',
      extraTracks: 'Pistes supplémentaires : Bonus Track, Demo',
      requestEdition: 'Demander cette édition',
      libraryHealth: 'Santé de la bibliothèque',
      healthIssue: 'Transcodage suspecté',
      healthReason: 'The lossless file may be transcoded.',
      healthFix: 'Corriger 1 problème avec Soulseek',
      musicBrainzRating: 'MusicBrainz : 4.2/5, 128 votes',
      discogsFailure: 'Discogs : temporairement indisponible',
    },
    ar: {
      request: 'طلب FLAC',
      discography: 'عرض تسجيلات الفنان',
      tracks: 'المقاطع',
      plays: '1K استماع',
      trackCount: 'أغنية واحدة',
      artist: 'الفنان',
      released: 'تاريخ الإصدار',
      label: 'شركة الإنتاج',
      type: 'النوع',
      albums: 'الألبومات',
      since: 'منذ 1990',
      releaseCount: '21 إصدارات',
      showAll: 'عرض الكل',
      filter: 'تصفية الموسيقى حسب الفنان',
      search: 'البحث في Prowlarr',
      associations: 'استكشاف الارتباطات',
      albumDetails: 'تفاصيل الألبوم',
      similarArtists: 'فنانون مشابهون',
      blocklist: 'إضافة إلى قائمة الحظر',
      blocklistQuestion: 'إضافة إلى قائمة الحظر؟',
      cancel: 'إلغاء',
      editionCompare: 'مقارنة الإصدارات',
      missingTracks: 'مقاطع مفقودة: Bonus Track',
      extraTracks: 'مقاطع إضافية: Bonus Track, Demo',
      requestEdition: 'طلب هذا الإصدار',
      libraryHealth: 'سلامة المكتبة',
      healthIssue: 'اشتباه بتحويل الترميز',
      healthReason: 'The lossless file may be transcoded.',
      healthFix: 'إصلاح مشكلة واحدة باستخدام Soulseek',
      musicBrainzRating: 'MusicBrainz: ‏4.2/5 من 128 تقييمًا',
      discogsFailure: 'Discogs: غير متاح مؤقتًا',
    },
  }[locale];
  const album = '397b4ce9-89a1-41f8-9599-68983ee4a767';
  const artist = '934ebb1e-9e64-4a2d-abc2-8aea39d7b50c';
  let musicPermissions = 268435474;
  await page.route('**/api/v1/service/music', (route) =>
    route.fulfill({ json: [] })
  );
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { locale, enabledMediaCategories: { music: true } } })
  );
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ json: { id: 1, permissions: musicPermissions } })
  );
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: { musicEnabled: true, enabledMediaCategories: { music: true } },
    })
  );
  await page.route('**/api/v1/service/lidarr', (route) =>
    route.fulfill({
      json: [
        { id: 12, name: 'Fixture FLAC', musicQuality: 'flac', isDefault: true },
      ],
    })
  );
  await page.route(`**/api/v1/music/${album}`, (route) =>
    route.fulfill({
      json: {
        id: album,
        title: 'Fixture Album',
        artist: { id: artist, name: 'Fixture Artist' },
        releaseDate: '2024-02-03',
        recordLabel: 'Fixture Records',
        type: 'Album',
        stats: { totalListenCount: 1200 },
        tracks: [
          {
            position: 1,
            name: 'Fixture Track',
            length: 180,
            totalListenCount: 120,
          },
        ],
      },
    })
  );
  await page.route(`**/api/v1/music/${album}/rating`, (route) =>
    route.fulfill({
      json: {
        ratings: [
          {
            source: 'musicbrainz',
            score: 4.2,
            scale: 5,
            votes: 128,
            url: 'https://musicbrainz.org/release-group/fixture',
          },
        ],
        failedSources: ['discogs'],
      },
    })
  );
  await page.route(`**/api/v1/collectors/variants/${album}`, (route) =>
    route.fulfill({
      json: {
        variants: [
          {
            releaseId: '11111111-1111-4111-8111-111111111111',
            title: 'Fixture Album',
            year: 2024,
            formats: ['CD'],
            edition: 'standard',
            trackCount: 10,
            extraTracks: [],
            missingTracks: ['Bonus Track'],
            evidence: [],
            isStandard: true,
          },
          {
            releaseId: '22222222-2222-4222-8222-222222222222',
            title: 'Fixture Album Deluxe',
            disambiguation: 'Deluxe Edition',
            year: 2024,
            formats: ['CD', 'Digital Media'],
            edition: 'deluxe',
            trackCount: 12,
            extraTracks: ['Bonus Track', 'Demo'],
            missingTracks: [],
            evidence: ['Includes two additional tracks.'],
            isStandard: false,
          },
        ],
      },
    })
  );
  await page.route('**/api/v1/soulseek/status', (route) =>
    route.fulfill({ json: { configured: true, canRequest: false } })
  );
  const remediationCalls: { issueIds: string[] }[] = [];
  await page.route(`**/api/v1/soulseek/albums/${album}/issues`, (route) =>
    route.fulfill({
      json: {
        issues: [
          {
            issueId: 'health-fix-1',
            type: 'SuspectedTranscode',
            severity: 'high',
            status: 'open',
            title: 'Fixture Track',
            reason: 'The lossless file may be transcoded.',
            canAutoFix: true,
          },
        ],
      },
    })
  );
  await page.route(`**/api/v1/soulseek/albums/${album}/remediate`, (route) => {
    remediationCalls.push(route.request().postDataJSON());
    return route.fulfill({ json: { issueCount: 1 } });
  });
  const requestedMusicVariants: string[] = [];
  await page.route('**/api/v1/request', (route) => {
    const body = route.request().postDataJSON();
    if (body?.variantKey) requestedMusicVariants.push(body.variantKey);
    return route.fulfill({ json: { id: 42 } });
  });
  await page.route(`**/api/v1/blocklist/${album}?mediaType=music`, (route) =>
    route.fulfill({ status: 404, json: { message: 'Not blocklisted' } })
  );
  await page.route(`**/api/v1/artist/${artist}*`, (route) =>
    route.fulfill({
      json: {
        artist: {
          id: artist,
          name: 'Fixture Artist',
          type: 'Person',
          area: 'Fixture City',
          beginYear: 1990,
        },
        releaseGroups: [
          {
            id: album,
            title: 'Fixture Album',
            'primary-type': 'Album',
            posterPath: '/qa-poster.png',
            artist: { id: artist, name: 'Fixture Artist' },
          },
        ],
        typeCounts: { Album: 21 },
      },
    })
  );
  const similarArtists = {
    page: 1,
    pageSize: 20,
    totalPages: 1,
    totalResults: 1,
    results: [
      {
        id: 'similar-artist-1',
        name: 'Similar Fixture Artist',
        mediaType: 'artist',
        type: 'Group',
        'sort-name': 'Similar Fixture Artist',
        artistThumb: '/similar-artist.png',
      },
    ],
  };
  let albumSimilarRequests = 0;
  await page.route(`**/api/v1/music/${album}/artist-similar`, (route) => {
    albumSimilarRequests++;
    return route.fulfill({ json: similarArtists });
  });
  await page.route(`**/api/v1/artist/${artist}/similar`, (route) =>
    route.fulfill({ json: similarArtists })
  );

  await page.goto(testAppPath(`/music/${album}`));
  await expect(
    page.locator('h1').getByText('Fixture Album', { exact: true })
  ).toBeVisible();
  await expect(page.getByRole('button', { name: copy.request })).toBeVisible();
  await page.locator('details.music-more > summary').click();
  await expect(page.getByRole('link', { name: copy.search })).toBeVisible();
  await expect(
    page.getByRole('link', { name: copy.associations })
  ).toBeVisible();
  const blocklist = page.getByRole('button', { name: copy.blocklist });
  await expect(blocklist).toBeVisible();
  await blocklist.click();
  await expect(page.getByRole('alertdialog')).toContainText(
    copy.blocklistQuestion
  );
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: copy.cancel })
    .click();
  await page.locator('details.music-more > summary').click();
  await expect(
    page.getByRole('link', { name: copy.discography })
  ).toBeVisible();
  await expect(page.getByText(copy.tracks, { exact: true })).toBeVisible();
  await expect(page.getByText(copy.plays, { exact: true })).toBeVisible();
  await expect(page.getByText(copy.trackCount, { exact: true })).toBeVisible();
  await expect(
    page.getByTestId('music-ratings').getByRole('link', {
      name: copy.musicBrainzRating,
    })
  ).toBeVisible();
  await expect(page.getByTestId('music-ratings')).toContainText(
    copy.discogsFailure
  );
  await expect(
    page.getByTestId('music-ratings').getByRole('link')
  ).toHaveAttribute('href', 'https://musicbrainz.org/release-group/fixture');
  await expect.poll(() => albumSimilarRequests).toBe(1);
  await expect(
    page.getByRole('heading', { name: copy.similarArtists, exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Similar Fixture Artist' })
  ).toHaveAttribute('href', testAppPath('/artist/similar-artist-1'));
  await expect(
    page.getByRole('heading', { name: copy.editionCompare })
  ).toBeVisible();
  await expect(page.getByText(copy.missingTracks)).toBeVisible();
  await expect(page.getByText(copy.extraTracks)).toBeVisible();
  const ratingsCapture = process.env.LUMEN_MUSIC_RATINGS_CAPTURE_DIR;
  if (
    ratingsCapture &&
    ['desktop', 'iphone'].includes(test.info().project.name)
  ) {
    if (process.env.LUMEN_MUSIC_RATINGS_BASELINE === 'true') {
      const baselineStyle = await page.addStyleTag({
        content:
          '#music-ratings, #music-edition-compare, #music-library-health { display: none !important; }',
      });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: `${ratingsCapture}/${locale}-${test.info().project.name}.png`,
        fullPage: true,
      });
      await baselineStyle.evaluate((element) => element.remove());
    } else {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: `${ratingsCapture}/${locale}-${test.info().project.name}.png`,
        fullPage: true,
      });
    }
  }
  await page.getByRole('button', { name: copy.requestEdition }).last().click();
  await expect
    .poll(() => requestedMusicVariants)
    .toEqual(['22222222-2222-4222-8222-222222222222']);
  // Album Details is a part of the Credits & Details box
  await page
    .locator('details.adv')
    .filter({ hasText: copy.albumDetails })
    .locator('summary')
    .first()
    .click();
  await expect(
    page.getByRole('heading', { name: copy.albumDetails, exact: true })
  ).toBeVisible();
  for (const label of [copy.artist, copy.released, copy.label, copy.type])
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(test.info().project.use.viewport?.width ?? 1440);
  if (process.env.LUMEN_MUSIC_DETAIL_CAPTURE) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: `${process.env.LUMEN_MUSIC_DETAIL_CAPTURE}-album-${locale}-${test.info().project.name}.png`,
      fullPage: process.env.LUMEN_MUSIC_DETAIL_CAPTURE_VIEWPORT !== '1',
    });
  }

  if ((page.viewportSize()?.width ?? 1440) < 700) await openAlbumMore(page);
  await page.getByRole('button', { name: copy.libraryHealth }).click();
  await expect(page.getByText(copy.healthIssue)).toBeVisible();
  await expect(page.getByText(copy.healthReason)).toBeVisible();
  const healthCapture = process.env.LUMEN_MUSIC_HEALTH_CAPTURE_DIR;
  if (
    healthCapture &&
    ['desktop', 'iphone'].includes(test.info().project.name)
  ) {
    const hideToast = await page.addStyleTag({
      content: '.toast { display: none !important; }',
    });
    await page.screenshot({
      path: `${healthCapture}/${locale}-${test.info().project.name}.png`,
      fullPage: true,
    });
    await hideToast.evaluate((element) => element.remove());
  }
  await page.getByRole('button', { name: copy.healthFix }).click();
  await expect
    .poll(() => remediationCalls)
    .toEqual([{ issueIds: ['health-fix-1'] }]);
  musicPermissions = 4294967296;
  await page.reload();
  await expect(
    page.locator('h1').getByText('Fixture Album', { exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: copy.libraryHealth })
  ).toHaveCount(0);

  await page.goto(testAppPath(`/artist/${artist}`));
  await expect(
    page.getByRole('heading', { name: 'Fixture Artist' })
  ).toBeVisible();
  // phones keep these in the More sheet
  await openMoreActions(page);
  await expect(
    page.getByRole('link', { name: copy.discography })
  ).toBeVisible();
  await expect(page.getByRole('link', { name: copy.filter })).toBeVisible();
  await expect(page.getByRole('heading', { name: copy.albums })).toBeVisible();
  await expect(page.getByText(copy.since, { exact: true })).toBeVisible();
  await expect(
    page.getByText(copy.releaseCount, { exact: true })
  ).toBeVisible();
  await expect(page.getByRole('button', { name: copy.showAll })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: copy.similarArtists, exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Similar Fixture Artist' })
  ).toHaveAttribute('href', testAppPath('/artist/similar-artist-1'));
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(test.info().project.use.viewport?.width ?? 1440);
  if (process.env.LUMEN_MUSIC_DETAIL_CAPTURE) {
    await page.screenshot({
      path: `${process.env.LUMEN_MUSIC_DETAIL_CAPTURE}-artist-${locale}-${test.info().project.name}.png`,
      fullPage: true,
    });
  }
});

test('artist detail groups secondary release types and loads the rest of a release group', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/service/music', (route) =>
    route.fulfill({ json: [] })
  );
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: { musicEnabled: true, enabledMediaCategories: { music: true } },
    })
  );
  const artistId = 'fixture-artist-release-groups';
  const albumReleases = Array.from({ length: 21 }, (_, index) => ({
    id: `album-${String(index + 1).padStart(2, '0')}`,
    title: `Fixture Album ${index + 1}`,
    'primary-type': 'Album',
    'first-release-date': `${2025 - index}-01-01`,
    'artist-credit': [{ name: 'Fixture Artist' }],
  }));
  const specialReleases = [
    {
      id: 'live-release',
      title: 'Live Fixture',
      'primary-type': 'Album',
      secondary_types: ['Live'],
      'artist-credit': [{ name: 'Fixture Artist' }],
    },
    {
      id: 'compilation-release',
      title: 'Compilation Fixture',
      'primary-type': 'Album',
      secondary_types: ['Compilation'],
      'artist-credit': [{ name: 'Fixture Artist' }],
    },
  ];
  const requestedTypes: string[] = [];
  let expandedRequestAttempts = 0;
  await page.route(`**/api/v1/artist/${artistId}*`, (route) => {
    const url = new URL(route.request().url());
    const type = url.searchParams.get('albumType');
    if (type) requestedTypes.push(type);
    const releaseGroups =
      type === 'Album'
        ? albumReleases
        : [...albumReleases.slice(0, 20), ...specialReleases];
    if (type === 'Album' && expandedRequestAttempts++ === 0) {
      return route.fulfill({
        status: 503,
        json: { message: 'Temporary music metadata failure' },
      });
    }
    return route.fulfill({
      json: {
        artist: {
          id: artistId,
          name: 'Fixture Artist',
          type: 'Person',
          area: 'Fixture City',
          beginYear: 1990,
        },
        wikipedia: {
          title: 'Fixture Artist',
          url: 'https://en.wikipedia.org/wiki/Fixture_Artist',
          content: 'A fixture biography for the artist detail page.',
        },
        releaseGroups,
        typeCounts: { Album: 21, Live: 1, Compilation: 1 },
      },
    });
  });

  await page.goto(testAppPath(`/artist/${artistId}`));
  const capture = process.env.LUMEN_MUSIC_ARTIST_GROUP_CAPTURE;
  await expect(
    page.getByRole('heading', { name: 'Albums (21)' })
  ).toBeVisible();
  await expect(page.getByText('23 releases', { exact: true })).toBeVisible();
  await expect(
    page.getByText('A fixture biography for the artist detail page.', {
      exact: true,
    })
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Live (1)' })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Compilation (1)' })
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Live Fixture' })).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Compilation Fixture' })
  ).toBeVisible();
  if (capture) {
    await page.screenshot({
      path: `${capture}-initial-${test.info().project.name}.png`,
      fullPage: true,
    });
  }
  await page.getByRole('button', { name: 'Show All' }).click();
  await expect(page.getByRole('button', { name: 'Show All' })).toBeEnabled();
  await page.getByRole('button', { name: 'Show All' }).click();
  await expect(
    page.getByRole('link', { name: 'Fixture Album 21' })
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Show Less' })).toBeVisible();
  if (capture) {
    await page.screenshot({
      path: `${capture}-expanded-${test.info().project.name}.png`,
      fullPage: true,
    });
  }
  await page.getByRole('button', { name: 'Show Less' }).click();
  await expect(
    page.getByRole('link', { name: 'Fixture Album 21' })
  ).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show All' })).toBeVisible();
  expect(requestedTypes).toEqual(['Album', 'Album']);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(test.info().project.use.viewport?.width ?? 1440);
});

test('configured music shelves preserve genre and yearly chart in Music', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/service/music', (route) =>
    route.fulfill({ json: [] })
  );
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        musicEnabled: true,
        enabledMediaCategories: { music: true },
        hideAvailable: true,
        hideBlocklisted: true,
      },
    })
  );
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { enabledMediaCategories: { music: true } } })
  );
  await page.route('**/api/v1/settings/discover', (route) =>
    route.fulfill({
      json: [
        {
          id: 25,
          type: 25,
          order: 1,
          enabled: true,
          title: 'Music Genre Shelf',
          data: 'drum & bass',
        },
        {
          id: 26,
          type: 26,
          order: 2,
          enabled: true,
          title: 'Yearly Chart Shelf',
          data: 'popular.year',
        },
      ],
    })
  );
  const reads: URLSearchParams[] = [];
  await page.route(/\/api\/v1\/discover\/music\?/, (route) => {
    const query = new URL(route.request().url()).searchParams;
    reads.push(query);
    return route.fulfill({
      json: paged([
        {
          id: 'album-fixture',
          mediaType: 'album',
          title: query.has('genre') ? 'Genre Fixture' : 'Chart Fixture',
        },
        {
          id: 'available-album-fixture',
          mediaType: 'album',
          title: 'Available Fixture',
          mediaInfo: { status: 5 },
        },
        {
          id: 'blocklisted-album-fixture',
          mediaType: 'album',
          title: 'Blocklisted Fixture',
          mediaInfo: { status: 6 },
        },
      ]),
    });
  });
  await page.goto(testAppPath('/'));
  const genre = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Music Genre Shelf' }) });
  const chart = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Yearly Chart Shelf' }) });
  await genre.scrollIntoViewIfNeeded();
  await expect(
    genre.getByRole('link', { name: 'Genre Fixture' })
  ).toBeVisible();
  await chart.scrollIntoViewIfNeeded();
  await expect(
    chart.getByRole('link', { name: 'Chart Fixture' })
  ).toBeVisible();
  for (const shelf of [genre, chart]) {
    await expect(
      shelf.getByRole('link', { name: 'Available Fixture' })
    ).toHaveCount(0);
    await expect(
      shelf.getByRole('link', { name: 'Blocklisted Fixture' })
    ).toHaveCount(0);
  }
  expect(reads.some((q) => q.get('sortBy') === 'popular.year')).toBe(true);
  await expect(chart.getByRole('link', { name: 'See all' })).toHaveAttribute(
    'href',
    testAppPath('/music?sort=popular.year')
  );
  await genre.getByRole('link', { name: 'See all' }).click();
  await expect(
    page.getByRole('button', { name: 'Clear Genre: drum & bass' })
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Genre Fixture' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear Genre: drum & bass' }).click();
  await expectAppUrl(page, /\/music\?sort=ranked$/);
  await expect(page.getByRole('link', { name: 'Chart Fixture' })).toBeVisible();
});

test('movie associations preserve related identities and explanations', async ({
  page,
}) => {
  await fixtures(page);
  await page.route(
    '**/api/v1/association/movie/101?includeWeak=true',
    (route) =>
      route.fulfill({
        json: {
          root: { title: 'The Test Film' },
          edges: [
            {
              type: 'recommended',
              reason: 'Often recommended together',
              node: { mediaType: 'tv', id: 101, name: 'Related Series' },
            },
            {
              type: 'shared-person',
              reason: 'Worked on the soundtrack',
              node: { mediaType: 'person', id: 101, name: 'Related Person' },
            },
          ],
        },
      })
  );
  await page.goto(testAppPath('/movie/101'));
  await page.getByRole('link', { name: 'Explore Associations' }).click();
  await expect(
    page.getByRole('heading', { name: 'Associations for The Test Film' })
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Related Series' })
  ).toHaveAttribute('href', testAppPath('/tv/101'));
  await expect(
    page.getByRole('link', { name: 'Related Person' })
  ).toHaveAttribute('href', testAppPath('/person/101'));
  await page.getByLabel('Relationship').selectOption('shared-person');
  await expect(page.getByRole('link', { name: 'Related Series' })).toHaveCount(
    0
  );
  await expect(page.getByText('Worked on the soundtrack')).toBeVisible();
  await expectAppUrl(page, /type=shared-person$/);
  if (page.viewportSize()!.width >= 640) {
    await page.getByRole('button', { name: 'Graph', exact: true }).click();
    const graph = page.getByRole('region', { name: 'Association Graph' });
    const node = graph.getByRole('button', {
      name: 'Related Person, Shared People',
    });
    await expect(graph.getByRole('button')).toHaveCount(1);
    await node.focus();
    await page.keyboard.press('Enter');
    await expect(node).toHaveAttribute('aria-pressed', 'true');
    await expect(
      graph.getByRole('link', { name: 'Related Person' })
    ).toHaveAttribute('href', testAppPath('/person/101'));
    await expect(graph.getByText('Worked on the soundtrack')).toBeVisible();
    await page.getByRole('button', { name: 'List', exact: true }).click();
    await expect(graph).toHaveCount(0);
    await expect(
      page.getByRole('link', { name: 'Related Person' })
    ).toBeVisible();
  } else {
    await expect(
      page.getByRole('button', { name: 'Graph', exact: true })
    ).toHaveCount(0);
    await page.goto(testAppPath('/associations/movie/101?view=graph'));
    await expect(
      page.getByRole('link', { name: 'Related Person' })
    ).toBeVisible();
  }
});

test('Associations localize relationship filters, graph controls, and generated reasons', async ({
  page,
}) => {
  await fixtures(page);
  const locale = ['fr', 'ar'].includes(
    process.env.LUMEN_ASSOCIATIONS_LOCALE ?? ''
  )
    ? (process.env.LUMEN_ASSOCIATIONS_LOCALE as 'fr' | 'ar')
    : 'en';
  const copy = {
    en: {
      title: 'Associations for The Test Film',
      back: 'Back to Details',
      relationship: 'Relationship',
      all: 'All Relationships',
      similar: 'Similar',
      sharedPerson: 'Shared People',
      graph: 'Graph',
      graphRegion: 'Association Graph',
      list: 'List',
      selectNode: 'Select a node to see why it’s related.',
      personReason: 'Nora scored this',
      invalid: 'Invalid association title.',
      loadFailed: 'Couldn’t load associations',
      loadError: 'Could not load associations. Try again.',
      retry: 'Retry',
      empty: 'No associations found.',
    },
    fr: {
      title: 'Associations pour The Test Film',
      back: 'Retour aux détails',
      relationship: 'Relation',
      all: 'Toutes les relations',
      similar: 'Similaire',
      sharedPerson: 'Personnes en commun',
      graph: 'Graphe',
      graphRegion: 'Graphe des associations',
      list: 'Liste',
      selectNode: 'Sélectionnez un nœud pour voir la raison de cette relation.',
      personReason: 'Nora a composé la musique',
      invalid: 'Titre invalide pour les associations.',
      loadFailed: 'Impossible de charger les associations',
      loadError: 'Impossible de charger les associations. Réessayez.',
      retry: 'Réessayer',
      empty: 'Aucune association trouvée.',
    },
    ar: {
      title: 'ارتباطات The Test Film',
      back: 'العودة إلى التفاصيل',
      relationship: 'العلاقة',
      all: 'كل العلاقات',
      similar: 'مشابه',
      sharedPerson: 'أشخاص مشتركون',
      graph: 'رسم بياني',
      graphRegion: 'الرسم البياني للارتباطات',
      list: 'قائمة',
      selectNode: 'اختر عقدة لمعرفة سبب ارتباطها.',
      personReason: 'ألّف Nora موسيقى هذا العمل',
      invalid: 'عنوان غير صالح لعرض الارتباطات.',
      loadFailed: 'تعذر تحميل الارتباطات',
      loadError: 'تعذر تحميل الارتباطات. حاول مرة أخرى.',
      retry: 'إعادة المحاولة',
      empty: 'لم يتم العثور على ارتباطات.',
    },
  }[locale];
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { locale, enabledMediaCategories: { movie: true } } })
  );
  await page.route(
    '**/api/v1/association/movie/101?includeWeak=true',
    (route) =>
      route.fulfill({
        json: {
          root: { title: 'The Test Film' },
          edges: [
            {
              type: 'similar',
              reason: 'Similar tone and audience',
              reasonKey: 'similarToneAudience',
              node: { mediaType: 'movie', id: 102, title: 'Similar Film' },
            },
            {
              type: 'shared-person',
              reason: 'Nora scored this',
              reasonKey: 'personScoredThis',
              reasonValues: { personName: 'Nora' },
              node: { mediaType: 'person', id: 103, name: 'Nora' },
            },
            {
              type: 'shared-person',
              reason: 'A provider-specific explanation',
              reasonKey: 'constructor',
              node: { mediaType: 'book', id: 'OL123W', title: 'Related Book' },
            },
          ],
        },
      })
  );
  let allowRetry = false;
  await page.route(
    '**/api/v1/association/movie/104?includeWeak=true',
    (route) => {
      if (!allowRetry) {
        return route.fulfill({ status: 404, json: { message: 'Not found' } });
      }
      return route.fulfill({
        json: { root: { title: 'The Test Film' }, edges: [] },
      });
    }
  );

  await page.goto(testAppPath('/associations/movie/101'));
  await expect(page.getByRole('heading', { name: copy.title })).toBeVisible();
  await expect(page.getByRole('link', { name: copy.back })).toHaveAttribute(
    'href',
    testAppPath('/movie/101')
  );
  const relationship = page.getByRole('combobox', {
    name: copy.relationship,
  });
  await expect(relationship.locator('option').first()).toHaveText(copy.all);
  await expect(
    relationship.locator('option', { hasText: copy.similar })
  ).toHaveCount(1);
  await expect(
    relationship.locator('option', { hasText: copy.sharedPerson })
  ).toHaveCount(1);
  await expect(page.getByText(copy.personReason)).toBeVisible();
  await expect(page.getByText('A provider-specific explanation')).toBeVisible();
  if (process.env.LUMEN_ASSOCIATIONS_CAPTURE) {
    await page.screenshot({
      path: `${process.env.LUMEN_ASSOCIATIONS_CAPTURE}-list-${locale}-${test.info().project.name}.png`,
      fullPage: true,
    });
  }
  await relationship.selectOption('shared-person');
  await expect(page.getByRole('link', { name: 'Similar Film' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Nora' })).toBeVisible();

  if ((page.viewportSize()?.width ?? 0) >= 640) {
    await page.getByRole('button', { name: copy.graph, exact: true }).click();
    const graph = page.getByRole('region', { name: copy.graphRegion });
    await expect(graph.getByText(copy.selectNode)).toBeVisible();
    const node = graph.getByRole('button', {
      name: `Nora, ${copy.sharedPerson}`,
    });
    await node.focus();
    await page.keyboard.press('Enter');
    await expect(node).toHaveAttribute('aria-pressed', 'true');
    await expect(graph.getByText(copy.personReason)).toBeVisible();
    if (process.env.LUMEN_ASSOCIATIONS_CAPTURE) {
      await page.screenshot({
        path: `${process.env.LUMEN_ASSOCIATIONS_CAPTURE}-graph-${locale}-${test.info().project.name}.png`,
        fullPage: true,
      });
    }
    await page.getByRole('button', { name: copy.list, exact: true }).click();
    await expect(page.getByRole('link', { name: 'Nora' })).toBeVisible();
  } else {
    await expect(
      page.getByRole('button', { name: copy.graph, exact: true })
    ).toHaveCount(0);
  }
  await page.goto(testAppPath('/associations/movie/not-a-number'));
  await expect(page.getByText(copy.invalid)).toBeVisible();
  await page.goto(testAppPath('/associations/movie/104'));
  await expect(page.getByText(copy.loadFailed, { exact: true })).toBeVisible();
  await expect(page.getByText(copy.loadError)).toBeVisible();
  allowRetry = true;
  await page.getByRole('button', { name: copy.retry }).click();
  await expect(page.getByText(copy.empty)).toBeVisible();
});

test('Collection Associations localize partial-load recovery and retry', async ({
  page,
}) => {
  await fixtures(page);
  const locale = ['fr', 'ar'].includes(
    process.env.LUMEN_ASSOCIATIONS_LOCALE ?? ''
  )
    ? (process.env.LUMEN_ASSOCIATIONS_LOCALE as 'fr' | 'ar')
    : 'en';
  const copy = {
    en: {
      disclosure: 'Collection Associations',
      failedTitle: 'Some associations could not be loaded.',
      failed: 'Some collection items could not be checked. Retry to try again.',
      retry: 'Retry',
      relationship: 'Relationship',
      related: 'Related Film',
      reason: 'Often recommended with this',
    },
    fr: {
      disclosure: 'Associations de la collection',
      failedTitle: 'Certaines associations n’ont pas pu être chargées.',
      failed:
        'Certains éléments de la collection n’ont pas pu être vérifiés. Réessayez.',
      retry: 'Réessayer',
      relationship: 'Relation',
      related: 'Related Film',
      reason: 'Souvent recommandé avec ce titre',
    },
    ar: {
      disclosure: 'ارتباطات المجموعة',
      failedTitle: 'تعذر تحميل بعض الارتباطات.',
      failed: 'تعذر التحقق من بعض عناصر المجموعة. حاول مرة أخرى.',
      retry: 'إعادة المحاولة',
      relationship: 'العلاقة',
      related: 'Related Film',
      reason: 'يُوصى به غالبًا مع هذا العنوان',
    },
  }[locale];
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { locale, enabledMediaCategories: { movie: true } } })
  );
  await page.route('**/api/v1/collection/55', (route) =>
    route.fulfill({
      json: {
        id: 55,
        name: 'Fixture Collection',
        parts: [
          { id: 101, title: 'First Member', mediaType: 'movie' },
          { id: 102, title: 'Second Member', mediaType: 'movie' },
        ],
      },
    })
  );
  let failed = false;
  await page.route('**/api/v1/association/movie/*', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-1);
    if (id === '101' && !failed) {
      failed = true;
      return route.fulfill({
        status: 503,
        json: { message: 'temporary failure' },
      });
    }
    return route.fulfill({
      json: {
        root: { title: 'Fixture Collection' },
        edges:
          id === '102'
            ? [
                {
                  type: 'recommended',
                  reason: 'Often recommended with this',
                  reasonKey: 'oftenRecommended',
                  node: { mediaType: 'movie', id: 103, title: 'Related Film' },
                },
              ]
            : [],
      },
    });
  });

  await page.goto(testAppPath('/collection/55'));
  await page.getByText(copy.disclosure, { exact: true }).click();
  const partial = page.getByRole('alert').filter({ hasText: copy.failedTitle });
  await expect(partial).toContainText(copy.failed);
  await partial.getByRole('button', { name: copy.retry }).click();
  await expect(page.getByRole('link', { name: copy.related })).toBeVisible();
  await expect(page.getByText(copy.reason)).toBeVisible();
  await expect(
    page.getByRole('combobox', { name: copy.relationship })
  ).toBeVisible();
});

test('music and Open Library book details open Associations with exact identity', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/service/music', (route) =>
    route.fulfill({ json: [] })
  );
  const album = '397b4ce9-89a1-41f8-9599-68983ee4a767';
  const artist = '934ebb1e-9e64-4a2d-abc2-8aea39d7b50c';
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        musicEnabled: true,
        booksEnabled: true,
        enabledMediaCategories: { music: true },
      },
    })
  );
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { enabledMediaCategories: { music: true } } })
  );
  await page.route(`**/api/v1/music/${album}`, (route) =>
    route.fulfill({
      json: {
        id: album,
        title: 'Fixture Album',
        artist: { id: artist, name: 'Fixture Artist', area: 'Fixture City' },
        releaseDate: '2024-02-03',
        recordLabel: 'Fixture Records',
        type: 'Album',
        stats: { totalListenCount: 1200 },
        tracks: [
          {
            position: 1,
            name: 'Fixture Track',
            length: 180,
            totalListenCount: 120,
          },
        ],
      },
    })
  );
  await page.route(`**/api/v1/artist/${artist}`, (route) =>
    route.fulfill({
      json: {
        artist: {
          id: artist,
          name: 'Fixture Artist',
          type: 'Person',
          area: 'Fixture City',
          beginYear: 1990,
        },
        releaseGroups: [
          {
            id: album,
            title: 'Fixture Album',
            'primary-type': 'Album',
            posterPath: '/qa-poster.png',
            artist: { id: artist, name: 'Fixture Artist' },
          },
        ],
      },
    })
  );
  await page.route('**/api/v1/book/OL123W', (route) =>
    route.fulfill({
      json: { id: 'OL123W', title: 'Fixture Book', description: 'Description' },
    })
  );
  await page.route(
    '**/api/v1/book/bookshelf%3A1%3Afixture?lookupTitle=Local%20Book',
    (route) =>
      route.fulfill({
        json: {
          id: 'bookshelf:1:fixture',
          title: 'Local Book',
          description: 'Description',
        },
      })
  );
  await page.route(
    '**/api/v1/association/book/OL123W?includeWeak=true',
    (route) =>
      route.fulfill({ json: { root: { title: 'Fixture Book' }, edges: [] } })
  );

  const association = page.getByRole('link', { name: 'Explore Associations' });
  await page.goto(testAppPath(`/music/${album}`));
  await expect(
    page.getByRole('heading', { name: 'Fixture Album' })
  ).toBeVisible();
  // the album page keeps its less used links in the More menu
  await page.locator('#view').getByText('More', { exact: true }).click();
  await expect(association).toHaveAttribute(
    'href',
    testAppPath(`/associations/album/${album}`)
  );
  await page.goto(testAppPath(`/artist/${artist}`));
  await openMoreActions(page);
  await expect(
    page.getByRole('heading', { name: 'Fixture Artist' })
  ).toBeVisible();
  await expect(association).toHaveAttribute(
    'href',
    testAppPath(`/associations/artist/${artist}`)
  );
  await page.goto(testAppPath('/book/OL123W?format=audiobook'));
  await openMoreActions(page);
  await association.click();
  await expect(
    page.getByRole('heading', { name: 'Associations for Fixture Book' })
  ).toBeVisible();
  await page.getByLabel('Relationship').selectOption('recommended');
  await expect(
    page.getByRole('link', { name: 'Back to Details' })
  ).toHaveAttribute('href', testAppPath('/book/OL123W?f=audio'));
  await page.route('**/api/v1/book/bookshelf%3A1%3Afixture', (route) =>
    route.fulfill({
      json: {
        id: 'bookshelf:1:fixture',
        title: 'Local Book',
        description: 'Description',
      },
    })
  );
  await page.goto(testAppPath('/book/bookshelf%3A1%3Afixture'));
  await expect(page.getByRole('link', { name: /^Audiobook / })).toHaveAttribute(
    'href',
    testAppPath('/book/bookshelf%3A1%3Afixture?f=audio&lookupTitle=Local+Book')
  );
  await page.route(
    '**/api/v1/book/bookshelf%3A1%3Afixture/ratings?lookupTitle=Local%20Book',
    (route) =>
      route.fulfill({
        json: {
          average: 4.2,
          count: 24,
          source: 'openlibrary',
          workId: 'OL123W',
        },
      })
  );
  await page.goto(
    testAppPath('/book/bookshelf%3A1%3Afixture?lookupTitle=Local+Book')
  );
  await expect(page.getByRole('heading', { name: 'Local Book' })).toBeVisible();
  await expect(
    page.getByRole('link', { name: '4.2/5 · Open Library' })
  ).toHaveAttribute('href', 'https://openlibrary.org/works/OL123W');
  await expect(association).toHaveCount(0);
  await page.getByRole('link', { name: /^Audiobook / }).click();
  const audio = new URL(page.url());
  expect(audio.searchParams.get('f')).toBe('audio');
  expect(audio.searchParams.get('lookupTitle')).toBe('Local Book');
  await expect(page.getByRole('heading', { name: 'Local Book' })).toBeVisible();
  await page.getByRole('link', { name: /Ebook.*EPUB/i }).click();
  const ebook = new URL(page.url());
  expect(ebook.searchParams.has('f')).toBe(false);
  expect(ebook.searchParams.get('lookupTitle')).toBe('Local Book');
});

test('native companion discovery filters retain genre matching and clear without reapplying aliases', async ({
  page,
}) => {
  await fixtures(page);
  const reads: URLSearchParams[] = [];
  await page.route(/\/api\/v1\/discover\/movies\?/, (route) => {
    reads.push(new URL(route.request().url()).searchParams);
    return route.fulfill({ json: paged([movie]) });
  });
  await page.goto(
    testAppPath(
      './movies?nativeFilters=1&genre=18%2C35&sortBy=vote_average.desc&keywords=12&search=The+Film'
    )
  );
  await expect
    .poll(() => Object.fromEntries(reads.at(-1) ?? []))
    .toMatchObject({
      genre: '18,35',
      sortBy: 'vote_average.desc',
      keywords: '12',
      voteCountGte: '50',
      search: 'The Film',
    });
  await openDiscoveryFilters(page);
  const title = page.getByRole('searchbox', { name: 'Title', exact: true });
  await expect(title).toHaveValue('The Film');
  await title.fill('all');
  await page.getByRole('button', { name: 'Apply Filters' }).click();
  await expect.poll(() => reads.at(-1)?.get('search')).toBe('all');
  expect(reads.at(-1)?.get('genre')).toBe('18,35');
  await page.getByRole('button', { name: /clear discovery filters/i }).click();
  await expect.poll(() => reads.at(-1)?.get('sortBy')).toBe('popularity.desc');
  expect(reads.at(-1)?.has('genre')).toBe(false);
  expect(reads.at(-1)?.has('keywords')).toBe(false);
  expect(reads.at(-1)?.has('voteCountGte')).toBe(false);
  expect(reads.at(-1)?.has('search')).toBe(false);
  await expectAppUrl(page, /\/movies$/);
});

test('native companion discovery bookmarks retain library availability', async ({
  page,
}) => {
  await fixtures(page);
  const queries: (string | null)[] = [];
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({ json: { enable4k: false, movie4kEnabled: true } })
  );
  await page.route('**/api/v1/discover/movies?**', (route) => {
    queries.push(
      new URL(route.request().url()).searchParams.get('availability')
    );
    return route.fulfill({ json: paged([movie]) });
  });
  for (const [search, selected] of [
    ['libraryView=missing', /^Not on /],
    ['libraryView=available', /^On /],
    ['libraryView=missing&availability=4k&search=Test', /^On /],
  ] as const) {
    queries.length = 0;
    await page.goto(testAppPath(`./movies?nativeFilters=1&${search}`));
    const availability = page.getByRole('group', { name: 'Availability' });
    await expect(
      availability.getByRole('button', { name: selected })
    ).toHaveAttribute('aria-pressed', 'true');
    if (search.includes('availability=4k')) {
      await expect(page.getByText('4K discovery is unavailable')).toBeVisible();
      expect(queries).toEqual([]);
      await page.getByRole('button', { name: 'Show HD Results' }).click();
      await expect(page.getByRole('link', { name: movie.title })).toBeVisible();
      expect(queries).toEqual(['hd']);
      expect(new URL(page.url()).searchParams.has('quality')).toBe(false);
    }
    const all = availability.getByRole('button', { name: 'All', exact: true });
    await all.click();
    await expect(all).toHaveAttribute('aria-pressed', 'true');
    expect(new URL(page.url()).searchParams.has('libraryView')).toBe(false);
  }
});

test('a saved 4K discovery filter waits for availability settings and retries failures', async ({
  page,
}) => {
  await fixtures(page);
  let settingsAvailable = false;
  const queries: (string | null)[] = [];
  await page.route('**/api/v1/settings/public', (route) =>
    settingsAvailable
      ? route.fulfill({ json: { enable4k: true } })
      : route.fulfill({
          status: 503,
          json: { message: 'Settings unavailable' },
        })
  );
  await page.route('**/api/v1/discover/movies?**', (route) => {
    queries.push(
      new URL(route.request().url()).searchParams.get('availability')
    );
    return route.fulfill({ json: paged([movie]) });
  });
  await page.goto(testAppPath('./movies?nativeFilters=1&availability=4k'));
  const error = page.getByRole('alert').filter({ hasText: 'sign-in options' });
  await expect(error).toBeVisible();
  expect(queries).toEqual([]);
  await expect(page.getByText('Nothing here', { exact: true })).toHaveCount(0);
  settingsAvailable = true;
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await openDiscoveryFilters(page);
  await expect(page.getByLabel('Availability Quality')).toHaveValue('4k');
  await expect(page.getByRole('link', { name: movie.title })).toBeVisible();
  expect(queries).toEqual(['4k']);
});

test('native search bookmarks retain the decoded term and media scope', async ({
  page,
}) => {
  await fixtures(page);
  const queries: string[] = [];
  const types: (string | null)[] = [];
  const creditFlags: (string | null)[] = [];
  await page.route(/\/api\/v1\/search\?/, (route) => {
    const params = new URL(route.request().url()).searchParams;
    queries.push(params.get('query') ?? '');
    const type = params.get('type');
    types.push(type);
    const includeCredits = params.get('includeCredits');
    creditFlags.push(includeCredits);
    return route.fulfill({
      json: paged([
        { ...movie, title: 'Bookmark Film' },
        {
          id: 202,
          mediaType: 'tv',
          name: 'Bookmark Series',
          firstAirDate: '2020-03-01',
          voteAverage: 7.12,
          ...(type === 'tv' && includeCredits !== 'false'
            ? { writers: ['Zara'], directors: ['Ada'] }
            : {}),
        },
        {
          id: 203,
          mediaType: 'tv',
          name: 'Another Series',
          firstAirDate: '2024-03-01',
          voteAverage: 7.9,
          ...(type === 'tv' && includeCredits !== 'false'
            ? { writers: ['Ada'], directors: ['Zara'] }
            : {}),
        },
        { id: 204, mediaType: 'tv', name: 'Undated Series' },
      ]),
    });
  });
  await page.goto(
    testAppPath('./search?query=A+%26+B&type=tv&sort=title&order=desc')
  );
  await expect(page.getByRole('searchbox')).toHaveValue('A & B');
  await expect(
    page.getByRole('button', { name: 'Series', exact: true })
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    page.getByRole('link', { name: 'Bookmark Series' })
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Bookmark Film' })).toHaveCount(
    0
  );
  expect(queries).toContain('A & B');
  expect(types.at(-1)).toBe('tv');
  expect(creditFlags.at(-1)).toBe('false');
  const seriesLinks = page.getByRole('link', {
    name: /^(Bookmark|Another|Undated) Series$/,
  });
  await expect(seriesLinks.first()).toHaveAccessibleName('Undated Series');
  await page.getByLabel('Sort Results').selectOption('title:asc');
  await expect(seriesLinks.first()).toHaveAccessibleName('Another Series');
  await page.getByLabel('Sort Results').selectOption('date:asc');
  await expect(seriesLinks.first()).toHaveAccessibleName('Bookmark Series');
  await expect(seriesLinks.last()).toHaveAccessibleName('Undated Series');
  await page.getByLabel('Sort Results').selectOption('date:desc');
  await expect(seriesLinks.first()).toHaveAccessibleName('Another Series');
  await expect(seriesLinks.last()).toHaveAccessibleName('Undated Series');
  await page.getByLabel('Sort Results').selectOption('rating:desc');
  await expect(seriesLinks.first()).toHaveAccessibleName('Another Series');
  await expect(seriesLinks.last()).toHaveAccessibleName('Undated Series');
  await page.getByLabel('Sort Results').selectOption('rating:asc');
  await expect(seriesLinks.first()).toHaveAccessibleName('Bookmark Series');
  await expect(seriesLinks.last()).toHaveAccessibleName('Undated Series');
  await page.getByLabel('Sort Results').selectOption('writer:asc');
  await expect(seriesLinks.first()).toHaveAccessibleName('Another Series');
  expect(types.at(-1)).toBe('tv');
  expect(creditFlags.at(-1)).toBeNull();
  await page.getByLabel('Sort Results').selectOption('director:asc');
  await expect(seriesLinks.first()).toHaveAccessibleName('Bookmark Series');
  await expect(seriesLinks.last()).toHaveAccessibleName('Undated Series');
  await page.getByLabel('Sort Results').selectOption('');
  await page.getByRole('button', { name: 'Movies', exact: true }).click();
  await expectAppUrl(page, /\/search\?q=A\+%26\+B&f=movie$/);
  await expect(page.getByRole('link', { name: 'Bookmark Film' })).toBeVisible();
});

test('Franchise opens related titles and confirms a server-authorized relationship', async ({
  page,
}) => {
  await fixtures(page);
  let verified = false;
  let additions = 0;
  await page.route('**/api/v1/tv/202', (route) =>
    route.fulfill({
      json: {
        ...movie,
        id: 202,
        title: undefined,
        name: 'Fixture Series',
        mediaType: 'tv',
        seasons: [],
      },
    })
  );
  await page.route('**/api/v1/franchise/tv/202', (route) =>
    route.fulfill({
      json: {
        anchor: { title: 'Fixture Series' },
        canCurate: true,
        notes: [],
        items: [
          {
            group: 'sequel',
            title: 'Fixture Sequel',
            mediaType: 'tv',
            href: '/tv/203',
            confidence: 'high',
            evidence: 'Catalogue relation',
            verified,
            relationId: 9,
          },
          ...(additions > 1
            ? [
                {
                  group: 'soundtrack',
                  title: 'Fixture Soundtrack',
                  mediaType: 'album',
                  href: '/music/album-22',
                  confidence: 'high',
                  verified: true,
                  relationId: 10,
                },
              ]
            : []),
        ],
      },
    })
  );
  await page.route('**/api/v1/franchise/relations/9', (route) => {
    expect(route.request().method()).toBe('PATCH');
    expect(route.request().postDataJSON()).toEqual({ verified: true });
    verified = true;
    return route.fulfill({ json: {} });
  });
  await page.route('**/api/v1/franchise/relations', (route) => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toEqual({
      fromType: 'tv',
      fromId: '202',
      toType: 'album',
      toId: 'album-22',
      title: 'Fixture Soundtrack',
      relation: 'soundtrack',
      href: '/music/album-22',
    });
    if (++additions === 1)
      return route.fulfill({
        status: 503,
        json: { message: 'Relationship save unavailable.' },
      });
    return route.fulfill({ status: 201, json: { ok: true } });
  });
  await page.route('**/api/v1/follow', (route) =>
    route.fulfill({ json: { results: [] } })
  );
  await page.goto(testAppPath('/tv/202'));
  await page.getByRole('link', { name: 'Franchise', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Franchise for Fixture Series' })
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Fixture Sequel' })
  ).toHaveAttribute('href', testAppPath('/tv/203'));
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByText('Series · Verified')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Confirm', exact: true })
  ).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Add Relationship', exact: true })
    .click();
  await page.getByLabel('Related Title').fill('Fixture Soundtrack');
  await page.getByLabel('Catalogue ID').fill('album-22');
  await page.getByLabel('Media Type').selectOption('album');
  await page
    .getByLabel('Relationship', { exact: true })
    .selectOption('soundtrack');
  const save = page.getByRole('button', { name: 'Save Relationship' });
  await save.click();
  await expect(page.getByText('Relationship save unavailable.')).toBeVisible();
  await expect(page.getByLabel('Catalogue ID')).toHaveValue('album-22');
  await save.click();
  await expect(
    page.getByRole('link', { name: 'Fixture Soundtrack' })
  ).toHaveAttribute('href', testAppPath('/music/album-22'));
  expect(additions).toBe(2);
});

test('Following opens the exact anime franchise from a relationship update', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ json: { id: 1, displayName: 'Viewer', permissions: 32 } })
  );
  await page.route(/\/api\/v1\/follow\/events\?/, (route) =>
    route.fulfill({
      json: {
        total: 1,
        results: [
          {
            id: 1,
            title: 'Franchise Fixture',
            seen: true,
            follow: { kind: 'franchise', subjectLabel: 'Franchise Fixture' },
            reasonValues: { relation: 'side-story' },
            target: { mediaType: 'anime', id: '713' },
          },
        ],
      },
    })
  );
  await page.route('**/api/v1/franchise/anime/713', (route) =>
    route.fulfill({
      json: {
        anchor: { title: 'Anime Side Story' },
        items: [],
        notes: [],
        canCurate: false,
      },
    })
  );
  await page.goto(testAppPath('/following'));
  const event = page.getByRole('link', {
    name: 'Franchise Fixture',
    exact: true,
  });
  await expect(event).toHaveAttribute(
    'href',
    testAppPath('/franchise/anime/713')
  );
  await expect(page.getByText('side story', { exact: true })).toBeVisible();
  await event.click();
  await expect(
    page.getByRole('heading', { name: 'Franchise for Anime Side Story' })
  ).toBeVisible();
});

test('Provider Discovery filters unmatched rows and opens a bookmarked MDBList feed', async ({
  page,
  baseURL,
}) => {
  await fixtures(page);
  const requests: URLSearchParams[] = [];
  await page.route(
    /\/api\/v1\/integrations\/discovery\/feeds\/mdblist\/list\?/,
    (route) => {
      const query = new URL(route.request().url()).searchParams;
      requests.push(query);
      const number = Number(query.get('page'));
      return route.fulfill({
        json: {
          page: number,
          hasMore: number === 1,
          missingMappings: number === 1 ? 1 : 0,
          items:
            number === 1
              ? [
                  {
                    id: 'matched',
                    title: 'Matched Fixture',
                    mediaType: 'movie',
                    tmdbId: 101,
                    identityResolution: 'curated',
                  },
                  {
                    id: 'external',
                    title: 'External Fixture',
                    mediaType: 'tv',
                    tmdbId: 202,
                    identityResolution: 'external-id',
                  },
                  { id: 'unmatched', title: 'Unmatched Fixture' },
                ]
              : [],
        },
      });
    }
  );
  await page.goto(
    testAppPath('./providers?feed=mdblist%2Flist&list=viewer%2Ffixture')
  );
  await expect(
    page.getByRole('link', { name: 'Matched Fixture' })
  ).toHaveAttribute(
    'href',
    testAppPath(new URL('./movie/101', baseURL).pathname)
  );
  expect(requests[0].get('list')).toBe('viewer/fixture');
  await expect(page.getByText(/Curated match/)).toBeVisible();
  await expect(page.getByText(/Matched by catalog ID/)).toBeVisible();
  await expect(page.getByText('1 unmatched title on this page')).toBeVisible();
  const unmatched = page.getByRole('checkbox', { name: 'Unmatched Only' });
  await unmatched.click();
  await expect(unmatched).toBeChecked();
  await expect(page.getByText('Unmatched Fixture')).toBeVisible();
  await expect(
    page.getByText('This title has no stable provider ID for saving a match.')
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Matched Fixture' })).toHaveCount(
    0
  );
  await page.getByRole('button', { name: 'Next Page' }).click();
  await expect(
    page.getByText('No unmatched titles on this page.')
  ).toBeVisible();
  expect(requests.at(-1)?.get('page')).toBe('2');
  await expect(page.getByText('1 unmatched title on this page')).toHaveCount(0);
});

test('Provider Discovery saves and resets an exact viewer title match', async ({
  page,
  baseURL,
}) => {
  await fixtures(page);
  let matched = false;
  let writes = 0;
  await page.route(
    /\/api\/v1\/integrations\/discovery\/feeds\/anilist\/trending\?/,
    (route) =>
      route.fulfill({
        json: {
          page: 1,
          hasMore: false,
          items: [
            {
              id: 'anilist:42',
              title: 'Provider Fixture',
              mappingAvailable: true,
              ...(matched
                ? { mediaType: 'tv', tmdbId: 202, identityMapped: true }
                : {}),
            },
          ],
        },
      })
  );
  await page.route(/\/api\/v1\/search\?/, (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get('query')).toBe('Provider Fixture');
    expect(params.get('type')).toBe('tv');
    return route.fulfill({
      json: paged([{ id: 202, mediaType: 'tv', name: 'Catalogue Series' }]),
    });
  });
  await page.route('**/api/v1/integrations/discovery/mappings', (route) => {
    expect(route.request().method()).toBe('PUT');
    expect(route.request().postDataJSON()).toEqual({
      identity: 'anilist:42',
      tmdbId: 202,
      mediaType: 'tv',
    });
    matched = true;
    writes++;
    return route.fulfill({ json: {} });
  });
  await page.route(
    '**/api/v1/integrations/discovery/mappings/anilist%3A42',
    (route) => {
      expect(route.request().method()).toBe('DELETE');
      matched = false;
      writes++;
      return route.fulfill({ status: 204 });
    }
  );

  await page.goto(testAppPath('./providers'));
  await page
    .getByRole('button', { name: 'Match catalog title', exact: true })
    .click();
  await page.getByLabel('Catalog media type').selectOption('tv');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page
    .getByRole('button', { name: 'Use this match: Catalogue Series' })
    .click();
  await expect(
    page.getByRole('link', { name: 'Provider Fixture', exact: true })
  ).toHaveAttribute('href', testAppPath(new URL('./tv/202', baseURL).pathname));
  await expect(page.getByText(/Personal match/)).toBeVisible();
  await page.getByRole('button', { name: 'Reset title match' }).click();
  await expect(
    page.getByRole('link', { name: 'Provider Fixture', exact: true })
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Match catalog title', exact: true })
  ).toBeVisible();
  expect(writes).toBe(2);
});

test('Provider Discovery waits for Retry-After and offers provider reconnect', async ({
  page,
  baseURL,
}) => {
  await fixtures(page);
  let attempts = 0;
  await page.route(
    /\/api\/v1\/integrations\/discovery\/feeds\/anilist\/trending\?/,
    (route) => {
      if (++attempts === 1) {
        return route.fulfill({
          status: 429,
          headers: { 'Retry-After': '2' },
          json: {
            code: 'PROVIDER_RATE_LIMITED',
            message: 'The provider request limit was reached.',
          },
        });
      }
      return route.fulfill({ json: { page: 1, items: [], hasMore: false } });
    }
  );
  await page.route(
    /\/api\/v1\/integrations\/discovery\/feeds\/trakt\/watchlist\?/,
    (route) =>
      route.fulfill({
        status: 409,
        json: {
          code: 'RECONNECT_REQUIRED',
          message: 'Reconnect your provider account under Linked Accounts.',
        },
      })
  );
  await page.goto(testAppPath('./providers'));
  const retry = page.getByRole('button', { name: 'Retry', exact: true });
  await expect(retry).toBeDisabled();
  await expect(page.getByRole('alert')).toContainText('Retry in');
  expect(attempts).toBe(1);
  await expect(retry).toBeEnabled();
  await retry.click();
  await expect(page.getByText('No titles on this page.')).toBeVisible();
  expect(attempts).toBe(2);
  await page.getByLabel('Provider Feed').selectOption('trakt/watchlist');
  await expect(
    page.getByRole('link', { name: 'Reconnect Provider' })
  ).toHaveAttribute(
    'href',
    testAppPath(new URL('./me/account/linked-accounts', baseURL).pathname) +
      '?reconnect=trakt'
  );
  await expect(retry).toHaveCount(0);
});

test('TV access review confirms a decision and respects manager permissions', async ({
  page,
}) => {
  await fixtures(page);
  let requests = [
    { id: 1, displayName: 'Owner', requestedAt: null },
    { id: 9, displayName: 'Household Member', requestedAt: null },
    { id: 10, displayName: 'Another Member', requestedAt: null },
    { id: 11, displayName: 'Already Reviewed', requestedAt: null },
  ];
  let reads = 0;
  let decision: unknown;
  let declined: unknown;
  await page.route('**/api/v1/user/tv-season-watch-gate-requests', (route) => {
    reads++;
    return route.fulfill({ json: requests });
  });
  await page.route('**/api/v1/user/1/settings/tv-season-watch-gate', (route) =>
    route.fulfill({ json: { status: 'off', globallyEnabled: false } })
  );
  await page.route('**/api/v1/user/1/settings/episode-queue', (route) =>
    route.fulfill({ json: { defaultEpisodeCount: 0 } })
  );
  await page.route(
    '**/api/v1/user/9/settings/tv-season-watch-gate/review',
    (route) => {
      decision = route.request().postDataJSON();
      requests = requests.filter(({ id }) => id !== 9);
      return route.fulfill({ json: { status: 'approved' } });
    }
  );
  await page.route(
    '**/api/v1/user/10/settings/tv-season-watch-gate/review',
    (route) => {
      declined = route.request().postDataJSON();
      requests = requests.filter(({ id }) => id !== 10);
      return route.fulfill({ json: { status: 'denied' } });
    }
  );
  await page.route(
    '**/api/v1/user/11/settings/tv-season-watch-gate/review',
    (route) => {
      requests = requests.filter(({ id }) => id !== 11);
      return route.fulfill({
        status: 409,
        json: { message: 'This access request is no longer pending.' },
      });
    }
  );
  await page.goto(testAppPath('/me/account/tv-requests'));
  await openSections(page);
  await expect(
    page.getByText('Another user manager must review your request.')
  ).toBeVisible();
  await page
    .getByRole('listitem')
    .filter({ hasText: 'Household Member' })
    .getByRole('button', { name: 'Approve' })
    .click();
  const dialog = page.getByRole('alertdialog', {
    name: 'Approve TV season access?',
  });
  await expect(dialog).toBeVisible();
  expect(decision).toBeUndefined();
  await dialog.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Request approved.')).toBeVisible();
  await expect(page.getByText('Household Member')).toHaveCount(0);
  expect(decision).toEqual({ decision: 'approve' });
  const decline = page
    .getByRole('listitem')
    .filter({ hasText: 'Another Member' })
    .getByRole('button', { name: 'Decline' });
  await decline.click();
  const declineDialog = page.getByRole('alertdialog', {
    name: 'Decline TV season access?',
  });
  await declineDialog.getByRole('button', { name: 'Cancel' }).click();
  expect(declined).toBeUndefined();
  await decline.click();
  await declineDialog.getByRole('button', { name: 'Decline' }).click();
  await expect(page.getByText('Request declined.')).toBeVisible();
  await expect(page.getByText('Another Member')).toHaveCount(0);
  expect(declined).toEqual({ decision: 'deny' });

  await page
    .getByRole('listitem')
    .filter({ hasText: 'Already Reviewed' })
    .getByRole('button', { name: 'Approve' })
    .click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Approve' })
    .click();
  await expect(page.getByRole('alert')).toContainText(
    'This access request is no longer pending.'
  );
  await expect(
    page.getByRole('listitem').filter({ hasText: 'Already Reviewed' })
  ).toHaveCount(0);
  const managerReads = reads;
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ json: { id: 1, displayName: 'Owner', permissions: 32 } })
  );
  await page.reload();
  await expect(page.getByText('Approval needed')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Previous-Season Watch Requests' })
  ).toHaveCount(0);
  expect(reads).toBe(managerReads);
});

test('Share opens a recognized title and requests the selected seasons', async ({
  page,
}) => {
  await fixtures(page);
  const requests: unknown[] = [];
  await page.route('**/api/v1/resolve/capabilities', (route) =>
    route.fulfill({ json: { enabled: true } })
  );
  await page.route('**/api/v1/resolve', (route) => {
    expect(route.request().postDataJSON()).toEqual({
      text: 'Example Series',
      formatHint: 'ebook',
    });
    return route.fulfill({
      json: {
        groups: [
          {
            input: 'Example Series',
            autoSelected: 0,
            candidates: [
              {
                mediaType: 'tv',
                id: '42',
                title: 'Example Series',
                evidence: 'Title match',
              },
            ],
          },
        ],
      },
    });
  });
  await page.route('**/api/v1/request', (route) => {
    requests.push(route.request().postDataJSON());
    return route.fulfill({ json: { id: 1 } });
  });

  await page.goto(testAppPath('/share?title=Example+Series'));
  await expect(page.getByLabel('Titles, links, or ISBNs')).toHaveValue(
    'Example Series'
  );
  await page.getByRole('button', { name: 'Find Matches' }).click();
  await expect(page.getByRole('link', { name: 'Open Title' })).toHaveAttribute(
    'href',
    testAppPath('/tv/42')
  );
  await page.getByLabel('Series Seasons').selectOption('all');
  expect(requests).toHaveLength(0);
  await page.getByRole('button', { name: 'Request Selected (1)' }).click();
  await expect(page.getByText('Submitted 1 request.')).toBeVisible();
  expect(requests).toEqual([{ mediaType: 'tv', mediaId: 42, seasons: 'all' }]);
  await expect(
    page.getByRole('button', { name: 'Request Selected' })
  ).toHaveCount(0);
});

test('Share uploads image bytes and can fall back to typed text', async ({
  page,
}) => {
  await fixtures(page);
  const image = Buffer.from('mock image bytes');
  const candidate = {
    mediaType: 'movie',
    id: '101',
    title: 'The Test Film',
    evidence: 'Title match',
  };
  let uploads = 0;
  await page.route('**/api/v1/resolve/capabilities', (route) =>
    route.fulfill({ json: { enabled: true, image: true, maxImageBytes: 100 } })
  );
  await page.route('**/api/v1/resolve/image?formatHint=ebook', (route) => {
    expect(route.request().headers()['content-type']).toBe('image/png');
    expect(route.request().postDataBuffer()).toEqual(image);
    if (++uploads === 2)
      return route.fulfill({
        status: 422,
        json: { message: 'Unreadable image' },
      });
    return route.fulfill({
      json: {
        groups: [
          { input: 'From image', autoSelected: 0, candidates: [candidate] },
        ],
      },
    });
  });
  await page.route('**/api/v1/resolve', (route) =>
    route.fulfill({
      json: {
        groups: [
          { input: 'From text', autoSelected: 0, candidates: [candidate] },
        ],
      },
    })
  );
  await page.goto(testAppPath('/share'));
  await page.getByLabel('Image', { exact: true }).setInputFiles({
    name: 'oversized.png',
    mimeType: 'image/png',
    buffer: Buffer.alloc(101),
  });
  await expect(page.getByRole('alert')).toContainText('upload limit');
  const find = page.getByRole('button', { name: 'Find Matches' });
  await expect(find).toBeDisabled();
  await page.getByLabel('Image', { exact: true }).setInputFiles({
    name: 'poster.png',
    mimeType: 'image/png',
    buffer: image,
  });
  expect(uploads).toBe(0);
  await find.click();
  await expect(page.getByRole('link', { name: 'Open Title' })).toHaveAttribute(
    'href',
    testAppPath('/movie/101')
  );
  await page.getByLabel('Titles, links, or ISBNs').fill('The Test Film');
  await find.click();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: 'Showing matches from the text' })
  ).toBeVisible();
  await expect(page.getByText('From text', { exact: true })).toBeVisible();
  await expect(page.getByText('From image', { exact: true })).toHaveCount(0);
});

test('Share reads an ISBN locally when server OCR is disabled', async ({
  page,
}) => {
  await fixtures(page);
  await page.addInitScript(() => {
    Object.defineProperty(window, 'BarcodeDetector', {
      configurable: true,
      value: class {
        async detect() {
          return [{ rawValue: '9780140328721' }];
        }
      },
    });
    window.createImageBitmap = async () => ({ close() {} }) as ImageBitmap;
  });
  await page.route('**/api/v1/resolve/capabilities', (route) =>
    route.fulfill({ json: { enabled: true, image: false, maxImageBytes: 100 } })
  );
  let uploads = 0;
  await page.route('**/api/v1/resolve/image?*', (route) => {
    uploads++;
    return route.abort();
  });
  await page.route('**/api/v1/resolve', (route) => {
    expect(route.request().postDataJSON()).toEqual({
      text: '9780140328721',
      formatHint: 'ebook',
    });
    return route.fulfill({ json: { groups: [] } });
  });

  await page.goto(testAppPath('/share'));
  await page.getByLabel('Image', { exact: true }).setInputFiles({
    name: 'barcode.png',
    mimeType: 'image/png',
    buffer: Buffer.from('fixture'),
  });
  await expect(page.getByLabel('Titles, links, or ISBNs')).toHaveValue(
    '9780140328721'
  );
  await expect(page.getByText('Found ISBN 9780140328721.')).toBeVisible();
  await page.getByRole('button', { name: 'Find Matches' }).click();
  await expect(page.getByText('No matches found.')).toBeVisible();
  expect(uploads).toBe(0);
});

test('installed Share Target hands text and image to Share once', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/resolve/capabilities', (route) =>
    route.fulfill({ json: { enabled: true, image: true, maxImageBytes: 100 } })
  );
  const base =
    process.env.LUMEN_TEST_SHARE_BASE ??
    (process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen/' : '/');
  await page.goto(base + 'share');
  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  expect(href).toBe(base + 'manifest.webmanifest');
  const manifestUrl = new URL(href!, page.url());
  const response = await page.request.get(manifestUrl.href);
  expect(response.ok()).toBe(true);
  const { share_target: target } = await response.json();
  expect(target.method).toBe('POST');
  expect(target.enctype).toBe('multipart/form-data');
  const action = new URL(target.action, manifestUrl);
  expect(action.pathname).toBe(base + 'share-target');
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new URL(
            navigator.serviceWorker.controller?.scriptURL ?? location.href
          ).pathname
      )
    )
    .toBe(base + 'share-worker.js');
  await page.evaluate((actionUrl) => {
    const form = document.createElement('form');
    form.action = actionUrl;
    form.method = 'post';
    form.enctype = 'multipart/form-data';
    const text = document.createElement('input');
    text.name = 'text';
    text.value = 'From the OS';
    const image = document.createElement('input');
    image.type = 'file';
    image.name = 'image';
    const files = new DataTransfer();
    files.items.add(
      new File(['fixture'], 'from-os.png', { type: 'image/png' })
    );
    image.files = files.files;
    form.append(text, image);
    document.body.append(form);
    form.submit();
  }, action.href);
  await expect(page.getByLabel('Titles, links, or ISBNs')).toHaveValue(
    'From the OS'
  );
  await expect(page.getByText('from-os.png', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(new URL(base + 'share', manifestUrl).href);
  expect(
    await page.evaluate(
      async () => (await (await caches.open('lumen-share-inbox')).keys()).length
    )
  ).toBe(0);
});

test('bundled Share consumes a native image handoff', async ({ page }) => {
  const base = process.env.LUMEN_TEST_SHARE_BASE;
  test.skip(base !== '/lumen/', 'Native shares use the bundled deployment');
  await fixtures(page);
  await page.route('**/api/v1/resolve/capabilities', (route) =>
    route.fulfill({ json: { enabled: true, image: true, maxImageBytes: 100 } })
  );
  await page.goto(testAppPath('/lumen/share'));
  await page.evaluate(async () => {
    const cache = await caches.open('seerrng-share-inbox');
    await cache.put(
      '/__share-inbox/image',
      new Response('fixture', {
        headers: { 'Content-Type': 'image/png' },
      })
    );
  });
  await page.goto(testAppPath('/share?text=Native+share&image=1'));
  await expect(page.getByLabel('Titles, links, or ISBNs')).toHaveValue(
    'Native share'
  );
  await expect(page.getByText('shared-image', { exact: true })).toBeVisible();
  await expectAppUrl(page, /\/share\?text=Native\+share$/);
  expect(
    await page.evaluate(
      async () =>
        (await (await caches.open('seerrng-share-inbox')).keys()).length
    )
  ).toBe(0);
});

test('Track Requests scopes the queue and confirms manager approval and cancellation', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'SeerrNG',
        enabledMediaCategories: { music: true },
      },
    })
  );
  let approved = false;
  let cancelled = false;
  await page.route('**/api/v1/soulseek/status', (route) =>
    route.fulfill({ json: { configured: true } })
  );
  await page.route(/\/api\/v1\/soulseek\/track-requests\?/, (route) =>
    route.fulfill({
      json: {
        results:
          !cancelled &&
          new URL(route.request().url()).searchParams.get('scope') === 'all'
            ? [
                {
                  id: 7,
                  title: 'Example Track',
                  artist: 'Example Artist',
                  status: approved ? 'searching' : 'pending',
                  searchCount: 1,
                  lastMatchCount: 2,
                  requestedBy: { id: 9, displayName: 'Member' },
                },
              ]
            : [],
      },
    })
  );
  await page.route('**/api/v1/soulseek/track-requests/7/approve', (route) => {
    expect(route.request().method()).toBe('POST');
    approved = true;
    return route.fulfill({ json: { status: 'searching' } });
  });
  await page.route('**/api/v1/soulseek/track-requests/7', (route) => {
    expect(route.request().method()).toBe('DELETE');
    cancelled = true;
    return route.fulfill({ json: { status: 'cancelled' } });
  });
  const base =
    process.env.LUMEN_TEST_SHARE_BASE ??
    (process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen/' : '/');
  await page.goto(base + 'track-requests');
  await expect(
    page.getByRole('link', { name: 'Identify a Song' })
  ).toHaveAttribute('href', base + 'identify');
  await expect(
    page.getByText('No track requests match these filters.')
  ).toBeVisible();
  await page.getByLabel('Scope').selectOption('all');
  await expect(page.getByText('Requested by Member')).toBeVisible();
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  expect(approved).toBe(false);
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Approve' })
    .click();
  await expect(page.getByText('Searches: 1 · Last matches: 2')).toBeVisible();
  expect(approved).toBe(true);
  await page
    .getByRole('button', { name: 'Cancel Request', exact: true })
    .click();
  expect(cancelled).toBe(false);
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Cancel Request' })
    .click();
  await expect(
    page.getByText('No track requests match these filters.')
  ).toBeVisible();
  expect(cancelled).toBe(true);
});

for (const locale of ['en', 'fr', 'ar'] as const) {
  test(`Requests localizes track cancellation in ${locale}`, async ({
    page,
  }, info) => {
    await fixtures(page);
    await page.route('**/api/v1/settings/public', (route) =>
      route.fulfill({
        json: {
          applicationTitle: 'SeerrNG',
          trackRequestsEnabled: true,
          enabledMediaCategories: { music: true },
        },
      })
    );
    await page.route('**/api/v1/user/1/settings/main', (route) =>
      route.fulfill({ json: { locale } })
    );
    let cancelled = false;
    await page.route('**/api/v1/soulseek/status', (route) =>
      route.fulfill({ json: { configured: true } })
    );
    await page.route('**/api/v1/soulseek/track-requests**', (route) => {
      if (route.request().method() === 'DELETE') {
        cancelled = true;
        return route.fulfill({ json: { status: 'cancelled' } });
      }
      return route.fulfill({
        json: {
          results: cancelled
            ? []
            : [
                {
                  id: 7,
                  title: 'Example Track',
                  artist: 'Example Artist',
                  status: 'searching',
                  searchCount: 1,
                  lastMatchCount: 0,
                  createdAt: '2026-11-26T12:00:00.000Z',
                  requestedBy: { id: 1, displayName: 'owner' },
                },
              ],
        },
      });
    });
    const copy = {
      en: {
        cancel: 'Cancel',
        confirm: 'Cancel request',
        toast: 'Request cancelled',
      },
      fr: {
        cancel: 'Annuler',
        confirm: 'Annuler la demande',
        toast: 'Demande annulée',
      },
      ar: { cancel: 'إلغاء', confirm: 'إلغاء الطلب', toast: 'تم إلغاء الطلب' },
    } as const;
    await page.goto(testAppPath('/requests?tab=all'));
    const row = page.locator('.rq').filter({ hasText: 'Example Track' });
    await expect(row).toBeVisible();
    if (process.env.LUMEN_TRACK_ACTION_CAPTURE)
      await page.screenshot({
        path: `${process.env.LUMEN_TRACK_ACTION_CAPTURE}-${locale}-${info.project.name}.png`,
        fullPage: true,
      });
    await row.getByRole('button', { name: copy[locale].cancel }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: copy[locale].confirm })
      .click();
    await expect(
      page.getByRole('status').filter({ hasText: copy[locale].toast })
    ).toHaveText(copy[locale].toast);
    expect(cancelled).toBe(true);
  });
}

test('Song identification polls and requests the exact recording', async ({
  page,
}) => {
  await fixtures(page);
  const locale = ['fr', 'ar'].includes(process.env.LUMEN_SONG_LOCALE ?? '')
    ? (process.env.LUMEN_SONG_LOCALE as 'fr' | 'ar')
    : 'en';
  const copyByLocale = {
    en: {
      title: 'Identify a Song',
      source: 'Link or Description',
      identify: 'Identify',
      queue: 'Waiting in queue (position 2)',
      albums: 'Albums',
      tracks: 'Tracks',
      exact: 'Exact match',
      open: 'Open Album',
      request: 'Request Track',
      requested: 'Track Requested',
    },
    fr: {
      title: 'Identifier un titre',
      source: 'Lien ou description',
      identify: 'Identifier',
      queue: 'En attente dans la file (position 2)',
      albums: 'Albums',
      tracks: 'Titres',
      exact: 'Correspondance exacte',
      open: 'Ouvrir l’album',
      request: 'Demander le titre',
      requested: 'Titre demandé',
    },
    ar: {
      title: 'التعرّف على أغنية',
      source: 'رابط أو وصف',
      identify: 'تعرّف',
      queue: 'بانتظارك في قائمة الانتظار (الموضع 2)',
      albums: 'الألبومات',
      tracks: 'المقاطع',
      exact: 'تطابق تام',
      open: 'فتح الألبوم',
      request: 'طلب المقطع',
      requested: 'تم طلب المقطع',
    },
  };
  const copy = process.env.LUMEN_SONG_BASELINE
    ? copyByLocale.en
    : copyByLocale[locale];
  let statusChecks = 0;
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { locale, enabledMediaCategories: { music: true } } })
  );
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: { musicEnabled: true, enabledMediaCategories: { music: true } },
    })
  );
  const empty = {
    id: 'run-1',
    albums: [
      {
        releaseId: 'release-1',
        releaseGroupId: 'album-group',
        title: 'An album',
        artist: 'An artist',
        isExact: true,
      },
    ],
    tracks: [],
  };
  let submitted: unknown;
  await page.route('**/api/v1/soulseek/status', (route) => {
    statusChecks += 1;
    return route.fulfill({ json: { configured: true, canRequest: true } });
  });
  await page.route('**/api/v1/soulseek/songid', (route) => {
    expect(route.request().postDataJSON()).toEqual({
      source: 'A song description',
    });
    return route.fulfill({
      status: 202,
      json: { ...empty, status: 'queued', queuePosition: 2 },
    });
  });
  await page.route('**/api/v1/soulseek/songid/run-1', (route) =>
    route.fulfill({
      json: {
        ...empty,
        status: 'completed',
        tracks: [
          {
            recordingId: 'exact-id',
            title: 'A track',
            artist: 'An artist',
            isExact: true,
          },
        ],
      },
    })
  );
  await page.route('**/api/v1/soulseek/track-requests', (route) => {
    submitted = route.request().postDataJSON();
    return route.fulfill({ json: { results: [] } });
  });
  await page.goto(testAppPath('/identify?source=A+song+description'));
  await expect(page.getByRole('heading', { name: copy.title })).toBeVisible();
  await expect(page.getByLabel(copy.source)).toHaveValue('A song description');
  await page.getByRole('button', { name: copy.identify, exact: true }).click();
  await expect(page.getByText(copy.queue)).toBeVisible();
  await expect(page.getByRole('heading', { name: copy.albums })).toBeVisible();
  await expect(page.getByRole('heading', { name: copy.tracks })).toBeVisible();
  await expect(
    page.locator('small').filter({ hasText: copy.exact })
  ).toHaveCount(2);
  await expect(page.getByRole('link', { name: copy.open })).toHaveAttribute(
    'href',
    testAppPath('/music/album-group')
  );
  const requestButton = page.getByRole('button', {
    name: copy.request,
    exact: true,
  });
  const tabbar = page.locator('.tabbar');
  if (await tabbar.isVisible()) {
    await requestButton.scrollIntoViewIfNeeded();
    const [actionBounds, tabbarBounds] = await Promise.all([
      requestButton.boundingBox(),
      tabbar.boundingBox(),
    ]);
    expect(actionBounds).not.toBeNull();
    expect(tabbarBounds).not.toBeNull();
    expect(actionBounds!.y + actionBounds!.height).toBeLessThanOrEqual(
      tabbarBounds!.y
    );
  }
  if (process.env.LUMEN_SONG_CAPTURE) {
    await page.screenshot({
      path: `${process.env.LUMEN_SONG_CAPTURE}-${process.env.LUMEN_SONG_BASELINE ? `baseline-${locale}` : locale}-${test.info().project.name}.png`,
      fullPage: false,
    });
  }
  await requestButton.click();
  await expect(
    page.getByRole('button', { name: copy.requested })
  ).toBeDisabled();
  expect(submitted).toEqual({
    tracks: [
      {
        artist: 'An artist',
        title: 'A track',
        recordingMbid: 'exact-id',
        source: 'songid',
      },
    ],
  });
  expect(statusChecks).toBe(1);
});

test('Song identification localizes provider failure and retry states', async ({
  page,
}) => {
  await fixtures(page);
  const locale = ['fr', 'ar'].includes(process.env.LUMEN_SONG_LOCALE ?? '')
    ? (process.env.LUMEN_SONG_LOCALE as 'fr' | 'ar')
    : 'en';
  const copyByLocale = {
    en: {
      title: 'Identify a Song',
      source: 'Link or Description',
      identify: 'Identify',
      failure: 'The server had a problem. Try again in a moment.',
      noMatches: 'No matching recordings were found.',
    },
    fr: {
      title: 'Identifier un titre',
      source: 'Lien ou description',
      identify: 'Identifier',
      failure: 'Le serveur a rencontré un problème. Réessayez dans un instant.',
      noMatches: 'Aucun enregistrement correspondant n’a été trouvé.',
    },
    ar: {
      title: 'التعرّف على أغنية',
      source: 'رابط أو وصف',
      identify: 'تعرّف',
      failure: 'حدثت مشكلة في الخادم. حاول مجددًا بعد قليل.',
      noMatches: 'لم يتم العثور على تسجيلات مطابقة.',
    },
  };
  const copy = copyByLocale[locale];
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { locale, enabledMediaCategories: { music: true } } })
  );
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: { musicEnabled: true, enabledMediaCategories: { music: true } },
    })
  );
  let statusChecks = 0;
  await page.route('**/api/v1/soulseek/status', (route) => {
    statusChecks += 1;
    return route.fulfill({ json: { configured: true, canRequest: true } });
  });
  let attempts = 0;
  await page.route('**/api/v1/soulseek/songid', (route) => {
    if (++attempts === 1) return route.fulfill({ status: 503, json: {} });
    return route.fulfill({
      json: { id: 'run-2', status: 'completed', albums: [], tracks: [] },
    });
  });
  await page.goto(testAppPath('/identify'));
  await expect(page.getByRole('heading', { name: copy.title })).toBeVisible();
  await page.getByLabel(copy.source).fill('A song description');
  await page.getByRole('button', { name: copy.identify }).click();
  await expect(page.getByRole('alert')).toContainText(copy.failure);
  if (process.env.LUMEN_SONG_ERROR_CAPTURE) {
    await page.screenshot({
      path: `${process.env.LUMEN_SONG_ERROR_CAPTURE}-${locale}-${test.info().project.name}.png`,
    });
  }
  await page.getByRole('button', { name: copy.identify }).click();
  await expect(page.getByText(copy.noMatches, { exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(statusChecks).toBe(1);
});

test('Playlist Import reviews matches and retries only failed requests', async ({
  page,
}) => {
  await fixtures(page);
  const locale = ['fr', 'ar'].includes(process.env.LUMEN_PLAYLIST_LOCALE ?? '')
    ? (process.env.LUMEN_PLAYLIST_LOCALE as 'fr' | 'ar')
    : 'en';
  const copy = {
    en: {
      title: 'Import Playlist',
      subtitle:
        'Paste a playlist link to see which songs you already have and get the rest. Deezer links open straight away; Spotify needs a one-time connection first.',
      url: 'Spotify or YouTube Playlist URL',
      linkPlaceholder: 'https://www.deezer.com/playlist/… or Spotify / YouTube',
      preview: 'Preview Matches',
      matched: 'Matched',
      unmatched: 'Unmatched',
      album: 'Request Album',
      track: 'Request Track',
      selected: (count: number) => `Request Selected (${count})`,
      requested: 'Requested',
      failure: 'The server had a problem. Try again in a moment.',
    },
    fr: {
      title: 'Importer une playlist',
      subtitle:
        'Collez le lien d’une playlist pour voir les titres déjà disponibles et demander les autres. Les liens Deezer s’ouvrent directement ; Spotify nécessite une connexion unique.',
      url: 'URL de playlist Spotify ou YouTube',
      linkPlaceholder: 'https://www.deezer.com/playlist/… ou Spotify / YouTube',
      preview: 'Aperçu des correspondances',
      matched: 'Correspondance trouvée',
      unmatched: 'Sans correspondance',
      album: 'Demander l’album',
      track: 'Demander le titre',
      selected: (count: number) => `Demander la sélection (${count})`,
      requested: 'Demandé',
      failure: 'Le serveur a rencontré un problème. Réessayez dans un instant.',
    },
    ar: {
      title: 'استيراد قائمة تشغيل',
      subtitle:
        'ألصق رابط قائمة تشغيل لمعرفة الأغاني المتوفرة وطلب البقية. تُفتح روابط Deezer مباشرة؛ ويتطلب Spotify ربط الحساب مرة واحدة.',
      url: 'رابط قائمة تشغيل Spotify أو YouTube',
      linkPlaceholder: 'https://www.deezer.com/playlist/… أو Spotify / YouTube',
      preview: 'معاينة التطابقات',
      matched: 'متطابق',
      unmatched: 'غير متطابق',
      album: 'طلب الألبوم',
      track: 'طلب المقطع',
      selected: (count: number) => `طلب المحدد (${count})`,
      requested: 'تم الطلب',
      failure: 'حدثت مشكلة في الخادم. حاول مجددًا بعد قليل.',
    },
  }[locale];
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { locale, enabledMediaCategories: { music: true } } })
  );
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: { musicEnabled: true, enabledMediaCategories: { music: true } },
    })
  );
  const submitted: unknown[] = [];
  let trackAttempts = 0;
  await page.route('**/api/v1/playlist/spotify/status', (route) =>
    route.fulfill({ json: { connected: false } })
  );
  await page.route('**/api/v1/soulseek/status', (route) =>
    route.fulfill({ json: { configured: true, canRequest: true } })
  );
  await page.route('**/api/v1/playlist/resolve', (route) =>
    route.fulfill({
      json: {
        name: 'Fixture Playlist',
        totalItems: 2,
        items: [
          {
            id: 'album-id',
            title: 'Matched Album',
            sourceTitle: 'Source song',
            matchStatus: 'matched',
          },
          {
            id: 'row-2',
            title: 'Unmatched Track',
            artist: 'Artist',
            sourceTitle: 'Unmatched Track',
            matchStatus: 'unmatched',
          },
        ],
      },
    })
  );
  await page.route(
    /\/api\/v1\/(request|soulseek\/track-requests)$/,
    (route) => {
      submitted.push(route.request().postDataJSON());
      if (
        route.request().url().endsWith('/track-requests') &&
        ++trackAttempts === 1
      ) {
        return route.fulfill({ status: 503, json: {} });
      }
      return route.fulfill({ json: {} });
    }
  );
  await page.goto(testAppPath('/music/playlist-import'));
  await expect(page.getByRole('heading', { name: copy.title })).toBeVisible();
  const captureDir = process.env.LUMEN_I18N_CAPTURE_DIR;
  if (captureDir && ['desktop', 'iphone'].includes(test.info().project.name)) {
    const { mkdir } = await import('node:fs/promises');
    const { join } = await import('node:path');
    await mkdir(captureDir, { recursive: true });
    await page.screenshot({
      path: join(
        captureDir,
        `playlist-${locale}-${test.info().project.name}.png`
      ),
      fullPage: true,
    });
  }
  if (process.env.LUMEN_I18N_CAPTURE_ONLY === '1') return;
  await expect(page.getByText(copy.subtitle)).toBeVisible();
  await expect(page.getByLabel(copy.url)).toHaveAttribute(
    'placeholder',
    copy.linkPlaceholder
  );
  await page
    .getByLabel(copy.url)
    .fill('https://www.youtube.com/playlist?list=fixture');
  await page.getByRole('button', { name: copy.preview }).click();
  await expect(page.getByText(copy.matched, { exact: true })).toBeVisible();
  await expect(page.getByText(copy.unmatched, { exact: true })).toBeVisible();
  if (process.env.LUMEN_PLAYLIST_CAPTURE) {
    await page.screenshot({
      path: `${process.env.LUMEN_PLAYLIST_CAPTURE}-${locale}-${test.info().project.name}-preview.png`,
      fullPage: true,
    });
  }
  await page.getByRole('checkbox', { name: copy.album }).check();
  await page.getByRole('checkbox', { name: copy.track }).check();
  expect(submitted).toEqual([]);
  await page.getByRole('button', { name: copy.selected(2) }).click();
  await expect(page.getByRole('alert')).toContainText(copy.failure);
  if (process.env.LUMEN_PLAYLIST_CAPTURE) {
    await page.screenshot({
      path: `${process.env.LUMEN_PLAYLIST_CAPTURE}-${locale}-${test.info().project.name}-retry.png`,
      fullPage: true,
    });
  }
  await expect(page.getByText(copy.requested, { exact: true })).toHaveCount(1);
  await expect(page.getByRole('checkbox', { name: copy.track })).toBeChecked();
  await page.getByRole('button', { name: copy.selected(1) }).click();
  await expect(page.getByText(copy.requested, { exact: true })).toHaveCount(2);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(submitted).toEqual([
    { mediaType: 'music', mediaId: 'album-id' },
    {
      tracks: [
        { title: 'Unmatched Track', artist: 'Artist', source: 'playlist' },
      ],
    },
    submitted[1],
  ]);
});

test('Playlist Import reflects Spotify callback and disconnects the account', async ({
  page,
}) => {
  await fixtures(page);
  const locale = ['fr', 'ar'].includes(process.env.LUMEN_PLAYLIST_LOCALE ?? '')
    ? (process.env.LUMEN_PLAYLIST_LOCALE as 'fr' | 'ar')
    : 'en';
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({
      json: { locale, enabledMediaCategories: { music: true } },
    })
  );
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: { musicEnabled: true, enabledMediaCategories: { music: true } },
    })
  );
  const copy = {
    en: {
      connected: 'Spotify connected.',
      reconnect: 'Reconnect Spotify',
      disconnect: 'Disconnect Spotify',
      disconnected: 'Spotify disconnected.',
      connect: 'Connect Spotify',
      title: 'Import Playlist',
    },
    fr: {
      connected: 'Spotify est connecté.',
      reconnect: 'Reconnecter Spotify',
      disconnect: 'Déconnecter Spotify',
      disconnected: 'Spotify a été déconnecté.',
      connect: 'Connecter Spotify',
      title: 'Importer une playlist',
    },
    ar: {
      connected: 'تم الاتصال بـ Spotify.',
      reconnect: 'إعادة الاتصال بـ Spotify',
      disconnect: 'قطع الاتصال بـ Spotify',
      disconnected: 'تم قطع الاتصال بـ Spotify.',
      connect: 'اتصال بـ Spotify',
      title: 'استيراد قائمة تشغيل',
    },
  }[locale];
  let connected = true;
  await page.route('**/api/v1/soulseek/status', (route) =>
    route.fulfill({ json: { configured: false } })
  );
  await page.route('**/api/v1/playlist/spotify/status', (route) =>
    route.fulfill({
      json: { connected, displayName: connected ? 'Spotify Member' : null },
    })
  );
  await page.route('**/api/v1/playlist/spotify/disconnect', (route) => {
    expect(route.request().method()).toBe('POST');
    connected = false;
    return route.fulfill({ status: 204 });
  });
  await page.goto(testAppPath('/music/playlist-import?playlist=connected'));
  await expect(page.getByRole('heading', { name: copy.title })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )
  ).toBe(true);
  await expect(page.getByText(copy.connected, { exact: true })).toBeVisible();
  await expect(
    page.getByRole('link', { name: copy.reconnect })
  ).toHaveAttribute(
    'href',
    `/api/v1/playlist/spotify/connect?frontend=${process.env.LUMEN_TEST_MOUNT === '/lumen' ? 'bundled' : 'companion'}`
  );
  await page.getByRole('button', { name: copy.disconnect }).click();
  await expect(
    page.getByText(copy.disconnected, { exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: copy.connect, exact: true })
  ).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(
    testAppPath('/music/playlist-import')
  );
});

test('Track Requests can browse history beyond the first page', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'SeerrNG',
        enabledMediaCategories: { music: true },
      },
    })
  );
  await page.route('**/api/v1/soulseek/status', (route) =>
    route.fulfill({ json: { configured: true } })
  );
  await page.route(/\/api\/v1\/soulseek\/track-requests\?/, (route) => {
    const params = new URL(route.request().url()).searchParams;
    const skip = Number(params.get('skip'));
    const history = params.get('filter') === 'all';
    return route.fulfill({
      json: {
        pageInfo: { total: history ? 101 : 0, skip, take: 100 },
        results: history
          ? [
              {
                id: skip + 1,
                title: skip ? 'Older track' : 'Recent track',
                artist: 'Artist',
                status: 'completed',
              },
            ]
          : [],
      },
    });
  });
  await page.goto(testAppPath('/track-requests'));
  await page.getByLabel('Status').selectOption('all');
  await expect(page.getByText('Recent track')).toBeVisible();
  await page.getByRole('button', { name: 'Next Page' }).click();
  await expect(page.getByText('Older track')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next Page' })).toBeDisabled();
  await page.getByLabel('Status').selectOption('active');
  await expect(
    page.getByText('No track requests match these filters.')
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Previous Page' })).toHaveCount(
    0
  );
});

test('Provider Discovery clears feed rows when the next feed needs a list', async ({
  page,
}) => {
  await fixtures(page);
  await page.route(
    /\/api\/v1\/integrations\/discovery\/feeds\/anilist\/trending\?/,
    (route) =>
      route.fulfill({
        json: {
          page: 1,
          hasMore: false,
          items: [{ id: 'one', title: 'Prior Feed Title' }],
        },
      })
  );
  await page.goto(testAppPath('./providers'));
  await expect(page.getByText('Prior Feed Title')).toBeVisible();
  await page.getByLabel('Provider Feed').selectOption('mdblist/list');
  await expect(page.getByText('Prior Feed Title')).toHaveCount(0);
  await expect(page.getByText('Loading feed…')).toHaveCount(0);
});

test('System Logs restores display preferences without retaining search text', async ({
  page,
}) => {
  await fixtures(page);
  const queries: URLSearchParams[] = [];
  await page.route(/\/api\/v1\/settings\/logs\?/, (route) => {
    const query = new URL(route.request().url()).searchParams;
    queries.push(query);
    return route.fulfill({
      json: {
        pageInfo: { pages: query.get('skip') === '100000' ? 10002 : 1 },
        results: [],
      },
    });
  });
  await page.goto(testAppPath('/admin/logs'));
  await page.getByRole('combobox', { name: 'Severity' }).selectOption('error');
  await page.getByRole('combobox', { name: 'Page Size' }).selectOption('10');
  await page.getByLabel('Search logs').fill('temporary search');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect
    .poll(() => queries.at(-1)?.get('search'))
    .toBe('temporary search');
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Severity' })).toHaveValue(
    'error'
  );
  await expect(page.getByRole('combobox', { name: 'Page Size' })).toHaveValue(
    '10'
  );
  await expect(page.getByLabel('Search logs')).toHaveValue('');
  await expect
    .poll(() => queries.at(-1)?.toString())
    .toBe('take=10&skip=0&filter=error');
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(
    'temporary search'
  );
  await page.goto(testAppPath('/admin/logs?page=10001'));
  await expect(page.getByText('Page 10001', { exact: true })).toBeVisible();
  await expect.poll(() => queries.at(-1)?.get('skip')).toBe('100000');
  await expect(page.getByRole('button', { name: 'Next Page' })).toBeDisabled();
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: { id: 12, displayName: 'Another Admin', permissions: 2 },
    })
  );
  await page.goto(testAppPath('/admin/logs'));
  await expect(page.getByRole('combobox', { name: 'Severity' })).toHaveValue(
    'debug'
  );
  await expect(page.getByRole('combobox', { name: 'Page Size' })).toHaveValue(
    '25'
  );
});

test('System Logs keeps the same entry expanded when a newer log arrives', async ({
  page,
}) => {
  await fixtures(page);
  let refresh = false;
  const entry = {
    timestamp: '2026-11-18T00:00:00Z',
    level: 'info',
    message: 'Original entry',
    data: { value: 1 },
  };
  await page.route(/\/api\/v1\/settings\/logs\?/, (route) =>
    route.fulfill({
      json: {
        pageInfo: { pages: 1 },
        results: refresh
          ? [{ ...entry, message: 'New entry', data: { value: 2 } }, entry]
          : [entry],
      },
    })
  );
  await page.goto(testAppPath('/admin/logs'));
  const row = page.getByRole('listitem').filter({ hasText: 'Original entry' });
  await row.getByText('Log Details', { exact: true }).click();
  await expect(row.getByText('{"value":1}', { exact: true })).toBeVisible();
  refresh = true;
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  const latest = page.getByRole('listitem').filter({ hasText: 'New entry' });
  await expect(latest).toBeVisible();
  await expect(row.getByText('{"value":1}', { exact: true })).toBeVisible();
  await expect(latest.getByText('{"value":2}', { exact: true })).toBeHidden();
});

test('System Logs filters server entries and excludes non-admins', async ({
  page,
}) => {
  await fixtures(page);
  let reads = 0;
  await page.route(/\/api\/v1\/settings\/logs\?/, (route) => {
    reads++;
    const query = new URL(route.request().url()).searchParams;
    return route.fulfill({
      json: {
        pageInfo: { pages: 3 },
        results: [
          {
            timestamp: '2026-11-18T00:00:00Z',
            level: 'error',
            label: 'Fixture',
            message:
              query.get('search') === 'a&b'
                ? 'Filtered result'
                : query.get('skip') === '25'
                  ? 'Second page result'
                  : 'Initial result',
            data: { attempts: 2 },
          },
        ],
      },
    });
  });
  await page.goto(testAppPath('/admin'));
  await openPhoneSections(page);
  // Overview & setup keeps logs out of its own cards; the link sits only in the
  // full settings index below them
  await expect(
    page.locator('.admin-overview-grid').getByRole('link', {
      name: 'Open System Logs',
    })
  ).toHaveCount(0);
  await expect(
    page
      .locator('.admin-groups')
      .getByRole('link', { name: 'Open System Logs' })
  ).toHaveAttribute('href', testAppPath('/admin/logs'));
  await page.goto(testAppPath('/admin/section/system'));
  await page.getByRole('link', { name: 'Open System Logs' }).click();
  await expect(page.getByText('Initial result')).toBeVisible();
  await page.getByRole('button', { name: 'Next Page' }).click();
  await expectAppUrl(page, /\/admin\/logs\?page=2$/);
  await expect(page.getByText('Second page result')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Second page result')).toBeVisible();
  await page.getByLabel('Search logs').fill('a&b');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByText('Filtered result')).toBeVisible();
  await expectAppUrl(page, /\/admin\/logs$/);
  await page.getByText('Log Details', { exact: true }).click();
  await expect(page.getByText('{"attempts":2}', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(
    'Filtered result'
  );
  let releaseRefresh!: () => void;
  const holdRefresh = new Promise<void>((resolve) => {
    releaseRefresh = resolve;
  });
  await page.route(/\/api\/v1\/settings\/logs\?/, async (route) => {
    reads++;
    await holdRefresh;
    return route.fulfill({ status: 403, json: { message: 'Access denied.' } });
  });
  const refreshing = page.waitForRequest(/\/api\/v1\/settings\/logs\?/);
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await refreshing;
  await expect(page.getByText('Filtered result')).toBeVisible();
  releaseRefresh();
  await expect(page.getByRole('alert')).toContainText('Access denied');
  await expect(page.getByText('Filtered result')).toHaveCount(0);
  const adminReads = reads;
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ json: { id: 1, displayName: 'Member', permissions: 32 } })
  );
  await page.goto(testAppPath('/admin/logs'));
  // members get a plain "for admins" page instead of being sent away
  await expect(
    page.getByRole('heading', { name: 'This page is for admins' })
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Open System Logs' })
  ).toHaveCount(0);
  expect(reads).toBe(adminReads);
});

test('Media Categories saves only changed instance switches and excludes non-admins', async ({
  page,
}, info) => {
  await fixtures(page);
  let permissions = 2;
  let reads = 0;
  let persistChanges = false;
  let mismatchWriteOnce = true;
  const writes: unknown[] = [];
  const categories = { movie: true, tv: true, adult: false };
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ json: { id: 1, displayName: 'Viewer', permissions } })
  );
  await page.route('**/api/v1/settings/main', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      writes.push(body);
      if (mismatchWriteOnce) {
        mismatchWriteOnce = false;
        return route.fulfill({ json: { enabledMediaCategories: categories } });
      }
      if (persistChanges)
        Object.assign(categories, body.enabledMediaCategories);
      return route.fulfill({
        json: {
          enabledMediaCategories: {
            ...categories,
            ...body.enabledMediaCategories,
          },
        },
      });
    } else reads++;
    return route.fulfill({ json: { enabledMediaCategories: categories } });
  });
  await page.goto(testAppPath('/admin/section/requests'));
  await page.getByRole('link', { name: 'Open Media Categories' }).click();
  await openPhoneSections(page);
  await page.getByRole('checkbox', { name: 'Movies', exact: true }).uncheck();
  await page.getByRole('button', { name: 'Save Categories' }).click();
  await expect(
    page.getByText('The server did not confirm the saved categories.', {
      exact: true,
    })
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath('categories-write-response-failure.png'),
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Save Categories' }).click();
  await expect(
    page.getByText('The server did not confirm the saved categories.', {
      exact: true,
    })
  ).toBeVisible();
  await expect(
    page.getByRole('checkbox', { name: 'Movies', exact: true })
  ).not.toBeChecked();
  await page.screenshot({
    path: info.outputPath('categories-readback-failure.png'),
    fullPage: true,
  });
  persistChanges = true;
  await page.getByRole('button', { name: 'Save Categories' }).click();
  await expect(page.getByText('Category settings saved.')).toBeVisible();
  await page.screenshot({
    path: info.outputPath('categories-readback-recovered.png'),
    fullPage: true,
  });
  expect(writes).toEqual([
    { enabledMediaCategories: { movie: false } },
    { enabledMediaCategories: { movie: false } },
    { enabledMediaCategories: { movie: false } },
  ]);
  await expect(page.getByRole('checkbox', { name: 'Series' })).toBeChecked();
  await page.reload();
  await openPhoneSections(page);
  await expect(
    page.getByRole('checkbox', { name: 'Movies', exact: true })
  ).not.toBeChecked();

  const adminReads = reads;
  permissions = 8;
  await page.goto(testAppPath('/admin/categories'));
  await openPhoneSections(page);
  // members get a plain "for admins" page instead of being sent away
  await expect(
    page.getByRole('heading', { name: 'This page is for admins' })
  ).toBeVisible();
  expect(reads).toBe(adminReads);
});

test('Default user categories save independently of instance availability', async ({
  page,
}) => {
  await fixtures(page);
  const response = {
    enabledMediaCategories: { movie: true, tv: true },
    defaultEnabledMediaCategories: { movie: true, tv: true },
  };
  const writes: unknown[] = [];
  await page.route('**/api/v1/settings/main', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      writes.push(body);
      Object.assign(
        response.defaultEnabledMediaCategories,
        body.defaultEnabledMediaCategories
      );
    }
    return route.fulfill({ json: response });
  });
  await page.goto(testAppPath('/admin/categories'));
  await openPhoneSections(page);
  const available = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Available Categories' }),
  });
  const defaults = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Default User Categories' }),
  });
  await available.getByRole('checkbox', { name: 'Series' }).uncheck();
  await defaults
    .getByRole('checkbox', { name: 'Movies', exact: true })
    .uncheck();
  await defaults
    .getByRole('button', { name: 'Save Default Categories' })
    .click();
  await expect(defaults.getByText('Default categories saved.')).toBeVisible();
  expect(writes).toEqual([{ defaultEnabledMediaCategories: { movie: false } }]);
  await expect(
    available.getByRole('button', { name: 'Save Categories' })
  ).toBeEnabled();
  await page.reload();
  await openPhoneSections(page);
  await expect(
    defaults.getByRole('checkbox', { name: 'Movies', exact: true })
  ).not.toBeChecked();
  await expect(
    available.getByRole('checkbox', { name: 'Series' })
  ).toBeChecked();
});

test('Instance Age Gate saves changed settings without submitting category drafts', async ({
  page,
}, info) => {
  await fixtures(page);
  const ageGate = {
    defaultRestricted: false,
    maxMovieCertification: 'PG-13',
    maxTvCertification: 'TV-14',
    certificationCountry: 'US',
  };
  const writes: unknown[] = [];
  let persistAgeGate = false;
  await page.route('**/api/v1/settings/main', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      writes.push(body);
      if (writes.length === 1) {
        return route.fulfill({
          status: 503,
          json: { message: 'Could not save settings.' },
        });
      }
      if (persistAgeGate) Object.assign(ageGate, body.ageGate);
      return route.fulfill({
        json: {
          enabledMediaCategories: { movie: true },
          ageGate: { ...ageGate, ...body.ageGate },
        },
      });
    }
    return route.fulfill({
      json: { enabledMediaCategories: { movie: true }, ageGate },
    });
  });
  // the age gate has one home, Age Rating, apart from the category switches
  // (settings overhaul step 3b), so a category draft can never ride along
  await page.goto(testAppPath('/admin/age-rating'));
  const movies = page.getByRole('checkbox', { name: 'Movies', exact: true });
  const restricted = page.getByRole('checkbox', {
    name: 'Restrict Accounts by Default',
  });
  const movieLimit = page.getByLabel('Highest Movie Rating');
  const country = page.getByLabel('Rating Country');
  const save = page.getByRole('button', { name: 'Save Age Gate' });
  await expect(restricted).toBeVisible();
  await expect(movies).toHaveCount(0);
  await restricted.check();
  await movieLimit.selectOption('PG');
  await country.fill('c');
  await expect(save).toBeDisabled();
  await country.fill('ca');
  await save.click();
  await expect(page.getByRole('alert')).toContainText(
    'Could not save settings.'
  );
  await expect(restricted).toBeChecked();
  await expect(country).toHaveValue('ca');
  await page.screenshot({
    path: info.outputPath('age-gate-write-failure.png'),
    fullPage: true,
  });
  await save.click();
  await expect(
    page.getByText('The server did not confirm the saved Age Gate settings.', {
      exact: true,
    })
  ).toBeVisible();
  await expect(country).toHaveValue('ca');
  await page.screenshot({
    path: info.outputPath('age-gate-readback-failure.png'),
    fullPage: true,
  });
  persistAgeGate = true;
  await save.click();
  await expect(page.getByText('Age Gate settings saved.')).toBeVisible();
  await page.screenshot({
    path: info.outputPath('age-gate-readback-recovered.png'),
    fullPage: true,
  });
  await expect(country).toHaveValue('CA');
  await expect(
    page.getByRole('button', { name: 'Save Categories' })
  ).toHaveCount(0);
  const patch = {
    ageGate: {
      defaultRestricted: true,
      maxMovieCertification: 'PG',
      certificationCountry: 'CA',
    },
  };
  expect(writes).toEqual([patch, patch, patch]);
  await page.reload();
  await expect(restricted).toBeChecked();
  await expect(movieLimit).toHaveValue('PG');
  await expect(page.getByLabel('Highest Series Rating')).toHaveValue('TV-14');
});

test('General Settings retains application edits after failure and saves only changed fields', async ({
  page,
}, info) => {
  await fixtures(page);
  const saved = {
    applicationTitle: 'SeerrNG',
    applicationUrl: 'https://seerr.example.test',
    cacheImages: true,
    versionCheck: true,
    otherUsersAvailability: 'show',
  };
  const writes: unknown[] = [];
  await page.route('**/api/v1/settings/main', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      writes.push(body);
      if (writes.length === 1) {
        return route.fulfill({
          status: 503,
          json: { message: 'Could not save settings.' },
        });
      }
      Object.assign(saved, body);
    }
    return route.fulfill({ json: saved });
  });
  await page.goto(testAppPath('/admin'));
  await openPhoneSections(page);
  // the settings index on Overview & setup (the section rail links there too)
  await page
    .locator('.admin-groups')
    .getByRole('link', { name: 'Open General Settings', exact: true })
    .click();
  await openPhoneSections(page);
  const title = page.getByLabel('Application Title');
  const save = page.getByRole('button', { name: 'Save Application Settings' });
  await expect(title).toHaveValue('SeerrNG');
  await expect(save).toBeDisabled();
  await title.fill('Family Library');
  await save.click();
  await expect(page.getByRole('alert')).toContainText(
    'Could not save settings.'
  );
  await expect(title).toHaveValue('Family Library');
  await page.screenshot({
    path: info.outputPath('general-settings-write-failure.png'),
    fullPage: true,
  });
  await save.click();
  await expect(page.getByText('Application settings saved.')).toBeVisible();
  await page.screenshot({
    path: info.outputPath('general-settings-write-recovered.png'),
    fullPage: true,
  });
  await expect(save).toBeDisabled();
  const address = page.getByLabel('Application URL');
  await expect(address).toHaveValue('https://seerr.example.test');
  await address.clear();
  await page.getByRole('checkbox', { name: 'Cache Images' }).uncheck();
  await page.getByRole('checkbox', { name: 'Version Check' }).uncheck();
  await page
    .getByLabel('Other Users’ Availability')
    .selectOption('distinguish');
  await save.click();
  await expect(page.getByText('Application settings saved.')).toBeVisible();
  await expect(save).toBeDisabled();
  expect(writes).toEqual([
    { applicationTitle: 'Family Library' },
    { applicationTitle: 'Family Library' },
    {
      applicationUrl: '',
      cacheImages: false,
      versionCheck: false,
      otherUsersAvailability: 'distinguish',
    },
  ]);
  await page.reload();
  await openPhoneSections(page);
  await expect(
    page.getByRole('checkbox', { name: 'Cache Images' })
  ).not.toBeChecked();
  await expect(
    page.getByRole('checkbox', { name: 'Version Check' })
  ).not.toBeChecked();
  await expect(page.getByLabel('Other Users’ Availability')).toHaveValue(
    'distinguish'
  );
});

test('General Settings preserves edits when saved values fail persisted readback', async ({
  page,
}, info) => {
  await fixtures(page);
  const saved = {
    applicationTitle: 'SeerrNG',
    applicationUrl: 'https://seerr.example.test',
    cacheImages: true,
    versionCheck: true,
    otherUsersAvailability: 'show',
  };
  let persistWrites = false;
  const writes: unknown[] = [];
  const reads: unknown[] = [];
  await page.route('**/api/v1/settings/main', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      writes.push(body);
      if (persistWrites) Object.assign(saved, body);
      return route.fulfill({ json: { ...saved, ...body } });
    }
    reads.push({ ...saved });
    return route.fulfill({ json: saved });
  });
  await page.goto(testAppPath('/admin/general'));
  await openPhoneSections(page);
  const title = page.getByLabel('Application Title');
  const save = page.getByRole('button', { name: 'Save Application Settings' });
  await title.fill('Family Library');
  await save.click();
  await expect.poll(() => writes.length).toBe(1);
  await expect.poll(() => reads.length).toBeGreaterThan(1);
  expect(reads.at(-1)).toMatchObject({ applicationTitle: 'SeerrNG' });
  await expect(page.getByRole('alert')).toContainText(
    'Could not confirm the saved application settings.'
  );
  await expect(title).toHaveValue('Family Library');
  await expect(save).toBeEnabled();
  await page.screenshot({
    path: info.outputPath('general-settings-readback-failure.png'),
    fullPage: true,
  });
  persistWrites = true;
  await save.click();
  await expect(page.getByText('Application settings saved.')).toBeVisible();
  await expect(title).toHaveValue('Family Library');
  await expect(save).toBeDisabled();
  await page.screenshot({
    path: info.outputPath('general-settings-readback-recovered.png'),
    fullPage: true,
  });
  expect(writes).toEqual([
    { applicationTitle: 'Family Library' },
    { applicationTitle: 'Family Library' },
  ]);
});

test('General Settings selects bundled or standalone Lumen and scopes the native lock', async ({
  page,
}) => {
  await fixtures(page);
  const saved = {
    applicationTitle: 'SeerrNG',
    defaultFrontend: 'native',
    enforceDefaultFrontend: false,
    lockLumenForNonAdmins: false,
    lumenPublicUrl: '',
  };
  const writes: unknown[] = [];
  await page.route('**/api/v1/settings/main', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      writes.push(body);
      Object.assign(saved, body);
    }
    return route.fulfill({ json: saved });
  });
  await page.goto(testAppPath('/admin/general'));
  await openPhoneSections(page);
  const frontend = page.getByLabel('Default Interface', { exact: true });
  const lock = page.getByRole('checkbox', {
    name: 'Keep Non-Administrators in Lumen',
  });
  const save = page.getByRole('button', { name: 'Save Application Settings' });
  await frontend.selectOption('lumen');
  await lock.check();
  await page
    .getByRole('checkbox', { name: 'Enforce Default Interface' })
    .check();
  await save.click();
  await expect(page.getByText('Application settings saved.')).toBeVisible();
  await frontend.selectOption('external');
  await expect(lock).toHaveCount(0);
  await expect(save).toBeDisabled();
  await page
    .getByLabel('Lumen Companion URL')
    .fill('https://lumen.example.test');
  await save.click();
  await expect(page.getByText('Application settings saved.')).toBeVisible();
  expect(writes).toEqual([
    {
      defaultFrontend: 'lumen',
      enforceDefaultFrontend: true,
      lockLumenForNonAdmins: true,
    },
    {
      defaultFrontend: 'external',
      lockLumenForNonAdmins: false,
      lumenPublicUrl: 'https://lumen.example.test',
    },
  ]);
  await page.reload();
  await openPhoneSections(page);
  await expect(frontend).toHaveValue('external');
  await expect(page.getByLabel('Lumen Companion URL')).toHaveValue(
    'https://lumen.example.test'
  );
});

test('General Settings preserves a sign-in method and saves Jellyfin Quick Connect policy', async ({
  page,
}) => {
  await fixtures(page);
  const saved = {
    applicationTitle: 'SeerrNG',
    mediaServerType: 2,
    localLogin: true,
    mediaServerLogin: true,
    newPlexLogin: true,
    jellyfinQuickConnectOnly: false,
  };
  const writes: unknown[] = [];
  await page.route('**/api/v1/settings/main', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      writes.push(body);
      Object.assign(saved, body);
    }
    return route.fulfill({ json: saved });
  });
  await page.goto(testAppPath('/admin/general'));
  await openPhoneSections(page);
  const local = page.getByRole('checkbox', { name: 'Local Sign-In' });
  const media = page.getByRole('checkbox', { name: 'Media Server Sign-In' });
  const admission = page.getByRole('checkbox', {
    name: 'Allow New Media Server Users',
  });
  const quick = page.getByRole('checkbox', {
    name: 'Require Jellyfin Quick Connect',
  });
  const save = page.getByRole('button', { name: 'Save Application Settings' });
  await local.uncheck();
  await media.uncheck();
  await expect(save).toBeDisabled();
  await expect(page.getByRole('alert')).toContainText(
    'Keep at least one sign-in method enabled.'
  );
  await expect(quick).toHaveCount(0);
  await expect(admission).toHaveCount(0);
  expect(writes).toEqual([]);
  await media.check();
  await quick.check();
  await admission.uncheck();
  await save.click();
  await expect(page.getByText('Application settings saved.')).toBeVisible();
  expect(writes).toEqual([
    { localLogin: false, newPlexLogin: false, jellyfinQuickConnectOnly: true },
  ]);
  await page.reload();
  await openPhoneSections(page);
  await expect(local).not.toBeChecked();
  await expect(media).toBeChecked();
  await expect(quick).toBeChecked();
  await expect(admission).not.toBeChecked();
});

test('Share opens a Bookshelf match with the title and format', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/resolve/capabilities', (route) =>
    route.fulfill({ json: { enabled: true } })
  );
  await page.route('**/api/v1/resolve', (route) =>
    route.fulfill({
      json: {
        groups: [
          {
            input: 'Fixture Book',
            autoSelected: 0,
            candidates: [
              {
                id: 'bookshelf:1:fixture',
                mediaType: 'book',
                title: 'Fixture Book',
                formatHint: 'audiobook',
                evidence: 'Title match',
                href: '/book/bookshelf%3A1%3Afixture',
              },
            ],
          },
        ],
      },
    })
  );
  await page.goto(testAppPath('/share?title=Fixture+Book'));
  await page.getByRole('button', { name: 'Find Matches' }).click();
  const open = page.getByRole('link', { name: 'Open Title' });
  await expect(open).toHaveAttribute(
    'href',
    testAppPath(
      '/book/bookshelf%3A1%3Afixture?f=audio&lookupTitle=Fixture+Book'
    )
  );
});

test('book recommendations recover an unavailable feed bookmark', async ({
  page,
}) => {
  await fixtures(page);
  let reads = 0;
  let opened = 0;
  await page.route('**/api/v1/book-recommendations', (route) =>
    route.fulfill({
      json: {
        available: true,
        results:
          ++reads > 1
            ? [{ id: 18, title: 'Personal Picks', source: 'mine', likes: 0 }]
            : [],
      },
    })
  );
  await page.route('**/api/v1/book-recommendations/18/books', (route) => {
    opened += 1;
    return route.fulfill({
      json: {
        available: true,
        books: [{ id: 44, title: 'Recovered Book' }],
        total: 1,
      },
    });
  });
  await page.goto(
    testAppPath('/books/recommendations?format=audiobook&feed=18')
  );
  await expect(
    page.getByText('This recommendation feed is unavailable.')
  ).toBeVisible();
  expect(opened).toBe(0);
  await page.getByRole('button', { name: 'Refresh Feeds' }).click();
  await expect(page.getByText('Recovered Book', { exact: true })).toBeVisible();
  expect(opened).toBe(1);
  await page.goto(
    testAppPath('/books/recommendations?format=audiobook&feed=999')
  );
  await page.getByRole('button', { name: 'Clear Feed Selection' }).click();
  await expectAppUrl(page, /format=audiobook$/);
  await expect(
    page.getByText('This recommendation feed is unavailable.')
  ).toHaveCount(0);
});

test('book recommendations open a newly created feed', async ({ page }) => {
  await fixtures(page);
  const posts: unknown[] = [];
  await page.route('**/api/v1/book-recommendations', (route) => {
    if (route.request().method() === 'POST') {
      posts.push(route.request().postDataJSON());
      if (posts.length === 1)
        return route.fulfill({ json: { available: false, code: 'rejected' } });
      return route.fulfill({ status: 201, json: { id: 18 } });
    }
    return route.fulfill({
      json: {
        available: true,
        results:
          posts.length > 1
            ? [{ id: 18, title: 'Personal Picks', source: 'mine', likes: 0 }]
            : [],
      },
    });
  });
  await page.route('**/api/v1/book-recommendations/18/books', (route) =>
    route.fulfill({
      json: {
        available: true,
        books: [{ id: 44, title: 'Recommended Book' }],
        total: 1,
      },
    })
  );
  await page.goto(testAppPath('/books/recommendations?format=audiobook'));
  const title = page.getByRole('textbox', { name: 'Title', exact: true });
  const create = page.getByRole('button', { name: 'Create on Hardcover' });
  await title.fill('Personal Picks');
  await page.getByLabel('Description (optional)').fill('My reading list');
  await page.getByLabel('Genres to Include').fill('Fantasy, History');
  await page.getByLabel('Genres to Avoid').fill('Horror');
  await page.getByLabel('Series Position').selectOption('standalone');
  const lessPopular = page.getByLabel('Prefer Less Popular Books');
  await lessPopular.scrollIntoViewIfNeeded();
  const controlBox = await lessPopular.boundingBox();
  const tabbarBox = await page.locator('.tabbar').boundingBox();
  if (tabbarBox && controlBox) {
    expect(
      controlBox.y + controlBox.height <= tabbarBox.y ||
        controlBox.y >= tabbarBox.y + tabbarBox.height
    ).toBe(true);
  }
  await lessPopular.check();
  await create.scrollIntoViewIfNeeded();
  const settingBox = await lessPopular.boundingBox();
  const createBox = await create.boundingBox();
  expect(settingBox).not.toBeNull();
  expect(createBox).not.toBeNull();
  expect(createBox!.y).toBeGreaterThanOrEqual(
    settingBox!.y + settingBox!.height
  );
  expect(
    await create.evaluate((button) => {
      const box = button.getBoundingClientRect();
      return (
        document.elementFromPoint(
          box.x + box.width / 2,
          box.y + box.height / 2
        ) === button
      );
    })
  ).toBe(true);
  // The phone viewport has a fixed tab bar; tap the checked visible target so
  // Playwright doesn't run a second scroll while resolving the click.
  await page.mouse.click(
    createBox!.x + createBox!.width / 2,
    createBox!.y + createBox!.height / 2
  );
  await expect(page.getByRole('alert')).toHaveText(
    'Hardcover rejected your API token.'
  );
  await expect(title).toHaveValue('Personal Picks');
  await create.scrollIntoViewIfNeeded();
  const retryBox = await create.boundingBox();
  expect(retryBox).not.toBeNull();
  await page.mouse.click(
    retryBox!.x + retryBox!.width / 2,
    retryBox!.y + retryBox!.height / 2
  );
  await expectAppUrl(page, /format=audiobook&feed=18$/);
  await expect(
    page.getByText('Recommended Book', { exact: true })
  ).toBeVisible();
  expect(posts).toHaveLength(2);
  expect(posts[1]).toMatchObject({
    title: 'Personal Picks',
    description: 'My reading list',
    genres: ['Fantasy', 'History'],
    avoidGenres: ['Horror'],
    seriesPosition: 'standalone',
    lessPopular: true,
  });
});

test('book recommendations preserve results when a feedback refresh fails', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/book-recommendations', (route) =>
    route.fulfill({
      json: {
        available: true,
        results: [
          { id: 11, title: 'Fixture Feed', source: 'featured', likes: 1 },
        ],
      },
    })
  );
  let feedbackReads = 0;
  await page.route('**/api/v1/book-recommendations/11/books', (route) => {
    const { tuning } = route.request().postDataJSON();
    if (tuning.moreLike.length && ++feedbackReads === 1)
      return route.fulfill({ json: { available: false, code: 'rejected' } });
    return route.fulfill({
      json: {
        available: true,
        books: [{ id: 44, title: 'Fixture Book' }],
        total: 1,
      },
    });
  });
  await page.goto(testAppPath('/books/recommendations'));
  await page.getByRole('button', { name: 'Show Books: Fixture Feed' }).click();
  await expectAppUrl(page, /feed=11$/);
  const format = page.getByRole('combobox', { name: 'Format', exact: true });
  await format.selectOption('audiobook');
  await expectAppUrl(page, /format=audiobook$/);
  await page.reload();
  await expect(page.getByText('Fixture Book', { exact: true })).toBeVisible();
  await expect(format).toHaveValue('audiobook');
  const vote = page.getByRole('button', { name: 'More Like This' });
  await vote.click();
  await expect(page.getByRole('alert')).toHaveText(
    'Hardcover rejected your API token.'
  );
  await expect(page.getByText('Fixture Book', { exact: true })).toBeVisible();
  await expect(vote).toHaveAttribute('aria-pressed', 'false');
  await vote.click();
  await expect(vote).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(feedbackReads).toBe(2);
  await page.route('**/api/v1/resolve', (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      text: 'Fixture Book',
      types: ['book'],
      formatHint: 'audiobook',
    });
    return route.fulfill({
      json: {
        groups: [
          {
            candidates: [
              {
                id: 'bookshelf:1:fixture',
                mediaType: 'book',
                title: 'Matched Book',
              },
            ],
          },
        ],
      },
    });
  });
  const detailRead = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname.endsWith('/book/bookshelf%3A1%3Afixture') &&
      url.searchParams.get('lookupTitle') === 'Matched Book'
    );
  });
  await page.getByRole('button', { name: 'Open Book' }).click();
  await expectAppUrl(page, /f=audio&lookupTitle=Matched\+Book$/);
  await detailRead;
});

test('standalone user request bookmarks keep the user from the path', async ({
  page,
}) => {
  await fixtures(page);
  const pendingReads: URLSearchParams[] = [];
  await page.route('**/api/v1/request/status?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('filter') === 'pending') pendingReads.push(params);
    return route.fulfill({
      json: { pageInfo: { pages: 1, results: 0 }, results: [] },
    });
  });
  await page.goto(
    testAppPath(
      '/requests/by-user/19?userId=12&requestedBy=11&filter=pending&mediaType=audiobook&bookFormat=ebook&search=Night+%26+Day'
    )
  );
  await expectAppUrl(page, /\/requests\?/);
  const params = new URL(page.url()).searchParams;
  expect(params.getAll('requestedBy')).toEqual(['19']);
  expect(params.has('userId')).toBe(false);
  expect(params.get('show') ?? params.get('filter')).toBe('pending');
  await expect.poll(() => pendingReads.length).toBeGreaterThan(0);
  for (const request of pendingReads) {
    expect(request.getAll('requestedBy')).toEqual(['19']);
    expect(request.has('userId')).toBe(false);
    expect(request.get('mediaType')).toBe('book');
    expect(request.get('bookFormat')).toBe('ebook');
    expect(request.get('search')).toBe('Night & Day');
  }
});

test('standalone request bookmarks preserve explicit software category and status', async ({
  page,
}) => {
  await fixtures(page);
  const reads: URLSearchParams[] = [];
  await page.route('**/api/v1/request/software/status?*', (route) => {
    reads.push(new URL(route.request().url()).searchParams);
    return route.fulfill({
      json: { pageInfo: { pages: 1, results: 0 }, results: [] },
    });
  });
  await page.goto(
    testAppPath(
      '/requests/by-user/19?mediaType=retro&category=modern&filter=pending&softwareStatus=failed'
    )
  );
  await expect.poll(() => reads.length).toBeGreaterThan(0);
  for (const read of reads) {
    expect(read.get('requestedBy')).toBe('19');
    expect(read.get('category')).toBe('modern');
    expect(read.get('filter')).toBe('failed');
  }
});

test('account permissions bookmarks show the signed-in users assigned permissions', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: { id: 1, displayName: 'Viewer', permissions: 2199023255552 },
    })
  );
  await page.route('**/api/v1/user/1/settings/password', (route) =>
    route.fulfill({ json: { hasPassword: true } })
  );
  await page.goto(testAppPath('/me/account#account-permissions'));
  const section = page.locator('#account-permissions');
  await expect(section.getByRole('heading')).toBeInViewport();
  await expect(
    section.getByText('Request Magazines', { exact: true })
  ).toBeVisible();
  await expect(section.getByRole('checkbox')).toHaveCount(0);
});

test('Classic service category bookmarks filter the Lumen administration menu', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto(testAppPath('/admin?serviceCategory=music'));
  await expect(
    page.getByRole('heading', { name: 'Music', exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Open Lidarr Services' })
  ).toBeVisible();
  await openPhoneSections(page);
  await expect(
    page.getByRole('link', { name: 'Open Radarr Services' })
  ).toHaveCount(0);
  await page.getByRole('link', { name: 'All Settings and Tools' }).click();
  await openPhoneSections(page);
  await expect(
    page.getByRole('link', { name: 'Open Radarr Services' })
  ).toBeVisible();
  const categories = page.getByRole('navigation', {
    name: 'Administration Categories',
  });
  await categories.getByRole('link', { name: 'TV and Movies' }).click();
  await expectAppUrl(page, /serviceCategory=tv-movies$/);
  await expect(
    categories.getByRole('link', { name: 'TV and Movies' })
  ).toHaveAttribute('aria-current', 'page');
  await expect(
    page.getByRole('link', { name: 'Open Jellystat Settings' })
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Open Lidarr Services' })
  ).toHaveCount(0);
});

test('Administration searches all settings and opens exact controls', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto(testAppPath('/admin?serviceCategory=music'));
  const search = page.getByRole('searchbox', { name: 'Search Settings' });
  await search.fill('system logs');
  await expect(
    page.getByRole('link', { name: 'Open System Logs' })
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Open Lidarr Services' })
  ).toHaveCount(0);
  await search.fill('not-an-existing-setting');
  await expect(page.getByText('No settings match this search.')).toBeVisible();
  await search.fill('apikey');
  await expect(
    page.getByRole('link', { name: 'Open Application API Key' })
  ).toHaveAttribute('href', testAppPath('/admin/general#apiKey'));
  await search.fill('uhd');
  await page.getByRole('link', { name: 'Open 4K Requests' }).click();
  await expectAppUrl(page, /\/admin\/requests#enable4k$/);
});

test('Administration resolves the legacy Prowlarr bookmark fragment', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto(testAppPath('/admin#prowlarr'));
  await expect(page).toHaveURL(testAppPath('/admin/prowlarr'));
  await expect(
    page.getByRole('heading', { name: 'Prowlarr indexers', exact: true })
  ).toBeVisible();
});

test('Administration search brings the Steam key field into view', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/software-acquisition', (route) =>
    route.fulfill({
      json: {
        romarr: { hostname: '', port: 8080, useSsl: false, baseUrl: '' },
        questarr: { hostname: '', port: 8080, useSsl: false, baseUrl: '' },
        steamApiKeyConfigured: true,
      },
    })
  );
  await page.goto(testAppPath('/admin'));
  await openPhoneSections(page);
  await page
    .getByRole('searchbox', { name: 'Search Settings' })
    .fill('steam key');
  await page.getByRole('link', { name: 'Open Steam Library Import' }).click();
  await expectAppUrl(
    page,
    /\/admin\/software-acquisition#steam-library-import$/
  );
  await expect(
    page.getByRole('heading', { name: 'Steam Library Import' })
  ).toBeInViewport();
  const key = page.getByLabel('Steam Web API Key', { exact: true });
  await expect(key).toBeInViewport();
  await expect(key).toHaveValue('');
});

test('override rules save multiple language and country selections', async ({
  page,
}, info) => {
  const fixture = await fixtures(page);
  await page.route('**/api/v1/settings/radarr', (route) =>
    route.fulfill({ json: [{ id: 1, name: 'Test Radarr' }] })
  );
  await page.route('**/api/v1/user?**', (route) =>
    route.fulfill({ json: { results: [] } })
  );
  for (const provider of ['sonarr', 'lidarr', 'readarr']) {
    await page.route(`**/api/v1/settings/${provider}`, (route) =>
      route.fulfill({ json: [] })
    );
  }
  for (const [path, json] of [
    [
      'service/radarr/1',
      { profiles: [{ id: 4, name: 'HD' }], rootFolders: [], tags: [] },
    ],
    ['genres/movie', []],
    [
      'languages',
      [
        { iso_639_1: 'en', english_name: 'English' },
        { iso_639_1: 'fr', english_name: 'French' },
      ],
    ],
    [
      'regions',
      [
        { iso_3166_1: 'CA', english_name: 'Canada' },
        { iso_3166_1: 'US', english_name: 'United States' },
      ],
    ],
  ] as const) {
    await page.route(`**/api/v1/${path}`, (route) => route.fulfill({ json }));
  }
  let rules: Record<string, unknown>[] = [];
  let hideNextReadback = false;
  let staleDeleteReadback: Record<string, unknown>[] | undefined;
  const writes: string[] = [];
  await page.route('**/api/v1/overrideRule**', (route) => {
    const request = route.request();
    const endpoint = new URL(request.url()).pathname;
    const method = request.method();
    if (method === 'GET') {
      if (staleDeleteReadback) {
        const stale = staleDeleteReadback;
        staleDeleteReadback = undefined;
        return route.fulfill({ json: stale });
      }
      if (hideNextReadback) {
        hideNextReadback = false;
        return route.fulfill({ json: [] });
      }
      return route.fulfill({ json: rules });
    }
    writes.push(`${method} ${endpoint}`);
    if (method === 'DELETE') {
      staleDeleteReadback = rules;
      rules = [];
      return route.fulfill({ json: { id: 1 } });
    }
    const saved = { ...request.postDataJSON(), id: 1 };
    rules = [saved];
    if (method === 'POST') hideNextReadback = true;
    return route.fulfill({ json: saved });
  });
  await page.goto(testAppPath('/admin/override-rules'));
  await page.getByRole('button', { name: 'New Override Rule' }).click();
  const choice = (name: string) =>
    page.getByRole('combobox', { name, exact: true });
  await choice('Service').selectOption({ label: 'Radarr · Test Radarr' });
  await choice('Language').selectOption({ label: 'English' });
  await choice('Language').selectOption({ label: 'French' });
  await choice('Production Country').selectOption({ label: 'Canada' });
  await choice('Production Country').selectOption({ label: 'United States' });
  await choice('Quality Profile').selectOption({ label: 'HD' });
  if (process.env.LUMEN_CAPTURE_OVERRIDE) {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.screenshot({
      path: info.outputPath('override-before-save.png'),
    });
  }
  const write = page.waitForRequest(
    (request) =>
      request.method() === 'POST' &&
      new URL(request.url()).pathname === '/api/v1/overrideRule'
  );
  await page.getByRole('button', { name: 'Save Rule', exact: true }).click();
  expect((await write).postDataJSON()).toMatchObject({
    radarrServiceId: 1,
    language: 'en|fr',
    productionCountries: 'CA|US',
    profileId: 4,
  });
  await expect(page.getByRole('alert')).toContainText(
    'The server did not confirm the saved rule.'
  );
  if (process.env.LUMEN_CAPTURE_OVERRIDE) {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.screenshot({ path: info.outputPath('override-save-error.png') });
  }
  const retry = page.waitForRequest(
    (request) =>
      request.method() === 'PUT' &&
      new URL(request.url()).pathname === '/api/v1/overrideRule/1'
  );
  await page.getByRole('button', { name: 'Save Rule', exact: true }).click();
  await retry;
  await expect(
    page.getByRole('heading', { name: 'Request Override Rules' })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Delete Rule', exact: true }).click();
  await page
    .getByRole('button', { name: 'Delete Rule', exact: true })
    .last()
    .click();
  await expect(page.getByRole('alert')).toContainText(
    'The server did not confirm rule removal.'
  );
  await page
    .getByRole('button', { name: 'Delete Rule', exact: true })
    .last()
    .click();
  await expect(
    page.getByText('No request override rules configured.')
  ).toBeVisible();
  expect(writes).toEqual([
    'POST /api/v1/overrideRule',
    'PUT /api/v1/overrideRule/1',
    'DELETE /api/v1/overrideRule/1',
    'DELETE /api/v1/overrideRule/1',
  ]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )
  ).toBe(true);
  expect(fixture.errors).toEqual([]);
  expect(fixture.unknown).toEqual([]);
});

test('Administration search opens the download client polling interval', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/download-clients', (route) =>
    route.fulfill({ json: { pollIntervalSeconds: 7, clients: [] } })
  );
  await page.goto(testAppPath('/admin'));
  await openPhoneSections(page);
  await page
    .getByRole('searchbox', { name: 'Search Settings' })
    .fill('poll frequency');
  await page
    .getByRole('link', { name: 'Open Download Client Refresh Interval' })
    .click();
  await expectAppUrl(
    page,
    /\/admin\/download-clients#download-clients-interval$/
  );
  const interval = page.getByLabel('Refresh Interval (Seconds)', {
    exact: true,
  });
  await expect(interval).toBeInViewport({ ratio: 1 });
  await expect(interval).toHaveValue('7');
});

test('General Settings saves default request quotas without changing other media drafts', async ({
  page,
}) => {
  await fixtures(page);
  const defaultQuotas = {
    movie: { quotaLimit: 4, quotaDays: 7 },
    adult: { quotaLimit: 1, quotaDays: 14 },
    book: {},
  };
  const writes: unknown[] = [];
  await page.route('**/api/v1/settings/main', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      writes.push(body);
      Object.assign(defaultQuotas.adult, body.defaultQuotas.adult);
      Object.assign(defaultQuotas.book, body.defaultQuotas.book);
    }
    return route.fulfill({
      json: {
        applicationTitle: 'SeerrNG',
        defaultQuotas,
        defaultEnabledMediaCategories: { movie: true },
      },
    });
  });
  // default quotas have one home, Request Limits (settings overhaul step 3b)
  await page.goto(testAppPath('/admin/request-limits#default-request-quotas'));
  await expect(
    page.getByRole('heading', { name: 'Default Request Quotas' })
  ).toBeInViewport();
  const category = page.getByLabel('Quota Media Type');
  const limit = page.getByLabel('Request Limit', { exact: true });
  const days = page.getByLabel('Quota Days');
  const save = page.getByRole('button', { name: 'Save Default Quota' });
  await limit.fill('5');
  await category.selectOption('adult');
  await expect(days).toHaveValue('14');
  await limit.fill('10001');
  await expect(save).toBeDisabled();
  await limit.fill('1');
  await days.fill('0');
  // the quota rules moved into the section's ? help (settings round 6)
  await page.locator('#default-request-quotas .help-tip-btn').first().click();
  await expect(
    page.locator('#default-request-quotas .help-tip-popover')
  ).toContainText('counts requests across all time');
  await page.keyboard.press('Escape');
  await save.click();
  await expect(page.getByText('Default request quota saved.')).toBeVisible();
  expect(writes).toEqual([{ defaultQuotas: { adult: { quotaDays: 0 } } }]);
  await limit.fill('0');
  await save.click();
  await expect(page.getByText('Default request quota saved.')).toBeVisible();
  expect(writes).toEqual([
    { defaultQuotas: { adult: { quotaDays: 0 } } },
    { defaultQuotas: { adult: { quotaLimit: 0 } } },
  ]);
  await category.selectOption('movie');
  await expect(limit).toHaveValue('5');
  await page.reload();
  await expect(limit).toHaveValue('4');
  await category.selectOption('adult');
  await expect(limit).toHaveValue('0');
  await expect(days).toHaveValue('0');
  await category.selectOption('book');
  await expect(limit).toHaveValue('0');
  await expect(days).toHaveValue('0');
  await limit.fill('3');
  await save.click();
  await expect(page.getByText('Default request quota saved.')).toBeVisible();
  expect(writes.at(-1)).toEqual({ defaultQuotas: { book: { quotaLimit: 3 } } });
  await page.getByRole('link', { name: 'Default User Categories' }).click();
  await expectAppUrl(page, /\/admin\/categories#default-user-categories$/);
  await expect(
    page.getByRole('heading', { name: 'Default User Categories' })
  ).toBeInViewport();
});

test('General Settings confirms default permissions and preserves higher permission bits', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { locale: 'fr' } })
  );
  let defaultPermissions = 4398046511104 + 32;
  const writes: unknown[] = [];
  await page.route('**/api/v1/settings/main', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      writes.push(body);
      defaultPermissions = body.defaultPermissions;
    }
    return route.fulfill({
      json: {
        applicationTitle: 'SeerrNG',
        defaultPermissions,
        defaultQuotas: { movie: { quotaLimit: 4, quotaDays: 7 } },
      },
    });
  });
  // quotas moved to Request Limits (step 3b); default permissions stay in
  // Request Rules & Defaults, opened here by their own bookmark
  await page.goto(testAppPath('/admin/requests#default-user-permissions'));
  await expectAppUrl(page, /\/admin\/requests#default-user-permissions$/);
  await expect(
    page.getByRole('heading', {
      name: 'Autorisations par défaut des utilisateurs',
    })
  ).toBeInViewport();
  if (process.env.LUMEN_VISUAL_CAPTURE_DIR)
    await page.screenshot({
      path: `${process.env.LUMEN_VISUAL_CAPTURE_DIR}/default-user-permissions-fr-${page.viewportSize()?.width}.png`,
    });
  expect(
    await page.locator('body').evaluate((body) => {
      const root = document.documentElement;
      return Math.max(body.scrollWidth, root.scrollWidth) <= root.clientWidth;
    })
  ).toBe(true);
  await expect(
    page.getByRole('checkbox', { name: 'Administrateur', exact: true })
  ).toBeDisabled();
  await expect(
    page.getByRole('checkbox', { name: 'Demande automatique de magazines' })
  ).toBeChecked();
  await page
    .getByRole('checkbox', { name: 'Demande de livres', exact: true })
    .check();
  await page
    .getByRole('button', { name: 'Enregistrer les autorisations par défaut' })
    .click();
  expect(writes).toEqual([]);
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Enregistrer les autorisations par défaut' })
    .click();
  await expect(
    page.getByText('Autorisations par défaut enregistrées.')
  ).toBeVisible();
  expect(writes).toEqual([
    { defaultPermissions: 4398046511104 + 34359738368 + 32 },
  ]);
  await page.reload();
  await expect(
    page.getByRole('checkbox', { name: 'Demande de livres', exact: true })
  ).toBeChecked();
});

test('Scheduled Jobs runs immediately and saves an edited schedule', async ({
  page,
}) => {
  await fixtures(page);
  const job = {
    id: 'sample',
    name: 'Fixture Job',
    type: 'process',
    interval: 'minutes',
    cronSchedule: '0 */15 * * * *',
    enabled: true,
    running: false,
    canCancel: false,
  };
  let runs = 0;
  await page.route('**/api/v1/settings/jobs', (route) =>
    route.fulfill({
      json: [
        job,
        {
          ...job,
          id: 'fixed',
          name: 'Non-Cancellable Job',
          running: true,
          cronSchedule: '0 0 4 * * *',
          canCancel: false,
        },
      ],
    })
  );
  await page.route('**/api/v1/settings/jobs/sample/run', (route) => {
    expect(route.request().method()).toBe('POST');
    runs++;
    job.running = true;
    job.canCancel = true;
    return route.fulfill({ json: job });
  });
  await page.route('**/api/v1/settings/jobs/sample/schedule', (route) => {
    const { schedule } = route.request().postDataJSON();
    expect(schedule).toBe('0 */20 * * * *');
    job.cronSchedule = schedule;
    return route.fulfill({ json: job });
  });
  await page.goto(testAppPath('/admin/section/system'));
  await page.getByRole('link', { name: 'Open Scheduled Jobs' }).click();
  await expect(
    page.getByRole('button', { name: 'Cancellation Unavailable' })
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Run Now' }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect.poll(() => runs).toBe(1);
  await expect(page.getByRole('button', { name: 'Cancel Job' })).toBeVisible();
  await page
    .getByRole('listitem')
    .filter({ hasText: 'Fixture Job' })
    .getByRole('button', { name: 'Edit Schedule' })
    .click();
  await expect(page.getByLabel('Frequency')).toHaveValue('15');
  await page.getByLabel('Frequency').selectOption('20');
  await expect(page.getByLabel('Cron Schedule')).toHaveValue('0 */20 * * * *');
  await page.getByRole('button', { name: 'Save Schedule' }).click();
  await expect.poll(() => job.cronSchedule).toBe('0 */20 * * * *');
  await expect(
    page.getByText('Every 20 minutes', { exact: true })
  ).toBeVisible();
});

test('Scheduled Jobs describes calendar presets and preserves existing custom schedules', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/jobs', (route) =>
    route.fulfill({
      json: [
        ['Seconds Job', 'seconds', '*/45 * * * * *'],
        ['Hours Job', 'hours', '0 0 */48 * * *'],
        ['Days Job', 'days', '0 0 1 */7 * *'],
      ].map(([name, interval, cronSchedule]) => ({
        id: interval,
        name,
        type: 'process',
        interval,
        cronSchedule,
        enabled: true,
        running: false,
      })),
    })
  );
  await page.goto(testAppPath('/admin/jobs'));
  for (const [name, label, schedule] of [
    ['Seconds Job', 'At Seconds 0 and 45 Each Minute', '*/45 * * * * *'],
    ['Hours Job', 'Custom Schedule', '0 0 */48 * * *'],
    ['Days Job', 'Every 7 Days of the Month', '0 0 1 */7 * *'],
  ]) {
    const row = page.getByRole('listitem').filter({ hasText: name });
    await row.getByRole('button', { name: 'Edit Schedule' }).click();
    await expect(row.locator('select option:checked')).toHaveText(label);
    await expect(row.getByLabel('Cron Schedule')).toHaveValue(schedule);
    await expect(
      row.getByRole('button', { name: 'Save Schedule' })
    ).toBeDisabled();
    await row.getByRole('button', { name: 'Cancel Editing' }).click();
  }
});

test('System Caches confirms and refreshes a DNS flush', async ({ page }) => {
  await fixtures(page);
  let flushed = false;
  let failFlushOnce = true;
  let status = 200;
  await page.route('**/api/v1/status/appdata', (route) =>
    route.fulfill({ json: { appDataPath: '/data/fixture/' } })
  );
  await page.route('**/api/v1/settings/cache', (route) =>
    status !== 200
      ? route.fulfill({ status, json: { message: 'Cache read failed.' } })
      : route.fulfill({
          json: {
            apiCaches: [
              {
                id: 'tmdb',
                name: 'TMDB',
                stats: { hits: 1, misses: 2, keys: 3, ksize: 4, vsize: 5 },
              },
            ],
            imageCache: {
              tmdb: { imageCount: 1, size: 42 },
              avatar: { imageCount: 0, size: 0 },
            },
            dnsCache: {
              entries: flushed
                ? {}
                : {
                    'cache.example': {
                      activeAddress: '192.0.2.1',
                      hits: 2,
                      misses: 1,
                      age: 3000,
                    },
                  },
            },
          },
        })
  );
  await page.route(
    '**/api/v1/settings/cache/dns/cache.example/flush',
    (route) => {
      expect(route.request().method()).toBe('POST');
      if (failFlushOnce) {
        failFlushOnce = false;
        return route.fulfill({
          status: 503,
          json: { message: 'Temporary flush failure.' },
        });
      }
      flushed = true;
      return route.fulfill({ status: 204 });
    }
  );
  await page.goto(testAppPath('/admin/caches'));
  await expect(page.getByText('cache.example', { exact: true })).toBeVisible();
  await expect(page.getByText('/data/fixture/cache/images')).toBeVisible();
  await page.getByRole('button', { name: 'Flush DNS Entry' }).click();
  expect(flushed).toBe(false);
  const confirmation = page.getByRole('alertdialog');
  await confirmation
    .getByRole('button', { name: 'Flush', exact: true })
    .click();
  await expect(confirmation.getByRole('alert')).toBeVisible();
  await expect(confirmation).toBeVisible();
  expect(flushed).toBe(false);
  await confirmation
    .getByRole('button', { name: 'Flush', exact: true })
    .click();
  await expect(page.getByText('Flushed cache.example.')).toBeVisible();
  await expect(confirmation).toHaveCount(0);
  await expect(page.getByText('No DNS cache entries.')).toBeVisible();
  expect(flushed).toBe(true);
  const refresh = page.getByRole('button', { name: 'Refresh', exact: true });
  status = 503;
  await refresh.click();
  await expect(page.getByText('Cache read failed.')).toBeVisible();
  await expect(page.getByText('TMDB Images')).toBeVisible();
  status = 403;
  await refresh.click();
  await expect(page.getByText('Cache read failed.')).toBeVisible();
  await expect(page.getByText('TMDB Images')).toHaveCount(0);
  await expect(page.getByText('/data/fixture/cache/images')).toHaveCount(0);
});

test('About SeerrNG shows installed version and respects disabled update checks', async ({
  page,
}) => {
  await fixtures(page);
  let checks = 0;
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: { applicationTitle: 'SeerrNG', versionCheck: false },
    })
  );
  await page.route('**/api/v1/status', (route) => {
    checks++;
    return route.fulfill({ json: {} });
  });
  await page.route('**/api/v1/settings/about', (route) =>
    route.fulfill({
      json: {
        version: 'v3.72.38',
        totalMediaItems: 32,
        totalRequests: 7,
        tz: 'UTC',
        appDataPath: '/fixture/config',
      },
    })
  );
  await page.goto(testAppPath('/admin/section/system'));
  await page.getByRole('link', { name: 'Open About SeerrNG' }).click();
  await expect(page.getByText('v3.72.38', { exact: true })).toBeVisible();
  await expect(
    page.getByText('/fixture/config', { exact: true })
  ).toBeVisible();
  await expect(
    page.getByText('Version check disabled', { exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Release Notes' })
  ).toHaveAttribute(
    'href',
    'https://github.com/snapetech-org/seerrng/releases'
  );
  expect(checks).toBe(0);
});

test('Users lets delegated managers search without exposing the directory to members', async ({
  page,
}) => {
  await fixtures(page);
  let permissions = 8;
  let reads = 0;
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ json: { id: 9, displayName: 'Viewer', permissions } })
  );
  await page.route(/\/api\/v1\/user\?/, (route) => {
    reads++;
    const query = new URL(route.request().url()).searchParams;
    return route.fulfill({
      json: {
        pageInfo: { pages: 1, results: 1 },
        results: [
          {
            id: 1,
            displayName:
              query.get('q') === 'Owner & admin'
                ? 'Owner Match'
                : 'Owner Initial',
            permissions: 2,
            requestCount: 3,
          },
        ],
      },
    });
  });
  await page.goto(testAppPath('/'));
  const moreNav = page.getByRole('button', { name: 'More navigation' });
  if (await moreNav.isVisible()) await moreNav.click();
  await page
    .locator('#mobile-primary-navigation')
    .getByRole('link', { name: 'User List', exact: true })
    .click();
  await expect(page.getByText('Owner Initial')).toBeVisible();
  await page.getByLabel('Search Users').fill('Owner & admin');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(page.getByText('Owner Match')).toBeVisible();
  expect(reads).toBe(2);
  permissions = 32;
  await page.goto(testAppPath('/admin/users'));
  // members get a plain "for admins" page instead of being sent away
  await expect(
    page.getByRole('heading', { name: 'This page is for admins' })
  ).toBeVisible();
  const memberMoreNav = page.getByRole('button', { name: 'More navigation' });
  if (await memberMoreNav.isVisible()) await memberMoreNav.click();
  await expect(
    page
      .locator('#mobile-primary-navigation')
      .getByRole('link', { name: 'User List', exact: true })
  ).toHaveCount(0);
  expect(reads).toBe(2);
});

test('Users creates a local account with a password setup link', async ({
  page,
}, info) => {
  await fixtures(page);
  let attempts = 0;
  const account = {
    id: 9,
    displayName: 'New Member',
    email: 'member@example.test',
    permissions: 32,
  };
  let staleReadback = true;
  await page.route(/\/api\/v1\/user\?/, (route) =>
    route.fulfill({
      json: {
        pageInfo: { pages: 1, results: 1 },
        results: attempts === 2 ? [account] : [],
      },
    })
  );
  await page.route('**/api/v1/user', (route) => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toEqual({
      username: 'New Member',
      email: 'member@example.test',
    });
    if (++attempts === 1)
      return route.fulfill({
        status: 503,
        json: { message: 'Email service unavailable.' },
      });
    return route.fulfill({ status: 201, json: account });
  });
  await page.route('**/api/v1/user/9', (route) => {
    if (staleReadback) {
      staleReadback = false;
      return route.fulfill({ json: { ...account, displayName: 'Stale Name' } });
    }
    return route.fulfill({ json: account });
  });
  await page.goto(testAppPath('/admin/users'));
  await page.getByRole('button', { name: 'Create Local User' }).click();
  await page.getByLabel('Username', { exact: true }).fill('New Member');
  await page.getByLabel('Email', { exact: true }).fill('member@example.test');
  await page.getByLabel('Email a password setup link').check();
  await page.getByRole('button', { name: 'Create User', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(
    'Email service unavailable.'
  );
  await expect(page.getByLabel('Email', { exact: true })).toHaveValue(
    'member@example.test'
  );
  if (process.env.LUMEN_CAPTURE_USER_ADMIN) {
    await page.screenshot({
      path: info.outputPath('user-create-write-error.png'),
    });
  }
  await page.getByRole('button', { name: 'Create User', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText(
    'The server did not confirm the new account.'
  );
  if (process.env.LUMEN_CAPTURE_USER_ADMIN) {
    await page.screenshot({
      path: info.outputPath('user-create-readback-error.png'),
    });
  }
  await expect(page.getByLabel('Username', { exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Create User', exact: true }).click();
  await expect(page.getByText('Created New Member.')).toBeVisible();
  await expect(page.getByText('New Member', { exact: true })).toBeVisible();
  expect(attempts).toBe(2);
});

test('Users sets an Episode Queue default for the selected account', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ json: { id: 8, displayName: 'Manager', permissions: 8 } })
  );
  await page.route(/\/api\/v1\/user\?/, (route) =>
    route.fulfill({
      json: {
        pageInfo: { pages: 1, results: 1 },
        results: [{ id: 19, displayName: 'Viewer', permissions: 32 }],
      },
    })
  );
  let count = 1;
  await page.route('**/api/v1/user/19/settings/episode-queue', (route) => {
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON()).toEqual({
        defaultEpisodeCount: 4,
      });
      count = 4;
    }
    return route.fulfill({ json: { defaultEpisodeCount: count } });
  });
  await page.goto(testAppPath('/admin/users'));
  await page.getByRole('link', { name: 'Manage Viewer' }).click();
  await page
    .getByRole('button', { name: 'Episode Queue', exact: true })
    .click();
  await expect(page.getByLabel('Episodes Ahead')).toHaveValue('1');
  await page.getByLabel('Episodes Ahead').selectOption('4');
  await page.getByRole('button', { name: 'Save Default', exact: true }).click();
  expect(count).toBe(1);
  const dialog = page.getByRole('alertdialog', {
    name: 'Save Episode Queue default for Viewer?',
  });
  await dialog.getByRole('button', { name: 'Save Default' }).click();
  await expect(page.getByText('Episode Queue default saved.')).toBeVisible();
  await expect(page.getByLabel('Episodes Ahead')).toHaveValue('4');
  await expect(
    page.getByRole('button', { name: 'Save Default', exact: true })
  ).toBeDisabled();
});

test('Users saves and resets a selected media quota', async ({
  page,
}, testInfo) => {
  await fixtures(page);
  await page.route(/\/api\/v1\/user\?/, (route) =>
    route.fulfill({
      json: {
        pageInfo: { pages: 1, results: 1 },
        results: [{ id: 19, displayName: 'Viewer', permissions: 32 }],
      },
    })
  );
  const writes: unknown[] = [];
  let persistQuota = false;
  let quotas: Record<string, number | null> = {
    globalMusicQuotaLimit: 4,
    globalMusicQuotaDays: 7,
    globalBookQuotaLimit: 1,
    globalBookQuotaDays: 0,
  };
  await page.route('**/api/v1/user/19/settings/main', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      writes.push(body);
      if (persistQuota) quotas = { ...quotas, ...body };
    }
    return route.fulfill({ json: quotas });
  });
  await page.goto(testAppPath('/admin/users'));
  await page.getByRole('link', { name: 'Manage Viewer' }).click();
  await page.getByRole('button', { name: 'Request Quotas' }).click();
  await expect(
    page.getByText('Server default: unlimited requests')
  ).toBeVisible();
  await page.getByLabel('Media Type').selectOption('book');
  await expect(
    page.getByText('Server default: 1 request across all time')
  ).toBeVisible();
  await page.getByLabel('Media Type').selectOption('music');
  await expect(
    page.getByText('Server default: 4 requests per 7 days')
  ).toBeVisible();
  await page.getByLabel('Request Limit').fill('2');
  await page.getByLabel('Quota Days').fill('14');
  await page.getByRole('button', { name: 'Save Quota' }).click();
  await expect(
    page
      .getByRole('alert')
      .filter({ hasText: 'Could not confirm the saved request quota.' })
  ).toBeVisible();
  await expect(page.getByLabel('Request Limit')).toHaveValue('2');
  await expect(page.getByLabel('Quota Days')).toHaveValue('14');
  if (
    process.env.LUMEN_QUOTA_CAPTURE_DIR &&
    ['desktop', 'iphone'].includes(testInfo.project.name)
  ) {
    const { mkdir } = await import('node:fs/promises');
    const { join } = await import('node:path');
    await mkdir(process.env.LUMEN_QUOTA_CAPTURE_DIR, { recursive: true });
    await page.screenshot({
      path: join(
        process.env.LUMEN_QUOTA_CAPTURE_DIR,
        `candidate-${testInfo.project.name}-readback-error.png`
      ),
    });
  }
  persistQuota = true;
  await page.getByRole('button', { name: 'Save Quota' }).click();
  await expect(page.getByText('Request quota saved.')).toBeVisible();
  await expect(page.getByLabel('Request Limit')).toHaveValue('2');
  await page.getByLabel('Request Limit').fill('');
  await page.getByLabel('Quota Days').fill('');
  await page.getByRole('button', { name: 'Save Quota' }).click();
  await expect(page.getByText('Request quota saved.')).toBeVisible();
  await expect(page.getByLabel('Request Limit')).toHaveValue('');
  await expect(page.getByLabel('Quota Days')).toHaveValue('');
  expect(writes).toEqual([
    { musicQuotaLimit: 2, musicQuotaDays: 14 },
    { musicQuotaLimit: 2, musicQuotaDays: 14 },
    { musicQuotaLimit: null, musicQuotaDays: null },
  ]);
});

test('Users changes media categories and indexer visibility independently', async ({
  page,
}, testInfo) => {
  await fixtures(page);
  await page.route(/\/api\/v1\/user\?/, (route) =>
    route.fulfill({
      json: {
        pageInfo: { pages: 1 },
        results: [{ id: 19, displayName: 'Viewer', permissions: 32 }],
      },
    })
  );
  const writes: unknown[] = [];
  let indexer: boolean | null = null;
  let override: Record<string, boolean> | null = null;
  let persistCategories = false;
  let persistIndexer = false;
  await page.route('**/api/v1/user/19/settings/main', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      writes.push(body);
      if ('enabledMediaCategories' in body && persistCategories)
        override = body.enabledMediaCategories;
      if ('showIndexerDetails' in body && persistIndexer)
        indexer = body.showIndexerDetails;
    }
    return route.fulfill({
      json: {
        enabledMediaCategories: { movie: true, tv: true, ...override },
        usesDefaultEnabledMediaCategories: override === null,
        defaultShowIndexerDetails: true,
        usesDefaultShowIndexerDetails: indexer === null,
        showIndexerDetails: indexer ?? true,
      },
    });
  });
  await page.goto(testAppPath('/admin/users'));
  await page.getByRole('link', { name: 'Manage Viewer' }).click();
  await page
    .getByRole('button', { name: 'Media Categories', exact: true })
    .click();
  await expect(page.getByText('Using server defaults.')).toBeVisible();
  const movies = page.getByRole('checkbox', { name: 'Movies', exact: true });
  await movies.uncheck();
  await page.getByRole('button', { name: 'Save Categories' }).click();
  await expect(
    page
      .getByRole('alert')
      .filter({ hasText: 'Could not confirm the saved settings.' })
  ).toBeVisible();
  await expect(movies).not.toBeChecked();
  if (
    process.env.LUMEN_QUOTA_CAPTURE_DIR &&
    ['desktop', 'iphone'].includes(testInfo.project.name)
  ) {
    const { mkdir } = await import('node:fs/promises');
    const { join } = await import('node:path');
    await mkdir(process.env.LUMEN_QUOTA_CAPTURE_DIR, { recursive: true });
    await page.screenshot({
      path: join(
        process.env.LUMEN_QUOTA_CAPTURE_DIR,
        `candidate-${testInfo.project.name}-category-readback-error.png`
      ),
    });
  }
  persistCategories = true;
  await page.getByRole('button', { name: 'Save Categories' }).click();
  await expect(page.getByText('Using account overrides.')).toBeVisible();
  await expect(movies).not.toBeChecked();
  await page.getByRole('button', { name: 'Restore Server Defaults' }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Reset' })
    .click();
  await expect(page.getByText('Using server defaults.')).toBeVisible();
  await expect(movies).toBeChecked();
  const indexerDetails = page.getByLabel('Indexer Details');
  // a shared setting row (settings overhaul step 5): phones stack the select
  // under its label, wider screens keep them side by side
  const indexerField = page.locator('.setting-row', { has: indexerDetails });
  const indexerLabel = indexerField.getByText('Indexer Details', {
    exact: true,
  });
  await expect(indexerLabel).toBeVisible();
  const labelBox = (await indexerLabel.boundingBox())!;
  const selectBox = (await indexerDetails.boundingBox())!;
  if (['iphone', 'android'].includes(testInfo.project.name))
    expect(selectBox.y).toBeGreaterThanOrEqual(labelBox.y + labelBox.height);
  else expect(selectBox.y).toBeLessThan(labelBox.y + labelBox.height);
  await expect(indexerDetails).toHaveValue('default');
  await movies.uncheck();
  await indexerDetails.selectOption('hide');
  await expect(
    page
      .getByRole('alert')
      .filter({ hasText: 'Could not confirm the saved settings.' })
  ).toBeVisible();
  await expect(indexerDetails).toHaveValue('hide');
  if (
    process.env.LUMEN_QUOTA_CAPTURE_DIR &&
    ['desktop', 'iphone'].includes(testInfo.project.name)
  ) {
    const { mkdir } = await import('node:fs/promises');
    const { join } = await import('node:path');
    await indexerDetails.scrollIntoViewIfNeeded();
    await mkdir(process.env.LUMEN_QUOTA_CAPTURE_DIR, { recursive: true });
    await page.screenshot({
      path: join(
        process.env.LUMEN_QUOTA_CAPTURE_DIR,
        `candidate-${testInfo.project.name}-indexer-readback-error.png`
      ),
    });
  }
  persistIndexer = true;
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByText('Indexer visibility saved.')).toBeVisible();
  await expect(indexerDetails).toHaveValue('hide');
  await expect(movies).not.toBeChecked();
  await indexerDetails.selectOption('default');
  await expect(indexerDetails).toHaveValue('default');
  expect(writes).toEqual([
    { enabledMediaCategories: { movie: false } },
    { enabledMediaCategories: { movie: false } },
    { enabledMediaCategories: null },
    { showIndexerDetails: false },
    { showIndexerDetails: false },
    { showIndexerDetails: null },
  ]);
});

test('Users clears one maturity limit and preserves the other', async ({
  page,
}) => {
  await fixtures(page);
  await page.route(/\/api\/v1\/user\?/, (route) => {
    expect(new URL(route.request().url()).searchParams.get('includeIds')).toBe(
      '19'
    );
    return route.fulfill({
      json: {
        pageInfo: { pages: 1 },
        results: [{ id: 19, displayName: 'Viewer', permissions: 32 }],
      },
    });
  });
  const policy = {
    movieMaturityRatingLimit: 'PG' as string | null,
    tvMaturityRatingLimit: 'TV-14',
  };
  await page.route('**/api/v1/user/19/settings/maturity', (route) => {
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON()).toEqual({
        movieMaturityRatingLimit: null,
      });
      policy.movieMaturityRatingLimit = null;
    }
    return route.fulfill({ json: policy });
  });
  await page.goto(testAppPath('/admin/users/19/maturity'));
  await expect(page.getByLabel('Movie Rating Limit')).toHaveValue('PG');
  await page.getByLabel('Movie Rating Limit').selectOption('');
  await page.getByRole('button', { name: 'Save Maturity Limits' }).click();
  await expect(page.getByText('Maturity limits saved.')).toBeVisible();
  await expect(page.getByLabel('Movie Rating Limit')).toHaveValue('');
  await expect(page.getByLabel('Series Rating Limit')).toHaveValue('TV-14');
  await expect(
    page.getByRole('button', { name: 'Save Maturity Limits' })
  ).toBeDisabled();
});

test('Users delegates only held permissions and preserves high permission bits', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/user/8/settings/main', (route) =>
    route.fulfill({ json: { locale: 'fr' } })
  );
  const requestMusic = 4294967296;
  const target = {
    id: 19,
    displayName: 'Viewer',
    permissions: 32,
    requestServices: ['sonarr:3'],
    contentRestricted: null as boolean | null,
  };
  await page.route('**/api/v1/service/radarr', (route) =>
    route.fulfill({
      json: [
        {
          id: 4,
          name: 'Movies West',
          isDefault: false,
          requestButtonLabel: 'West',
        },
      ],
    })
  );
  await page.route('**/api/v1/service/sonarr', (route) =>
    route.fulfill({
      json: [{ id: 3, name: 'Default Series', isDefault: true }],
    })
  );
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: {
        id: 8,
        displayName: 'Manager',
        permissions: 8 + 32 + requestMusic,
      },
    })
  );
  await page.route(/\/api\/v1\/user\?/, (route) =>
    route.fulfill({ json: { pageInfo: { pages: 1 }, results: [target] } })
  );
  await page.route('**/api/v1/user/19/settings/permissions', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      expect(body).toEqual(
        target.permissions === 32
          ? { permissions: 32 + requestMusic }
          : {
              permissions: 32 + requestMusic,
              requestServices: ['radarr:4', 'sonarr:3'],
              contentRestricted: true,
            }
      );
      Object.assign(target, body);
    }
    return route.fulfill({ json: target });
  });
  await page.goto(testAppPath('/admin/users'));
  await page.getByRole('link', { name: 'Gérer Viewer' }).click();
  await page
    .getByRole('button', { name: 'Autorisations', exact: true })
    .click();
  const settingsPermission = page.getByRole('checkbox', {
    name: 'Gérer les paramètres',
    exact: true,
  });
  await expect(settingsPermission).toBeDisabled();
  await settingsPermission.scrollIntoViewIfNeeded();
  if (process.env.LUMEN_VISUAL_CAPTURE_DIR)
    await page.screenshot({
      path: `${process.env.LUMEN_VISUAL_CAPTURE_DIR}/managed-permissions-fr-${page.viewportSize()?.width}.png`,
    });
  expect(
    await page.locator('body').evaluate((body) => {
      const root = document.documentElement;
      return Math.max(body.scrollWidth, root.scrollWidth) <= root.clientWidth;
    })
  ).toBe(true);
  const music = page.getByRole('checkbox', {
    name: 'Demander de la musique',
    exact: true,
  });
  await music.check();
  await page
    .getByRole('button', { name: 'Enregistrer les autorisations', exact: true })
    .click();
  expect(target.permissions).toBe(32);
  const confirmation = page.getByRole('alertdialog');
  await expect(confirmation).toContainText(
    'Enregistrer les autorisations de Viewer\u00a0?'
  );
  await expect(confirmation).toContainText(
    'Les nouvelles autorisations prennent effet immédiatement.'
  );
  await confirmation
    .getByRole('button', { name: 'Enregistrer les autorisations' })
    .click();
  await expect(page.getByText('Autorisations enregistrées.')).toBeVisible();
  await expect(music).toBeChecked();
  expect(target.permissions).toBe(32 + requestMusic);
  const west = page.getByRole('checkbox', {
    name: 'West (Movies West)',
    exact: true,
  });
  await west.check();
  await page.getByLabel('Limite d’âge').selectOption('restricted');
  await page
    .getByRole('button', { name: 'Enregistrer les autorisations', exact: true })
    .click();
  expect(target.contentRestricted).toBeNull();
  await expect(confirmation).toContainText(
    'Enregistrer les autorisations de Viewer\u00a0?'
  );
  await expect(confirmation).toContainText(
    'Les nouvelles autorisations prennent effet immédiatement.'
  );
  await confirmation
    .getByRole('button', { name: 'Enregistrer les autorisations' })
    .click();
  await expect(page.getByText('Autorisations enregistrées.')).toBeVisible();
  await expect(west).toBeChecked();
  expect(target.requestServices).toEqual(['radarr:4', 'sonarr:3']);
  expect(target.contentRestricted).toBe(true);
});

test('Users localizes the managed-permissions editor in Arabic', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/user/8/settings/main', (route) =>
    route.fulfill({ json: { locale: 'ar' } })
  );
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: { id: 8, displayName: 'Manager', permissions: 8 + 32 },
    })
  );
  await page.route(/\/api\/v1\/user\?/, (route) =>
    route.fulfill({
      json: {
        pageInfo: { pages: 1 },
        results: [{ id: 19, displayName: 'Viewer', permissions: 32 }],
      },
    })
  );
  await page.route('**/api/v1/user/19/settings/permissions', (route) =>
    route.fulfill({ json: { permissions: 32, requestServices: [] } })
  );
  await page.route('**/api/v1/service/radarr', (route) =>
    route.fulfill({
      json: [
        {
          id: 4,
          name: 'Movies West',
          isDefault: false,
          requestButtonLabel: 'West',
        },
      ],
    })
  );
  await page.route('**/api/v1/service/sonarr', (route) =>
    route.fulfill({
      json: [
        {
          id: 3,
          name: 'Series West',
          isDefault: false,
          requestButtonLabel: 'West',
        },
      ],
    })
  );
  await page.goto(testAppPath('/admin/users'));
  await page.getByRole('link', { name: 'إدارة Viewer' }).click();
  await page.getByRole('button', { name: 'الأذونات', exact: true }).click();
  await expect(
    page.getByText('الأذونات الصريحة', { exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'الطلبات', exact: true })
  ).toBeVisible();
  await expect(page.getByLabel('تقييد العمر')).toBeVisible();
  await expect(
    page.getByRole('group', { name: 'وجهات الطلبات' })
  ).toBeVisible();
  const setting = page.getByRole('checkbox', {
    name: 'إدارة الإعدادات',
    exact: true,
  });
  await setting.scrollIntoViewIfNeeded();
  expect(
    await page.locator('body').evaluate((body) => {
      const root = document.documentElement;
      return Math.max(body.scrollWidth, root.scrollWidth) <= root.clientWidth;
    })
  ).toBe(true);
  if (process.env.LUMEN_VISUAL_CAPTURE_DIR)
    await page.screenshot({
      path: `${process.env.LUMEN_VISUAL_CAPTURE_DIR}/managed-permissions-ar-${page.viewportSize()?.width}.png`,
    });
});

test('Users keeps permissions read-only outside delegated access', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/user/8/settings/main', (route) =>
    route.fulfill({ json: { locale: 'fr' } })
  );
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      json: { id: 8, displayName: 'Manager', permissions: 8 },
    })
  );
  await page.route(/\/api\/v1\/user\?/, (route) =>
    route.fulfill({
      json: {
        pageInfo: { pages: 1 },
        results: [{ id: 19, displayName: 'Viewer', permissions: 32 }],
      },
    })
  );
  let saves = 0;
  await page.route('**/api/v1/user/19/settings/permissions', (route) => {
    if (route.request().method() === 'POST') saves += 1;
    return route.fulfill({
      json: { id: 19, displayName: 'Viewer', permissions: 32 },
    });
  });
  await page.goto(testAppPath('/admin/users'));
  await page.getByRole('link', { name: 'Gérer Viewer' }).click();
  await page
    .getByRole('button', { name: 'Autorisations', exact: true })
    .click();
  await expect(
    page.getByText(
      'Ce compte possède des autorisations en dehors de votre accès délégué.'
    )
  ).toBeVisible();
  await expect(
    page.getByRole('checkbox', { name: 'Administrateur', exact: true })
  ).toBeDisabled();
  await expect(
    page.getByRole('button', {
      name: 'Enregistrer les autorisations',
      exact: true,
    })
  ).toBeDisabled();
  expect(saves).toBe(0);
});

test('Users protects administrators and confirms deletion of the selected member', async ({
  page,
}, info) => {
  await fixtures(page);
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ json: { id: 8, displayName: 'Manager', permissions: 8 } })
  );
  const people = [
    { id: 1, displayName: 'Owner', permissions: 2 },
    { id: 2, displayName: 'Second Admin', permissions: 2 },
    { id: 19, displayName: 'Viewer', permissions: 32 },
  ];
  let deleted = false;
  let staleDeleteReadback = true;
  let deleteAttempts = 0;
  await page.route(/\/api\/v1\/user\?/, (route) =>
    route.fulfill({
      json: {
        pageInfo: { pages: 1 },
        results: deleted ? people.slice(0, 2) : people,
      },
    })
  );
  await page.route('**/api/v1/user/19', (route) => {
    if (route.request().method() === 'GET') {
      if (staleDeleteReadback) {
        staleDeleteReadback = false;
        return route.fulfill({ json: people[2] });
      }
      return route.fulfill({ status: 404, json: { message: 'Not found' } });
    }
    expect(route.request().method()).toBe('DELETE');
    deleteAttempts++;
    deleted = true;
    return route.fulfill({ status: 200, json: people[2] });
  });
  await page.goto(testAppPath('/admin/users'));
  await expect(page.getByText('Second Admin')).toBeVisible();
  const remove = page.getByRole('button', { name: 'Delete User', exact: true });
  await page.getByRole('link', { name: 'Manage Second Admin' }).click();
  await expect(remove).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Permissions', exact: true })
  ).toHaveCount(0);
  await page.getByRole('link', { name: 'All Users' }).click();
  await page.getByRole('link', { name: 'Manage Viewer' }).click();
  await expect(remove).toHaveCount(1);
  await remove.click();
  const dialog = page.getByRole('alertdialog', { name: 'Delete Viewer?' });
  if (process.env.LUMEN_CAPTURE_USER_ADMIN) {
    await page.screenshot({
      path: info.outputPath('user-delete-confirmation.png'),
    });
  }
  await dialog.getByRole('button', { name: 'Keep User' }).click();
  expect(deleted).toBe(false);
  await remove.click();
  await dialog.getByRole('button', { name: 'Delete User' }).click();
  await expect(page.getByRole('alert')).toContainText(
    'The server did not confirm removal of this account.'
  );
  if (process.env.LUMEN_CAPTURE_USER_ADMIN) {
    await page.screenshot({
      path: info.outputPath('user-delete-readback-error.png'),
    });
  }
  await dialog.getByRole('button', { name: 'Delete User' }).click();
  await expect(page.getByText('Deleted Viewer.')).toBeVisible();
  await expect(
    page.getByRole('listitem').filter({ hasText: 'Viewer' })
  ).toHaveCount(0);
  expect(deleted).toBe(true);
  expect(deleteAttempts).toBe(2);
});

test('Users imports and syncs selected Emby accounts', async ({ page }) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({ json: { applicationTitle: 'SeerrNG', mediaServerType: 3 } })
  );
  await page.route(/\/api\/v1\/user\?/, (route) =>
    route.fulfill({ json: { pageInfo: { pages: 0 }, results: [] } })
  );
  await page.route('**/api/v1/settings/jellyfin/users', (route) =>
    route.fulfill({
      json: [
        { id: 'existing', username: 'Existing Viewer', isImported: true },
        { id: 'new', username: 'New Viewer', isImported: false },
      ],
    })
  );
  let writes = 0;
  await page.route('**/api/v1/user/import-from-jellyfin', (route) => {
    expect(route.request().postDataJSON()).toEqual({
      jellyfinUserIds: ['new', 'existing'],
      syncExisting: true,
    });
    writes++;
    return route.fulfill({ json: { createdUsers: [{}], refreshedUsers: 1 } });
  });
  await page.goto(testAppPath('/admin/users'));
  await page.getByRole('button', { name: 'Import Emby Users' }).click();
  await page.getByRole('checkbox', { name: 'New Viewer' }).check();
  await expect(page.getByText('Existing Viewer')).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Sync Existing Users' }).check();
  await page.getByRole('checkbox', { name: /Existing Viewer/ }).check();
  await page
    .getByRole('button', { name: 'Import Selected Users', exact: true })
    .click();
  expect(writes).toBe(0);
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Import Selected Users' })
    .click();
  await expect(page.getByText('Imported 1, refreshed 1.')).toBeVisible();
  expect(writes).toBe(1);
});

test('Users sends exact Plex selections and confirms the all-account sync', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({ json: { applicationTitle: 'SeerrNG', mediaServerType: 1 } })
  );
  await page.route(/\/api\/v1\/user\?/, (route) =>
    route.fulfill({ json: { pageInfo: { pages: 0 }, results: [] } })
  );
  const writes: unknown[] = [];
  await page.route('**/api/v1/settings/plex/users', (route) =>
    route.fulfill({
      json: writes.length
        ? []
        : [
            { id: '42', title: 'Plex Friend', username: 'friend' },
            { id: '43', username: 'other' },
          ],
    })
  );
  await page.route('**/api/v1/user/import-from-plex', (route) => {
    writes.push(route.request().postDataJSON());
    return route.fulfill({
      json:
        writes.length === 1
          ? { createdUsers: [{}], refreshedUsers: 0 }
          : { createdUsers: [], refreshedUsers: 1 },
    });
  });
  await page.goto(testAppPath('/admin/users'));
  await page.getByRole('button', { name: 'Import Plex Users' }).click();
  await page.getByRole('checkbox', { name: 'Plex Friend' }).check();
  await page
    .getByRole('button', { name: 'Import Selected Users', exact: true })
    .click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Import Selected Users' })
    .click();
  await expect(page.getByText('Imported 1, refreshed 0.')).toBeVisible();
  await page
    .getByRole('button', { name: 'Sync Existing Users', exact: true })
    .click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('import any newly eligible Plex users');
  expect(writes).toEqual([{ plexIds: ['42'] }]);
  await dialog.getByRole('button', { name: 'Sync Existing Users' }).click();
  await expect(page.getByText('Imported 0, refreshed 1.')).toBeVisible();
  expect(writes).toEqual([{ plexIds: ['42'] }, { plexIds: [] }]);
});

test('Users edits a username without writing other profile settings', async ({
  page,
}) => {
  await fixtures(page);
  let username = 'Existing Viewer';
  await page.route(/\/api\/v1\/user\?/, (route) =>
    route.fulfill({
      json: {
        pageInfo: { pages: 1 },
        results: [{ id: 19, displayName: username, permissions: 32 }],
      },
    })
  );
  await page.route('**/api/v1/user/19/settings/main', (route) => {
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON()).toEqual({
        username: 'Renamed Viewer',
      });
      username = 'Renamed Viewer';
    }
    return route.fulfill({ json: { username } });
  });
  await page.goto(testAppPath('/admin/users'));
  await page.getByRole('link', { name: 'Manage Existing Viewer' }).click();
  await page.getByRole('button', { name: 'Edit Profile' }).click();
  await expect(page.getByLabel('Username')).toHaveValue('Existing Viewer');
  await page.getByLabel('Username').fill(' Renamed Viewer ');
  await page.getByRole('button', { name: 'Save Profile' }).click();
  await expect(page.getByText('Profile saved.')).toBeVisible();
  await expect(page.getByText('Renamed Viewer', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Username')).toHaveValue('Renamed Viewer');
});

test('Users keep profile edits when saved readback fails', async ({ page }) => {
  await fixtures(page);
  await page.route(/\/api\/v1\/user\?/, (route) =>
    route.fulfill({
      json: {
        pageInfo: { pages: 1 },
        results: [{ id: 19, displayName: 'Existing Viewer', permissions: 32 }],
      },
    })
  );
  let saves = 0;
  let persistedUsername = 'Existing Viewer';
  let failReadbackOnce = false;
  await page.route('**/api/v1/user/19/settings/main', (route) => {
    if (route.request().method() !== 'POST') {
      if (failReadbackOnce) {
        failReadbackOnce = false;
        return route.fulfill({
          status: 503,
          json: { message: 'Temporary failure' },
        });
      }
      return route.fulfill({ json: { username: persistedUsername } });
    }
    expect(route.request().postDataJSON()).toEqual({
      username: 'Renamed Viewer',
    });
    saves++;
    if (saves === 1) failReadbackOnce = true;
    if (saves > 1) persistedUsername = 'Renamed Viewer';
    return route.fulfill({
      json: { username: 'Renamed Viewer' },
    });
  });
  await page.goto(testAppPath('/admin/users'));
  await page.getByRole('link', { name: 'Manage Existing Viewer' }).click();
  await page.getByRole('button', { name: 'Edit Profile' }).click();
  const username = page.getByLabel('Username');
  await username.fill('Renamed Viewer');
  await expect(username).toHaveValue('Renamed Viewer');
  const save = page.getByRole('button', { name: 'Save Profile' });
  await save.click();
  await expect(page.getByRole('alert')).toContainText(
    'The server accepted the change, but Lumen could not confirm the saved state.'
  );
  await expect(username).toHaveValue('Renamed Viewer');
  await expect(page.getByText('Profile saved.')).toHaveCount(0);
  await save.click();
  await expect(page.getByText('Profile saved.')).toBeVisible();
  await expect(username).toHaveValue('Renamed Viewer');
  expect(saves).toBe(2);
});

test('Users edits local email and keeps Plex email provider-managed', async ({
  page,
}) => {
  await fixtures(page);
  let email = 'old@example.test';
  await page.route(/\/api\/v1\/user\?/, (route) =>
    route.fulfill({
      json: {
        pageInfo: { pages: 1 },
        results: [
          {
            id: 19,
            displayName: 'Local Viewer',
            email,
            permissions: 32,
            userType: 2,
          },
          {
            id: 20,
            displayName: 'Plex Viewer',
            email: 'plex@example.test',
            permissions: 32,
            userType: 1,
          },
        ],
      },
    })
  );
  await page.route('**/api/v1/user/19/settings/main', (route) => {
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON()).toEqual({
        email: 'new@example.test',
      });
      email = 'new@example.test';
    }
    return route.fulfill({ json: { username: 'Local Viewer', email } });
  });
  await page.route('**/api/v1/user/20/settings/main', (route) =>
    route.fulfill({
      json: { username: 'Plex Viewer', email: 'plex@example.test' },
    })
  );
  await page.goto(testAppPath('/admin/users'));
  await page.getByRole('link', { name: 'Manage Plex Viewer' }).click();
  const plex = page.getByRole('listitem').filter({ hasText: 'Plex Viewer' });
  await plex.getByRole('button', { name: 'Edit Profile' }).click();
  await expect(plex.getByLabel('Username')).toHaveValue('Plex Viewer');
  await expect(plex.getByLabel('Email', { exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'All Users' }).click();
  await page.getByRole('link', { name: 'Manage Local Viewer' }).click();
  const local = page.getByRole('listitem').filter({ hasText: 'Local Viewer' });
  await local.getByRole('button', { name: 'Edit Profile' }).click();
  await local.getByLabel('Email', { exact: true }).fill('new@example.test');
  await local.getByRole('button', { name: 'Save Profile' }).click();
  await expect(local.getByText('Profile saved.')).toBeVisible();
  await expect(
    local.getByText('new@example.test', { exact: true })
  ).toBeVisible();
});

test('Users confirms a managed local password and clears the form after saving', async ({
  page,
}) => {
  await fixtures(page);
  await page.route(/\/api\/v1\/user\?/, (route) =>
    route.fulfill({
      json: {
        pageInfo: { pages: 1 },
        results: [
          { id: 19, displayName: 'Viewer', permissions: 32 },
          { id: 20, displayName: 'Admin', permissions: 2 },
        ],
      },
    })
  );
  let saves = 0;
  await page.route('**/api/v1/user/19/settings/password', (route) => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toEqual({
      newPassword: 'fixture-password',
    });
    saves++;
    return route.fulfill({ status: 204 });
  });
  const action = page.getByRole('button', {
    name: 'Set Local Password',
    exact: true,
  });
  await page.goto(testAppPath('/admin/users'));
  await page.getByRole('link', { name: 'Manage Admin' }).click();
  await expect(action).toHaveCount(0);
  await page.getByRole('link', { name: 'All Users' }).click();
  await page.getByRole('link', { name: 'Manage Viewer' }).click();
  await expect(action).toHaveCount(1);
  await action.click();
  const password = page.getByLabel('New Local Password', { exact: true });
  const confirm = page.getByLabel('Confirm New Local Password', {
    exact: true,
  });
  await password.fill('fixture-password');
  await confirm.fill('mismatch-password');
  await page.getByRole('button', { name: 'Save Local Password' }).click();
  await expect(page.getByRole('alert')).toContainText(
    'Enter matching passwords'
  );
  expect(saves).toBe(0);
  await confirm.fill('fixture-password');
  await page.getByRole('button', { name: 'Save Local Password' }).click();
  await expect(page.getByText('Local password saved.')).toBeVisible();
  await expect(password).toHaveValue('');
  await expect(confirm).toHaveValue('');
  expect(saves).toBe(1);
});

test('Managed TV access bookmark opens the selected user and the review queue', async ({
  page,
}) => {
  await fixtures(page);
  await page.route(/\/api\/v1\/user\?/, (route) => {
    expect(new URL(route.request().url()).searchParams.get('includeIds')).toBe(
      '19'
    );
    return route.fulfill({
      json: {
        pageInfo: { pages: 1 },
        results: [{ id: 19, displayName: 'Viewer', permissions: 32 }],
      },
    });
  });
  await page.route('**/api/v1/user/19/settings/tv-season-watch-gate', (route) =>
    route.fulfill({
      json: { status: 'pending', globallyEnabled: false, requestedAt: null },
    })
  );
  await page.goto(testAppPath('/admin/users/19/tv-request-access'));
  await expect(page.getByText('Waiting for approval')).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Review TV Access Requests' })
  ).toHaveAttribute('href', testAppPath('/me/account/tv-requests'));
});

test('Managed Linked Accounts preserves a last sign-in method', async ({
  page,
}) => {
  await fixtures(page);
  await page.route(/\/api\/v1\/user\?/, (route) =>
    route.fulfill({
      json: {
        pageInfo: { pages: 1 },
        results: [{ id: 19, displayName: 'Viewer', permissions: 32 }],
      },
    })
  );
  let accounts = [
    { id: 4, username: 'viewer', provider: { name: 'Provider One' } },
    { id: 8, username: 'viewer', provider: { name: 'Provider Two' } },
  ];
  await page.route('**/api/v1/user/19/settings/linked-accounts', (route) =>
    route.fulfill({ json: accounts })
  );
  await page.route('**/api/v1/user/19/settings/password', (route) =>
    route.fulfill({ json: { hasPassword: false } })
  );
  let unlinkAttempts = 0;
  await page.route('**/api/v1/user/19/settings/linked-accounts/4', (route) => {
    expect(route.request().method()).toBe('DELETE');
    unlinkAttempts += 1;
    if (unlinkAttempts === 1)
      return route.fulfill({
        status: 503,
        json: { message: 'Temporary failure' },
      });
    accounts = accounts.filter((account) => account.id !== 4);
    return route.fulfill({ status: 204 });
  });
  await page.goto(testAppPath('/admin/users/19/linked-accounts'));
  await page.getByRole('button', { name: 'Unlink Provider One' }).click();
  expect(accounts).toHaveLength(2);
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Unlink Account' })
    .click();
  const confirmation = page.getByRole('alertdialog');
  await expect(confirmation.getByRole('alert')).toBeVisible();
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole('button', { name: 'Unlink Account' }).click();
  await expect(page.getByText('Account unlinked.')).toBeVisible();
  await expect(confirmation).toHaveCount(0);
  await expect(page.getByText('Provider Two', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Unlink Provider Two' })
  ).toHaveCount(0);
  expect(unlinkAttempts).toBe(2);
});

test('Managed notifications save for the selected user without touching browser devices', async ({
  page,
}) => {
  await fixtures(page);
  await page.route(/\/api\/v1\/user\?/, (route) =>
    route.fulfill({
      json: {
        pageInfo: { pages: 1 },
        results: [{ id: 19, displayName: 'Viewer', permissions: 32 }],
      },
    })
  );
  let mask = 0;
  await page.route('**/api/v1/user/19/settings/notifications', (route) => {
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON()).toEqual({
        notificationTypes: { email: 4 },
      });
      mask = 4;
    }
    return route.fulfill({
      json: {
        emailEnabled: true,
        webPushEnabled: true,
        notificationTypes: { email: mask, webpush: 0 },
      },
    });
  });
  let deviceReads = 0;
  await page.route('**/api/v1/user/19/pushSubscriptions', (route) => {
    deviceReads++;
    return route.fulfill({ json: [] });
  });
  await page.addInitScript(() => {
    const originalScroll = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (options) {
      if (this.id.startsWith('notification-')) {
        this.setAttribute('data-bookmark-target', 'true');
      }
      originalScroll.call(this, options);
    };
  });
  await page.goto(
    testAppPath('/admin/users/19/notifications#notification-webpush')
  );
  await expect(page.locator('#notification-webpush')).toHaveAttribute(
    'data-bookmark-target',
    'true'
  );
  await page
    .getByRole('checkbox', { name: 'Request approved', exact: true })
    .first()
    .check();
  await page.getByRole('button', { name: 'Save Email Preferences' }).click();
  await expect(
    page.getByText('Email notification settings saved successfully!')
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Manage Devices' })
  ).toHaveCount(0);
  expect(deviceReads).toBe(0);
});

test('administrators create and revoke a one-time Lumen sign-in link for a selected user', async ({
  page,
}, info) => {
  await fixtures(page);
  await page.route(/\/api\/v1\/user\?/, (route) =>
    route.fulfill({
      json: {
        pageInfo: { pages: 1 },
        results: [{ id: 19, displayName: 'Viewer', permissions: 32 }],
      },
    })
  );
  let link: { id: number; status: string; expiresAt: string } | undefined;
  const token = 'A'.repeat(43);
  await page.route('**/api/v1/settings/login-links?userId=19', (route) =>
    route.fulfill({ json: link ? [link] : [] })
  );
  await page.route('**/api/v1/settings/login-links', (route) => {
    expect(route.request().postDataJSON()).toEqual({ userId: 19 });
    link = { id: 42, status: 'active', expiresAt: '2027-03-01T12:30:00Z' };
    return route.fulfill({ status: 201, json: { ...link, token } });
  });
  await page.route('**/api/v1/settings/login-links/42/revoke', (route) => {
    expect(route.request().method()).toBe('POST');
    link = { id: 42, status: 'revoked', expiresAt: '2027-03-01T12:30:00Z' };
    return route.fulfill({ json: link });
  });

  await page.goto(testAppPath('/admin/users/19'));
  await page
    .getByRole('button', { name: 'Sign-in Links', exact: true })
    .click();
  await expect(page.getByText('No sign-in links yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Create Sign-in Link' }).click();
  await expect(page.getByLabel('New sign-in link')).toHaveValue(
    `${new URL(page.url()).origin}${testAppPath('/')}#loginToken=${token}`
  );
  await expect(page.getByRole('button', { name: 'Revoke Link' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('managed-login-link.png') });
  await page.getByRole('button', { name: 'Revoke Link' }).click();
  await expect(
    page.getByText('Sign-in link revoked.', { exact: true })
  ).toBeVisible();
  await expect(page.getByLabel('New sign-in link')).toHaveCount(0);
  await expect(page.getByText('Revoked', { exact: true })).toBeVisible();
});

test('Spotify credentials retain a saved secret on ID changes and allow explicit removal', async ({
  page,
}, info) => {
  await fixtures(page);
  const saved = {
    applicationTitle: 'SeerrNG',
    applicationUrl: 'https://seerr.example.test',
    spotifyClientId: 'previous-client',
    spotifyClientSecret: '********',
  };
  const writes: unknown[] = [];
  await page.route('**/api/v1/settings/main', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      writes.push(body);
      if (writes.length === 1)
        return route.fulfill({
          status: 503,
          json: { message: 'Temporary Spotify settings error.' },
        });
      Object.assign(saved, body);
    }
    return route.fulfill({ json: saved });
  });
  await page.goto(testAppPath('/admin/general#spotifyClientId'));
  const id = page.getByLabel('Spotify Client ID', { exact: true });
  const secret = page.getByRole('textbox', {
    name: 'Spotify Client Secret',
    exact: true,
  });
  const save = page.getByRole('button', { name: 'Save Spotify Credentials' });
  await expect(secret).toHaveValue('');
  await id.fill('replacement-client');
  await save.click();
  await expect(
    page.getByText('Temporary Spotify settings error.')
  ).toBeVisible();
  await expect(id).toHaveValue('replacement-client');
  await save.click();
  await expect(page.getByText('Spotify credentials saved.')).toBeVisible();
  expect(writes).toEqual([
    { spotifyClientId: 'replacement-client' },
    { spotifyClientId: 'replacement-client' },
  ]);
  await save.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('spotify-credentials.png') });
  await page.getByLabel('Remove saved Spotify secret').check();
  await save.click();
  await expect(page.getByLabel('Remove saved Spotify secret')).toHaveCount(0);
  expect(writes.at(-1)).toEqual({ spotifyClientSecret: '' });
});

test('application API key is masked and regeneration requires confirmation', async ({
  page,
}, info) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/main', (route) =>
    route.fulfill({
      json: { applicationTitle: 'SeerrNG', apiKey: 'fixture-original-key' },
    })
  );
  let rotations = 0;
  await page.route('**/api/v1/settings/main/regenerate', (route) => {
    expect(route.request().method()).toBe('POST');
    rotations++;
    return route.fulfill({ json: { apiKey: 'fixture-replacement-key' } });
  });

  await page.goto(testAppPath('/admin/general#apiKey'));
  const input = page.getByLabel('API Key', { exact: true });
  await expect(input).toHaveValue('••••••••••••••••');
  const regenerate = page.getByRole('button', { name: 'Regenerate Key' });
  await regenerate.click();
  const confirmation = page.getByRole('alertdialog');
  await confirmation.getByRole('button', { name: 'Keep Current Key' }).click();
  expect(rotations).toBe(0);
  await page.getByRole('button', { name: 'Reveal Key' }).click();
  await expect(input).toHaveValue('fixture-original-key');
  await regenerate.click();
  await confirmation.getByRole('button', { name: 'Regenerate Key' }).click();
  await expect(input).toHaveValue('••••••••••••••••');
  await expect(
    page.getByText('Application API key regenerated.')
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath('application-api-key.png') });
  await page.getByRole('button', { name: 'Reveal Key' }).click();
  await expect(input).toHaveValue('fixture-replacement-key');
  expect(rotations).toBe(1);
});

test('General Settings shortcuts scroll to their controls after settings load', async ({
  page,
}, info) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/main', (route) =>
    route.fulfill({
      json: {
        applicationTitle: 'SeerrNG',
        apiKey: 'fixture-masked-key',
        spotifyClientId: 'fixture-client',
      },
    })
  );
  for (const [pagePath, anchor, label, query, result] of [
    ['/admin/requests', 'enable4k', 'Enable 4K', 'uhd', '4K Requests'],
    [
      '/admin/general',
      'spotifyClientId',
      'Spotify Client ID',
      'spotify client id',
      'Spotify Playlist Import',
    ],
    ['/admin/general', 'apiKey', 'API Key', 'apikey', 'Application API Key'],
  ] as const) {
    await page.goto(testAppPath('/admin'));
    await openPhoneSections(page);
    await page.getByRole('searchbox', { name: 'Search Settings' }).fill(query);
    await page.getByRole('link', { name: `Open ${result}` }).click();
    await expect(page).toHaveURL(`${testAppPath(pagePath)}#${anchor}`);
    const control = page.getByLabel(label, { exact: true });
    await expect(control).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath(`settings-${anchor}.png`) });
  }
});

test('Library Path Mappings retains rejected edits and uses the server-normalized mappings', async ({
  page,
}, info) => {
  await fixtures(page);
  const writes: unknown[] = [];
  const mapping = {
    serviceType: 'radarr',
    serviceId: 1,
    remoteRoot: '/movies',
    localRoot: '/mnt/media/movies',
  };
  await page.route('**/api/v1/settings/main', (route) => {
    if (route.request().method() === 'GET')
      return route.fulfill({
        json: { applicationTitle: 'SeerrNG', downloadPathMappings: [] },
      });
    const body = route.request().postDataJSON();
    writes.push(body);
    if (writes.length === 1)
      return route.fulfill({
        status: 400,
        json: { message: 'The selected library path is invalid.' },
      });
    return route.fulfill({ json: { downloadPathMappings: [mapping] } });
  });

  await page.goto(testAppPath('/admin/general'));
  await openPhoneSections(page);
  const editor = page.getByLabel('Library Path Mappings', { exact: true });
  const save = page.getByRole('button', { name: 'Save Library Path Mappings' });
  await editor.fill('{');
  await save.click();
  await expect(page.getByRole('alert')).toContainText(
    'Enter a JSON array with at most 100 path mappings.'
  );
  expect(writes).toHaveLength(0);

  const draft = [{ ...mapping, remoteRoot: '/movies/' }];
  await editor.fill(JSON.stringify(draft));
  await save.click();
  await expect(
    page.getByText('The selected library path is invalid.')
  ).toBeVisible();
  await expect(editor).toHaveValue(JSON.stringify(draft));
  await save.click();
  await expect(page.getByText('Library path mappings saved.')).toBeVisible();
  await expect(editor).toHaveValue(JSON.stringify([mapping], null, 2));
  await expect(save).toBeDisabled();
  expect(writes).toEqual([
    { downloadPathMappings: draft },
    { downloadPathMappings: draft },
  ]);
  await page.screenshot({
    path: info.outputPath('download-path-mappings.png'),
  });
});

test('Metadata Credentials preserves untouched credentials and retries replacements', async ({
  page,
}, info) => {
  await fixtures(page);
  const saved = {
    comicVineApiKey: '********',
    metronToken: '********',
    googleBooksApiKey: '',
    youtubeApiKey: '********',
  };
  const writes: unknown[] = [];
  await page.route('**/api/v1/settings/main', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      writes.push(body);
      if (writes.length === 1)
        return route.fulfill({
          status: 503,
          json: { message: 'Metadata settings are temporarily unavailable.' },
        });
      if (body.comicVineApiKey) saved.comicVineApiKey = '********';
      if (body.metronToken === '') saved.metronToken = '';
    }
    return route.fulfill({ json: saved });
  });
  await page.goto(testAppPath('/admin/metadata'));
  await openPhoneSections(page);
  const comicVine = page.getByLabel('ComicVine API Key', { exact: true });
  const metron = page.getByLabel('Metron API Token', { exact: true });
  const youtube = page.getByLabel('YouTube Data API Key', { exact: true });
  const save = page.getByRole('button', { name: 'Save Metadata Credentials' });
  await expect(comicVine).toHaveValue('');
  await expect(metron).toHaveValue('');
  await expect(youtube).toHaveValue('');
  await comicVine.fill('fixture-new-key');
  await page.getByLabel('Remove saved Metron API Token').check();
  await save.click();
  await expect(
    page.getByText('Metadata settings are temporarily unavailable.')
  ).toBeVisible();
  await expect(comicVine).toHaveValue('fixture-new-key');
  await expect(page.getByLabel('Remove saved Metron API Token')).toBeChecked();
  await save.click();
  await expect(page.getByText('Metadata credentials saved.')).toBeVisible();
  await expect(comicVine).toHaveValue('');
  await expect(page.getByLabel('Remove saved Metron API Token')).toHaveCount(0);
  await expect(
    page.getByLabel('Remove saved YouTube Data API Key')
  ).toBeVisible();
  expect(writes).toEqual([
    { comicVineApiKey: 'fixture-new-key', metronToken: '' },
    { comicVineApiKey: 'fixture-new-key', metronToken: '' },
  ]);
  await page.screenshot({ path: info.outputPath('metadata-credentials.png') });
});

test('Discovery region settings preserve legacy values and retry only changed fields', async ({
  page,
}, info) => {
  await fixtures(page);
  await page.route('**/api/v1/regions', (route) =>
    route.fulfill({
      json: [
        { iso_3166_1: 'CA', english_name: 'Canada' },
        { iso_3166_1: 'US', english_name: 'United States' },
      ],
    })
  );
  await page.route('**/api/v1/languages', (route) =>
    route.fulfill({
      json: [
        { iso_639_1: 'en', english_name: 'English' },
        { iso_639_1: 'fr', english_name: 'French' },
      ],
    })
  );
  const saved = {
    discoverRegion: 'ZZ',
    streamingRegion: 'US',
    originalLanguage: 'en',
  };
  const writes: unknown[] = [];
  let staleReadbackOnce = true;
  await page.route('**/api/v1/settings/main', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      writes.push(body);
      if (writes.length === 1)
        return route.fulfill({
          status: 503,
          json: { message: 'Could not save regions.' },
        });
      if (staleReadbackOnce) {
        staleReadbackOnce = false;
        return route.fulfill({ json: { ...saved, ...body } });
      }
      Object.assign(saved, body);
    }
    return route.fulfill({ json: saved });
  });
  await page.goto(testAppPath('/admin/discovery'));
  await openPhoneSections(page);
  const discover = page.getByLabel('Discover Region', { exact: true });
  const streaming = page.getByLabel('Streaming Region', { exact: true });
  const language = page.getByLabel('Original Language', { exact: true });
  const save = page.getByRole('button', {
    name: 'Save Discovery Region Settings',
  });
  const includeAdult = page.getByRole('checkbox', {
    name: 'Include Adult Content in TMDB Search and Discovery',
  });
  // adult content has one home, Age Rating (settings overhaul step 3b), so the
  // region save never carries it
  await expect(discover).toHaveValue('ZZ');
  await expect(includeAdult).toHaveCount(0);
  await discover.selectOption('CA');
  await discover.selectOption('ZZ');
  await expect(save).toBeDisabled();
  await streaming.selectOption('CA');
  await language.selectOption('fr');
  await page.getByLabel('Hide Requested Titles', { exact: true }).check();
  await save.click();
  await expect(page.getByText('Could not save regions.')).toBeVisible();
  await expect(streaming).toHaveValue('CA');
  await expect(language).toHaveValue('fr');
  await save.click();
  await expect(
    page.getByText('Could not confirm the saved discovery settings.')
  ).toBeVisible();
  await expect(streaming).toHaveValue('CA');
  await expect(language).toHaveValue('fr');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(
    page.getByText('Discovery region settings saved.')
  ).toBeVisible();
  expect(writes).toEqual([
    {
      streamingRegion: 'CA',
      originalLanguage: 'fr',
      hideRequested: true,
    },
    {
      streamingRegion: 'CA',
      originalLanguage: 'fr',
      hideRequested: true,
    },
    {
      streamingRegion: 'CA',
      originalLanguage: 'fr',
      hideRequested: true,
    },
  ]);
  await page.reload();
  await openPhoneSections(page);
  await expect(streaming).toHaveValue('CA');
  await expect(includeAdult).toHaveCount(0);
  await page.goto(testAppPath('/admin/age-rating'));
  await expect(includeAdult).not.toBeChecked();
  await page.screenshot({
    path: info.outputPath('discovery-region-settings.png'),
  });
});

test('Discover and Movies apply visibility defaults while the library view still shows owned titles', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: { hideAvailable: true, hideRequested: true, hideBlocklisted: true },
    })
  );
  const titles = [
    { ...movie, id: 101, title: 'Owned fixture', mediaInfo: { status: 5 } },
    {
      ...movie,
      id: 102,
      title: 'Requested fixture',
      mediaInfo: { hasActiveRequest: true },
    },
    { ...movie, id: 103, title: 'Blocked fixture', mediaInfo: { status: 6 } },
    { ...movie, id: 104, title: 'Visible fixture', mediaInfo: undefined },
  ];
  await page.route(
    /\/api\/v1\/discover\/(movies|trending)(?:\?|$)/,
    (route) => {
      const library = new URL(route.request().url()).searchParams.has(
        'availability'
      );
      return route.fulfill({
        json: paged(library ? titles.slice(0, 1) : titles),
      });
    }
  );
  await page.goto(testAppPath('./'));
  const rail = page.getByRole('heading', {
    name: 'Popular Movies',
    exact: true,
  });
  await expect(rail).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Visible fixture' }).first()
  ).toBeVisible();
  for (const title of [
    'Owned fixture',
    'Requested fixture',
    'Blocked fixture',
  ]) {
    await expect(page.getByRole('link', { name: title })).toHaveCount(0);
  }
  await page.goto(testAppPath('./movies'));
  await expect(
    page.getByRole('link', { name: 'Visible fixture' })
  ).toBeVisible();
  for (const title of [
    'Owned fixture',
    'Requested fixture',
    'Blocked fixture',
  ]) {
    await expect(page.getByRole('link', { name: title })).toHaveCount(0);
  }
  await page.getByRole('button', { name: /^On / }).click();
  await expect(page.getByRole('link', { name: 'Owned fixture' })).toBeVisible();
  const librarySearch = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname === '/api/v1/discover/movies' &&
      url.searchParams.get('availability') === 'hd' &&
      url.searchParams.get('search') === 'fixture'
    );
  });
  await openMoreFilters(page);
  await page
    .getByRole('searchbox', { name: 'Title', exact: true })
    .fill('fixture');
  await page.getByRole('button', { name: 'Apply Filters' }).click();
  await librarySearch;
  await expect(page.getByRole('link', { name: 'Owned fixture' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Visible fixture' })).toHaveCount(
    0
  );
  const sortedLibrarySearch = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname === '/api/v1/discover/movies' &&
      url.searchParams.get('availability') === 'hd' &&
      url.searchParams.get('search') === 'fixture' &&
      url.searchParams.get('sortBy') === 'original_title.asc'
    );
  });
  await page
    .getByRole('combobox', { name: 'Sort', exact: true })
    .selectOption('original_title.asc');
  await sortedLibrarySearch;
  await expect(page.getByRole('link', { name: 'Owned fixture' })).toBeVisible();
  await closeDiscoveryFilters(page);
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await expect(
    page.getByRole('link', { name: 'Requested fixture' })
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Blocked fixture' })).toHaveCount(
    0
  );
  const seriesSort = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === '/api/v1/discover/tv' &&
      url.searchParams.get('availability') === 'hd' &&
      url.searchParams.get('firstAirDateGte') === '2020-01-01' &&
      url.searchParams.get('sortBy') === 'first_air_date.desc'
    );
  });
  await page.goto(
    testAppPath(
      './series?show=have&sort=first_air_date.desc&firstAirDateGte=2020-01-01'
    )
  );
  await seriesSort;
  const invertedQueries: string[] = [];
  await page.route('**/api/v1/discover/tv?**', (route) => {
    invertedQueries.push(route.request().url());
    return route.fulfill({ json: paged([]) });
  });
  await page.goto(
    testAppPath(
      './series?show=have&firstAirDateGte=2025-12-31&firstAirDateLte=2025-01-01'
    )
  );
  await openMoreFilters(page);
  await expect(
    page.getByRole('alert').filter({ hasText: 'lower bound' })
  ).toBeVisible();
  await expect(page.getByText('Nothing here', { exact: true })).toHaveCount(0);
  expect(invertedQueries).toEqual([]);
  await page.goto(testAppPath('./series?show=have&firstAirDateGte=2025-02-29'));
  await openMoreFilters(page);
  await expect(
    page.getByRole('alert').filter({ hasText: 'invalid date' })
  ).toBeVisible();
  expect(invertedQueries).toEqual([]);
  await page.getByRole('button', { name: 'Apply Filters' }).click();
  await expectAppUrl(page, /series\?show=have$/);
  await expect.poll(() => invertedQueries.length).toBe(1);
});

test('Trending and Coming Soon apply discovery visibility and keep later pages reachable', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({ json: { hideRequested: true } })
  );
  const seen: string[] = [];
  await page.route(
    /\/api\/v1\/discover\/(trending|movies\/upcoming)\?/,
    (route) => {
      const url = new URL(route.request().url());
      const number = Number(url.searchParams.get('page'));
      seen.push(`${url.pathname}:${number}`);
      return route.fulfill({
        json: {
          page: number,
          totalPages: 2,
          totalResults: 2,
          results: [
            number === 1
              ? {
                  ...movie,
                  title: 'Requested fixture',
                  releaseDate: '2099-01-01',
                  mediaInfo: { hasActiveRequest: true },
                }
              : {
                  ...movie,
                  id: movie.id + 1,
                  title: 'Later fixture',
                  releaseDate: '2099-01-02',
                },
          ],
        },
      });
    }
  );
  for (const [path, button] of [
    ['/trending?mediaType=movie', 'Show more trending titles'],
    ['/soon?media=movie', 'Show more upcoming movies'],
  ] as const) {
    await page.goto(testAppPath(path));
    const more = page.getByRole('button', { name: button });
    await expect(more).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Requested fixture' })
    ).toHaveCount(0);
    await expect(page.getByText('No upcoming titles found.')).toHaveCount(0);
    await more.click();
    await expect(
      page.getByRole('link', { name: 'Later fixture' })
    ).toBeVisible();
  }
  expect(seen).toEqual([
    '/api/v1/discover/trending:1',
    '/api/v1/discover/trending:2',
    '/api/v1/discover/movies/upcoming:1',
    '/api/v1/discover/movies/upcoming:2',
  ]);
});

test('Coming Soon retries a mismatched page without dropping loaded titles', async ({
  page,
}) => {
  await fixtures(page);
  const reads: number[] = [];
  await page.route('**/api/v1/discover/movies/upcoming?page=*', (route) => {
    const page = Number(
      new URL(route.request().url()).searchParams.get('page')
    );
    const returnedPage = page === 2 && !reads.includes(2) ? 1 : page;
    reads.push(page);
    return route.fulfill({
      json: {
        page: returnedPage,
        totalPages: 2,
        totalResults: 2,
        results: [
          {
            ...movie,
            id: movie.id + returnedPage,
            title: `Upcoming Page ${returnedPage}`,
          },
        ],
      },
    });
  });
  await page.goto(testAppPath('/soon?media=movie'));
  const first = page.getByRole('link', { name: 'Upcoming Page 1' });
  const second = page.getByRole('link', { name: 'Upcoming Page 2' });
  const more = page.getByRole('button', { name: 'Show more upcoming movies' });
  await expect(first).toBeVisible();
  await more.click();
  await expect(
    page.getByText('The server returned a different page. Try again.')
  ).toBeVisible();
  await expect(first).toBeVisible();
  await expect(second).toHaveCount(0);
  expect(reads).toEqual([1, 2]);
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(second).toBeVisible();
  await expect(first).toHaveCount(1);
  await expect(more).toHaveCount(0);
  expect(reads).toEqual([1, 2, 2]);
});

test('Streaming Request Policy preserves edits across a failed save', async ({
  page,
}, info) => {
  await fixtures(page);
  let policy = {
    enabled: false,
    condition: 'available',
    action: 'reject',
    rejectionMessage: '',
    allowUserOverride: false,
  };
  const writes: unknown[] = [];
  await page.route('**/api/v1/settings/main', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      writes.push(body);
      if (writes.length === 1)
        return route.fulfill({
          status: 503,
          json: { message: 'Policy settings temporarily unavailable.' },
        });
      policy = body.streamingRequestPolicy;
    }
    return route.fulfill({ json: { streamingRequestPolicy: policy } });
  });

  // the policy has one home, Request Rules & Defaults (settings overhaul step 3b)
  await page.goto(testAppPath('/admin/requests'));
  const enable = page.getByLabel('Enable Streaming Request Policy');
  await expect(enable).not.toBeChecked();
  await enable.check();
  const condition = page.getByLabel('When the title is');
  await condition.selectOption('unavailable');
  await page.getByLabel('Allow per-user overrides').check();
  await page.getByLabel('Rejection message').fill('Review your subscriptions.');
  const save = page.getByRole('button', {
    name: 'Save Streaming Request Policy',
  });
  await save.click();
  await expect(
    page.getByText('Policy settings temporarily unavailable.')
  ).toBeVisible();
  await expect(condition).toHaveValue('unavailable');
  await expect(page.getByLabel('Rejection message')).toHaveValue(
    'Review your subscriptions.'
  );
  await save.click();
  await expect(page.getByText('Streaming request policy saved.')).toBeVisible();
  expect(writes).toEqual([
    { streamingRequestPolicy: policy },
    { streamingRequestPolicy: policy },
  ]);
  expect(policy).toEqual({
    enabled: true,
    condition: 'unavailable',
    action: 'reject',
    rejectionMessage: 'Review your subscriptions.',
    allowUserOverride: true,
  });
  await expect(save).toBeDisabled();
  await page.screenshot({
    path: info.outputPath('streaming-request-policy.png'),
  });
});

test('movie and series details use separate account regions for providers and ratings', async ({
  page,
}, info) => {
  await fixtures(page);
  const watchProviders = [
    { iso_3166_1: 'US', flatrate: [{ id: 3, name: 'US Stream' }] },
    { iso_3166_1: 'CA', flatrate: [{ id: 7, name: 'Canada Stream' }] },
  ];
  await page.route('**/api/v1/user/*/settings/main', (route) =>
    route.fulfill({ json: { streamingRegion: 'CA', discoverRegion: 'GB' } })
  );
  await page.route('**/api/v1/movie/101', (route) =>
    route.fulfill({
      json: {
        ...movie,
        originalLanguage: 'fr',
        status: 'Released',
        budget: 1_000_000,
        revenue: 4_500_000,
        genres: [],
        watchProviders,
        releases: {
          results: [
            {
              iso_3166_1: 'US',
              release_dates: [
                {
                  certification: 'PG-13',
                  type: 3,
                  release_date: '2020-05-01T00:00:00Z',
                },
              ],
            },
            {
              iso_3166_1: 'GB',
              release_dates: [
                {
                  certification: '12A',
                  type: 3,
                  release_date: '2020-05-08T00:00:00Z',
                },
                {
                  certification: '',
                  type: 4,
                  release_date: '2020-06-01T00:00:00Z',
                },
                {
                  certification: '',
                  type: 1,
                  release_date: '2020-04-22T00:00:00Z',
                },
              ],
            },
          ],
        },
      },
    })
  );
  await page.route('**/api/v1/tv/202', (route) =>
    route.fulfill({
      json: {
        id: 202,
        name: 'Series Fixture',
        originalLanguage: 'fr',
        genres: [],
        seasons: [],
        watchProviders,
        contentRatings: {
          results: [
            { iso_3166_1: 'US', rating: 'TV-MA' },
            { iso_3166_1: 'GB', rating: '15' },
          ],
        },
      },
    })
  );
  for (const [path, rating, wrongRating, capture] of [
    ['/movie/101', '12A', 'PG-13', 'movie'],
    ['/tv/202', '15', 'TV-MA', 'series'],
  ]) {
    await page.goto(testAppPath(path));
    if (foldedDetails(page))
      await page
        .locator('summary')
        .getByText('Details', { exact: true })
        .click();
    await expect(
      page.getByText('Streaming Providers', { exact: true })
    ).toBeVisible();
    await expect(
      page.getByText('Canada Stream', { exact: true })
    ).toBeVisible();
    await expect(page.getByText('US Stream', { exact: true })).toHaveCount(0);
    await expect(page.locator('.cert')).toHaveText(rating);
    await expect(
      page.getByRole('link', { name: 'French', exact: true })
    ).toHaveAttribute(
      'href',
      testAppPath(
        capture === 'movie' ? '/movies?language=fr' : '/series?language=fr'
      )
    );
    if (capture === 'movie') {
      await expect(page.getByText('$1,000,000', { exact: true })).toBeVisible();
      await expect(page.getByText('$4,500,000', { exact: true })).toBeVisible();
      await expect(page.getByText('Theatrical · May 8, 2020')).toBeVisible();
      await expect(page.getByText('Digital · Jun 1, 2020')).toBeVisible();
      await expect(page.getByText('Theatrical · May 1, 2020')).toHaveCount(0);
      await expect(page.getByText(/Apr 22, 2020/)).toHaveCount(0);
    }
    await expect(page.getByText(wrongRating, { exact: true })).toHaveCount(0);
    await page.screenshot({
      path: info.outputPath(capture + '-regional-details.png'),
    });
  }
});

test('discovery sort displays Classic bookmark orders and sends changes to the catalog', async ({
  page,
}) => {
  await fixtures(page);
  for (const [route, apiPath, initial, next] of [
    ['/movies', '/discover/movies', 'original_title.asc', 'release_date.asc'],
    ['/series', '/discover/tv', 'original_name.asc', 'first_air_date.asc'],
  ]) {
    await page.goto(
      testAppPath(`${route}?nativeFilters=1&sortBy=${initial}&language=fr`)
    );
    await openDiscoveryFilters(page);
    const sort = page.getByRole('combobox', { name: 'Sort', exact: true });
    await expect(sort).toHaveValue(initial);
    const request = page.waitForRequest((item) => {
      const url = new URL(item.url());
      return (
        url.pathname === '/api/v1' + apiPath &&
        url.searchParams.get('sortBy') === next &&
        url.searchParams.get('language') === 'fr'
      );
    });
    await sort.selectOption(next);
    await request;
    await page.reload();
    await openDiscoveryFilters(page);
    await expect(sort).toHaveValue(next);
  }
});

test('discovery content ratings preserve Classic filters and apply exact ratings', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto(
    testAppPath(
      '/movies?nativeFilters=1&certificationGte=PG&certificationLte=R&certificationCountry=US&genre=18'
    )
  );
  await openDiscoveryFilters(page);
  const select = page.getByRole('combobox', { name: 'Content Rating' });
  await expect(select).toHaveValue('range');
  const exact = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname === '/api/v1/discover/movies' &&
      url.searchParams.get('certification') === 'PG-13' &&
      url.searchParams.get('certificationCountry') === 'US' &&
      !url.searchParams.has('certificationGte') &&
      url.searchParams.get('genre') === '18'
    );
  });
  await select.selectOption('PG-13');
  await exact;
  await page.reload();
  await openDiscoveryFilters(page);
  await expect(select).toHaveValue('PG-13');
  await select.selectOption('');
  await expectAppUrl(page, /\/movies\?genre=18$/);
});

test('Classic video search bookmarks apply discovery constraints until cleared', async ({
  page,
}) => {
  await fixtures(page);
  const filtered = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname === '/api/v1/discover/movies' &&
      url.searchParams.get('search') === 'Test' &&
      url.searchParams.get('genre') === '18' &&
      url.searchParams.get('language') === 'fr'
    );
  });
  await page.goto(
    testAppPath('/search?query=Test&type=movie&genre=18&language=fr')
  );
  await filtered;
  const unfiltered = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname === '/api/v1/search' &&
      url.searchParams.get('query') === 'Test'
    );
  });
  await page.getByRole('button', { name: 'Clear Discovery Filters' }).click();
  await unfiltered;
  await expectAppUrl(page, /\/search\?q=Test&f=movie$/);
});

test('a filter-only Classic series bookmark shows matching titles without a search term', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/discover/tv?*', (route) => {
    const url = new URL(route.request().url());
    expect(url.searchParams.get('genre')).toBe('18');
    expect(url.searchParams.get('language')).toBe('fr');
    expect(url.searchParams.has('search')).toBe(false);
    const second = url.searchParams.get('page') === '2';
    return route.fulfill({
      json: {
        ...paged([
          {
            mediaType: 'tv',
            id: second ? 92 : 91,
            name: second ? 'Second Filtered Series' : 'Filtered Series Fixture',
            directors: ['Zara'],
          },
          ...(url.searchParams.get('includeCredits') === 'true'
            ? [
                {
                  mediaType: 'tv',
                  id: 93,
                  name: 'Directed Series',
                  directors: ['Ada'],
                },
              ]
            : []),
        ]),
        totalPages: 2,
      },
    });
  });
  await page.goto(testAppPath('./search?type=tv&genre=18&language=fr'));
  await expect(
    page.getByRole('link', { name: 'Filtered Series Fixture' })
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Trending this week' })
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Next Page' }).click();
  await expect(
    page.getByRole('link', { name: 'Second Filtered Series' })
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('link', { name: 'Second Filtered Series' })
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next Page' })).toBeDisabled();
  await page.getByRole('button', { name: 'Clear Discovery Filters' }).click();
  await expect(
    page.getByRole('link', { name: 'Filtered Series Fixture' })
  ).toHaveCount(0);
  await expectAppUrl(page, /\/search\?f=tv$/);
  await page.goto(
    testAppPath('./search?type=tv&genre=18&language=fr&sort=director')
  );
  const series = page.getByRole('link', {
    name: /^(Directed Series|Filtered Series Fixture)$/,
  });
  await expect(series.first()).toHaveAccessibleName('Directed Series');
  await page.getByLabel('Sort Results').selectOption('director:desc');
  await expect(series.first()).toHaveAccessibleName('Filtered Series Fixture');
});

test('regular video search links to later pages and resets on scope change', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/search?**', (route) => {
    const query = new URL(route.request().url()).searchParams;
    const second = query.get('page') === '2';
    return route.fulfill({
      json: {
        ...paged([
          {
            ...movie,
            id: second ? 102 : 101,
            title: second ? 'Second Page Film' : 'First Page Film',
          },
        ]),
        totalPages: 2,
      },
    });
  });
  await page.goto(testAppPath('./search?q=Test&sort=title&order=desc'));
  await expect(
    page.getByRole('link', { name: 'First Page Film' })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Next Page' }).click();
  await expect(
    page.getByRole('link', { name: 'Second Page Film' })
  ).toBeVisible();
  await expectAppUrl(page, /page=2$/);
  await expect(page.getByLabel('Sort Results')).toHaveValue('title:desc');
  await page.reload();
  await expect(
    page.getByRole('link', { name: 'Second Page Film' })
  ).toBeVisible();
  await expect(page.getByLabel('Sort Results')).toHaveValue('title:desc');
  await page
    .getByRole('group', { name: 'Search in' })
    .getByRole('button', { name: 'Movies' })
    .click();
  await expect(
    page.getByRole('link', { name: 'First Page Film' })
  ).toBeVisible();
  await expectAppUrl(page, /q=Test&sort=title&order=desc&f=movie$/);
});

test('All search reaches later book pages after the video results end', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/search?**', (route) =>
    route.fulfill({ json: paged([{ ...movie, title: 'Only Film' }]) })
  );
  await page.route('**/api/v1/discover/books?**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const audio = params.get('format') === 'audiobook';
    const current = Number(params.get('page'));
    const title = audio ? 'Only Audiobook' : `Book Page ${current}`;
    return route.fulfill({
      json: {
        ...paged([
          { id: audio ? 'audio' : `book-${current}`, mediaType: 'book', title },
        ]),
        totalPages: audio ? 1 : 2,
      },
    });
  });
  await page.goto(testAppPath('./search?q=Test'));
  await expect(page.getByRole('link', { name: 'Book Page 1' })).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Only Audiobook' })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Next Page' }).click();
  await expect(page.getByRole('link', { name: 'Book Page 2' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Only Film' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Only Audiobook' })).toHaveCount(
    0
  );
  await expect(page.getByRole('button', { name: 'Next Page' })).toBeDisabled();
  await page.goBack();
  await expect(page.getByRole('link', { name: 'Book Page 1' })).toBeVisible();
});

test('All search keeps successful results and retries a failed book catalog', async ({
  page,
}) => {
  await fixtures(page);
  let bookCatalogUnavailable = true;
  let videoPartial = false;
  let videoCalls = 0;
  await page.route('**/api/v1/search?**', (route) => {
    videoCalls++;
    return route.fulfill({
      json: {
        ...paged([{ ...movie, title: 'Available Film' }]),
        partial: videoPartial,
      },
    });
  });
  await page.route('**/api/v1/discover/books?**', (route) => {
    const audio =
      new URL(route.request().url()).searchParams.get('format') === 'audiobook';
    if (audio) return route.fulfill({ json: paged([]) });
    if (bookCatalogUnavailable) return route.fulfill({ status: 503, json: {} });
    return route.fulfill({
      json: paged([
        { id: 'recovered', mediaType: 'book', title: 'Recovered Book' },
      ]),
    });
  });
  await page.goto(testAppPath('./search?q=Test'));
  const film = page.getByRole('link', { name: 'Available Film' });
  const warning = page
    .getByRole('status')
    .filter({ hasText: 'Some sources didn’t answer (Books).' });
  await expect(film).toBeVisible();
  await expect(warning).toBeVisible();
  bookCatalogUnavailable = false;
  await warning.getByRole('button', { name: 'Retry' }).click();
  await expect(film).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Recovered Book' })
  ).toBeVisible();
  await expect(warning).toHaveCount(0);
  expect(videoCalls).toBe(1);
  videoPartial = true;
  await page.goto(testAppPath('./search?q=Other'));
  await expect(film).toBeVisible();
  expect(videoCalls).toBe(2);
  const videoWarning = page.getByRole('status').filter({
    hasText: 'Some sources didn’t answer (Movies, series and music).',
  });
  await expect(videoWarning).toBeVisible();
  videoPartial = false;
  await videoWarning.getByRole('button', { name: 'Retry' }).click();
  await expect.poll(() => videoCalls).toBe(3);
  await expect(videoWarning).toHaveCount(0);
  await expect(film).toBeVisible();
});

test('scoped book and comic searches retain their catalogue page in the URL', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/book/search?*', (route) =>
    route.fulfill({ json: paged([]) })
  );
  for (const [scope, endpoint, format] of [
    ['ebook', 'books', 'ebook'],
    ['audio', 'books', 'audiobook'],
    ['comic', 'comics', ''],
  ]) {
    const matches = (request: { url: () => string }, number: string) => {
      const url = new URL(request.url());
      return (
        url.pathname === '/api/v1/discover/' + endpoint &&
        url.searchParams.get('query') === 'Fixture' &&
        url.searchParams.get('page') === number &&
        (format
          ? url.searchParams.get('format') === format
          : url.searchParams.get('group') === 'works')
      );
    };
    await page.route(
      (url) => url.pathname === '/api/v1/discover/' + endpoint,
      (route) => route.fulfill({ json: { ...paged([]), totalPages: 2 } })
    );
    const first = page.waitForRequest((request) => matches(request, '1'));
    await page.goto(testAppPath('./search?q=Fixture&f=' + scope));
    await first;
    const second = page.waitForRequest((request) => matches(request, '2'));
    await page.getByRole('button', { name: 'Next Page' }).click();
    await second;
    await expectAppUrl(page, /page=2$/);
    await expect(
      page.getByRole('button', { name: 'Next Page' })
    ).toBeDisabled();
    await page.reload();
    await expect(
      page.getByRole('navigation', { name: 'Search Result Pages' })
    ).toContainText('Page 2');
  }
});

test('Classic author search bookmarks open the Authors scope and link to author details', async ({
  page,
}) => {
  await fixtures(page);
  const requests: string[] = [];
  await page.route('**/api/v1/search?*', (route) => {
    const type = new URL(route.request().url()).searchParams.get('type');
    requests.push(type ?? '');
    return route.fulfill({
      json: paged([
        { mediaType: 'author', id: 'OL123A', name: 'Fixture Author' },
      ]),
    });
  });
  await page.goto(testAppPath('/search?query=Fixture&type=author'));
  await expect(page.getByRole('button', { name: 'Authors' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(
    page.getByRole('link', { name: 'Fixture Author' })
  ).toHaveAttribute('href', testAppPath('/author/OL123A'));
  expect(requests).toEqual(['author']);
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await expect.poll(() => requests.at(-1)).toBe('');
  await expect(
    page.getByRole('link', { name: 'Fixture Author' })
  ).toBeVisible();
});

test('Classic music search bookmarks open the Music scope with album and artist results', async ({
  page,
}) => {
  await fixtures(page);
  const albumId = 'ca52c0ec-764d-4705-9fac-6315533215a2';
  const artistId = '8a7ca096-0778-49cb-8a0e-02cdabd91735';
  const secondAlbumId = 'a9ac219a-1d5c-4844-ab4b-9164f779c5e8';
  await page.route('**/api/v1/search?*', (route) => {
    const query = new URL(route.request().url()).searchParams;
    expect(query.get('type')).toBe('music');
    expect(query.get('genre')).toBe('jazz');
    return route.fulfill({
      json: paged([
        {
          mediaType: 'album',
          id: albumId,
          title: 'Fixture Album',
          'artist-credit': [{ name: 'Zara' }],
        },
        {
          mediaType: 'album',
          id: secondAlbumId,
          title: 'Second Album',
          'artist-credit': [{ name: 'Ada' }],
        },
        { mediaType: 'artist', id: artistId, name: 'Fixture Artist' },
      ]),
    });
  });
  await page.goto(
    testAppPath('./search?query=Fixture&type=music&genre=jazz&sort=artist')
  );
  await expect(
    page.getByRole('button', { name: 'Music', exact: true })
  ).toHaveAttribute('aria-pressed', 'true');
  await expectAppHref(
    page.getByRole('link', { name: 'Fixture Album' }),
    new RegExp('/music/' + albumId + '$')
  );
  await expectAppHref(
    page.getByRole('link', { name: 'Fixture Artist' }),
    new RegExp('/artist/' + artistId + '$')
  );
  const albums = page.getByRole('link', { name: /^(Fixture|Second) Album$/ });
  await expect(albums.first()).toHaveAccessibleName('Second Album');
  await page.getByLabel('Sort Results').selectOption('artist:desc');
  await expect(albums.first()).toHaveAccessibleName('Fixture Album');
  await page.route('**/api/v1/discover/music?*', (route) => {
    const query = new URL(route.request().url()).searchParams;
    expect(query.get('genre')).toBe('jazz');
    expect(query.get('page')).toBe('2');
    expect(query.has('query')).toBe(false);
    return route.fulfill({
      json: {
        ...paged([
          { mediaType: 'album', id: albumId, title: 'Jazz Catalogue Album' },
        ]),
        page: 2,
        totalPages: 2,
      },
    });
  });
  await page.goto(testAppPath('./search?type=music&genre=jazz&page=2'));
  await expect(
    page.getByRole('link', { name: 'Jazz Catalogue Album' })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Clear Discovery Filters' }).click();
  await expectAppUrl(page, /\/search\?f=music$/);
  await expect(
    page.getByRole('link', { name: 'Jazz Catalogue Album' })
  ).toHaveCount(0);
});

test('Classic book bookmarks sort search results by author and publisher', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/discover/books?**', (route) =>
    route.fulfill({
      json: paged([
        {
          id: 'first',
          mediaType: 'book',
          title: 'First Book',
          author: 'Zara',
          publisher: 'Alpha Press',
          bookFormat: 'ebook',
        },
        {
          id: 'second',
          mediaType: 'book',
          title: 'Second Book',
          author: 'Ada',
          publisher: 'Zeta Press',
          bookFormat: 'ebook',
        },
        {
          id: 'third',
          mediaType: 'book',
          title: 'Third Book',
          bookFormat: 'ebook',
        },
      ]),
    })
  );
  await page.goto(testAppPath('./search?query=Fixture&type=book&sort=author'));
  const books = page.getByRole('link', { name: /^(First|Second|Third) Book$/ });
  await expect(books.first()).toHaveAccessibleName('Second Book');
  await expect(books.last()).toHaveAccessibleName('Third Book');
  await page.getByLabel('Sort Results').selectOption('author:desc');
  await expect(books.first()).toHaveAccessibleName('First Book');
  await expect(books.last()).toHaveAccessibleName('Third Book');
  await page.goto(
    testAppPath('./search?query=Fixture&type=book&sort=publisher&order=desc')
  );
  await expect(books.first()).toHaveAccessibleName('Second Book');
  await expect(books.last()).toHaveAccessibleName('Third Book');
  await page.getByLabel('Sort Results').selectOption('publisher:asc');
  await expect(books.first()).toHaveAccessibleName('First Book');
  await expect(books.last()).toHaveAccessibleName('Third Book');
});

for (const { advanced, detail } of [
  { advanced: false, detail: false },
  { advanced: true, detail: false },
  { advanced: true, detail: true },
]) {
  test(`magazine ${detail ? 'detail' : 'discovery'} requests a title with ${advanced ? 'a selected service' : 'the default service'}`, async ({
    page,
  }) => {
    await fixtures(page);
    await page.route('**/api/v1/auth/me', (route) =>
      route.fulfill({
        json: {
          id: 1,
          displayName: 'Subscriber',
          permissions: 2199023255552 + (advanced ? 8192 : 0),
        },
      })
    );
    await page.route('**/api/v1/settings/public', (route) =>
      route.fulfill({ json: { enabledMediaCategories: { magazine: true } } })
    );
    await page.route('**/api/v1/user/1/settings/main', (route) =>
      route.fulfill({ json: { enabledMediaCategories: { magazine: true } } })
    );
    await page.route('**/api/v1/discover/magazines?*', (route) =>
      route.fulfill({ json: paged([]) })
    );
    let restricted = true;
    await page.route('**/api/v1/user/1/quota', (route) =>
      route.fulfill({
        json: {
          magazine: {
            limit: 3,
            remaining: restricted ? 0 : 2,
            days: 7,
            restricted,
          },
        },
      })
    );
    let serviceReads = 0;
    await page.route('**/api/v1/service/magazine', (route) => {
      serviceReads += 1;
      return route.fulfill({
        json: [
          { id: 3, name: 'Default Library', isDefault: true },
          { id: 7, name: 'Alternate Library', isDefault: false },
        ],
      });
    });
    const posts: unknown[] = [];
    await page.route('**/api/v1/request', (route) => {
      expect(route.request().method()).toBe('POST');
      posts.push(route.request().postDataJSON());
      return route.fulfill({ json: { id: 123, status: 1 } });
    });
    await page.route('**/api/v1/magazine/Unlisted', (route) =>
      route.fulfill({
        json: {
          id: 'Unlisted',
          title: 'Unlisted',
          mediaType: 'magazine',
          provider: 'googlebooks',
          requestable: true,
        },
      })
    );
    await page.goto(
      testAppPath(detail ? '/magazine/Unlisted' : '/magazines?query=Unlisted')
    );
    const request = page.getByRole('button', {
      name: detail ? 'Request magazine' : 'Request “Unlisted”',
      exact: true,
    });
    await request.click();
    const sheet = page.getByRole('alertdialog', { name: 'Request Magazine' });
    await expect(sheet).toContainText('Unlisted');
    await expect(sheet).toContainText(/Approval required/i);
    await expect(
      sheet.getByText(/Magazine request quota reached\./i)
    ).toBeVisible();
    await expect(
      sheet.getByRole('button', { name: 'Send Request' })
    ).toBeDisabled();
    await sheet.getByRole('button', { name: 'Cancel' }).click();
    expect(posts).toHaveLength(0);
    restricted = false;
    await request.click();
    await sheet.getByRole('button', { name: 'Recheck Quota' }).click();
    await expect(sheet).toContainText('2 of 3 magazine requests remaining.');
    const service = sheet.getByRole('combobox', { name: 'Service' });
    if (advanced) await service.selectOption('7');
    else await expect(service).toHaveCount(0);
    await sheet.getByRole('button', { name: 'Send Request' }).click();
    await expect(
      page.getByRole('button', {
        name: detail ? 'Requested' : 'Requested Unlisted',
        exact: true,
      })
    ).toBeDisabled();
    expect(posts).toEqual([
      {
        mediaType: 'magazine',
        mediaId: 'Unlisted',
        ...(advanced ? { serverId: 7 } : {}),
      },
    ]);
    expect(serviceReads).toBeGreaterThan(0);
  });
}

test('magazine discovery prevents duplicate title requests', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({ json: { enabledMediaCategories: { magazine: true } } })
  );
  await page.route('**/api/v1/discover/magazines?*', (route) =>
    route.fulfill({ json: paged([]) })
  );
  await page.route('**/api/v1/user/1/quota', (route) =>
    route.fulfill({ json: { magazine: { restricted: false } } })
  );
  let reads = 0;
  await page.route('**/api/v1/magazine/Existing', (route) => {
    reads += 1;
    return route.fulfill({
      json: {
        id: 'Existing',
        title: 'Existing',
        mediaType: 'magazine',
        mediaInfo: { hasActiveRequest: true },
      },
    });
  });
  await page.goto(testAppPath('/magazines?query=Existing'));
  await page.getByRole('button', { name: 'Request “Existing”' }).click();
  const sheet = page.getByRole('alertdialog', { name: 'Request Magazine' });
  await expect(
    sheet.getByText('This Magazine Has Already Been Requested', { exact: true })
  ).toBeVisible();
  await expect(
    sheet.getByRole('button', { name: 'Send Request' })
  ).toBeDisabled();
  expect(reads).toBe(1);
});

test('magazine discovery bookmarks keep the catalogue when editing a search', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({ json: { enabledMediaCategories: { magazine: true } } })
  );
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { enabledMediaCategories: { magazine: true } } })
  );
  const reads: URLSearchParams[] = [];
  await page.route('**/api/v1/discover/magazines?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    reads.push(params);
    return route.fulfill({ json: paged([]) });
  });
  await page.goto(testAppPath('/magazines?query=Garden'));
  const search = page.getByPlaceholder('Search magazines…');
  await expect(search).toHaveValue('Garden');
  await expect.poll(() => reads.at(-1)?.get('catalog')).toBe('tracked');
  await search.fill('Garden Design');
  await expect
    .poll(() => Object.fromEntries(reads.at(-1) ?? []))
    .toMatchObject({ catalog: 'tracked', query: 'Garden Design' });
  await page.getByRole('button', { name: 'Public Catalogue' }).click();
  await expect
    .poll(() => Object.fromEntries(reads.at(-1) ?? []))
    .toMatchObject({ catalog: 'public', query: 'Garden Design' });
  await expect(search).toHaveValue('Garden Design');
  await search.fill('');
  const suggestions = page.getByRole('group', {
    name: 'Suggested Magazine Searches',
  });
  await expect(
    suggestions.getByRole('button', { name: 'National Geographic' })
  ).toBeVisible();
  await expect(page.getByText('No magazines yet')).toHaveCount(0);
  await expectAppUrl(page, /\/magazines\?catalog=public$/);
  expect(
    reads.some((read) => read.get('catalog') === 'public' && !read.has('query'))
  ).toBe(false);
  await suggestions
    .getByRole('button', { name: 'National Geographic' })
    .click();
  await expect(search).toHaveValue('National Geographic');
  await expect
    .poll(() => Object.fromEntries(reads.at(-1) ?? []))
    .toMatchObject({
      catalog: 'public',
      query: 'National Geographic',
    });
  await expect(suggestions).toHaveCount(0);
});

test('Classic magazine bookmarks keep the search scope and link to magazine details', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/search?*', (route) => {
    const query = new URL(route.request().url()).searchParams;
    expect(query.get('type')).toBe('magazine');
    expect(query.get('page')).toBe('2');
    return route.fulfill({
      json: {
        ...paged([
          {
            mediaType: 'magazine',
            id: 'fixture',
            provider: 'googlebooks',
            title: 'Fixture Magazine',
          },
        ]),
        page: 2,
        totalPages: 2,
      },
    });
  });
  await page.goto(testAppPath('/search?query=Fixture&type=magazine&page=2'));
  await expect(
    page.getByRole('button', { name: 'Magazines', exact: true })
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    page.getByRole('link', { name: 'Fixture Magazine' })
  ).toHaveAttribute('href', testAppPath('/magazine/Fixture%20Magazine'));
});

test('adult discovery bookmarks retain the selected Whisparr service', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: { adultEnabled: true, enabledMediaCategories: { adult: true } },
    })
  );
  await page.route('**/api/v1/service/whisparr', (route) =>
    route.fulfill({
      json: [
        { id: 1, name: 'First Service' },
        { id: 2, name: 'Second Service' },
      ],
    })
  );
  const reads: URLSearchParams[] = [];
  await page.route('**/api/v1/adult/search?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    reads.push(params);
    const partial = !params.has('serverId');
    return route.fulfill({
      json: {
        ...paged(
          partial
            ? [
                {
                  id: '12345678-1234-4123-8123-123456789abc',
                  mediaType: 'adult',
                  title: 'Fixture Result',
                  serviceId: 1,
                },
              ]
            : []
        ),
        partial,
      },
    });
  });
  await page.goto(testAppPath('/adult?query=Fixture&serverId=2'));
  const service = page.getByRole('combobox', { name: 'Service', exact: true });
  await expect(service).toHaveValue('2');
  await expect
    .poll(() => Object.fromEntries(reads.at(-1) ?? []))
    .toMatchObject({ query: 'Fixture', serverId: '2' });
  await service.selectOption('');
  await expect.poll(() => reads.at(-1)?.has('serverId')).toBe(false);
  expect(reads.at(-1)?.get('query')).toBe('Fixture');
  const notice = page.getByText(
    'Some Whisparr servers could not be searched. Results may be incomplete.',
    { exact: false }
  );
  await expect(notice).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Fixture Result' })
  ).toBeVisible();
  await service.selectOption('2');
  await expect(notice).toHaveCount(0);
  await expect(page.getByText('No scenes match this search.')).toBeVisible();
});

test('Sportarr league details explain unmonitored schedules and show event dates', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({ json: { enabledMediaCategories: { sports: true } } })
  );
  await page.route(/\/api\/v1\/sportarr\/lg-12345[67]$/, (route) => {
    const monitored = route.request().url().endsWith('7');
    return route.fulfill({
      json: {
        id: monitored ? 'lg-123457' : 'lg-123456',
        title: 'Fixture League',
        mediaType: 'sports',
        requestable: false,
        eventsAvailable: monitored,
        libraryState: monitored ? 'monitored' : 'unmonitored',
      },
    });
  });
  let eventReads = 0;
  await page.route('**/api/v1/sportarr/*/events?*', (route) => {
    eventReads += 1;
    return route.fulfill({
      json: {
        eventsAvailable: true,
        totalPages: 1,
        results: [
          {
            id: 1,
            title: 'Scheduled Event',
            season: 2026,
            broadcastDate: '2026-06-01T01:00:00Z',
            broadcastTimezone: 'America/New_York',
            monitored: true,
            hasFile: false,
          },
          {
            id: 2,
            title: 'Unscheduled Event',
            monitored: false,
            hasFile: false,
          },
        ],
      },
    });
  });
  await page.goto(testAppPath('/sportarr/lg-123456'));
  await expect(
    page.getByText('Enable monitoring in Sportarr', { exact: false })
  ).toBeVisible();
  expect(eventReads).toBe(0);
  await page.goto(testAppPath('/sportarr/lg-123457'));
  const scheduled = page
    .getByRole('listitem')
    .filter({ has: page.getByText('Scheduled Event', { exact: true }) });
  await expect(scheduled.locator('time')).toHaveAttribute(
    'datetime',
    '2026-06-01T01:00:00Z'
  );
  await expect(scheduled).toContainText('Season 2026');
  await expect(scheduled).toContainText('May 31');
  await expect(page.getByText('Date not announced')).toBeVisible();
});

for (const autoApprove of [false, true]) {
  test(`Sportarr league follow checks the selected destination and ${autoApprove ? 'automatic approval' : 'required approval'}`, async ({
    page,
  }) => {
    await fixtures(page);
    await page.route('**/api/v1/auth/me', (route) =>
      route.fulfill({
        json: {
          id: 1,
          displayName: 'Viewer',
          permissions: 32 + 8192 + (autoApprove ? 2 ** 44 : 0),
        },
      })
    );
    let restricted = true;
    await page.route('**/api/v1/user/1/quota', (route) =>
      route.fulfill({
        json: { tv: { limit: 4, remaining: restricted ? 0 : 2, restricted } },
      })
    );
    await page.route('**/api/v1/settings/public', (route) =>
      route.fulfill({ json: { enabledMediaCategories: { sports: true } } })
    );
    await page.route('**/api/v1/service/sportarr', (route) =>
      route.fulfill({
        json: [
          { id: 1, name: 'Already Following' },
          { id: 2, name: 'Alternate Service' },
        ],
      })
    );
    await page.route(/\/api\/v1\/sportarr\/lg-123456(?:\?|$)/, (route) => {
      const source = new URL(route.request().url()).searchParams.get(
        'serverId'
      );
      return route.fulfill({
        json: {
          id: 'lg-123456',
          title: 'Fixture League',
          mediaType: 'sports',
          requestable: source === '2',
          libraryState: source === '2' ? 'not-added' : 'monitored',
          mediaInfo: { status: 5 },
        },
      });
    });
    const writes: unknown[] = [];
    await page.route('**/api/v1/request', (route) => {
      writes.push(route.request().postDataJSON());
      return route.fulfill({
        json: { id: 8, status: writes.length === 1 ? 4 : 1 },
      });
    });
    await page.goto(testAppPath('/sportarr/lg-123456'));
    await page
      .getByRole('button', { name: 'Choose Sportarr Service', exact: true })
      .click();
    const sheet = page.getByRole('alertdialog', { name: 'Request league' });
    const choice = sheet.getByRole('combobox', { name: 'Sportarr service' });
    await choice.selectOption('1');
    await expect(
      sheet.getByRole('status').filter({ hasText: /In library|Followed/i })
    ).toBeVisible();
    await expect(
      sheet.getByRole('button', { name: 'Send Request' })
    ).toBeDisabled();
    expect(writes).toHaveLength(0);
    await choice.selectOption('2');
    await expect(
      sheet.getByText(
        autoApprove ? 'Automatically approved' : 'Approval required',
        { exact: true }
      )
    ).toBeVisible();
    await expect(
      sheet.getByText('TV request quota reached.', { exact: false })
    ).toBeVisible();
    await expect(
      sheet.getByRole('button', { name: 'Send Request' })
    ).toBeDisabled();
    restricted = false;
    await sheet.getByRole('button', { name: 'Recheck Quota' }).click();
    await expect(
      sheet.getByText('2 of 4 TV requests remaining.', { exact: false })
    ).toBeVisible();
    await sheet.getByRole('button', { name: 'Send Request' }).click();
    await expect(sheet.getByRole('alert')).toHaveText(
      'Something went wrong while submitting the sports request.'
    );
    await expect(choice).toHaveValue('2');
    await sheet.getByRole('button', { name: 'Send Request' }).click();
    await expect(sheet).toHaveCount(0);
    expect(writes).toEqual([
      { mediaType: 'sports', mediaId: 'lg-123456', serverId: 2 },
      { mediaType: 'sports', mediaId: 'lg-123456', serverId: 2 },
    ]);
  });
}

test('Classic sports discovery bookmarks preserve the editable league search', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({ json: { enabledMediaCategories: { sports: true } } })
  );
  const queries: string[] = [];
  await page.route('**/api/v1/discover/sports?*', (route) => {
    const query = new URL(route.request().url()).searchParams.get('query');
    if (query) queries.push(query);
    return route.fulfill({
      json: paged(
        query
          ? [
              {
                mediaType: 'sports',
                id: 'lg-123456',
                title: query,
              },
            ]
          : []
      ),
    });
  });
  await page.goto(testAppPath('/sports?query=Fixture+League'));
  const search = page.getByPlaceholder(
    'Search leagues — Premier League, NFL, F1…'
  );
  await expect(search).toHaveValue('Fixture League');
  await expect(
    page.getByRole('link', { name: 'Fixture League' })
  ).toHaveAttribute('href', testAppPath('/sportarr/lg-123456'));
  await search.fill('Another League');
  await expect(
    page.getByRole('link', { name: 'Another League' })
  ).toBeVisible();
  await search.fill('');
  await expectAppUrl(page, /\/sports$/);
  await expect(page.getByRole('link', { name: 'Fixture League' })).toHaveCount(
    0
  );
  expect(queries).toContain('Another League');
});

test('Classic sports search bookmarks open the requested page of Sportarr leagues', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/discover/sports?*', (route) => {
    const query = new URL(route.request().url()).searchParams;
    expect(query.get('query')).toBe('Fixture');
    expect(query.get('page')).toBe('2');
    return route.fulfill({
      json: {
        ...paged([
          {
            mediaType: 'sports',
            id: '42',
            title: 'Fixture League',
            libraryState: 'monitored',
          },
        ]),
        page: 2,
        totalPages: 2,
      },
    });
  });
  await page.goto(testAppPath('/search?query=Fixture&type=sports&page=2'));
  await expect(
    page.getByRole('button', { name: 'Sports', exact: true })
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    page.getByRole('link', { name: 'Fixture League' })
  ).toHaveAttribute('href', testAppPath('/sportarr/42'));
  await expect(
    page.getByRole('navigation', { name: 'Search Result Pages' })
  ).toContainText('Page 2');
});

test('Classic Software search bookmarks open the matching Lumen catalog and query', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        softwareEnabled: true,
        enabledMediaCategories: { game: true, retro: true },
      },
    })
  );
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({
      json: { enabledMediaCategories: { game: true, retro: true } },
    })
  );
  await page.goto(
    testAppPath('/search?type=software&query=Fixture+Game&category=retro')
  );
  await expectAppUrl(page, /\/games\?c=retro&q=Fixture\+Game$/);
});

test('audiobook search includes exact series matches and a format-preserving results link', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: {
        initialized: true,
        booksEnabled: true,
        audiobookServiceEnabled: true,
      },
    })
  );
  await page.route('**/api/v1/book-series/search?*', (route) => {
    const query = new URL(route.request().url()).searchParams;
    expect(query.get('format')).toBe('audiobook');
    expect(query.get('query')).toBe('Fixture Series');
    return route.fulfill({
      json: {
        status: 'ok',
        results: [
          {
            key: 'fixture',
            title: 'Fixture Series',
            serverName: 'Book Service',
            format: 'audiobook',
            source: 'library',
            href: '/book-series/42',
          },
        ],
      },
    });
  });
  await page.goto(
    testAppPath('/search?type=book&format=audiobook&query=Fixture+Series')
  );
  await expect(
    page.getByRole('link', { name: 'Open Fixture Series from Book Service' })
  ).toHaveAttribute('href', testAppPath('/book-series/42'));
  await expect(
    page.getByRole('link', { name: 'View All Series Results' })
  ).toHaveAttribute(
    'href',
    testAppPath('/book-series?query=Fixture+Series&format=audiobook')
  );
});

test('book series catalog preserves matched Bookshelf lookup titles', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/book-series/catalog?*', (route) =>
    route.fulfill({
      json: {
        title: 'Fixture Series',
        serverName: 'Fixture Bookshelf',
        format: 'audiobook',
        bookCount: 1,
        resolutionTruncated: false,
        entries: [
          {
            title: 'Series Listing Title',
            matchStatus: 'matched',
            book: { id: 'bookshelf:1:fixture', title: 'Matched Book Title' },
          },
        ],
      },
    })
  );
  await page.route('**/api/v1/book-series/watch?*', (route) =>
    route.fulfill({ json: { supported: false } })
  );
  await page.goto(
    testAppPath('/book-series/catalog?serverId=1&scope=series&providerId=hc:42')
  );
  await expect(page.getByRole('link', { name: 'View Book' })).toHaveAttribute(
    'href',
    testAppPath(
      '/book/bookshelf%3A1%3Afixture?f=audio&lookupTitle=Matched+Book+Title'
    )
  );
});

test('audiobook discovery bookmarks apply search, author and narrator and show series matches', async ({
  page,
}) => {
  await fixtures(page);
  await page.route('**/api/v1/book-series/search?*', (route) =>
    route.fulfill({ json: { status: 'ok', results: [] } })
  );
  await page.route('**/api/v1/discover/books?*', (route) =>
    route.fulfill({
      json: paged([
        {
          id: 'bookshelf:1:fixture',
          title: 'Fixture Audiobook',
          mediaType: 'book',
          bookFormat: 'audiobook',
        },
      ]),
    })
  );
  const filtered = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname === '/api/v1/discover/books' &&
      url.searchParams.get('format') === 'audiobook' &&
      url.searchParams.get('query') === 'Fixture Series' &&
      url.searchParams.get('author') === 'Author' &&
      url.searchParams.get('narrator') === 'Reader' &&
      url.searchParams.get('firstPublishYear') === 'before-1970' &&
      url.searchParams.get('language') === 'eng' &&
      url.searchParams.get('minRating') === '3.5' &&
      url.searchParams.get('sortBy') === 'oldest'
    );
  });
  await page.goto(
    testAppPath(
      '/books?format=audiobook&sortBy=oldest&search=Fixture+Series&author=Author&narrator=Reader&firstPublishYear=before-1970&language=eng&minRating=3.5'
    )
  );
  await filtered;
  await expect(
    page.getByRole('link', { name: 'Fixture Audiobook', exact: true })
  ).toHaveAttribute(
    'href',
    testAppPath(
      '/book/bookshelf%3A1%3Afixture?f=audio&lookupTitle=Fixture+Audiobook'
    )
  );
  await expectAppUrl(page, /\/audiobooks\?sortBy=oldest/);
  // no series matched: Search adds no empty Book Series section
  await expect(
    page.getByRole('link', { name: 'View All Series Results' })
  ).toHaveCount(0);
  await openDiscoveryFilters(page);
  const form = page.getByRole('form', { name: 'Book Discovery Search' });
  await expect(form.getByLabel('Narrator')).toHaveValue('Reader');
  await form.getByLabel('Narrator').fill('Another Reader');
  await form.getByLabel('Minimum Book Rating').fill('4.5');
  const edited = page.waitForRequest((request) => {
    const url = new URL(request.url());
    return (
      url.pathname === '/api/v1/discover/books' &&
      url.searchParams.get('narrator') === 'Another Reader' &&
      url.searchParams.get('minRating') === '4.5' &&
      url.searchParams.get('author') === 'Author'
    );
  });
  await form.getByRole('button', { name: 'Search Books' }).click();
  await edited;
  await page.reload();
  await openDiscoveryFilters(page);
  await expect(form.getByLabel('Narrator')).toHaveValue('Another Reader');
  await closeDiscoveryFilters(page);
  await page.getByRole('button', { name: 'Clear Book Search' }).click();
  await expectAppUrlNot(
    page,
    /search=|author=|narrator=|firstPublishYear=|language=|minRating=/
  );
});

test('Streaming Subscriptions retains edits after stale persisted readback and retries', async ({
  page,
}) => {
  await fixtures(page);
  let persisted: number[] = [];
  let writes = 0;
  let readsAfterWrite = 0;
  await page.route('**/api/v1/user/1/settings/main', async (route) => {
    if (route.request().method() === 'POST') {
      writes += 1;
      return route.fulfill({
        json: { streamingSubscriptionProviderIds: [42] },
      });
    }
    if (writes > 0) {
      readsAfterWrite += 1;
      if (writes > 1 && readsAfterWrite > 1) persisted = [42];
    }
    return route.fulfill({
      json: { streamingSubscriptionProviderIds: persisted },
    });
  });
  await page.route('**/api/v1/watchproviders/movies?*', (route) =>
    route.fulfill({ json: [{ id: 42, name: 'Fixture Stream' }] })
  );
  await page.route('**/api/v1/watchproviders/tv?*', (route) =>
    route.fulfill({ json: [] })
  );
  await page.goto(testAppPath('/me/account'));
  await openSections(page);
  const section = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Streaming Subscriptions' }),
  });
  const provider = section.getByRole('checkbox', { name: 'Fixture Stream' });
  await provider.check();
  const save = section.getByRole('button', {
    name: 'Save Streaming Subscriptions',
  });
  await save.click();
  await expect(
    section.getByRole('alert').filter({
      hasText: 'Could not confirm the saved subscriptions. Try again.',
    })
  ).toBeVisible();
  await expect(provider).toBeChecked();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(
    section.getByText('Streaming subscriptions saved.', { exact: true })
  ).toBeVisible();
  await expect(save).toBeDisabled();
  expect(writes).toBe(2);
});

test('Streaming Subscriptions bulk actions preserve hidden and uncatalogued providers', async ({
  page,
}) => {
  await fixtures(page);
  let persisted = [99, 2];
  const writes: number[][] = [];
  await page.route('**/api/v1/user/1/settings/main', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as {
        streamingSubscriptionProviderIds: number[];
      };
      writes.push(body.streamingSubscriptionProviderIds);
      persisted = body.streamingSubscriptionProviderIds;
    }
    return route.fulfill({
      json: { streamingSubscriptionProviderIds: persisted },
    });
  });
  await page.route('**/api/v1/watchproviders/movies?*', (route) =>
    route.fulfill({
      json: [
        { id: 1, name: 'Alpha Stream' },
        { id: 2, name: 'Beta Stream' },
      ],
    })
  );
  await page.route('**/api/v1/watchproviders/tv?*', (route) =>
    route.fulfill({ json: [] })
  );

  await page.goto(testAppPath('/me/account'));

  await openSections(page);
  const section = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Streaming Subscriptions' }),
  });
  const search = section.getByRole('searchbox', {
    name: 'Filter streaming services',
  });
  await expect(section.getByText('2 selected', { exact: true })).toBeVisible();
  await search.fill('Alpha');
  await section.getByRole('button', { name: 'Select Shown' }).click();
  await expect(section.getByText('3 selected', { exact: true })).toBeVisible();
  await section.getByRole('button', { name: 'Clear Shown' }).click();
  await expect(section.getByText('2 selected', { exact: true })).toBeVisible();
  await search.fill('');
  await expect(
    section.getByRole('checkbox', { name: 'Alpha Stream' })
  ).not.toBeChecked();
  await expect(
    section.getByRole('checkbox', { name: 'Beta Stream' })
  ).toBeChecked();
  await search.fill('Alpha');
  await section.getByRole('button', { name: 'Select Shown' }).click();
  await search.fill('');

  await section
    .getByRole('button', { name: 'Save Streaming Subscriptions' })
    .click();
  await expect(
    section.getByText('Streaming subscriptions saved.', { exact: true })
  ).toBeVisible();
  expect(writes).toEqual([[99, 2, 1]]);
  expect(persisted).toEqual([99, 2, 1]);
});

test('Metadata Credentials retains edits after stale persisted readback and retries', async ({
  page,
}) => {
  await fixtures(page);
  const persisted: Record<string, string> = {
    comicVineApiKey: '',
    metronToken: '',
    googleBooksApiKey: '',
    youtubeApiKey: '',
  };
  let writes = 0;
  await page.route('**/api/v1/settings/main', async (route) => {
    if (route.request().method() === 'POST') {
      writes += 1;
      if (writes > 1) persisted.comicVineApiKey = '********';
      return route.fulfill({
        json: { comicVineApiKey: '********' },
      });
    }
    return route.fulfill({ json: persisted });
  });
  await page.goto(testAppPath('/admin/metadata'));
  await openPhoneSections(page);
  const key = page.getByLabel('ComicVine API Key', { exact: true });
  await key.fill('fixture-new-key');
  const save = page.getByRole('button', {
    name: 'Save Metadata Credentials',
  });
  await save.click();
  await expect(
    page.getByText('Could not confirm the saved credentials.')
  ).toBeVisible();
  await expect(key).toHaveValue('fixture-new-key');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByText('Metadata credentials saved.')).toBeVisible();
  await expect(key).toHaveValue('');
  await expect(save).toBeDisabled();
  expect(writes).toBe(2);
});
