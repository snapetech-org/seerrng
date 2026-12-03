import { expect, test, type Page } from '@playwright/test';
import { openMainNavigation } from './mainNavigation';
import { openPhoneSections } from './phoneSections';

const mount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
const appPath = (path: string) => `${mount}${path}`;

async function setupYouPageFixtures(
  page: Page,
  {
    permissions = 2,
    userId = 1,
    displayName = 'Alex',
    lumenConfig = {},
    memberExperience,
  }: {
    permissions?: number;
    userId?: number;
    displayName?: string;
    lumenConfig?: Record<string, unknown>;
    memberExperience?: {
      features?: Record<string, unknown>;
      hiddenSettings?: string[];
      defaults?: Record<string, unknown>;
    };
  } = {}
) {
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: lumenConfig })
  );
  await page.route('**/api/v1/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname
      .replace(/^\/lumen/, '')
      .replace(/^\/api\/v1/, '');
    if (pathname === '/auth/me') {
      return route.fulfill({
        json: {
          id: userId,
          displayName,
          permissions,
          userType: 2,
        },
      });
    }
    if (pathname === '/lumen/experience/me') {
      if ((permissions & 2) !== 0) {
        return route.fulfill({
          json: {
            configured: Boolean(memberExperience),
            source: 'template',
            templateId: 'full',
            profileId: null,
            profileName: 'Full',
          },
        });
      }
      if (memberExperience) {
        return route.fulfill({
          json: {
            configured: true,
            source: 'profile',
            templateId: 'standard',
            profileId: 'focused',
            profileName: 'Focused',
            features: memberExperience.features,
            hiddenSettings: memberExperience.hiddenSettings ?? [],
            defaults: memberExperience.defaults ?? {},
          },
        });
      }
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
    // list endpoints answer with lists, as SeerrNG does
    if (pathname === `/user/${userId}/settings/linked-accounts`)
      return route.fulfill({ json: [] });
    if (pathname === '/auth/client-tokens') return route.fulfill({ json: [] });
    if (pathname === '/settings/public') {
      return route.fulfill({
        json: {
          initialized: true,
          enable4k: true,
          musicEnabled: true,
          booksEnabled: true,
          mediaServerType: 1,
          enabledMediaCategories: {
            movie: true,
            tv: true,
            music: true,
            book: true,
            audiobook: true,
          },
        },
      });
    }
    if (pathname === '/settings/main') {
      return route.fulfill({
        json: {
          applicationTitle: 'SeerrNG',
          enable4k: true,
          partialRequestsEnabled: true,
        },
      });
    }
    if (pathname === `/user/${userId}/settings/main`) {
      return route.fulfill({
        json: {
          locale: 'en',
          username: displayName,
          email: 'alex@example.test',
        },
      });
    }
    if (pathname === `/user/${userId}/quota`) {
      return route.fulfill({
        json: {
          movie: { remaining: 2, limit: 5, days: 7, restricted: false },
          tv: { remaining: 1, limit: 3, days: 7, restricted: false },
        },
      });
    }
    if (pathname === `/user/${userId}/settings/notifications`) {
      return route.fulfill({
        json: {
          emailEnabled: true,
          notificationTypes: { email: 0 },
        },
      });
    }
    if (pathname === `/user/${userId}/settings/linked-accounts`) {
      return route.fulfill({
        json: {
          plex: false,
          jellyfin: false,
          oidc: [],
        },
      });
    }
    if (pathname === `/user/${userId}/settings/tv-watch-gate`) {
      return route.fulfill({
        json: {
          globallyEnabled: false,
          status: 'inactive',
        },
      });
    }
    if (pathname === `/user/${userId}/settings/episode-queue`) {
      return route.fulfill({ json: { autoQueueEpisodes: 0 } });
    }
    if (pathname === '/client-tokens') {
      return route.fulfill({ json: { results: [] } });
    }
    if (pathname === '/lumen/preferences') {
      return route.fulfill({ json: {} });
    }
    return route.fulfill({ json: {} });
  });
}

test('organises You into the 7 personal sections without admin or library shortcuts', async ({
  page,
}) => {
  await setupYouPageFixtures(page, { permissions: 2, displayName: 'Admin' });
  await page.goto(appPath('/me'));
  // phones fold the sections (openPhoneSections does nothing on wider screens)
  await openPhoneSections(page);

  const sectionTitles = [
    'Account',
    'Look & language',
    'Requests',
    'Notifications',
    'Linked accounts',
    'Playback',
    'Privacy',
  ];
  for (const title of sectionTitles) {
    await expect(
      page.getByRole('heading', { name: title, exact: true })
    ).toBeVisible();
  }

  // Personal controls live in their matching sections
  await expect(page.locator('#you-account #you-my-profile')).toBeVisible();
  await expect(page.locator('#you-look-language #theme')).toBeVisible();
  await expect(page.locator('#you-look-language #discover-rows')).toBeVisible();
  await expect(page.locator('#you-requests #request-limits')).toBeVisible();
  await expect(
    page.locator('#you-requests #you-streaming-subscriptions')
  ).toBeVisible();
  await expect(
    page.locator('#you-notifications #you-notifications-all')
  ).toBeVisible();
  await expect(
    page.locator('#you-linked-accounts #you-linked-accounts-row')
  ).toBeVisible();
  await expect(page.locator('#you-playback #music-player')).toBeVisible();
  await expect(page.locator('#you-privacy #media-server-info')).toBeVisible();
  await expect(page.locator('#you-privacy #you-password')).toBeVisible();

  // Admin and Library & Tools shortcuts no longer clutter You
  await expect(page.locator('#library-tools')).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Library', exact: true })
  ).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Administration', exact: true })
  ).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'User Management', exact: true })
  ).toHaveCount(0);
  await expect(
    page.getByRole('link', { name: 'Open Full SeerrNG' })
  ).toHaveCount(0);

  // Navigation drawer still keeps library tools and Administration for admins
  // phones and tablets open the drawer from the More tab
  const nav = await openMainNavigation(page);
  await expect(
    nav.getByRole('link', { name: 'Administration', exact: true })
  ).toBeVisible();
  await expect(
    nav.getByRole('link', { name: 'My Media', exact: true })
  ).toBeVisible();
});

test('hides settings and empty sections controlled by member experience profile and youPage', async ({
  page,
}) => {
  await setupYouPageFixtures(page, {
    permissions: 32,
    userId: 2,
    displayName: 'Member',
    memberExperience: {
      features: {
        youPage: {
          hidePage: false,
          sections: {
            appearance: true,
            play: false,
            requesting: false,
            discoverRows: false,
            importLists: false,
            requestLimits: true,
            libraryTools: false,
            more: false,
          },
        },
      },
      hiddenSettings: [
        'you-theme',
        'you-notifications',
        'you-linked-accounts',
        'you-link-media-server',
        'you-link-identity-provider',
        'you-tracking-accounts',
        'you-password',
        'you-client-tokens',
        'you-saved-client-tokens',
        'you-permissions-view',
        'you-maturity-controls',
        'you-media-server-info',
      ],
    },
  });

  await page.goto(appPath('/me'));
  // phones fold the sections (openPhoneSections does nothing on wider screens)
  await openPhoneSections(page);

  await expect(
    page.getByRole('heading', { name: 'Account', exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Look & language', exact: true })
  ).toBeVisible();
  await expect(
    page.locator('#you-look-language #you-display-language')
  ).toBeVisible();
  await expect(page.locator('#theme')).toHaveCount(0);
  await expect(page.locator('#discover-rows')).toHaveCount(0);

  // Sections whose settings are all hidden do not render at all
  await expect(
    page.getByRole('heading', { name: 'Notifications', exact: true })
  ).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Linked accounts', exact: true })
  ).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Playback', exact: true })
  ).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Privacy', exact: true })
  ).toHaveCount(0);

  // Settings Search excludes hidden You items and cascaded notification channels
  const searchBox = page.getByRole('searchbox', { name: 'Search Settings' });
  await searchBox.fill('discord');
  await expect(
    page.getByRole('option', { name: /Discord Notifications/i })
  ).toHaveCount(0);
});

test('moves Full SeerrNG shortcut to Administration and preserves subpages with section Back links', async ({
  page,
}) => {
  await setupYouPageFixtures(page, { permissions: 2, displayName: 'Admin' });

  await page.goto(appPath('/admin'));
  await expect(
    page.getByRole('link', { name: 'Full SeerrNG', exact: true })
  ).toBeVisible();

  await page.goto(appPath('/me/account/notifications'));
  await expect(
    page.getByRole('heading', { name: 'Notification Settings' })
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to You' })).toHaveAttribute(
    'href',
    /\/me#you-notifications$/
  );

  await page.goto(appPath('/me/account/linked-accounts'));
  await expect(
    page.getByRole('heading', { name: 'Linked Accounts' })
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to You' })).toHaveAttribute(
    'href',
    /\/me#you-linked-accounts$/
  );

  await page.goto(appPath('/me/account/tv-requests'));
  await expect(
    page.getByRole('heading', { name: 'TV Request Settings' })
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to You' })).toHaveAttribute(
    'href',
    /\/me#you-requests$/
  );

  await page.goto(appPath('/me/account/client-tokens'));
  await expect(
    page.getByRole('heading', { name: 'Client Tokens' })
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to You' })).toHaveAttribute(
    'href',
    /\/me#you-privacy$/
  );

  // Settings search on You jumps directly into a moved section anchor on desktop & iPhone
  await page.goto(appPath('/me'));
  const box = page.getByRole('searchbox', { name: 'Search Settings' });
  await box.fill('Discover Rows');
  const listbox = page.getByRole('listbox', { name: 'Settings suggestions' });
  await expect(listbox).toBeVisible();
  await listbox
    .getByRole('option', { name: /Discover Rows/i })
    .first()
    .click();
  await expect(page).toHaveURL(/\/me#discover-rows$/);
  await expect(page.locator('#discover-rows')).toBeVisible();
  if ((page.viewportSize()?.width ?? 0) < 700) {
    await expect(page.locator('#you-look-language')).toHaveJSProperty(
      'open',
      true
    );
  }
});

test('hides You sections when youPage.hidePage is true for members while preserving My Profile and Sign out', async ({
  page,
}) => {
  await setupYouPageFixtures(page, {
    permissions: 32,
    userId: 2,
    displayName: 'Member',
    lumenConfig: {
      youPage: { hidePage: true },
    },
  });

  await page.goto(appPath('/me'));
  // phones fold the sections (openPhoneSections does nothing on wider screens)
  await openPhoneSections(page);

  await expect(page.locator('.me-card')).toBeVisible();
  await expect(page.locator('#you-account #you-my-profile')).toBeVisible();
  await expect(
    page.locator('#view').getByRole('button', { name: 'Sign out' })
  ).toBeVisible();

  for (const hiddenTitle of [
    'Look & language',
    'Requests',
    'Notifications',
    'Linked accounts',
    'Playback',
    'Privacy',
  ]) {
    await expect(
      page.getByRole('heading', { name: hiddenTitle, exact: true })
    ).toHaveCount(0);
  }
});
