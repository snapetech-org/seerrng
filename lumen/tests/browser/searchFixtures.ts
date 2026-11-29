import type { Page } from '@playwright/test';

const paged = (results: unknown[]) => ({
  page: 1,
  totalPages: 1,
  totalResults: results.length,
  results,
});

const NATE = {
  mediaType: 'person',
  id: 1000001,
  title: 'Nate Bargatze',
  subtitle: 'Nate Bargatze: Hello World',
  owned: false,
};
const SPECIAL = {
  mediaType: 'movie',
  id: 2000001,
  title: 'Nate Bargatze: Hello World',
  year: '2023',
  owned: true,
};

/** A signed-in viewer, the suggestion endpoint and empty answers for everything else. */
export async function suggestFixtures(page: Page, asked: string[] = []) {
  await page.route('**/lumen-config.json', (r) => r.fulfill({ json: {} }));
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice('/api/v1'.length);
    if (path === '/auth/me')
      return route.fulfill({
        json: { id: 1, displayName: 'Viewer', permissions: 2 },
      });
    if (path === '/settings/public')
      return route.fulfill({
        json: { applicationTitle: 'SeerrNG', booksEnabled: false },
      });
    if (path === '/search/suggest') {
      const q = url.searchParams.get('q') ?? '';
      asked.push(q);
      const lower = q.toLowerCase();
      const known = lower.startsWith('nate') || lower === 'bergatze';
      return route.fulfill({
        json: {
          query: q,
          queries: [
            ...(lower === 'bergatze'
              ? [{ text: 'bargatze', kind: 'correction' }]
              : []),
            ...(known
              ? [{ text: 'Nate Bargatze stand-up specials', kind: 'intent' }]
              : []),
          ],
          people: known ? [NATE] : [],
          titles: known ? [SPECIAL] : [],
          ...(lower === 'bergatze' && { didYouMean: 'bargatze' }),
          elapsedMs: 3,
        },
      });
    }
    if (path === '/person/1000001')
      return route.fulfill({
        json: { id: 1000001, name: 'Nate Bargatze', biography: 'Comedian.' },
      });
    return route.fulfill({ json: paged([]) });
  });
}
