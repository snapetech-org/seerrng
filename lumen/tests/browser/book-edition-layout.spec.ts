import { expect, test, type Page } from '@playwright/test';
import { testAppPath } from './testAppPath';

// Book pages lay out like the manga page: a short description with Show more, a folded edition
// list, and one Follow button for the selected narrator. Switching format stays on the same answer.
const bookId = 'bookshelf:1:aGM6NDI0Mg';
const ed = (id: string, narrators: string[]) => ({
  id,
  requestable: true,
  title: 'The Two Towers',
  format: 'audiobook',
  language: 'eng',
  narrators,
  durationSeconds: 74760,
  publisher: 'Recorded Books',
  releaseDate: '2002-01-01',
  selected: id === '1',
  owned: false,
});
const narrators = [
  'Rob Inglis',
  'Andy Serkis',
  'Phil Dragash',
  'Rob Ingles',
  'Martin Shaw',
  'Nicol Williamson',
  'Ian Holm',
];
const blurb = 'Frodo and Sam go on alone toward Mordor. '.repeat(30).trim();

async function fixtures(page: Page) {
  const asked: string[] = [];
  await page.route('https://**/*', (r) => r.abort());
  await page.route('**/lumen-config.json', (r) => r.fulfill({ json: {} }));
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.slice(7);
    if (req.method() === 'GET') asked.push(path + url.search);
    if (path === '/settings/public')
      return route.fulfill({
        json: {
          mediaServerType: 1,
          localLogin: true,
          booksEnabled: true,
          ebookServiceEnabled: true,
          audiobookServiceEnabled: true,
          enabledMediaCategories: { ebook: true, audiobook: true },
        },
      });
    if (path === '/auth/me')
      return route.fulfill({
        json: { id: 1, displayName: 'fam', permissions: 2 | 32 },
      });
    if (path === '/editions/book')
      return route.fulfill({
        json: { editions: narrators.map((n, i) => ed(String(i + 1), [n])) },
      });
    if (path === '/follow') return route.fulfill({ json: { results: [] } });
    // a lookup by title is a fresh lookup in SeerrNG: slow
    if (path.startsWith('/book/') && url.searchParams.has('lookupTitle'))
      await new Promise((done) => setTimeout(done, 2500));
    if (path.startsWith('/book/') && !path.endsWith('/ratings'))
      return route.fulfill({
        json: {
          id: bookId,
          mediaType: 'book',
          title: 'The Two Towers',
          author: 'J.R.R. Tolkien',
          description: blurb,
          posterPath: '/cover.jpg',
          publisher: 'Houghton Mifflin',
          firstPublishYear: 1954,
          numberOfPages: 352,
          series: [{ id: 's1', title: 'The Lord of the Rings', position: '2' }],
        },
      });
    if (path.startsWith('/service/') || path.startsWith('/genres/'))
      return route.fulfill({ json: [] });
    return route.fulfill({
      json: { page: 1, totalPages: 1, totalResults: 0, results: [] },
    });
  });
  return asked;
}

const radios = (page: Page) =>
  page.getByRole('radiogroup', { name: 'Narrations' }).getByRole('radio');

test('a long narration list folds and offers one Follow button', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto(testAppPath(`/book/${encodeURIComponent(bookId)}?f=audio`));
  // four narrations plus "Any English narrator"
  await expect(radios(page)).toHaveCount(5);
  await expect(radios(page).last()).toContainText('Any English narrator');
  const narratorFollows = page
    .getByRole('button', { name: /^Follow / })
    .filter({ hasNotText: 'New Releases' });
  await expect(narratorFollows).toHaveCount(1);
  await expect(narratorFollows).toHaveText('Follow Rob Inglis');

  await page.getByRole('button', { name: 'All 7 narrations' }).click();
  await expect(radios(page)).toHaveCount(8);
  // the Follow button follows the selection
  await radios(page).filter({ hasText: 'Ian Holm' }).click();
  await expect(narratorFollows).toHaveCount(1);
  await expect(narratorFollows).toHaveText('Follow Ian Holm');
  // folding again keeps the selected row in view
  await page.getByRole('button', { name: 'Show fewer' }).click();
  await expect(radios(page)).toHaveCount(6);
  await expect(radios(page).filter({ hasText: 'Ian Holm' })).toHaveAttribute(
    'aria-checked',
    'true'
  );
});

test('the description shows three lines with Show more', async ({ page }) => {
  await fixtures(page);
  await page.goto(testAppPath(`/book/${encodeURIComponent(bookId)}?f=audio`));
  const about = page.locator('.clamp-text .ov.long');
  await expect(about).toHaveClass(/clamp-3/);
  const more = page.getByRole('button', { name: 'Show more' });
  await expect(more).toBeVisible();
  await more.click();
  await expect(about).not.toHaveClass(/clamp-3/);
  await expect(page.getByRole('button', { name: 'Show less' })).toBeVisible();
});

test('the ebook shows as one edition card', async ({ page }) => {
  await fixtures(page);
  await page.goto(testAppPath(`/book/${encodeURIComponent(bookId)}`));
  await expect(page.getByRole('heading', { name: 'Edition' })).toBeVisible();
  const card = page.locator('#edition .nrow');
  await expect(card).toContainText('Ebook · EPUB');
  await expect(card).toContainText('Houghton Mifflin · 1954 · 352 pages');
});

test('switching between ebook and audiobook keeps the book on screen', async ({
  page,
}) => {
  const asked = await fixtures(page);
  // opened without a lookup title (top result, search suggestion, watchlist): the format links
  // add the resolved title, which SeerrNG looks up again
  await page.goto(testAppPath(`/book/${encodeURIComponent(bookId)}`));
  await expect(page.locator('.fmt a').nth(1)).toContainText('7 narrations');
  await expect(page.locator('.fmt a').nth(1)).toHaveAttribute(
    'href',
    /lookupTitle=The\+Two\+Towers/
  );
  const titled = () =>
    asked.filter(
      (p) =>
        p.startsWith('/book/') &&
        !p.includes('/ratings') &&
        p.includes('lookupTitle')
    );
  // nothing extra is asked until the link is pointed at
  expect(titled()).toHaveLength(0);
  await page.locator('.fmt a').nth(1).hover();
  await expect.poll(() => titled().length).toBe(1);

  const started = Date.now();
  await page.locator('.fmt a').nth(1).click();
  // the narrations show straight away, not after the slow lookup
  await expect(radios(page).first()).toBeVisible({ timeout: 1500 });
  await expect(page.locator('article.detail h1')).toHaveText('The Two Towers');
  expect(Date.now() - started).toBeLessThan(1500);
  await page.locator('.fmt a').nth(0).click();
  await expect(page.locator('#edition')).toBeVisible({ timeout: 1500 });
  // the prefetch and the page share one lookup
  await page.waitForTimeout(3000);
  expect(titled()).toHaveLength(1);
});

test('the overview comes first, then the narrations, then the folded boxes', async ({
  page,
}) => {
  await fixtures(page);
  await page.goto(testAppPath(`/book/${encodeURIComponent(bookId)}?f=audio`));
  await expect(radios(page).first()).toBeVisible();
  const order = await page.evaluate(() => {
    const at = (selector: string) => document.querySelector(selector);
    const pairs: [string, string][] = [
      ['.fmt', '.clamp-text'],
      ['.clamp-text', '#narr'],
      ['#narr', '[data-testid="book-series-collections"]'],
    ];
    return pairs.map(([a, b]) => {
      const first = at(a);
      const second = at(b);
      return (
        !!first &&
        !!second &&
        !!(
          first.compareDocumentPosition(second) &
          Node.DOCUMENT_POSITION_FOLLOWING
        )
      );
    });
  });
  expect(order).toEqual([true, true, true]);
});
