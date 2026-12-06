import { expect, test, type Page } from '@playwright/test';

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

async function mock(page: Page) {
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
        json: { id: 1, displayName: 'Viewer', permissions: 32 },
      });
    if (path === '/user/1/settings/main')
      return route.fulfill({ json: { locale: 'en' } });
    if (path === '/settings/public')
      return route.fulfill({ json: { mediaServerType: 1 } });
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
          parts: [
            { id: 550, title: 'Fixture Film', mediaType: 'movie' },
            { id: 551, title: 'Fixture Film 2', mediaType: 'movie' },
          ],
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
            { id: 2, seasonNumber: 2, name: 'Season 2', episodeCount: 8 },
          ],
          networks: [{ id: 3, name: 'Fixture Network' }],
          mediaInfo: {},
          credits: { cast, crew },
          keywords: [],
        },
      });
    return route.fulfill({ json: { results: [] } });
  });
}

test('movie detail uses the side column on desktop', async ({ page }, info) => {
  await mock(page);
  await page.goto(`${mount}/movie/550`);
  await expect(
    page.getByRole('heading', { name: 'Fixture Film', level: 1 })
  ).toBeVisible();
  const cast = page.getByTestId('detail-cast-crew');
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
    await expect(cast).toHaveJSProperty('tagName', 'DETAILS');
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
    // seasons as poster cards, still pickable
    const seasons = page.locator('.season-card');
    await expect(seasons).toHaveCount(2);
    await expect(seasons.first()).toHaveAttribute('role', 'checkbox');
    // request options and the new-seasons switch never sit across the page
    await expect(page.locator('.dbody > details.adv')).toHaveCount(0);
    await expect(page.locator('.dbody > .cfg-row')).toHaveCount(0);
    // Trailer and Franchise live in the More actions menu
    await page.getByRole('button', { name: 'More actions' }).click();
    await expect(page.getByRole('link', { name: 'Franchise' })).toBeVisible();
  } else {
    await expect(page.locator('.dhero-big')).toHaveCount(0);
    await expect(cast).toHaveJSProperty('tagName', 'DETAILS');
  }
  if (capture && ['desktop', 'iphone'].includes(info.project.name))
    await page.screenshot({
      path: `${capture}/series-${info.project.name}.png`,
      fullPage: true,
      animations: 'disabled',
    });
});
