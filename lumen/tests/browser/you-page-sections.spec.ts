import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { openSections } from './discoveryFilters';
import { openPhoneSections } from './phoneSections';

// Lumen settings > You page: an admin can hide sections of the You page, or the whole page,
// from people who aren't admins. Admins always see everything.
const mount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
const appPath = (path: string) => `${mount}${path}`;
const apiPath = (url: string) =>
  new URL(url).pathname.replace(/^\/lumen(?=\/)/, '').replace(/^\/api\/v1/, '');

const MEMBER = { id: 4, displayName: 'Member Fixture', permissions: 32 };
const ADMIN = { id: 1, displayName: 'Admin Fixture', permissions: 2 };
type Account = typeof MEMBER;

const SECTIONS = [
  'appearance',
  'play',
  'requesting',
  'discoverRows',
  'importLists',
  'requestLimits',
  'libraryTools',
  'more',
] as const;
type Section = (typeof SECTIONS)[number];
// Library and tool shortcuts left the You page (settings overhaul step 4), so
// its switch no longer has anything to hide there
const YOU_PAGE_SECTIONS = SECTIONS.filter(
  (section) => section !== 'libraryTools'
);

async function fixture(
  page: Page,
  account: Account,
  config: Record<string, unknown> = {},
  locale = 'en'
) {
  const state = {
    config,
    experience: { profiles: [], defaultProfileId: '', assignments: {} } as {
      profiles: Record<string, unknown>[];
      defaultProfileId: string;
      assignments: Record<string, unknown>;
    },
    puts: [] as Record<string, unknown>[],
    experiencePuts: [] as Record<string, unknown>[],
    signedIn: true,
    logouts: 0,
  };
  const lumenConfig = async (
    route: Parameters<Parameters<Page['route']>[1]>[0]
  ) => {
    if (route.request().method() === 'PUT') {
      const body = JSON.parse(route.request().postData() ?? '{}');
      state.puts.push(body);
      state.config = body;
      return route.fulfill({ json: { saved: true } });
    }
    return route.fulfill({ json: { canSave: true, folder: 'ok' } });
  };
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: state.config })
  );
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const path = apiPath(request.url());
    if (path === '/auth/me')
      return state.signedIn
        ? route.fulfill({ json: account })
        : route.fulfill({ status: 401, json: { message: 'Signed out' } });
    if (path === '/auth/logout') {
      state.signedIn = false;
      state.logouts += 1;
      return route.fulfill({ json: { status: 'ok' } });
    }
    if (path === '/settings/public')
      return route.fulfill({
        json: {
          applicationTitle: 'SeerrNG',
          mediaServerType: 1,
          musicEnabled: true,
          enabledMediaCategories: { movie: true, tv: true, music: true },
        },
      });
    if (path === `/user/${account.id}/settings/main`)
      return route.fulfill({ json: { locale, lumenPreferences: {} } });
    if (path === `/user/${account.id}/quota`)
      return route.fulfill({
        json: {
          movie: { limit: 5, used: 2, days: 7 },
          tv: { limit: 0, used: 0, days: 7 },
        },
      });
    if (path === '/service/music')
      return route.fulfill({
        json: [
          {
            id: 0,
            name: 'Aurral',
            isDefault: true,
            backendType: 'aurral',
            externalUrl: 'https://music.example.com',
          },
        ],
      });
    if (path === '/request' || path === '/request/status')
      return route.fulfill({
        json: {
          pageInfo: { pages: 0, page: 1, results: 0, pageSize: 100 },
          results: [],
        },
      });
    if (path === '/lumen/configuration')
      return route.fulfill({ json: state.config });
    if (path === '/lumen/config') return lumenConfig(route);
    if (path === '/lumen/experience') {
      if (request.method() === 'PUT') {
        const body = JSON.parse(request.postData() ?? '{}');
        state.experiencePuts.push(body);
        state.experience = body;
        return route.fulfill({ json: body });
      }
      return route.fulfill({ json: state.experience });
    }
    if (path === '/lumen/experience/me') {
      if (!state.experience.profiles.length) {
        return route.fulfill({
          json: {
            configured: false,
            source: 'template',
            templateId: 'standard',
            profileId: null,
            profileName: 'Standard',
          },
        });
      }
      const profile =
        state.experience.profiles.find(
          (p) => p.id === state.experience.defaultProfileId
        ) || state.experience.profiles[0];
      const profileSettings = (profile.settings || {}) as {
        hidden?: string[];
        defaults?: Record<string, unknown>;
      };
      return route.fulfill({
        json: {
          configured: true,
          source: 'profile',
          templateId: profile.basedOn ?? null,
          profileId: profile.id,
          profileName: profile.name,
          features: profile.features,
          hiddenSettings: profileSettings.hidden ?? [],
          defaults: profileSettings.defaults ?? {},
        },
      });
    }
    return route.fulfill({ json: {} });
  });
  await page.route('**/lumen/config', lumenConfig);
  return state;
}

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 700;
const hasTabbar = (page: Page) => (page.viewportSize()?.width ?? 0) < 1040;

// each section, found by what only it has (the You page is grouped into the
// seven sections of settings overhaul step 4, so some switches cover part of one)
const sectionMarker = (page: Page, section: Section) => {
  switch (section) {
    case 'appearance':
      return page.getByRole('group', { name: 'Theme', exact: true });
    case 'play':
      return page.getByRole('heading', { name: 'Playback', exact: true });
    case 'requesting':
      return page.getByRole('switch', {
        name: 'Request whole series by default',
        exact: true,
      });
    case 'discoverRows':
      return page.getByRole('heading', { name: 'Discover rows', exact: true });
    case 'importLists':
      return page.getByRole('link', { name: 'Open Import lists' });
    case 'requestLimits':
      return page.getByRole('heading', { name: 'Request limits', exact: true });
    case 'libraryTools':
      return page.getByRole('link', { name: 'Open My Media' });
    case 'more':
      return page.locator('#media-server-info');
  }
};

async function openYou(page: Page) {
  await page.goto(appPath('/me'));
  await expect(
    page.getByRole('heading', { name: 'You', exact: true })
  ).toBeVisible();
  // the account card, My Profile and Sign out are always there
  await expect(page.locator('.me-card')).toBeVisible();
  await openPhoneSections(page);
  await expect(
    page.getByRole('link', { name: 'Open My Profile' })
  ).toBeVisible();
  await expect(
    page.locator('#view').getByRole('button', { name: 'Sign out', exact: true })
  ).toBeVisible();
}

async function expectSections(page: Page, hidden: readonly Section[]) {
  // the sections that show have loaded before the hidden ones are counted
  for (const section of YOU_PAGE_SECTIONS)
    if (!hidden.includes(section))
      await expect(sectionMarker(page, section), section).toBeVisible();
  for (const section of hidden)
    await expect(sectionMarker(page, section), section).toHaveCount(0);
}

const youTab = (page: Page) =>
  page.locator('nav.tabbar').getByRole('link', { name: 'You' });
const youInSidebar = (page: Page) =>
  page.locator(`nav.side a[href="${appPath('/me')}"]:not(.me)`);

async function expectYouEntry(page: Page, shown: boolean) {
  if (hasTabbar(page)) await expect(youTab(page)).toHaveCount(shown ? 1 : 0);
  await expect(youInSidebar(page)).toHaveCount(shown ? 1 : 0);
}

async function capture(page: Page, info: TestInfo, name: string) {
  const directory = process.env.LUMEN_YOU_CAPTURE_DIR;
  if (!directory || !['desktop', 'iphone'].includes(info.project.name)) return;
  await page.screenshot({
    path: `${directory}/${name}-${info.project.name}.png`,
    fullPage: true,
    animations: 'disabled',
  });
}

test('defaults show the whole You page and its tab to members', async ({
  page,
}) => {
  await fixture(page, MEMBER);
  await openYou(page);
  await expectSections(page, []);
  await expectYouEntry(page, true);
});

test('each You page switch hides exactly its section from a member', async ({
  page,
}) => {
  const state = await fixture(page, MEMBER);
  for (const section of SECTIONS) {
    state.config = { youPage: { hideSections: [section] } };
    await openYou(page);
    await expectSections(page, [section]);
    // hiding a section never hides the page itself
    await expectYouEntry(page, true);
  }
});

test('each You page switch leaves the section in place for an admin', async ({
  page,
}) => {
  const state = await fixture(page, ADMIN);
  for (const section of SECTIONS) {
    state.config = { youPage: { hideSections: [section] } };
    await openYou(page);
    await expectSections(page, []);
  }
});

test('an admin sees everything with every switch off and the page hidden', async ({
  page,
}, info) => {
  await fixture(page, ADMIN, {
    youPage: { hidePage: true, hideSections: [...SECTIONS] },
  });
  await openYou(page);
  await expectSections(page, []);
  // admin tools left You (step 4); the page stays whole for an admin
  await expect(
    page.getByRole('heading', { name: 'Privacy', exact: true })
  ).toBeVisible();
  await expectYouEntry(page, true);
  await capture(page, info, 'you-admin');
});

test('a member sees only the sections left on', async ({ page }, info) => {
  const hidden: Section[] = ['appearance', 'play', 'discoverRows', 'more'];
  await fixture(page, MEMBER, { youPage: { hideSections: hidden } });
  await openYou(page);
  await expectSections(page, hidden);
  await capture(page, info, 'you-member-sections-hidden');
});

test('with the You page hidden a member keeps My Profile and Sign out in the menu', async ({
  page,
}, info) => {
  const state = await fixture(page, MEMBER, { youPage: { hidePage: true } });
  await page.goto(appPath('/requests'));
  await expectYouEntry(page, false);
  if (hasTabbar(page)) {
    // one fewer tab, still laid out in one row inside the screen
    const tabs = page.locator('nav.tabbar > .tab');
    await expect(tabs).toHaveCount(4);
    const layout = await page.evaluate(() => {
      const bar = document.querySelector<HTMLElement>('nav.tabbar')!;
      const box = bar.getBoundingClientRect();
      const tabs = [...bar.querySelectorAll<HTMLElement>(':scope > .tab')].map(
        (tab) => tab.getBoundingClientRect()
      );
      return {
        inside: tabs.every(
          (tab) => tab.left >= box.left - 0.5 && tab.right <= box.right + 0.5
        ),
        oneRow: tabs.every((tab) => Math.abs(tab.top - tabs[0].top) < 1),
        widths: tabs.map((tab) => tab.width),
        fits: bar.scrollWidth <= bar.clientWidth + 1,
        barInView: box.left >= 0 && box.right <= innerWidth,
        page: document.documentElement.scrollWidth <= innerWidth,
      };
    });
    expect(layout.inside).toBe(true);
    expect(layout.oneRow).toBe(true);
    expect(layout.fits).toBe(true);
    expect(layout.barInView).toBe(true);
    expect(layout.page).toBe(true);
    // the tabs share the bar evenly
    expect(
      Math.max(...layout.widths) - Math.min(...layout.widths)
    ).toBeLessThan(2);
    await capture(page, info, 'tabbar-you-hidden');
    await page.getByRole('button', { name: 'More navigation' }).click();
  }
  const menu = page.locator('nav.side');
  // the account card opens My Profile
  await expect(menu.locator('a.me')).toHaveAttribute(
    'href',
    appPath('/household/me')
  );
  const signOut = menu.getByRole('button', { name: 'Sign out', exact: true });
  await expect(signOut).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
    )
    .toBe(true);
  await signOut.scrollIntoViewIfNeeded();
  await capture(page, info, 'menu-you-hidden');
  await signOut.click();
  await expect.poll(() => state.logouts).toBe(1);
  await expect(
    page.getByRole('button', { name: 'Use an email and password instead' })
  ).toBeVisible();
});

test('with the You page hidden /me keeps only the account and Sign out', async ({
  page,
}, info) => {
  await fixture(page, MEMBER, { youPage: { hidePage: true } });
  await openYou(page);
  await expectSections(page, [...SECTIONS]);
  await expect(
    page.getByRole('link', { name: 'Open Account Settings' })
  ).toBeVisible();
  await expectYouEntry(page, false);
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
    )
    .toBe(true);
  await capture(page, info, 'you-minimal');
});

test('Lumen settings saves the You page switches and reads them back', async ({
  page,
}, info) => {
  const state = await fixture(page, ADMIN, { defaults: { theme: 'dark' } });
  const settingsPage = async () => {
    await page.goto(appPath('/me/lumen'));
    await openSections(page);
    await expect(
      page.getByText(/Administrators always see everything/, { exact: false })
    ).toBeVisible();
    await page
      .locator('.exp-profile-card')
      .first()
      .getByRole('button', { name: 'Edit', exact: true })
      .click();
    await page.getByRole('tab', { name: 'You page', exact: true }).click();
  };
  await settingsPage();
  const rowFor = (label: string) =>
    page.locator('.exp-toggle-row').filter({
      has: page.locator('.setting-row-label', { hasText: label }),
    });
  const setVisibility = async (label: string, visible: boolean) => {
    await rowFor(label)
      .getByRole('button', {
        name: visible ? 'Members see' : 'Hidden',
        exact: true,
      })
      .click();
  };
  const expectVisibleState = async (label: string, visible: boolean) => {
    await expect(
      rowFor(label).getByRole('button', {
        name: 'Members see',
        exact: true,
      })
    ).toHaveAttribute('aria-pressed', visible ? 'true' : 'false');
    await expect(
      rowFor(label).getByRole('button', {
        name: 'Hidden',
        exact: true,
      })
    ).toHaveAttribute('aria-pressed', visible ? 'false' : 'true');
  };

  // defaults: everything shows
  await expectVisibleState('You page & tab', true);
  for (const name of [
    'Appearance',
    'When you press Play',
    'Requesting',
    'Discover rows',
    'Import lists',
    'Request limits',
    'Library & Tools',
    'More',
  ])
    await expectVisibleState(name, true);
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
    )
    .toBe(true);
  const group = page.locator('#experience-profiles');
  await group.scrollIntoViewIfNeeded();
  if (
    process.env.LUMEN_YOU_CAPTURE_DIR &&
    ['desktop', 'iphone'].includes(info.project.name)
  )
    await group.screenshot({
      path: `${process.env.LUMEN_YOU_CAPTURE_DIR}/lumen-settings-you-page-${info.project.name}.png`,
      animations: 'disabled',
    });

  await setVisibility('Appearance', false);
  await setVisibility('Import lists', false);
  await setVisibility('You page & tab', false);
  await page.getByRole('button', { name: 'Save for everyone' }).click();
  await expect.poll(() => state.experiencePuts.length).toBe(1);
  await expect.poll(() => state.puts.length).toBe(1);
  const savedProfile = (
    state.experiencePuts[0].profiles as {
      features: {
        youPage: { hidePage: boolean; sections: Record<string, boolean> };
      };
      settings: { defaults: { theme?: string } };
    }[]
  )[0];
  expect(savedProfile.features.youPage.hidePage).toBe(true);
  expect(savedProfile.features.youPage.sections.appearance).toBe(false);
  expect(savedProfile.features.youPage.sections.importLists).toBe(false);
  expect(savedProfile.features.youPage.sections.requesting).toBe(true);
  expect(savedProfile.settings.defaults.theme).toBe('dark');
  expect(state.puts[0]).not.toHaveProperty('youPage');
  expect(state.puts[0]).not.toHaveProperty('experience');

  // read back from the saved server experience config
  await settingsPage();
  await expectVisibleState('You page & tab', false);
  await expectVisibleState('Appearance', false);
  await expectVisibleState('Import lists', false);
  await expectVisibleState('Requesting', true);

  // back to the defaults: You page & sections enabled again
  await setVisibility('You page & tab', true);
  await setVisibility('Appearance', true);
  await setVisibility('Import lists', true);
  await page.getByRole('button', { name: 'Save for everyone' }).click();
  await expect.poll(() => state.experiencePuts.length).toBe(2);
  const restoredProfile = (
    state.experiencePuts[1].profiles as {
      features: {
        youPage: { hidePage: boolean; sections: Record<string, boolean> };
      };
    }[]
  )[0];
  expect(restoredProfile.features.youPage.hidePage).toBe(false);
  expect(restoredProfile.features.youPage.sections.appearance).toBe(true);
  await settingsPage();
  await expectVisibleState('You page & tab', true);
  await expectVisibleState('Appearance', true);
});

for (const [locale, labels] of [
  [
    'fr',
    {
      edit: 'Modifier',
      tab: 'Page Vous',
      showPage: 'Page et onglet Vous',
      appearance: 'Apparence',
      membersSee: 'Visible',
      signOut: 'Se déconnecter',
      dir: 'ltr',
    },
  ],
  [
    'ar',
    {
      edit: 'تعديل',
      tab: 'صفحة أنت',
      showPage: 'صفحة وتبويب أنت',
      appearance: 'المظهر',
      membersSee: 'يراه الأعضاء',
      signOut: 'تسجيل الخروج',
      dir: 'rtl',
    },
  ],
] as const) {
  test(`You page settings follow the ${locale} locale`, async ({ page }) => {
    await fixture(page, ADMIN, {}, locale);
    await page.goto(appPath('/me/lumen'));
    await openSections(page);
    await page
      .locator('.exp-profile-card')
      .first()
      .getByRole('button', { name: labels.edit, exact: true })
      .click();
    const tab = page.getByRole('tab', { name: labels.tab, exact: true });
    await expect(tab).toBeVisible();
    await tab.click();
    await expect(
      page.getByText(labels.showPage, { exact: true })
    ).toBeVisible();
    await expect(
      page.getByText(labels.appearance, { exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: labels.membersSee, exact: true }).first()
    ).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('dir', labels.dir);
  });

  test(`a member's menu Sign out reads in ${locale} with the You page hidden`, async ({
    page,
  }) => {
    await fixture(page, MEMBER, { youPage: { hidePage: true } }, locale);
    await page.goto(appPath('/'));
    if (hasTabbar(page)) await page.locator('nav.tabbar button.tab').click();
    await expect(
      page
        .locator('nav.side')
        .getByRole('button', { name: labels.signOut, exact: true })
    ).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('dir', labels.dir);
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
      )
      .toBe(true);
  });
}

test.describe('phones', () => {
  test('the four tabs fit a 390px screen with the You page hidden', async ({
    page,
  }) => {
    test.skip(!isPhone(page), 'phone layout only');
    await page.setViewportSize({ width: 390, height: 844 });
    await fixture(page, MEMBER, { youPage: { hidePage: true } }, 'fr');
    await page.goto(appPath('/'));
    const tabs = page.locator('nav.tabbar > .tab');
    await expect(tabs).toHaveCount(4);
    const overflow = await page.evaluate(() => {
      const bar = document.querySelector<HTMLElement>('nav.tabbar')!;
      return {
        bar: bar.scrollWidth - bar.clientWidth,
        labels: [...bar.querySelectorAll<HTMLElement>(':scope > .tab')].some(
          (tab) => tab.scrollWidth > tab.clientWidth + 1
        ),
        page: document.documentElement.scrollWidth - innerWidth,
      };
    });
    expect(overflow.bar).toBeLessThanOrEqual(1);
    expect(overflow.labels).toBe(false);
    expect(overflow.page).toBeLessThanOrEqual(0);
  });
});
