import { expect, test, type Page } from '@playwright/test';
import { openPhoneSections } from './phoneSections';

const mount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
const appPath = (path: string) => `${mount}${path}`;
const apiPath = (url: string) =>
  new URL(url).pathname.replace(/^\/lumen(?=\/)/, '').replace(/^\/api\/v1/, '');

async function fixture(page: Page, sharedProfile?: Record<string, unknown>) {
  const profile: Record<string, unknown> = sharedProfile ?? {
    locale: 'en',
    lumenPreferences: {
      theme: 'light',
      rows: { hero: false },
      narratorChoice: false,
      hoverRequest: false,
    },
  };
  const writes: unknown[] = [];
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({
      json: {
        defaults: { hoverRequest: true },
        locked: ['hoverRequest'],
      },
    })
  );
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const path = apiPath(request.url());
    if (path === '/auth/me')
      return route.fulfill({
        json: { id: 4, displayName: 'Viewer', permissions: 32 },
      });
    if (path === '/user/4/settings/main') {
      if (request.method() === 'POST') {
        const body = request.postDataJSON() as Record<string, unknown>;
        writes.push(body.lumenPreferences);
        profile.lumenPreferences = body.lumenPreferences;
      }
      return route.fulfill({ json: profile });
    }
    if (path === '/settings/public')
      return route.fulfill({
        json: {
          mediaServerType: 1,
          softwareEnabled: true,
          enabledMediaCategories: { movie: true, tv: true, book: true },
        },
      });
    return route.fulfill({ json: {} });
  });
  await page.route('**/api/v1/lumen/configuration', (route) =>
    route.fulfill({
      json: {
        defaults: { hoverRequest: true },
        locked: ['hoverRequest'],
      },
    })
  );
  return { profile, writes };
}

test('imports older browser preferences without restoring the old theme', async ({
  page,
}) => {
  const { writes } = await fixture(page, { locale: 'en' });
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded-old-lumen-theme')) {
      sessionStorage.setItem('seeded-old-lumen-theme', '1');
      localStorage.setItem(
        'lumen-prefs:4',
        JSON.stringify({ narratorChoice: false, theme: 'light' })
      );
    }
  });
  await page.goto(appPath('/me'));
  await expect.poll(() => writes).toEqual([{ narratorChoice: false }]);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('lumen-prefs:4')))
    .toBeNull();
});

test('account preferences are read by a separate browser profile', async ({
  page,
}) => {
  const { profile, writes } = await fixture(page);
  await page.goto(appPath('/me'));
  await openPhoneSections(page);
  const narrator = page.getByRole('switch', {
    name: /Choose audiobook narrators/,
  });
  await expect(narrator).toHaveAttribute('aria-checked', 'false');
  await narrator.click();
  await expect
    .poll(() => profile.lumenPreferences)
    .toMatchObject({
      narratorChoice: true,
    });

  const secondContext = await page.context().browser()!.newContext();
  try {
    const secondPage = await secondContext.newPage();
    await fixture(secondPage, profile);
    await secondPage.addInitScript(() => {
      localStorage.setItem(
        'lumen-prefs-v2:4',
        JSON.stringify({ narratorChoice: false, theme: 'dark' })
      );
    });
    await secondPage.goto(appPath('/me'));
    await openPhoneSections(secondPage);
    await expect(
      secondPage.getByRole('switch', { name: /Choose audiobook narrators/ })
    ).toHaveAttribute('aria-checked', 'true');
    await openPhoneSections(page);
    await expect(
      secondPage.getByRole('group', { name: 'Theme' }).getByRole('button', {
        name: 'Light',
      })
    ).toHaveAttribute('aria-pressed', 'true');
    expect(writes).toHaveLength(1);
  } finally {
    await secondContext.close();
  }
});

test('server preferences override browser copies, retain admin locks, and survive reload', async ({
  page,
}) => {
  const { profile, writes } = await fixture(page);
  await page.addInitScript(() => {
    localStorage.setItem(
      'lumen-prefs-v2:4',
      JSON.stringify({
        theme: 'dark',
        rows: { hero: true },
        narratorChoice: true,
        hoverRequest: false,
      })
    );
  });
  await page.goto(appPath('/me'));
  await openPhoneSections(page);
  await expect(page.getByRole('heading', { name: 'You' })).toBeVisible();
  await openPhoneSections(page);
  const theme = page.getByRole('group', { name: 'Theme' });
  await expect(theme.getByRole('button', { name: 'Light' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(
    page.getByRole('switch', { name: /Popular right now/ })
  ).toHaveAttribute('aria-checked', 'false');
  const narrator = page.getByRole('switch', {
    name: /Choose audiobook narrators/,
  });
  await expect(narrator).toHaveAttribute('aria-checked', 'false');
  // a setting the admin locked is hidden, not shown locked (settings overhaul
  // step 3a), and nothing is written for it
  await expect(
    page.getByRole('switch', { name: /Quick request on posters/ })
  ).toHaveCount(0);
  expect(writes).toEqual([]);
  await narrator.click();
  await expect(narrator).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => writes.length).toBe(1);
  await expect
    .poll(() => profile.lumenPreferences)
    .toMatchObject({
      theme: 'light',
      rows: { hero: false },
      narratorChoice: true,
    });

  await page.reload();
  await openPhoneSections(page);
  await expect(
    page.getByRole('switch', { name: /Choose audiobook narrators/ })
  ).toHaveAttribute('aria-checked', 'true');
  await expect(
    page.getByRole('switch', { name: /Quick request on posters/ })
  ).toHaveCount(0);
  expect(writes).toHaveLength(1);
});

test('failed preference writes remain visible and can be retried', async ({
  page,
}) => {
  const { profile, writes } = await fixture(page);
  let failWrite = true;
  await page.route('**/api/v1/user/4/settings/main', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const body = route.request().postDataJSON() as Record<string, unknown>;
    writes.push(body.lumenPreferences);
    if (failWrite) {
      failWrite = false;
      return route.fulfill({
        status: 503,
        json: { message: 'Preference store is temporarily unavailable.' },
      });
    }
    profile.lumenPreferences = body.lumenPreferences;
    return route.fulfill({ json: profile });
  });
  await page.goto(appPath('/me'));
  await openPhoneSections(page);
  const narrator = page.getByRole('switch', {
    name: /Choose audiobook narrators/,
  });
  await expect(narrator).toHaveAttribute('aria-checked', 'false');
  await narrator.click();
  await expect(page.getByRole('alert')).toContainText(
    'Lumen preferences could not be synced to your account.'
  );
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect
    .poll(() => profile.lumenPreferences)
    .toMatchObject({
      narratorChoice: true,
    });
  expect(writes).toHaveLength(2);
});

test('reset clears the account copy and its legacy browser copy', async ({
  page,
}) => {
  const { profile, writes } = await fixture(page);
  await page.goto(appPath('/me'));
  await openPhoneSections(page);
  await page.getByRole('button', { name: 'Reset to defaults' }).click();
  await expect(
    page.getByRole('heading', { name: 'Reset to defaults?' })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect.poll(() => writes.length).toBe(1);
  await expect.poll(() => profile.lumenPreferences).toBeNull();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('lumen-prefs-v2:4')))
    .toBeNull();
  await page.reload();
  await openPhoneSections(page);
  await expect(
    page.getByRole('button', { name: 'Dark', exact: true })
  ).toHaveAttribute('aria-pressed', 'true');
});
