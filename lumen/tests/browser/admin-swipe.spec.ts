import { expect, test } from '@playwright/test';
import { openMainNavigation } from './mainNavigation';
import { openPhoneSections } from './phoneSections';

const testAppPath = (path: string) =>
  `${process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : ''}${path}`;

for (const permissions of [0, 4, 32, 2, 262144]) {
  test(`Swipe navigation follows request access (permissions: ${permissions})`, async ({
    page,
  }, info) => {
    await page.route('https://**/*', (route) => route.abort());
    await page.route('**/lumen-config.json', (route) =>
      route.fulfill({ json: {} })
    );
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname
        .replace(/^\/lumen(?=\/)/, '')
        .slice(7);
      if (path === '/auth/me')
        return route.fulfill({
          json: { id: 1, displayName: 'Viewer', permissions },
        });
      if (path === '/settings/public')
        return route.fulfill({
          json: { swipeEnabled: true, mediaServerType: 1 },
        });
      if (path === '/user/1/settings/main')
        return route.fulfill({ json: { enabledMediaCategories: {} } });
      // the menu entry shows when Swipe offers this account a deck
      if (path === '/swipe/status')
        return route.fulfill({
          json: { enabled: true, mediaTypes: ['movie'] },
        });
      return route.fulfill({ json: { results: [] } });
    });

    // any request permission: the general one or a per-kind one such as movies
    const canUseSwipe = (permissions & (2 | 32 | 262144)) !== 0;
    await page.goto(testAppPath('/'));
    const desktop = (page.viewportSize()?.width ?? 0) >= 1040;
    if (desktop) {
      await page
        .locator('.side details.nav-group')
        .last()
        .locator('summary')
        .click();
      const nav = page.getByRole('navigation', {
        name: 'Main navigation',
        exact: true,
      });
      const link = nav.getByRole('link', { name: 'Swipe', exact: true });
      await expect(link).toHaveCount(canUseSwipe ? 1 : 0);
      await page.screenshot({ path: info.outputPath('discover.png') });
      if (canUseSwipe) {
        await link.click();
        await expect(page).toHaveURL(/\/swipe$/);
      }
    } else {
      // Scrolling can intentionally mark the tab bar aria-hidden while it
      // slides away; keep a DOM locator for its geometry and initial click.
      const tabs = page.locator('nav.tabbar[aria-label="Tabs"]');
      // Swipe left the You page (settings overhaul step 4): phones open it
      // from the More menu
      const menu = await openMainNavigation(page);
      const link = menu.getByRole('link', { name: 'Swipe', exact: true });
      await expect(link).toHaveCount(canUseSwipe ? 1 : 0);
      if (canUseSwipe) {
        await link.scrollIntoViewIfNeeded();
        const linkBottom = await link.evaluate(
          (element) => element.getBoundingClientRect().bottom
        );
        const tabsTop = await tabs.evaluate(
          (element) => element.getBoundingClientRect().top
        );
        expect(linkBottom).toBeLessThan(tabsTop);
        await page.screenshot({ path: info.outputPath('more-menu.png') });
        await link.click();
        await expect(page).toHaveURL(/\/swipe$/);
      } else {
        await page.screenshot({ path: info.outputPath('more-menu.png') });
      }
    }
  });
}

test('Swipe settings test the provider and save enablement without resending its key', async ({
  page,
}, info) => {
  const path = '/api/v1/settings/swipe';
  let saved = {
    enabled: false,
    aiProvider: 'openai',
    aiModel: 'fixture-model',
    aiBaseUrl: 'https://model.internal/v1',
    aiEffort: 'low',
    aiApiKeyConfigured: true,
  };
  let failReadback = false;
  let saveCount = 0;
  const writes: Record<string, unknown>[] = [];
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const url = new URL(request.url()).pathname;
    if (url.endsWith('/auth/me'))
      return route.fulfill({ json: { id: 1, permissions: 2 } });
    if (url.endsWith('/settings/public'))
      return route.fulfill({ json: { swipeEnabled: saved.enabled } });
    if (url.endsWith('/swipe/status'))
      return route.fulfill({ json: { enabled: true, mediaTypes: ['movie'] } });
    if (url === path + '/test') {
      writes.push(request.postDataJSON());
      return route.fulfill({ json: { success: true } });
    }
    if (url !== path) return route.fulfill({ json: {} });
    if (request.method() === 'GET') {
      if (failReadback) {
        failReadback = false;
        return route.fulfill({
          status: 503,
          json: { message: 'Temporary failure' },
        });
      }
      return route.fulfill({ json: saved });
    }
    if (request.method() === 'PUT') {
      const body = request.postDataJSON();
      writes.push(body);
      if (saveCount === 0) failReadback = true;
      saved = { ...saved, ...body };
      saveCount++;
    }
    return route.fulfill({ json: saved });
  });
  await page.goto(testAppPath('/admin'));
  await openPhoneSections(page);
  await page.getByRole('link', { name: 'Open Swipe Settings' }).click();
  await expect(page).toHaveURL(/\/admin\/swipe$/);
  await page.getByLabel('Enable Swipe').check();
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.getByText('Swipe settings saved.')).toBeVisible();
  await page.getByRole('link', { name: 'Configure AI Provider' }).click();
  await expect(page).toHaveURL(/\/admin\/ai#swipe-ai-provider$/);
  await page.getByRole('combobox', { name: 'Effort' }).selectOption('high');
  await page.getByRole('button', { name: 'Test AI Ordering' }).click();
  await expect(
    page.getByText('The AI provider answered the test request.')
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath('swipe-admin.png'),
    fullPage: true,
  });
  const save = page.getByRole('button', { name: 'Save Discovery AI' });
  // the AI provider form confirms its own save with a fresh read, which fails
  // once here
  failReadback = true;
  await save.click();
  await expect(
    page.getByText('Swipe settings saved.', { exact: true })
  ).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText(
    'The server accepted the change, but Lumen could not confirm the saved state.'
  );
  await page.getByRole('alert').scrollIntoViewIfNeeded();
  await page.screenshot({
    path: info.outputPath('swipe-readback-failure.png'),
  });
  await save.click();
  await expect(page.getByText('Swipe settings saved.')).toBeVisible();
  for (const write of writes) expect(write).not.toHaveProperty('aiApiKey');
  // turning Swipe on is saved on its own page; the AI provider form (its one
  // home since settings overhaul step 3b) sends only provider fields
  const swipeWrites = writes.filter((write) => !('aiEffort' in write));
  expect(swipeWrites.length).toBeGreaterThanOrEqual(1);
  for (const write of swipeWrites)
    expect(write).toHaveProperty('enabled', true);
  const aiWrites = writes.filter((write) => 'aiEffort' in write);
  expect(aiWrites.length).toBeGreaterThanOrEqual(2);
  for (const write of aiWrites) {
    expect(write).toMatchObject({
      aiProvider: 'openai',
      aiEffort: 'high',
      clearAiApiKey: false,
    });
  }
  await page.goto(testAppPath('/'));
  const menu = await openMainNavigation(page);
  await expect(
    menu.getByRole('link', { name: 'Swipe', exact: true })
  ).toBeVisible();
});
