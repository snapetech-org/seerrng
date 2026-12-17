import { expect, test } from '@playwright/test';
import { testAppPath } from './testAppPath';

if (process.env.LUMEN_PLEX_WEBKIT === 'true')
  test.use({ browserName: 'webkit' });

for (const cancelled of [true, false]) {
  test(`${cancelled ? 'closed' : 'approved'} Plex popup during an in-flight poll`, async ({
    page,
    context,
  }, info) => {
    let attempts = 0;
    let releasePoll!: () => void;
    let pollStarted!: () => void;
    const held = new Promise<void>((resolve) => {
      releasePoll = resolve;
    });
    const started = new Promise<void>((resolve) => {
      pollStarted = resolve;
    });
    await context.route('https://app.plex.tv/**', (route) =>
      route.fulfill({ body: 'Fixture Plex sign-in' })
    );
    await page.route('**/lumen-config.json', (route) =>
      route.fulfill({ json: {} })
    );
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/auth/plex')) attempts++;
      return route.fulfill({
        status: path.endsWith('/auth/me') ? 401 : 200,
        json: {},
      });
    });
    await page.route('https://plex.tv/api/v2/pins?strong=true', (route) =>
      route.fulfill({ json: { id: 123, code: 'fixture-code' } })
    );
    await page.route('https://plex.tv/api/v2/pins/123', async (route) => {
      pollStarted();
      await held;
      await route.fulfill({ json: { authToken: 'fixture-token' } });
    });
    await page.goto(testAppPath('/'));
    await expect(
      page.getByRole('button', { name: 'Continue with Plex' })
    ).toBeVisible();
    await page.bringToFront();
    await page.screenshot({ path: info.outputPath('before-plex.png') });
    const popupOpened = page.waitForEvent('popup');
    await page.getByRole('button', { name: 'Continue with Plex' }).click();
    const popup = await popupOpened;
    await started;
    if (cancelled) await popup.close();
    releasePoll();
    await expect(
      page.getByRole('button', { name: 'Continue with Plex' })
    ).toBeEnabled();
    expect(attempts).toBe(cancelled ? 0 : 1);
    if (cancelled)
      await expect(page.getByRole('alert')).toContainText(
        /cancelled|timed out/
      );
    else {
      await expect(page.getByRole('alert')).toHaveCount(0);
      // Browsers may keep a cross-origin popup open after opener is cleared.
      // Successful authentication is the single token-bearing API exchange.
    }
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
      )
      .toBe(true);
    // Closing an emulated-mobile popup can leave its opener in the background.
    await page.bringToFront();
    await page.screenshot({ path: info.outputPath('after-plex.png') });
  });
}

// A Safari tab or an isolated provider page can remain open while the
// opener's WindowProxy already reports closed. Model this independently
// of which browser process the test runner happens to use.
test.describe('detached Plex tab', () => {
  for (const outcome of [
    'approved',
    'cancelled',
    'expired',
    'blocked',
  ] as const) {
    test(`@plex-tab ${outcome} PIN`, async ({ page }, info) => {
      const before = process.env.LUMEN_PLEX_BASELINE === 'true';
      let polls = 0;
      const exchanges: unknown[] = [];
      await page.addInitScript((blocked) => {
        window.open = () => {
          if (blocked) return null;
          const location = { href: '' };
          return {
            location,
            opener: null,
            get closed() {
              return location.href.startsWith('https://app.plex.tv/auth#');
            },
            close() {},
          } as unknown as Window;
        };
      }, outcome === 'blocked');
      await page.route('**/lumen-config.json', (r) => r.fulfill({ json: {} }));
      // Intercept both ends in the same page. WebKit can miss network
      // routes for requests made after opening the tab.
      await page.exposeFunction('recordExchange', (body: string) => {
        exchanges.push(JSON.parse(body));
      });
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.exposeFunction('pollFixturePin', async () => {
        polls++;
        if (polls === 1) await held;
        return outcome === 'expired'
          ? { authToken: 'late', expiresAt: '2001-01-01T00:00:00Z' }
          : outcome === 'approved' && polls === 1
            ? {}
            : { authToken: 'fixture-token' };
      });
      await page.addInitScript(() => {
        const fetchLocal = window.fetch.bind(window);
        window.fetch = async (input, init) => {
          const url = new URL(
            input instanceof Request ? input.url : String(input),
            location.href
          );
          const fixture = window as Window & {
            pollFixturePin: () => Promise<unknown>;
            recordExchange: (body: string) => Promise<void>;
          };
          if (url.origin === location.origin) {
            if (
              url.pathname === '/api/v1/auth/plex' &&
              init?.method === 'POST'
            ) {
              await fixture.recordExchange(String(init.body));
              return Response.json({});
            }
            if (url.pathname.startsWith('/api/v1/')) {
              return Response.json(
                {},
                { status: url.pathname.endsWith('/auth/me') ? 401 : 200 }
              );
            }
            return fetchLocal(input, init);
          }
          if (
            url.href === 'https://plex.tv/api/v2/pins?strong=true' &&
            init?.method === 'POST'
          )
            return Response.json({ id: 123, code: 'fixture-code' });
          if (url.href === 'https://plex.tv/api/v2/pins/123') {
            return Response.json(await fixture.pollFixturePin());
          }
          throw new Error('Unexpected external request');
        };
      });
      await page.goto(testAppPath('/'));
      const login = page.getByRole('button', { name: 'Continue with Plex' });
      await expect(login).toBeVisible();
      await page.screenshot({
        animations: 'disabled',
        path: info.outputPath('login.png'),
      });
      await login.click();
      try {
        if (outcome === 'blocked') {
          await expect(page.getByRole('alert')).toContainText(/blocked/);
          expect(polls).toBe(0);
        } else if (before) {
          await expect(page.getByRole('alert')).toContainText(
            /cancelled or timed out/
          );
          expect(polls).toBe(0);
        } else {
          await expect.poll(() => polls).toBe(1);
          const cancel = page.getByRole('button', {
            name: 'Cancel',
            exact: true,
          });
          await expect(cancel).toBeInViewport();
          await page.screenshot({
            animations: 'disabled',
            path: info.outputPath('waiting.png'),
          });
          if (outcome === 'cancelled') await cancel.click();
          release();
          await expect(login).toBeEnabled({ timeout: 8000 });
          if (outcome === 'approved') {
            expect(polls).toBe(2);
            await expect(page.getByRole('alert')).toHaveCount(0);
          } else
            await expect(page.getByRole('alert')).toContainText(
              /cancelled or timed out/
            );
        }
        expect(exchanges).toEqual(
          !before && outcome === 'approved'
            ? [{ authToken: 'fixture-token' }]
            : []
        );
        await page.screenshot({
          animations: 'disabled',
          path: info.outputPath('result.png'),
        });
      } finally {
        release();
      }
    });
  }
});
