import { expect, test, type Page } from '@playwright/test';
import { openPhoneSections } from './phoneSections';

const mount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
const appPath = (path: string) => `${mount}${path}`;

async function setupFixtures(
  page: Page,
  {
    permissions = 2,
    userId = 1,
    lumenConfig = {},
  }: {
    permissions?: number;
    userId?: number;
    lumenConfig?: Record<string, unknown>;
  } = {}
) {
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: lumenConfig })
  );
  await page.route('**/api/v1/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname
      .replace(/^\/lumen/, '')
      .replace(/^\/api\/v1/, '');
    if (pathname === '/auth/me')
      return route.fulfill({
        json: { id: userId, permissions, displayName: 'Tester', userType: 2 },
      });
    if (pathname === '/settings/public')
      return route.fulfill({
        json: { initialized: true, enable4k: true },
      });
    if (pathname === '/settings/main')
      return route.fulfill({
        json: {
          applicationTitle: 'SeerrNG',
          enable4k: true,
          partialRequestsEnabled: true,
        },
      });
    if (pathname === '/settings/quotas') return route.fulfill({ json: {} });
    if (pathname === '/user/1/settings/main')
      return route.fulfill({ json: { locale: 'en' } });
    if (pathname === '/user/1/quota') return route.fulfill({ json: {} });
    return route.fulfill({ json: {} });
  });
}

test('admin search jumps from /admin to /admin/requests#enable4k, highlights target, and manages recent searches', async ({
  page,
}) => {
  await setupFixtures(page, { permissions: 2 });
  await page.goto(appPath('/admin'));

  const box = page.getByRole('searchbox', { name: 'Search Settings' });
  await box.fill('4k');

  const listbox = page.getByRole('listbox', { name: 'Settings suggestions' });
  await expect(listbox).toBeVisible();
  const option = listbox.getByRole('option', { name: /4K Requests/i }).first();
  await expect(option).toBeVisible();
  await option.click();

  await expect(page).toHaveURL(/\/admin\/requests#enable4k$/);
  const target = page.locator('#enable4k');
  await expect(target).toBeVisible();
  await expect(target).toHaveClass(/settings-search-hit/);

  await page.goto(appPath('/admin'));
  const recentRegion = page.getByRole('region', { name: 'Recent' });
  await expect(
    recentRegion.getByRole('button', { name: '4k', exact: true })
  ).toBeVisible();

  await recentRegion
    .getByRole('button', { name: 'Clear', exact: true })
    .click();
  await expect(recentRegion).toBeHidden();
});

test('settings history belongs to the signed-in account', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'lumen-settings-recent-searches',
      JSON.stringify(['Unowned search'])
    );
    localStorage.setItem(
      'lumen-settings-recent-searches:1',
      JSON.stringify(['Private admin search'])
    );
    localStorage.setItem(
      'lumen-settings-recent-searches:2',
      JSON.stringify(['My search'])
    );
  });
  await setupFixtures(page, { permissions: 4, userId: 2 });
  await page.goto(appPath('/me'));
  const recent = page.getByRole('region', { name: 'Recent' });
  await expect(recent.getByRole('button', { name: 'My search' })).toBeVisible();
  await expect(
    recent.getByRole('button', { name: 'Private admin search' })
  ).toHaveCount(0);
  await expect(
    recent.getByRole('button', { name: 'Unowned search' })
  ).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      localStorage.getItem('lumen-settings-recent-searches')
    )
  ).toBeNull();
});

test('member search excludes admin settings and hidden youPage sections and opens folded mobile sections', async ({
  page,
}) => {
  // Permission 4 (Manage Settings) is NOT admin and respects youPage exclusions
  await setupFixtures(page, {
    permissions: 4,
    lumenConfig: { youPage: { hideSections: ['play'] } },
  });
  await page.goto(appPath('/me'));

  const box = page.getByRole('searchbox', { name: 'Search settings…' });

  await box.fill('proxy password');
  const listbox = page.getByRole('listbox', { name: 'Settings suggestions' });
  await expect(
    listbox.getByRole('option', { name: /Proxy Password/i })
  ).toHaveCount(0);

  await box.fill('music previews');
  await expect(
    listbox.getByRole('option', { name: /30-Second Music Previews/i })
  ).toHaveCount(0);

  await box.fill('thme');
  const didYouMeanOption = listbox.getByRole('option', {
    name: /Did you mean/i,
  });
  await expect(didYouMeanOption).toBeVisible();
  await didYouMeanOption.click();

  await expect(box).toHaveValue(/theme/i);
  const themeOption = listbox
    .getByRole('option', { name: /^Theme\b/i })
    .first();
  await expect(themeOption).toBeVisible();
  await themeOption.click();

  await expect(page).toHaveURL(/\/me#theme$/);
  const themeRow = page.locator('#theme');
  await expect(themeRow).toBeVisible();
  await expect(themeRow).toHaveClass(/settings-search-hit/);
});

test('supports keyboard navigation, Looking for links, and Reset to defaults confirmation list', async ({
  page,
}) => {
  await setupFixtures(page, { permissions: 2 });
  await page.goto(appPath('/me'));

  const box = page.getByRole('searchbox', { name: 'Search settings…' });
  await box.fill('requests');
  const listbox = page.getByRole('listbox', { name: 'Settings suggestions' });
  await expect(listbox).toBeVisible();
  await expect(
    listbox.getByRole('group', { name: 'Looking for' })
  ).toBeVisible();

  await box.press('ArrowDown');
  await expect(box).toHaveAttribute('aria-activedescendant', /opt-0$/);
  await box.press('Escape');
  await expect(listbox).toBeHidden();

  // on phones Reset sits in a folded section
  await openPhoneSections(page);
  await page.getByRole('button', { name: 'Reset to defaults' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.reset-list li').first()).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Keep it' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Reset' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Keep it' }).click();
  await expect(dialog).toBeHidden();
});
