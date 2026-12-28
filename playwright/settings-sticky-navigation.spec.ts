import { expect, test, type Page, type TestInfo } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const widths = [390, 640, 767, 768, 1023, 1024, 1280];

const themeCases = [
  { theme: 'seerrOrig', mode: 'dark', expectedMode: 'dark' },
  { theme: 'seerrOrig', mode: 'light', expectedMode: 'dark' },
  { theme: 'persiusNG', mode: 'dark', expectedMode: 'dark' },
  { theme: 'persiusNG', mode: 'light', expectedMode: 'light' },
  { theme: 'seerrNGJ', mode: 'dark', expectedMode: 'dark' },
  { theme: 'seerrNGJ', mode: 'light', expectedMode: 'light' },
];

const captureStickyComparison = async (
  page: Page,
  info: TestInfo,
  theme: string,
  mode: string,
  width: number
) => {
  const baselineOverride = await page.addStyleTag({
    content: `
      .settings-page-navigation-row {
        position: static !important;
        top: auto !important;
        z-index: auto !important;
        max-height: none !important;
        overflow: visible !important;
        padding-block: 0 !important;
        border-radius: 0 !important;
        background: transparent !important;
        backdrop-filter: none !important;
      }
    `,
  });
  try {
    await page.evaluate(() => {
      const root = document.documentElement;
      const previous = root.style.scrollBehavior;
      root.style.scrollBehavior = 'auto';
      window.scrollTo(0, 400);
      root.style.scrollBehavior = previous;
    });
    await page.screenshot({
      path: info.outputPath(`${theme}-${mode}-${width}-baseline.png`),
      animations: 'disabled',
    });
  } finally {
    await baselineOverride.evaluate((style) => style.remove());
  }

  await page.evaluate(() => {
    const root = document.documentElement;
    const previous = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    window.scrollTo(0, 400);
    root.style.scrollBehavior = previous;
  });
  await page.screenshot({
    path: info.outputPath(`${theme}-${mode}-${width}-candidate.png`),
    animations: 'disabled',
  });
};

test.afterEach(async ({ page }) => {
  const login = await page.request.post('/api/v1/auth/local', {
    data: { email: 'admin@seerr.dev', password: 'test1234' },
  });
  expect(login.status()).toBe(200);
  const user = await login.json();
  const restore = await page.request.post(
    `/api/v1/user/${user.id}/settings/interface-theme`,
    { data: { theme: 'seerrOrig' } }
  );
  expect(restore.status()).toBe(200);
});

for (const { theme, mode, expectedMode } of themeCases) {
  test(`sticky Settings navigation stays reachable at responsive widths in ${theme} (${mode})`, async ({
    page,
  }, info) => {
    const login = await page.request.post('/api/v1/auth/local', {
      data: { email: 'admin@seerr.dev', password: 'test1234' },
    });
    expect(login.status()).toBe(200);
    const user = await login.json();

    const themeResponse = await page.request.post(
      `/api/v1/user/${user.id}/settings/interface-theme`,
      { data: { theme } }
    );
    expect(themeResponse.status()).toBe(200);
    await page.addInitScript((selectedMode) => {
      localStorage.setItem('seerr-theme-mode', selectedMode);
    }, mode);

    await page.goto('/settings/services');
    const root = page.locator('html');
    await expect(root).toHaveAttribute('data-interface-theme', theme);
    await expect(root).toHaveAttribute('data-theme-mode', expectedMode);

    for (const width of widths) {
      // CSS widths cover layouts also reached through zoom; this does not emulate browser zoom.
      const height = width < 768 ? 640 : 900;
      await page.setViewportSize({ width, height });

      const maxScroll = await page.evaluate(
        () => document.documentElement.scrollHeight - window.innerHeight
      );
      expect(maxScroll, `page scroll range at ${width}px`).toBeGreaterThan(400);
      await page.evaluate(() => window.scrollTo(0, 400));
      await expect
        .poll(() => page.evaluate(() => window.scrollY))
        .toBeGreaterThan(300);

      const header = page.locator('.searchbar');
      const navigation = page.locator('.settings-page-navigation-row');
      await expect(header).toBeVisible();
      await expect(navigation).toBeVisible();

      const headerBottom = await header.evaluate(
        (element) => element.getBoundingClientRect().bottom
      );
      const navigationGeometry = await navigation.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const styles =
          element.ownerDocument.defaultView!.getComputedStyle(element);
        return {
          top: rect.top,
          height: rect.height,
          maxHeight: Number.parseFloat(styles.maxHeight),
          documentWidth: element.ownerDocument.documentElement.scrollWidth,
        };
      });

      expect(
        Math.abs(navigationGeometry.top - headerBottom),
        `sticky navigation clears the header at ${width}px`
      ).toBeLessThanOrEqual(2);
      expect(
        navigationGeometry.height,
        `sticky navigation respects its viewport limit at ${width}px`
      ).toBeLessThanOrEqual(navigationGeometry.maxHeight + 1);
      expect(
        navigationGeometry.documentWidth,
        `document has no horizontal overflow at ${width}px`
      ).toBeLessThanOrEqual(width + 1);

      const mobileSelector = navigation.locator('select#tabs');
      const desktopNavigation = navigation.locator('nav');
      const usesMobileSelector =
        theme === 'seerrOrig' ? width < 640 : width < 1024;
      if (usesMobileSelector) {
        await expect(mobileSelector).toBeVisible();
        await expect(mobileSelector).toHaveAttribute(
          'aria-label',
          'Selected tab'
        );
        await expect(desktopNavigation).toBeHidden();
      } else {
        await expect(mobileSelector).toBeHidden();
        await expect(desktopNavigation).toBeVisible();
      }

      if (width === 390) {
        await captureStickyComparison(page, info, theme, mode, width);
        await page.evaluate(() =>
          window.scrollTo(0, document.documentElement.scrollHeight)
        );
        await expect(navigation).toBeVisible();
        await expect(mobileSelector).toBeVisible();
        await mobileSelector.selectOption({ label: 'Jobs & Cache' });
        await expect(page).toHaveURL(/\/settings\/jobs$/);
        await expect(mobileSelector.locator('option:checked')).toHaveText(
          'Jobs & Cache'
        );
        await page.goto('/settings/services');
      }

      if (width === 1280) {
        await captureStickyComparison(page, info, theme, mode, width);
        await page.evaluate(() =>
          window.scrollTo(0, document.documentElement.scrollHeight)
        );
        const jobsLink = navigation.getByRole('link', {
          name: 'Jobs & Cache',
          exact: true,
        });
        await expect(jobsLink).toBeVisible();
        await jobsLink.click();
        await expect(page).toHaveURL(/\/settings\/jobs$/);
        await expect(jobsLink).toHaveAttribute('aria-current', 'page');
      }
    }
  });
}

for (const width of [390, 1280]) {
  test(
    'DroppedNeedle connection and save remain reachable in service settings at ' +
      width +
      'px',
    async ({ page }, info) => {
      const login = await page.request.post('/api/v1/auth/local', {
        data: { email: 'admin@seerr.dev', password: 'test1234' },
      });
      expect(login.status()).toBe(200);
      await page.setViewportSize({ width, height: 844 });
      let saved: Record<string, unknown> | undefined;
      await page.route('**/api/v1/settings/droppedneedle**', async (route) => {
        const req = route.request();
        if (req.url().endsWith('/test'))
          return route.fulfill({
            json: {
              version: '3.4.0',
              totalAlbums: 2,
              totalArtists: 1,
              totalTracks: 8,
            },
          });
        if (req.method() === 'POST') saved = req.postDataJSON();
        return route.fulfill({
          json:
            req.method() === 'GET'
              ? []
              : { id: 91, ...saved, apiKey: 'redacted' },
        });
      });
      await page.goto('/settings/services');
      const musicCategory = page.getByRole('button', {
        name: 'Music',
        exact: true,
      });
      await musicCategory.click();
      await expect(musicCategory).toHaveAttribute('aria-pressed', 'true');
      await page
        .getByRole('button', { name: 'Add DroppedNeedle Server', exact: true })
        .click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      const save = dialog.getByRole('button', {
        name: 'Add Server',
        exact: true,
      });
      await expect(save).toBeDisabled();
      await dialog.locator('#name').fill('Test Music');
      await dialog.locator('#hostname').fill('127.0.0.1');
      await dialog.locator('#apiKey').fill('fixture-key');
      await dialog.getByRole('button', { name: 'Test', exact: true }).click();
      await expect(save).toBeEnabled();
      await page.screenshot({
        path: info.outputPath('droppedneedle-' + width + '.png'),
        animations: 'disabled',
      });
      await save.click();
      await expect
        .poll(() => saved)
        .toMatchObject({
          name: 'Test Music',
          hostname: '127.0.0.1',
          port: 3000,
        });
      await expect(dialog).not.toBeVisible();
    }
  );
}
