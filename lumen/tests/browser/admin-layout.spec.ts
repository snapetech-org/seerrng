import { expect, test, type Page } from '@playwright/test';
import { openPhoneSections } from './phoneSections';

const mount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
const appPath = (path: string) => `${mount}${path}`;

const ALL_TEN_SECTIONS = [
  'Overview & setup',
  'People & access',
  'Requests & categories',
  'Media servers & players',
  'Apps & services',
  'Downloads & indexers',
  'Discovery & metadata',
  'Member experience',
  'Notifications',
  'System',
] as const;

async function setupAdminFixtures(
  page: Page,
  { permissions = 2 }: { permissions?: number } = {}
) {
  let serviceProbeCalls = 0;
  let mainSettings = {
    applicationTitle: 'SeerrNG',
    applicationUrl: 'https://seerr.example.com',
    enabledMediaCategories: { movie: true, tv: true },
    defaultEnabledMediaCategories: { movie: true, tv: true },
    ageGate: {
      defaultRestricted: false,
      maxMovieCertification: 'PG-13',
      maxTvCertification: 'TV-14',
      certificationCountry: 'US',
    },
    includeAdult: false,
    enable4k: true,
    partialRequestsEnabled: true,
    enableSpecialEpisodes: false,
    trackEpisodeAvailability: false,
    tvSeasonWatchGateEnabled: false,
    personMovieBulkRequestsEnabled: false,
    streamingRequestPolicy: {
      enabled: false,
      condition: 'available',
      action: 'reject',
      rejectionMessage: '',
      allowUserOverride: false,
    },
    defaultQuotas: {
      movie: { quotaLimit: 5, quotaDays: 7 },
      tv: { quotaLimit: 3, quotaDays: 7 },
    },
    defaultPermissions: 32,
  };
  let swipeSettings = {
    enabled: false,
    aiProvider: 'openai',
    aiModel: 'llama3.2',
    aiBaseUrl: 'http://localhost:11434/v1',
    aiEffort: 'low',
    aiApiKeyConfigured: true,
  };
  let recognitionSettings = {
    enabled: true,
    localOcr: true,
    visionProvider: 'openai',
    visionModel: 'gpt-4o-mini',
    visionBaseUrl: 'https://vision.example.test/v1',
    visionApiKeyConfigured: true,
    externalConsent: true,
    maxImageBytes: 6 * 1024 * 1024,
  };

  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const pathname = new URL(req.url()).pathname
      .replace(/^\/lumen(?=\/)/, '')
      .replace(/^\/api\/v1/, '');

    if (pathname === '/auth/me') {
      return route.fulfill({
        json: { id: 1, displayName: 'Admin', permissions, userType: 2 },
      });
    }
    if (pathname === '/settings/public') {
      return route.fulfill({
        json: {
          initialized: true,
          mediaServerType: 1,
          enabledMediaCategories: mainSettings.enabledMediaCategories,
          enable4k: mainSettings.enable4k,
          partialRequestsEnabled: mainSettings.partialRequestsEnabled,
        },
      });
    }
    if (pathname === '/status') {
      return route.fulfill({
        json: { version: '2.0.0', updateAvailable: false },
      });
    }
    if (pathname === '/settings/main') {
      if (req.method() === 'POST') {
        const patch = req.postDataJSON();
        mainSettings = { ...mainSettings, ...patch };
      }
      return route.fulfill({ json: mainSettings });
    }
    if (pathname === '/settings/swipe') {
      if (req.method() === 'PUT') {
        swipeSettings = { ...swipeSettings, ...req.postDataJSON() };
      }
      return route.fulfill({ json: swipeSettings });
    }
    if (pathname === '/settings/recognition') {
      if (req.method() === 'PUT') {
        recognitionSettings = { ...recognitionSettings, ...req.postDataJSON() };
      }
      return route.fulfill({ json: recognitionSettings });
    }
    if (pathname === '/resolve/capabilities') {
      return route.fulfill({ json: { localOcr: true } });
    }
    if (pathname === '/integrations/discovery/configuration') {
      return route.fulfill({
        json: { trakt: {}, anilist: {}, simkl: {}, mdblist: {} },
      });
    }
    if (pathname === '/integrations/discovery/mappings/packs') {
      return route.fulfill({ json: { packs: [] } });
    }
    if (pathname === '/regions' || pathname === '/languages') {
      return route.fulfill({ json: [] });
    }
    if (pathname === '/genres/movie' || pathname === '/genres/tv') {
      return route.fulfill({ json: [] });
    }
    if (pathname === '/settings/logs') {
      serviceProbeCalls++;
      return route.fulfill({
        json: {
          results: [
            {
              timestamp: '2026-12-02T12:00:00.000Z',
              level: 'error',
              label: 'Radarr',
              message:
                'Request failed for https://admin:secret123@radarr.internal:7878/api?apikey=xyz',
            },
          ],
        },
      });
    }
    if (pathname === '/settings/plex') {
      serviceProbeCalls++;
      return route.fulfill({
        json: {
          ip: 'plex.internal',
          port: 32400,
          libraries: [{ id: '1', name: 'Movies', enabled: true }],
        },
      });
    }
    if (pathname === '/settings/radarr') {
      serviceProbeCalls++;
      return route.fulfill({
        json: [
          {
            id: 1,
            name: 'Radarr HD',
            hostname: 'radarr.internal',
            apiKey: '[REDACTED]',
          },
        ],
      });
    }
    if (pathname === '/settings/download-clients') {
      serviceProbeCalls++;
      return route.fulfill({
        json: { pollIntervalSeconds: 15, clients: [{ id: 1, enabled: true }] },
      });
    }
    if (pathname === '/settings/download-clients/status') {
      serviceProbeCalls++;
      return route.fulfill({
        json: { clients: [{ clientId: 1, ok: false }] },
      });
    }
    if (pathname === '/settings/prowlarr/coverage') {
      serviceProbeCalls++;
      return route.fulfill({
        json: { configured: true, enabledSearchableIndexers: 4 },
      });
    }
    if (
      /^\/settings\/(sonarr|lidarr|aurral|readarr|lazylibrarian|mylar|kapowarr|backissue|whisparr|sportarr)$/.test(
        pathname
      )
    ) {
      serviceProbeCalls++;
      return route.fulfill({ json: [] });
    }
    if (
      /^\/settings\/(jellystat|navidrome|audiobookshelf|kavita)$/.test(pathname)
    ) {
      serviceProbeCalls++;
      return route.fulfill({ json: null });
    }
    if (pathname.startsWith('/settings/')) {
      serviceProbeCalls++;
      return route.fulfill({ json: { enabled: false, results: [] } });
    }
    return route.fulfill({ json: { results: [] } });
  });

  return {
    getServiceProbeCalls: () => serviceProbeCalls,
  };
}

test('Administration 10-section rail, Overview & setup, and redacted logs render cleanly on desktop and mobile', async ({
  page,
}) => {
  await setupAdminFixtures(page);
  await page.goto(appPath('/admin'));

  await expect(
    page.getByRole('heading', { name: 'Overview & setup' })
  ).toBeVisible();
  // the setup guide is the checklist on Overview (settings round 6)
  await expect(
    page.locator('#setup-checklist').getByRole('heading', {
      name: 'Setup Guide',
      exact: true,
    })
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Service status' })
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Recent problems' })
  ).toBeVisible();

  const width = page.viewportSize()!.width;
  if (width >= 900) {
    const rail = page.getByRole('navigation', {
      name: 'Administration sections',
    });
    await expect(rail).toBeVisible();
    for (const label of ALL_TEN_SECTIONS) {
      await expect(rail.getByRole('link', { name: label })).toBeVisible();
    }
  } else {
    const summary = page.locator('.admin-phone-summary');
    await expect(summary).toBeVisible();
    await summary.click();
    const phoneNav = page.locator('.admin-phone-list');
    await expect(phoneNav).toBeVisible();
    await expect(
      phoneNav.getByRole('link', { name: 'Apps & services' })
    ).toBeVisible();
  }

  // Recent problems sanitizes URLs & credentials in log previews
  const problemsSection = page.locator('#recent-problems');
  await expect(problemsSection).toContainText('[url]');
  await expect(problemsSection).not.toContainText('secret123');
  await expect(problemsSection).not.toContainText('radarr.internal');

  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(width);
});

test('Apps & services service cards display lazy live status without exposing secrets', async ({
  page,
}) => {
  await setupAdminFixtures(page);
  await page.goto(appPath('/admin/section/apps'));

  await expect(
    page.getByRole('heading', { name: 'Apps & services' })
  ).toBeVisible();

  const radarrCard = page
    .locator('.service-card', { hasText: 'Radarr' })
    .first();
  await expect(radarrCard).toBeVisible();
  await expect(radarrCard).toContainText('Connected');
  await expect(radarrCard).toContainText('1 server configured');
  await expect(radarrCard).not.toContainText('radarr.internal');
  await expect(radarrCard).not.toContainText('[REDACTED]');
  await expect(
    radarrCard.getByRole('link', { name: 'Open Radarr' })
  ).toHaveAttribute('href', /\/admin\/radarr#services-radarr$/);
});

test('non-administrators never trigger admin service status probes', async ({
  page,
}) => {
  const tracker = await setupAdminFixtures(page, { permissions: 32 });
  await page.goto(appPath('/admin/section/apps'));
  await expect(
    page.getByRole('heading', { name: 'This page is for admins' })
  ).toBeVisible();
  expect(tracker.getServiceProbeCalls()).toBe(0);
});

test('canonical topics link instead of duplicating controls', async ({
  page,
}) => {
  await setupAdminFixtures(page);

  // Age rating canonical page vs Categories & Discovery links
  // pointer rows became one "Related:" line (settings round 6)
  await page.goto(appPath('/admin/categories'));
  await openPhoneSections(page);
  await expect(
    page
      .locator('.setting-related')
      .getByRole('link', { name: 'Age Rating', exact: true })
  ).toHaveAttribute('href', /\/admin\/age-rating#age-gate$/);
  await expect(page.getByRole('button', { name: 'Save Age Gate' })).toHaveCount(
    0
  );
  // the old anchor opens the setting where it lives now
  await page.goto(appPath('/admin/categories#age-gate'));
  await expect(page).toHaveURL(/\/admin\/age-rating#age-gate$/);

  await page.goto(appPath('/admin/age-rating'));
  await expect(page.getByRole('heading', { name: 'Age Rating' })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Save Age Gate' })
  ).toBeVisible();
  await expect(
    page.getByRole('checkbox', {
      name: 'Include Adult Content in TMDB Search and Discovery',
    })
  ).toBeVisible();

  // Request rules vs Discovery & Request limits canonical separation
  await page.goto(appPath('/admin/discovery'));
  await openPhoneSections(page);
  await expect(
    page
      .locator('.setting-related')
      .getByRole('link', { name: 'Streaming Request Policy' })
  ).toHaveAttribute('href', /\/admin\/requests#streaming-request-policy$/);
  await expect(
    page.getByRole('button', { name: 'Save Streaming Request Policy' })
  ).toHaveCount(0);

  await page.goto(appPath('/admin/requests'));
  await expect(page.locator('#enable4k')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Save Streaming Request Policy' })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Save Default Quota' })
  ).toHaveCount(0);
  await expect(
    page
      .locator('#streaming-request-policy .setting-related')
      .getByRole('link', { name: 'Request limits', exact: true })
  ).toHaveAttribute('href', /\/admin\/request-limits#default-request-quotas$/);

  await page.goto(appPath('/admin/request-limits'));
  await expect(
    page.getByRole('button', { name: 'Save Default Quota' })
  ).toBeVisible();

  // AI provider canonical separation
  await page.goto(appPath('/admin/ai'));
  await expect(
    page.getByRole('heading', { name: 'AI Provider', exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Save Discovery AI' })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Save Vision AI' })
  ).toBeVisible();
});
