import { expect, test, type Page, type Route } from '@playwright/test';
import { testAppPath } from './testAppPath';

// A member with Request Books only (no generic Request, no manager bits).
const REQUEST_BOOK = 34359738368;
// bookshelf:<service>:<base64url(hc:<work>)>
const book = (work: number) =>
  `bookshelf:1:${Buffer.from(`hc:${work}`).toString('base64url')}`;

type Handler = (
  route: Route,
  path: string,
  url: URL
) => Promise<unknown> | unknown | undefined;

async function mockApi(
  page: Page,
  handler: Handler,
  {
    permissions = REQUEST_BOOK,
    config = {},
  }: { permissions?: number; config?: object } = {}
) {
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: config })
  );
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = decodeURIComponent(url.pathname.slice('/api/v1'.length));
    // the handler answers by fulfilling; anything it leaves gets the defaults below
    let handled = false;
    const tracked = new Proxy(route, {
      get(target, key) {
        if (key === 'fulfill')
          return (options: Parameters<Route['fulfill']>[0]) => {
            handled = true;
            return target.fulfill(options);
          };
        const value = Reflect.get(target, key);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    await handler(tracked, path, url);
    if (handled) return;
    if (path === '/auth/me')
      return route.fulfill({ json: { id: 1, permissions } });
    if (path === '/settings/public')
      return route.fulfill({
        json: {
          initialized: true,
          ebookServiceEnabled: true,
          audiobookServiceEnabled: true,
          enabledMediaCategories: { ebook: true, audiobook: true },
        },
      });
    if (path === '/user/1/settings/main')
      return route.fulfill({
        json: { enabledMediaCategories: { ebook: true, audiobook: true } },
      });
    if (path === '/user/1/quota')
      return route.fulfill({ json: { book: { limit: 0, restricted: false } } });
    return route.fulfill({ json: {} });
  });
}

test('bulk sheet reports every book, keeps owned and requested books out, and sends once', async ({
  page,
}, info) => {
  const open = { id: book(101), mediaType: 'book', title: 'Open Book' };
  const owned = {
    id: book(102),
    mediaType: 'book',
    title: 'Owned Book',
    mediaInfo: { id: 2, status: 5, availableEbookServiceIds: [1] },
  };
  const requested = {
    id: book(103),
    mediaType: 'book',
    title: 'Requested Book',
    mediaInfo: {
      id: 3,
      status: 2,
      requests: [{ id: 30, status: 1, bookFormat: 'ebook' }],
    },
  };
  const failed = {
    id: book(104),
    mediaType: 'book',
    title: 'Failed Book',
    mediaInfo: {
      id: 4,
      status: 1,
      requests: [],
      viewerFailedRequests: [{ id: 44, bookFormat: 'ebook' }],
    },
  };
  const another = {
    id: book(105),
    mediaType: 'book',
    title: 'Second Pick',
    // the search result's edition: never sent for a request
    editionId: 'hc:999',
  };
  const posts: unknown[] = [];
  const retries: string[] = [];
  await mockApi(page, async (route, path) => {
    if (path === '/author/A1')
      return route.fulfill({
        json: {
          id: 'A1',
          name: 'Fixture Author',
          works: [open, owned, requested, failed, another],
          pagination: { offset: 0, limit: 20, totalItems: 5 },
        },
      });
    if (path === '/request/bulk') {
      posts.push(route.request().postDataJSON());
      await new Promise((resolve) => setTimeout(resolve, 300));
      return route.fulfill({
        status: 207,
        json: {
          created: [{ id: 9 }],
          skipped: [],
          failed: [
            {
              mediaId: another.id,
              title: another.title,
              reason: 'The selected edition could not be verified.',
            },
          ],
          results: [
            {
              mediaId: open.id,
              title: open.title,
              outcome: 'created',
              code: 'created',
              requestId: 9,
            },
            {
              mediaId: another.id,
              title: another.title,
              outcome: 'failed',
              code: 'edition_unavailable',
              reason: 'The selected edition could not be verified.',
            },
          ],
        },
      });
    }
    if (/^\/request\/\d+\/retry$/.test(path)) {
      retries.push(path);
      return route.fulfill({ json: { id: 44, status: 2 } });
    }
    if (path === '/request' && route.request().method() === 'POST')
      throw new Error('a single request must not be sent from the sheet');
    return undefined;
  });

  await page.goto(testAppPath('/author/A1'));
  await page
    .getByRole('button', { name: 'Request Books', exact: true })
    .click();
  const sheet = page.getByRole('dialog', { name: 'Request Books' });
  await expect(
    sheet.getByRole('checkbox', { name: 'Owned Book' })
  ).toBeDisabled();
  await expect(sheet.locator('[data-state="library"]')).toContainText(
    'In library'
  );
  await expect(
    sheet.getByRole('checkbox', { name: 'Requested Book' })
  ).toBeDisabled();
  await expect(sheet.locator('[data-state="requested"]')).toContainText(
    'Requested'
  );
  await expect(
    sheet.getByRole('checkbox', { name: 'Failed Book' })
  ).toBeDisabled();
  const failedRow = sheet.locator('[data-state="failed"]');
  await expect(failedRow).toContainText('Didn’t go through');
  await sheet.getByRole('button', { name: 'Retry Failed Book' }).click();
  await expect(sheet.getByRole('status').first()).toHaveText('Trying again');
  expect(retries).toEqual(['/request/44/retry']);

  await sheet.getByLabel('Open Book').check();
  await sheet.getByLabel('Second Pick').check();
  await page.screenshot({ path: info.outputPath('bulk-member-sheet.png') });
  const submit = sheet.getByRole('button', { name: 'Request Selected Books' });
  await submit.dblclick();
  const results = sheet.getByTestId('bulk-book-results');
  // rows with room around the text, no bullets against the edge
  await expect(results).toHaveCSS('list-style-type', 'none');
  await expect(results.locator('li').first()).toHaveCSS('padding-top', '10px');
  await expect(results.locator('[data-outcome="created"]')).toContainText(
    'Open Book · Requested'
  );
  await expect(
    results.locator('[data-outcome="edition_unavailable"]')
  ).toContainText('That edition isn’t available');
  await page.screenshot({ path: info.outputPath('bulk-member-results.png') });
  expect(posts).toHaveLength(1);
  expect(posts[0]).toEqual({
    mediaType: 'book',
    format: 'ebook',
    items: [
      { mediaId: open.id, title: open.title },
      { mediaId: another.id, title: another.title },
    ],
  });
});

const seriesId = 'bookshelf-series:1:Rml4dHVyZQ';
const first = {
  id: book(111),
  mediaType: 'book',
  title: 'First Volume',
  series: [{ id: seriesId, title: 'Fixture Series', position: '1' }],
};
const second = {
  id: book(222),
  mediaType: 'book',
  title: 'Second Volume',
  series: [{ id: seriesId, title: 'Fixture Series', position: '2' }],
};
const editionsFor = (url: URL) => {
  const term = url.searchParams.get('term');
  if (term === 'work:111')
    return [
      // a companion-local copy is never picked for anyone
      {
        id: 'local:5',
        format: 'audiobook',
        language: 'eng',
        narrators: ['Jane Voice'],
        selected: true,
      },
      {
        id: 'hc:9001',
        format: 'audiobook',
        language: 'eng',
        narrators: ['Other Voice'],
      },
      {
        id: 'hc:9002',
        format: 'audiobook',
        language: 'eng',
        narrators: ['Jane Voice'],
      },
    ];
  if (term === 'work:222')
    return [
      {
        id: 'hc:9003',
        format: 'audiobook',
        language: 'eng',
        narrators: ['Other Voice'],
      },
    ];
  return [];
};

test('bulk audiobooks can keep one narrator for the series', async ({
  page,
}, info) => {
  const posts: { items: unknown[] }[] = [];
  await mockApi(page, (route, path, url) => {
    if (path === `/series/${seriesId}`)
      return route.fulfill({
        json: { id: seriesId, title: 'Fixture Series', books: [first, second] },
      });
    if (path === '/editions/series-narrators')
      return route.fulfill({
        json: {
          supported: true,
          matrix: { books: [] },
          plans: [
            {
              narrator: 'Jane Voice',
              production: 'solo',
              covered: [1],
              missing: [2],
              owned: [],
              totalBooks: 2,
              complete: false,
              otherPerformanceOnly: [2],
            },
          ],
        },
      });
    if (path === '/editions/book')
      return route.fulfill({ json: { editions: editionsFor(url) } });
    if (path === '/request/bulk') {
      posts.push(route.request().postDataJSON());
      return route.fulfill({
        status: 207,
        json: { created: [{}, {}], skipped: [], failed: [] },
      });
    }
    return undefined;
  });

  await page.goto(testAppPath(`/book-series/${encodeURIComponent(seriesId)}`));
  await page
    .getByRole('button', { name: 'Request Books', exact: true })
    .click();
  const sheet = page.getByRole('dialog', { name: 'Request Books' });
  await sheet
    .getByRole('combobox', { name: 'Format', exact: true })
    .selectOption('audiobook');
  const narration = sheet.getByRole('radiogroup', { name: 'Narrator' });
  await expect(narration.getByLabel('Any English narrator')).toBeChecked();
  await narration.getByLabel('Same narrator for the whole series').check();
  await expect(
    sheet.getByRole('combobox', { name: 'Narrator', exact: true })
  ).toHaveValue('Jane Voice');
  await expect(
    sheet.getByText('Books this narrator didn’t record get another English')
  ).toBeVisible();
  await sheet.getByLabel('First Volume').check();
  await sheet.getByLabel('Second Volume').check();
  await page.screenshot({ path: info.outputPath('bulk-same-narrator.png') });
  await sheet.getByRole('button', { name: 'Request Selected Books' }).click();
  await expect(sheet.getByRole('status')).toHaveText(
    '2 requested, 0 skipped, 0 failed.'
  );
  expect(posts).toHaveLength(1);
  expect(posts[0].items).toEqual([
    {
      mediaId: first.id,
      title: first.title,
      editionId: 'hc:9002',
      editionPolicy: 'only',
    },
    // this volume has no Jane Voice recording: another English narrator
    {
      mediaId: second.id,
      title: second.title,
      editionId: 'hc:9003',
      editionPolicy: 'either',
    },
  ]);
});

test('bulk audiobooks pin an English recording per book when narrator choice is off', async ({
  page,
}) => {
  const posts: { items: unknown[] }[] = [];
  await mockApi(
    page,
    (route, path, url) => {
      if (path === `/series/${seriesId}`)
        return route.fulfill({
          json: { id: seriesId, title: 'Fixture Series', books: [first] },
        });
      if (path === '/editions/book')
        return route.fulfill({ json: { editions: editionsFor(url) } });
      if (path === '/request/bulk') {
        posts.push(route.request().postDataJSON());
        return route.fulfill({
          status: 207,
          json: { created: [{}], skipped: [], failed: [] },
        });
      }
      return undefined;
    },
    { config: { defaults: { narratorChoice: false } } }
  );

  await page.goto(testAppPath(`/book-series/${encodeURIComponent(seriesId)}`));
  await page
    .getByRole('button', { name: 'Request Books', exact: true })
    .click();
  const sheet = page.getByRole('dialog', { name: 'Request Books' });
  await sheet
    .getByRole('combobox', { name: 'Format', exact: true })
    .selectOption('audiobook');
  await expect(sheet.getByRole('radiogroup', { name: 'Narrator' })).toHaveCount(
    0
  );
  await sheet.getByLabel('First Volume').check();
  await sheet.getByRole('button', { name: 'Request Selected Books' }).click();
  await expect(sheet.getByRole('status')).toHaveText(
    '1 requested, 0 skipped, 0 failed.'
  );
  expect(posts[0].items).toEqual([
    {
      mediaId: first.id,
      title: first.title,
      editionId: 'hc:9001',
      editionPolicy: 'either',
    },
  ]);
});

test('a book page offers Retry, not another request, after the member’s request failed', async ({
  page,
}, info) => {
  const id = book(301);
  const retries: string[] = [];
  const creates: unknown[] = [];
  let retried = false;
  await mockApi(page, (route, path) => {
    if (path === `/book/${id}`)
      return route.fulfill({
        json: {
          id,
          mediaType: 'book',
          provider: 'bookshelf',
          title: 'Burn of the Fixture',
          mediaInfo: retried
            ? {
                id: 7,
                status: 2,
                requests: [{ id: 77, status: 2, bookFormat: 'ebook' }],
              }
            : {
                id: 7,
                status: 1,
                requests: [],
                viewerFailedRequests: [{ id: 77, bookFormat: 'ebook' }],
              },
        },
      });
    if (path === '/request/77/retry') {
      retries.push(route.request().method());
      retried = true;
      return route.fulfill({ json: { id: 77, status: 2 } });
    }
    if (path === '/request' && route.request().method() === 'POST') {
      creates.push(route.request().postDataJSON());
      return route.fulfill({ status: 201, json: { id: 78 } });
    }
    return undefined;
  });

  await page.goto(testAppPath(`/book/${encodeURIComponent(id)}`));
  const retry = page
    .getByRole('button', { name: 'Retry request' })
    .filter({ visible: true })
    .first();
  await expect(retry).toBeVisible();
  await expect(
    page
      .getByRole('button', { name: 'Request ebook' })
      .filter({ visible: true })
  ).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('book-retry.png') });
  await retry.click();
  await expect(
    page.getByText('Trying Burn of the Fixture again')
  ).toBeVisible();
  expect(retries).toEqual(['POST']);
  expect(creates).toEqual([]);
});

test('a book page tells members without book access whom to ask', async ({
  page,
}, info) => {
  const id = book(401);
  await mockApi(
    page,
    (route, path) => {
      if (path === `/book/${id}`)
        return route.fulfill({
          json: {
            id,
            mediaType: 'book',
            provider: 'bookshelf',
            title: 'Locked Fixture',
          },
        });
      return undefined;
    },
    { permissions: 262144 }
  );

  await page.goto(testAppPath(`/book/${encodeURIComponent(id)}`));
  await expect(
    page.getByText('Ask your admin for book access').filter({ visible: true })
  ).toHaveCount(1);
  await expect(page.getByRole('button', { name: /^Request / })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('book-no-access.png') });
});
