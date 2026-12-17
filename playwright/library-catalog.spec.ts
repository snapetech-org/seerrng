import { expect, test } from '@playwright/test';
for (const width of [390, 1440]) {
  test(`Author bibliography at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const auth = await page.request.post('/api/v1/auth/local', {
      data: { email: 'admin@seerr.dev', password: 'test1234' },
    });
    expect(auth.status()).toBe(200);
    const previous = process.env.SEERR_CATALOG_BASELINE === 'true';
    await page.route('**/api/v1/author/OL42A*', (route) => {
      const offset = Number(
        new URL(route.request().url()).searchParams.get('offset')
      );
      return route.fulfill({
        json: {
          id: 'OL42A',
          name: 'Anna Writer',
          biography: 'An author of mysteries.',
          links: [
            { name: 'Hardcover', url: 'https://hardcover.app/authors/anna' },
          ],
          works: [
            {
              id: offset ? 'OL22W' : 'OL11W',
              title: offset ? 'The Last Volume' : 'The First Volume',
              mediaType: 'book',
            },
          ],
          pagination: { limit: 20, offset, totalItems: 21 },
        },
      });
    });
    await page.goto('/author/OL42A');
    await expect(page.getByText('An author of mysteries.')).toBeVisible();
    await expect(
      page.locator('a[href="https://hardcover.app/authors/anna"]')
    ).toHaveCount(previous ? 0 : 1);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: info.outputPath('author-classic.png'),
      animations: 'disabled',
    });
    if (!previous) {
      const bibliography = page
        .locator('section')
        .filter({ hasText: 'Bibliography' })
        .locator('.app-action-row');
      await bibliography
        .getByRole('button', { name: 'Next', exact: true })
        .click();
      await expect(page.locator('a[href*="OL22W"]').first()).toBeAttached();
      await bibliography
        .getByRole('button', { name: 'Previous', exact: true })
        .click();
      await expect(page.locator('a[href*="OL11W"]').first()).toBeAttached();
    }
  });
}
