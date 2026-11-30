import { expect, test, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const baseline = process.env.BOOK_BROWSING_BASELINE === 'true';
type BookFormat = 'all' | 'ebook' | 'audiobook';

const titleFor = (format: Exclude<BookFormat, 'all'>, page: number) =>
  `Owned ${format === 'ebook' ? 'Ebook' : 'Audiobook'} ${page}`;
const ownedBooks = (format: BookFormat, page: number) =>
  (format === 'all' ? (['ebook', 'audiobook'] as const) : [format]).map(
    (bookFormat) => ({
      id: `OL720${bookFormat === 'ebook' ? '1' : '2'}${page}W`,
      mediaType: 'book',
      provider: 'openlibrary',
      title: titleFor(bookFormat, page),
      author: 'Library Fixture Author',
      firstPublishYear: 2020,
      posterPath: null,
      bookFormat,
      mediaInfo: {
        id: 72000 + (bookFormat === 'ebook' ? 10 : 20) + page,
        mediaType: 'book',
        status: 5,
        availableEbookServiceIds: bookFormat === 'ebook' ? [6] : [],
        availableAudiobookServiceIds: bookFormat === 'audiobook' ? [7] : [],
      },
    })
  );

async function fixtures(page: Page) {
  if (process.env.NATIVE_COMPONENT_HARNESS !== 'true') {
    // Page route mocks cannot authenticate the server-side Next proxy.
    const login = await page.request.post('/api/v1/auth/local', {
      data: { email: 'admin@seerr.dev', password: 'test1234' },
    });
    expect(login.status()).toBe(200);
  }
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/theme.css')) return route.continue();
    let json: unknown = {};
    if (path.endsWith('/auth/me')) {
      json = {
        id: 1,
        permissions: 2,
        userType: 2,
        email: 'fixture@example.test',
        displayName: 'Library Fixture',
        avatar: '',
        settings: {
          locale: 'en',
          interfaceTheme: 'persiusNG',
          cardTextVisibility: { book: 'always' },
        },
      };
    } else if (path.endsWith('/status')) {
      json = {
        version: '3.72.41',
        commitTag: 'local',
        restartRequired: false,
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
    else if (path.endsWith('/settings/card-text')) json = { book: 'always' };
    else if (path.includes('/discover/') || path.includes('/book-series')) {
      json = { page: 1, totalPages: 1, totalResults: 0, results: [] };
    }
    return route.fulfill({ json });
  });
}

for (const width of [390, 1440]) {
  for (const format of ['all', 'ebook', 'audiobook'] as const) {
    test(`owned ${format} library preserves discovery filters without sending them at ${width}px`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 900 });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await fixtures(page);
      const libraryQueries: Record<string, string>[] = [];
      const discoveryQueries: Record<string, string>[] = [];
      await page.route('**/api/v1/book/library?**', (route) => {
        const params = new URL(route.request().url()).searchParams;
        libraryQueries.push(Object.fromEntries(params));
        const pageNumber = Number(params.get('page'));
        const requestFormat = params.get('format') as BookFormat;
        return route.fulfill({
          json: {
            page: pageNumber,
            totalPages: 2,
            totalResults: requestFormat === 'all' ? 4 : 2,
            results: ownedBooks(requestFormat, pageNumber),
          },
        });
      });
      await page.route('**/api/v1/discover/books?**', (route) => {
        const params = new URL(route.request().url()).searchParams;
        discoveryQueries.push(Object.fromEntries(params));
        return route.fulfill({
          json: {
            page: Number(params.get('page')),
            totalPages: 1,
            totalResults: 1,
            results: [
              {
                ...ownedBooks(format, 1)[0],
                id: 'OL720999W',
                title: 'Discovery Catalogue Fixture',
              },
            ],
          },
        });
      });

      const savedFilters = {
        sortBy: 'newest',
        search: 'portable title',
        author: 'Known Author',
        subject: 'fiction',
        firstPublishYear: '2020',
        language: 'eng',
        minRating: '4',
      };
      const pathname =
        format === 'audiobook' ? '/discover/audiobooks' : '/discover/books';
      const query = new URLSearchParams({
        ...savedFilters,
        format,
        libraryView: 'available',
      });
      await page.goto(`${pathname}?${query}`);
      await expect(page.locator('html')).toHaveAttribute(
        'data-interface-theme',
        'persiusNG'
      );
      await expect(
        page.getByRole('button', { name: /Keep it up!/ })
      ).toBeVisible();
      expect(errors).toEqual([]);

      if (baseline) {
        await expect(
          page
            .locator('.persius-poster-caption')
            .getByText('Discovery Catalogue Fixture', { exact: true })
        ).toBeVisible();
        expect(libraryQueries).toEqual([]);
        expect(discoveryQueries.length).toBeGreaterThan(0);
        await page.screenshot({
          path: info.outputPath(`owned-before-${format}-${width}.png`),
          fullPage: true,
        });
        expect(errors).toEqual([]);
        return;
      }

      const expectedFormats =
        format === 'all' ? (['ebook', 'audiobook'] as const) : [format];
      for (const bookFormat of expectedFormats) {
        await expect(
          page
            .locator('.persius-poster-caption')
            .getByText(titleFor(bookFormat, 1), { exact: true })
        ).toBeVisible();
      }
      await expect(
        page.getByRole('heading', { name: 'In library', exact: true })
      ).toBeVisible();
      await expect(
        page
          .getByRole('group', { name: 'Library availability' })
          .getByRole('button', { name: 'In library', exact: true })
      ).toHaveAttribute('aria-pressed', 'true');
      expect(libraryQueries).toEqual([{ page: '1', format }]);
      expect(discoveryQueries).toEqual([]);
      const more = page.getByRole('button', { name: 'Load More', exact: true });
      await expect(more).toBeEnabled();
      await page.evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight);
        window.dispatchEvent(new Event('resize'));
      });
      await page.waitForTimeout(1100);
      expect(libraryQueries).toEqual([{ page: '1', format }]);
      await more.click();
      for (const bookFormat of expectedFormats) {
        await expect(
          page
            .locator('.persius-poster-caption')
            .getByText(titleFor(bookFormat, 2), { exact: true })
        ).toBeVisible();
      }
      expect(libraryQueries).toEqual([
        { page: '1', format },
        { page: '2', format },
      ]);
      expect(discoveryQueries).toEqual([]);
      await expect(more).toHaveCount(0);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth)
      ).toBeLessThanOrEqual(width);
      await page.screenshot({
        path: info.outputPath(`owned-after-${format}-${width}.png`),
        fullPage: true,
      });

      await page
        .getByRole('group', { name: 'Library availability' })
        .getByRole('button', { name: 'All', exact: true })
        .click();
      await expect(
        page
          .locator('.persius-poster-caption')
          .getByText('Discovery Catalogue Fixture', { exact: true })
      ).toBeVisible();
      await expect(
        page
          .getByRole('group', { name: 'Library availability' })
          .getByRole('button', { name: 'All', exact: true })
      ).toHaveAttribute('aria-pressed', 'true');
      expect(libraryQueries).toHaveLength(2);
      expect(discoveryQueries).toHaveLength(1);
      const { search: keyword, ...discoveryFilters } = savedFilters;
      expect(discoveryQueries[0]).toMatchObject({
        ...discoveryFilters,
        query: keyword,
        page: '1',
        ...(format === 'all' ? {} : { format }),
      });
      // The discovery request calls the keyword "query"; the bookmark keeps
      // its established "search" parameter across the availability switch.
      expect(discoveryQueries[0]).not.toHaveProperty('search');
      const restored = new URL(page.url()).searchParams;
      for (const [name, value] of Object.entries(savedFilters))
        expect(restored.get(name)).toBe(value);
      expect(restored.has('libraryView')).toBe(false);
      if (format === 'all') {
        await page.screenshot({
          path: info.outputPath(`discovery-restored-${width}.png`),
          fullPage: true,
        });
      }
      expect(errors).toEqual([]);
    });
  }
}
