import { expect, test, type Page } from '@playwright/test';

async function setupRoutes(page: Page) {
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;

    if (pathname === '/api/v1/auth/me') {
      await route.fulfill({
        json: {
          id: 1,
          email: 'admin@seerr.dev',
          displayName: 'Admin',
          permissions: 2,
          userType: 1,
        },
      });
      return;
    }

    if (pathname === '/api/v1/settings/public') {
      await route.fulfill({
        json: {
          initialized: true,
          applicationTitle: 'SeerrNG',
          booksEnabled: true,
          musicEnabled: true,
          aurralEnabled: true,
          enabledMediaCategories: {
            movie: true,
            tv: true,
            music: true,
            ebook: true,
            audiobook: true,
            comic: true,
            game: true,
            podcast: true,
            adult: true,
          },
        },
      });
      return;
    }

    if (pathname.startsWith('/api/v1/user/1/settings')) {
      await route.fulfill({ json: { locale: 'en' } });
      return;
    }

    if (pathname === '/api/v1/music/status') {
      await route.fulfill({
        json: {
          configured: true,
          available: true,
          hasLidarr: true,
          hasAurral: true,
        },
      });
      return;
    }

    if (pathname === '/api/v1/music/activity') {
      await route.fulfill({
        json: { active: [], queued: [], recent: [], failedTotal: 0 },
      });
      return;
    }

    if (pathname === '/api/v1/music/search') {
      const q = url.searchParams.get('query') ?? '';
      await route.fulfill({
        json: {
          artists: q
            ? [
                {
                  mbid: '00000000-0000-0000-0000-000000000001',
                  name: q,
                },
              ]
            : [],
          albums: [],
          tracks: [],
        },
      });
      return;
    }

    if (pathname.startsWith('/api/v1/music/')) {
      await route.fulfill({
        json: {
          artists: [],
          albums: [],
          items: [],
          categories: [],
          total: 0,
        },
      });
      return;
    }

    await route.fulfill({
      json: { page: 1, totalPages: 1, totalResults: 0, results: [] },
    });
  });

  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded-recent-searches')) return;
    sessionStorage.setItem('seeded-recent-searches', '1');
    localStorage.setItem(
      'lumen-music-recent-searches:1',
      JSON.stringify(['Boards of Canada', 'Radiohead'])
    );
    localStorage.setItem(
      'lumen-recent-searches:1',
      JSON.stringify(['Inception', 'Dune'])
    );
  });
}

test('recent searches row sits directly below search input on Music and Search pages', async ({
  page,
}) => {
  await setupRoutes(page);

  await page.goto('/music', { waitUntil: 'domcontentloaded' });

  const recentRow = page.locator('.music-recent-row');
  await expect(recentRow).toBeVisible();
  await expect(
    recentRow.getByRole('link', { name: 'Boards of Canada' })
  ).toBeVisible();

  const pageSearchInput = page.locator('.music-page-search input').first();
  const activeSearchInput = (await pageSearchInput.isVisible())
    ? pageSearchInput
    : page.locator('#tq');
  await expect(activeSearchInput).toBeVisible();

  const searchBox = await activeSearchInput.boundingBox();
  const recentBox = await recentRow.boundingBox();
  expect(searchBox).not.toBeNull();
  expect(recentBox).not.toBeNull();
  expect(recentBox!.y).toBeGreaterThanOrEqual(
    searchBox!.y + searchBox!.height - 1
  );

  const tabOrShortcut = page
    .locator('.music-shortcuts, .music-home-tabs, [role="tablist"]')
    .first();
  if ((await tabOrShortcut.count()) > 0 && (await tabOrShortcut.isVisible())) {
    const belowBox = await tabOrShortcut.boundingBox();
    expect(belowBox).not.toBeNull();
    expect(recentBox!.y + recentBox!.height).toBeLessThanOrEqual(
      belowBox!.y + 1
    );
  }

  // Tap to search updates query and runs music search.
  await recentRow.getByRole('link', { name: 'Boards of Canada' }).click();
  await expect(page).toHaveURL(/\/music\?q=Boards(\+|%20)of(\+|%20)Canada/);

  // Navigate back to cleared /music and verify Clear removes recent searches.
  await page.goto('/music', { waitUntil: 'domcontentloaded' });
  await expect(recentRow).toBeVisible();
  await recentRow.getByRole('button', { name: 'Clear' }).click();
  await expect(recentRow).toHaveCount(0);

  // On desktop the Search page uses the top bar's search box; the in-page box is phone-only.
  if ((page.viewportSize()?.width ?? 0) >= 768) return;
  // Verify Search page also shows Recent searches directly below #sq and above category scope chips.
  await page.goto('/search', { waitUntil: 'domcontentloaded' });
  const searchInput = page.locator('#sq');
  const searchRecentRow = page.locator('.recent');
  const scopeChips = page.locator('#sq-anchor ~ .chips').first();

  await expect(searchInput).toBeVisible();
  await expect(searchRecentRow).toBeVisible();
  await expect(scopeChips).toBeVisible();

  const sqBox = await searchInput.boundingBox();
  const srBox = await searchRecentRow.boundingBox();
  const chipsBox = await scopeChips.boundingBox();
  expect(sqBox).not.toBeNull();
  expect(srBox).not.toBeNull();
  expect(chipsBox).not.toBeNull();
  expect(srBox!.y).toBeGreaterThanOrEqual(sqBox!.y + sqBox!.height - 1);
  expect(srBox!.y + srBox!.height).toBeLessThanOrEqual(chipsBox!.y + 1);

  await searchRecentRow.getByRole('button', { name: 'Inception' }).click();
  await expect(page).toHaveURL(/\/search\?q=Inception/);

  await page.goto('/search', { waitUntil: 'domcontentloaded' });
  const searchRecentSection = page
    .locator('section')
    .filter({ has: page.locator('.recent') });
  await expect(searchRecentSection).toBeVisible();
  await searchRecentSection.getByRole('button', { name: 'Clear' }).click();
  await expect(page.locator('.recent')).toHaveCount(0);
});
