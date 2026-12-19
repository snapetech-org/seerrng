import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

test.use({ serviceWorkers: 'block' });

const loginAsAdmin = async (page: Page, baseURL: string | undefined) => {
  const response = await page
    .context()
    .request.post(`${baseURL}/api/v1/auth/local`, {
      data: { email: 'admin@seerr.dev', password: 'test1234' },
      headers: { 'X-Forwarded-Proto': 'https' },
    });
  expect(response.status()).toBe(200);
  const sid = response
    .headersArray()
    .find((header) => header.name.toLowerCase() === 'set-cookie')
    ?.value.match(/^connect\.sid=([^;]+)/)?.[1];
  expect(sid).toBeTruthy();
  await page.context().addCookies([
    {
      name: 'connect.sid',
      value: sid!,
      url: baseURL!,
      httpOnly: true,
      secure: false,
      sameSite: 'Lax',
    },
  ]);
};

const libraryVariant = {
  key: 'audio-library-series',
  title: 'The Expanse',
  serverName: 'Audiobooks',
  format: 'audiobook',
  source: 'library',
  providerId: 'hc:123',
  href: '/book-series/1',
  bookCount: 12,
};
const catalogVariant = {
  key: 'ebook-catalog-series',
  title: 'The Expanse',
  serverName: 'Books',
  format: 'ebook',
  source: 'catalog',
  providerId: 'hc:123',
  href: '/book-series/catalog?serverId=0&scope=ebook%3A0&providerId=hc%3A123',
  bookCount: 0,
};

test('book series defaults to owned routes and shows confirmed catalog availability', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(120_000);
  await loginAsAdmin(page, baseURL);
  const runtimeErrors: string[] = [];
  page.on('pageerror', (error) => runtimeErrors.push(error.message));

  let mode: 'baseline' | 'candidate' = 'baseline';
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice('/api/v1'.length);
    if (path === '/book-series/search') {
      const catalogPrimary = {
        ...catalogVariant,
        variants: [catalogVariant, libraryVariant],
      };
      const libraryPrimary = {
        ...libraryVariant,
        variants: [catalogVariant, libraryVariant],
      };
      return route.fulfill({
        json: {
          results: [mode === 'baseline' ? catalogPrimary : libraryPrimary],
          status: 'ok',
          truncated: false,
        },
      });
    }
    if (path === '/book-series/catalog') {
      return route.fulfill({
        json: {
          title: 'The Expanse',
          serverName: 'Books',
          format: 'ebook',
          bookCount: 1,
          resolutionTruncated: false,
          books: [
            mode === 'baseline'
              ? {
                  title: 'Leviathan Wakes',
                  position: '1',
                  author: 'James S. A. Corey',
                  matchStatus: 'unmatched',
                  availableFormats: [],
                }
              : {
                  title: 'Leviathan Wakes',
                  position: '1',
                  author: 'James S. A. Corey',
                  matchStatus: 'matched',
                  availableFormats: ['audiobook'],
                  book: {
                    id: 'bookshelf:0:aGM6NDk3Mzky',
                    provider: 'bookshelf',
                    mediaType: 'book',
                    bookFormat: 'ebook',
                    title: 'Leviathan Wakes',
                    author: 'James S. A. Corey',
                  },
                },
          ],
        },
      });
    }
    if (path === '/book-series/watch')
      return route.fulfill({ json: { supported: false } });
    if (path === '/book-series/watch/requests')
      return route.fulfill({ json: [] });
    return route.continue();
  });

  const evidenceDirectory = process.env.BOOK_SERIES_EVIDENCE_DIR;
  if (evidenceDirectory) mkdirSync(evidenceDirectory, { recursive: true });

  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const visualMode of ['baseline', 'candidate'] as const) {
      mode = visualMode;
      await page.goto('/book-series?query=The%20Expanse', {
        waitUntil: 'networkidle',
      });
      const card = page.locator('ul.mt-6 > li').first();
      await expect(card).toBeVisible();
      if (visualMode === 'baseline') {
        await expect(card).toContainText('Series catalog');
        await expect(card).toContainText('0 books');
        await expect(card.locator('a').first()).toHaveAttribute(
          'href',
          catalogVariant.href
        );
      } else {
        await expect(card).toContainText('Library');
        await expect(card).toContainText('12 books');
        await expect(card.locator('a').first()).toHaveAttribute(
          'href',
          libraryVariant.href
        );
      }
      if (evidenceDirectory) {
        await page.screenshot({
          path: join(evidenceDirectory, `search-${visualMode}-${width}.png`),
          fullPage: true,
        });
      }

      await page.goto(
        '/book-series/catalog?serverId=0&scope=ebook%3A0&providerId=hc%3A123',
        { waitUntil: 'networkidle' }
      );
      const entry = page.getByRole('listitem').filter({
        hasText: 'Leviathan Wakes',
      });
      await expect(entry).toBeVisible();
      if (visualMode === 'baseline') {
        await expect(entry).toContainText('No verified book match');
        await expect(entry.getByRole('link')).toHaveCount(0);
        await expect(
          page.getByRole('button', { name: 'Request Selected Books' })
        ).toBeDisabled();
      } else {
        await expect(
          entry.getByRole('link', { name: 'Leviathan Wakes' })
        ).toBeVisible();
        await expect(entry).toContainText('Available');
        await expect(entry).toContainText('Audiobooks');
        await expect(
          page.getByRole('button', { name: 'Request Selected Books' })
        ).toBeEnabled();
      }
      if (evidenceDirectory) {
        await page.screenshot({
          path: join(evidenceDirectory, `preview-${visualMode}-${width}.png`),
          fullPage: true,
        });
      }
      if (width === 390) {
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth
          )
        ).toBe(true);
      }
    }
  }
  expect(runtimeErrors).toEqual([]);
});
