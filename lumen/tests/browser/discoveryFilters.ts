import { expect, type Page } from '@playwright/test';

// Phones keep the discovery filters in a bottom sheet behind one Filters button; wider screens
// show them inline, so these do nothing there.
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1440) < 700;

export async function openDiscoveryFilters(page: Page) {
  if (!isPhone(page)) return;
  const sheet = page.locator('.browse-filter-sheet');
  if (await sheet.isVisible()) return;
  // pages without the Filters button (comics, for one) keep More Filters on the page
  const button = page.locator('.browse-filters-btn');
  await page
    .locator('.browse-filters-btn, details.more-filters')
    .first()
    .waitFor();
  if (!(await button.isVisible())) return;
  await button.click();
  await expect(sheet).toBeVisible();
}

export async function closeDiscoveryFilters(page: Page) {
  if (!isPhone(page)) return;
  const sheet = page.locator('.browse-filter-sheet');
  if (!(await sheet.isVisible())) return;
  await sheet.locator('.pk-foot .btn-primary').click();
  await expect(sheet).toHaveCount(0);
}

// Phones fold a detail page's occasional actions into the More sheet
export async function openMoreActions(page: Page) {
  if (!isPhone(page)) return;
  // by its list, so it works in every language
  const sheet = page
    .getByRole('dialog')
    .filter({ has: page.locator('.more-actions-list') });
  if (await sheet.isVisible()) return;
  await page.locator('.more-actions-btn').click();
  await expect(sheet).toBeVisible();
}

// An album keeps its own More menu; on phones Library Health sits in it
export async function openAlbumMore(page: Page) {
  const menu = page.locator('details.music-more');
  if (await menu.evaluate((el) => (el as HTMLDetailsElement).open)) return;
  await menu.locator('summary').click();
}
