import { expect, test, type Page } from '@playwright/test';
import { suggestFixtures } from './searchFixtures';
import { testAppPath } from './testAppPath';

const special = (id: number, title: string, date: string) => ({
  id,
  mediaType: 'movie',
  title,
  releaseDate: date,
  posterPath: null,
  genreIds: [35],
  matchScore: 80,
});
const SPECIALS = [
  special(2000001, 'Nate Bargatze: Hello World', '2023-01-31'),
  special(
    2000002,
    'Nate Bargatze: The Greatest Average American',
    '2021-04-27'
  ),
  special(2000003, 'Nate Bargatze: The Tennessee Kid', '2019-01-29'),
];
const NATE = {
  id: 1000001,
  mediaType: 'person',
  name: 'Nate Bargatze',
  knownFor: [],
  matchScore: 70,
};
const NATE_FILM = {
  id: 4000001,
  mediaType: 'movie',
  title: 'Nate',
  releaseDate: '2017-05-05',
  matchScore: 50,
};

const ndjson = (events: unknown[]) =>
  events.map((event) => JSON.stringify(event)).join('\n') + '\n';

async function streamFixtures(
  page: Page,
  options: { musicFails?: boolean; streamCalls?: string[] } = {}
) {
  await suggestFixtures(page);
  await page.route('**/api/v1/search/stream**', (route) => {
    const url = new URL(route.request().url());
    options.streamCalls?.push(url.search);
    const query = url.searchParams.get('query') ?? '';
    const standup = query.toLowerCase() === 'nate standup';
    return route.fulfill({
      status: 200,
      contentType: 'application/x-ndjson',
      body: ndjson([
        {
          type: 'intent',
          query,
          intent: standup
            ? {
                kind: 'person-works',
                entity: 'nate',
                format: 'standup',
                label: 'Stand-up specials',
                sections: [
                  'movie',
                  'tv',
                  'person',
                  'collection',
                  'album',
                  'artist',
                  'author',
                ],
                matched: ['standup'],
              }
            : {
                kind: 'title',
                entity: query,
                sections: ['movie', 'tv', 'person'],
                matched: [],
              },
        },
        {
          type: 'results',
          group: 'video',
          page: 1,
          totalPages: 1,
          totalResults: 5,
          results: [...SPECIALS, NATE_FILM, NATE],
          ...(standup && {
            topResult: {
              kind: 'person',
              reason: 'intent',
              label: 'Stand-up specials',
              item: NATE,
              works: SPECIALS,
            },
          }),
        },
        options.musicFails
          ? {
              type: 'error',
              group: 'music',
              status: 504,
              message: 'Music did not answer in time.',
            }
          : {
              type: 'results',
              group: 'music',
              page: 1,
              totalPages: 1,
              totalResults: 0,
              results: [],
            },
        {
          type: 'done',
          totalPages: 1,
          partial: !!options.musicFails,
          failedSources: options.musicFails ? ['Music'] : [],
          elapsedMs: 420,
        },
      ]),
    });
  });
}

test('"nate standup" shows Nate Bargatze with his specials as the top result', async ({
  page,
}, info) => {
  const streamCalls: string[] = [];
  await streamFixtures(page, { streamCalls });
  await page.goto(testAppPath('/search?q=nate%20standup'));
  const top = page.getByRole('region', { name: 'Top result' });
  await expect(top).toBeVisible();
  await expect(top.getByText('Nate Bargatze', { exact: true })).toBeVisible();
  await expect(
    top.getByRole('heading', { name: 'Stand-up specials' })
  ).toBeVisible();
  await expect(
    top.getByRole('link', { name: /Hello World/ }).first()
  ).toBeVisible();
  // specials in the card are not repeated in the Movies section below
  const movies = page.locator('section', {
    has: page.getByRole('heading', { name: 'Movies', exact: true }),
  });
  await expect(
    movies.getByRole('link', { name: /^Nate/ }).first()
  ).toBeVisible();
  await expect(movies.getByRole('link', { name: /Hello World/ })).toHaveCount(
    0
  );
  // the works row scrolls inside the card, never the page
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1
    )
  ).toBe(true);
  expect(streamCalls[0]).toContain('groups=');
  expect(streamCalls[0]).not.toContain('books');
  await page.screenshot({
    path: info.outputPath('search-top-result.png'),
    fullPage: false,
  });
  await top
    .getByRole('link', { name: /Nate Bargatze/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/person\/1000001$/);
});

test('a source that does not answer gets one quiet note with Retry', async ({
  page,
}, info) => {
  const streamCalls: string[] = [];
  await streamFixtures(page, { musicFails: true, streamCalls });
  await page.goto(testAppPath('/search?q=nate%20standup'));
  await expect(page.getByRole('region', { name: 'Top result' })).toBeVisible();
  const note = page.getByText(/didn.t answer \(Music\)/);
  await expect(note).toBeVisible();
  await expect(page.getByText(/Couldn.t load some search results/)).toHaveCount(
    0
  );
  await note.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: info.outputPath('search-partial.png'),
    fullPage: false,
  });
  const before = streamCalls.length;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect.poll(() => streamCalls.length).toBeGreaterThan(before);
});

test('the Search page box suggests while typing', async ({ page }, info) => {
  await streamFixtures(page);
  await page.goto(testAppPath('/search'));
  const box = page.locator(
    (page.viewportSize()?.width ?? 0) >= 1040 ? '#tq' : '#sq'
  );
  await box.click();
  await box.pressSequentially('nate st', { delay: 20 });
  const list = page.getByRole('listbox', { name: 'Search suggestions' });
  await expect(list).toBeVisible();
  await expect(
    list.getByRole('option', { name: /Nate Bargatze stand-up specials/ })
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath('search-suggest.png'),
    fullPage: false,
  });
  await list
    .getByRole('option', { name: /Nate Bargatze stand-up specials/ })
    .click();
  await expect(page).toHaveURL(/q=Nate\+Bargatze\+stand-up\+specials/);
});
