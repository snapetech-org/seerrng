import { expect, test, type Locator, type Page } from '@playwright/test';
import { openSections } from './discoveryFilters';

const mount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
const appPath = (path: string) => `${mount}${path}`;

async function adminFixtures(page: Page) {
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname
      .replace(/^\/lumen/, '')
      .replace(/^\/api\/v1/, '');
    if (path === '/auth/me')
      return route.fulfill({
        json: { id: 1, permissions: 2, displayName: 'Admin' },
      });
    if (path === '/user/1/settings/main')
      return route.fulfill({ json: { locale: 'en' } });
    if (path === '/status/tls')
      return route.fulfill({ json: { environmentOverrides: [] } });
    if (path === '/settings/network')
      return route.fulfill({
        json: {
          apiRequestTimeout: 10000,
          dnsCache: { enabled: true, forceMinTtl: 0, forceMaxTtl: -1 },
          proxy: { enabled: false, hostname: '', port: 8080 },
          tls: { mode: 'disabled', httpsPort: 5056 },
        },
      });
    return route.fulfill({ json: {} });
  });
}

async function memberFixtures(page: Page) {
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/auth/me'))
      return route.fulfill({
        json: { id: 2, displayName: 'Viewer', permissions: 32, userType: 2 },
      });
    if (path.endsWith('/settings/public'))
      return route.fulfill({ json: { applicationTitle: 'SeerrNG' } });
    if (path.endsWith('/user/2/settings/main'))
      return route.fulfill({ json: { username: 'Viewer' } });
    if (path.endsWith('/user/2/settings/password'))
      return route.fulfill({ json: { hasPassword: true } });
    return route.fulfill({ json: [] });
  });
}

// The ? popover must stay fully on screen, phones included.
async function expectInsideViewport(page: Page, popover: Locator) {
  const box = await popover.boundingBox();
  const viewport = page.viewportSize()!;
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
}

test('admin setting rows show a help line and a keyboard-closable ? popover', async ({
  page,
}) => {
  await adminFixtures(page);
  await page.goto(appPath('/admin/network'));
  await expect(
    page.getByRole('heading', { name: 'Network Settings' })
  ).toBeVisible();

  const row = page.locator('.setting-row', {
    has: page.getByLabel('API Request Timeout'),
  });
  await expect(row.locator('.setting-row-help')).toContainText(
    'Set to 0 for no timeout.'
  );
  const help = row.getByRole('button', { name: 'More help' });
  await expect(help).toHaveAccessibleDescription('API Request Timeout');
  // the ? never steals the setting's own label
  await expect(page.getByLabel('API Request Timeout')).toHaveCount(1);
  await expect(help).toHaveAttribute('aria-expanded', 'false');
  await help.click();
  await expect(help).toHaveAttribute('aria-expanded', 'true');
  const popover = page.getByRole('dialog', {
    name: 'API Request Timeout details',
  });
  await expect(popover).toContainText('before aborting');
  await expect(popover).toContainText('intermittent metadata failures');
  await expectInsideViewport(page, popover);

  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);
  await expect(help).toBeFocused();
  await expect(help).toHaveAttribute('aria-expanded', 'false');

  // Opening the popover never changes the setting it explains.
  await expect(page.getByLabel('API Request Timeout')).toHaveValue('10');

  await page.keyboard.press('Enter');
  await expect(popover).toBeVisible();
  await popover.getByRole('button', { name: 'Close help' }).click();
  await expect(popover).toHaveCount(0);
  await expect(help).toBeFocused();

  await help.click();
  await expect(popover).toBeVisible();
  await page
    .getByRole('heading', { name: 'Network Settings' })
    .click({ force: true });
  await expect(popover).toHaveCount(0);

  const helpButtons = page.locator('main .setting-row .help-tip-btn');
  expect(await helpButtons.count()).toBeGreaterThan(5);
  for (const description of await helpButtons.evaluateAll((buttons) =>
    buttons.map(
      (button) =>
        document.getElementById(button.getAttribute('aria-describedby') ?? '')
          ?.textContent ?? ''
    )
  ))
    expect(description.trim()).not.toBe('');
});

test('personal setting rows reuse the settings search help text', async ({
  page,
}) => {
  await memberFixtures(page);
  await page.goto(appPath('/me/account'));
  await openSections(page);
  await expect(page.getByLabel('Display Name')).toHaveValue('Viewer');

  const row = page.locator('.setting-row', {
    has: page.getByLabel('Display Name'),
  });
  await expect(row.locator('.setting-row-help')).toHaveText(
    'Change the display name shown on your profile and requests.'
  );
  const help = row.getByRole('button', { name: 'More help' });
  await expect(help).toHaveAccessibleDescription('Display Name');
  await help.focus();
  await page.keyboard.press('Enter');
  const popover = page.getByRole('dialog', { name: 'Display Name details' });
  await expect(popover).toContainText('Cannot be empty.');
  await expectInsideViewport(page, popover);
  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);
  await expect(help).toBeFocused();
});
