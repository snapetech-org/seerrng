import { expect, test, type Page } from '@playwright/test';

const testMount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
const testAppPath = (path: string) => `${testMount}${path}`;

// SeerrNG verifies at most 32 title variants per answer and reports the rest as not available,
// so request lists are fetched in pages small enough that every title keeps its real status.
async function fixture(
  page: Page,
  count = 40,
  options: {
    permissions: number;
    requesterId: number;
    sourceSplit?: number;
  } = {
    permissions: 2,
    requesterId: 1,
  }
) {
  const takes: number[] = [];
  let activeOwnerPages = 0;
  let maxConcurrentOwnerPages = 0;
  const all = Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    type: 'movie',
    status:
      options.sourceSplit === undefined ? 2 : i < options.sourceSplit ? 1 : 2,
    is4k: false,
    createdAt: new Date(
      (options.sourceSplit === undefined
        ? Date.UTC(2026, 10, 8, 12)
        : Date.UTC(2026, 11, 19, 12)) -
        i * (options.sourceSplit === undefined ? 60_000 : 24 * 60 * 60_000)
    ).toISOString(),
    requestedBy: {
      id: options.requesterId,
      displayName:
        options.sourceSplit === undefined ? 'Movie requester' : 'Requester',
    },
    media: {
      mediaType: 'movie',
      tmdbId: 1000 + i,
      status:
        options.sourceSplit === undefined ? 5 : i < options.sourceSplit ? 2 : 3,
      ...(options.sourceSplit !== undefined && i >= options.sourceSplit
        ? { downloadStatus: [{ size: 100, sizeLeft: 50 }] }
        : {}),
    },
  }));
  await page.route('https://**/*', (r) => r.abort());
  await page.route('**/lumen-config.json', (r) => r.fulfill({ json: {} }));
  await page.route('**/api/v1/**', async (r) => {
    const url = new URL(r.request().url());
    const path = url.pathname
      .replace(/^\/lumen(?=\/)/, '')
      .replace(/^\/api\/v1/, '');
    if (path === '/auth/me')
      return r.fulfill({
        json: {
          id: 1,
          displayName: options.sourceSplit === undefined ? 'viewer' : 'Manager',
          permissions: options.permissions,
        },
      });
    if (path === '/settings/public')
      return r.fulfill({ json: { mediaServerType: 1 } });
    if (path === '/request/count')
      return r.fulfill({
        json:
          options.sourceSplit === undefined
            ? {}
            : { total: all.length, pending: 20 },
      });
    if (path === '/request' || path === '/request/status') {
      const take = Number(url.searchParams.get('take') || 20);
      const skip = Number(url.searchParams.get('skip') || 0);
      takes.push(take);
      const filter = url.searchParams.get('filter');
      const requestedBy = url.searchParams.get('requestedBy');
      const list =
        filter === 'pending' || filter === 'processing'
          ? []
          : all.filter(
              (row) =>
                (!requestedBy || String(row.requestedBy.id) === requestedBy) &&
                (options.permissions !== 32 || row.requestedBy.id === 1)
            );
      const ownerPage =
        filter === 'all' && url.searchParams.get('requestedBy') === '1';
      if (ownerPage) {
        activeOwnerPages++;
        maxConcurrentOwnerPages = Math.max(
          maxConcurrentOwnerPages,
          activeOwnerPages
        );
      }
      const sort = url.searchParams.get('sort');
      const direction = url.searchParams.get('sortDirection');
      const sorted = [...list];
      if (path === '/request/status' && direction) {
        if (sort === 'title') {
          sorted.sort(
            (left, right) =>
              left.requestedBy.displayName.localeCompare(
                right.requestedBy.displayName
              ) || left.media.tmdbId - right.media.tmdbId
          );
        } else {
          sorted.sort((left, right) =>
            left.createdAt.localeCompare(right.createdAt)
          );
        }
        if (direction !== 'asc') sorted.reverse();
      }
      try {
        await new Promise<void>((resolve) => setTimeout(resolve, 10));
        return await r.fulfill({
          json: {
            pageInfo: {
              pages: Math.ceil(sorted.length / take),
              results: sorted.length,
            },
            results:
              path === '/request/status'
                ? sorted.slice(skip, skip + take).map((request) => ({
                    request,
                    status: {
                      stage: request.status === 1 ? 'requested' : 'downloading',
                      message:
                        request.status === 1 ? 'Requested' : 'Downloading',
                    },
                  }))
                : sorted.slice(skip, skip + take),
          },
        });
      } finally {
        if (ownerPage) activeOwnerPages--;
      }
    }
    if (path.startsWith('/movie/')) {
      const request = all.find(
        (item) => item.media.tmdbId === Number(path.slice(7))
      );
      if (options.sourceSplit !== undefined && request)
        return r.fulfill({
          json: {
            id: Number(path.slice(7)),
            title: `${Number(path.slice(7)) - 1000 < options.sourceSplit ? 'Lumen' : 'Native'} request ${String(Number(path.slice(7)) - 1000 + 1).padStart(2, '0')}`,
          },
        });
      return r.fulfill({
        json: { id: Number(path.slice(7)), title: `Title ${path.slice(7)}` },
      });
    }
    return r.fulfill({ json: {} });
  });
  return { takes, maxConcurrentOwnerPages: () => maxConcurrentOwnerPages };
}

for (const order of ['newest', 'title-asc']) {
  test(`${order} shows older native requests without requiring another page`, async ({
    page,
  }) => {
    const baseline = process.env.LUMEN_ISSUE837_BASELINE === '1';
    await fixture(page, 24, {
      permissions: 2,
      requesterId: 1,
      sourceSplit: 20,
    });
    await page.goto(testAppPath(`/requests?tab=everyone&order=${order}`));
    await expect(page.locator('.rq')).toHaveCount(baseline ? 20 : 24);
    await expect(
      page.locator('.rq').filter({ hasText: 'Native request' })
    ).toHaveCount(baseline ? 0 : 4);
    await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(
      baseline ? 1 : 0
    );
    if (process.env.LUMEN_ISSUE837_EVIDENCE) {
      await page.screenshot({
        path: `${process.env.LUMEN_ISSUE837_EVIDENCE}/${order}-${baseline ? 'baseline' : 'candidate'}-desktop.png`,
        fullPage: true,
      });
    }
  });
}

for (const everyone of [false, true]) {
  test(`${everyone ? 'Everyone' : 'My requests'} asks for small pages so availability stays verified`, async ({
    page,
  }) => {
    const { takes } = await fixture(page);
    await page.goto(
      testAppPath(everyone ? '/requests?tab=everyone' : '/requests?tab=all')
    );
    await expect(page.locator('.rq').first()).toBeVisible();
    await expect
      .poll(() => page.locator('.rq').count())
      .toBeGreaterThanOrEqual(everyone ? 20 : 40);
    expect(takes.length).toBeGreaterThan(1);
    expect(Math.max(...takes)).toBeLessThanOrEqual(15);
  });
}

test('My requests loads every page so the counts are the real totals', async ({
  page,
}) => {
  const { maxConcurrentOwnerPages } = await fixture(page, 100);
  await page.goto(testAppPath('/requests?tab=all'));
  await expect(page.getByRole('button', { name: /^All\s*100$/ })).toBeVisible();
  await expect(page.locator('.rq')).toHaveCount(100);
  await expect(page.locator('.rq').first().getByRole('link')).toHaveText(
    'Title 1000'
  );
  await expect(page.locator('.rq').last().getByRole('link')).toHaveText(
    'Title 1099'
  );
  expect(maxConcurrentOwnerPages()).toBeGreaterThan(1);
  expect(maxConcurrentOwnerPages()).toBeLessThanOrEqual(4);
});

test('the Requests link shows another user’s approved movie to a read-only viewer', async ({
  page,
}) => {
  await fixture(page, 1, { permissions: 16384, requesterId: 2 });
  await page.goto(testAppPath('/requests'));
  const everyone = page.getByRole('button', { name: /^Everyone/ });
  const active = page.getByRole('button', { name: /^Active/ });
  const row = page.locator('.rq').filter({ hasText: 'Title 1000' });
  // a viewer who doesn't manage requests opens on their own requests
  await expect(active).toHaveAttribute('aria-pressed', 'true');
  await expect(row).toHaveCount(0);

  await everyone.click();
  await expect(page).toHaveURL(/tab=everyone$/);
  await expect(everyone).toHaveAttribute('aria-pressed', 'true');
  await expect(row).toContainText('Movie requester');
  await expect(
    row.getByRole('button', {
      name: /Approve|Decline|Remove|Retry|Change|Cancel/,
    })
  ).toHaveCount(0);
  await active.click();
  await expect(row).toHaveCount(0);
});

test('request creation dates use the saved locale', async ({ page }) => {
  await fixture(page, 1);
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { locale: 'fr' } })
  );
  await page.goto(testAppPath('/requests?tab=all'));
  await expect(page.locator('.rq').first().locator('.sub')).toContainText(
    '8 nov.'
  );
});

test('a personal viewer stays on their own requests', async ({ page }) => {
  await fixture(page, 1, { permissions: 32, requesterId: 2 });
  await page.goto(testAppPath('/requests?tab=everyone'));
  await expect(page.getByRole('button', { name: /^Active/ })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(page.getByRole('button', { name: /^Everyone/ })).toHaveCount(0);
  await expect(page.getByText('No active requests')).toBeVisible();
  await expect(page.getByText('Title 1000')).toHaveCount(0);
});

test('Classic software bookmarks use the signed-in requester without household access', async ({
  page,
}) => {
  await fixture(page, 0, { permissions: 32, requesterId: 1 });
  const queries: URLSearchParams[] = [];
  await page.route('**/api/v1/request/software/status?*', (route) => {
    const { searchParams } = new URL(route.request().url());
    queries.push(searchParams);
    return route.fulfill({
      json: {
        pageInfo: { pages: 1, results: 1 },
        results: [
          {
            request: {
              id: 31,
              title: 'Retro request',
              category: 'retro',
              status: 'downloading',
              percent: 49,
              createdAt: '2026-11-18T15:00:00Z',
              requestedBy: { id: 1, displayName: 'viewer' },
            },
          },
        ],
      },
    });
  });
  await page.goto(
    testAppPath('/requests/status?mediaType=retro&filter=downloading&userId=19')
  );
  await expect(
    page.getByRole('button', { name: 'My Software' })
  ).toHaveAttribute('aria-pressed', 'true');
  const filters = page.getByRole('group', { name: 'Software request filters' });
  await expect(filters.getByLabel('Category')).toHaveValue('retro');
  await expect(filters.getByLabel('Status')).toHaveValue('downloading');
  await expect(page.getByText('Retro request', { exact: true })).toBeVisible();
  expect(queries.map((query) => query.get('requestedBy'))).toEqual(['1']);
  expect(queries[0].get('category')).toBe('retro');
  expect(queries[0].get('filter')).toBe('downloading');
});
