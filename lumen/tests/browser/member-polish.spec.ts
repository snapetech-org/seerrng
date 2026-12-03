import { expect, test, type Page } from '@playwright/test';
import { testAppPath } from './testAppPath';

// Second round of what a member meets: pages they can open by URL speak to them, music links
// need music access, and a name search leads with that author.
const REQUEST_MOVIE = 262144;
const REQUEST_TV = 524288;
const MEMBER = REQUEST_MOVIE | REQUEST_TV;

const paged = (results: unknown[]) => ({
  page: 1,
  totalPages: 1,
  totalResults: results.length,
  results,
});
const ndjson = (events: unknown[]) =>
  events.map((event) => JSON.stringify(event)).join('\n') + '\n';

type Handler = (
  path: string,
  url: URL
) => { status?: number; json?: unknown; body?: string } | undefined;

async function serve(
  page: Page,
  permissions: number,
  extra: Handler = () => undefined
) {
  const asked: string[] = [];
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/lumen(?=\/)/, '').slice(7);
    asked.push(path + url.search);
    const answer = extra(path, url);
    if (answer)
      return answer.body !== undefined
        ? route.fulfill({
            status: answer.status ?? 200,
            contentType: 'application/x-ndjson',
            body: answer.body,
          })
        : route.fulfill({ status: answer.status ?? 200, json: answer.json });
    if (path === '/auth/me')
      return route.fulfill({
        json: { id: 7, displayName: 'Household', permissions },
      });
    if (path === '/settings/public')
      return route.fulfill({
        json: {
          applicationTitle: 'SeerrNG',
          mediaServerType: 1,
          booksEnabled: true,
          enabledMediaCategories: {
            movie: true,
            tv: true,
            music: true,
            book: true,
            ebook: true,
            audiobook: true,
          },
          trackRequestsEnabled: true,
        },
      });
    if (path === '/user/7/settings/main') return route.fulfill({ json: {} });
    if (path === '/request' || path === '/request/status')
      return route.fulfill({
        json: { pageInfo: { pages: 1, results: 0 }, results: [] },
      });
    if (path.startsWith('/genres/') || path.startsWith('/service/'))
      return route.fulfill({ json: [] });
    return route.fulfill({ json: paged([]) });
  });
  return asked;
}

test('admin pages opened by URL show the plain "for admins" page', async ({
  page,
}) => {
  await serve(page, MEMBER);
  for (const path of ['/downloads', '/blocklist', '/indexer-search']) {
    await page.goto(testAppPath(path));
    await expect(page.getByTestId('admin-only')).toBeVisible();
    await expect(page.getByText(/permission/i)).toHaveCount(0);
  }
});

test('member pages explain what is missing without admin words', async ({
  page,
}) => {
  const asked = await serve(page, MEMBER, (path) =>
    path === '/live-tv/status'
      ? { json: { configured: false } }
      : path === '/swipe/status'
        ? { status: 404, json: { message: 'Swipe is turned off.' } }
        : undefined
  );
  await page.goto(testAppPath('/issues'));
  await expect(page.getByTestId('not-on-account')).toBeVisible();

  await page.goto(testAppPath('/recordings'));
  await expect(page.getByTestId('not-available')).toBeVisible();
  await expect(page.getByText(/IPTV Tunerr|Settings →/)).toHaveCount(0);

  await page.goto(testAppPath('/swipe'));
  await expect(
    page.getByText('Swipe is turned off on this server. Ask your admin.')
  ).toBeVisible();

  await page.goto(testAppPath('/track-requests'));
  await expect(page.getByTestId('not-on-account')).toBeVisible();
  expect(asked.some((path) => path.startsWith('/soulseek/'))).toBe(false);
});

test('an album page offers no music app links without music access', async ({
  page,
}) => {
  const album = {
    id: '11111111-1111-1111-1111-111111111111',
    title: 'Owned Album',
    releaseDate: '2001-01-01',
    artist: { id: '22222222-2222-2222-2222-222222222222', name: 'Band' },
    tracks: [{ name: 'Song', position: 1, length: 200000 }],
    mediaInfo: { id: 5, status: 5 },
  };
  const asked = await serve(page, MEMBER, (path) =>
    path === `/music/${album.id}` ? { json: album } : undefined
  );
  await page.goto(testAppPath(`/music/${album.id}`));
  // without music access the album page is the plain account notice
  await expect(
    page.getByText('This isn’t available on your account. Ask your admin.')
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Owned Album' })).toHaveCount(
    0
  );
  await expect(page.getByRole('link', { name: /^Play / })).toHaveCount(0);
  expect(
    asked.filter(
      (path) =>
        path.startsWith('/music/track-requests/keys') ||
        path.startsWith('/music/track-requests?')
    )
  ).toEqual([]);
});

test('"penn cole" leads with the author and her books, sent as %20', async ({
  page,
}) => {
  const streamed: string[] = [];
  await serve(page, 2, (path, url) => {
    if (path === '/search/stream') {
      streamed.push(url.search);
      return {
        body: ndjson([
          {
            type: 'intent',
            query: 'penn cole',
            intent: {
              kind: 'title',
              entity: 'penn cole',
              sections: [
                'movie',
                'tv',
                'person',
                'album',
                'artist',
                'book',
                'author',
              ],
              matched: [],
            },
          },
          {
            type: 'results',
            group: 'video',
            page: 1,
            totalPages: 1,
            totalResults: 1,
            results: [
              {
                id: 9,
                mediaType: 'movie',
                title: 'The 3 Penny Opera',
                releaseDate: '1931-02-18',
              },
            ],
            correctedQuery: 'penny come',
          },
          {
            type: 'results',
            group: 'authors',
            page: 1,
            totalPages: 1,
            totalResults: 1,
            results: [
              {
                id: 'OL1A',
                provider: 'openlibrary',
                mediaType: 'author',
                name: 'Penn Cole',
              },
            ],
          },
          {
            type: 'done',
            totalPages: 1,
            partial: false,
            failedSources: [],
            elapsedMs: 300,
          },
        ]),
      };
    }
    if (path === '/discover/books')
      return {
        json: paged([
          {
            id: 'OL1W',
            mediaType: 'book',
            title: 'A Just Rebuke',
            author: 'William Penn',
            firstPublishYear: 1674,
          },
          {
            id: 'OL3W',
            mediaType: 'book',
            title: 'Spark of the Everflame',
            author: 'Penn Cole',
            firstPublishYear: 2021,
          },
          {
            id: 'OL4W',
            mediaType: 'book',
            title: 'Burn of the Everflame',
            author: 'Penn Cole',
            firstPublishYear: 2026,
          },
        ]),
      };
    return undefined;
  });
  await page.goto(testAppPath('/search?q=penn%20cole'));
  const results = page.locator('.results');
  const author = results.getByRole('heading', { name: 'Authors' });
  const movie = results.getByRole('heading', { name: 'Movies' });
  await expect(author).toBeVisible();
  await expect(movie).toBeVisible();
  const [authorBox, movieBox] = await Promise.all([
    author.boundingBox(),
    movie.boundingBox(),
  ]);
  expect(authorBox!.y).toBeLessThan(movieBox!.y);
  // her books before the 1674 pamphlet
  await expect(results.getByText('A Just Rebuke').first()).toBeAttached();
  const text = await results.innerText();
  expect(text.indexOf('Spark of the Everflame')).toBeGreaterThan(-1);
  expect(text.indexOf('Spark of the Everflame')).toBeLessThan(
    text.indexOf('A Just Rebuke')
  );
  // the typed name found its author: no "showing results for"
  await expect(page.getByText(/Showing results for/)).toHaveCount(0);
  expect(streamed.length).toBeGreaterThan(0);
  for (const search of streamed) {
    expect(search).toContain('query=penn%20cole');
    expect(search).not.toContain('+');
  }
});
