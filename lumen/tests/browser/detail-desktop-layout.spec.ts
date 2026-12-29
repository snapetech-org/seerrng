import { expect, test, type Page } from '@playwright/test';
import { layoutProblems } from './layoutSanity';

// Desktop detail pages: movies use a side column (poster, actions, one options list, a few
// facts), series use a hero with a Details card. Cast is one row of round portraits on both.
// Subject tags and the associations link stay off wide pages. Phones and tablets keep the
// stacked page with its folded boxes.
const mount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
const capture = process.env.LUMEN_DETAIL_LAYOUT_CAPTURE_DIR;

const cast = Array.from({ length: 14 }, (_, index) => ({
  id: 100 + index,
  name: `Actor ${index + 1}`,
  character: `Role ${index + 1}`,
}));
const crew = [
  { id: 300, name: 'Dana Director', job: 'Director' },
  { id: 301, name: 'Wren Writer', job: 'Screenplay' },
];

async function mock(page: Page, admin = false) {
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname
      .replace(/^\/lumen(?=\/)/, '')
      .replace(/^.*\/api\/v1/, '');
    if (path === '/auth/me')
      return route.fulfill({
        json: { id: 1, displayName: 'Viewer', permissions: admin ? 2 : 32 },
      });
    if (path === '/user/1/settings/main')
      return route.fulfill({ json: { locale: 'en' } });
    if (path === '/settings/public')
      return route.fulfill({
        json: {
          mediaServerType: 1,
          movie3dEnabled: true,
          movie4kEnabled: admin,
          series4kEnabled: admin,
        },
      });
    if (path === '/movie/550/3d')
      return route.fulfill({
        json: { enabled: true, status: 'none', canRequest: true },
      });
    if (path === '/movie/550')
      return route.fulfill({
        json: {
          id: 550,
          title: 'Fixture Film',
          tagline: 'A tagline.',
          overview: 'A long overview of the fixture film. '.repeat(6),
          releaseDate: '2024-05-01',
          genres: [{ id: 18, name: 'Drama' }],
          runtime: 125,
          status: 'Released',
          budget: 1000000,
          originalLanguage: 'en',
          productionCompanies: [{ id: 7, name: 'Fixture Studio' }],
          collection: { id: 9, name: 'Fixture Collection' },
          mediaInfo: {
            id: 41,
            status: 5,
            mediaUrl: 'https://app.plex.tv/desktop#!/x',
          },
          credits: { cast, crew },
          keywords: [{ id: 1, name: 'friendship' }],
        },
      });
    if (path === '/collection/9')
      return route.fulfill({
        json: {
          id: 9,
          name: 'Fixture Collection',
          parts: Array.from({ length: 14 }, (_, index) => ({
            id: 550 + index,
            title: index ? `Fixture Film ${index + 1}` : 'Fixture Film',
            mediaType: 'movie',
          })),
        },
      });
    if (path === '/tv/1396')
      return route.fulfill({
        json: {
          id: 1396,
          name: 'Fixture Series',
          overview: 'A series overview. '.repeat(8),
          firstAirDate: '2023-01-01',
          genres: [{ id: 18, name: 'Drama' }],
          episodeRunTime: [48],
          status: 'Returning Series',
          numberOfSeasons: 2,
          seasons: [
            { id: 1, seasonNumber: 1, name: 'Season 1', episodeCount: 8 },
            {
              id: 2,
              seasonNumber: 2,
              name: 'Season 2',
              episodeCount: 8,
              airDate: '2099-01-01',
            },
          ],
          networks: [{ id: 3, name: 'Fixture Network' }],
          createdBy: [],
          mediaInfo: {},
          credits: { cast, crew },
          keywords: [],
        },
      });
    return route.fulfill({ json: { results: [] } });
  });
}

test('wide collections scroll inside the poster row without widening the page', async ({
  page,
}) => {
  await mock(page);
  await page.goto(`${mount}/movie/550`);
  const section = page.getByTestId('movie-collection');
  await expect(section).toContainText('Fixture Film 14');
  const rail = section.locator('.rail');
  const bounds = await rail.evaluate((row) => ({
    pageWidth: document.documentElement.scrollWidth,
    visibleWidth: row.clientWidth,
    contentWidth: row.scrollWidth,
  }));
  expect(bounds.pageWidth).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(bounds.contentWidth).toBeGreaterThan(bounds.visibleWidth);
  await rail.evaluate((row) => (row.scrollLeft = row.scrollWidth));
  await expect
    .poll(() => rail.evaluate((row) => row.scrollLeft))
    .toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollX)).toBe(0);
});

test('movie detail uses the side column on desktop', async ({ page }, info) => {
  await mock(page);
  await page.goto(`${mount}/movie/550`);
  if (capture && ['desktop', 'iphone'].includes(info.project.name))
    await page.screenshot({
      path: `${capture}/movie-${info.project.name}.png`,
      fullPage: true,
      animations: 'disabled',
    });
  await expect(
    page.getByRole('heading', { name: 'Fixture Film', level: 1 })
  ).toBeVisible();
  const cast = page.getByTestId('detail-cast-crew');
  await expect(
    page.locator('[data-testid="request-3d"]:visible')
  ).toBeVisible();
  if (info.project.name === 'desktop') {
    await expect(page.locator('.drail .dposter')).toBeVisible();
    await expect(page.locator('.drail-acts .btn-primary')).toHaveText(
      /Watch on/
    );
    // a short facts list; the rest behind All details
    const facts = page.locator('.drail .facts-list');
    await expect(facts).toContainText('Fixture Studio');
    await expect(facts).not.toContainText('Dana Director');
    await page.getByRole('button', { name: 'All details' }).click();
    await expect(facts).toContainText('Dana Director');
    // no folded full-width boxes: cast and the collection are open sections
    await expect(cast).toHaveJSProperty('tagName', 'SECTION');
    await expect(cast.locator('.cast-card')).toHaveCount(6);
    const tops = await cast
      .locator('.cast-card')
      .evaluateAll((cards) =>
        cards.map((card) => Math.round(card.getBoundingClientRect().top))
      );
    expect(new Set(tops).size).toBe(1);
    const portrait = await cast
      .locator('.cast-card i')
      .first()
      .evaluate((node) => {
        const box = node.getBoundingClientRect();
        return {
          w: box.width,
          h: box.height,
          r: getComputedStyle(node).borderRadius,
        };
      });
    expect(Math.abs(portrait.w - portrait.h)).toBeLessThan(1);
    expect(portrait.r).toBe('50%');
    await cast.getByRole('button', { name: 'Full Cast & Crew' }).click();
    await expect(cast.getByText('Wren Writer')).toBeVisible();
    await expect(page.getByTestId('movie-collection')).toContainText(
      'Fixture Film 2'
    );
    await expect(page.locator('details.adv')).toHaveCount(0);
    await expect(page.getByText('friendship')).toHaveCount(0);
    await expect(
      page.getByRole('link', { name: 'Explore Associations' })
    ).toHaveCount(0);
    // the short facts are one line each: the first studio, not the whole list
    await expect(facts.locator('dt').first()).toHaveText('Status');
  } else {
    await expect(page.locator('.drail')).toHaveCount(0);
    // phones and tablets: an open cast row that scrolls, short facts, no folded boxes
    await expect(cast.locator('.cast-scroll')).toBeVisible();
    await expect(page.locator('#details .dfacts')).toBeVisible();
    await expect(page.locator('details.adv')).toHaveCount(0);
  }
  if (capture && ['desktop', 'iphone'].includes(info.project.name))
    await page.screenshot({
      path: `${capture}/movie-${info.project.name}.png`,
      fullPage: true,
      animations: 'disabled',
    });
});

test('series detail uses the large hero on desktop', async ({ page }, info) => {
  await mock(page);
  await page.goto(`${mount}/tv/1396`);
  if (capture && ['desktop', 'iphone'].includes(info.project.name))
    await page.screenshot({
      path: `${capture}/series-${info.project.name}.png`,
      fullPage: true,
      animations: 'disabled',
    });
  await expect(
    page.getByRole('heading', { name: 'Fixture Series', level: 1 })
  ).toBeVisible();
  const cast = page.getByTestId('detail-cast-crew');
  if (info.project.name === 'desktop') {
    await expect(page.locator('.dhero-big .dhero-text h1')).toHaveText(
      'Fixture Series'
    );
    // the chips sit above the title inside the hero
    await expect(page.locator('.dhero-text .dstatus')).toHaveCount(1);
    const card = page.getByTestId('tv-details-card');
    await expect(card).toContainText('Fixture Network');
    await expect(card).not.toContainText('Genres');
    await card.getByRole('button', { name: 'All details' }).click();
    await expect(card).toContainText('Genres');
    await expect(cast.locator('.cast-card')).toHaveCount(6);
    const radius = await cast
      .locator('.cast-card i')
      .first()
      .evaluate((node) => getComputedStyle(node).borderRadius);
    expect(radius).toBe('50%');
    await expect(page.locator('#seasons')).toBeVisible();
    // seasons as a list: pickable rows, each opens to its episodes
    const seasons = page.locator('.srow');
    await expect(seasons).toHaveCount(2);
    await expect(seasons.first()).toHaveAttribute('role', 'checkbox');
    await expect(page.locator('.season-card')).toHaveCount(0);
    // request options and the new-seasons switch never sit across the page
    await expect(page.locator('.dbody > details.adv')).toHaveCount(0);
    await expect(page.locator('.dbody > .cfg-row')).toHaveCount(0);
    // Trailer and Franchise live in the More actions menu
    await page.getByRole('button', { name: 'More actions' }).click();
    await expect(page.getByRole('link', { name: 'Franchise' })).toBeVisible();
  } else {
    await expect(page.locator('.dhero-big')).toHaveCount(0);
    await expect(cast.locator('.cast-scroll')).toBeVisible();
    await expect(page.locator('#details .dfacts')).toBeVisible();
  }
  if (capture && ['desktop', 'iphone'].includes(info.project.name))
    await page.screenshot({
      path: `${capture}/series-${info.project.name}.png`,
      fullPage: true,
      animations: 'disabled',
    });
});

test('layout checks distinguish collapsed content from visible controls', async ({
  page,
}) => {
  await page.setContent(
    '<details><summary>Options</summary><section><button>Save</button></section></details><button hidden style="display:block">Unexpected</button>'
  );
  const save = page.locator('section button');
  await expect(save).toBeHidden();
  expect(await layoutProblems(page)).toEqual([
    'shown while hidden: button "Unexpected"',
  ]);
  await page.locator('summary').click();
  await expect(save).toBeVisible();
  expect(await save.evaluate((el) => el.checkVisibility())).toBe(true);
});

test('desktop detail pages have nothing cut off, overlapping or stray at any width', async ({
  page,
}, info) => {
  test.skip(!info.project.name.includes('desktop'), 'wide windows only');
  await mock(page);
  for (const width of [1040, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const path of ['/movie/550', '/tv/1396']) {
      await page.goto(`${mount}${path}`);
      await expect(page.locator('.dtitle h1')).toBeVisible();
      await expect(page.locator('.cast-grid')).toBeVisible();
      // four portraits below 1280px so names never break mid-word
      // a fact without a value is left out, not shown blank
      await expect(
        page.locator('#details dt', { hasText: 'Created by' })
      ).toHaveCount(0);
      await expect(page.locator('.cast-card')).toHaveCount(
        width < 1280 ? 4 : 6
      );
      expect(await layoutProblems(page), `${path} at ${width}px`).toEqual([]);
      if (path === '/tv/1396' && width === 1040) {
        await expect(page.getByPlaceholder('My watch partner')).toBeHidden();
        await page.screenshot({ path: info.outputPath('series-closed.png') });
      }
    }
    // the hero's More actions menu: hidden while closed, fully on screen when open
    const menu = page.locator('.doverflow-menu');
    await expect(menu).toBeHidden();
    await page.getByRole('button', { name: 'More actions' }).click();
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('link', { name: 'Franchise' })).toBeInViewport({
      ratio: 1,
    });
    expect(await layoutProblems(page), `open menu at ${width}px`).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
  }
});

test('an administrator sees every action button apart from the others at any width', async ({
  page,
}, info) => {
  test.skip(!info.project.name.includes('desktop'), 'wide windows only');
  await mock(page, true);
  for (const width of [1040, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const path of ['/movie/550', '/tv/1396']) {
      await page.goto(`${mount}${path}`);
      await expect(page.locator('.dtitle h1')).toBeVisible();
      if (path === '/movie/550') {
        const actions = page.locator('.drail-acts');
        await expect(
          actions.getByRole('button', { name: 'Manage' })
        ).toBeVisible();
        await expect(actions.getByTestId('request-3d')).toBeVisible();
        const faults = await actions.evaluate((node) => {
          const rail = node.getBoundingClientRect();
          const boxes = [...node.querySelectorAll('.btn')].map((button) => ({
            name: button.textContent?.trim(),
            box: button.getBoundingClientRect(),
          }));
          return boxes.flatMap(({ name, box }, index) => [
            ...(box.left < rail.left - 1 || box.right > rail.right + 1
              ? [`${name} leaves the poster column`]
              : []),
            ...boxes
              .slice(index + 1)
              .filter(
                (other) =>
                  box.left < other.box.right &&
                  other.box.left < box.right &&
                  box.top < other.box.bottom &&
                  other.box.top < box.bottom
              )
              .map((other) => `${name} overlaps ${other.name}`),
          ]);
        });
        expect(faults, `${path} at ${width}px`).toEqual([]);
      }
      expect(await layoutProblems(page), `${path} at ${width}px`).toEqual([]);
    }
  }
});

test('the cards under a movie or series keep a gap on phones', async ({
  page,
}, info) => {
  test.skip(info.project.name.includes('desktop'), 'phone layout');
  await mock(page, true);
  for (const path of ['/movie/550', '/tv/1396']) {
    await page.goto(`${mount}${path}`);
    const cards = page.locator('.dcols > aside > *');
    await expect(page.locator('.dcols > aside > .dside-card')).toBeVisible();
    const gaps = await cards.evaluateAll((nodes) => {
      const boxes = nodes
        .map((node) => node.getBoundingClientRect())
        .filter((box) => box.height > 0);
      return boxes
        .slice(1)
        .map((box, i) => Math.round(box.top - boxes[i].bottom));
    });
    expect(gaps.length, path).toBeGreaterThan(0);
    expect(Math.min(...gaps), path).toBeGreaterThanOrEqual(10);
  }
});

test('a season status never runs into the season buttons in a narrow window', async ({
  page,
}, info) => {
  test.skip(!info.project.name.includes('desktop'), 'wide windows only');
  await mock(page, true);
  // French has the longer labels
  await page.route('**/api/v1/user/1/settings/main', (route) =>
    route.fulfill({ json: { locale: 'fr' } })
  );
  for (const width of [1040, 1240]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(`${mount}/tv/1396`);
    const rows = page.locator('#seasons .shead');
    await expect(rows).toHaveCount(2);
    const faults = await rows.evaluateAll((nodes) =>
      nodes.flatMap((node) => {
        const pill = node.querySelector('.srow > .pill');
        const buttons = node.querySelector('.sacts');
        if (!pill || !buttons) return [];
        const a = pill.getBoundingClientRect();
        const b = buttons.getBoundingClientRect();
        return a.right > b.left && a.bottom > b.top && a.top < b.bottom
          ? [
              `${pill.textContent} ends ${a.right - b.left}px inside the buttons`,
            ]
          : [];
      })
    );
    expect(faults, `${width}px`).toEqual([]);
    expect(
      await rows.locator('.srow > .pill').count(),
      'the season status is shown'
    ).toBeGreaterThan(0);
  }
});

test('series seasons start unticked, with entire-series and selected-seasons requests', async ({
  page,
}) => {
  await mock(page);
  await page.goto(`${mount}/tv/1396`);
  const entire = page
    .getByRole('button', { name: 'Request entire series' })
    .filter({ visible: true })
    .first();
  const selected = page
    .getByRole('button', { name: /Request selected seasons|Request 1 season/ })
    .filter({ visible: true })
    .first();
  const wide = (page.viewportSize()?.width ?? 0) >= 1040;
  await expect(entire).toBeEnabled();
  if (wide) {
    // both buttons on wide pages; the selected one waits for a pick
    await expect(selected).toHaveText('Request selected seasons');
    await expect(selected).toBeDisabled();
  } else {
    // the phone/tablet bar holds one button: entire series until a season is picked
    await expect(selected).toHaveCount(0);
  }
  await expect(
    page.getByText('Pick seasons, or request the entire series.')
  ).toBeVisible();
  const boxes = page
    .getByRole('checkbox', { name: /Season [12]/ })
    .filter({ visible: true });
  await expect(boxes).toHaveCount(2);
  for (const box of await boxes.all()) await expect(box).not.toBeChecked();
  await boxes.first().click();
  await expect(boxes.first()).toBeChecked();
  await expect(selected).toHaveText('Request 1 season');
  await expect(selected).toBeEnabled();
  if (!wide) await expect(entire).toHaveCount(0);
});
