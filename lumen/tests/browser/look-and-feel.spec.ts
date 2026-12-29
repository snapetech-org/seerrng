import { expect, test, type Page } from '@playwright/test';
import { openMainNavigation } from './mainNavigation';
import { testAppPath } from './testAppPath';

const items = ['Dune', 'Project Hail Mary'].map((title, index) => ({
  id: `item-${index}`,
  title,
  author: 'A Writer With a Name Too Long for One Line Under a Cover',
  audio: index === 0,
  url: `https://abs.example.test/item/${index}`,
  catalogId: 'OL1W',
}));
const sources = [
  { id: 's1', label: 'Comics shelf', provider: 'komga', category: 'comic' },
  { id: 's2', label: 'Old consoles', provider: 'romm', category: 'retro' },
];

async function mocks(page: Page, connected = true) {
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace(
      /^.*\/api\/v1/,
      ''
    );
    const send = (json: unknown) => route.fulfill({ json });
    if (path === '/auth/me')
      return send({ id: 1, displayName: 'owner', permissions: 2 });
    if (path === '/settings/public')
      return send({
        mediaServerType: 1,
        enabledMediaCategories: { book: true, audiobook: true, game: true },
      });
    if (path === '/my-books/connection')
      return send({ configured: true, connected });
    if (path === '/my-books/libraries')
      return send([{ id: 'l1', name: 'Books' }]);
    if (path.startsWith('/my-books/libraries/'))
      return send({ items, hasMore: false });
    if (path === '/library-sources' || path === '/library-sources/settings')
      return send(sources);
    if (path.startsWith('/library-sources/'))
      return send({ items: [{ id: '1', title: 'A Title' }], hasMore: false });
    if (path === '/issue')
      return send({
        pageInfo: { pages: 1, results: 1, page: 1, pageSize: 10 },
        results: [
          {
            id: 7,
            issueType: 1,
            status: 1,
            createdAt: '2026-12-20T10:00:00Z',
            updatedAt: '2026-12-20T10:00:00Z',
            createdBy: { id: 1, displayName: 'owner' },
            media: { id: 1, mediaType: 'movie', tmdbId: 1, status: 5 },
            comments: [],
          },
        ],
      });
    return send({});
  });
}

test('the line under a cover is one small muted line, not body text', async ({
  page,
}) => {
  await mocks(page);
  await page.goto(testAppPath('/my-books'));
  const author = page.locator('.poster .m').first();
  await expect(author).toBeVisible();
  await expect(author).toHaveCSS('font-size', '12px');
  await expect(author).toHaveCSS('white-space', 'nowrap');
  const [line, title] = await Promise.all([
    author.evaluate((node) => getComputedStyle(node).color),
    page
      .locator('.poster .t')
      .first()
      .evaluate((node) => getComputedStyle(node).color),
  ]);
  expect(line).not.toBe(title);
});

test('the Audiobookshelf sign-in keeps its text and button inside the card', async ({
  page,
}) => {
  await mocks(page, false);
  await page.goto(testAppPath('/my-books'));
  const button = page.getByRole('button', { name: 'Connect Audiobookshelf' });
  await expect(button).toBeVisible();
  const card = await page.locator('form.setlist').boundingBox();
  const note = await page.locator('form.setlist > .note').boundingBox();
  const connect = await button.boundingBox();
  if (!card || !note || !connect) throw new Error('sign-in card not laid out');
  for (const box of [note, connect]) {
    expect(box.x - card.x).toBeGreaterThanOrEqual(12);
    expect(card.x + card.width - box.x - box.width).toBeGreaterThanOrEqual(12);
    expect(box.y - card.y).toBeGreaterThanOrEqual(10);
    expect(card.y + card.height - box.y - box.height).toBeGreaterThanOrEqual(
      10
    );
  }
  expect(connect.width).toBeLessThan(card.width - 40);
});

test('the sidebar groups are the same size as Discover', async ({ page }) => {
  await mocks(page);
  await page.goto(testAppPath('/my-books'));
  const nav = await openMainNavigation(page);
  const look = (node: Element) => {
    const style = getComputedStyle(node);
    return {
      size: style.fontSize,
      weight: style.fontWeight,
      height: Math.round(node.getBoundingClientRect().height),
      icon: node.querySelector('.ico')?.getBoundingClientRect().width,
    };
  };
  const discover = await nav
    .getByRole('link', { name: 'Discover', exact: true })
    .evaluate(look);
  for (const name of ['Administration', 'You']) {
    const group = nav
      .locator('summary.nav-group-toggle')
      .filter({ has: page.getByText(name, { exact: true }) });
    await expect(group).toHaveCount(1);
    expect(await group.evaluate(look), name).toEqual(discover);
  }
});

test('only the open connected library category is marked in the sidebar', async ({
  page,
}) => {
  await mocks(page);
  await page.goto(testAppPath('/library-sources?category=retro'));
  const nav = await openMainNavigation(page);
  await expect(
    nav.getByRole('link', { name: 'Retro Emulation' })
  ).toHaveAttribute('aria-current', 'page');
  await expect(
    nav.getByRole('link', { name: 'Comics', exact: true })
  ).not.toHaveAttribute('aria-current', 'page');
});

test('settings pages without a header block use the standard title size', async ({
  page,
}) => {
  await mocks(page);
  await page.goto(testAppPath('/admin/library-sources'));
  const size = (node: Element) => getComputedStyle(node).fontSize;
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toHaveText('Manage Sources');
  const standard = await title.evaluate(size);
  await page.goto(testAppPath('/admin/swipe'));
  await expect(title).toHaveText('Swipe Settings');
  expect(await title.evaluate(size)).toBe(standard);
});

test('an opened issue keeps its card layout', async ({ page }) => {
  await mocks(page);
  await page.goto(testAppPath('/issues'));
  const card = page.locator('li.issue-card');
  await expect(card).toHaveCount(1);
  await page.getByRole('button', { name: 'View Discussion' }).click();
  await expect(card).toHaveCount(1);
  await expect(card).toHaveClass(/(^|\s)set-expanded(\s|$)/);
});
