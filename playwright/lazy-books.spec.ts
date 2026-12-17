import { expect, test } from '@playwright/test';

for (const width of [390, 1440]) {
  test(`Managed book server configuration at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const auth = await page.request.post('/api/v1/auth/local', {
      data: { email: 'admin@seerr.dev', password: 'test1234' },
    });
    expect(auth.status()).toBe(200);
    const previous = process.env.SEERR_BOOK_BASELINE === 'true';
    const backend = previous ? 'bookorbit' : 'lazylibrarian';
    await page.route('**/api/v1/settings/readarr/test', (route) => {
      expect(route.request().postDataJSON()).toMatchObject({
        backend,
        serviceType: 'both',
        port: previous ? 3000 : 5299,
      });
      return route.fulfill({
        json: {
          backend,
          system: { version: '1.0' },
          features: { requests: true, ebook: true, audiobook: true },
        },
      });
    });
    await page.goto('/settings/services');
    await page
      .getByRole('button', { name: 'Audiobooks & Books', exact: true })
      .click();
    const add = page.getByRole('button', {
      name: 'Add LazyLibrarian Book Server',
      exact: true,
    });
    await expect(add).toHaveCount(previous ? 0 : 1);
    await page.screenshot({
      path: info.outputPath('destinations.png'),
      fullPage: true,
    });
    await (
      previous
        ? page.getByRole('button', {
            name: 'Add BookOrbit Server',
            exact: true,
          })
        : add
    ).click();
    await page.locator('#hostname').fill('fixture.invalid');
    await page
      .locator('#apiKey')
      .fill(previous ? 'bok_' + 'A'.repeat(49) : 'synthetic-key');
    await page.locator('#serviceType').selectOption('both');
    await page.getByTestId('modal-secondary-button').click();
    await expect(page.getByText(/version: 1.0/i)).toBeVisible();
    await expect(page.locator('#binderyUserMappings')).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
    await page.screenshot({ path: info.outputPath('form.png') });
  });
}
