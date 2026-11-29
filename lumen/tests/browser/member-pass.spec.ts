import { expect, test, type Page } from '@playwright/test';
import { testAppPath } from './testAppPath';

// A household member: may request movies and series (auto-approved), view requests and
// auto-request, nothing more. Pages must work for them and keep admin tools out of sight.
const MEMBER =
  262144 | // REQUEST_MOVIE
  524288 | // REQUEST_TV
  16384 | // REQUEST_VIEW
  256 | // AUTO_APPROVE_MOVIE
  512 | // AUTO_APPROVE_TV
  8388608; // AUTO_REQUEST

const paged = (results: unknown[]) => ({
  page: 1,
  totalPages: 1,
  totalResults: results.length,
  results,
});
const movie = {
  id: 55,
  title: 'Member Movie',
  overview: 'A film for the household.',
  releaseDate: '2024-03-01',
  runtime: 100,
  genres: [{ id: 18, name: 'Drama' }],
  credits: { cast: [], crew: [] },
  voteAverage: 7.1,
  voteCount: 20,
};
const show = {
  id: 84773,
  name: 'Member Series',
  overview: 'A series for the household.',
  genres: [],
  numberOfSeasons: 1,
  firstAirDate: '2022-09-01',
  seasons: [
    {
      seasonNumber: 1,
      episodeCount: 8,
      name: 'Season 1',
      airDate: '2022-09-01',
    },
  ],
  credits: { cast: [], crew: [] },
};

async function member(page: Page) {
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
        json: { id: 7, displayName: 'Household', permissions: MEMBER },
      });
    if (path === '/settings/public')
      return route.fulfill({
        json: {
          mediaServerType: 1,
          enabledMediaCategories: { movie: true, tv: true },
        },
      });
    if (path === '/user/7/settings/main') return route.fulfill({ json: {} });
    if (path === '/movie/55') return route.fulfill({ json: movie });
    if (path === '/tv/84773') return route.fulfill({ json: show });
    if (path.startsWith('/genres/') || path.startsWith('/service/'))
      return route.fulfill({ json: [] });
    if (
      path.startsWith('/discover/genreslider') ||
      path === '/settings/discover'
    )
      return route.fulfill({ json: [] });
    return route.fulfill({ json: paged([]) });
  });
}

// admin and manager tools a household member never gets
const ADMIN_ONLY = [
  'Search Prowlarr',
  'Add to Blocklist',
  'Remove from Blocklist',
  'Lumen Settings',
  'SeerrNG Administration',
  'User List',
  'Indexer Search',
  'Download Inbox',
];

for (const [name, path] of [
  ['Discover', '/'],
  ['Movies', '/movies'],
  ['Series', '/series'],
  ['a movie', '/movie/55'],
  ['a series', '/tv/84773'],
  ['Requests', '/requests'],
  ['You', '/me'],
] as const) {
  test(`a household member gets a working ${name} page without admin tools`, async ({
    page,
  }) => {
    await member(page);
    await page.goto(testAppPath(path));
    await expect(page.locator('h1').first()).toBeVisible();
    await page.waitForTimeout(500);
    await expect(
      page.getByText('Something went wrong on this page')
    ).toHaveCount(0);
    // the More sheet may hold actions too: check it as well
    const more = page.locator('.more-actions-btn');
    if (await more.count()) await more.click();
    for (const label of ADMIN_ONLY)
      await expect(
        page
          .getByRole('link', { name: label, exact: true })
          .or(page.getByRole('button', { name: label, exact: true }))
      ).toHaveCount(0);
  });
}
