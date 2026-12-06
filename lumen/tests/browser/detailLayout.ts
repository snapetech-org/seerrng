import type { Page } from '@playwright/test';

// Movie and series pages fold Details and Cast & Crew into boxes below 1040px. Wider windows
// show them open in the side column or Details card, so there is nothing to click open.
export const foldedDetails = (page: Page) =>
  (page.viewportSize()?.width ?? 0) < 1040;

// Opens every fact: the folded Details box below 1040px, "All details" in the side column above.
export async function openDetails(page: Page) {
  if (foldedDetails(page)) {
    await page.locator('details#details > summary').click();
    return;
  }
  await page.locator('#details .dfacts').first().waitFor({ state: 'attached' });
  const all = page.locator('#details .dfacts > button[aria-expanded="false"]');
  if (await all.count()) await all.first().click();
}
