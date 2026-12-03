import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { openPhoneSections } from './phoneSections';
import { testAppPath } from './testAppPath';

// What an invited member (per-kind request permissions only, no admin tools) meets: their
// own requests first, no admin links, plain words, a way back from a one-tap request, and
// sheets they can pull down.
const REQUEST_MOVIE = 262144;
const REQUEST_TV = 524288;
const AUTO_APPROVE_MOVIE = 256;
const REQUEST_VIEW = 16384;
const PENDING_MEMBER = REQUEST_MOVIE | REQUEST_TV;
const AUTO_MEMBER = REQUEST_MOVIE | REQUEST_TV | AUTO_APPROVE_MOVIE;

const paged = (results: unknown[]) => ({
  page: 1,
  totalPages: 1,
  totalResults: results.length,
  results,
});
const movie = {
  id: 55,
  title: 'Member Movie',
  overview: 'A film for the household.',
  releaseDate: '2024-03-01',
  runtime: 100,
  genres: [],
  credits: { cast: [], crew: [] },
  voteAverage: 7.1,
  voteCount: 20,
};

async function member(page: Page, permissions: number) {
  const calls = { created: 0, deleted: [] as string[] };
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname
      .replace(/^\/lumen(?=\/)/, '')
      .slice(7);
    if (path === '/lumen/configuration') return route.fulfill({ json: {} });
    if (path === '/auth/me')
      return route.fulfill({
        json: { id: 7, displayName: 'Household', permissions },
      });
    if (path === '/settings/public')
      return route.fulfill({
        json: {
          mediaServerType: 1,
          enabledMediaCategories: { movie: true, tv: true, music: true },
          trackRequestsEnabled: true,
        },
      });
    if (path === '/user/7/settings/main') return route.fulfill({ json: {} });
    if (path === '/movie/55') return route.fulfill({ json: movie });
    if (path === '/request' && request.method() === 'POST') {
      calls.created += 1;
      return route.fulfill({
        status: 201,
        json: {
          id: 901,
          status: permissions & AUTO_APPROVE_MOVIE ? 2 : 1,
        },
      });
    }
    if (path.startsWith('/request/') && request.method() === 'DELETE') {
      calls.deleted.push(path);
      return route.fulfill({ status: 204, body: '' });
    }
    if (path === '/request' || path === '/request/status')
      return route.fulfill({
        json: { pageInfo: { pages: 1, results: 0 }, results: [] },
      });
    if (
      path.startsWith('/genres/') ||
      path.startsWith('/service/') ||
      path.startsWith('/discover/genreslider') ||
      path === '/settings/discover'
    )
      return route.fulfill({ json: [] });
    return route.fulfill({ json: paged([]) });
  });
  return calls;
}

async function capture(page: Page, info: TestInfo, name: string) {
  const directory = process.env.LUMEN_MEMBER_SHOTS;
  if (!directory || !['desktop', 'iphone'].includes(info.project.name)) return;
  await page.screenshot({
    path: `${directory}/${name}-${info.project.name}.png`,
    fullPage: false,
    animations: 'disabled',
  });
}

const phone = (page: Page) => (page.viewportSize()?.width ?? 0) < 760;

test('Requests opens on the member’s own active requests', async ({
  page,
}, info) => {
  // seeing other people’s requests is not a reason to open on them
  await member(page, PENDING_MEMBER | REQUEST_VIEW);
  await page.goto(testAppPath('/requests'));
  await expect(page.locator('.seg button[aria-pressed="true"]')).toHaveText(
    /Active/
  );
  await capture(page, info, 'requests');
});

test('the You page shows no admin links and the phone tab says You', async ({
  page,
}, info) => {
  await member(page, PENDING_MEMBER);
  await page.goto(testAppPath('/me'));
  await openPhoneSections(page);
  await expect(page.getByText('Full SeerrNG', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/lumen-config\.json/)).toHaveCount(0);
  if (phone(page))
    await expect(
      page.locator('nav.tabbar').getByRole('link', { name: 'You' })
    ).toBeVisible();
  await capture(page, info, 'you');

  await page.goto(testAppPath('/no-such-page'));
  await expect(page.getByText('Nothing here')).toBeVisible();
  await expect(page.getByText('open full SeerrNG')).toHaveCount(0);
});

test('an admin page tells a member it is for admins', async ({
  page,
}, info) => {
  await member(page, PENDING_MEMBER);
  await page.goto(testAppPath('/admin/users'));
  await expect(
    page.getByRole('heading', { name: 'This page is for admins' })
  ).toBeVisible();
  await expect(page).toHaveURL(/\/admin\/users$/);
  await expect(page.getByText('open full SeerrNG')).toHaveCount(0);
  await capture(page, info, 'admin-page');
  await page
    .getByTestId('admin-only')
    .getByRole('link', { name: 'Back to Discover' })
    .click();
  await expect(page).not.toHaveURL(/\/admin/);
});

test('a member’s movie request can be undone for a few seconds', async ({
  page,
}, info) => {
  const calls = await member(page, PENDING_MEMBER);
  await page.goto(testAppPath('/movie/55'));
  await page
    .getByRole('button', { name: 'Request', exact: true })
    .filter({ visible: true })
    .first()
    .click();
  const toast = page.locator('.toast.show');
  await expect(toast).toContainText('Requested Member Movie');
  const undo = toast.getByRole('button', { name: 'Undo' });
  await expect(undo).toBeVisible();
  await capture(page, info, 'undo-toast');
  await undo.click();
  await expect(toast).toContainText('Request cancelled.');
  expect(calls.created).toBe(1);
  expect(calls.deleted).toEqual(['/request/901']);
});

test('with automatic approval a member confirms before the download starts', async ({
  page,
}) => {
  const calls = await member(page, AUTO_MEMBER);
  await page.goto(testAppPath('/movie/55'));
  await page
    .getByRole('button', { name: 'Request', exact: true })
    .filter({ visible: true })
    .first()
    .click();
  const sheet = page.getByRole('alertdialog', {
    name: 'Request Member Movie?',
  });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('It starts downloading right away.');
  expect(calls.created).toBe(0);
  await sheet.getByRole('button', { name: 'Request', exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.locator('.toast.show')).toContainText(
    'Requested Member Movie'
  );
  // nothing to undo: the download has started
  await expect(
    page.locator('.toast.show').getByRole('button', { name: 'Undo' })
  ).toHaveCount(0);
  expect(calls.created).toBe(1);
});

async function openConfirmSheet(page: Page) {
  await page.goto(testAppPath('/movie/55'));
  await page
    .getByRole('button', { name: 'Request', exact: true })
    .filter({ visible: true })
    .first()
    .click();
  const sheet = page.getByRole('alertdialog', {
    name: 'Request Member Movie?',
  });
  await expect(sheet).toBeVisible();
  // let the rise animation finish so the sheet sits at the bottom
  await page.waitForTimeout(450);
  return sheet;
}

async function pullHandle(page: Page, distance: number, steps = 8) {
  const grab = page.locator('.sheet .grab');
  const box = await grab.boundingBox();
  if (!box) throw new Error('no grab handle');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= steps; step++) {
    await page.mouse.move(x, y + (distance * step) / steps);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
}

test('a bottom sheet closes when pulled down and springs back from a short pull', async ({
  page,
}) => {
  const calls = await member(page, AUTO_MEMBER);
  const sheet = await openConfirmSheet(page);
  if (!phone(page)) {
    // tablets and desktops show a centred dialog: nothing to pull, Escape closes it
    await expect(page.locator('.sheet .grab')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    return;
  }
  await pullHandle(page, 40, 12);
  await page.waitForTimeout(300);
  await expect(sheet).toBeVisible();
  await expect
    .poll(() => sheet.evaluate((el) => (el as HTMLElement).style.transform))
    .toBe('');

  await pullHandle(page, 180);
  await expect(sheet).toHaveCount(0);
  expect(calls.created).toBe(0);

  // the header can be pulled too
  const again = await openConfirmSheet(page);
  const header = again.locator('header');
  const box = (await header.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 10);
  await page.mouse.down();
  for (let step = 1; step <= 8; step++)
    await page.mouse.move(box.x + 20, box.y + 10 + step * 20);
  await page.mouse.up();
  await expect(again).toHaveCount(0);
});

test('pulling a sheet down still closes it with reduced motion', async ({
  page,
}) => {
  test.skip(
    (page.viewportSize()?.width ?? 0) >= 760,
    'centred dialogs are not pulled'
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await member(page, AUTO_MEMBER);
  const sheet = await openConfirmSheet(page);
  await pullHandle(page, 60, 15);
  // no following the finger: the sheet does not move while pulled
  await expect(sheet).toBeVisible();
  await pullHandle(page, 180);
  await expect(sheet).toHaveCount(0);
});

test('music pages hide requests from a member without music access', async ({
  page,
}, info) => {
  await member(page, PENDING_MEMBER);
  await page.goto(testAppPath('/music'));
  // without music access the Music page is the plain account notice
  await expect(
    page.getByText('This isn’t available on your account. Ask your admin.')
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Import Playlist' })).toHaveCount(
    0
  );
  await expect(page.getByRole('link', { name: 'Collector Picks' })).toHaveCount(
    0
  );
  await expect(
    page.getByText('Request an album and it lands in your music library.')
  ).toHaveCount(0);
  await capture(page, info, 'music-no-access');

  await page.goto(testAppPath('/me'));
  await openPhoneSections(page);
  await expect(page.getByText('When you press Play')).toHaveCount(0);

  await page.goto(testAppPath('/requests'));
  await expect(page.locator('.seg button[aria-pressed="true"]')).toHaveText(
    /Active/
  );
  await expect(
    page.getByRole('link', { name: 'Open Track Requests' })
  ).toHaveCount(0);
});
