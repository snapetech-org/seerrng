import { expect, test } from '@playwright/test';
import { restoreAdminPresentation } from './helpers/presentation';

test.afterEach(async ({ page }) => restoreAdminPresentation(page));
test.use({ reducedMotion: 'no-preference', serviceWorkers: 'block' });

test('populated Search keeps its options disclosure compact', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  expect(
    (
      await page.request.post('/api/v1/auth/local', {
        data: { email: 'admin@seerr.dev', password: 'test1234' },
      })
    ).status()
  ).toBe(200);
  expect(
    (
      await page.request.post('/api/v1/user/1/settings/interface-theme', {
        data: { theme: 'seerrOrig' },
      })
    ).status()
  ).toBe(200);
  await page.route('**/api/v1/search?**', (route) => {
    if (
      new URL(route.request().url()).searchParams.get('query') !== 'trueblood'
    )
      return route.continue();
    return route.fulfill({
      json: {
        page: 1,
        totalPages: 1,
        totalResults: 1,
        results: [
          {
            id: 10545,
            mediaType: 'tv',
            name: 'True Blood',
            firstAirDate: '2008-09-07',
            popularity: 10,
          },
        ],
      },
    });
  });

  await page.goto('/settings/main');
  await expect(page.locator('html')).toHaveAttribute(
    'data-interface-theme',
    'seerrOrig'
  );
  await page.goto('/search?query=trueblood');

  const disclosureIcon = page.locator('.upstream-extra-tools > summary > svg');
  await expect(disclosureIcon).toHaveCSS('width', '16px');
  await expect(disclosureIcon).toHaveCSS('height', '16px');
  const result = page.getByTestId('title-card').first();
  await expect(result).toBeVisible();
  expect((await result.boundingBox())?.y).toBeLessThan(600);

  await page.locator('.upstream-extra-tools > summary').click();
  await expect(page.locator('.upstream-extra-tools')).toHaveAttribute(
    'open',
    ''
  );
  await expect(disclosureIcon).toHaveCSS(
    'transform',
    'matrix(-1, 0, 0, -1, 0, 0)'
  );
});
