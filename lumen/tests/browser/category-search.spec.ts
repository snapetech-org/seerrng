import { expect, test, type Page } from '@playwright/test';
import { openDiscoveryFilters } from './discoveryFilters';
import { testAppPath } from './testAppPath';

// Section pages search with the same smart suggestions as the top search box: Music suggests
// artists, albums and songs from the music search, Podcasts suggests shows from the podcast
// search, and the top box narrows to the section it is on.

const SHOTS = process.env.LUMEN_SHOT_DIR;
const RADIOHEAD = 'a74b1b7f-71a5-4011-9441-d0b5e4122711';
const OK_COMPUTER = 'b1392450-e666-3926-a536-22c65f834433';
const IN_RAINBOWS = '6e335887-60ba-38f0-95af-fae7774336bf';
const DESKTOP = 1040;

type Asked = { music: string[]; podcast: string[]; artist: string[] };

async function fixtures(page: Page, asked: Asked) {
  await page.route('**/lumen-config.json', (r) => r.fulfill({ json: {} }));
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/lumen(?=\/)/, '').slice(7);
    const q = url.searchParams.get('q') ?? '';
    if (path === '/auth/me')
      return route.fulfill({
        json: { id: 1, displayName: 'Owner', permissions: 2 },
      });
    if (path === '/settings/public')
      return route.fulfill({
        json: {
          applicationTitle: 'SeerrNG',
          musicEnabled: true,
          trackRequestsEnabled: true,
          enabledMediaCategories: { music: true },
        },
      });
    if (path === '/service/music')
      return route.fulfill({
        json: [
          { id: 0, name: 'Aurral', isDefault: true, backendType: 'aurral' },
        ],
      });
    if (path === '/music/track-requests/status')
      return route.fulfill({ json: { aurralConfigured: true } });
    if (path === '/music/discover/trending')
      return route.fulfill({ json: { tracks: [], albums: [], artists: [] } });
    if (path === '/music/discover/genres')
      return route.fulfill({ json: { tags: [] } });
    if (path === '/music/search') {
      asked.music.push(q);
      const known = q.toLowerCase().startsWith('radio');
      return route.fulfill({
        json: {
          top: known
            ? {
                type: 'artist',
                mbid: RADIOHEAD,
                name: 'Radiohead',
                image: null,
                inLibrary: true,
              }
            : null,
          artists: known
            ? [
                {
                  mbid: 'ffffffff-0000-0000-0000-000000000001',
                  name: 'Radio Moscow',
                  image: null,
                  inLibrary: false,
                },
                {
                  mbid: RADIOHEAD,
                  name: 'Radiohead',
                  image: null,
                  inLibrary: true,
                },
              ]
            : [],
          albums: known
            ? [
                {
                  mbid: OK_COMPUTER,
                  title: 'OK Computer',
                  artistName: 'Radiohead',
                  artistMbid: RADIOHEAD,
                  primaryType: 'Album',
                  releaseDate: '1997-05-21',
                  coverUrl: null,
                  inLibrary: true,
                },
              ]
            : [],
          tracks: known
            ? [
                {
                  title: 'Weird Fishes/Arpeggi',
                  artistName: 'Radiohead',
                  artistMbid: RADIOHEAD,
                  albumTitle: 'In Rainbows',
                  albumMbid: IN_RAINBOWS,
                  durationMs: 318000,
                  coverUrl: null,
                  inLibrary: false,
                },
              ]
            : [],
          correctedQuery: q === 'radiohed' ? 'radiohead' : null,
        },
      });
    }
    if (path === '/podcast/status')
      return route.fulfill({
        json: { configured: true, libraryName: 'Podcasts', canManage: true },
      });
    if (path === '/podcast/search') {
      asked.podcast.push(q);
      return route.fulfill({
        json: {
          results: q.toLowerCase().startsWith('seri')
            ? [
                {
                  itunesId: 2,
                  title: 'Serial Killers',
                  author: 'Parcast',
                  coverUrl: null,
                  feedUrl: 'https://feeds.example.com/killers',
                  episodeCount: 300,
                  inLibrary: false,
                  libraryItemId: null,
                },
                {
                  itunesId: 1,
                  title: 'Serial',
                  author: 'Serial Productions',
                  coverUrl: null,
                  feedUrl: 'https://feeds.example.com/serial',
                  episodeCount: 50,
                  inLibrary: true,
                  libraryItemId: 'show-serial',
                },
              ]
            : [],
        },
      });
    }
    if (path === '/podcast/library')
      return route.fulfill({
        json: { total: 0, page: 1, limit: 96, results: [] },
      });
    if (path === '/search' && url.searchParams.get('type') === 'artist') {
      asked.artist.push(url.searchParams.get('query') ?? '');
      return route.fulfill({
        json: { page: 1, totalPages: 1, totalResults: 0, results: [] },
      });
    }
    if (path === '/search/suggest')
      return route.fulfill({
        json: {
          query: q,
          queries: [
            { text: 'Nate Bargatze stand-up specials', kind: 'intent' },
          ],
          people: [
            { mediaType: 'person', id: 1000001, title: 'Nate Bargatze' },
          ],
          titles: [
            {
              mediaType: 'movie',
              id: 2000001,
              title: 'Nate Bargatze: Hello World',
              year: '2023',
            },
            { mediaType: 'tv', id: 3000001, title: 'Nate Show', year: '2021' },
          ],
        },
      });
    return route.fulfill({
      json: { page: 1, totalPages: 1, totalResults: 0, results: [] },
    });
  });
}

const desktop = (page: Page) => (page.viewportSize()?.width ?? 0) >= DESKTOP;

/** The search box a person uses on this page: the top bar on desktop, the page's own on phones. */
const searchBox = (page: Page, pageBox: string) =>
  desktop(page) ? page.locator('#tq') : page.locator(`${pageBox} input`);

async function expectFits(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const list = page.getByRole('listbox', { name: 'Search suggestions' });
  const box = await list.boundingBox();
  const width = page.viewportSize()?.width ?? 0;
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(width);
  for (const option of await list.getByRole('option').all()) {
    const size = await option.boundingBox();
    expect(size!.height).toBeGreaterThanOrEqual(44);
  }
}

async function shot(
  page: Page,
  name: string,
  info: { project: { name: string } }
) {
  if (!SHOTS) return;
  await page.screenshot({ path: `${SHOTS}/${name}-${info.project.name}.png` });
}

test.describe('Music page search', () => {
  test('suggests artists, albums and songs, and opens the picked artist', async ({
    page,
  }, info) => {
    const asked: Asked = { music: [], podcast: [], artist: [] };
    await fixtures(page, asked);
    await page.goto(testAppPath('/music'));
    const box = searchBox(page, '.music-page-search');
    await box.click();
    await box.pressSequentially('radiohead', { delay: 20 });
    const list = page.getByRole('listbox', { name: 'Search suggestions' });
    await expect(list).toBeVisible();
    await expect(list.getByRole('group', { name: 'Artists' })).toBeVisible();
    await expect(list.getByRole('group', { name: 'Albums' })).toBeVisible();
    await expect(list.getByRole('group', { name: 'Songs' })).toBeVisible();
    // the top result leads the artists
    const firstArtist = list.locator('[data-group="people"]').first();
    await expect(firstArtist).toContainText('Radiohead');
    await expect(firstArtist).toContainText('In library');
    await expect(
      list.locator('[data-group="titles"]', { hasText: 'OK Computer' })
    ).toContainText('1997 · Radiohead');
    await expect(
      list.locator('[data-group="songs"]', { hasText: 'Weird Fishes' })
    ).toContainText('Radiohead · In Rainbows');
    // the suggestions and the page's results share one search for the finished word
    await expect(page.locator('#music-stab-all')).toBeVisible();
    expect(asked.music.filter((q) => q === 'radiohead')).toHaveLength(1);
    expect(asked.music.length).toBeLessThan(4);
    await expectFits(page);
    await shot(page, 'music-suggestions', info);

    await box.press('ArrowDown');
    await expect(firstArtist).toHaveAttribute('aria-selected', 'true');
    await box.press('Enter');
    await expect(page).toHaveURL(new RegExp(`/artist/${RADIOHEAD}$`));
  });

  test('a song opens its album, and a correction searches', async ({
    page,
  }) => {
    const asked: Asked = { music: [], podcast: [], artist: [] };
    await fixtures(page, asked);
    await page.goto(testAppPath('/music'));
    const box = searchBox(page, '.music-page-search');
    await box.click();
    await box.fill('radiohed');
    const correction = page.getByRole('option', {
      name: /Did you mean radiohead/,
    });
    await expect(correction).toBeVisible();
    await correction.click();
    await expect(page).toHaveURL(/\/music\?q=radiohead/);
    await expect(box).toHaveValue('radiohead');

    await box.click();
    await box.fill('radiohea');
    const song = page.locator('[role="option"][data-group="songs"]');
    await expect(song).toBeVisible();
    await song.click();
    await expect(page).toHaveURL(new RegExp(`/music/${IN_RAINBOWS}$`));
  });

  test('the artist filter suggests artists and filters by the picked one', async ({
    page,
  }, info) => {
    const asked: Asked = { music: [], podcast: [], artist: [] };
    await fixtures(page, asked);
    // a genre from a Home shelf opens the catalog with its filters
    await page.goto(testAppPath('/music?catalog=1&genre=rock'));
    await openDiscoveryFilters(page);
    const field = page.getByRole('searchbox', { name: 'Artist', exact: true });
    await field.click();
    await field.pressSequentially('radiohead', { delay: 20 });
    const list = page.getByRole('listbox', { name: 'Search suggestions' });
    await expect(list).toBeVisible();
    // artists only, the closest name first
    await expect(list.locator('[data-group="titles"]')).toHaveCount(0);
    await expect(list.locator('[data-group="songs"]')).toHaveCount(0);
    await expect(list.locator('[role="option"]').first()).toContainText(
      'Radiohead'
    );
    await expectFits(page);
    await shot(page, 'music-artist-filter', info);
    await list.locator('[role="option"]').first().click();
    await expect(page).toHaveURL(new RegExp(`artistId=${RADIOHEAD}`));
    await expect(page).toHaveURL(/artist=Radiohead/);
  });
});

test.describe('Podcasts page search', () => {
  test('suggests shows, yours first, and opens the picked one', async ({
    page,
  }, info) => {
    const asked: Asked = { music: [], podcast: [], artist: [] };
    await fixtures(page, asked);
    await page.goto(testAppPath('/podcasts'));
    const box = searchBox(page, '.music-page-search');
    await box.click();
    await box.pressSequentially('serial', { delay: 20 });
    const list = page.getByRole('listbox', { name: 'Search suggestions' });
    await expect(list).toBeVisible();
    await expect(list.getByRole('group', { name: 'Shows' })).toBeVisible();
    const first = list.locator('[role="option"]').first();
    await expect(first).toContainText('Serial Productions');
    await expect(first).toContainText('In library');
    await expectFits(page);
    await shot(page, 'podcast-suggestions', info);
    // the page's results and the suggestions share one search (iTunes is rate limited)
    await expect(
      page.getByRole('heading', { name: 'In your podcasts' })
    ).toBeVisible();
    expect(asked.podcast.filter((q) => q === 'serial')).toHaveLength(1);
    await first.click();
    await expect(page).toHaveURL(/\/podcasts\/show-serial$/);
  });
});

test.describe('top search box on section pages', () => {
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) < DESKTOP,
    'the top search box is the desktop search'
  );

  test('narrows the suggestions to the section', async ({ page }) => {
    const asked: Asked = { music: [], podcast: [], artist: [] };
    await fixtures(page, asked);
    const list = page.getByRole('listbox', { name: 'Search suggestions' });
    const box = page.locator('#tq');

    await page.goto(testAppPath('/movies'));
    await box.click();
    await box.fill('nate');
    await expect(list).toBeVisible();
    await expect(list.getByText('Nate Bargatze: Hello World')).toBeVisible();
    await expect(
      list.getByText('Nate Bargatze stand-up specials')
    ).toBeVisible();
    await expect(list.getByText('Nate Show')).toHaveCount(0);

    await page.goto(testAppPath('/series'));
    await box.click();
    await box.fill('nate');
    await expect(list.getByText('Nate Show')).toBeVisible();
    await expect(list.getByText('Nate Bargatze: Hello World')).toHaveCount(0);

    await page.goto(testAppPath('/discover'));
    await box.click();
    await box.fill('nate');
    await expect(list.getByText('Nate Show')).toBeVisible();
    await expect(list.getByText('Nate Bargatze: Hello World')).toBeVisible();
  });
});
