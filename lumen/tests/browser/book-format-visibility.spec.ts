import { expect, test, type Page } from '@playwright/test';
import { openPhoneSections } from './phoneSections';
import { testAppPath } from './testAppPath';

const paged = (results: unknown[] = []) => ({
  page: 1,
  totalPages: 1,
  totalResults: results.length,
  results,
});
const audioBook = {
  id: 'bookshelf:7:aGM6NDI',
  mediaType: 'book',
  bookFormat: 'audiobook',
  title: 'An Audio Story',
  author: 'A. Narrator',
  posterPath: '/covers/audio-story.png',
};

async function audiobookHousehold(
  page: Page,
  options: { ebooks?: boolean; audioGate?: Promise<void> } = {}
) {
  const calls: URL[] = [];
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    calls.push(url);
    const endpoint = url.pathname
      .replace(/^\/lumen(?=\/)/, '')
      .replace(/^\/api\/v1/, '');
    if (endpoint === '/auth/me')
      return route.fulfill({
        json: { id: 1, displayName: 'Audiobook household', permissions: 2 },
      });
    if (endpoint === '/user/1/settings/main')
      return route.fulfill({ json: { enabledMediaCategories: {} } });
    if (endpoint === '/settings/public')
      return route.fulfill({
        json: {
          applicationTitle: 'SeerrNG',
          booksEnabled: true,
          ebookServiceEnabled: options.ebooks === true,
          audiobookServiceEnabled: true,
          readmeabookEnabled: false,
          enabledMediaCategories: {
            movie: true,
            tv: true,
            ebook: true,
            audiobook: true,
            music: false,
            comic: false,
            magazine: false,
            sports: false,
            game: false,
            adult: false,
          },
        },
      });
    if (endpoint === '/lumen/configuration')
      return route.fulfill({
        json: { defaults: { showBooks: true } },
      });
    if (endpoint === '/search/stream')
      return route.fulfill({
        contentType: 'application/x-ndjson',
        body:
          [
            {
              type: 'results',
              group: 'video',
              page: 1,
              totalPages: 1,
              totalResults: 1,
              results: [
                {
                  id: 42,
                  mediaType: 'movie',
                  title: 'Immediate Movie',
                  releaseDate: '2026-01-01',
                  posterPath: null,
                },
              ],
            },
            { type: 'done', totalPages: 1, failedSources: [] },
          ]
            .map((event) => JSON.stringify(event))
            .join('\n') + '\n',
      });
    if (endpoint === '/discover/books') {
      if (url.searchParams.get('format') === 'audiobook') {
        await options.audioGate;
        return route.fulfill({ json: paged([audioBook]) });
      }
      return route.fulfill({ json: paged() });
    }
    if (endpoint === '/book/library') return route.fulfill({ json: paged() });
    if (endpoint === '/book-recommendations')
      return route.fulfill({ json: { available: false, code: 'no-token' } });
    if (endpoint.startsWith('/discover/genreslider/'))
      return route.fulfill({ json: [] });
    if (endpoint.startsWith('/settings/')) return route.fulfill({ json: {} });
    return route.fulfill({ json: paged() });
  });
  return calls;
}

test('an audiobook-only household has no ebook entry points or discovery requests', async ({
  page,
}, info) => {
  const calls = await audiobookHousehold(page);
  await page.goto(testAppPath('/'));
  const discovery = page.locator('main .navchips');
  await expect(
    discovery.getByRole('link', { name: 'Audiobooks', exact: true })
  ).toBeVisible();
  await expect(
    discovery.getByRole('link', { name: 'Books', exact: true })
  ).toHaveCount(0);
  await expect(
    page.locator('.side a').filter({ hasText: 'Book Recommendations' })
  ).toHaveAttribute(
    'href',
    testAppPath('/books/recommendations?format=audiobook')
  );
  await page.screenshot({ path: info.outputPath('audio-only-discover.png') });

  await discovery
    .getByRole('link', { name: 'Audiobooks', exact: true })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Audiobooks', exact: true })
  ).toBeVisible();
  await expect(page.getByRole('group', { name: 'Format' })).toHaveCount(0);
  await expect(
    page
      .locator('main')
      .getByRole('link', { name: 'Book Recommendations', exact: true })
  ).toHaveAttribute(
    'href',
    testAppPath('/books/recommendations?format=audiobook')
  );
  await page.screenshot({ path: info.outputPath('audio-only-books.png') });

  await page.goto(testAppPath('/search?q=story'));
  const scopes = page.getByRole('group', { name: 'Search in', exact: true });
  await expect(
    scopes.getByRole('button', { name: 'Audiobooks' })
  ).toBeVisible();
  await expect(
    scopes.getByRole('button', { name: 'Books', exact: true })
  ).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Audiobooks', exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: /An Audio Story/ }).first()
  ).toBeVisible();
  expect(calls.some((url) => url.pathname.endsWith('/discover/books'))).toBe(
    true
  );
  expect(
    calls.some(
      (url) =>
        url.pathname.endsWith('/discover/books') &&
        url.searchParams.get('format') === 'ebook'
    )
  ).toBe(false);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth
    )
  ).toBe(true);
  await page.screenshot({ path: info.outputPath('audio-only-search.png') });
});

test('video search is visible while the audiobook provider is still pending', async ({
  page,
}, info) => {
  let releaseAudio = () => {};
  const audioGate = new Promise<void>((resolve) => {
    releaseAudio = resolve;
  });
  const calls = await audiobookHousehold(page, { audioGate });
  try {
    await page.goto(testAppPath('/search?q=story'));
    await expect(
      page.getByRole('link', { name: /Immediate Movie/ }).first()
    ).toBeVisible();
    await expect
      .poll(() => calls.some((url) => url.pathname.endsWith('/discover/books')))
      .toBe(true);
    await expect(
      page.getByRole('link', { name: /An Audio Story/ })
    ).toHaveCount(0);
    await page.screenshot({
      path: info.outputPath('video-before-audiobooks.png'),
    });
    releaseAudio();
    await expect(
      page.getByRole('link', { name: /An Audio Story/ }).first()
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: /Immediate Movie/ }).first()
    ).toBeVisible();
  } finally {
    releaseAudio();
  }
});

test('households with both formats keep the format switch', async ({
  page,
}) => {
  await audiobookHousehold(page, { ebooks: true });
  await page.goto(testAppPath('/audiobooks'));
  const formats = page.getByRole('group', { name: 'Format' });
  await expect(formats.getByRole('link', { name: 'Ebooks' })).toBeVisible();
  await expect(
    formats.getByRole('link', { name: 'Audiobooks' })
  ).toHaveAttribute('aria-current', 'page');
  await formats.getByRole('link', { name: 'Ebooks' }).click();
  await expect(
    page.getByRole('heading', { name: 'Books', exact: true })
  ).toBeVisible();
});

test('returning from settings opens the searchable administration directory', async ({
  page,
}) => {
  await audiobookHousehold(page);
  await page.goto(testAppPath('/admin/general'));
  await openPhoneSections(page);
  await page
    .locator('main header')
    .getByRole('link', { name: 'Administration', exact: true })
    .click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(
    page.getByRole('searchbox', { name: 'Search Settings' })
  ).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Administration Categories' })
  ).toBeVisible();
});
