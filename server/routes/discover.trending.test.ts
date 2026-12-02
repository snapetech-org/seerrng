import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { afterEach, before, beforeEach, describe, it, mock } from 'node:test';

import OpenLibraryAPI from '@server/api/openlibrary';
import { MediaStatus, MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import { ExternalRequestList } from '@server/entity/ExternalRequestList';
import Media from '@server/entity/Media';
import MediaIdentifier, {
  MediaIdentifierProvider,
} from '@server/entity/MediaIdentifier';
import { User } from '@server/entity/User';
import {
  clearHardcoverTrendingCache,
  HARDCOVER_TRENDING_CACHE_TTL_MS,
} from '@server/lib/hardcoverTrending';
import { getSettings, type ReadarrSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { checkUser } from '@server/middleware/auth';
import authRoutes from '@server/routes/auth';
import discoverRoutes from '@server/routes/discover';
import settingsRoutes from '@server/routes/settings';
import { setupTestDb } from '@server/test/db';
import { makeBookshelfBookId } from '@server/utils/bookshelfCatalog';
import express, { type Express } from 'express';
import rateLimit from 'express-rate-limit';
import session from 'express-session';
import request from 'supertest';

let app: Express;
let originalMetadataSettings: ReturnType<
  typeof getSettings
>['metadataSettings'];
let originalReadarr: ReadarrSettings[];
let originalCategories: ReturnType<
  typeof getSettings
>['main']['enabledMediaCategories'];

const createReadarrServer = (
  id: number,
  serviceType: 'ebook' | 'audiobook' = 'ebook'
): ReadarrSettings => ({
  id,
  name: `Chaptarr-${serviceType}`,
  hostname: 'chaptarr.test',
  port: 8787,
  apiKey: 'readarr-key',
  useSsl: false,
  baseUrl: '',
  activeProfileId: 1,
  activeProfileName: 'Default',
  activeDirectory: '/books',
  is4k: false,
  tags: [],
  isDefault: true,
  externalUrl: '',
  syncEnabled: true,
  preventSearch: false,
  tagRequests: false,
  overrideRule: [],
  serviceType,
});

function createApp() {
  const expressApp = express();
  expressApp.use(express.json());
  expressApp.use(
    session({
      secret: randomBytes(32).toString('hex'),
      cookie: { secure: 'auto' },
      resave: false,
      saveUninitialized: false,
    })
  );
  expressApp.use(rateLimit({ windowMs: 60_000, limit: 10_000 }), checkUser);
  expressApp.use('/auth', authRoutes);
  expressApp.use('/discover', discoverRoutes);
  expressApp.use('/settings', settingsRoutes);
  return expressApp;
}

async function login(email = 'admin@seerr.dev') {
  const settings = getSettings();
  const priorLocalLogin = settings.main.localLogin;
  settings.main.localLogin = true;
  try {
    const agent = request.agent(app);
    const res = await agent
      .post('/auth/local')
      .send({ email, password: 'test1234' });
    assert.strictEqual(res.status, 200);
    return agent;
  } finally {
    settings.main.localLogin = priorLocalLogin;
  }
}

const mockHardcoverTrendingFetch = (
  ids: number[],
  books: Record<string, unknown>[],
  options: {
    shouldFail?: () => boolean;
    onRequest?: (
      headers: Record<string, string> | undefined,
      body: { query?: string; variables?: Record<string, unknown> }
    ) => void;
  } = {}
) =>
  mock.method(
    globalThis,
    'fetch',
    async (_input: unknown, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string> | undefined;
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        query?: string;
        variables?: Record<string, unknown>;
      };
      options.onRequest?.(headers, body);
      if (options.shouldFail?.()) {
        return new Response('Upstream error', { status: 503 });
      }
      const data = body.query?.includes('books_trending')
        ? { books_trending: { ids } }
        : { books };
      return new Response(JSON.stringify({ data }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  );

setupTestDb();

before(() => {
  app = createApp();
});

beforeEach(() => {
  const settings = getSettings();
  originalMetadataSettings = structuredClone(settings.metadataSettings);
  originalReadarr = structuredClone(settings.readarr);
  originalCategories = { ...settings.main.enabledMediaCategories };
  settings.main.enabledMediaCategories = {
    ...originalCategories,
    ebook: true,
    audiobook: true,
  };
  settings.readarr = [];
  clearHardcoverTrendingCache();
});

afterEach(async () => {
  mock.restoreAll();
  clearHardcoverTrendingCache();
  await getRepository(ExternalRequestList).clear();
  const settings = getSettings();
  settings.replaceSection('metadataSettings', originalMetadataSettings);
  settings.readarr = originalReadarr;
  settings.main.enabledMediaCategories = originalCategories;
});

describe('GET /discover/books sortBy=trending', () => {
  it('uses Hardcover results with deduplication, language filter, audiobook preference, and library status', async () => {
    const settings = getSettings();
    settings.metadataSettings = {
      ...settings.metadataSettings,
      hardcoverToken: 'Bearer hc-server-secret',
      allowedBookLanguages: ['eng'],
    };
    settings.readarr = [
      createReadarrServer(10, 'ebook'),
      createReadarrServer(20, 'audiobook'),
    ];

    const media = await getRepository(Media).save(
      new Media({
        tmdbId: 0,
        mediaType: MediaType.BOOK,
        status: MediaStatus.AVAILABLE,
      })
    );
    await getRepository(MediaIdentifier).save(
      new MediaIdentifier({
        media,
        provider: MediaIdentifierProvider.ISBN,
        value: '9781649374042',
      })
    );

    const openLibrarySearch = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async () => {
        throw new Error(
          'Open Library should not be called when Hardcover succeeds'
        );
      }
    );

    const warnLogs: string[] = [];
    mock.method(logger, 'warn', (message: string, meta?: unknown) => {
      warnLogs.push(`${message} ${JSON.stringify(meta ?? {})}`);
      return logger;
    });

    const authHeaders: string[] = [];
    const fetchMock = mockHardcoverTrendingFetch(
      [101, 102, 103, 202, 303],
      [
        {
          id: 202,
          title: 'Project Hail Mary',
          slug: 'project-hail-mary',
          cached_contributors: [{ author: { name: 'Andy Weir' } }],
          cached_image: { url: 'https://assets.hardcover.app/phm.jpg' },
          release_year: 2021,
          rating: 4.8,
          ratings_count: 25000,
          users_read_count: 7500,
          audio_seconds: 58200,
          default_physical_edition: {
            isbn_13: '9780593135204',
            language: { code3: 'eng' },
          },
          default_audio_edition: {
            id: 9901,
            isbn_13: '9780593395561',
            audio_seconds: 58200,
            language: { code3: 'eng' },
          },
        },
        {
          id: 101,
          title: 'Fourth Wing',
          slug: 'fourth-wing',
          cached_contributors: [{ author: { name: 'Rebecca Yarros' } }],
          cached_image: { url: 'https://assets.hardcover.app/fw.jpg' },
          release_year: 2023,
          rating: 4.6,
          ratings_count: 15000,
          users_read_count: 9000,
          audio_seconds: null,
          default_physical_edition: {
            isbn_13: '978-1-64937-404-2',
            language: { code3: 'eng' },
          },
          default_audio_edition: null,
        },
        {
          id: 102,
          title: 'Fourth Wing (Duplicate ISBN)',
          slug: 'fourth-wing-dup-isbn',
          cached_contributors: [{ author: { name: 'Rebecca Yarros' } }],
          cached_image: { url: 'https://assets.hardcover.app/fw2.jpg' },
          release_year: 2023,
          users_read_count: 8500,
          default_physical_edition: {
            isbn_13: '9781649374042',
            language: { code3: 'eng' },
          },
        },
        {
          id: 103,
          title: 'Fourth Wing!',
          slug: 'fourth-wing-dup-title',
          cached_contributors: [{ author: { name: 'Rebecca  Yarros' } }],
          cached_image: { url: 'https://assets.hardcover.app/fw3.jpg' },
          release_year: 2023,
          users_read_count: 8400,
          default_physical_edition: {
            isbn_13: '9781649377371',
            language: { code3: 'eng' },
          },
        },
        {
          id: 303,
          title: 'Le Petit Prince',
          slug: 'le-petit-prince',
          cached_contributors: [
            { author: { name: 'Antoine de Saint-Exupery' } },
          ],
          cached_image: { url: 'https://assets.hardcover.app/lpp.jpg' },
          release_year: 1943,
          users_read_count: 7000,
          default_physical_edition: {
            isbn_13: '9780156013987',
            language: { code3: 'fre' },
          },
        },
      ],
      {
        onRequest: (headers) => {
          if (headers?.Authorization) {
            authHeaders.push(headers.Authorization);
          }
        },
      }
    );

    const agent = await login();
    const ebookRes = await agent.get(
      '/discover/books?format=ebook&sortBy=trending'
    );

    assert.strictEqual(ebookRes.status, 200);
    assert.strictEqual(openLibrarySearch.mock.callCount(), 0);
    assert.strictEqual(fetchMock.mock.callCount(), 2);
    assert.deepStrictEqual(authHeaders, [
      'Bearer hc-server-secret',
      'Bearer hc-server-secret',
    ]);
    assert.deepStrictEqual(
      ebookRes.body.results.map((book: { title: string }) => book.title),
      ['Fourth Wing', 'Project Hail Mary']
    );
    assert.strictEqual(
      ebookRes.body.results[0].id,
      makeBookshelfBookId(10, 'hc:101')
    );
    assert.strictEqual(
      ebookRes.body.results[0].mediaInfo?.status,
      MediaStatus.AVAILABLE
    );

    const audioRes = await agent.get(
      '/discover/books?format=audiobook&sortBy=trending'
    );
    assert.strictEqual(audioRes.status, 200);
    assert.strictEqual(fetchMock.mock.callCount(), 2);
    assert.deepStrictEqual(
      audioRes.body.results.map((book: { title: string }) => book.title),
      ['Project Hail Mary', 'Fourth Wing']
    );
    assert.strictEqual(
      audioRes.body.results[0].id,
      makeBookshelfBookId(20, 'hc:202')
    );
    assert.strictEqual(audioRes.body.results[0].bookFormat, 'audiobook');
    assert.ok(warnLogs.every((entry) => !entry.includes('hc-server-secret')));
  });

  it('falls back to the first admin Hardcover list token when metadataSettings.hardcoverToken is unset', async () => {
    getSettings().readarr = [createReadarrServer(0, 'ebook')];
    const admin = await getRepository(User).findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });
    await getRepository(ExternalRequestList).save(
      new ExternalRequestList({
        user: admin,
        provider: 'hardcover',
        sourceId: '1',
        sourceUrl: 'https://hardcover.app/@admin/books',
        apiToken: 'admin-list-secret',
      })
    );

    const seenAuth: string[] = [];
    mockHardcoverTrendingFetch(
      [505],
      [
        {
          id: 505,
          title: 'The Will of the Many',
          slug: 'the-will-of-the-many',
          cached_contributors: [{ author: { name: 'James Islington' } }],
          cached_image: { url: 'https://assets.hardcover.app/wotm.jpg' },
          release_year: 2023,
          users_read_count: 5000,
        },
      ],
      {
        onRequest: (headers) => {
          if (headers?.Authorization) seenAuth.push(headers.Authorization);
        },
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/books?format=ebook&sortBy=trending');

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(seenAuth, [
      'Bearer admin-list-secret',
      'Bearer admin-list-secret',
    ]);
    assert.strictEqual(res.body.results.length, 1);
    assert.strictEqual(
      res.body.results[0].id,
      makeBookshelfBookId(0, 'hc:505')
    );
    assert.strictEqual(res.body.results[0].title, 'The Will of the Many');
  });

  it('uses filtered Open Library trending fallback when no token is configured', async () => {
    getSettings().readarr = [createReadarrServer(10, 'ebook')];
    const fetchMock = mock.method(globalThis, 'fetch', async () => {
      throw new Error('Hardcover should not be called without a token');
    });

    mock.method(OpenLibraryAPI.prototype, 'searchBooks', async () => ({
      numFound: 4,
      start: 0,
      docs: [
        {
          key: '/works/OL1W',
          title: 'Crime and Punishment',
          author_name: ['Fyodor Dostoevsky'],
          first_publish_year: 1866,
          cover_i: 111,
          trending_score_hourly_sum: 99,
        },
        {
          key: '/works/OL2W',
          title: 'No Cover Classic',
          author_name: ['Modern Author'],
          first_publish_year: 2022,
          trending_score_hourly_sum: 88,
        },
        {
          key: '/works/OL3W',
          title: 'Post-1950 Boundary Book',
          author_name: ['Author One'],
          first_publish_year: 1950,
          cover_i: 222,
          trending_score_hourly_sum: 77,
        },
        {
          key: '/works/OL4W',
          title: 'Modern Bestseller',
          author_name: ['Author Two'],
          first_publish_year: 2024,
          cover_i: 333,
          trending_score_hourly_sum: 66,
        },
      ],
    }));

    const agent = await login();
    const res = await agent.get('/discover/books?format=ebook&sortBy=trending');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(fetchMock.mock.callCount(), 0);
    assert.deepStrictEqual(
      res.body.results.map((book: { title: string }) => book.title),
      ['Post-1950 Boundary Book', 'Modern Bestseller']
    );
  });

  it('uses filtered Open Library trending fallback when no Bookshelf service is configured', async () => {
    const settings = getSettings();
    settings.metadataSettings = {
      ...settings.metadataSettings,
      hardcoverToken: 'hc-token-without-bookshelf',
    };
    settings.readarr = [];

    const fetchMock = mock.method(globalThis, 'fetch', async () => {
      throw new Error(
        'Hardcover should not be called without a Bookshelf service'
      );
    });

    mock.method(OpenLibraryAPI.prototype, 'searchBooks', async () => ({
      numFound: 2,
      start: 0,
      docs: [
        {
          key: '/works/OL1W',
          title: 'Old Classic',
          author_name: ['Classic Author'],
          first_publish_year: 1920,
          cover_i: 111,
          trending_score_hourly_sum: 99,
        },
        {
          key: '/works/OL2W',
          title: 'Modern Fallback Hit',
          author_name: ['Modern Author'],
          first_publish_year: 2024,
          cover_i: 222,
          trending_score_hourly_sum: 88,
        },
      ],
    }));

    const agent = await login();
    const res = await agent.get('/discover/books?format=ebook&sortBy=trending');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(fetchMock.mock.callCount(), 0);
    assert.deepStrictEqual(
      res.body.results.map((book: { title: string }) => book.title),
      ['Modern Fallback Hit']
    );
  });

  it('caches Hardcover trending 6 hours and serves last-good when upstream fails after expiry', async () => {
    const settings = getSettings();
    settings.metadataSettings = {
      ...settings.metadataSettings,
      hardcoverToken: 'hc-cache-token',
    };
    settings.readarr = [createReadarrServer(10, 'ebook')];

    let currentNow = 1_700_000_000_000;
    mock.method(Date, 'now', () => currentNow);

    let shouldFail = false;
    const loggerErrors: string[] = [];
    mock.method(logger, 'warn', (message: string, meta?: unknown) => {
      loggerErrors.push(`${message} ${JSON.stringify(meta ?? {})}`);
      return logger;
    });

    const fetchMock = mockHardcoverTrendingFetch(
      [777],
      [
        {
          id: 777,
          title: 'Cached Hardcover Hit',
          slug: 'cached-hardcover-hit',
          cached_contributors: [{ author: { name: 'Test Author' } }],
          cached_image: { url: 'https://assets.hardcover.app/hit.jpg' },
          release_year: 2025,
          users_read_count: 1200,
        },
      ],
      { shouldFail: () => shouldFail }
    );

    const openLibrarySearch = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async () => ({ numFound: 0, start: 0, docs: [] })
    );

    const agent = await login();

    const first = await agent.get(
      '/discover/books?format=ebook&sortBy=trending'
    );
    assert.strictEqual(first.status, 200);
    assert.strictEqual(fetchMock.mock.callCount(), 2);
    assert.strictEqual(
      first.body.results[0].id,
      makeBookshelfBookId(10, 'hc:777')
    );
    assert.deepStrictEqual(
      first.body.results.map((book: { title: string }) => book.title),
      ['Cached Hardcover Hit']
    );

    // Within 6 hours: serves fresh cache without calling fetch.
    currentNow += HARDCOVER_TRENDING_CACHE_TTL_MS - 10_000;
    const withinTtl = await agent.get(
      '/discover/books?format=ebook&sortBy=trending'
    );
    assert.strictEqual(withinTtl.status, 200);
    assert.strictEqual(fetchMock.mock.callCount(), 2);
    assert.deepStrictEqual(
      withinTtl.body.results.map((book: { title: string }) => book.title),
      ['Cached Hardcover Hit']
    );

    // Past 6 hours and upstream fails: serves last-good copy without falling back to Open Library.
    currentNow += 20_000;
    shouldFail = true;
    const stale = await agent.get(
      '/discover/books?format=ebook&sortBy=trending'
    );
    assert.strictEqual(stale.status, 200);
    assert.strictEqual(fetchMock.mock.callCount(), 3);
    assert.strictEqual(openLibrarySearch.mock.callCount(), 0);
    assert.deepStrictEqual(
      stale.body.results.map((book: { title: string }) => book.title),
      ['Cached Hardcover Hit']
    );
    assert.ok(loggerErrors.every((entry) => !entry.includes('hc-cache-token')));
  });

  it('redacts and preserves metadataSettings.hardcoverToken on metadata settings routes', async () => {
    const agent = await login();

    const putRes = await agent
      .put('/settings/metadatas/books')
      .send({ hardcoverToken: '  hc-secret-value  ' });
    assert.strictEqual(putRes.status, 200);
    assert.strictEqual(putRes.body.hardcoverToken, '[REDACTED]');
    assert.strictEqual(
      getSettings().metadataSettings.hardcoverToken,
      'hc-secret-value'
    );

    const getBooksRes = await agent.get('/settings/metadatas/books');
    assert.strictEqual(getBooksRes.status, 200);
    assert.strictEqual(getBooksRes.body.hardcoverToken, '[REDACTED]');

    const getMetaRes = await agent.get('/settings/metadatas');
    assert.strictEqual(getMetaRes.status, 200);
    assert.strictEqual(getMetaRes.body.hardcoverToken, '[REDACTED]');

    const preserveRes = await agent
      .put('/settings/metadatas/books')
      .send({ hardcoverToken: '[REDACTED]' });
    assert.strictEqual(preserveRes.status, 200);
    assert.strictEqual(
      getSettings().metadataSettings.hardcoverToken,
      'hc-secret-value'
    );

    const clearRes = await agent
      .put('/settings/metadatas/books')
      .send({ hardcoverToken: '' });
    assert.strictEqual(clearRes.status, 200);
    assert.strictEqual(clearRes.body.hardcoverToken, '');
    assert.strictEqual(getSettings().metadataSettings.hardcoverToken, '');
  });
});
