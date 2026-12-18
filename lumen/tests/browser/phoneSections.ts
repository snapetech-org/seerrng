import type { Page } from '@playwright/test';

// Phones fold settings groups (You, Administration) behind their titles. Opens every folded
// group on the page so a test can check what is inside; wider screens show them open already.
// Groups can appear as the page's data arrives, so it keeps looking for a moment.
export async function openPhoneSections(page: Page) {
  // Existing route tests inspect direct menu links. The focused navigation
  // tests cover the default-collapsed state without using this helper.
  const navigationGroups = page.locator(
    '#mobile-primary-navigation details.nav-group'
  );
  await navigationGroups
    .first()
    .waitFor({ state: 'attached', timeout: 5000 })
    .catch(() => {});
  await navigationGroups.evaluateAll((groups) => {
    for (const group of groups) (group as HTMLDetailsElement).open = true;
  });
  // wider screens never fold these groups, so there is nothing to wait for
  if ((page.viewportSize()?.width ?? 0) >= 700) return;
  const closed = page.locator('details.phone-section:not([open]) > summary');
  await closed
    .first()
    .waitFor({ timeout: 3000 })
    .catch(() => {});
  const until = Date.now() + 1500;
  while (Date.now() < until) {
    if (await closed.count()) await closed.first().click();
    else await page.waitForTimeout(150);
  }
  // opening groups scrolls the page, which tucks the tab bar away; the top shows it again
  await page.evaluate(() => window.scrollTo(0, 0));
}
