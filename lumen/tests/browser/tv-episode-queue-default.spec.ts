import type { TestInfo } from '@playwright/test';
import { expect, test } from '@playwright/test';

const mount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';

// request managers see the setting by name; members see what it does, only when it is on
for (const [count, permissions, expected] of [
  [0, 16, 'Episode Queue: off'],
  [1, 16, 'Episode Queue: 1 episode'],
  [4, 16, 'Episode Queue: 4 episodes'],
  [0, 0, null],
  [1, 0, 'Gets the next episode as you watch'],
  [4, 0, 'Gets the next 4 episodes as you watch'],
] as const) {
  test(`TV detail shows the signed-in user's Episode Queue default (${count}, permissions ${permissions})`, async ({
    page,
  }, testInfo: TestInfo) => {
    const paths: string[] = [];
    await page.route('https://**/*', (route) => route.abort());
    await page.route('**/lumen-config.json', (route) =>
      route.fulfill({ json: {} })
    );
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname
        .replace(/^\/lumen(?=\/)/, '')
        .slice('/api/v1'.length);
      paths.push(path);
      if (path === '/auth/me')
        return route.fulfill({
          json: { id: 17, displayName: 'Reader', permissions },
        });
      if (path === '/settings/public')
        return route.fulfill({ json: { initialized: true } });
      if (path === '/user/17/settings/main')
        return route.fulfill({ json: { locale: 'en' } });
      if (path === '/user/17/settings/episode-queue')
        return route.fulfill({
          json: {
            status: count ? 'approved' : 'off',
            defaultEpisodeCount: count,
          },
        });
      if (path === '/tv/42')
        return route.fulfill({
          json: {
            id: 42,
            name: 'Fixture Series',
            genres: [],
            seasons: [],
            mediaInfo: { status: 3, requests: [] },
            credits: { cast: [], crew: [] },
          },
        });
      return route.fulfill({ json: { results: [] } });
    });

    await page.goto(`${mount}/tv/42`);
    const wide = (page.viewportSize()?.width ?? 0) >= 1040;
    if (expected && wide && expected.startsWith('Episode Queue')) {
      // wide pages leave the managers' queue chip to Manage
      await expect(page.getByText('Fixture Series').first()).toBeVisible();
      await expect(page.getByText(expected, { exact: true })).toHaveCount(0);
    } else if (expected) {
      // phones list the managers' queue default under More actions
      // phones list the managers' queue default in the More actions sheet;
      // tablets show those actions in place
      await expect(page.getByText('Fixture Series').first()).toBeVisible();
      const more = page.getByRole('button', { name: 'More actions' });
      if (expected.startsWith('Episode Queue') && (await more.count())) {
        await more.click();
        await expect(
          page.getByRole('dialog').getByText(expected, { exact: true })
        ).toBeVisible();
      } else
        await expect(page.getByText(expected, { exact: true })).toBeVisible();
    } else {
      await expect(page.getByText('Fixture Series').first()).toBeVisible();
      await expect(page.getByText(/Episode Queue|as you watch/)).toHaveCount(0);
    }
    if (count === 4 && ['desktop', 'iphone'].includes(testInfo.project.name)) {
      await page.screenshot({
        path: testInfo.outputPath('tv-episode-queue-default.png'),
        fullPage: true,
      });
    }
    expect(paths).toContain('/user/17/settings/episode-queue');
  });
}

test('TV detail does not request Episode Queue settings when signed out', async ({
  page,
}) => {
  const paths: string[] = [];
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname
      .replace(/^\/lumen(?=\/)/, '')
      .slice('/api/v1'.length);
    paths.push(path);
    if (path === '/auth/me') return route.fulfill({ json: null });
    if (path === '/settings/public')
      return route.fulfill({ json: { initialized: true } });
    if (path === '/tv/42')
      return route.fulfill({
        json: {
          id: 42,
          name: 'Fixture Series',
          genres: [],
          seasons: [],
          mediaInfo: { status: 3, requests: [] },
          credits: { cast: [], crew: [] },
        },
      });
    return route.fulfill({ json: { results: [] } });
  });

  await page.goto(`${mount}/tv/42`);
  await expect(page.getByText(/Episode Queue:/)).toHaveCount(0);
  expect(paths.some((path) => path.includes('/settings/episode-queue'))).toBe(
    false
  );
});
