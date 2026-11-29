import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test('PersiusNG mobile search and account bar clears the iPhone safe area', async ({
  page,
  baseURL,
}) => {
  expect(baseURL).toBeTruthy();
  const login = await page
    .context()
    .request.post(`${baseURL}/api/v1/auth/local`, {
      data: { email: 'admin@seerr.dev', password: 'test1234' },
      headers: { 'X-Forwarded-Proto': 'https' },
    });
  expect(login.status()).toBe(200);
  const sessionCookie = login
    .headersArray()
    .find(
      (header) =>
        header.name.toLowerCase() === 'set-cookie' &&
        header.value.startsWith('connect.sid=')
    )
    ?.value.match(/^connect\.sid=([^;]+)/)?.[1];
  expect(sessionCookie).toBeTruthy();
  await page.context().addCookies([
    {
      name: 'connect.sid',
      value: sessionCookie!,
      url: baseURL!,
      httpOnly: true,
      secure: false,
      sameSite: 'Lax',
    },
  ]);
  const currentUser = await (
    await page.context().request.get(`${baseURL}/api/v1/auth/me`)
  ).json();
  const userId = currentUser.id as number;
  const originalTheme = currentUser.settings?.interfaceTheme ?? 'persiusNG';
  const originalFollowsDefault =
    currentUser.settings?.interfaceThemeIsDefault !== false;
  try {
    await page.route('**/api/v1/discover/**', (route) =>
      route.fulfill({
        json: new URL(route.request().url()).pathname.includes('/genreslider/')
          ? []
          : { page: 1, totalPages: 1, totalResults: 0, results: [] },
      })
    );
    await page.route('**/api/v1/backdrops**', (route) =>
      route.fulfill({ json: [] })
    );
    await page.route('**/imageproxy/**', (route) =>
      route.fulfill({
        contentType: 'image/png',
        body: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          'base64'
        ),
      })
    );
    await page
      .context()
      .request.post(
        `${baseURL}/api/v1/user/${userId}/settings/interface-theme`,
        {
          data: { theme: 'persiusNG' },
          headers: { 'X-Forwarded-Proto': 'https' },
        }
      );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute(
      'data-interface-theme',
      'persiusNG'
    );
    await page.evaluate(() => {
      document.documentElement.style.setProperty(
        '--persius-safe-area-top',
        '47px'
      );
    });
    const header = page.locator('.searchbar');
    const inner = page.locator('[data-theme-part="searchbar-inner"]');
    const baselineOverride = await page.addStyleTag({
      content:
        "@media (max-width: 767px) { [data-interface-theme='persiusNG'] .searchbar { height: 64px !important; min-height: 64px !important; padding-top: 47px !important; } }",
    });
    const baselineBox = await header.boundingBox();
    expect(baselineBox?.height).toBe(64);
    await page.screenshot({
      path: 'test-results/issue-706-persius-mobile-baseline.png',
      fullPage: false,
    });
    await baselineOverride.evaluate((style) => style.remove());
    const headerBox = await header.boundingBox();
    const innerBox = await inner.boundingBox();
    expect(headerBox?.y).toBe(0);
    expect(headerBox?.height).toBeGreaterThanOrEqual(111);
    expect(innerBox?.y).toBeGreaterThanOrEqual(47);
    await page.screenshot({
      path: 'test-results/issue-706-persius-mobile-safe-area.png',
      fullPage: false,
    });
  } finally {
    await page
      .context()
      .request.post(
        `${baseURL}/api/v1/user/${userId}/settings/interface-theme`,
        {
          data: {
            theme: originalFollowsDefault ? 'default' : originalTheme,
          },
          headers: { 'X-Forwarded-Proto': 'https' },
        }
      );
  }
});
