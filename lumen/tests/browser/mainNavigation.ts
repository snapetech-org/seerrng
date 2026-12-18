import { expect, type Page } from '@playwright/test';

// Library and tool pages left the You page (settings overhaul step 4). People
// reach them from the main navigation: the sidebar on wide screens, or the
// More menu that opens the same navigation on phones and tablets.
export async function openMainNavigation(
  page: Page,
  moreLabel = 'More navigation'
) {
  const nav = page.locator('#mobile-primary-navigation');
  if ((page.viewportSize()?.width ?? 0) < 1040) {
    const more = page.getByRole('button', { name: moreLabel });
    await more.click();
    await expect(more).toHaveCount(0);
  }
  await expect(nav).toBeVisible();
  // Most callers exercise a destination after opening the navigation. Keep the
  // dedicated navigation-categories tests independent so they cover the
  // collapsed-by-default state.
  await nav.locator('details.nav-group').evaluateAll((groups) => {
    for (const group of groups) (group as HTMLDetailsElement).open = true;
  });
  return nav;
}
