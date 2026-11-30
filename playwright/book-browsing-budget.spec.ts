import { expect, test, type Page } from '@playwright/test';

const baseline = process.env.BOOK_BROWSING_BASELINE === 'true';
const book = (id: number, available: boolean) => ({
  id: `OL${id}W`,
  mediaType: 'book',
  provider: 'openlibrary',
  title: `Browsing fixture ${id}`,
  author: 'Fixture Author',
  posterPath: null,
  bookFormat: 'audiobook',
  mediaInfo: available
    ? { id, mediaType: 'book', status: 5, availableAudiobookServiceIds: [7] }
    : undefined,
});

async function fixtures(
  page: Page,
  paging: { pages: number[]; shouldFail: () => boolean }
) {
  if (process.env.NATIVE_COMPONENT_HARNESS !== 'true') {
    // Page route mocks cannot authenticate the server-side Next proxy.
    const login = await page.request.post('/api/v1/auth/local', {
      data: { email: 'admin@seerr.dev', password: 'test1234' },
    });
    expect(login.status()).toBe(200);
  }
  await page.context().route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/theme.css')) return route.continue();
    let json: unknown = {};
    if (path.endsWith('/auth/me')) {
      json = {
        id: 1,
        permissions: 2,
        email: 'fixture@example.test',
        displayName: 'Browser Fixture',
        avatar: '',
        settings: { locale: 'en', interfaceTheme: 'persiusNG' },
      };
    } else if (path.endsWith('/status')) {
      json = {
        version: '3.72.41',
        commitTag: 'local',
        restartRequired: false,
      };
    } else if (path.endsWith('/status/appdata')) {
      json = {
        appData: true,
        appDataWritable: true,
        appDataPath: '/config',
      };
    } else if (path.endsWith('/discover/books')) {
      const pageNumber = Number(
        new URL(route.request().url()).searchParams.get('page')
      );
      paging.pages.push(pageNumber);
      if (pageNumber > 1 && paging.shouldFail())
        return route.fulfill({
          status: 429,
          headers: { 'Retry-After': '3' },
          body: 'Too many requests',
        });
      json = {
        page: pageNumber,
        totalPages: 500,
        totalResults: 10000,
        results: [book(pageNumber, true)],
      };
    } else if (path.endsWith('/settings/public')) {
      json = {
        initialized: true,
        applicationTitle: 'SeerrNG',
        mediaServerType: 1,
        locale: 'en',
        localLogin: true,
        booksEnabled: true,
        ebookServiceEnabled: true,
        audiobookServiceEnabled: true,
        cacheImages: true,
        enabledMediaCategories: {
          movie: true,
          tv: true,
          ebook: true,
          audiobook: true,
        },
        defaultEnabledMediaCategories: {
          movie: true,
          tv: true,
          ebook: true,
          audiobook: true,
        },
        openIdProviders: [],
      };
    } else if (path.endsWith('/backdrops')) json = [];
    else if (path.endsWith('/interface-themes')) json = { themes: [] };
    else if (path.includes('/discover/') || path.includes('/book-series')) {
      json = { page: 1, totalPages: 1, totalResults: 0, results: [] };
    }
    return route.fulfill({ json });
  });
}

for (const width of [390, 1440]) {
  test(`book pages wait for intent and recover from rate limits at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const pages: number[] = [];
    let fail = true;
    await fixtures(page, { pages, shouldFail: () => fail });
    await page.goto('/discover/audiobooks?libraryView=missing');
    await expect(page.locator('html')).toHaveAttribute(
      'data-interface-theme',
      'persiusNG'
    );
    if (baseline) {
      await expect(
        page.getByText('Open Library could not be reached. Try again.')
      ).toBeVisible();
      expect(pages.length).toBeGreaterThan(1);
      await page.screenshot({
        path: info.outputPath(`books-before-${width}.png`),
        fullPage: true,
      });
      return;
    }
    const more = page.getByRole('button', {
      name: 'Continue Search',
      exact: true,
    });
    await expect(more).toBeEnabled();
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    // Observe several former 500ms bottom-poll intervals, including resize.
    await page.waitForTimeout(1700);
    expect(pages).toEqual([1]);
    await more.click();
    await expect(
      page.getByText('Book Browsing Paused', { exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Try Again', exact: true })
    ).toBeDisabled();
    expect(pages).toEqual([1, 2]);
    await page.screenshot({
      path: info.outputPath(`books-paused-${width}.png`),
      fullPage: true,
    });
    fail = false;
    await expect(
      page.getByRole('button', { name: 'Try Again', exact: true })
    ).toBeEnabled({ timeout: 8000 });
    await page.getByRole('button', { name: 'Try Again', exact: true }).click();
    await expect(
      page.getByText('Book Browsing Paused', { exact: true })
    ).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Try Again', exact: true })
    ).toHaveCount(0);
    await expect(more).toBeEnabled();
    expect(pages).toEqual([1, 2, 1, 2]);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: info.outputPath(`books-recovered-${width}.png`),
      fullPage: true,
    });
  });
}
