import { expect, test } from '@playwright/test';

const mount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
const appPath = (path: string) => `${mount}${path}`;

for (const viewport of [
  { name: 'desktop sidebar', width: 1440, height: 1000 },
  { name: '594px screenshot at 2x', width: 297, height: 1024 },
  { name: 'phone navigation drawer', width: 390, height: 844 },
]) {
  test(`navigation categories start collapsed and Music stays with discovery (${viewport.name})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({
      width: viewport.width,
      height: viewport.height,
    });
    await page.route('https://**/*', (route) => route.abort());
    await page.route('**/lumen-config.json', (route) =>
      route.fulfill({ json: {} })
    );
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname
        .replace(/^\/lumen(?=\/)/, '')
        .replace(/^\/api\/v1/, '');
      if (path === '/auth/me')
        return route.fulfill({
          json: { id: 1, displayName: 'Admin', permissions: 2, userType: 2 },
        });
      if (path === '/settings/public')
        return route.fulfill({
          json: {
            applicationTitle: 'SeerrNG',
            booksEnabled: true,
            musicEnabled: true,
            softwareEnabled: true,
            romarrEnabled: true,
            enabledMediaCategories: { music: true, game: true },
          },
        });
      if (path === '/user/1/settings/main')
        return route.fulfill({
          json: { enabledMediaCategories: { music: true, game: true } },
        });
      return route.fulfill({ json: { results: [], page: 1, totalPages: 1 } });
    });

    await page.goto(appPath('/'));
    if (viewport.width < 1040)
      await page.getByRole('button', { name: 'More navigation' }).click();
    const nav = page.locator('#mobile-primary-navigation');
    await expect(nav).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(viewport.width);

    const discoverSummary = nav
      .locator('summary')
      .filter({ hasText: 'Discover' });
    const discover = discoverSummary.locator('..');
    await expect(discover).toHaveJSProperty('open', false);
    const music = nav.locator('a[href="/music"]');
    await expect(music).toBeHidden();
    await expect(music).toHaveAttribute('href', appPath('/music'));
    await expect(nav.locator('summary', { hasText: 'Music' })).toHaveCount(0);

    const groups = nav.locator('details.nav-group');
    await expect(groups).toHaveCount(4);
    for (const group of await groups.all())
      await expect(group).toHaveJSProperty('open', false);

    await page.screenshot({
      path: info.outputPath('navigation-groups-collapsed.png'),
      fullPage: true,
    });

    await discoverSummary.focus();
    await page.keyboard.press('Enter');
    await expect(discover).toHaveJSProperty('open', true);
    await expect(music).toBeVisible();

    const gamesSummary = nav.locator('summary').filter({ hasText: 'Games' });
    const games = gamesSummary.locator('..');
    await expect(gamesSummary).toBeVisible();
    await expect(
      games.getByRole('link', { name: 'Browse Games', exact: true })
    ).toBeHidden();
    await gamesSummary.focus();
    await page.keyboard.press('Enter');
    await expect(games).toHaveJSProperty('open', true);
    await expect(
      games.getByRole('link', { name: 'Browse Games', exact: true })
    ).toBeVisible();

    const administrationSummary = nav
      .locator('summary')
      .filter({ hasText: 'Administration' });
    const administration = administrationSummary.locator('..');
    await expect(administrationSummary).toBeVisible();
    await administrationSummary.click();
    await expect(administration).toHaveJSProperty('open', true);
    await expect(
      administration.getByRole('link', {
        name: 'Member experience',
        exact: true,
      })
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(viewport.width);

    await page.screenshot({
      path: info.outputPath('navigation-groups-expanded.png'),
      fullPage: true,
    });

    await page.goto(appPath('/music'));
    await expect(discover).toHaveJSProperty('open', true);
    await page.goto(appPath('/admin'));
    await expect(
      nav
        .locator('details.nav-group')
        .filter({ hasText: 'Administration' })
        .first()
    ).toHaveJSProperty('open', true);
  });
}

for (const viewport of [
  { name: 'desktop sidebar', width: 1440, height: 1000 },
  { name: 'phone navigation drawer', width: 390, height: 844 },
]) {
  test(`Discover row links home and keeps one size on every page (${viewport.name})`, async ({
    page,
  }) => {
    await page.setViewportSize({
      width: viewport.width,
      height: viewport.height,
    });
    await page.route('https://**/*', (route) => route.abort());
    await page.route('**/lumen-config.json', (route) =>
      route.fulfill({ json: {} })
    );
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname
        .replace(/^\/lumen(?=\/)/, '')
        .replace(/^\/api\/v1/, '');
      if (path === '/auth/me')
        return route.fulfill({
          json: { id: 1, displayName: 'Admin', permissions: 2, userType: 2 },
        });
      return route.fulfill({ json: { results: [], page: 1, totalPages: 1 } });
    });
    const openNav = async () => {
      if (viewport.width < 1040)
        await page.getByRole('button', { name: 'More navigation' }).click();
      const nav = page.locator('#mobile-primary-navigation');
      await expect(nav).toBeVisible();
      return nav;
    };
    const row = async () => {
      const nav = await openNav();
      const link = nav.getByRole('link', { name: 'Discover', exact: true });
      const toggle = nav.locator('summary').filter({ hasText: 'Discover' });
      await expect(link).toBeVisible();
      await expect(toggle).toBeVisible();
      const geometry = async () =>
        nav.evaluate((element) => {
          const linkBox = element
            .querySelector('.nav-discover > a')
            ?.getBoundingClientRect();
          const toggleBox = element
            .querySelector('.nav-discover > details > summary')
            ?.getBoundingClientRect();
          if (!linkBox || !toggleBox || !linkBox.width || !toggleBox.width)
            return null;
          return {
            link: {
              x: linkBox.x,
              y: linkBox.y,
              width: linkBox.width,
              height: linkBox.height,
            },
            toggle: { x: toggleBox.x, y: toggleBox.y },
          };
        });
      let measured: Awaited<ReturnType<typeof geometry>> = null;
      await expect
        .poll(async () => {
          measured = await geometry();
          return measured !== null;
        })
        .toBe(true);
      const { link: box, toggle: chevron } = measured!;
      // the chevron sits at the end of the link's own row
      expect(Math.abs(chevron.y - box.y)).toBeLessThanOrEqual(1);
      expect(chevron.x).toBeGreaterThan(box.x + box.width / 2);
      return { link, toggle, height: box.height, nav };
    };

    await page.goto(appPath('/movies'));
    const away = await row();
    await expect(away.link).not.toHaveAttribute('aria-current', 'page');
    await away.link.click();
    await expect(page).toHaveURL(new RegExp(`${mount}/$`));

    const home = await row();
    await expect(home.link).toHaveAttribute('aria-current', 'page');
    expect(home.height).toBe(away.height);
    // the chevron still opens the categories on the Discover page itself
    const group = home.toggle.locator('..');
    await expect(group).toHaveJSProperty('open', false);
    await home.toggle.click();
    await expect(group).toHaveJSProperty('open', true);
    await expect(
      home.nav.getByRole('link', { name: 'Movies', exact: true })
    ).toBeVisible();
  });
}
