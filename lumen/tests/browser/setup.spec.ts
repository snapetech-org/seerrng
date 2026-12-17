import { expect, test } from '@playwright/test';
import { openPhoneSections } from './phoneSections';

const testApiPath = (url: string) =>
  new URL(url).pathname.replace(/^\/lumen(?=\/)/, '').slice(7);

for (const { administrator, firstRun } of [
  { administrator: true, firstRun: false },
  { administrator: false, firstRun: false },
  { administrator: true, firstRun: true },
]) {
  test(`${firstRun ? 'first-run guided setup steps' : 'setup guide address on a set-up server'} for ${administrator ? 'administrators' : 'members'}`, async ({
    page,
  }) => {
    const mount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
    let enabledMediaCategories = { ebook: true, music: false };
    let downloadSettings = { pollIntervalSeconds: 15, clients: [] };
    const initialized = !firstRun;
    await page.route('**/lumen-config.json', (route) =>
      route.fulfill({ json: {} })
    );
    await page.route('**/api/v1/**', (route) => {
      const path = testApiPath(route.request().url());
      if (path === '/settings/public')
        return route.fulfill({
          json: {
            initialized,
            mediaServerType: 4,
            enabledMediaCategories,
          },
        });
      if (path === '/auth/me')
        return route.fulfill({
          json: { id: 1, permissions: administrator ? 2 : 0 },
        });
      if (path === '/settings/download-clients') {
        if (route.request().method() === 'PUT') {
          expect(administrator).toBe(true);
          expect(route.request().postDataJSON()).toEqual({
            pollIntervalSeconds: 30,
            clients: [],
          });
          downloadSettings = route.request().postDataJSON();
        }
        return route.fulfill({ json: downloadSettings });
      }
      if (path === '/settings/main') {
        if (route.request().method() === 'POST') {
          expect(administrator).toBe(true);
          expect(route.request().postDataJSON()).toEqual({
            enabledMediaCategories: { music: true },
          });
          enabledMediaCategories = { ...enabledMediaCategories, music: true };
        }
        return route.fulfill({
          json: {
            enabledMediaCategories,
            defaultPermissions: 0,
            enable4k: false,
            partialRequestsEnabled: false,
          },
        });
      }
      expect(route.request().method()).toBe('GET');
      if (path === '/settings/prowlarr')
        return route.fulfill({
          json: {
            hostname: '',
            port: 9696,
            baseUrl: '',
            useSsl: false,
            apiKeyConfigured: false,
          },
        });
      if (
        /^\/settings\/(lazylibrarian|mylar|kapowarr|backissue|sportarr|whisparr)$/.test(
          path
        )
      )
        return route.fulfill({ json: [] });
      return route.fulfill({ json: { results: [], totalPages: 1 } });
    });
    if (!firstRun) {
      // On a set-up server the guide is the checklist on Overview (settings
      // round 6): the old address takes administrators there, members home.
      await page.goto(`${mount}/setup?guide=1`);
      if (!administrator) {
        await expect(page).toHaveURL(`${mount}/`);
        await expect(page.getByText('Configure Media Categories')).toHaveCount(
          0
        );
        return;
      }
      await expect(page).toHaveURL(`${mount}/admin#setup-checklist`);
      await expect(page.locator('#setup-checklist')).toBeVisible();
      await expect(page.getByText('Configure Media Categories')).toHaveCount(0);
      await openPhoneSections(page);
      // the index entry opens the checklist too
      await expect(
        page.getByRole('link', { name: 'Open Setup Guide' }).first()
      ).toHaveAttribute('href', `${mount}/admin#setup-checklist`);
      return;
    }

    // The guided steps remain for first-run setup.
    await page.goto(`${mount}/setup`);
    await expect(
      page.getByRole('heading', { name: 'Finish Setup', exact: true })
    ).toBeVisible();
    await expect(page.getByText('Configure Media Categories')).toBeVisible();
    await page.getByText('Configure Request Services', { exact: true }).click();
    const providerPanels = page
      .getByText('Configure Request Services', { exact: true })
      .locator('..')
      .locator(':scope > details > summary');
    await expect(providerPanels.first()).toHaveText(
      'Book and Audiobook Services'
    );
    await expect(providerPanels.nth(1)).toHaveText('LazyLibrarian');
    await page.getByText('Configure Media Categories', { exact: true }).click();
    await page.getByRole('checkbox', { name: 'Music', exact: true }).check();
    await page
      .getByRole('button', { name: 'Save Categories', exact: true })
      .click();
    await expect(providerPanels.nth(2)).toHaveText('Lidarr');
    const serviceGroup = page.getByRole('combobox', { name: 'Service Group' });
    await serviceGroup.selectOption('music');
    await expect(page.getByText('Lidarr', { exact: true })).toBeVisible();
    await expect(page.getByText('Radarr', { exact: true })).toBeHidden();
    await serviceGroup.selectOption('');
    await expect(page.getByText('Radarr', { exact: true })).toBeVisible();
    for (const provider of [
      'LazyLibrarian',
      'Mylar',
      'Kapowarr',
      'BackIssue',
      'Sportarr',
      'Whisparr',
    ]) {
      const panel = page.getByText(provider, { exact: true });
      await panel.click();
      await expect(
        page.getByRole('button', { name: `Add ${provider}`, exact: true })
      ).toBeVisible();
      await panel.click();
    }
    await expect(
      page.getByRole('button', { name: 'Finish Setup' })
    ).toBeVisible();
    await page.getByRole('link', { name: 'Start Guided Setup' }).click();
    await page.getByRole('link', { name: 'Next Step' }).click();
    await expect(page).toHaveURL(`${mount}/setup?step=categories`);
    await page.reload();
    const steps = page.getByRole('navigation', { name: 'Setup steps' });
    await expect(
      steps.getByRole('link', { name: 'Media Categories' })
    ).toHaveAttribute('aria-current', 'step');
    await expect(page.getByText('Configure Request Services')).toBeHidden();
    await page.getByRole('link', { name: 'Previous Step' }).click();
    await expect(
      steps.getByRole('link', { name: 'Media Server Libraries' })
    ).toHaveAttribute('aria-current', 'step');
    await steps.getByRole('link', { name: 'Download Clients' }).click();
    const profile = page.getByRole('combobox', {
      name: 'Download Setup Profile',
    });
    await profile.selectOption('usenet');
    await expect(
      page.getByRole('button', { name: 'Add Torrent Client' })
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'Add Usenet Client' }).click();
    await page.getByText('New Download Client', { exact: true }).click();
    await expect(
      page.getByRole('combobox', { name: 'Client Type' })
    ).toHaveValue('sabnzbd');
    await profile.selectOption('torrent');
    await expect(
      page.getByRole('combobox', { name: 'Client Type' })
    ).toHaveValue('sabnzbd');
    await expect(
      page.getByRole('button', { name: 'Add Usenet Client' })
    ).toHaveCount(0);
    await page.getByRole('button', { name: 'Discard Changes' }).click();
    const refreshInterval = page.getByLabel('Refresh Interval (Seconds)');
    await refreshInterval.fill('25');
    const next = page.getByRole('link', { name: 'Next Step' });
    await expect(next).toBeDisabled();
    await page.getByRole('button', { name: 'Discard Changes' }).click();
    await expect(refreshInterval).toHaveValue('15');
    await expect(next).toBeEnabled();
    await refreshInterval.fill('30');
    await expect(next).toBeDisabled();
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(next).toBeEnabled();
    await next.click();
    await expect(page).toHaveURL(`${mount}/setup?step=indexer`);
    await page.getByRole('link', { name: 'Show All Setup Options' }).click();
    await expect(page.getByText('Configure Request Services')).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Return to Administration' })
    ).toHaveCount(0);
  });
}

test('first-run Plex setup exchanges the PIN and configures a discovered server', async ({
  context,
  page,
}, info) => {
  const mount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
  const connection = { ip: 'plex.example.test', port: 32400, useSsl: true };
  const library = { id: '1', name: 'Films', type: 'movie', enabled: false };
  let signedIn = false;
  let connected = false;
  let initialized = false;
  await context.route('https://app.plex.tv/auth', (route) =>
    route.fulfill({ body: 'Plex authorization fixture' })
  );
  await page.route('https://plex.tv/api/v2/pins**', (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') {
      return route.fulfill({
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': '*',
          'access-control-allow-methods': 'GET, POST',
        },
      });
    }
    expect(request.headers()['x-plex-client-identifier']).toBeTruthy();
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json:
        request.method() === 'POST'
          ? { id: 123, code: 'fixture-pin' }
          : { authToken: 'fixture-plex-token' },
    });
  });
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const path = testApiPath(request.url());
    switch (path) {
      case '/settings/public':
        return route.fulfill({
          json: { initialized, mediaServerType: signedIn ? 1 : 4 },
        });
      case '/settings/main':
        return route.fulfill({
          json: {
            defaultPermissions: 0,
            enable4k: false,
            partialRequestsEnabled: false,
          },
        });
      case '/auth/me':
        return signedIn
          ? route.fulfill({
              json: { id: 1, permissions: 2, displayName: 'Owner' },
            })
          : route.fulfill({ status: 401, json: {} });
      case '/auth/plex':
        expect(request.postDataJSON()).toEqual({
          authToken: 'fixture-plex-token',
        });
        signedIn = true;
        return route.fulfill({ json: { id: 1 } });
      case '/settings/plex/devices/servers':
        return route.fulfill({
          json: [
            {
              name: 'Fixture Plex',
              clientIdentifier: 'fixture-server',
              connection: [
                {
                  address: connection.ip,
                  port: connection.port,
                  protocol: 'https',
                  local: true,
                  status: 200,
                },
              ],
            },
          ],
        });
      case '/settings/plex':
        if (request.method() === 'POST') {
          const body = request.postDataJSON();
          expect(body).toMatchObject(connection);
          Object.assign(connection, body);
          connected = true;
        }
        return route.fulfill({
          json: connected
            ? {
                ...connection,
                webAppUrl: '',
                analyzeOnPlayback: false,
                libraries: [library],
              }
            : { libraries: [] },
        });
      case '/settings/plex/library':
        if (request.method() === 'POST') {
          expect(request.postDataJSON()).toEqual({ enable: '1' });
          library.enabled = true;
        }
        return route.fulfill({ json: [library] });
      case '/settings/download-clients':
        return route.fulfill({
          json: { clients: [{ enabled: true }, { enabled: false }] },
        });
      case '/settings/prowlarr':
        return route.fulfill({
          json: { hostname: 'indexer.example.test', apiKeyConfigured: true },
        });
      case '/settings/initialize':
        expect(connected && library.enabled).toBe(true);
        initialized = true;
        return route.fulfill({ json: { initialized } });
      default:
        return route.fulfill({ json: { results: [], totalPages: 1 } });
    }
  });
  await page.goto(`${mount}/setup`);
  await page.getByRole('combobox', { name: 'Media server' }).selectOption('1');
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('setup-login.png'),
  });
  const popup = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Sign in with Plex' }).click();
  await page.screenshot({
    animations: 'disabled',
    path: info.outputPath('setup-waiting.png'),
  });
  await expect(await popup).toHaveURL(/app\.plex\.tv\/auth.*code=fixture-pin/);
  await page.getByRole('button', { name: 'Discover Plex Servers' }).click();
  await page
    .getByLabel('Discovered Plex Connection')
    .selectOption('fixture-server|0');
  await page.getByRole('button', { name: 'Save Plex Connection' }).click();
  const finish = page.getByRole('button', { name: 'Finish Setup' });
  const films = page.getByRole('checkbox', { name: 'Enable Films' });
  await expect(films).toBeVisible();
  await finish.click();
  await expect(
    page.getByText('Enable at least one media library before finishing setup.')
  ).toBeVisible();
  await films.click();
  await expect(films).toBeChecked();
  await page.getByRole('link', { name: 'Start Guided Setup' }).click();
  await page
    .getByRole('navigation', { name: 'Setup steps' })
    .getByRole('link', { name: 'Review' })
    .click();
  const review = page.locator('section').filter({
    has: page.getByRole('heading', { name: 'Review Setup' }),
  });
  await expect(
    review
      .locator('.set')
      .filter({ hasText: 'Enabled media libraries' })
      .locator('dd')
  ).toContainText('Films');
  await expect(review.getByText('1 enabled', { exact: true })).toBeVisible();
  await expect(review.getByText('Configured', { exact: true })).toBeVisible();
  await finish.click();
  await expect(page).toHaveURL(`${mount}/`);
  expect(initialized).toBe(true);
});

for (const [provider, serverType] of [
  ['Jellyfin', 2],
  ['Emby', 3],
] as const) {
  test(`first-run ${provider} setup confirms the session and requires an enabled library`, async ({
    page,
  }) => {
    const bundled = process.env.LUMEN_TEST_MOUNT === '/lumen';
    let signedIn = false;
    let initialized = false;
    let enabled = false;
    let attempts = 0;
    let booksEnabled = false;
    let radarrReads = 0;
    let radarrServices: Record<string, unknown>[] = [];
    await page.route('**/lumen-config.json', (route) =>
      route.fulfill({ json: {} })
    );
    await page.route('**/api/v1/**', (route) => {
      const path = testApiPath(route.request().url());
      switch (path) {
        case '/settings/public':
          return route.fulfill({
            json: { initialized, mediaServerType: signedIn ? serverType : 4 },
          });
        case '/auth/me':
          return signedIn
            ? route.fulfill({
                json: { id: 1, permissions: 2, displayName: 'Owner' },
              })
            : route.fulfill({ status: 401, json: {} });
        case '/auth/jellyfin':
          expect(route.request().postDataJSON()).toMatchObject({
            hostname: 'media.example',
            serverType,
            useSsl: true,
            urlBase: '/media',
            port: 8096,
          });
          signedIn = true;
          return route.fulfill({ json: { id: 1 } });
        case '/settings/jellyfin':
          return route.fulfill({
            json: { libraries: [{ id: '1', name: 'Films', enabled }] },
          });
        case '/settings/jellyfin/library':
          if (route.request().method() === 'POST') {
            expect(route.request().postDataJSON()).toEqual({ enable: '1' });
            enabled = true;
          }
          return route.fulfill({ json: [{ id: '1', name: 'Films', enabled }] });
        case '/settings/main':
          if (route.request().method() === 'POST') {
            expect(route.request().postDataJSON()).toEqual({
              defaultEnabledMediaCategories: { ebook: true },
            });
            booksEnabled = true;
          }
          return route.fulfill({
            json: {
              enabledMediaCategories: { ebook: true },
              defaultEnabledMediaCategories: { ebook: booksEnabled },
              defaultPermissions: 2,
              enable4k: false,
              partialRequestsEnabled: false,
            },
          });
        case '/settings/radarr/test':
          expect(route.request().postDataJSON()).toMatchObject({
            hostname: 'radarr.internal',
            apiKey: 'fixture-key',
          });
          return route.fulfill({
            json: {
              profiles: [{ id: 2, name: 'HD' }],
              rootFolders: [{ id: 1, path: '/movies' }],
              tags: [],
            },
          });
        case '/settings/radarr':
          if (route.request().method() === 'POST') {
            const body = route.request().postDataJSON();
            expect(body).toMatchObject({
              name: 'Fixture Radarr',
              activeProfileId: 2,
              activeDirectory: '/movies',
            });
            const saved = { ...body, id: 0, apiKey: '[REDACTED]' };
            radarrServices = [saved];
            return route.fulfill({ json: saved });
          }
          radarrReads += 1;
          return route.fulfill({ json: radarrServices });
        case '/settings/download-clients':
          return route.fulfill({
            json: { pollIntervalSeconds: 15, clients: [] },
          });
        case '/settings/prowlarr':
          return route.fulfill({
            json: {
              hostname: '',
              port: 9696,
              baseUrl: '',
              useSsl: false,
              apiKeyConfigured: false,
            },
          });
        case '/settings/initialize':
          attempts += 1;
          initialized = true;
          return route.fulfill({ json: { initialized } });
        default:
          return route.fulfill({ json: { results: [], totalPages: 1 } });
      }
    });
    await page.goto(bundled ? '/lumen/setup' : '/');
    await expect(page).toHaveURL(bundled ? '/lumen/setup' : '/setup');
    await page
      .getByRole('combobox', { name: 'Media server' })
      .selectOption(String(serverType));
    await page.getByLabel('Hostname').fill('media.example');
    await page.getByLabel('Use HTTPS').check();
    await page.getByLabel('URL base').fill('/media');
    await page.getByLabel('Username').fill('owner');
    await page.getByLabel('Email').fill('owner@example.test');
    const signedInUser = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname.endsWith('/api/v1/auth/me') &&
        response.status() === 200
    );
    await page.getByRole('button', { name: 'Connect and Sign In' }).click();
    await signedInUser;
    await expect(
      page.getByRole('heading', { name: 'Finish Setup', exact: true })
    ).toBeVisible();
    const finish = page.getByRole('button', { name: 'Finish Setup' });
    await expect(finish).toBeVisible();
    await finish.click();
    await expect(
      page.getByText(
        'Enable at least one media library before finishing setup.'
      )
    ).toBeVisible();
    expect(attempts).toBe(0);
    const library = page.getByRole('checkbox', { name: 'Enable Films' });
    await page.getByRole('link', { name: 'Start Guided Setup' }).click();
    await page
      .getByRole('navigation', { name: 'Setup steps' })
      .getByRole('link', { name: 'Media Server Libraries' })
      .click();
    await library.click();
    await expect(library).toBeChecked();
    await page
      .getByRole('navigation', { name: 'Setup steps' })
      .getByRole('link', { name: 'Media Categories' })
      .click();
    const defaults = page
      .getByRole('group', { name: 'Available Categories' })
      .last();
    await defaults
      .getByRole('checkbox', { name: 'Books', exact: true })
      .check();
    await page.getByRole('button', { name: 'Save Default Categories' }).click();
    await expect(page.getByText('Default categories saved.')).toBeVisible();
    expect(booksEnabled).toBe(true);
    expect(radarrReads).toBe(0);
    await page
      .getByRole('navigation', { name: 'Setup steps' })
      .getByRole('link', { name: 'Request Services' })
      .click();
    const radarr = page.getByText('Radarr', { exact: true });
    await radarr.click();
    await page.getByRole('button', { name: 'Add Radarr' }).click();
    await page
      .getByLabel('Service Name', { exact: true })
      .fill('Fixture Radarr');
    await radarr.click();
    await radarr.click();
    await expect(page.getByLabel('Service Name', { exact: true })).toHaveValue(
      'Fixture Radarr'
    );
    expect(radarrReads).toBe(1);
    const editor = page
      .getByLabel('Service Name', { exact: true })
      .locator('xpath=ancestor::form');
    await editor
      .getByLabel('Hostname', { exact: true })
      .fill('radarr.internal');
    await page.getByLabel('API Key', { exact: true }).fill('fixture-key');
    await page.getByRole('button', { name: 'Test Radarr' }).click();
    await page
      .getByRole('combobox', { name: 'Quality Profile', exact: true })
      .selectOption('2');
    await page
      .getByRole('combobox', { name: 'Root Folder', exact: true })
      .selectOption('/movies');
    await page.getByRole('button', { name: 'Save Radarr' }).click();
    await expect(
      page.getByRole('button', { name: 'Edit Fixture Radarr' })
    ).toBeVisible();
    await page
      .getByRole('navigation', { name: 'Setup steps' })
      .getByRole('link', { name: 'Download Clients' })
      .click();
    await expect(
      page.getByRole('button', { name: 'Add Torrent Client' })
    ).toBeVisible();
    await page
      .getByRole('navigation', { name: 'Setup steps' })
      .getByRole('link', { name: 'Prowlarr' })
      .click();
    await expect(
      page.getByRole('heading', { name: 'Indexer connection results' })
    ).toBeVisible();
    expect(initialized).toBe(false);
    await page.getByRole('link', { name: 'Show All Setup Options' }).click();
    await page.goto(`${bundled ? '/lumen' : ''}/setup?step=review`);
    const review = page.locator('section').filter({
      has: page.getByRole('heading', { name: 'Review Setup' }),
    });
    await review.getByText('Review Request Services', { exact: true }).click();
    await review.getByText('Radarr', { exact: true }).click();
    await expect(
      review.getByRole('listitem').filter({ hasText: 'Fixture Radarr' })
    ).toBeVisible();
    await finish.click();
    await expect(page).toHaveURL(bundled ? '/lumen/' : '/');
    expect(attempts).toBe(1);
  });
}
