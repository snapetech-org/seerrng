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
    if (path === '/my-books/sources')
      return send({
        sources: [
          {
            id: 'audiobookshelf',
            name: 'Audiobookshelf',
            formats: ['ebook', 'audiobook'],
            isDefault: true,
            connected,
          },
          {
            id: 'service:7',
            name: 'BookOrbit',
            formats: ['ebook'],
            isDefault: false,
            connected: true,
          },
        ],
        preferredSourceId: 'auto',
        defaultSourceId: 'audiobookshelf',
      });
    if (path === '/my-books/connection')
      return send({ configured: true, connected });
    if (path === '/my-books/libraries')
      return send([{ id: 'l1', name: 'Books' }]);
    if (path.startsWith('/my-books/libraries/'))
      return send({ items, hasMore: false });
    if (path.startsWith('/my-books/sources/'))
      return send({ items, hasMore: false, resolvedSources: [] });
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

test('the My Books choices match each other and stay on the page', async ({
  page,
}) => {
  await mocks(page);
  await page.goto(testAppPath('/my-books'));
  const choice = (label: string) =>
    page
      .locator('.sel')
      .filter({ has: page.getByText(label, { exact: true }) })
      .locator('select');
  const source = choice('Preferred Book Library');
  const library = choice('Book Library');
  await expect(source).toHaveValue('auto');
  await expect(library).toHaveValue('l1');
  const [first, second, title] = await Promise.all([
    source.boundingBox(),
    library.boundingBox(),
    page.getByRole('heading', { name: 'My Books' }).boundingBox(),
  ]);
  if (!first || !second || !title) throw new Error('choices not laid out');
  expect(first.height).toBe(second.height);
  expect(first.y).toBeGreaterThanOrEqual(title.y + title.height);
  expect(
    Math.max(
      second.x - first.x - first.width,
      second.y - first.y - first.height
    )
  ).toBeGreaterThanOrEqual(6);
  const cut = await page
    .locator('.toolbar > .sel > .lbl')
    .evaluateAll(
      (nodes) =>
        nodes.filter((node) => node.scrollWidth > node.clientWidth + 1).length
    );
  expect(cut).toBe(0);
  const width = page.viewportSize()!.width;
  for (const box of [first, second]) {
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
  }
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

test('covers in a grid never touch their neighbours', async ({ page }) => {
  await mocks(page);
  await page.goto(testAppPath('/my-books'));
  const covers = page.locator('.grid .poster');
  await expect(covers).toHaveCount(2);
  const [square, book] = await covers.evaluateAll((nodes) =>
    nodes.map((node) => {
      const { left, right, top, bottom } = node.getBoundingClientRect();
      return { left, right, top, bottom };
    })
  );
  expect(
    Math.max(book.left - square.right, book.top - square.bottom)
  ).toBeGreaterThanOrEqual(10);
});

test('books from a connected service show their cover or their whole title', async ({
  page,
}) => {
  await mocks(page);
  const cover = '/api/v1/my-books/sources/service:7/items/1/cover';
  await page.route('**/api/v1/my-books/sources/**', (route) =>
    route.request().url().endsWith('/cover')
      ? route.fulfill({
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>',
        })
      : route.fulfill({
          json: {
            items: [
              { ...items[0], id: '1', cover },
              {
                ...items[0],
                id: '2',
                title: 'A Story of Silver Flames (10th Anniversary Recording)',
              },
            ],
            hasMore: false,
          },
        })
  );
  await page.goto(testAppPath('/my-books'));
  const art = page.locator('.poster.sq .art');
  await expect(art).toHaveCount(2);
  await expect(art.first().locator('img')).toHaveJSProperty('naturalWidth', 9);
  const title = await art
    .nth(1)
    .locator('.nocover')
    .evaluate((node) => {
      const style = getComputedStyle(node, '::before');
      return parseFloat(style.height) / parseFloat(style.lineHeight);
    });
  expect(title).toBeGreaterThan(1.9);
  expect(Math.abs(title - Math.round(title))).toBeLessThan(0.05);
});

test('the arrow of a dropdown follows the reading direction', async ({
  page,
}) => {
  await mocks(page);
  await page.goto(testAppPath('/my-books'));
  const select = page.locator('.sel select').first();
  await expect(select).toBeVisible();
  const space = () =>
    select.evaluate((node) => {
      const own = getComputedStyle(node);
      const arrow = getComputedStyle(node.closest('.sel')!, '::after');
      return {
        left: parseFloat(own.paddingLeft),
        right: parseFloat(own.paddingRight),
        arrowLeft: parseFloat(arrow.left),
        arrowRight: parseFloat(arrow.right),
      };
    });
  const ltr = await space();
  expect(ltr.right).toBeGreaterThan(ltr.left);
  expect(ltr.arrowRight).toBeLessThan(ltr.arrowLeft);
  await page.evaluate(() => (document.documentElement.dir = 'rtl'));
  const rtl = await space();
  expect(rtl.left).toBeGreaterThan(rtl.right);
  expect(rtl.arrowLeft).toBeLessThan(rtl.arrowRight);
});

test('a page with its own sidebar row highlights that row alone', async ({
  page,
}) => {
  await mocks(page);
  await page.goto(testAppPath('/games/discovery'));
  const nav = await openMainNavigation(page);
  const row = nav.getByRole('link', { name: 'Game Finder' });
  await expect(row).toHaveAttribute('aria-current', 'page');
  await expect(nav.locator('a.active')).toHaveCount(1);
  await expect(nav.locator('a[aria-current="page"]')).toHaveCount(1);
});

test('an open issue discussion spans the whole card', async ({ page }) => {
  await mocks(page);
  await page.goto(testAppPath('/issues'));
  await page.getByRole('button', { name: 'View Discussion' }).click();
  const content = page.locator('.issue-card-content');
  const discussion = content.locator('> section.setlist');
  await expect(discussion).toBeVisible();
  const [inner, open] = await Promise.all([
    content.evaluate((node) => {
      const style = getComputedStyle(node);
      return (
        node.clientWidth -
        parseFloat(style.paddingLeft) -
        parseFloat(style.paddingRight)
      );
    }),
    discussion.evaluate((node) => node.getBoundingClientRect().width),
  ]);
  expect(Math.abs(inner - open)).toBeLessThanOrEqual(2);
});

test('the sign-in logo lines up with the text below it', async ({ page }) => {
  await mocks(page);
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({ status: 403, json: {} })
  );
  await page.goto(testAppPath('/'));
  const mark = page.locator('.login-card .brand .mark');
  await expect(mark).toBeVisible();
  const [logo, title] = await Promise.all([
    mark.boundingBox(),
    page.locator('.login-card').getByRole('heading').first().boundingBox(),
  ]);
  if (!logo || !title) throw new Error('sign-in card not laid out');
  expect(Math.abs(logo.x - title.x)).toBeLessThanOrEqual(1);
  expect(title.y - logo.y - logo.height).toBeGreaterThanOrEqual(12);
});

test('section links sit at the far end in both reading directions', async ({
  page,
}) => {
  await mocks(page);
  await page.goto(testAppPath('/my-books'));
  await expect(page.locator('.poster').first()).toBeVisible();
  // the shared section header, drawn on its own so no page content is needed
  const gap = (dir: string) =>
    page.evaluate((direction) => {
      document.documentElement.dir = direction;
      const head = document.createElement('div');
      head.className = 'sec-head';
      head.style.width = '600px';
      head.innerHTML = '<h2>Title</h2><a href="#x">See All</a>';
      document.querySelector('.view')!.append(head);
      const box = head.getBoundingClientRect();
      const link = head.querySelector('a')!.getBoundingClientRect();
      head.remove();
      return Math.round(
        direction === 'rtl' ? link.left - box.left : box.right - link.right
      );
    }, dir);
  expect(await gap('ltr')).toBeLessThanOrEqual(2);
  expect(await gap('rtl')).toBeLessThanOrEqual(2);
});

test('the way back sits clear of a settings page title', async ({ page }) => {
  await mocks(page);
  await page.goto(testAppPath('/admin/lumen'));
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toBeVisible();
  const [back, heading] = await Promise.all([
    page.locator('.ph a.btn[href$="/admin"]').boundingBox(),
    title.boundingBox(),
  ]);
  expect(heading!.y - back!.y - back!.height).toBeGreaterThanOrEqual(6);
});

test('the account picture stays at the end of the title row on phones', async ({
  page,
}) => {
  await mocks(page);
  for (const width of [390, 440, 500]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(testAppPath('/requests'));
    const row = page.locator('.ph-row').first();
    const link = row.getByRole('link', { name: 'Book Series Requests' });
    await expect(link).toBeVisible();
    const [bar, title, picture, button] = await Promise.all([
      row.boundingBox(),
      row.getByRole('heading', { level: 1 }).boundingBox(),
      row.locator('.ph-only-avatar').boundingBox(),
      link.boundingBox(),
    ]);
    expect(
      bar!.x + bar!.width - picture!.x - picture!.width
    ).toBeLessThanOrEqual(2);
    expect(button!.y).toBeGreaterThanOrEqual(title!.y + title!.height + 6);
    expect(button!.y - title!.y - title!.height).toBeLessThanOrEqual(24);
  }
});

test('phone filters fit their row and all fields are the same height', async ({
  page,
}, info) => {
  test.skip(info.project.name.includes('desktop'), 'phone layout');
  await mocks(page);
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({ json: { mediaServerType: 2 } })
  );
  for (const path of [
    '**/api/v1/genres/**',
    '**/api/v1/languages',
    '**/api/v1/regions',
  ])
    await page.route(path, (route) => route.fulfill({ json: [] }));
  await page.route('**/api/v1/discover/**', (route) =>
    route.fulfill({
      json: { page: 1, totalPages: 1, totalResults: 0, results: [] },
    })
  );
  await page.setViewportSize({ width: 360, height: 900 });
  await page.goto(testAppPath('/movies'));
  const filters = page.locator('.browse-filters-btn');
  await expect(filters).toBeVisible();
  // "Not on Jellyfin" is the longest of the three
  const toggle = page.locator('.browse-toolbar > .seg');
  await expect(toggle).toContainText('Not on Jellyfin');
  expect(
    await toggle.evaluate((el) => el.scrollWidth - el.clientWidth)
  ).toBeLessThanOrEqual(1);
  await filters.click();
  await page.getByText('More Filters').click();
  const heights = await page
    .locator('.more-filters .range-inputs > input')
    .evaluateAll((fields) =>
      fields.map((field) => Math.round(field.getBoundingClientRect().height))
    );
  expect(heights.length).toBeGreaterThan(4);
  expect(Math.min(...heights)).toBeGreaterThanOrEqual(38);
});

test('fields in a narrow panel or card never run past its edge', async ({
  page,
}, info) => {
  test.skip(info.project.name.includes('desktop'), 'phone layout');
  await mocks(page);
  await page.route('**/api/v1/genres/**', (route) =>
    route.fulfill({ json: [{ id: 18, name: 'Drama' }] })
  );
  for (const path of ['**/api/v1/languages', '**/api/v1/regions'])
    await page.route(path, (route) => route.fulfill({ json: [] }));
  for (const path of ['**/api/v1/discover/**', '**/api/v1/comic/**'])
    await page.route(path, (route) =>
      route.fulfill({
        json: { page: 1, totalPages: 1, totalResults: 0, results: [] },
      })
    );
  await page.route('**/api/v1/settings/public', (route) =>
    route.fulfill({
      json: { mediaServerType: 1, enabledMediaCategories: { comic: true } },
    })
  );
  await page.route('**/api/v1/watchproviders/**', (route) =>
    route.fulfill({ json: [{ id: 8, name: 'Example Stream' }] })
  );
  await page.route('**/api/v1/resolve/capabilities', (route) =>
    route.fulfill({ json: { enabled: true } })
  );
  await page.route('**/api/v1/resolve', (route) =>
    route.fulfill({
      json: {
        groups: [
          {
            input: 'Example Series With a Long Name',
            autoSelected: 0,
            candidates: [
              {
                mediaType: 'tv',
                id: '42',
                title: 'Example Series With a Long Name',
                evidence: 'Title match',
              },
            ],
          },
        ],
      },
    })
  );
  const outside = (box: string) =>
    page.locator(box).evaluateAll((panels) =>
      panels.flatMap((panel) => {
        const { left, right } = panel.getBoundingClientRect();
        return [...panel.querySelectorAll('input, select, button, .sel')]
          .map((el) => [el, el.getBoundingClientRect()] as const)
          .filter(([, r]) => r.width && (r.left < left || r.right > right + 1))
          .map(
            ([el, r]) => `${el.className || el.tagName} by ${r.right - right}px`
          );
      })
    );
  await page.setViewportSize({ width: 360, height: 900 });
  for (const path of ['/series?genre=18', '/comics?catalog=1&query=manga']) {
    await page.goto(testAppPath(path));
    await page.locator('.browse-filters-btn').click();
    const panel = page.locator('.more-filters');
    await expect(panel).toBeVisible();
    await panel.evaluate((el: HTMLDetailsElement) => (el.open = true));
    await expect(panel.locator('input').first()).toBeVisible();
    if (path.startsWith('/series')) {
      await panel.getByRole('button', { name: 'Streaming Services' }).click();
      await expect(panel.getByText('Provider Match')).toBeVisible();
    }
    expect(await outside('.more-filters'), path).toEqual([]);
  }
  await page.goto(testAppPath('/share?title=Example'));
  await page.getByRole('button', { name: 'Find Matches' }).click();
  await expect(page.locator('.setlist .set select')).toBeVisible();
  expect(await outside('.setlist .set'), '/share').toEqual([]);
});
