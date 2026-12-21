import { expect, test, type Page } from '@playwright/test';
import { openMainNavigation } from './mainNavigation';
import { openPhoneSections } from './phoneSections';

const mount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
const appPath = (path: string) => `${mount}${path}`;
// phones fold settings groups and swap the sidebar for a tab bar (phoneSections.ts)
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 700;

interface DirectoryUserFixture {
  id: number;
  displayName: string;
  email: string;
  permissions: number;
  createdAt: string;
  requestCount: number;
  userType: number;
}

async function setupExperienceFixtures(
  page: Page,
  {
    currentUser = {
      id: 1,
      displayName: 'Admin',
      permissions: 2,
      userType: 2,
    },
    users = [
      {
        id: 1,
        displayName: 'Admin',
        email: 'admin@example.com',
        permissions: 2,
        createdAt: '2025-01-10T00:00:00Z',
        requestCount: 12,
        userType: 2,
      },
      {
        id: 2,
        displayName: 'Alex',
        email: 'alex@example.com',
        permissions: 32,
        createdAt: new Date().toISOString(),
        requestCount: 4,
        userType: 2,
      },
      {
        id: 3,
        displayName: 'Sam',
        email: 'sam@example.com',
        permissions: 32,
        createdAt: '2024-06-01T00:00:00Z',
        requestCount: 1,
        userType: 2,
      },
    ],
    initialConfig = {},
    initialExperience = { profiles: [], defaultProfileId: '', assignments: {} },
  }: {
    currentUser?: {
      id: number;
      displayName: string;
      permissions: number;
      userType: number;
    };
    users?: DirectoryUserFixture[];
    initialConfig?: Record<string, unknown>;
    initialExperience?: {
      profiles: Record<string, unknown>[];
      defaultProfileId: string;
      assignments: Record<
        string,
        { profileId: string; overrides?: Record<string, unknown> }
      >;
    };
  } = {}
) {
  let savedConfig: Record<string, unknown> = structuredClone(initialConfig);
  let savedExperience = structuredClone(initialExperience);
  let experienceVersion = 1;
  const memberBlockedRequests: string[] = [];

  await page.route('https://**/*', (route) => route.abort());

  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: savedConfig })
  );
  // the standalone build checks and writes lumen-config.json at /lumen/config;
  // the embedded build uses /api/v1/lumen/config (handled below)
  await page.route('**/lumen/config', (route) => {
    const req = route.request();
    if (req.method() === 'PUT') {
      savedConfig = JSON.parse(req.postData() || '{}') as Record<
        string,
        unknown
      >;
      return route.fulfill({ json: { saved: true } });
    }
    return route.fulfill({ json: { canSave: true, folder: 'ok' } });
  });

  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname
      .replace(/^\/lumen/, '')
      .replace(/^\/api\/v1/, '');

    if (pathname === '/lumen/configuration') {
      return route.fulfill({ json: savedConfig });
    }
    if (pathname === '/lumen/config') {
      if (req.method() === 'GET') {
        return route.fulfill({ json: { canSave: true, folder: 'ok' } });
      }
      if (req.method() === 'PUT') {
        savedConfig = JSON.parse(req.postData() || '{}') as Record<
          string,
          unknown
        >;
        return route.fulfill({ json: { saved: true } });
      }
    }
    if (pathname === '/lumen/experience') {
      if ((currentUser.permissions & 2) === 0) {
        memberBlockedRequests.push(req.method() + ' ' + pathname);
        return route.fulfill({ status: 403, json: { error: 'Forbidden' } });
      }
      if (req.method() === 'PUT') {
        if (req.headers()['if-match'] !== `"${experienceVersion}"`) {
          return route.fulfill({
            status: 412,
            json: {
              message:
                'Experience settings changed. Reload them before saving.',
            },
          });
        }
        savedExperience = JSON.parse(req.postData() || '{}');
        experienceVersion += 1;
      }
      return route.fulfill({
        headers: { ETag: `"${experienceVersion}"` },
        json: savedExperience,
      });
    }
    if (pathname === '/lumen/experience/me') {
      const isAdmin = (currentUser.permissions & 2) !== 0;
      if (isAdmin) {
        return route.fulfill({
          json: {
            configured: savedExperience.profiles.length > 0,
            source: 'template',
            templateId: 'full',
            profileId: null,
            profileName: 'Full',
          },
        });
      }
      if (!savedExperience.profiles.length) {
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
      const assignment = savedExperience.assignments[String(currentUser.id)];
      const profile =
        (assignment &&
          savedExperience.profiles.find(
            (p) => p.id === assignment.profileId
          )) ||
        savedExperience.profiles.find(
          (p) => p.id === savedExperience.defaultProfileId
        ) ||
        savedExperience.profiles[0];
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

    if (pathname === '/auth/me') return route.fulfill({ json: currentUser });
    // Swipe offers a deck, so only the experience profile decides whether the
    // menu shows it
    if (pathname === '/swipe/status')
      return route.fulfill({ json: { enabled: true, mediaTypes: ['movie'] } });
    if (pathname === '/settings/public') {
      return route.fulfill({
        json: {
          initialized: true,
          enable4k: true,
          movie4kEnabled: true,
          series4kEnabled: true,
          swipeEnabled: true,
          partialRequestsEnabled: true,
          booksEnabled: true,
          audiobookEnabled: true,
          ebookEnabled: true,
          enabledMediaCategories: {
            movie: true,
            tv: true,
            ebook: true,
            audiobook: true,
            music: true,
          },
        },
      });
    }
    if (/^\/user\/\d+$/.test(pathname)) {
      const found = users.find((u) => `/user/${u.id}` === pathname);
      return found
        ? route.fulfill({ json: found })
        : route.fulfill({ status: 404, json: { message: 'Not found' } });
    }
    if (pathname === '/settings/main') {
      return route.fulfill({
        json: {
          // request movies + series, auto-approve them, auto-request (the live default)
          defaultPermissions: 9175808,
          applicationTitle: 'SeerrNG',
          enable4k: true,
          partialRequestsEnabled: true,
        },
      });
    }
    if (pathname === '/user') {
      const q = (url.searchParams.get('q') || '').toLowerCase();
      const filtered = q
        ? users.filter((u) => u.displayName.toLowerCase().includes(q))
        : users;
      return route.fulfill({
        json: {
          pageInfo: { pages: 1, results: filtered.length },
          results: filtered,
        },
      });
    }
    if (/^\/user\/\d+\/settings\/main$/.test(pathname)) {
      return route.fulfill({
        json: {
          locale: 'en',
          enabledMediaCategories: {
            movie: true,
            tv: true,
            ebook: true,
            audiobook: true,
            music: true,
          },
        },
      });
    }
    if (/^\/user\/\d+\/quota$/.test(pathname)) {
      return route.fulfill({
        json: {
          movie: { used: 1, limit: 5, remaining: 4 },
          tv: { used: 0, limit: 5, remaining: 5 },
          book: { used: 0, limit: 5, remaining: 5 },
        },
      });
    }
    if (pathname === '/discover/trending') {
      return route.fulfill({
        json: {
          page: 1,
          totalPages: 1,
          totalResults: 1,
          results: [
            {
              id: 603,
              mediaType: 'movie',
              title: 'The Matrix',
              releaseDate: '1999-03-31',
              voteAverage: 8.7,
              voteCount: 25000,
              posterPath: null,
              backdropPath: null,
            },
          ],
        },
      });
    }
    if (pathname === '/discover/movies') {
      return route.fulfill({
        json: {
          page: 1,
          totalPages: 1,
          totalResults: 1,
          results: [
            {
              id: 603,
              mediaType: 'movie',
              title: 'The Matrix',
              releaseDate: '1999-03-31',
              voteAverage: 8.7,
              voteCount: 25000,
              posterPath: null,
            },
          ],
        },
      });
    }
    if (pathname === '/discover/tv') {
      return route.fulfill({
        json: {
          page: 1,
          totalPages: 1,
          totalResults: 1,
          results: [
            {
              id: 1396,
              mediaType: 'tv',
              name: 'Breaking Bad',
              firstAirDate: '2008-01-20',
              voteAverage: 9.5,
              voteCount: 15000,
              posterPath: null,
            },
          ],
        },
      });
    }
    if (pathname === '/tv/1396') {
      return route.fulfill({
        json: {
          id: 1396,
          name: 'Breaking Bad',
          firstAirDate: '2008-01-20',
          seasons: [
            {
              seasonNumber: 1,
              name: 'Season 1',
              episodeCount: 7,
              airDate: '2008-01-20',
            },
            {
              seasonNumber: 2,
              name: 'Season 2',
              episodeCount: 13,
              airDate: '2009-03-08',
            },
          ],
        },
      });
    }
    if (pathname === '/service/radarr' || pathname === '/service/sonarr') {
      return route.fulfill({
        json: [{ id: 1, name: 'Default Server', isDefault: true }],
      });
    }
    if (pathname.startsWith('/genres/') || pathname.startsWith('/discover/')) {
      return route.fulfill({
        json: { page: 1, totalPages: 1, totalResults: 0, results: [] },
      });
    }
    return route.fulfill({ json: {} });
  });

  return {
    getSavedConfig: () => savedConfig,
    getSavedExperience: () => savedExperience,
    getMemberBlockedRequests: () => memberBlockedRequests,
  };
}

test('admin creates a profile from Simple template, edits areas, saves, preview-switches, and deletes with reassignment', async ({
  page,
}) => {
  const { getSavedConfig, getSavedExperience } = await setupExperienceFixtures(
    page,
    {
      initialConfig: {
        youPage: { hideSections: ['play'] },
      },
    }
  );

  await page.goto(appPath('/admin/lumen'));
  await openPhoneSections(page);

  await expect(
    page.getByRole('heading', { name: 'Experience profiles' })
  ).toBeVisible();
  await expect(page.getByText('Default for everyone')).toBeVisible();

  // Duplicate built-in Simple template via "Use as starting point"
  const simpleTemplate = page
    .locator('.exp-template-card')
    // by its name: the Kids template's description mentions Simple's menu
    .filter({
      has: page.getByRole('heading', { name: 'Simple', exact: true }),
    });
  await simpleTemplate
    .getByRole('button', { name: 'Use as starting point' })
    .click();

  const dialog = page.getByRole('alertdialog', { name: 'Create profile' });
  await dialog.getByLabel('Profile name').fill('Kids');
  await dialog.getByRole('button', { name: 'Create profile' }).click();

  // Editor should open grouped by the 5 areas
  await expect(page.getByRole('tab', { name: 'Menu' })).toBeVisible();
  await page.getByRole('tab', { name: 'Requesting' }).click();
  await expect(page.getByText('Season and episode picker')).toBeVisible();

  await page
    .getByRole('button', { name: 'Back to experience profiles' })
    .click();
  await expect(
    page.locator('.exp-profile-card').filter({ hasText: 'Kids' })
  ).toBeVisible();

  // Save for everyone and verify migrated `experience` payload lives on server, not lumen-config.json
  await page.getByRole('button', { name: 'Save for everyone' }).click();
  await expect(
    page.getByText('Saved. Everyone gets it the next time they open Lumen.')
  ).toBeVisible();
  const saved = getSavedConfig() as {
    experience?: unknown;
    youPage?: unknown;
  };
  const savedExp = getSavedExperience() as {
    profiles: { id: string; name: string }[];
    defaultProfileId: string;
  };
  expect(saved.youPage).toBeUndefined();
  expect(saved.experience).toBeUndefined();
  expect(savedExp.profiles.some((p) => p.name === 'Kids')).toBe(true);

  // Preview as Kids -> sticky banner appears, Swipe hidden, Exit restores Admin
  // the profile's preview, not the built-in Kids template's
  await page
    .locator('.exp-profile-card')
    .filter({ hasText: 'Kids' })
    .getByRole('button', { name: 'Preview as Kids' })
    .click();
  await expect(page).toHaveURL(/\/$/);
  const banner = page.getByRole('region', {
    name: 'Experience preview controls',
  });
  await expect(banner.getByText('Previewing as Kids')).toBeVisible();
  await expect(
    banner.getByRole('link', { name: 'Member experience' })
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Swipe' })).toHaveCount(0);

  await banner.getByRole('button', { name: 'Exit' }).click();
  await expect(banner).toHaveCount(0);

  // Deleting a profile that has assigned users prompts where to move them first
  await page.goto(appPath('/admin/lumen'));
  await openPhoneSections(page);
  const standardCard = page
    .locator('.exp-profile-card')
    .filter({ hasText: 'Standard' });
  await standardCard.getByRole('button', { name: 'Delete' }).click();
  const deleteDialog = page.getByRole('alertdialog', {
    name: 'Delete Standard?',
  });
  await expect(deleteDialog.getByLabel('Move people to')).toBeVisible();
  await deleteDialog
    .getByLabel('Move people to')
    .selectOption({ label: 'Kids' });
  await deleteDialog.getByRole('button', { name: 'Delete' }).click();
  await expect(
    page.locator('.exp-profile-card').filter({ hasText: 'Kids' })
  ).toBeVisible();
});

test('users page supports per-person profile select, Customise overrides, bulk assign, and joined-this-month selection', async ({
  page,
}) => {
  const { getSavedExperience } = await setupExperienceFixtures(page, {
    initialExperience: {
      profiles: [
        {
          id: 'standard',
          name: 'Standard',
          basedOn: 'standard',
          features: {
            menu: {
              discover: true,
              search: true,
              movies: true,
              series: true,
              books: true,
              audiobooks: true,
              music: true,
              podcasts: true,
              comics: true,
              magazines: true,
              games: true,
              software: true,
              patches: true,
              sports: true,
              adult: true,
              bookRecommendations: true,
              collectorPicks: true,
              share: true,
              requests: true,
              following: true,
              downloads: true,
              indexerSearch: true,
              issues: true,
              blocklist: true,
              watchlist: true,
              myMedia: true,
              swipe: true,
              watchSessions: true,
              recordings: true,
              calendar: true,
              comingSoon: true,
              providers: true,
              you: true,
            },
            discover: {
              rows: {
                hero: true,
                newOnPlex: true,
                trendingMovies: true,
                popularSeries: true,
                audiobooks: true,
                books: true,
                comingSoon: true,
                genres: true,
              },
              configuredShelves: true,
              bookShelves: true,
              ratingsPopover: true,
            },
            requesting: {
              serverQualityPicker: true,
              seasonPicker: true,
              narratorChoice: true,
              quickRequest: true,
              quickRequestOptions: true,
            },
            youPage: {
              hidePage: false,
              sections: {
                appearance: true,
                play: true,
                requesting: true,
                discoverRows: true,
                importLists: true,
                requestLimits: true,
                libraryTools: true,
                more: true,
              },
            },
          },
          settings: { hidden: [], defaults: {} },
        },
        {
          id: 'kids',
          name: 'Kids',
          basedOn: 'simple',
          features: {
            menu: {
              discover: true,
              search: true,
              movies: true,
              series: true,
              books: true,
              audiobooks: true,
              music: true,
              podcasts: true,
              comics: true,
              magazines: true,
              games: false,
              software: false,
              patches: false,
              sports: true,
              adult: false,
              bookRecommendations: false,
              collectorPicks: false,
              share: false,
              requests: true,
              following: false,
              downloads: true,
              indexerSearch: true,
              issues: true,
              blocklist: true,
              watchlist: true,
              myMedia: true,
              swipe: false,
              watchSessions: false,
              recordings: true,
              calendar: false,
              comingSoon: false,
              providers: false,
              you: true,
            },
            discover: {
              rows: {
                hero: true,
                newOnPlex: true,
                trendingMovies: true,
                popularSeries: true,
                audiobooks: true,
                books: true,
                comingSoon: false,
                genres: true,
              },
              configuredShelves: true,
              bookShelves: true,
              ratingsPopover: false,
            },
            requesting: {
              serverQualityPicker: false,
              seasonPicker: false,
              narratorChoice: false,
              quickRequest: true,
              quickRequestOptions: false,
            },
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
          settings: {
            hidden: ['you-discover-rows'],
            defaults: { narratorChoice: false, wholeSeriesDefault: true },
          },
        },
      ],
      defaultProfileId: 'standard',
      assignments: {},
    },
  });

  await page.goto(appPath('/admin/users'));

  // Per-person Customise override on Alex
  const alexRow = page.locator('.user-row').filter({ hasText: 'Alex' });
  if (isPhone(page)) {
    // On phones (<700px), bulk tools fold behind a collapsed section and per-user profile controls live in Manage.
    await expect(
      alexRow.getByRole('button', { name: 'Customise' })
    ).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: 'Joined this month' })
    ).not.toBeVisible();
    await alexRow.getByRole('link', { name: /Manage/ }).click();
    const manageRow = page.locator('.user-row').filter({ hasText: 'Alex' });
    await manageRow.getByRole('button', { name: 'Customise' }).click();
    const swipeGroup = manageRow.getByRole('group', { name: 'Swipe' });
    await swipeGroup.getByRole('button', { name: 'Hidden' }).click();
    await expect(manageRow.getByText('Standard + 1 change')).toBeVisible();

    await manageRow.getByRole('button', { name: 'Clear changes' }).click();
    await expect(manageRow.getByText('Standard + 1 change')).toHaveCount(0);

    await page.getByRole('link', { name: 'All Users' }).click();
    await page
      .locator('summary', { hasText: 'Change profiles for several people' })
      .click();
  } else {
    await alexRow.getByRole('button', { name: 'Customise' }).click();
    const swipeGroup = alexRow.getByRole('group', { name: 'Swipe' });
    await swipeGroup.getByRole('button', { name: 'Hidden' }).click();
    await expect(alexRow.getByText('Standard + 1 change')).toBeVisible();

    await alexRow.getByRole('button', { name: 'Clear changes' }).click();
    await expect(alexRow.getByText('Standard + 1 change')).toHaveCount(0);
  }

  // Quick-select Joined this month -> ticks Alex only, then Set profile… -> Kids
  await page.getByRole('button', { name: 'Joined this month' }).click();
  await expect(page.getByLabel('Select Alex')).toBeChecked();
  await expect(page.getByLabel('Select Sam')).not.toBeChecked();

  await page.getByRole('button', { name: /Set profile/ }).click();
  const modal = page.getByRole('alertdialog', {
    name: 'Assign experience profile',
  });
  await modal.getByLabel('Profile').selectOption('kids');
  await modal.getByRole('button', { name: 'Set 1 person to Kids' }).click();

  const saved = getSavedExperience() as {
    assignments: Record<string, { profileId: string }>;
  };
  expect(saved.assignments['2']?.profileId).toBe('kids');
});

test('non-admin member on Simple profile sees gated UI and filtered search while Admin still sees Full', async ({
  page,
}) => {
  const simpleExperience = {
    profiles: [
      {
        id: 'kids',
        name: 'Kids',
        basedOn: 'simple',
        features: {
          menu: {
            discover: true,
            search: true,
            movies: true,
            series: true,
            books: true,
            audiobooks: true,
            music: true,
            podcasts: true,
            comics: true,
            magazines: true,
            games: false,
            software: false,
            patches: false,
            sports: true,
            adult: true,
            bookRecommendations: false,
            collectorPicks: false,
            share: false,
            requests: true,
            following: false,
            downloads: true,
            indexerSearch: true,
            issues: true,
            blocklist: true,
            watchlist: true,
            myMedia: true,
            swipe: false,
            watchSessions: false,
            recordings: true,
            calendar: false,
            comingSoon: false,
            providers: false,
            you: true,
          },
          discover: {
            rows: {
              hero: true,
              newOnPlex: true,
              trendingMovies: true,
              popularSeries: true,
              audiobooks: true,
              books: true,
              comingSoon: false,
              genres: true,
            },
            configuredShelves: true,
            bookShelves: true,
            ratingsPopover: false,
          },
          requesting: {
            serverQualityPicker: false,
            seasonPicker: false,
            narratorChoice: false,
            quickRequest: true,
            quickRequestOptions: false,
          },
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
        settings: {
          hidden: ['you-discover-rows', 'you-narrator-choice'],
          defaults: { wholeSeriesDefault: true, narratorChoice: false },
        },
      },
    ],
    defaultProfileId: 'kids',
    assignments: {},
  };

  // Member sees gated You page, filtered Settings search, and disabled ratings/season picker
  const { getMemberBlockedRequests } = await setupExperienceFixtures(page, {
    currentUser: {
      id: 2,
      displayName: 'Alex',
      permissions: 32,
      userType: 2,
    },
    initialExperience: simpleExperience,
  });

  await page.goto(appPath('/'));
  await expect(page.getByRole('link', { name: 'Swipe' })).toHaveCount(0);
  await expect(
    page.getByRole('link', { name: 'Release Calendar' })
  ).toHaveCount(0);
  await expect(page.locator('.rating-badge')).toHaveCount(0);

  await page.goto(appPath('/me'));
  await openPhoneSections(page);
  await expect(
    page.getByRole('heading', { name: 'Request limits' })
  ).toBeVisible();
  await expect(page.locator('#library-tools')).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Library', exact: true })
  ).toHaveCount(0);
  expect(getMemberBlockedRequests()).toEqual([]);

  const searchBox = page.getByRole('searchbox', { name: 'Search Settings' });
  await searchBox.fill('narrator');
  await expect(page.getByRole('option', { name: /Narrator/i })).toHaveCount(0);

  await page.goto(appPath('/tv/1396'));
  await expect(
    page.getByRole('button', { name: 'Request Episodes' })
  ).toHaveCount(0);
});

test('administrator account still sees Full experience when default profile is Simple', async ({
  page,
}) => {
  const simpleExperience = {
    profiles: [
      {
        id: 'kids',
        name: 'Kids',
        basedOn: 'simple',
        features: {
          menu: {
            discover: true,
            search: true,
            movies: true,
            series: true,
            books: true,
            audiobooks: true,
            music: true,
            podcasts: true,
            comics: true,
            magazines: true,
            games: false,
            software: false,
            patches: false,
            sports: true,
            adult: true,
            bookRecommendations: false,
            collectorPicks: false,
            share: false,
            requests: true,
            following: false,
            downloads: true,
            indexerSearch: true,
            issues: true,
            blocklist: true,
            watchlist: true,
            myMedia: true,
            swipe: false,
            watchSessions: false,
            recordings: true,
            calendar: false,
            comingSoon: false,
            providers: false,
            you: true,
          },
          discover: {
            rows: {
              hero: true,
              newOnPlex: true,
              trendingMovies: true,
              popularSeries: true,
              audiobooks: true,
              books: true,
              comingSoon: false,
              genres: true,
            },
            configuredShelves: true,
            bookShelves: true,
            ratingsPopover: false,
          },
          requesting: {
            serverQualityPicker: false,
            seasonPicker: false,
            narratorChoice: false,
            quickRequest: true,
            quickRequestOptions: false,
          },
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
        settings: {
          hidden: ['you-discover-rows', 'you-narrator-choice'],
          defaults: { wholeSeriesDefault: true, narratorChoice: false },
        },
      },
    ],
    defaultProfileId: 'kids',
    assignments: {},
  };

  await setupExperienceFixtures(page, {
    currentUser: {
      id: 1,
      displayName: 'Admin',
      permissions: 2,
      userType: 2,
    },
    initialExperience: simpleExperience,
  });
  await page.goto(appPath('/me'));
  if (isPhone(page)) {
    await openPhoneSections(page);
  }
  await expect(page.locator('#library-tools')).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Library', exact: true })
  ).toHaveCount(0);
  // phones and tablets open the main navigation from the More tab
  const nav = await openMainNavigation(page);
  await expect(
    nav.getByRole('link', { name: 'Swipe', exact: true })
  ).toBeVisible();
  await expect(
    nav.getByRole('link', { name: 'Administration', exact: true })
  ).toBeVisible();
});

test('member permission links are underlined', async ({ page }) => {
  await setupExperienceFixtures(page, {
    currentUser: { id: 1, displayName: 'Admin', permissions: 2, userType: 2 },
    initialExperience: {
      profiles: [],
      defaultProfileId: 'standard',
      assignments: {},
    },
  });
  await page.goto(appPath('/admin/lumen'));
  await openPhoneSections(page);
  const link = page.locator('.exp-split-note a').first();
  await expect(link).toBeVisible();
  await expect(link).toHaveCSS('text-decoration-line', 'underline');
});

test('preview is the member view: no Administration or Download Inbox, Exit returns to the page you were on', async ({
  page,
}) => {
  await setupExperienceFixtures(page, {
    currentUser: { id: 1, displayName: 'Admin', permissions: 2, userType: 2 },
    initialExperience: {
      profiles: [],
      defaultProfileId: 'standard',
      assignments: {},
    },
  });

  // a section with one page opens that page, with settings search on it
  await page.goto(appPath('/admin/section/experience'));
  await expect(page).toHaveURL(/\/admin\/lumen$/);

  // phones and tablets keep the main navigation behind the More menu
  const compact = (page.viewportSize()?.width ?? 0) < 1040;
  const closeMenu = async () => {
    if (!compact) return;
    await page.keyboard.press('Escape');
    await expect(
      page.locator('#mobile-primary-navigation[data-mobile-open="true"]')
    ).toHaveCount(0);
  };
  // the admin sees the Download Inbox before previewing
  const adminNav = await openMainNavigation(page);
  await expect(
    adminNav.getByRole('link', { name: 'Download Inbox' })
  ).toBeVisible();
  await closeMenu();

  if ((page.viewportSize()?.width ?? 0) < 900) {
    // narrow screens keep settings search in the Sections drawer
    const drawer = page.locator('.admin-phone-drawer');
    await drawer.locator('summary').click();
    await expect(
      drawer.locator('.admin-phone-search').getByRole('searchbox')
    ).toBeVisible();
    await drawer.locator('summary').click();
  } else {
    await expect(
      page.locator('.admin-search-bar').getByRole('searchbox')
    ).toBeVisible();
  }

  await openPhoneSections(page);
  let finishPermissionLookup: () => void;
  const permissionLookup = new Promise<void>((resolve) => {
    finishPermissionLookup = resolve;
  });
  await page.route('**/api/v1/settings/main', async (route) => {
    await permissionLookup;
    await route.fulfill({ json: { defaultPermissions: 262144 | 524288 } });
  });
  await page
    .getByRole('button', { name: 'Preview as Standard' })
    .first()
    .click();
  await expect(page).toHaveURL(/\/$/);
  const banner = page.getByRole('region', {
    name: 'Experience preview controls',
  });
  await expect(
    banner.getByText('Previewing as Standard (default member permissions)')
  ).toBeVisible();
  // default members (Request Movies/Series, no Manage Downloads, not admin)
  const memberNav = await openMainNavigation(page);
  await expect(
    memberNav.getByRole('link', { name: 'Download Inbox' })
  ).toHaveCount(0);
  // only the banner's own way back; the member menu has no Administration
  await expect(
    banner.getByRole('link', { name: 'Administration', exact: true })
  ).toHaveCount(1);
  await expect(
    page.getByRole('link', { name: 'Administration', exact: true })
  ).toHaveCount(1);
  finishPermissionLookup!();

  await closeMenu();
  // Restoring a preview still blocks writes through the administrator session.
  await page.goto(appPath('/me'));
  await expect(banner.getByText('Read-only preview')).toBeVisible();
  let logoutRequests = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('/auth/logout')) {
      logoutRequests += 1;
    }
  });
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByText('Couldn’t sign out. Try again.')).toBeVisible();
  expect(logoutRequests).toBe(0);
  await expect(banner).toBeVisible();

  await banner.getByRole('button', { name: 'Exit' }).click();
  await expect(banner).toHaveCount(0);
  await expect(page).toHaveURL(/\/admin\/lumen$/);
});

test('preview identity and exit stay clear of the detail bar after scrolling and rotation', async ({
  page,
}) => {
  await setupExperienceFixtures(page, {
    currentUser: { id: 1, displayName: 'Admin', permissions: 2, userType: 2 },
    initialExperience: {
      profiles: [],
      defaultProfileId: 'standard',
      assignments: {},
    },
  });
  await page.goto(appPath('/admin/lumen'));
  await openPhoneSections(page);
  await page
    .getByRole('button', { name: 'Preview as Standard' })
    .first()
    .click();
  await expect(page).toHaveURL(/\/$/);
  // A full series page, long enough to scroll beneath the preview banner.
  await page.route('**/api/v1/tv/1396/**', (route) =>
    route.fulfill({ json: { results: [] } })
  );
  await page.route('**/api/v1/tv/1396', (route) =>
    route.fulfill({
      json: {
        id: 1396,
        name: 'Fixture Series',
        overview: 'A series overview. '.repeat(40),
        firstAirDate: '2023-01-01',
        genres: [{ id: 18, name: 'Drama' }],
        status: 'Returning Series',
        numberOfSeasons: 2,
        seasons: [
          { id: 1, seasonNumber: 1, name: 'Season 1', episodeCount: 8 },
          { id: 2, seasonNumber: 2, name: 'Season 2', episodeCount: 8 },
        ],
        networks: [{ id: 3, name: 'Fixture Network' }],
        createdBy: [],
        mediaInfo: {},
        credits: { cast: [], crew: [] },
        keywords: [],
      },
    })
  );
  await page.goto(appPath('/tv/1396'));
  const banner = page.getByRole('region', {
    name: 'Experience preview controls',
  });
  const exit = banner.getByRole('button', { name: 'Exit' });
  await expect(banner).toContainText('Previewing as Standard');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Fixture Series' })
  ).toBeVisible();
  for (const width of [390, 320, 834]) {
    await page.setViewportSize({ width, height: 500 });
    for (const offset of [0, 600]) {
      await page.evaluate(
        (top) => window.scrollTo({ top, behavior: 'instant' }),
        offset
      );
      await expect(page.locator('.dbar .dback')).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(() => {
            const banner = document
              .querySelector('.exp-preview-banner')!
              .getBoundingClientRect();
            const bar = document
              .querySelector('.dbar')!
              .getBoundingClientRect();
            const button = document
              .querySelector('.dbar .dback')!
              .getBoundingClientRect();
            return (
              bar.top >= banner.bottom &&
              button.top >= bar.top &&
              button.bottom <= bar.bottom
            );
          })
        )
        .toBe(true);
    }
    await expect(exit).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
  }
  // The bar turns solid once the poster reaches it, below the banner rather than the viewport top.
  if (test.info().project.name !== 'desktop') {
    await page.setViewportSize({ width: 390, height: 500 });
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    const reached = await page.evaluate(() => {
      const poster = document.querySelector('.dtop .dposter')!;
      const bar = document.querySelector('.dbar')!.getBoundingClientRect();
      window.scrollTo({
        top:
          window.scrollY +
          poster.getBoundingClientRect().top -
          (bar.bottom - 10),
        behavior: 'instant',
      });
      return {
        poster: poster.getBoundingClientRect().top,
        bar: document.querySelector('.dbar')!.getBoundingClientRect().bottom,
      };
    });
    // Under the bar, but lower than the viewport-top threshold used outside preview.
    expect(reached.poster).toBeGreaterThan(56);
    expect(reached.poster).toBeLessThan(reached.bar);
    await expect(page.locator('.dbar')).toHaveAttribute('data-solid', 'true');
  }
  await exit.click();
  await expect(banner).toHaveCount(0);
  await expect(page.locator('html')).not.toHaveAttribute(
    'style',
    /--preview-height/
  );
});
