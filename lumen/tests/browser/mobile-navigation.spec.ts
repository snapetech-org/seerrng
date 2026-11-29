import { expect, test } from '@playwright/test';
import { openPhoneSections } from './phoneSections';

const mount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
const appPath = (path: string) => `${mount}${path}`;

test('shell navigation landmarks and request badges follow the account locale', async ({
  page,
}) => {
  const locale = ['en', 'fr', 'ar'].includes(process.env.LUMEN_NAV_LOCALE ?? '')
    ? (process.env.LUMEN_NAV_LOCALE as 'en' | 'fr' | 'ar')
    : 'en';
  const labels = {
    en: {
      primary: 'Main navigation',
      tabs: 'Tabs',
      pending: 'Pending requests: 4',
      more: 'More navigation',
      close: 'Close menu',
      books: 'Books',
      calendar: 'Calendar',
      watchlist: 'Watchlist',
    },
    fr: {
      primary: 'Navigation principale',
      tabs: 'Onglets',
      pending: 'Demandes en attente : 4',
      more: 'Plus de navigation',
      close: 'Fermer le menu',
      books: 'Livres',
      calendar: 'Calendrier',
      watchlist: 'Liste de suivi',
    },
    ar: {
      primary: 'التنقل الرئيسي',
      tabs: 'علامات التبويب',
      pending: 'الطلبات المعلّقة: 4',
      more: 'المزيد من عناصر التنقل',
      close: 'أغلق القائمة',
      books: 'كتب',
      calendar: 'التقويم',
      watchlist: 'قائمة المتابعة',
    },
  }[locale];
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname
      .replace(/^\/lumen/, '')
      .replace(/^\/api\/v1/, '');
    if (path === '/auth/me')
      return route.fulfill({
        json: {
          id: 1,
          permissions: 2,
          userType: 2,
          displayName: 'Player',
        },
      });
    if (path === '/user/1/settings/main')
      return route.fulfill({ json: { locale } });
    if (path === '/settings/public')
      return route.fulfill({
        json: {
          booksEnabled: true,
          ebookServiceEnabled: true,
          audiobookServiceEnabled: true,
          readmeabookEnabled: true,
        },
      });
    if (path === '/request/count')
      return route.fulfill({ json: { pending: 4 } });
    return route.fulfill({ json: {} });
  });

  await page.goto(appPath('/me'));
  await openPhoneSections(page);
  await expect(page.locator('.side')).toHaveAttribute(
    'aria-label',
    labels.primary
  );
  await expect(page.locator('.tabbar')).toHaveAttribute(
    'aria-label',
    labels.tabs
  );
  await expect(page.locator(`[aria-label="${labels.pending}"]`)).toHaveCount(2);
  const captureDir = process.env.LUMEN_MENU_CAPTURE_DIR;
  const viewportWidth = page.viewportSize()?.width ?? 0;
  if (captureDir)
    await page.screenshot({
      path: `${captureDir}/menu-closed-${locale}-${viewportWidth}.png`,
      fullPage: true,
    });
  if (viewportWidth < 1040) {
    const more = page.locator(
      '.tabbar [aria-controls="mobile-primary-navigation"]'
    );
    await expect(more).toHaveAccessibleName(labels.more);
    await expect(more).toBeVisible();
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await more.click();
    await expect(more).toHaveAccessibleName(labels.close);
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    const menu = page.locator('.side');
    await expect(menu).toHaveAttribute('data-mobile-open', 'true');
    await expect(
      menu.getByRole('link', { name: labels.books, exact: true })
    ).toBeVisible();
    await expect(
      menu.getByRole('link', { name: labels.calendar, exact: true })
    ).toBeVisible();
    await expect(
      menu.getByRole('link', { name: labels.watchlist, exact: true })
    ).toBeVisible();
    if (captureDir)
      await page.screenshot({ path: `${captureDir}/menu-open-${locale}.png` });
    await page.keyboard.press('Escape');
    await expect(menu).not.toHaveAttribute('data-mobile-open', 'true');
    await more.click();
    await menu
      .getByRole('link', { name: labels.calendar, exact: true })
      .click();
    await expect(page).toHaveURL(/\/calendar$/);
    await expect(menu).not.toHaveAttribute('data-mobile-open', 'true');
    await more.click();
    await page.locator('.mobile-nav-scrim').click({ position: { x: 4, y: 4 } });
    await expect(menu).not.toHaveAttribute('data-mobile-open', 'true');
  }
});

for (const configuration of [
  {
    name: 'ebook service only',
    booksEnabled: true,
    ebookServiceEnabled: true,
    audiobookServiceEnabled: false,
    readmeabookEnabled: false,
    visible: ['Books'],
    hidden: ['Audiobooks'],
  },
  {
    name: 'audiobook service only',
    booksEnabled: true,
    ebookServiceEnabled: false,
    audiobookServiceEnabled: true,
    readmeabookEnabled: false,
    visible: ['Audiobooks'],
    hidden: ['Books'],
  },
  {
    name: 'ReadMeABook service only',
    booksEnabled: true,
    ebookServiceEnabled: false,
    audiobookServiceEnabled: false,
    readmeabookEnabled: true,
    visible: ['Audiobooks'],
    hidden: ['Books'],
  },
  {
    name: 'legacy server without format flags',
    booksEnabled: true,
    visible: ['Books', 'Audiobooks'],
    hidden: [],
  },
  {
    name: 'no book services',
    booksEnabled: false,
    ebookServiceEnabled: false,
    audiobookServiceEnabled: false,
    readmeabookEnabled: false,
    visible: [],
    hidden: ['Books', 'Audiobooks'],
  },
]) {
  test(`book navigation follows configured formats (${configuration.name})`, async ({
    page,
  }) => {
    await page.route('**/api/v1/**', async (route) => {
      const path = new URL(route.request().url()).pathname
        .replace(/^\/lumen/, '')
        .replace(/^\/api\/v1/, '');
      if (path === '/auth/me')
        return route.fulfill({
          json: {
            id: 1,
            permissions: 2,
            userType: 1,
            displayName: 'Administrator',
          },
        });
      if (path === '/user/1/settings/main')
        return route.fulfill({ json: { enabledMediaCategories: {} } });
      if (path === '/settings/public') {
        const publicSettings = Object.fromEntries(
          Object.entries(configuration).filter(
            ([key]) => !['name', 'visible', 'hidden'].includes(key)
          )
        );
        return route.fulfill({
          json: {
            ...publicSettings,
            enabledMediaCategories: { ebook: true, audiobook: true },
          },
        });
      }
      return route.fulfill({ json: {} });
    });

    const publicSettingsLoaded = page.waitForResponse((response) =>
      new URL(response.url()).pathname.endsWith('/api/v1/settings/public')
    );
    await page.goto(appPath('/me'));
    await openPhoneSections(page);
    await publicSettingsLoaded;
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        )
    );
    const menu = page.locator('.side');
    if ((page.viewportSize()?.width ?? 0) < 1040)
      await page
        .locator('.tabbar [aria-controls="mobile-primary-navigation"]')
        .click();
    for (const label of configuration.visible)
      await expect(
        menu.getByRole('link', { name: label, exact: true })
      ).toBeVisible();
    for (const label of configuration.hidden)
      await expect(
        menu.getByRole('link', { name: label, exact: true })
      ).toHaveCount(0);
    const captureDir = process.env.LUMEN_BOOK_MENU_CAPTURE_DIR;
    if (
      captureDir &&
      configuration.visible.length > 0 &&
      ['desktop', 'iphone'].includes(test.info().project.name)
    )
      await page.screenshot({
        path: `${captureDir}/${configuration.name.replaceAll(' ', '-')}-${test.info().project.name}.png`,
        fullPage: true,
      });
  });
}

test('open issue count appears only for issue managers', async ({ page }) => {
  const permission = Number(process.env.LUMEN_TEST_ISSUE_PERMISSION ?? 1048576);
  let issueCountRequests = 0;
  let markCountRequested = () => {};
  let releaseCount = () => {};
  const countRequested = new Promise<void>((resolve) => {
    markCountRequested = resolve;
  });
  const countGate = new Promise<void>((resolve) => {
    releaseCount = resolve;
  });
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname
      .replace(/^\/lumen/, '')
      .replace(/^\/api\/v1/, '');
    if (path === '/auth/me')
      return route.fulfill({
        json: {
          id: 1,
          permissions: permission,
          userType: 1,
          displayName: 'Issue User',
        },
      });
    if (path === '/issue/count') {
      issueCountRequests++;
      markCountRequested();
      await countGate;
      return route.fulfill({ json: { open: 4, total: 6 } });
    }
    return route.fulfill({ json: {} });
  });

  await page.goto(appPath('/me'));
  await openPhoneSections(page);
  if ((page.viewportSize()?.width ?? 0) < 1040)
    await page.getByRole('button', { name: 'More navigation' }).click();
  const sidebar = page.locator('.side');
  const captureDir = process.env.LUMEN_MENU_CAPTURE_DIR;
  if (permission === 1048576) {
    const link = sidebar.getByRole('link', { name: /Issues/ });
    await expect(link).toBeVisible();
    await countRequested;
    const viewportWidth = page.viewportSize()?.width ?? 0;
    if (captureDir && ['desktop', 'iphone'].includes(test.info().project.name))
      await page.screenshot({
        path: `${captureDir}/issues-menu-before-${viewportWidth}.png`,
      });
    releaseCount();
    await expect(link.locator('[aria-label="Open issues: 4"]')).toHaveText('4');
    if (captureDir && ['desktop', 'iphone'].includes(test.info().project.name))
      await page.screenshot({
        path: `${captureDir}/issues-menu-after-${viewportWidth}.png`,
      });
    expect(issueCountRequests).toBeGreaterThan(0);
  } else {
    await expect(
      sidebar.getByRole('link', { name: 'Issues', exact: true })
    ).toBeVisible();
    expect(issueCountRequests).toBe(0);
  }
});

test('Following unread count is permission scoped and capped visually', async ({
  page,
}) => {
  const permission = Number(process.env.LUMEN_TEST_FOLLOW_PERMISSION ?? 32);
  const locale = ['en', 'fr', 'ar'].includes(process.env.LUMEN_NAV_LOCALE ?? '')
    ? (process.env.LUMEN_NAV_LOCALE as 'en' | 'fr' | 'ar')
    : 'en';
  const unreadLabel = {
    en: 'Unread updates: 123',
    fr: 'Mises à jour non lues : 123',
    ar: 'التحديثات غير المقروءة: 123',
  }[locale];
  let followCountRequests = 0;
  let markCountRequested = () => {};
  let releaseCount = () => {};
  const countRequested = new Promise<void>((resolve) => {
    markCountRequested = resolve;
  });
  const countGate = new Promise<void>((resolve) => {
    releaseCount = resolve;
  });
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname
      .replace(/^\/lumen/, '')
      .replace(/^\/api\/v1/, '');
    if (path === '/auth/me')
      return route.fulfill({
        json: {
          id: 1,
          permissions: permission,
          userType: 2,
          displayName: 'Following User',
        },
      });
    if (path === '/user/1/settings/main')
      return route.fulfill({ json: { locale } });
    if (path === '/follow/events/count') {
      followCountRequests++;
      markCountRequested();
      await countGate;
      return route.fulfill({ json: { unseen: 123 } });
    }
    return route.fulfill({ json: {} });
  });

  await page.goto(appPath('/me'));
  await openPhoneSections(page);
  const following = page.locator(`.side a[href="${appPath('/following')}"]`);
  if (permission & 32) {
    await countRequested;
    if ((page.viewportSize()?.width ?? 0) < 1040)
      await page
        .locator('.tabbar [aria-controls="mobile-primary-navigation"]')
        .click();
    if ((page.viewportSize()?.width ?? 0) < 1040)
      await page
        .locator('.side')
        .evaluate((element) => (element.scrollTop = element.scrollHeight));
    await expect(following).toBeVisible();
    await expect(following.locator('.n')).toHaveCount(0);
    await following.evaluate((element) =>
      element.scrollIntoView({ block: 'center' })
    );
    const captureDir = process.env.LUMEN_FOLLOW_CAPTURE_DIR;
    const width = page.viewportSize()?.width ?? 0;
    if (captureDir)
      await page.screenshot({ path: `${captureDir}/before-${width}.png` });
    releaseCount();
    await expect(following.locator('.n')).toHaveText('99+');
    await expect(following.locator('.n')).toHaveAttribute(
      'aria-label',
      unreadLabel
    );
    if (captureDir)
      await page.screenshot({ path: `${captureDir}/after-${width}.png` });
  } else {
    await expect(following).toHaveCount(0);
    await page.waitForTimeout(100);
    expect(followCountRequests).toBe(0);
  }
});

test('admin sidebar exposes version status without querying for regular users', async ({
  page,
}) => {
  const permission = Number(process.env.LUMEN_TEST_VERSION_PERMISSION ?? 2);
  const locale = ['en', 'fr', 'ar'].includes(process.env.LUMEN_NAV_LOCALE ?? '')
    ? (process.env.LUMEN_NAV_LOCALE as 'en' | 'fr' | 'ar')
    : 'en';
  const messages = {
    en: {
      main: 'SeerrNG Main',
      update: 'Update available',
      about: 'About SeerrNG: Update available',
      heading: 'About SeerrNG',
    },
    fr: {
      main: 'SeerrNG Main',
      update: 'Mise à jour disponible',
      about: 'À propos de SeerrNG : Mise à jour disponible',
      heading: 'À propos de SeerrNG',
    },
    ar: {
      main: 'SeerrNG Main',
      update: 'يتوفر تحديث',
      about: 'حول SeerrNG: يتوفر تحديث',
      heading: 'حول SeerrNG',
    },
  }[locale];
  let statusRequests = 0;
  let updateCheckRequested: string | null = null;
  let markStatusRequested = () => {};
  let releaseStatus = () => {};
  const statusRequested = new Promise<void>((resolve) => {
    markStatusRequested = resolve;
  });
  const statusGate = new Promise<void>((resolve) => {
    releaseStatus = resolve;
  });
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname
      .replace(/^\/lumen/, '')
      .replace(/^\/api\/v1/, '');
    if (path === '/auth/me')
      return route.fulfill({
        json: {
          id: 1,
          permissions: permission,
          userType: permission === 2 ? 1 : 2,
          displayName: 'Version User',
        },
      });
    if (path === '/user/1/settings/main')
      return route.fulfill({ json: { locale } });
    if (path === '/settings/public')
      return route.fulfill({
        json: { applicationTitle: 'SeerrNG', versionCheck: true },
      });
    if (path === '/status') {
      statusRequests++;
      updateCheckRequested = new URL(route.request().url()).searchParams.get(
        'checkUpdateAvailable'
      );
      markStatusRequested();
      await statusGate;
      return route.fulfill({
        json: {
          version: 'main-0123456',
          commitTag: 'main-0123456',
          updateAvailable: true,
          updateCheckSucceeded: true,
          commitsBehind: 3,
          restartRequired: false,
        },
      });
    }
    if (path === '/settings/about')
      return route.fulfill({
        json: {
          version: '3.72.40',
          totalMediaItems: 0,
          totalRequests: 0,
          appDataPath: '/config',
          tz: 'UTC',
        },
      });
    return route.fulfill({ json: {} });
  });

  await page.goto(appPath('/me'));
  await openPhoneSections(page);
  if (permission === 2) {
    await statusRequested;
    expect(updateCheckRequested).toBe('true');
    if ((page.viewportSize()?.width ?? 0) < 1040)
      await page
        .locator('.tabbar [aria-controls="mobile-primary-navigation"]')
        .click();
    if ((page.viewportSize()?.width ?? 0) < 1040)
      await page
        .locator('.side')
        .evaluate((element) => (element.scrollTop = element.scrollHeight));
    const captureDir = process.env.LUMEN_VERSION_CAPTURE_DIR;
    const width = page.viewportSize()?.width ?? 0;
    if (captureDir)
      await page.screenshot({ path: `${captureDir}/before-${width}.png` });
    releaseStatus();
    const statusLink = page.locator('.side a.version-status');
    await expect(statusLink).toBeVisible();
    await statusLink.evaluate((element) =>
      element.scrollIntoView({ block: 'center' })
    );
    await expect(statusLink.locator('b')).toHaveText(messages.main);
    await expect(statusLink.locator('small')).toHaveText(messages.update);
    await expect(statusLink).toHaveAttribute('aria-label', messages.about);
    if (captureDir)
      await page.screenshot({ path: `${captureDir}/after-${width}.png` });
    await statusLink.click();
    await expect(page).toHaveURL(/\/admin\/about$/);
    await expect(
      page.getByRole('heading', { name: messages.heading })
    ).toBeVisible();
  } else {
    await page.waitForTimeout(100);
    expect(statusRequests).toBe(0);
    await expect(page.locator('.side a.version-status')).toHaveCount(0);
  }
});

test('More navigation filters categories and fits a compact phone', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'iphone', 'Compact phone case');
  await page.setViewportSize({ width: 320, height: 568 });
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname
      .replace(/^\/lumen/, '')
      .replace(/^\/api\/v1/, '');
    if (path === '/auth/me')
      return route.fulfill({
        json: {
          id: 1,
          permissions: 0,
          userType: 1,
          displayName: 'Viewer',
        },
      });
    if (path === '/user/1/settings/main')
      return route.fulfill({
        json: {
          locale: 'en',
          enabledMediaCategories: {
            movie: false,
            tv: true,
            ebook: false,
            audiobook: false,
          },
        },
      });
    if (path === '/settings/public')
      return route.fulfill({
        json: {
          enabledMediaCategories: {
            movie: false,
            tv: true,
            ebook: false,
            audiobook: false,
          },
          softwareEnabled: false,
          romarrEnabled: false,
          adultEnabled: false,
          swipeEnabled: true,
        },
      });
    return route.fulfill({ json: {} });
  });

  await page.goto(appPath('/me'));
  await openPhoneSections(page);
  await page.getByRole('button', { name: 'More navigation' }).click();
  const menu = page.locator('.side');
  await expect(menu).toHaveAttribute('data-mobile-open', 'true');
  await expect(menu.getByRole('link', { name: 'Series' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Movies' })).toHaveCount(0);
  await expect(
    menu.getByRole('link', { name: 'Books', exact: true })
  ).toHaveCount(0);
  for (const name of [
    'Download Inbox',
    'Indexer Search',
    'Issues',
    'Following',
  ])
    await expect(menu.getByRole('link', { name })).toHaveCount(0);
  await expect(menu.getByRole('link', { name: 'Calendar' })).toBeVisible();
  await expect(menu.getByRole('link', { name: 'Watchlist' })).toBeVisible();
  const captureDir = process.env.LUMEN_MENU_CAPTURE_DIR;
  if (captureDir)
    await page.screenshot({
      path: `${captureDir}/compact-standard-user-320x568.png`,
    });

  const dimensions = await menu.evaluate((element) => ({
    clientHeight: element.clientHeight,
    scrollHeight: element.scrollHeight,
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
  }));
  expect(dimensions.scrollHeight).toBeGreaterThan(dimensions.clientHeight);
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320
  );
  await menu.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(menu.getByRole('link', { name: /Viewer/ })).toBeInViewport();
});

test('mobile tabs yield to long forms on scroll and return on scroll up', async ({
  page,
}, testInfo) => {
  const viewport = page.viewportSize();
  test.skip(!viewport || viewport.width >= 1040, 'Mobile tab bar only');

  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname
      .replace(/^\/lumen/, '')
      .replace(/^\/api\/v1/, '');
    if (path === '/auth/me')
      return route.fulfill({ json: { id: 1, permissions: 2, userType: 2 } });
    if (path === '/settings/public')
      return route.fulfill({
        json: {
          applicationTitle: 'SeerrNG',
          mediaServerType: 4,
          enabledMediaCategories: { movie: true, tv: true, ebook: true },
        },
      });
    if (path === '/user/1/settings/main')
      return route.fulfill({ json: { locale: 'en' } });
    if (path === '/user')
      return route.fulfill({
        json: {
          pageInfo: { pages: 1, results: 8 },
          results: Array.from({ length: 8 }, (_, index) => ({
            id: index + 2,
            displayName: `Demo User ${index + 1}`,
            email: `demo-${index + 1}@example.test`,
            permissions: 0,
            requestCount: index,
            userType: 1,
          })),
        },
      });
    return route.fulfill({ json: {} });
  });

  await page.goto(appPath('/admin/users'));
  await expect(page.getByRole('heading', { name: 'Users' })).toBeVisible();
  const tabs = page.locator('.tabbar');
  await expect(tabs).toBeVisible();
  await expect(tabs).not.toHaveAttribute('data-hidden');
  await page.getByRole('button', { name: 'Create Local User' }).click();
  await expect(
    page.getByRole('heading', { name: 'Create Local User' })
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollHeight))
    .toBeGreaterThan(viewport!.height + 300);

  const username = page.getByLabel('Username');
  await username.focus();
  await expect(tabs).toHaveAttribute('data-hidden', 'true');
  await expect(page.getByRole('navigation', { name: 'Tabs' })).toHaveCount(0);
  if (testInfo.project.name === 'iphone') {
    const baselineTabs = await page.addStyleTag({
      content:
        '.tabbar[data-hidden] { transform: translateX(-50%) !important; opacity: 1 !important; pointer-events: auto !important; }',
    });
    await page.screenshot({
      path: testInfo.outputPath('editing-baseline-tabs-visible.png'),
    });
    await baselineTabs.evaluate((style) => style.remove());
    await page.screenshot({
      path: testInfo.outputPath('editing-candidate-tabs-hidden.png'),
    });
  }
  await username.evaluate((input: HTMLInputElement) => input.blur());
  await expect(tabs).not.toHaveAttribute('data-hidden');

  await page.evaluate(() => window.scrollTo(0, 96));
  await page.waitForFunction(() => window.scrollY > 48);
  await expect(tabs).toHaveAttribute('data-hidden', 'true');
  await expect(tabs).toHaveAttribute('aria-hidden', 'true');
  await expect(page.getByRole('navigation', { name: 'Tabs' })).toHaveCount(0);
  expect(await tabs.evaluate((element: HTMLElement) => element.inert)).toBe(
    true
  );
  await expect
    .poll(() => tabs.evaluate((element) => getComputedStyle(element).opacity))
    .toBe('0');
  if (
    testInfo.project.name === 'iphone' ||
    testInfo.project.name === 'tablet'
  ) {
    await page.screenshot({
      path: testInfo.outputPath('tabs-hidden-on-scroll.png'),
    });
  }

  await page.evaluate(() => window.scrollTo(0, 40));
  await page.waitForFunction(() => window.scrollY <= 40);
  await expect(tabs).not.toHaveAttribute('data-hidden');
  await expect
    .poll(() => tabs.evaluate((element) => getComputedStyle(element).opacity))
    .toBe('1');
  await page
    .getByRole('navigation', { name: 'Tabs' })
    .getByRole('link', { name: 'Requests' })
    .focus();
  await page.evaluate(() => window.scrollTo(0, 96));
  await page.waitForFunction(() => window.scrollY > 48);
  await expect(tabs).not.toHaveAttribute('data-hidden');
  await expect(
    page
      .getByRole('navigation', { name: 'Tabs' })
      .getByRole('link', { name: 'Requests' })
  ).toBeFocused();
});

test('mobile tabs yield on an ordinary user library screen', async ({
  page,
}, testInfo) => {
  const viewport = page.viewportSize();
  test.skip(!viewport || viewport.width >= 1040, 'Mobile tab bar only');

  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname
      .replace(/^\/lumen/, '')
      .replace(/^\/api\/v1/, '');
    if (path === '/auth/me')
      return route.fulfill({ json: { id: 1, permissions: 0, userType: 1 } });
    if (path === '/settings/public')
      return route.fulfill({
        json: {
          applicationTitle: 'SeerrNG',
          mediaServerType: 4,
          enabledMediaCategories: { movie: true, tv: true },
        },
      });
    if (path === '/user/1/settings/main')
      return route.fulfill({ json: { locale: 'en' } });
    if (path === '/integrations/discovery/accounts')
      return route.fulfill({
        json: { accounts: [{ provider: 'trakt' }], mediaServer: null },
      });
    if (path.startsWith('/integrations/discovery/library/trakt'))
      return route.fulfill({
        json: {
          allowWrites: false,
          items: Array.from({ length: 24 }, (_, index) => ({
            id: `trakt:${index + 1}`,
            sourceId: String(index + 1),
            title: `Library Fixture ${index + 1}`,
            mediaType: 'movie',
            tmdbId: index + 1,
            mappingAvailable: true,
            identityMapped: false,
          })),
          hasMore: false,
          missingMappings: 0,
          truncated: false,
        },
      });
    return route.fulfill({ json: {} });
  });

  await page.goto(appPath('/library?source=trakt'));
  await expect(page.getByRole('heading', { name: 'My Media' })).toBeVisible();
  await expect(page.getByText('Library Fixture 24')).toBeVisible();
  const captureDir = process.env.LUMEN_NAV_CAPTURE_DIR;
  if (captureDir && ['iphone', 'tablet'].includes(testInfo.project.name))
    await page.screenshot({
      path: `${captureDir}/library-visible-${testInfo.project.name}.png`,
      fullPage: true,
    });
  const tabs = page.locator('.tabbar');
  await expect(tabs).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 180));
  await page.waitForFunction(() => window.scrollY > 48);
  await expect(tabs).toHaveAttribute('data-hidden', 'true');
  await expect
    .poll(() => tabs.evaluate((element) => getComputedStyle(element).opacity))
    .toBe('0');
  if (captureDir && ['iphone', 'tablet'].includes(testInfo.project.name))
    await page.screenshot({
      path: `${captureDir}/library-hidden-${testInfo.project.name}.png`,
    });
  await page.evaluate(() => window.scrollTo(0, 20));
  await page.waitForFunction(() => window.scrollY <= 20);
  await expect(tabs).not.toHaveAttribute('data-hidden');
});
