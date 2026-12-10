import type { Page } from '@playwright/test';

// Movie and series pages below 1040px keep the phone layout (no hero menu or side column):
// Trailer, Franchise and Explore Associations sit in the options list instead.
// Details and Cast are open at every width, so there is nothing to unfold.
export const narrowDetail = (page: Page) =>
  (page.viewportSize()?.width ?? 0) < 1040;

// Opens every fact: "All details" under the short facts.
export async function openDetails(page: Page) {
  await page.locator('#details .dfacts').first().waitFor({ state: 'attached' });
  const all = page.locator('#details .dfacts > button[aria-expanded="false"]');
  if (await all.count()) await all.first().click();
}
