import { expect, test, type Page } from '@playwright/test';

const mount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
const appPath = (path: string) => `${mount}${path}`;

async function setupLoginFixtures(
  page: Page,
  { lockLumenForNonAdmins }: { lockLumenForNonAdmins: boolean }
) {
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname
      .replace(/^\/lumen/, '')
      .replace(/^\/api\/v1/, '');
    if (pathname === '/auth/me')
      return route.fulfill({ status: 403, json: { message: 'Forbidden' } });
    if (pathname === '/settings/public')
      return route.fulfill({
        json: {
          initialized: true,
          mediaServerType: 2,
          localLogin: true,
          mediaServerLogin: true,
          lockLumenForNonAdmins,
        },
      });
    return route.fulfill({ json: {} });
  });
}

test('hides Open Full SeerrNG and More Sign-In Options when lockLumenForNonAdmins is enabled', async ({
  page,
}) => {
  await setupLoginFixtures(page, { lockLumenForNonAdmins: true });
  await page.goto(appPath('/login'));

  await expect(
    page.getByText(
      mount === '/lumen' ? 'Lumen Included with SeerrNG' : 'Lumen Companion'
    )
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Open Full SeerrNG' })
  ).toHaveCount(0);
  await expect(
    page.getByRole('link', { name: 'More Sign-In Options' })
  ).toHaveCount(0);
});

test('shows Open Full SeerrNG (and More Sign-In Options when embedded) when lockLumenForNonAdmins is false', async ({
  page,
}) => {
  await setupLoginFixtures(page, { lockLumenForNonAdmins: false });
  await page.goto(appPath('/login'));

  await expect(
    page.getByText(
      mount === '/lumen' ? 'Lumen Included with SeerrNG' : 'Lumen Companion'
    )
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Open Full SeerrNG' })
  ).toBeVisible();
  if (mount === '/lumen') {
    await expect(
      page.getByRole('link', { name: 'More Sign-In Options' })
    ).toBeVisible();
  }
});
