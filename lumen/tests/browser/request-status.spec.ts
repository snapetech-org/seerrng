import { expect, test, type Page } from '@playwright/test';

const mount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
const appPath = (path: string) => `${mount}${path}`;

async function fixture(
  page: Page,
  status: Record<string, unknown> | undefined,
  legacy = false,
  unavailable = false,
  permissions = 2,
  options: {
    requestStatus?: number;
    quotaException?: boolean;
    differentEdition?: boolean;
  } = {}
) {
  const calls: string[] = [];
  await page.route('https://**/*', (r) => r.abort());
  await page.route('**/lumen-config.json', (r) => r.fulfill({ json: {} }));
  await page.route('**/api/v1/**', (r) => {
    const url = new URL(r.request().url());
    const path = url.pathname.slice(7);
    if (path === '/request/status')
      return r.fulfill({
        status: 404,
        json: { message: 'Legacy fixture endpoint' },
      });
    if (path === '/auth/me')
      return r.fulfill({
        json: { id: 1, displayName: 'reader', permissions },
      });
    if (path === '/user/1/settings/main')
      return r.fulfill({
        json: { locale: process.env.LUMEN_REQUEST_STATUS_LOCALE ?? 'en' },
      });
    if (path === '/settings/public')
      return r.fulfill({
        json: {
          booksEnabled: true,
          ebookServiceEnabled: true,
          audiobookServiceEnabled: true,
          enabledMediaCategories: { ebook: true, audiobook: true },
        },
      });
    if (path.startsWith('/book/'))
      return r.fulfill({
        json: { id: 'OL614W', title: 'Requested audio', author: 'Reader' },
      });
    if (path === '/request') {
      calls.push(url.search);
      if (unavailable)
        return r.fulfill({ status: 503, json: { message: 'Unavailable' } });
      if (legacy && url.searchParams.has('includeStatus'))
        return r.fulfill({
          status: 400,
          json: { message: 'Unknown parameter' },
        });
      return r.fulfill({
        json: {
          pageInfo: { pages: 1, results: 1 },
          results:
            url.searchParams.get('filter') === 'processing'
              ? []
              : [
                  {
                    id: 614,
                    type: 'book',
                    status: options.requestStatus ?? 2,
                    bookFormat: 'audiobook',
                    is4k: false,
                    ...(options.quotaException ? { quotaException: true } : {}),
                    ...(options.differentEdition
                      ? { preferredEditionId: 'provider:other-edition' }
                      : {}),
                    createdAt: '2026-11-08T12:00:00Z',
                    requestedBy: { id: 1, displayName: 'reader' },
                    media: {
                      mediaType: 'book',
                      status: 5,
                      availableEbookServiceIds: [0],
                      availableAudiobookServiceIds: [],
                      ...(options.differentEdition ? { status: 5 } : {}),
                      identifiers: [
                        { provider: 'openlibrary', value: 'OL614W' },
                      ],
                    },
                    ...(status ? { currentStatus: status } : {}),
                  },
                ],
        },
      });
    }
    return r.fulfill({ json: {} });
  });
  return calls;
}

for (const [stage, percent, word] of [
  ['searching', null, 'Searching'],
  ['library', null, 'Checking library'],
  ['downloading', 0, 'Queued'],
  ['downloading', null, 'Downloading'],
  ['downloading', -1, 'Downloading'],
  ['future-stage', null, 'Status unavailable'],
] as const) {
  test(`${stage} ${percent} uses current request truth`, async ({ page }) => {
    const calls = await fixture(page, { stage, percent });
    await page.goto(appPath('/requests?tab=active'));
    const row = page.locator('.rq').filter({ hasText: 'Requested audio' });
    await expect(row).toBeVisible();
    await expect(row.locator('.st')).toContainText(word);
    await expect(row.getByText('In library', { exact: true })).toHaveCount(0);
    expect(calls.some((q) => q.includes('includeStatus=true'))).toBeTruthy();
  });
}

test('older backend falls back without treating an ebook as audio', async ({
  page,
}) => {
  const calls = await fixture(page, undefined, true);
  await page.goto(appPath('/requests?tab=active'));
  const row = page.locator('.rq').filter({ hasText: 'Requested audio' });
  await expect(row).toBeVisible();
  await expect(row.getByText('In library', { exact: true })).toHaveCount(0);
  expect(calls.some((q) => q.includes('includeStatus=true'))).toBeTruthy();
  expect(calls.some((q) => !q.includes('includeStatus='))).toBeTruthy();
});

test('an outage does not downgrade to coarse legacy status', async ({
  page,
}) => {
  const calls = await fixture(page, undefined, false, true);
  await page.goto(appPath('/requests?tab=active'));
  await expect(page.getByRole('alert')).toContainText('Couldn’t load requests');
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect.poll(() => calls.length).toBeGreaterThan(2);
  expect(calls.every((q) => q.includes('includeStatus=true'))).toBeTruthy();
  await expect(page.getByText('In library', { exact: true })).toHaveCount(0);
});

const lifecycleRequest = (id = 700) => ({
  id,
  type: 'book',
  status: 5,
  bookFormat: 'audiobook',
  is4k: false,
  createdAt: '2026-11-08T11:00:00Z',
  seasons: [],
  requestedBy: { id: 1, displayName: 'reader' },
  media: {
    mediaType: 'book',
    tmdbId: 0,
    status: 5,
    availableAudiobookServiceIds: [0],
    identifiers: [{ provider: 'openlibrary', value: `OL${id}W` }],
  },
});
const lifecyclePage = (results: unknown[]) => ({
  pageInfo: { pages: 1, results: results.length },
  results,
});
const availableFilter = (page: Page) =>
  page
    .getByRole('group', { name: 'Which requests' })
    .getByRole('button', { name: /Available/ });

test('Available uses lifecycle membership and its count instead of coarse flags', async ({
  page,
}) => {
  const calls = await fixture(page, { stage: 'approved', percent: null });
  await page.route('**/api/v1/request/count', (r) =>
    r.fulfill({ json: { total: 2, available: 999 } })
  );
  const lifecyclePages: string[] = [];
  await page.route('**/api/v1/request/status?**', (r) => {
    const query = new URL(r.request().url()).searchParams;
    lifecyclePages.push(`${query.get('skip')}:${query.get('take')}`);
    const first = query.get('skip') === '0';
    return r.fulfill({
      json: first
        ? lifecyclePage([
            {
              request: lifecycleRequest(),
              status: { stage: 'available', percent: null },
            },
          ])
        : { pageInfo: { pages: 1, results: 1 }, results: [] },
    });
  });
  await page.goto(appPath('/requests?tab=everyone&show=available'));
  const row = page.locator('.rq');
  await expect(row).toHaveCount(1);
  await expect(row.getByText('In library', { exact: true })).toBeVisible();
  await expect(availableFilter(page)).toHaveText('Available1');
  // the first 20 come as two small pages asked for together, each once
  expect(lifecyclePages.sort()).toEqual(['0:15', '15:5']);
  expect(
    calls.some((q) => new URLSearchParams(q).get('filter') === 'available')
  ).toBe(false);
});

test('a completed coarse flag cannot place missing audio in Available', async ({
  page,
}) => {
  const calls = await fixture(page, { stage: 'approved', percent: null });
  await page.route('**/api/v1/request/status?**', (r) =>
    r.fulfill({ json: lifecyclePage([]) })
  );
  await page.goto(appPath('/requests?tab=everyone&show=available'));
  await expect(page.getByText('Nothing here', { exact: true })).toBeVisible();
  await expect(page.locator('.rq')).toHaveCount(0);
  await expect(availableFilter(page)).toHaveText('Available0');
  expect(
    calls.some((q) => new URLSearchParams(q).get('filter') === 'available')
  ).toBe(false);
});

for (const everyone of [false, true])
  test(`an audio download remains visible despite ebook aggregate availability (${everyone ? 'everyone' : 'own older request'})`, async ({
    page,
  }) => {
    await fixture(page, { stage: 'approved', percent: null });
    await page.route('**/api/v1/request/count', (r) =>
      r.fulfill({ json: { processing: 999 } })
    );
    const row = {
      ...lifecycleRequest(),
      status: 2,
      media: {
        ...lifecycleRequest().media,
        availableAudiobookServiceIds: [],
        availableEbookServiceIds: [0],
        audiobookDownloadStatus: [{ size: 100, sizeLeft: 58 }],
      },
    };
    await page.route('**/api/v1/request/status?**', (r) =>
      r.fulfill({
        json: lifecyclePage([
          { request: row, status: { stage: 'downloading', percent: 42 } },
        ]),
      })
    );
    await page.goto(
      appPath(everyone ? '/requests?tab=everyone&show=processing' : '/requests')
    );
    const download = page.locator('.rq').filter({
      has: page.locator(`a[href="${appPath('/book/OL700W?f=audio')}"]`),
    });
    await expect(download).toBeVisible();
    await expect(download.locator('.st')).toContainText('Downloading 42%');
    await expect(download.getByText('In library', { exact: true })).toHaveCount(
      0
    );
    if (everyone)
      await expect(
        page
          .getByRole('group', { name: 'Which requests' })
          .getByRole('button', { name: /Downloading/ })
      ).toHaveText('Downloading1');
  });

test('legacy Available fallback rejects missing-format rows and withholds its coarse count', async ({
  page,
}) => {
  const calls = await fixture(page, undefined);
  await page.route('**/api/v1/request/count', (r) =>
    r.fulfill({ json: { available: 999 } })
  );
  await page.goto(appPath('/requests?tab=everyone&show=available'));
  await expect(page.getByText('Nothing here', { exact: true })).toBeVisible();
  await expect(page.locator('.rq')).toHaveCount(0);
  await expect(availableFilter(page)).toHaveText('Available');
  expect(
    calls.some((q) => new URLSearchParams(q).get('filter') === 'available')
  ).toBe(true);
});

for (const status of [401, 403, 503])
  test(`lifecycle filter ${status} cannot downgrade to coarse availability`, async ({
    page,
  }) => {
    const calls = await fixture(page, { stage: 'approved', percent: null });
    let lifecycleCalls = 0;
    await page.route('**/api/v1/request/status?**', (r) => {
      lifecycleCalls++;
      return r.fulfill({ status, json: { message: 'Unavailable' } });
    });
    await page.goto(appPath('/requests?tab=everyone&show=available'));
    await expect(page.getByRole('alert')).toContainText(
      'Couldn’t load requests'
    );
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect.poll(() => lifecycleCalls).toBeGreaterThan(1);
    expect(
      calls.some((q) => new URLSearchParams(q).get('filter') === 'available')
    ).toBe(false);
    await expect(page.locator('.rq')).toHaveCount(0);
  });

test('malformed successful lifecycle data does not become legacy availability', async ({
  page,
}) => {
  const calls = await fixture(page, { stage: 'approved', percent: null });
  await page.route('**/api/v1/request/status?**', (r) =>
    r.fulfill({
      json: lifecyclePage([
        {
          request: lifecycleRequest(),
          status: { stage: 'approved', percent: null },
        },
      ]),
    })
  );
  await page.goto(appPath('/requests?tab=everyone&show=available'));
  await expect(page.getByRole('alert')).toContainText('Couldn’t load requests');
  expect(
    calls.some((q) => new URLSearchParams(q).get('filter') === 'available')
  ).toBe(false);
  await expect(page.locator('.rq')).toHaveCount(0);
});

test('a double click on Cancel cancels the request once', async ({ page }) => {
  await fixture(page, undefined);
  let cancelled = false;
  let deletes = 0;
  await page.route('**/api/v1/request?**', (route) =>
    route.fulfill({
      json: {
        pageInfo: { pages: 1, results: cancelled ? 0 : 1 },
        results:
          cancelled || route.request().url().includes('filter=processing')
            ? []
            : [
                {
                  id: 614,
                  type: 'book',
                  status: 1,
                  bookFormat: 'ebook',
                  is4k: false,
                  createdAt: '2026-11-08T12:00:00Z',
                  requestedBy: { id: 1, displayName: 'reader' },
                  media: {
                    mediaType: 'book',
                    status: 2,
                    identifiers: [{ provider: 'openlibrary', value: 'OL614W' }],
                  },
                },
              ],
      },
    })
  );
  await page.route('**/api/v1/request/614', async (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    deletes += 1;
    if (cancelled)
      return route.fulfill({ status: 404, json: { message: 'Not found' } });
    cancelled = true;
    await new Promise((resolve) => setTimeout(resolve, 300));
    await route.fulfill({ status: 204 });
  });
  await page.goto(appPath('/requests?tab=active'));
  const row = page.locator('.rq').filter({ hasText: 'Requested audio' });
  await row.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel request' }).dblclick();
  await expect(page.getByText('Request cancelled')).toBeVisible();
  await expect(row).toHaveCount(0);
  await expect(page.getByText('Not found')).toHaveCount(0);
  expect(deletes).toBe(1);
});

for (const admin of [false, true]) {
  test(`live progress updates visible request rows for ${admin ? 'administrators' : 'members'}`, async ({
    page,
  }, info) => {
    const hash = 'b'.repeat(40);
    const token = admin ? hash : 'ld1_' + 'a'.repeat(32);
    await fixture(page, { stage: 'downloading', percent: 10 });
    await page.route('**/api/v1/auth/me', (route) =>
      route.fulfill({ json: { id: 1, permissions: admin ? 2 : 32 } })
    );
    await page.route('**/api/v1/request?**', (route) => {
      const url = new URL(route.request().url());
      return route.fulfill({
        json: {
          pageInfo: { pages: 1, results: 1 },
          results:
            url.searchParams.get('filter') === 'processing'
              ? []
              : [
                  {
                    id: 614,
                    type: 'book',
                    status: 2,
                    bookFormat: 'audiobook',
                    is4k: false,
                    createdAt: '2026-11-08T12:00:00Z',
                    currentStatus: { stage: 'downloading', percent: 10 },
                    media: {
                      status: 3,
                      identifiers: [
                        { provider: 'openlibrary', value: 'OL614W' },
                      ],
                      audiobookDownloadStatus: [
                        {
                          size: 100,
                          sizeLeft: 90,
                          downloadId: hash,
                          ...(admin ? {} : { liveDownloadToken: token }),
                        },
                      ],
                    },
                  },
                ],
        },
      });
    });
    let releaseUpdate: () => void = () => {};
    const update = new Promise<void>((resolve) => {
      releaseUpdate = resolve;
    });
    await page.route('**/api/v1/live/downloads?**', async (route) => {
      expect(new URL(route.request().url()).searchParams.get('ids')).toBe(
        token
      );
      await update;
      await route.fulfill({
        contentType: 'text/event-stream',
        body: `event: downloads\ndata: ${JSON.stringify([{ id: token, state: 'downloading', size: 100, sizeLeft: 35, progress: 0.65 }])}\n\n`,
      });
    });
    await page.goto(appPath('/requests?tab=all'));
    await expect(
      page.getByText('Downloading 10%', { exact: true })
    ).toBeVisible();
    await page.screenshot({
      path: info.outputPath('scheduled.png'),
      fullPage: true,
    });
    releaseUpdate();
    await expect(
      page.getByText('Downloading 65%', { exact: true })
    ).toBeVisible();
    await page.screenshot({
      path: info.outputPath('live.png'),
      fullPage: true,
    });
  });
}

test('available request history finds download copies on demand and links the selected file', async ({
  page,
}) => {
  await fixture(page, { stage: 'available', percent: null });
  const path = '/api/v1/request/status/614';
  const assetId = 'A'.repeat(43);
  let lookups = 0;
  await page.route(`**${path}`, (route) =>
    route.fulfill({
      json: {
        request: {
          id: 614,
          type: 'book',
          status: 2,
          bookFormat: 'audiobook',
          is4k: false,
          createdAt: '2026-11-08T12:00:00Z',
          requestedBy: { id: 1, displayName: 'reader' },
          media: { mediaType: 'book', status: 5 },
        },
        current: { stage: 'available' },
        history: { results: [], pageInfo: { pages: 0 } },
      },
    })
  );
  await page.route(`**${path}/downloads`, (route) => {
    lookups++;
    return route.fulfill({
      json: {
        results: [
          { id: assetId, name: 'Fixture audiobook.m4b', format: 'audiobook' },
          { id: '../invalid', name: 'Invalid file' },
        ],
      },
    });
  });
  await page.goto(appPath('/requests?requestId=614'));
  const history = page.getByRole('dialog', { name: 'History' });
  const find = history.getByRole('button', { name: 'Find Download Files' });
  await expect(find).toBeVisible();
  expect(lookups).toBe(0);
  await find.click();
  await expect(history.getByText('Invalid file')).toHaveCount(0);
  const file = history.getByRole('link', { name: 'Fixture audiobook.m4b' });
  await expect(file).toHaveAttribute('href', `${path}/downloads/${assetId}`);
  await expect(file).toHaveAttribute('download', '');
  expect(lookups).toBe(1);
});

test('a bookmarked TV request shows its season and episode selection', async ({
  page,
}) => {
  await fixture(page, undefined);
  let attempts = 0;
  await page.route('**/api/v1/request/status/615', (route) => {
    if (++attempts === 1) return route.fulfill({ json: {} });
    return route.fulfill({
      json: {
        request: {
          id: 615,
          type: 'tv',
          status: 1,
          is4k: true,
          requestedBy: { id: 1, displayName: 'Reader' },
          media: { mediaType: 'tv', tmdbId: 22, status: 1 },
          seasons: [
            { seasonNumber: 0, episodeNumbers: [2], status: 3 },
            { seasonNumber: 2, episodeNumbers: [3, 5], status: 2 },
            { seasonNumber: 4, status: 1 },
          ],
        },
        current: { stage: 'requested', attempt: 1 },
        history: { results: [], total: 0 },
      },
    });
  });
  await page.goto(appPath('/requests?requestId=615'));
  const history = page.getByRole('dialog', { name: 'History' });
  await expect(
    history.getByText('Invalid request history response.')
  ).toBeVisible();
  await history.getByRole('button', { name: 'Retry' }).click();
  await expect(
    history.getByRole('link', { name: 'Open Title' })
  ).toHaveAttribute('href', appPath('/tv/22?quality=4k'));
  const seasons = history.getByRole('list', { name: 'Requested seasons' });
  await expect(
    seasons.getByRole('link', { name: 'Season 2', exact: true })
  ).toHaveAttribute('href', appPath('/tv/22?quality=4k#season-2'));
  await expect(
    seasons.getByRole('link', { name: 'Specials', exact: true })
  ).toHaveAttribute('href', appPath('/tv/22?quality=4k#season-0'));
  await expect(seasons.getByRole('listitem')).toHaveText([
    /Specials.*Episodes 2 · Declined/,
    /Season 2.*Episodes 3, 5 · Approved/,
    /Season 4.*All Episodes · Waiting for approval/,
  ]);
});

test('request history remains contained and scrollable at the 620px dialog width', async ({
  page,
}) => {
  await fixture(page, undefined);
  await page.setViewportSize({ width: 620, height: 803 });
  const historyMessage =
    'The request is still being processed by the selected media service. '.repeat(
      8
    );
  await page.route('**/api/v1/request/status/618', (route) =>
    route.fulfill({
      json: {
        request: {
          id: 618,
          type: 'tv',
          status: 2,
          is4k: false,
          requestedBy: { id: 1, displayName: 'Reader' },
          media: { mediaType: 'tv', tmdbId: 22, status: 2 },
          seasons: [{ seasonNumber: 1, episodeNumbers: [1, 2, 3], status: 2 }],
        },
        current: { stage: 'downloading', attempt: 2, message: historyMessage },
        history: {
          total: 8,
          results: Array.from({ length: 8 }, (_, index) => ({
            id: index + 1,
            stage: 'downloading',
            attempt: index + 1,
            createdAt: '2026-11-20T12:00:00Z',
            message: historyMessage,
          })),
        },
      },
    })
  );
  await page.goto(appPath('/requests?requestId=618'));
  const history = page.getByRole('dialog', { name: 'History' });
  await expect(history.getByRole('heading', { name: 'History' })).toBeVisible();
  await expect(history.getByText('Season 1')).toBeVisible();
  await expect(history.locator('.set')).toHaveCount(9);

  const geometry = await page.evaluate(() => {
    const sheet = document.querySelector<HTMLElement>('.sheet')!;
    return {
      viewportWidth: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      sheetLeft: sheet.getBoundingClientRect().left,
      sheetRight: sheet.getBoundingClientRect().right,
      clientHeight: sheet.clientHeight,
      scrollHeight: sheet.scrollHeight,
    };
  });
  expect(geometry.documentWidth).toBeLessThanOrEqual(geometry.viewportWidth);
  expect(geometry.sheetLeft).toBeGreaterThanOrEqual(0);
  expect(geometry.sheetRight).toBeLessThanOrEqual(geometry.viewportWidth);
  expect(geometry.scrollHeight).toBeGreaterThan(geometry.clientHeight);
  await page.waitForTimeout(400);
  await page.screenshot({ path: process.env.LUMEN_VISUAL_EVIDENCE });
});

test('a focused request link keeps its resolved title in the owner cancel confirmation', async ({
  page,
}) => {
  await fixture(page, undefined, false, false, 0);
  let cancelled = 0;
  await page.route('**/api/v1/request/status/616', (route) =>
    route.fulfill({
      json: {
        request: {
          id: 616,
          type: 'book',
          status: 1,
          bookFormat: 'ebook',
          is4k: false,
          createdAt: '2026-11-18T12:00:00Z',
          requestedBy: { id: 1, displayName: 'reader' },
          media: {
            mediaType: 'book',
            status: 2,
            identifiers: [{ provider: 'openlibrary', value: 'OL616W' }],
          },
        },
        current: { stage: 'requested', attempt: 1 },
        history: { results: [], total: 0 },
      },
    })
  );
  await page.route('**/api/v1/request/616', (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    cancelled++;
    return route.fulfill({ status: 204 });
  });

  await page.goto(appPath('/requests?requestId=616'));
  const history = page.getByRole('dialog', { name: 'History' });
  await history.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(
    page.getByText(/Requested audio won’t be fetched/)
  ).toBeVisible();
  await page.getByRole('button', { name: 'Cancel request' }).click();
  await expect(page.getByText('Request cancelled')).toBeVisible();
  expect(cancelled).toBe(1);
});

test('a request manager can approve a focused request missing from the list', async ({
  page,
}) => {
  let status = 1;
  const approvals: string[] = [];
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice('/api/v1'.length);
    if (path === '/auth/me')
      return route.fulfill({
        json: { id: 2, displayName: 'Manager', permissions: 16 },
      });
    if (path === '/request')
      return route.fulfill({
        json: { pageInfo: { pages: 1, results: 0 }, results: [] },
      });
    if (path === '/request/status/617')
      return route.fulfill({
        json: {
          request: {
            id: 617,
            type: 'movie',
            status,
            is4k: false,
            createdAt: '2026-11-18T12:00:00Z',
            requestedBy: { id: 99, displayName: 'Other User' },
            media: { mediaType: 'movie', tmdbId: 617, status: 1 },
          },
          current: {
            stage: status === 1 ? 'requested' : 'approved',
            attempt: 1,
          },
          history: { results: [], total: 0 },
        },
      });
    if (path === '/request/617/approve' && request.method() === 'POST') {
      approvals.push(path);
      status = 2;
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: {} });
  });

  await page.goto(appPath('/requests?requestId=617'));
  const history = page.getByRole('dialog', { name: 'History' });
  await expect(history.getByRole('button', { name: 'Approve' })).toBeVisible();
  await expect(history.getByRole('button', { name: 'Decline' })).toBeVisible();
  await history.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Request approved')).toBeVisible();
  await expect.poll(() => approvals).toEqual(['/request/617/approve']);
  await expect(
    page.getByRole('dialog', { name: 'History' }).getByRole('button', {
      name: 'Approve',
    })
  ).toHaveCount(0);
});
