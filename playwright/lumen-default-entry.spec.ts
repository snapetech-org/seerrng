import { expect, test } from '@playwright/test';

for (const width of [390, 1440]) {
  test(`Upgrades default to Lumen and keep full SeerrNG access at ${width}px`, async ({
    page,
    context,
    baseURL,
  }, info) => {
    await context.clearCookies();
    await page.setViewportSize({ width, height: 900 });
    await context.addCookies([
      {
        name: 'seerrng-frontend',
        value: 'classic',
        url: baseURL!,
        httpOnly: true,
      },
    ]);
    await page.goto('/');
    await expect(page).toHaveURL(/\/lumen\/$/);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(
      page.getByRole('heading', { name: /Sign in to request/i })
    ).toBeVisible();
    await page.screenshot({ path: info.outputPath('lumen-default-entry.png') });
    const fullSeerr = page.getByRole('link', { name: /Open full SeerrNG/i });
    await expect(fullSeerr).toHaveAttribute('href', '/seerrng');
    await fullSeerr.click();
    await expect(page).toHaveURL(/\/login$/);
    await page.screenshot({
      path: info.outputPath('explicit-native-entry.png'),
    });
    await page.goto('/?interface=default');
    await expect(page).toHaveURL(/\/lumen\/$/);
    await expect(
      page.getByRole('link', { name: 'More sign-in options' })
    ).toHaveAttribute('href', '/login');
    await page
      .getByRole('button', { name: /Use an email and password instead/i })
      .click();
    await page.getByLabel('Email', { exact: true }).fill('friend@seerr.dev');
    await page.getByLabel('Password', { exact: true }).fill('test1234');
    await page.getByRole('button', { name: /^Sign in$/i }).click();
    await expect(page.locator('.app')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    const currentUser = await (
      await page.request.get('/api/v1/auth/me')
    ).json();
    const selectedTheme = currentUser.settings?.interfaceTheme ?? 'seerrOrig';
    await page.goto('/lumen/me');
    await page.getByRole('heading', { name: 'More', exact: true }).click();
    await page
      .locator('.set')
      .filter({ hasText: 'Full SeerrNG' })
      .getByRole('link', { name: 'Open Full SeerrNG', exact: true })
      .click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('html')).toHaveAttribute(
      'data-interface-theme',
      selectedTheme
    );
    await page.waitForFunction((theme) => {
      const link = document.querySelector<HTMLLinkElement>(
        `link[data-interface-theme-stylesheet][data-interface-theme-id="${theme}"]`
      );
      return Boolean(link?.sheet && link.media !== 'not all');
    }, selectedTheme);
    await page
      .getByRole('button', { name: 'Theme picker', exact: true })
      .filter({ visible: true })
      .first()
      .click();
    await page
      .getByRole('menuitem', { name: 'Open included Lumen', exact: true })
      .click();
    await expect(page).toHaveURL(/\/lumen\/$/);
    await expect(page.locator('.app')).toBeVisible();
    await page.goto('/seerrng');
    const loggedOut = await page.evaluate(async () => {
      const token = document.cookie
        .split('; ')
        .find((cookie) => cookie.startsWith('XSRF-TOKEN='))
        ?.slice(11);
      return (
        await fetch('/api/v1/auth/logout', {
          method: 'POST',
          headers: token ? { 'X-XSRF-TOKEN': decodeURIComponent(token) } : {},
        })
      ).status;
    });
    expect(loggedOut).toBe(200);
    expect(
      (await context.cookies()).some(
        (cookie) => cookie.name === 'seerrng-frontend-v2'
      )
    ).toBe(false);
    await page.goto('/');
    await expect(page).toHaveURL(/\/lumen\/$/);
    await expect(
      page.getByRole('heading', { name: /Sign in to request/i })
    ).toBeVisible();
    const manifest = await (
      await page.request.get('/lumen/manifest.webmanifest')
    ).json();
    expect(manifest.start_url).toBe('/lumen/');
    expect(manifest.scope).toBe('/lumen/');
    for (const icon of manifest.icons) {
      expect(icon.src).toMatch(/^\/lumen\//);
      expect((await page.request.get(icon.src)).status()).toBe(200);
    }
  });
}
