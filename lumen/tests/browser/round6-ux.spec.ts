import { expect, test, type Page } from '@playwright/test';
import { openPhoneSections } from './phoneSections';

// Settings overhaul round 6: server-enforced profile limits in the UI, deep
// links that open the exact setting with a highlight, and the setup checklist.

const mount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
const appPath = (path: string) => `${mount}${path}`;
const matchesAppPath = (path: string) => (url: URL) =>
  `${url.pathname}${url.search}${url.hash}` === appPath(path);

const ADMIN = {
  id: 1,
  displayName: 'Admin',
  email: 'admin@example.com',
  permissions: 2,
  userType: 2,
};
const MEMBER = {
  id: 2,
  displayName: 'Kid',
  email: 'kid@example.com',
  // REQUEST
  permissions: 32,
  userType: 2,
};

const ALL_TYPES = {
  movie: true,
  tv: true,
  music: true,
  book: true,
  comic: true,
  magazine: true,
  sports: true,
  adult: true,
  software: true,
};

interface Fixture {
  currentUser?: typeof ADMIN;
  requestTypes?: Partial<typeof ALL_TYPES>;
  initialized?: boolean;
  experience?: {
    profiles: Record<string, unknown>[];
    defaultProfileId: string;
    assignments: Record<string, { profileId: string; source?: string }>;
  };
  tvRequestRefusal?: string;
  enabledNotificationAgent?: string;
}

async function setup(page: Page, fixture: Fixture = {}) {
  const currentUser = fixture.currentUser ?? ADMIN;
  const isAdmin = (currentUser.permissions & 2) !== 0;
  const experience = fixture.experience ?? {
    profiles: [],
    defaultProfileId: '',
    assignments: {},
  };
  const requestTypes = { ...ALL_TYPES, ...(fixture.requestTypes ?? {}) };

  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/lumen/config', (route) =>
    route.fulfill({ json: { canSave: true, folder: 'ok' } })
  );
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname
      .replace(/^\/lumen/, '')
      .replace(/^\/api\/v1/, '');

    if (pathname === '/auth/me') return route.fulfill({ json: currentUser });
    if (pathname === '/lumen/configuration') return route.fulfill({ json: {} });
    if (pathname === '/lumen/config')
      return route.fulfill({ json: { canSave: true, folder: 'ok' } });
    if (pathname === '/lumen/experience') {
      if (!isAdmin)
        return route.fulfill({ status: 403, json: { message: 'Forbidden' } });
      return route.fulfill({ json: experience });
    }
    if (pathname === '/lumen/experience/me') {
      if (isAdmin) {
        return route.fulfill({
          json: {
            configured: experience.profiles.length > 0,
            source: 'template',
            templateId: 'full',
            profileId: null,
            profileName: 'Full',
          },
        });
      }
      return route.fulfill({
        json: {
          configured: true,
          source: 'profile',
          templateId: 'standard',
          profileId: 'limited',
          profileName: 'Limited',
          features: { requestTypes, contentRating: {} },
          hiddenSettings: [],
          defaults: {},
        },
      });
    }
    if (pathname === '/settings/public') {
      return route.fulfill({
        json: {
          initialized: fixture.initialized ?? true,
          mediaServerType: 1,
          localLogin: true,
          mediaServerLogin: true,
          partialRequestsEnabled: true,
          enabledMediaCategories: { movie: true, tv: true, ebook: true },
        },
      });
    }
    if (pathname === '/settings/main') {
      return route.fulfill({
        json: {
          applicationTitle: 'SeerrNG',
          defaultFrontend: 'lumen',
          lockLumenForNonAdmins: false,
          localLogin: true,
          mediaServerLogin: true,
        },
      });
    }
    if (pathname === '/user') {
      return route.fulfill({
        json: {
          pageInfo: { pages: 1, results: 2 },
          results: [
            {
              ...ADMIN,
              createdAt: '2025-01-10T00:00:00Z',
              requestCount: 3,
            },
            {
              ...MEMBER,
              createdAt: '2025-02-10T00:00:00Z',
              requestCount: 1,
            },
          ],
        },
      });
    }
    if (
      fixture.enabledNotificationAgent &&
      pathname.startsWith('/settings/notifications/')
    ) {
      return route.fulfill({
        json: {
          enabled:
            pathname ===
            `/settings/notifications/${fixture.enabledNotificationAgent}`,
        },
      });
    }
    if (pathname === '/settings/notifications/email')
      return route.fulfill({ json: { enabled: true, options: {} } });
    if (pathname === '/tv/1396') {
      return route.fulfill({
        json: {
          id: 1396,
          name: 'Breaking Bad',
          overview: 'A chemistry teacher.',
          firstAirDate: '2008-01-20',
          genres: [],
          credits: { cast: [], crew: [] },
          mediaInfo: null,
          seasons: [
            {
              id: 1,
              seasonNumber: 1,
              name: 'Season 1',
              episodeCount: 7,
              airDate: '2008-01-20',
            },
          ],
        },
      });
    }
    if (pathname === '/request' && req.method() === 'POST') {
      return route.fulfill({
        status: 403,
        json: {
          message:
            fixture.tvRequestRefusal ??
            'Your profile does not allow requesting TV shows.',
        },
      });
    }
    if (pathname === '/service/sonarr' || pathname === '/service/radarr') {
      return route.fulfill({
        json: [{ id: 1, name: 'Default Server', isDefault: true }],
      });
    }
    if (pathname.startsWith('/discover/') || pathname.startsWith('/genres/')) {
      return route.fulfill({
        json: { page: 1, totalPages: 1, totalResults: 0, results: [] },
      });
    }
    return route.fulfill({
      json: { results: [], page: 1, totalPages: 1, totalResults: 0 },
    });
  });
}

// the main request button on a detail page (not the episode picker)
const requestButton = (page: Page) =>
  page
    .locator('button.btn-primary')
    .filter({ hasText: /Request/, visible: true });

const expectHighlighted = async (page: Page, id: string) => {
  const target = page.locator(`[id="${id}"]`);
  await expect(target).toBeInViewport();
  // the highlight lands on the row itself or the row that holds the anchor
  await expect
    .poll(() =>
      target.evaluate(
        (el) =>
          el.classList.contains('settings-search-hit') ||
          Boolean(el.closest('.settings-search-hit'))
      )
    )
    .toBe(true);
};

test('the Kids starting point limits ratings and request types, enforced by the server', async ({
  page,
}) => {
  await setup(page);
  await page.goto(appPath('/admin/lumen'));
  await openPhoneSections(page);

  const kids = page
    .locator('.exp-template-card')
    .filter({ has: page.getByRole('heading', { name: 'Kids', exact: true }) });
  await kids.getByRole('button', { name: 'Use as starting point' }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Create profile' });
  await dialog.getByLabel('Profile name').fill('Little ones');
  await dialog.getByRole('button', { name: 'Create profile' }).click();

  await page.getByRole('tab', { name: 'Content and requests' }).click();
  await expect(
    page.getByText(
      "Enforced by the server. Members on this profile can't see or request content above this rating."
    )
  ).toBeVisible();
  await expect(page.getByLabel('Maximum movie rating')).toHaveValue('PG');
  await expect(page.getByLabel('Maximum TV rating')).toHaveValue('TV-PG');
});

test('a member whose profile blocks TV requests sees no request button; an admin still does', async ({
  page,
}) => {
  await setup(page, { currentUser: MEMBER, requestTypes: { tv: false } });
  await page.goto(appPath('/tv/1396'));
  await expect(
    page.getByRole('heading', { name: 'Breaking Bad' }).first()
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /Request/ })).toHaveCount(0);

  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await setup(page, { currentUser: ADMIN, requestTypes: { tv: false } });
  await page.goto(appPath('/tv/1396'));
  await expect(requestButton(page).first()).toBeVisible();
});

test('the server refusal message is shown when a blocked request gets through', async ({
  page,
}) => {
  // the member view still allows TV (stale page), but the server says no
  await setup(page, {
    currentUser: MEMBER,
    tvRequestRefusal: 'Your profile does not allow requesting TV shows.',
  });
  await page.goto(appPath('/tv/1396'));
  await requestButton(page).first().click();
  await expect(
    page.getByText('Your profile does not allow requesting TV shows.').first()
  ).toBeVisible();
});

test('the Users page marks profiles set by an invite', async ({ page }) => {
  await setup(page, {
    experience: {
      profiles: [
        {
          id: 'family',
          name: 'Family',
          basedOn: 'standard',
          features: {},
          settings: { hidden: [], defaults: {} },
        },
      ],
      defaultProfileId: 'family',
      assignments: { '2': { profileId: 'kids', source: 'invite' } },
    },
  });
  // phones show the profile controls in the person panel
  const phone = (page.viewportSize()?.width ?? 0) < 700;
  await page.goto(appPath(phone ? '/admin/users/2' : '/admin/users'));
  await openPhoneSections(page);
  await expect(page.getByText('From invite').first()).toBeVisible();
});

test('Member experience links open the exact setting with a highlight', async ({
  page,
}) => {
  await setup(page);
  await page.goto(appPath('/admin/lumen'));
  await openPhoneSections(page);
  await page
    .locator('.setting-related')
    .getByRole('link', { name: 'Sign-In Methods' })
    .click();
  await expect(page).toHaveURL(matchesAppPath('/admin/general#local-login'));
  await expectHighlighted(page, 'local-login');

  await page.goto(appPath('/admin/lumen'));
  await openPhoneSections(page);
  await page
    .locator('.setting-related')
    .getByRole('link', { name: 'General Settings' })
    .click();
  await expect(page).toHaveURL(
    matchesAppPath('/admin/general#lock-lumen-for-non-admins')
  );
  await expectHighlighted(page, 'lock-lumen-for-non-admins');
});

test('old anchors of moved rows still open the setting', async ({ page }) => {
  await setup(page);
  await page.goto(appPath('/admin/lumen#lumen-signin-methods'));
  await expect(page).toHaveURL(matchesAppPath('/admin/general#local-login'));
  await expectHighlighted(page, 'local-login');
});

test('the setup guide is a checklist in Overview with buttons to each setting', async ({
  page,
}) => {
  await setup(page);
  await page.goto(appPath('/setup?guide=1'));
  await expect(page).toHaveURL(matchesAppPath('/admin#setup-checklist'));
  const checklist = page.locator('#setup-checklist');
  await expect(checklist).toBeVisible();
  await expect(checklist.locator('li')).toHaveCount(5);
  const notifications = checklist.getByRole('link', {
    name: /Configure notification channels/,
  });
  await expect(notifications).toHaveAttribute(
    'href',
    `${mount}/admin/notifications#notifications-channels`
  );
  await notifications.click();
  await expect(page).toHaveURL(
    matchesAppPath('/admin/notifications#notifications-channels')
  );
  await expectHighlighted(page, 'notifications-channels');
});

test('the setup checklist recognizes non-email notification agents', async ({
  page,
}) => {
  await setup(page, { enabledNotificationAgent: 'telegram' });
  await page.goto(appPath('/admin'));

  await expect(
    page
      .locator('#setup-checklist li')
      .filter({ hasText: 'Configure notification channels' })
  ).toHaveAttribute('data-done', 'true');
});

test('members opening the setup guide go home', async ({ page }) => {
  await setup(page, { currentUser: MEMBER });
  await page.goto(appPath('/setup?guide=1'));
  await expect(page).toHaveURL(matchesAppPath('/'));
});

test('a settings edit survives the screen crossing the phone width', async ({
  page,
}) => {
  test.skip(
    (page.viewportSize()?.width ?? 0) < 700,
    'starts wide, then narrows'
  );
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace(
      /^.*\/api\/v1/,
      ''
    );
    if (path === '/auth/me')
      return route.fulfill({ json: { id: 1, permissions: 2 } });
    const settings: Record<string, unknown> = {
      '/settings/metadatas': { tv: 'tmdb', anime: 'tmdb' },
      '/settings/metadatas/music': {
        maxConcurrentRequests: 2,
        maxRequestsPerSecond: 10,
      },
      '/settings/metadatas/books': { allowedLanguages: [] },
    };
    if (path in settings) return route.fulfill({ json: settings[path] });
    return route.fulfill({ json: {} });
  });
  await page.goto(`${mount}/admin/metadata`);
  await openPhoneSections(page);
  const requests = page.getByLabel('Maximum Requests per Second');
  await requests.fill('25');
  const wide = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.setViewportSize(wide);
  await expect(requests).toHaveValue('25');
});
