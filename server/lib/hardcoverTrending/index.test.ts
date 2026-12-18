import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import { getRepository } from '@server/datasource';
import { ExternalRequestList } from '@server/entity/ExternalRequestList';
import { User } from '@server/entity/User';
import {
  clearHardcoverTrendingCache,
  getHardcoverAuthorWorks,
  getHardcoverTrendingBooks,
  HARDCOVER_TRENDING_CACHE_TTL_MS,
  HARDCOVER_TRENDING_STALE_TTL_MS,
} from '@server/lib/hardcoverTrending';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { setupTestDb } from '@server/test/db';
import { makeBookshelfBookId } from '@server/utils/bookshelfCatalog';

setupTestDb();

let priorMetadataSettings: ReturnType<typeof getSettings>['metadataSettings'];

beforeEach(() => {
  priorMetadataSettings = { ...getSettings().metadataSettings };
  clearHardcoverTrendingCache();
});

afterEach(async () => {
  mock.restoreAll();
  clearHardcoverTrendingCache();
  await getRepository(ExternalRequestList).clear();
  await getSettings().persistSection(
    'metadataSettings',
    () => priorMetadataSettings
  );
});

const rawBook = (overrides: Record<string, unknown> = {}) => ({
  id: 101,
  title: 'Project Hail Mary',
  slug: 'project-hail-mary',
  cached_contributors: [{ author: { name: 'Andy Weir' } }],
  cached_image: { url: 'https://assets.hardcover.app/covers/101.jpg' },
  release_year: 2021,
  rating: 4.6,
  ratings_count: 15000,
  users_read_count: 2500,
  audio_seconds: 0,
  book_series: [],
  default_physical_edition: {
    isbn_13: '9780593135204',
    language: { code3: 'eng' },
  },
  default_audio_edition: null,
  ...overrides,
});

describe('hardcoverTrending', () => {
  it('queries books_trending then books in order, maps Bookshelf IDs, dedupes, filters language, and filters by audio edition', async () => {
    const secretToken = 'hc-trending-token-abc';
    await getSettings().persistSection('metadataSettings', (current) => ({
      ...current,
      hardcoverToken: secretToken,
      allowedBookLanguages: ['eng'],
    }));

    mock.method(Date, 'now', () => Date.UTC(2026, 11, 1, 12, 0, 0));

    const trendingIds = [103, 104, 101, 102, 105, 106];
    const booksPayload = [
      rawBook({
        id: 101,
        title: 'Project Hail Mary',
        default_physical_edition: {
          isbn_13: '9780593135204',
          language: { code3: 'eng' },
        },
      }),
      // Duplicate ISBN13 should be dropped even with slightly different title.
      rawBook({
        id: 102,
        title: 'Project Hail Mary (Special Edition)',
        default_physical_edition: {
          isbn_13: '978-0-593-13520-4',
          language: { code3: 'eng' },
        },
      }),
      // Distinct book with normalized title+author duplicate following it.
      rawBook({
        id: 103,
        title: 'The Hobbit',
        cached_contributors: [{ author: { name: 'J.R.R. Tolkien' } }],
        release_year: 1951,
        default_physical_edition: {
          isbn_13: '9780547928227',
          language: { code3: 'eng' },
        },
      }),
      rawBook({
        id: 104,
        title: 'the  hobbit!',
        cached_contributors: [{ author: { name: 'J R R Tolkien' } }],
        release_year: 1951,
        default_physical_edition: {
          isbn_13: '9780345339683',
          language: { code3: 'eng' },
        },
      }),
      // Audiobook-capable title should sort ahead in audiobook format mode.
      rawBook({
        id: 105,
        title: 'Listen First',
        cached_contributors: [{ author: { name: 'Audio Author' } }],
        release_year: 2023,
        audio_seconds: 36000,
        default_physical_edition: {
          isbn_13: '9780000000002',
          language: { code3: 'eng' },
        },
        default_audio_edition: {
          id: 905,
          isbn_13: '9780000000019',
          audio_seconds: 36000,
          language: { code3: 'eng' },
        },
      }),
      // Disallowed language should be filtered by allowedBookLanguages.
      rawBook({
        id: 106,
        title: 'Livre Francais',
        cached_contributors: [{ author: { name: 'Auteur' } }],
        default_physical_edition: {
          isbn_13: '9782070360024',
          language: { code3: 'fre' },
        },
      }),
    ];

    const fetchMock = mock.method(
      globalThis,
      'fetch',
      async (_url: unknown, init?: RequestInit) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        assert.strictEqual(headers.Authorization, `Bearer ${secretToken}`);
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          query?: string;
          variables?: Record<string, unknown>;
        };
        if (body.query?.includes('books_trending')) {
          assert.match(
            body.query,
            /books_trending\(from:\s*"2026-11-17",\s*to:\s*"2026-12-01",\s*limit:\s*40,\s*offset:\s*0\)/
          );
          return new Response(
            JSON.stringify({ data: { books_trending: { ids: trendingIds } } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        assert.match(
          body.query ?? '',
          /books\(where:\s*\{\s*id:\s*\{\s*_in:\s*\$ids\s*\}\s*\}\)/
        );
        assert.deepStrictEqual(body.variables, { ids: trendingIds });
        return new Response(JSON.stringify({ data: { books: booksPayload } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    );

    const ebookTrending = await getHardcoverTrendingBooks({
      format: 'ebook',
      serviceId: 3,
    });
    assert.ok(ebookTrending);
    assert.strictEqual(ebookTrending.source, 'hardcover');
    assert.strictEqual(fetchMock.mock.callCount(), 2);
    assert.deepStrictEqual(
      ebookTrending.results.map((book) => book.title),
      ['The Hobbit', 'Project Hail Mary', 'Listen First']
    );
    assert.strictEqual(
      ebookTrending.results[0].id,
      makeBookshelfBookId(3, 'hc:103')
    );
    assert.strictEqual(ebookTrending.results[0].author, 'J.R.R. Tolkien');
    assert.strictEqual(ebookTrending.results[0].firstPublishYear, 1951);
    assert.strictEqual(
      ebookTrending.results[0].posterPath,
      'https://assets.hardcover.app/covers/101.jpg'
    );
    assert.strictEqual(
      ebookTrending.results[0].metadataSource?.name,
      'Hardcover'
    );

    // Second request within the 6-hour TTL uses the cache and filters by audio edition.
    const audiobookTrending = await getHardcoverTrendingBooks({
      format: 'audiobook',
      serviceId: 0,
    });
    assert.ok(audiobookTrending);
    assert.strictEqual(fetchMock.mock.callCount(), 2);
    assert.strictEqual(
      audiobookTrending.results[0].id,
      makeBookshelfBookId(0, 'hc:105')
    );
    assert.deepStrictEqual(
      audiobookTrending.results.map(({ title }) => title),
      ['Listen First']
    );
    assert.strictEqual(audiobookTrending.results[0].bookFormat, 'audiobook');
    assert.strictEqual(audiobookTrending.results[0].audiobookDuration, 36000);
    assert.strictEqual(
      makeBookshelfBookId(0, 'hc:3021134'),
      'bookshelf:0:aGM6MzAyMTEzNA'
    );
  });

  it('returns null without calling fetch when serviceId is invalid', async () => {
    await getSettings().persistSection('metadataSettings', (current) => ({
      ...current,
      hardcoverToken: 'hc-token',
    }));
    const fetchMock = mock.method(globalThis, 'fetch', async () => {
      throw new Error(
        'Hardcover should not be called without a Bookshelf service'
      );
    });

    const result = await getHardcoverTrendingBooks({
      format: 'ebook',
      serviceId: -1,
    });
    assert.strictEqual(result, null);
    assert.strictEqual(fetchMock.mock.callCount(), 0);
  });

  it('does not reuse a personal Hardcover token for the shared feed', async () => {
    await getSettings().persistSection('metadataSettings', (current) => ({
      ...current,
      hardcoverToken: '',
    }));

    const userRepo = getRepository(User);
    const nonAdmin = await userRepo.findOneByOrFail({
      email: 'friend@seerr.dev',
    });
    const admin = await userRepo.findOneByOrFail({
      email: 'admin@seerr.dev',
    });

    const listRepo = getRepository(ExternalRequestList);
    await listRepo.save([
      new ExternalRequestList({
        user: nonAdmin,
        provider: 'hardcover',
        sourceId: 'hc-member',
        sourceUrl: 'https://hardcover.app',
        apiToken: 'member-token-should-not-win',
      }),
      new ExternalRequestList({
        user: admin,
        provider: 'hardcover',
        sourceId: 'hc-admin',
        sourceUrl: 'https://hardcover.app',
        apiToken: 'Bearer admin-list-fallback-token',
      }),
    ]);

    const fetchMock = mock.method(globalThis, 'fetch', async () => {
      throw new Error('Personal tokens must not leave this boundary');
    });
    assert.strictEqual(
      await getHardcoverTrendingBooks({ format: 'ebook', serviceId: 0 }),
      null
    );
    assert.strictEqual(fetchMock.mock.callCount(), 0);
  });

  it('ignores a fetch that finishes after the shared credential changes', async () => {
    const settings = getSettings();
    settings.metadataSettings = {
      ...settings.metadataSettings,
      hardcoverToken: 'old-trending-token',
    };
    let releaseOld!: () => void;
    let oldStarted!: () => void;
    const holdOld = new Promise<void>((resolve) => {
      releaseOld = resolve;
    });
    const started = new Promise<void>((resolve) => {
      oldStarted = resolve;
    });
    mock.method(
      globalThis,
      'fetch',
      async (_url: unknown, init?: RequestInit) => {
        const old =
          new Headers(init?.headers).get('Authorization') ===
          'Bearer old-trending-token';
        const trending = String(init?.body).includes('books_trending');
        if (old && trending) {
          oldStarted();
          await holdOld;
        }
        const id = old ? 123 : 456;
        return Response.json({
          data: trending
            ? { books_trending: { ids: [id] } }
            : {
                books: [
                  rawBook({ id, title: old ? 'Old result' : 'New result' }),
                ],
              },
        });
      }
    );
    const options = { format: 'ebook', serviceId: 0 } as const;
    const previous = getHardcoverTrendingBooks(options);
    await started;
    settings.metadataSettings = {
      ...settings.metadataSettings,
      hardcoverToken: 'new-trending-token',
    };
    clearHardcoverTrendingCache();
    try {
      assert.strictEqual(
        (await getHardcoverTrendingBooks(options))?.results[0]?.title,
        'New result'
      );
    } finally {
      releaseOld();
    }
    assert.strictEqual(await previous, null);
    assert.strictEqual(
      (await getHardcoverTrendingBooks(options))?.results[0]?.title,
      'New result'
    );
  });

  it('serves last-good cached results if Hardcover fails after the 6h TTL and never logs the token', async () => {
    const secretToken = 'hc-last-good-secret-token';
    await getSettings().persistSection('metadataSettings', (current) => ({
      ...current,
      hardcoverToken: secretToken,
    }));

    let now = 1_700_000_000_000;
    mock.method(Date, 'now', () => now);

    const logCalls: unknown[][] = [];
    for (const level of ['info', 'warn', 'error', 'debug'] as const) {
      mock.method(logger, level, (...args: unknown[]) => {
        logCalls.push(args);
        return logger;
      });
    }

    let shouldFail = false;
    const fetchMock = mock.method(
      globalThis,
      'fetch',
      async (_url: unknown, init?: RequestInit) => {
        if (shouldFail) {
          return new Response('upstream unavailable', { status: 503 });
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          query?: string;
        };
        const data = body.query?.includes('books_trending')
          ? { books_trending: { ids: [201] } }
          : { books: [rawBook({ id: 201, title: 'Cached Survivor' })] };
        return new Response(JSON.stringify({ data }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    );

    const warm = await getHardcoverTrendingBooks({
      format: 'ebook',
      serviceId: 1,
    });
    assert.strictEqual(warm?.source, 'hardcover');
    assert.strictEqual(warm?.results[0].title, 'Cached Survivor');
    assert.strictEqual(fetchMock.mock.callCount(), 2);

    // Advance past the 6-hour TTL and simulate Hardcover upstream failure.
    now += HARDCOVER_TRENDING_CACHE_TTL_MS + 1000;
    shouldFail = true;

    const stale = await getHardcoverTrendingBooks({
      format: 'ebook',
      serviceId: 1,
    });
    assert.strictEqual(fetchMock.mock.callCount(), 3);
    assert.strictEqual(stale?.source, 'hardcover-stale');
    assert.deepStrictEqual(
      stale?.results.map((book) => book.title),
      ['Cached Survivor']
    );

    assert.strictEqual(
      logCalls.some((args) => JSON.stringify(args).includes(secretToken)),
      false
    );
  });

  it('expires last-good cached results after 7 days and returns null', async () => {
    await getSettings().persistSection('metadataSettings', (current) => ({
      ...current,
      hardcoverToken: 'hc-stale-ttl-token',
    }));

    let now = 1_700_000_000_000;
    mock.method(Date, 'now', () => now);

    let shouldFail = false;
    mock.method(
      globalThis,
      'fetch',
      async (_url: unknown, init?: RequestInit) => {
        if (shouldFail) {
          return new Response('upstream unavailable', { status: 503 });
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          query?: string;
        };
        const data = body.query?.includes('books_trending')
          ? { books_trending: { ids: [301] } }
          : { books: [rawBook({ id: 301, title: 'Seven Day Book' })] };
        return new Response(JSON.stringify({ data }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    );

    const warm = await getHardcoverTrendingBooks({
      format: 'ebook',
      serviceId: 1,
    });
    assert.strictEqual(warm?.source, 'hardcover');

    shouldFail = true;
    now += HARDCOVER_TRENDING_STALE_TTL_MS - 1_000;
    const stillValidStale = await getHardcoverTrendingBooks({
      format: 'ebook',
      serviceId: 1,
    });
    assert.strictEqual(stillValidStale?.source, 'hardcover-stale');
    assert.deepStrictEqual(
      stillValidStale?.results.map((book) => book.title),
      ['Seven Day Book']
    );

    now += 1_000;
    const expired = await getHardcoverTrendingBooks({
      format: 'ebook',
      serviceId: 1,
    });
    assert.strictEqual(expired, null);
  });

  for (const statusCode of [401, 403] as const) {
    it(`clears last-good cached results on HTTP ${statusCode} from Hardcover`, async () => {
      await getSettings().persistSection('metadataSettings', (current) => ({
        ...current,
        hardcoverToken: 'hc-auth-fail-token',
      }));

      let now = 1_700_000_000_000;
      mock.method(Date, 'now', () => now);

      let nextFailureStatus: number | undefined;
      mock.method(
        globalThis,
        'fetch',
        async (_url: unknown, init?: RequestInit) => {
          if (nextFailureStatus !== undefined) {
            return new Response('auth error', { status: nextFailureStatus });
          }
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            query?: string;
          };
          const data = body.query?.includes('books_trending')
            ? { books_trending: { ids: [401] } }
            : { books: [rawBook({ id: 401, title: 'Revoked Token Book' })] };
          return new Response(JSON.stringify({ data }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      );

      const warm = await getHardcoverTrendingBooks({
        format: 'ebook',
        serviceId: 1,
      });
      assert.strictEqual(warm?.source, 'hardcover');

      now += HARDCOVER_TRENDING_CACHE_TTL_MS + 1_000;
      nextFailureStatus = statusCode;
      const authFailed = await getHardcoverTrendingBooks({
        format: 'ebook',
        serviceId: 1,
      });
      assert.strictEqual(authFailed, null);

      // Subsequent transient error must not resurrect cleared last-good items.
      nextFailureStatus = 503;
      const afterClear = await getHardcoverTrendingBooks({
        format: 'ebook',
        serviceId: 1,
      });
      assert.strictEqual(afterClear, null);
    });
  }

  it('caps any single series or standalone author to 2 entries in the first 12 positions and pushes extras later', async () => {
    const settings = getSettings();
    settings.metadataSettings = {
      ...settings.metadataSettings,
      hardcoverToken: 'hc-test-token',
      allowedBookLanguages: ['eng'],
    };

    const ids = Array.from({ length: 17 }, (_, index) => 500 + index);
    const books = [
      // 5 books from one series
      ...[0, 1, 2, 3, 4].map((index) =>
        rawBook({
          id: 500 + index,
          title: `Big Series #${index + 1}`,
          book_series: [
            {
              position: index + 1,
              series: { id: 700, name: 'Big Series' },
            },
          ],
          cached_contributors: [{ author: { name: 'Series Author' } }],
          default_physical_edition: {
            isbn_13: null,
            language: { code3: 'eng' },
          },
        })
      ),
      // 4 standalone books from another author
      ...[5, 6, 7, 8].map((index) =>
        rawBook({
          id: 500 + index,
          title: `Prolific Author Book ${index - 4}`,
          cached_contributors: [{ author: { name: 'Prolific Author' } }],
          default_physical_edition: {
            isbn_13: null,
            language: { code3: 'eng' },
          },
        })
      ),
      // 8 books by distinct authors
      ...[9, 10, 11, 12, 13, 14, 15, 16].map((index) =>
        rawBook({
          id: 500 + index,
          title: `Standalone Book ${index}`,
          cached_contributors: [
            { author: { name: `Distinct Author ${index}` } },
          ],
          default_physical_edition: {
            isbn_13: null,
            language: { code3: 'eng' },
          },
        })
      ),
    ];

    mock.method(
      globalThis,
      'fetch',
      async (_url: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          query?: string;
        };
        const data = body.query?.includes('books_trending')
          ? { books_trending: { ids } }
          : { books };
        return new Response(JSON.stringify({ data }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    );

    const result = await getHardcoverTrendingBooks({
      format: 'ebook',
      serviceId: 1,
    });
    assert.ok(result);
    assert.strictEqual(result.results.length, 17);

    const first12 = result.results.slice(0, 12);
    assert.strictEqual(
      first12.filter((b) => b.series?.[0]?.title === 'Big Series').length,
      2
    );
    assert.strictEqual(
      first12.filter((b) => b.author === 'Prolific Author').length,
      2
    );
    // Pushed extras appear after position 12 without being dropped
    assert.deepStrictEqual(
      result.results.slice(12).map((b) => b.title),
      [
        'Big Series #3',
        'Big Series #4',
        'Big Series #5',
        'Prolific Author Book 3',
        'Prolific Author Book 4',
      ]
    );
  });

  it('uses the Hardcover series identity for every book in author works', async () => {
    await getSettings().persistSection('metadataSettings', (current) => ({
      ...current,
      hardcoverToken: 'hc-author-series-token',
      allowedBookLanguages: ['eng'],
    }));
    const fetchMock = mock.method(
      globalThis,
      'fetch',
      async (_url: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          query?: string;
          variables?: Record<string, unknown>;
        };
        assert.match(body.query ?? '', /series\s*\{\s*id\s+name\s*\}/);
        assert.deepStrictEqual(body.variables, {
          authorId: 123,
          limit: 100,
          offset: 0,
        });
        return new Response(
          JSON.stringify({
            data: {
              books: [
                rawBook({
                  id: 201,
                  title: 'The Primal Hunter',
                  book_series: [
                    {
                      position: 1,
                      series: { id: 42, name: 'The Primal Hunter' },
                    },
                  ],
                }),
                rawBook({
                  id: 202,
                  title: 'The Primal Hunter 2',
                  book_series: [
                    {
                      position: 2,
                      series: { id: 42, name: 'The Primal Hunter' },
                    },
                  ],
                }),
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
    );

    const result = await getHardcoverAuthorWorks(123, 0, 'ebook', ['eng'], 10);

    assert.ok(result);
    assert.deepStrictEqual(
      result.books.map((book) => book.series?.[0]?.id),
      ['hc-series:42', 'hc-series:42']
    );
    assert.deepStrictEqual(
      result.books.map((book) => book.series?.[0]?.position),
      ['1', '2']
    );
    assert.strictEqual(fetchMock.mock.callCount(), 1);
  });
});
