import { expect, test, type Page } from '@playwright/test';
import { testAppPath } from './testAppPath';

// The Search page's All results show podcast shows (the streamed search's podcasts group)
// when an Audiobookshelf podcast library is set up, and the Books box suggests real books
// and authors (the suggestion index asks Open Library for its kinds).

const SHOTS = process.env.LUMEN_SHOT_DIR;
const DESKTOP = 1040;

const ndjson = (events: unknown[]) =>
  events.map((event) => JSON.stringify(event)).join('\n') + '\n';

const DAILY = {
  mediaType: 'podcast',
  id: 'li_daily',
  itunesId: '1200361736',
  title: 'The Daily',
  author: 'The New York Times',
  coverUrl: null,
  feedUrl: 'https://feeds.example.com/daily',
  episodeCount: 2795,
  inLibrary: true,
  libraryItemId: 'li_daily',
  following: true,
};
const DAILY_SHOW = {
  mediaType: 'podcast',
  id: '42',
  itunesId: '42',
  title: 'The Daily Show: Ears Edition',
  author: 'Comedy Central',
  coverUrl: null,
  feedUrl: 'https://feeds.example.com/tds',
  episodeCount: 900,
  inLibrary: false,
  libraryItemId: null,
};
const DAILY_FILM = {
  id: 4000002,
  mediaType: 'movie',
  title: 'The Daily Grind',
  releaseDate: '2019-03-01',
  posterPath: null,
  matchScore: 60,
};

type Asked = { streams: string[]; suggest: string[] };

async function fixtures(
  page: Page,
  asked: Asked,
  { podcasts = true }: { podcasts?: boolean } = {}
) {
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
        json: { applicationTitle: 'SeerrNG', booksEnabled: true },
      });
    if (path === '/podcast/status')
      return route.fulfill({
        json: { configured: podcasts, libraryName: 'Podcasts' },
      });
    if (path === '/search/stream') {
      asked.streams.push(url.search);
      const query = url.searchParams.get('query') ?? '';
      const groups = (url.searchParams.get('groups') ?? '').split(',');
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
            group: 'video',
            page: 1,
            totalPages: 1,
            totalResults: 1,
            results: [DAILY_FILM],
          },
          ...(groups.includes('podcasts')
            ? [
                {
                  type: 'results',
                  group: 'podcasts',
                  page: 1,
                  totalPages: 1,
                  totalResults: 2,
                  results: [DAILY, DAILY_SHOW],
                },
              ]
            : []),
          {
            type: 'done',
            totalPages: 1,
            partial: false,
            failedSources: [],
            elapsedMs: 300,
          },
        ]),
      });
    }
    if (path === '/search/suggest') {
      const q = url.searchParams.get('q') ?? '';
      const types = url.searchParams.get('types') ?? '';
      asked.suggest.push(types);
      const books = !types || types.includes('book');
      return route.fulfill({
        json: {
          query: q,
          queries: [],
          people: books
            ? [
                {
                  mediaType: 'author',
                  id: 'OL1394865A',
                  title: 'Brandon Sanderson',
                  subtitle: 'Mistborn',
                  source: 'learned',
                },
              ]
            : [],
          titles: books
            ? [
                {
                  mediaType: 'book',
                  id: 'OL15358691W',
                  title: 'The Final Empire',
                  year: '2006',
                  subtitle: 'Brandon Sanderson',
                  source: 'learned',
                },
                {
                  mediaType: 'book',
                  id: 'OL5738148W',
                  title: 'The Way of Kings',
                  year: '2010',
                  subtitle: 'Brandon Sanderson',
                  source: 'learned',
                },
              ]
            : [],
        },
      });
    }
    return route.fulfill({
      json: { page: 1, totalPages: 1, totalResults: 0, results: [] },
    });
  });
}

const desktop = (page: Page) => (page.viewportSize()?.width ?? 0) >= DESKTOP;

async function shot(
  page: Page,
  name: string,
  info: { project: { name: string } }
) {
  if (!SHOTS) return;
  await page.screenshot({ path: `${SHOTS}/${name}-${info.project.name}.png` });
}

test('All results show a Podcasts section that opens the show or its preview', async ({
  page,
}, info) => {
  const asked: Asked = { streams: [], suggest: [] };
  await fixtures(page, asked);
  await page.goto(testAppPath('/search?q=the%20daily'));
  const section = page.locator('section', {
    has: page.getByRole('heading', { name: 'Podcasts', exact: true }),
  });
  await expect(section).toBeVisible();
  const daily = section.getByRole('link', { name: /^The Daily$/ }).first();
  await expect(daily).toBeVisible();
  await expect(section.getByText('In your podcasts')).toBeVisible();
  await expect(
    section.getByRole('link', { name: /The Daily Show: Ears Edition/ }).first()
  ).toBeVisible();
  // the other sections still show
  await expect(
    page.getByRole('heading', { name: 'Movies', exact: true })
  ).toBeVisible();
  expect(asked.streams[0]).toMatch(/groups=[^&]*podcasts/);
  // phone-safe: the page never scrolls sideways
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1
    )
  ).toBe(true);
  await section.scrollIntoViewIfNeeded();
  await shot(page, 'search-podcasts', info);
  await page.screenshot({ path: info.outputPath('search-podcasts.png') });
  await expect(
    section.getByRole('link', { name: /The Daily Show: Ears Edition/ }).first()
  ).toHaveAttribute(
    'href',
    /\/podcasts\/preview\?feed=https%3A%2F%2Ffeeds\.example\.com%2Ftds$/
  );
  await daily.click();
  await expect(page).toHaveURL(/\/podcasts\/li_daily$/);
});

test('no Podcasts section or podcasts search without a podcast library', async ({
  page,
}) => {
  const asked: Asked = { streams: [], suggest: [] };
  await fixtures(page, asked, { podcasts: false });
  await page.goto(testAppPath('/search?q=the%20daily'));
  await expect(
    page.getByRole('heading', { name: 'Movies', exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Podcasts', exact: true })
  ).toHaveCount(0);
  expect(asked.streams.join(' ')).not.toContain('podcasts');
});

test('the Books box suggests books and authors, asking for those kinds only', async ({
  page,
}, info) => {
  const asked: Asked = { streams: [], suggest: [] };
  await fixtures(page, asked);
  let box;
  if (desktop(page)) {
    await page.goto(testAppPath('/books'));
    box = page.locator('#tq');
  } else {
    await page.goto(testAppPath('/search?f=ebook'));
    box = page.locator('#sq');
  }
  await box.click();
  await box.pressSequentially('brandon sanderson', { delay: 15 });
  const list = page.getByRole('listbox', { name: 'Search suggestions' });
  await expect(list).toBeVisible();
  await expect(
    list.getByRole('option', { name: /The Final Empire/ })
  ).toBeVisible();
  await expect(
    list.getByRole('option', { name: /Brandon Sanderson/ }).first()
  ).toBeVisible();
  expect(asked.suggest.at(-1)).toBe('book,author');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, 'books-suggestions', info);
  await page.screenshot({ path: info.outputPath('books-suggestions.png') });
  await list.getByRole('option', { name: /The Final Empire/ }).click();
  await expect(page).toHaveURL(/\/book\/OL15358691W$/);
});
