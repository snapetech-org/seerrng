import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test('administrators can toggle transport reminders while HTTP mode is selected', async ({
  page,
}) => {
  const login = await page.request.post('/api/v1/auth/local', {
    data: { email: 'admin@seerr.dev', password: 'test1234' },
  });
  expect(login.status()).toBe(200);
  await page.goto('/settings/network');
  await expect(
    page.getByLabel('Show HTTP and self-signed TLS warnings on login', {
      exact: true,
    })
  ).toBeVisible();
  await expect(page.getByLabel('Built-in HTTPS mode')).toHaveValue('disabled');
});

test('hides recurring transport warnings without hiding login blockers', async ({
  page,
}) => {
  const tlsStatus = {
    mode: 'disabled',
    httpPort: 5055,
    httpsPort: null,
    httpAuthAllowed: true,
    redirectsHttpToHttps: false,
    hosts: [],
    caDownloadAvailable: false,
    configuredMode: 'disabled',
    configuredHttpsPort: null,
    configuredHttpAuthAllowed: true,
    configuredRedirectsHttpToHttps: false,
    showProvidedCertificateNotice: true,
    showLoginTransportWarning: false,
    environmentOverrides: [],
    pendingRestart: false,
    setupRequired: false,
  };
  let currentStatus = tlsStatus;
  await page.route('**/api/v1/status/tls**', (route) =>
    route.fulfill({ json: currentStatus })
  );
  await page.goto('/login');
  await expect(
    page.getByText('Insecure HTTP sign-in is enabled', { exact: true })
  ).toHaveCount(0);

  currentStatus = {
    ...tlsStatus,
    mode: 'self-signed',
    configuredMode: 'self-signed',
    httpAuthAllowed: false,
    configuredHttpAuthAllowed: false,
  };
  await page.reload();
  await expect(
    page.getByText('Trust the SeerrNG local CA before signing in', {
      exact: true,
    })
  ).toHaveCount(0);

  currentStatus = {
    ...currentStatus,
    mode: 'disabled',
    configuredMode: 'disabled',
    httpAuthAllowed: false,
    configuredHttpAuthAllowed: false,
  };
  await page.reload();
  await expect(
    page.getByText('HTTPS is required for browser sign-in', { exact: true })
  ).toBeVisible();
});
