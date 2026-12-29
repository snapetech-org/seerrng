import { expect, test } from '@playwright/test';
import { MediaServerType } from '@server/constants/server';

for (const [provider, mediaServerType] of [
  ['Jellyfin', MediaServerType.JELLYFIN],
  ['Emby', MediaServerType.EMBY],
] as const) {
  for (const width of [390, 1440]) {
    test(`${provider} login follows disabled settings at ${width}px`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 900 });
      let settingsLoaded = false;
      await page.route('**/api/v1/settings/public', async (route) => {
        const response = await route.fetch();
        const settings = await response.json();
        await new Promise((resolve) => setTimeout(resolve, 750));
        await route.fulfill({
          response,
          json: {
            ...settings,
            initialized: true,
            mediaServerType,
            mediaServerLogin: false,
            localLogin: true,
            defaultInterfaceTheme: 'persiusNG',
          },
        });
        settingsLoaded = true;
      });

      await page.goto('/login', { waitUntil: 'domcontentloaded' });
      await expect.poll(() => settingsLoaded).toBe(true);
      await expect(page.locator('html')).toHaveAttribute(
        'data-interface-theme',
        'persiusNG'
      );
      await expect(page.locator('#email')).toBeVisible();
      await expect(page.locator('#username')).toBeHidden();
      await page.waitForTimeout(500);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth)
      ).toBeLessThanOrEqual(width);

      await page.screenshot({
        path: info.outputPath(
          `login-settings-disabled-${provider.toLowerCase()}-${width}.png`
        ),
        fullPage: true,
      });
    });
  }
}
