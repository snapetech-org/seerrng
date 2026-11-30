import { expect, test, type Page } from '@playwright/test';
import { testAppPath } from './testAppPath';

// Pictures in search: artists, albums and books show their art in the suggestions, the top
// result and the result sections, not only TMDB posters. An artist or album the API gives no
// picture for still gets one through SeerrNG's artist-image / album-art lookups.

const SHOTS = process.env.LUMEN_SHOT_DIR;
const SHOT_NAME = process.env.LUMEN_ART_SHOT ?? 'search-art';
const DESKTOP = 1040;
const ARTIST = '945725d3-e3ef-41bf-ab1b-58d8d53d032b';
const ALBUM = 'aaa08b81-f0c0-49e2-a55d-7744100c556f';
// a 2×2 grey PNG, so every picture route answers with a real image
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGNoaGj4z8DAwMDAxMDAAAAtWQQB2D3qdwAAAABJRU5ErkJggg==',
  'base64'
);

const ndjson = (events: unknown[]) =>
  events.map((event) => JSON.stringify(event)).join('\n') + '\n';

const FATHER_OF_PEACE = {
  mediaType: 'artist',
  id: ARTIST,
  name: 'Father of Peace',
  artistThumb: null,
  matchScore: 95,
};
const YEAR_OF_MADNESS = {
  mediaType: 'album',
  id: ALBUM,
  title: 'The Year of Madness',
  'first-release-date': '2024-09-20',
  'artist-credit': [{ name: 'Father of Peace' }],
  posterPath:
    'https://archive.org/download/mbid-c9d8d2cf-877d-4c76-be74-9cba0b454737/mbid-c9d8d2cf-877d-4c76-be74-9cba0b454737-45857369866_thumb250.jpg',
  matchScore: 80,
};

async function fixtures(page: Page, pictures: string[]) {
  await page.route('**/lumen-config.json', (r) => r.fulfill({ json: {} }));
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/lumen(?=\/)/, '').slice(7);
    if (path === '/auth/me')
      return route.fulfill({
        json: { id: 1, displayName: 'Owner', permissions: 2 },
      });
    if (path === '/settings/public')
      return route.fulfill({
        json: {
          applicationTitle: 'SeerrNG',
          booksEnabled: true,
          musicEnabled: true,
          enabledMediaCategories: { music: true },
        },
      });
    if (path === '/service/music')
      return route.fulfill({
        json: [
          { id: 0, name: 'Aurral', isDefault: true, backendType: 'aurral' },
        ],
      });
    if (path === '/search/suggest') {
      const q = url.searchParams.get('q') ?? '';
      return route.fulfill({
        json: {
          query: q,
          queries: [],
          // what the live index answers for "father of pe": the artist with no
          // picture, an album with an archive.org cover, a book cover and a TMDB poster
          people: [
            {
              mediaType: 'artist',
              id: ARTIST,
              title: 'Father of Peace',
              source: 'learned',
            },
          ],
          titles: [
            {
              mediaType: 'movie',
              id: 52068,
              title: 'Pendragon: Sword of His Father',
              year: '2008',
              posterPath: '/qedWRgTDzSYpxELUeWGMdXXeVHD.jpg',
              source: 'learned',
            },
            {
              mediaType: 'album',
              id: ALBUM,
              title: 'The Year of Madness',
              year: '2024',
              subtitle: 'Father of Peace',
              image: YEAR_OF_MADNESS.posterPath,
              source: 'learned',
            },
            {
              mediaType: 'book',
              id: 'OL15358691W',
              title: 'Religion is the father and mother of supreme peace',
              year: '2006',
              image: 'https://covers.openlibrary.org/b/id/8291547-S.jpg',
              source: 'learned',
            },
          ],
        },
      });
    }
    if (path === '/search/stream') {
      const query = url.searchParams.get('query') ?? '';
      return route.fulfill({
        status: 200,
        contentType: 'application/x-ndjson',
        body: ndjson([
          {
            type: 'intent',
            query,
            intent: { kind: 'title', entity: query, sections: [], matched: [] },
          },
          {
            type: 'results',
            group: 'music',
            page: 1,
            totalPages: 1,
            totalResults: 2,
            results: [FATHER_OF_PEACE, YEAR_OF_MADNESS],
            topResult: {
              kind: 'title',
              reason: 'match',
              item: FATHER_OF_PEACE,
              works: [],
            },
          },
          {
            type: 'done',
            totalPages: 1,
            partial: false,
            failedSources: [],
            elapsedMs: 200,
          },
        ]),
      });
    }
    return route.fulfill({
      json: { page: 1, totalPages: 1, totalResults: 0, results: [] },
    });
  });
  // every picture route answers with an image (registered last, so it wins)
  await page.route(
    /\/(api\/v1\/music\/(artist-image|album-art)\/|imageproxy\/)/,
    (route) => {
      pictures.push(new URL(route.request().url()).pathname);
      return route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: PNG,
      });
    }
  );
}

const desktop = (page: Page) => (page.viewportSize()?.width ?? 0) >= DESKTOP;

test('suggestions show artist photos, album covers and book covers', async ({
  page,
}, info) => {
  const pictures: string[] = [];
  await fixtures(page, pictures);
  await page.goto(testAppPath('/search'));
  const box = page.locator(desktop(page) ? '#tq' : '#sq');
  await box.click();
  await box.pressSequentially('father of pe', { delay: 15 });
  const list = page.getByRole('listbox', { name: 'Search suggestions' });
  await expect(list).toBeVisible();
  const row = (name: RegExp) => list.getByRole('option', { name }).first();
  await expect(row(/Father of Peace/)).toBeVisible();
  // let the pictures load before the screenshot
  await page.waitForTimeout(300);
  if (SHOTS)
    await page.screenshot({
      path: `${SHOTS}/${SHOT_NAME}-suggestions-${info.project.name}.png`,
    });
  for (const [name, route] of [
    [/Father of Peace/, `/api/v1/music/artist-image/${ARTIST}`],
    [/The Year of Madness/, `/api/v1/music/album-art/${ALBUM}`],
    [/Religion is the father/, '/imageproxy/openlibrarycovers/'],
    [/Pendragon/, '/imageproxy/tmdb/'],
  ] as const) {
    const img = row(name).locator('img');
    await expect(img).toHaveCount(1);
    await expect(img).toHaveAttribute('src', new RegExp(route));
  }
});

test('the top result and the Artists section show the artist photo', async ({
  page,
}, info) => {
  const pictures: string[] = [];
  await fixtures(page, pictures);
  await page.goto(testAppPath('/search?q=father%20of%20peace'));
  const top = page.getByRole('region', { name: 'Top result' });
  await expect(top).toBeVisible();
  await page.waitForTimeout(300);
  if (SHOTS)
    await page.screenshot({
      path: `${SHOTS}/${SHOT_NAME}-top-${info.project.name}.png`,
    });
  const topImg = top.locator('img.top-result-img');
  await expect(topImg).toHaveAttribute(
    'src',
    new RegExp(`/api/v1/music/artist-image/${ARTIST}`)
  );
  await expect(topImg).toHaveClass(/round/);
  const artists = page.locator('section', {
    has: page.getByRole('heading', { name: 'Artists', exact: true }),
  });
  await expect(
    artists.getByRole('link', { name: /Father of Peace/ }).locator('img')
  ).toHaveAttribute('src', new RegExp(`/api/v1/music/artist-image/${ARTIST}`));
  // album cards: a Cover Art Archive link goes through the album-art lookup
  const albums = page.locator('section', {
    has: page.getByRole('heading', { name: 'Albums', exact: true }),
  });
  await expect(albums.locator('img').first()).toHaveAttribute(
    'src',
    new RegExp(`/api/v1/music/album-art/${ALBUM}`)
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1
    )
  ).toBe(true);
});
