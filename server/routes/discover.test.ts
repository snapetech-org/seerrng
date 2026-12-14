import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { afterEach, before, beforeEach, describe, it, mock } from 'node:test';

import AnilistAPI from '@server/api/anilist';
import ComicVineAPI from '@server/api/comicvine';
import CoverArtArchive from '@server/api/coverartarchive';
import ExternalAPI from '@server/api/externalapi';
import GoogleBooksAPI from '@server/api/googlebooks';
import LazyLibrarianAPI from '@server/api/lazylibrarian';
import ListenBrainzAPI from '@server/api/listenbrainz';
import MusicBrainz from '@server/api/musicbrainz';
import OpenLibraryAPI from '@server/api/openlibrary';
import PlexTvAPI from '@server/api/plextv';
import RadarrAPI from '@server/api/servarr/radarr';
import ReadarrAPI from '@server/api/servarr/readarr';
import SportarrAPI from '@server/api/servarr/sportarr';
import TheMovieDb from '@server/api/themoviedb';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { UserType } from '@server/constants/user';
import { getRepository } from '@server/datasource';
import { ComicCatalogScan } from '@server/entity/ComicCatalogScan';
import { ComicCatalogVolume } from '@server/entity/ComicCatalogVolume';
import Media from '@server/entity/Media';
import MediaIdentifier, {
  MediaIdentifierProvider,
} from '@server/entity/MediaIdentifier';
import { MediaRequest } from '@server/entity/MediaRequest';
import { MediaSearchMetadata } from '@server/entity/MediaSearchMetadata';
import { User } from '@server/entity/User';
import { UserSettings } from '@server/entity/UserSettings';
import { Watchlist } from '@server/entity/Watchlist';
import { clearHardcoverTrendingCache } from '@server/lib/hardcoverTrending';
import { clearSearchProviderCache } from '@server/lib/searchProviderCache';
import {
  getSettings,
  type LazyLibrarianSettings,
  type RadarrSettings,
  type ReadarrSettings,
} from '@server/lib/settings';
import logger from '@server/logger';
import { checkUser } from '@server/middleware/auth';
import { setupTestDb } from '@server/test/db';
import { makeBookshelfBookId } from '@server/utils/bookshelfCatalog';
import { settlePromisesWithin } from '@server/utils/concurrency';
import type { Express } from 'express';
import express from 'express';
import rateLimit from 'express-rate-limit';
import session from 'express-session';
import request from 'supertest';
import authRoutes from './auth';
import discoverRoutes, {
  clearBookRowMemory,
  EXTERNAL_DISCOVER_RATE_LIMIT,
  GENRE_SLIDER_CONCURRENCY,
  MAX_GENRE_SLIDER_ITEMS,
} from './discover';
import sportarrRoutes from './sportarr';

let app: Express;

function createApp() {
  const app = express();
  app.use(express.json());
  app.use(
    session({
      secret: randomBytes(32).toString('hex'),
      cookie: { secure: 'auto' },
      resave: false,
      saveUninitialized: false,
    })
  );
  app.use(rateLimit({ windowMs: 60_000, limit: 10_000 }), checkUser);
  app.use('/auth', authRoutes);
  app.use('/discover', discoverRoutes);
  app.use('/sportarr', sportarrRoutes);
  app.use(
    (
      err: { status?: number; message?: string },
      _req: express.Request,
      res: express.Response,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      _next: express.NextFunction
    ) => {
      res
        .status(err.status ?? 500)
        .json({ status: err.status ?? 500, message: err.message });
    }
  );
  return app;
}

before(() => {
  app = createApp();
});

afterEach(() => {
  mock.restoreAll();
  clearSearchProviderCache();
  clearBookRowMemory();
  getSettings().sportarr = [];
});

setupTestDb();

const createRadarrSettings = (id: number, is4k: boolean): RadarrSettings => ({
  id,
  name: is4k ? 'Radarr-4K' : 'Radarr-HD',
  hostname: 'radarr.test',
  port: is4k ? 7879 : 7878,
  apiKey: 'radarr-key',
  useSsl: false,
  baseUrl: '',
  activeProfileId: 1,
  activeProfileName: is4k ? 'Ultra-HD 4K' : 'HD-1080p',
  activeDirectory: is4k ? '/movies/4k' : '/movies/hd',
  tags: [],
  is4k,
  isDefault: true,
  externalUrl: '',
  syncEnabled: true,
  preventSearch: false,
  tagRequests: false,
  overrideRule: [],
  minimumAvailability: 'released',
});

describe('genre slider provider bounds', () => {
  it('bounds external music and book discovery fan-out', () => {
    assert.deepStrictEqual(EXTERNAL_DISCOVER_RATE_LIMIT, {
      windowMs: 60_000,
      limit: 30,
    });
  });

  it('shares a per-user request budget across comic discovery routes', async () => {
    const settings = getSettings();
    const originalComicVineKey = settings.main.comicVineApiKey;
    const originalCategories = { ...settings.main.enabledMediaCategories };
    const environment = process.env as Record<string, string | undefined>;
    const previousNodeEnv = environment.NODE_ENV;
    settings.main.comicVineApiKey = '';
    settings.main.enabledMediaCategories = {
      ...originalCategories,
      comic: true,
    };

    try {
      const agent = await login();
      environment.NODE_ENV = 'production';
      for (let index = 0; index < EXTERNAL_DISCOVER_RATE_LIMIT.limit; index++) {
        const response = await agent.get('/discover/comics/unmatched');
        assert.strictEqual(response.status, 404);
      }

      const limited = await agent.get('/discover/comics/landing');
      assert.strictEqual(limited.status, 429);

      // the menu check reads a setting only and never runs out
      const status = await agent.get('/discover/comics/status');
      assert.strictEqual(status.status, 200);
      assert.deepStrictEqual(status.body, { comicVineConfigured: false });
      // another catalogue keeps its own budget
      const music = await agent.get('/discover/music/unmatched');
      assert.notStrictEqual(music.status, 429);
    } finally {
      settings.main.comicVineApiKey = originalComicVineKey;
      settings.main.enabledMediaCategories = originalCategories;
      if (previousNodeEnv === undefined) {
        delete environment.NODE_ENV;
      } else {
        environment.NODE_ENV = previousNodeEnv;
      }
    }
  });

  it('caps upstream cardinality and outbound hydration concurrency', async () => {
    let active = 0;
    let peak = 0;
    let calls = 0;
    mock.method(
      TheMovieDb.prototype,
      'getMovieGenres',
      async function (this: TheMovieDb) {
        this.getDiscoverMovies = async () => {
          calls += 1;
          active += 1;
          peak = Math.max(peak, active);
          await new Promise<void>((resolve) => setImmediate(resolve));
          active -= 1;
          return { page: 1, total_pages: 1, total_results: 0, results: [] };
        };

        return Array.from({ length: MAX_GENRE_SLIDER_ITEMS + 10 }, (_, id) => ({
          id: id + 1,
          name: `Genre ${id + 1}`,
        }));
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/genreslider/movie');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.length, MAX_GENRE_SLIDER_ITEMS);
    assert.strictEqual(calls, MAX_GENRE_SLIDER_ITEMS);
    assert.ok(peak <= GENRE_SLIDER_CONCURRENCY);
  });
});

const mockPrivateMethod = mock.method as (
  object: object,
  methodName: string,
  implementation: (...args: unknown[]) => unknown
) => unknown;
const mockPrivate = (
  object: object,
  methodName: string,
  implementation: (...args: unknown[]) => unknown
) => mockPrivateMethod.call(mock, object, methodName, implementation);

async function login(email = 'admin@seerr.dev') {
  const settings = getSettings();
  const priorLocalLogin = settings.main.localLogin;
  settings.main.localLogin = true;

  try {
    const agent = request.agent(app);
    const res = await agent
      .post('/auth/local')
      .send({ email, password: 'test1234' });
    assert.strictEqual(
      res.status,
      200,
      `Local test login failed: ${JSON.stringify({ status: res.status, body: res.body, text: res.text })}`
    );
    return agent;
  } finally {
    settings.main.localLogin = priorLocalLogin;
  }
}

describe('media category availability guards', () => {
  it('hides disabled movie discovery at the API boundary', async () => {
    const settings = getSettings();
    const originalCategories = { ...settings.main.enabledMediaCategories };
    settings.main.enabledMediaCategories = {
      ...originalCategories,
      movie: false,
    };

    try {
      const agent = await login();
      const response = await agent.get('/discover/movies');

      assert.strictEqual(response.status, 404);
    } finally {
      settings.main.enabledMediaCategories = originalCategories;
    }
  });

  it('hides a disabled book format at the API boundary', async () => {
    const settings = getSettings();
    const originalCategories = { ...settings.main.enabledMediaCategories };
    settings.main.enabledMediaCategories = {
      ...originalCategories,
      ebook: false,
    };

    try {
      const agent = await login();
      const ebook = await agent.get('/discover/books?format=ebook');
      const audiobook = await agent.get('/discover/books?format=audiobook');

      assert.strictEqual(ebook.status, 404);
      assert.notStrictEqual(audiobook.status, 404);
    } finally {
      settings.main.enabledMediaCategories = originalCategories;
    }
  });
});

describe('GET /discover/list/:listId', () => {
  const movie = {
    id: 42,
    media_type: 'movie' as const,
    title: 'A movie',
    original_title: 'A movie',
    release_date: '2024-01-01',
    adult: false,
    video: false,
    popularity: 12,
    vote_count: 3,
    vote_average: 8,
    genre_ids: [],
    overview: '',
    original_language: 'en',
  };
  const series = {
    id: 42,
    media_type: 'tv' as const,
    name: 'A series',
    original_name: 'A series',
    origin_country: ['US'],
    first_air_date: '2024-01-01',
    popularity: 12,
    vote_count: 3,
    vote_average: 8,
    genre_ids: [],
    overview: '',
    original_language: 'en',
  };

  it('keeps mixed movie and series identities and the provider list count', async () => {
    const calls: { listId: string; page?: number; language?: string }[] = [];
    mock.method(
      TheMovieDb.prototype,
      'getTmdbList',
      async (params: { listId: string; page?: number; language?: string }) => {
        calls.push(params);
        return {
          page: 2,
          total_pages: 4,
          item_count: 76,
          name: 'My public list',
          description: 'A selection of titles',
          results: [movie, series],
        };
      }
    );

    const agent = await login();
    const res = await agent
      .get('/discover/list/12345')
      .query({ page: 2, language: 'fr' });

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(calls, [
      { listId: '12345', page: 2, language: 'fr' },
    ]);
    assert.strictEqual(res.body.totalResults, 76);
    assert.deepStrictEqual(res.body.list, {
      name: 'My public list',
      description: 'A selection of titles',
    });
    assert.deepStrictEqual(
      res.body.results.map((result: { id: number; mediaType: string }) => [
        result.id,
        result.mediaType,
      ]),
      [
        [42, 'movie'],
        [42, 'tv'],
      ]
    );
  });

  it('rejects malformed list IDs before provider lookup', async () => {
    let calls = 0;
    mock.method(TheMovieDb.prototype, 'getTmdbList', async () => {
      calls += 1;
      throw new Error('TMDB should not be called for malformed list IDs');
    });

    const agent = await login();
    const res = await agent.get('/discover/list/1234567890123');

    assert.strictEqual(res.status, 404);
    assert.strictEqual(calls, 0);
  });

  it('applies enabled media categories without changing TMDB list totals', async () => {
    const settings = getSettings();
    const previousCategories = { ...settings.main.enabledMediaCategories };
    settings.main.enabledMediaCategories = {
      ...previousCategories,
      movie: false,
    };
    mock.method(TheMovieDb.prototype, 'getTmdbList', async () => ({
      page: 1,
      total_pages: 1,
      item_count: 2,
      name: 'My public list',
      description: '',
      results: [movie, series],
    }));

    try {
      const agent = await login();
      const res = await agent.get('/discover/list/12345');

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.totalResults, 2);
      assert.deepStrictEqual(
        res.body.results.map(
          (result: { mediaType: string }) => result.mediaType
        ),
        ['tv']
      );
    } finally {
      settings.main.enabledMediaCategories = previousCategories;
    }
  });

  it('rejects malformed list language values before provider lookup', async () => {
    let calls = 0;
    mock.method(TheMovieDb.prototype, 'getTmdbList', async () => {
      calls += 1;
      throw new Error('TMDB should not be called for malformed language');
    });

    const agent = await login();
    const res = await agent
      .get('/discover/list/12345')
      .query({ language: ['en', 'fr'] });

    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /Language must be a string/);
    assert.strictEqual(calls, 0);
  });

  it('returns the same not-found result for a private upstream list', async () => {
    mock.method(TheMovieDb.prototype, 'getTmdbList', async () => {
      throw new Error('TMDB denied access', { cause: { status: 403 } });
    });

    const agent = await login();
    const res = await agent.get('/discover/list/98765');

    assert.strictEqual(res.status, 404);
    assert.match(res.body.message, /not found or is not public/);
  });
});

describe('Sportarr discovery and event routes', () => {
  const configureSportarr = () => {
    getSettings().sportarr = [
      {
        id: 44,
        name: 'Sportarr',
        hostname: 'sportarr.test',
        port: 1867,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 5,
        activeProfileName: 'HD',
        isDefault: true,
      },
    ];
  };

  it('checks library state on an advanced requester’s selected destination', async () => {
    configureSportarr();
    getSettings().sportarr.push({
      id: 45,
      name: 'Sportarr Secondary',
      hostname: 'sportarr-secondary.test',
      port: 1867,
      apiKey: 'secondary-key',
      useSsl: false,
      activeProfileId: 6,
      activeProfileName: 'HD Plus',
      isDefault: false,
    });
    let selectedHostname: string | undefined;
    const originalBuildUrl = SportarrAPI.buildUrl;
    const buildUrl = mock.method(
      SportarrAPI,
      'buildUrl',
      (settings: Parameters<typeof SportarrAPI.buildUrl>[0], path?: string) => {
        selectedHostname = settings.hostname;
        return originalBuildUrl(settings, path);
      }
    );
    const getLeague = mock.method(
      SportarrAPI.prototype,
      'getLeagueByExternalId',
      async (externalId: string) => {
        const inSecondary = selectedHostname === 'sportarr-secondary.test';
        return {
          ...(inSecondary ? { id: 91 } : {}),
          externalId,
          title: 'Premier League',
          overview: '',
          sport: 'Football',
          monitored: false,
          images: [],
        };
      }
    );

    const admin = await login();
    const secondary = await admin.get('/sportarr/lg-000042?serverId=45');
    const defaultService = await admin.get('/sportarr/lg-000042');
    const friend = await login('friend@seerr.dev');
    const unauthorized = await friend.get('/sportarr/lg-000042?serverId=45');

    assert.equal(secondary.status, 200);
    assert.equal(secondary.body.libraryState, 'unmonitored');
    assert.equal(secondary.body.requestable, false);
    assert.equal(defaultService.status, 200);
    assert.equal(defaultService.body.libraryState, 'not-added');
    assert.equal(defaultService.body.requestable, true);
    assert.equal(unauthorized.status, 403);
    assert.deepEqual(
      buildUrl.mock.calls.map((call) => call.arguments[0].hostname),
      ['sportarr-secondary.test', 'sportarr.test']
    );
    assert.equal(getLeague.mock.callCount(), 2);
  });

  it('labels catalog leagues using the live Sportarr library state', async () => {
    configureSportarr();
    mock.method(SportarrAPI.prototype, 'getLeaguesByTitle', async () => [
      {
        externalId: 'lg-000042',
        title: 'Premier League',
        overview: '',
        sport: 'Football',
        monitored: false,
        images: [],
      },
      {
        externalId: 'lg-000043',
        title: 'National Hockey League',
        overview: '',
        sport: 'Ice Hockey',
        monitored: false,
        images: [],
      },
    ]);
    mock.method(SportarrAPI.prototype, 'getLibraryLeagues', async () => [
      {
        id: 91,
        externalId: 'lg-000043',
        title: 'National Hockey League',
        overview: '',
        sport: 'Ice Hockey',
        monitored: false,
        images: [],
      },
    ]);

    const agent = await login();
    const response = await agent.get('/discover/sports?query=league');

    assert.equal(response.status, 200);
    assert.deepEqual(
      response.body.results.map(
        (league: {
          id: string;
          requestable: boolean;
          libraryState: string;
          eventsAvailable: boolean;
        }) => ({
          id: league.id,
          requestable: league.requestable,
          libraryState: league.libraryState,
          eventsAvailable: league.eventsAvailable,
        })
      ),
      [
        {
          id: 'lg-000042',
          requestable: true,
          libraryState: 'not-added',
          eventsAvailable: false,
        },
        {
          id: 'lg-000043',
          requestable: false,
          libraryState: 'unmonitored',
          eventsAvailable: false,
        },
      ]
    );
  });

  it('returns paged events only for a monitored library league', async () => {
    configureSportarr();
    mock.method(SportarrAPI.prototype, 'getLibraryLeagues', async () => [
      {
        id: 91,
        externalId: 'lg-000042',
        title: 'Premier League',
        overview: '',
        sport: 'Football',
        monitored: true,
        images: [],
      },
    ]);
    const getLeagueEvents = mock.method(
      SportarrAPI.prototype,
      'getLeagueEvents',
      async (_id: number, page = 1, pageSize = 50) => ({
        page,
        pageSize,
        totalRecords: 1,
        totalPages: 1,
        records: [
          {
            id: 301,
            title: 'Final',
            eventDate: '2026-10-01T19:00:00Z',
            monitored: true,
            hasFile: true,
            fileCount: 1,
          },
        ],
      })
    );

    const agent = await login();
    const response = await agent.get(
      '/sportarr/lg-000042/events?page=2&pageSize=25'
    );

    assert.equal(response.status, 200);
    assert.equal(getLeagueEvents.mock.calls[0].arguments[0], 91);
    assert.equal(getLeagueEvents.mock.calls[0].arguments[1], 2);
    assert.equal(getLeagueEvents.mock.calls[0].arguments[2], 25);
    assert.equal(response.body.eventsAvailable, true);
    assert.equal(response.body.results[0].hasFile, true);
  });

  it('does not expose events for an unmonitored league', async () => {
    configureSportarr();
    mock.method(SportarrAPI.prototype, 'getLibraryLeagues', async () => [
      {
        id: 91,
        externalId: 'lg-000042',
        title: 'Premier League',
        overview: '',
        sport: 'Football',
        monitored: false,
        images: [],
      },
    ]);
    const getLeagueEvents = mock.method(
      SportarrAPI.prototype,
      'getLeagueEvents',
      async () => {
        throw new Error('Unmonitored league events must not be fetched');
      }
    );

    const agent = await login();
    const response = await agent.get('/sportarr/lg-000042/events');

    assert.equal(response.status, 200);
    assert.equal(response.body.eventsAvailable, false);
    assert.deepEqual(response.body.results, []);
    assert.equal(getLeagueEvents.mock.callCount(), 0);
  });
});

describe('GET /discover/movies', () => {
  it('discovers locally available movies without contacting TMDB', async () => {
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: 456789,
        mediaType: MediaType.MOVIE,
        status: MediaStatus.AVAILABLE,
        status4k: MediaStatus.UNKNOWN,
        serviceId: 1,
        externalServiceId: 77,
      })
    );
    const metadataRepository = getRepository(MediaSearchMetadata);
    await metadataRepository.save(
      metadataRepository.create({
        mediaId: media.id,
        title: 'Local HD Movie',
        releaseDate: '2025',
        genres: 'Adventure',
        runtime: '105 minutes',
        searchText: 'local hd movie adventure',
      })
    );
    const tmdbGet = mockPrivate(
      ExternalAPI.prototype,
      'get',
      async (path: unknown) => {
        assert.strictEqual(path, '/movie/456789');
        return {
          id: 456789,
          credits: { crew: [{ name: 'Fixture Director', job: 'Director' }] },
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/movies?availability=hd');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.totalResults, 1);
    assert.strictEqual(res.body.results[0].id, 456789);
    assert.strictEqual(res.body.results[0].title, 'Local HD Movie');
    assert.match(res.body.results[0].posterPath, /\/movie\/456789\/cover/);

    const matchingYear = await agent.get(
      '/discover/movies?availability=hd&primaryReleaseDateGte=2025-01-01&primaryReleaseDateLte=2025-12-31'
    );
    assert.strictEqual(matchingYear.status, 200);
    assert.strictEqual(matchingYear.body.totalResults, 1);
    const laterYear = await agent.get(
      '/discover/movies?availability=hd&primaryReleaseDateGte=2026-01-01'
    );
    assert.strictEqual(laterYear.status, 200);
    assert.strictEqual(laterYear.body.totalResults, 0);
    const inverted = await agent.get(
      '/discover/movies?availability=hd&primaryReleaseDateGte=2025-12-31&primaryReleaseDateLte=2025-01-01'
    );
    assert.strictEqual(inverted.status, 400);

    const excluded = await agent.get(
      '/discover/movies?availability=hd&genre=12&excludeGenre=true'
    );
    assert.strictEqual(excluded.status, 200);
    assert.strictEqual(excluded.body.totalResults, 0);
    assert.strictEqual(
      (tmdbGet as { mock: { callCount: () => number } }).mock.callCount(),
      0
    );
    const enriched = await agent.get(
      '/discover/movies?availability=hd&includeCredits=true'
    );
    assert.strictEqual(enriched.status, 200);
    assert.deepStrictEqual(enriched.body.results[0].directors, [
      'Fixture Director',
    ]);
  });

  it('rejects exclusions that local availability cannot evaluate', async () => {
    const tmdbGet = mockPrivate(ExternalAPI.prototype, 'get', async () => {
      throw new Error('TMDB must not be called for invalid exclusions');
    });
    const agent = await login();
    const responses = [
      await agent.get(
        '/discover/movies?availability=hd&studio=5&excludeStudio=true'
      ),
      await agent.get('/discover/movies?availability=hd&studio=5'),
      await agent.get(
        '/discover/movies?availability=hd&watchProviders=8&watchProviderMode=exclude'
      ),
      await agent.get('/discover/movies?watchProviderMode=exclude'),
      await agent.get('/discover/movies?status=3&excludeStatus=true'),
    ];

    assert.deepStrictEqual(
      responses.map((response) => response.status),
      [400, 400, 400, 400, 400]
    );
    assert.strictEqual(
      (tmdbGet as { mock: { callCount: () => number } }).mock.callCount(),
      0
    );
  });

  it('serves the last successful home movie feed when TMDB is down', async () => {
    let calls = 0;
    mockPrivate(ExternalAPI.prototype, 'get', async (endpoint: unknown) => {
      assert.strictEqual(endpoint, '/discover/movie');
      calls += 1;
      if (calls > 1) {
        throw new Error('TMDB is offline');
      }

      return {
        page: 1,
        total_pages: 1,
        total_results: 1,
        results: [
          {
            id: 501,
            media_type: 'movie',
            title: 'Saved Home Movie',
            original_title: 'Saved Home Movie',
            release_date: '2026-10-02',
            adult: false,
            video: false,
            popularity: 10,
            poster_path: '/saved-home-movie.jpg',
            backdrop_path: '/saved-home-movie-backdrop.jpg',
            vote_count: 25,
            vote_average: 7.5,
            genre_ids: [],
            overview: 'Saved movie feed data.',
            original_language: 'en',
          },
        ],
      };
    });

    const agent = await login();
    const fresh = await agent.get('/discover/movies');
    const stale = await agent.get('/discover/movies');

    assert.strictEqual(fresh.status, 200);
    assert.strictEqual(fresh.body.stale, false);
    assert.strictEqual(stale.status, 200);
    assert.strictEqual(stale.body.stale, true);
    assert.strictEqual(stale.body.results[0].title, 'Saved Home Movie');
    assert.match(stale.body.results[0].posterPath, /saved-home-movie\.jpg/);
  });

  it('keeps only unreleased titles from a saved Upcoming shelf', async () => {
    let calls = 0;
    mockPrivate(ExternalAPI.prototype, 'get', async (endpoint: unknown) => {
      assert.strictEqual(endpoint, '/discover/movie');
      calls += 1;
      if (calls > 1) {
        throw new Error('TMDB is offline');
      }

      return {
        page: 1,
        total_pages: 1,
        total_results: 2,
        results: [
          {
            id: 502,
            media_type: 'movie',
            title: 'Already Released',
            original_title: 'Already Released',
            release_date: '2026-10-02',
            adult: false,
            video: false,
            popularity: 20,
            poster_path: '/already-released.jpg',
            backdrop_path: '/already-released-backdrop.jpg',
            vote_count: 25,
            vote_average: 7.5,
            genre_ids: [],
            overview: 'This title is no longer upcoming.',
            original_language: 'en',
          },
          {
            id: 503,
            media_type: 'movie',
            title: 'Still Upcoming',
            original_title: 'Still Upcoming',
            release_date: '2026-10-20',
            adult: false,
            video: false,
            popularity: 15,
            poster_path: '/still-upcoming.jpg',
            backdrop_path: '/still-upcoming-backdrop.jpg',
            vote_count: 15,
            vote_average: 7,
            genre_ids: [],
            overview: 'This title is still upcoming.',
            original_language: 'en',
          },
        ],
      };
    });

    const agent = await login();
    const fresh = await agent.get(
      '/discover/movies?primaryReleaseDateGte=2026-10-01'
    );
    const stale = await agent.get(
      '/discover/movies?primaryReleaseDateGte=2026-10-03'
    );

    assert.strictEqual(fresh.status, 200);
    assert.strictEqual(stale.status, 200);
    assert.strictEqual(stale.body.stale, true);
    assert.deepStrictEqual(
      stale.body.results.map((result: { title: string }) => result.title),
      ['Still Upcoming']
    );
  });

  it('uses current Radarr file state and metadata for quality availability', async (t) => {
    const settings = getSettings();
    const priorRadarr = settings.radarr;
    settings.radarr = [createRadarrSettings(41, true)];
    await getRepository(Media).save([
      new Media({
        tmdbId: 710001,
        mediaType: MediaType.MOVIE,
        status4k: MediaStatus.AVAILABLE,
      }),
      new Media({
        tmdbId: 710002,
        mediaType: MediaType.MOVIE,
        status4k: MediaStatus.UNKNOWN,
      }),
    ]);
    const liveMovies = [
      {
        id: 81,
        title: 'Monitored Without File',
        originalTitle: 'Monitored Without File',
        year: 2025,
        overview: '',
        studio: '',
        runtime: 90,
        certification: '',
        genres: [],
        ratings: { votes: 0, value: 0 },
        isAvailable: false,
        monitored: true,
        tmdbId: 710001,
        imdbId: '',
        titleSlug: 'monitored-without-file',
        folderName: 'Monitored Without File',
        path: '/movies/4k/Monitored Without File',
        profileId: 1,
        qualityProfileId: 1,
        added: '2026-01-01',
        hasFile: false,
        tags: [],
      },
      {
        id: 82,
        title: 'Current 4K File',
        originalTitle: 'Current 4K File',
        year: 2026,
        overview: 'Available from Radarr.',
        studio: 'Test Studio',
        runtime: 101,
        certification: '',
        genres: ['Adventure'],
        ratings: { votes: 12, value: 7.5 },
        isAvailable: true,
        monitored: true,
        tmdbId: 710002,
        imdbId: 'tt710002',
        titleSlug: 'current-4k-file',
        folderName: 'Current 4K File',
        path: '/movies/4k/Current 4K File',
        profileId: 1,
        qualityProfileId: 1,
        added: '2026-01-02',
        hasFile: true,
        tags: [],
      },
    ];
    Object.defineProperty(RadarrAPI.prototype, 'getMovies', {
      configurable: true,
      get: () => async () => liveMovies,
      set: () => undefined,
    });
    t.after(() => {
      delete (RadarrAPI.prototype as Partial<RadarrAPI>).getMovies;
    });
    const tmdbGet = mockPrivate(ExternalAPI.prototype, 'get', async () => {
      throw new Error('TMDB must not be called for Radarr availability');
    });

    try {
      const agent = await login();
      const res = await agent.get(
        '/discover/movies?availability=4k&primaryReleaseDateGte=2026-01-01'
      );

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.totalResults, 1);
      assert.strictEqual(res.body.results[0].id, 710002);
      assert.strictEqual(res.body.results[0].title, 'Current 4K File');
      assert.match(
        res.body.results[0].posterPath,
        /serviceId=41&externalServiceId=82&is4k=true/
      );
      assert.strictEqual(
        res.body.results[0].mediaInfo.status4k,
        MediaStatus.AVAILABLE
      );
      assert.strictEqual(
        (tmdbGet as { mock: { callCount: () => number } }).mock.callCount(),
        0
      );
    } finally {
      settings.radarr = priorRadarr;
    }
  });

  it('falls back to indexed movie availability when Radarr is unavailable', async (t) => {
    const settings = getSettings();
    const priorRadarr = settings.radarr;
    settings.radarr = [createRadarrSettings(42, false)];
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: 710003,
        mediaType: MediaType.MOVIE,
        status: MediaStatus.AVAILABLE,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    const metadataRepository = getRepository(MediaSearchMetadata);
    await metadataRepository.save(
      metadataRepository.create({
        mediaId: media.id,
        title: 'Indexed HD Movie',
        releaseDate: '2026',
        genres: 'Adventure',
        runtime: '99 minutes',
        searchText: 'indexed hd movie adventure',
      })
    );
    Object.defineProperty(RadarrAPI.prototype, 'getMovies', {
      configurable: true,
      get: () => async () => {
        throw new Error('Radarr is unavailable');
      },
      set: () => undefined,
    });
    t.after(() => {
      delete (RadarrAPI.prototype as Partial<RadarrAPI>).getMovies;
    });

    try {
      const agent = await login();
      const res = await agent.get('/discover/movies?availability=hd');

      assert.strictEqual(res.status, 200);
      assert.ok(
        res.body.results.some(
          (result: { id: number; title: string }) =>
            result.id === 710003 && result.title === 'Indexed HD Movie'
        )
      );
    } finally {
      settings.radarr = priorRadarr;
    }
  });

  it('rejects malformed movie genre IDs before provider lookup', async () => {
    mockPrivate(ExternalAPI.prototype, 'get', async () => {
      throw new Error('TMDB should not be called for malformed genre IDs');
    });

    const agent = await login();
    const res = await agent.get('/discover/movies/genre/not-a-number');

    assert.strictEqual(res.status, 404);
  });

  it('rejects malformed movie studio IDs before provider lookup', async () => {
    mockPrivate(ExternalAPI.prototype, 'get', async () => {
      throw new Error('TMDB should not be called for malformed studio IDs');
    });

    const agent = await login();
    const res = await agent.get('/discover/movies/studio/not-a-number');

    assert.strictEqual(res.status, 404);
  });

  it('rejects malformed movie keyword IDs before provider lookup', async () => {
    mockPrivate(ExternalAPI.prototype, 'get', async () => {
      throw new Error('TMDB should not be called for malformed keyword IDs');
    });

    const agent = await login();
    const res = await agent.get('/discover/keyword/not-a-number/movies');

    assert.strictEqual(res.status, 404);
  });

  it('rejects malformed discover language query values before provider lookup', async () => {
    const tmdbGet = mockPrivate(ExternalAPI.prototype, 'get', async () => {
      throw new Error('TMDB should not be called for malformed language');
    });

    const agent = await login();
    const res = await agent
      .get('/discover/movies/genre/28')
      .query({ language: ['en', 'fr'] });

    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /Language must be a string/);
    assert.strictEqual(
      (tmdbGet as { mock: { callCount: () => number } }).mock.callCount(),
      0
    );
  });

  it('attaches availability by media type when trending titles share a TMDB ID', async () => {
    const tmdbId = 710003;
    await getRepository(Media).save([
      new Media({
        tmdbId,
        mediaType: MediaType.MOVIE,
        status: MediaStatus.AVAILABLE,
      }),
      new Media({
        tmdbId,
        mediaType: MediaType.TV,
        status: MediaStatus.PROCESSING,
      }),
    ]);
    mockPrivate(ExternalAPI.prototype, 'get', async () => ({
      page: 1,
      total_pages: 1,
      total_results: 3,
      results: [
        {
          id: tmdbId,
          media_type: 'movie',
          title: 'Trending Film',
          genre_ids: [],
        },
        {
          id: tmdbId,
          media_type: 'tv',
          name: 'Trending Series',
          genre_ids: [],
        },
        {
          id: tmdbId,
          media_type: 'collection',
          title: 'Trending Collection',
        },
      ],
    }));

    const agent = await login();
    const response = await agent.get('/discover/trending');
    assert.equal(response.status, 200);
    assert.deepEqual(
      response.body.results.map(
        (item: { mediaType: string; mediaInfo?: Media }) => [
          item.mediaType,
          item.mediaInfo?.mediaType,
          item.mediaInfo?.status,
        ]
      ),
      [
        [MediaType.MOVIE, MediaType.MOVIE, MediaStatus.AVAILABLE],
        [MediaType.TV, MediaType.TV, MediaStatus.PROCESSING],
        ['collection', undefined, undefined],
      ]
    );
  });

  it('rejects malformed trending query enums before provider lookup', async () => {
    const tmdbGet = mockPrivate(ExternalAPI.prototype, 'get', async () => {
      throw new Error('TMDB should not be called for malformed trending enums');
    });

    const agent = await login();
    const res = await agent
      .get('/discover/trending')
      .query({ mediaType: 'series', timeWindow: 'hour' });

    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /Media type must be valid/);
    assert.strictEqual(
      (tmdbGet as { mock: { callCount: () => number } }).mock.callCount(),
      0
    );
  });

  it('rejects malformed root movie discovery query parameters before provider lookup', async () => {
    const tmdbGet = mockPrivate(ExternalAPI.prototype, 'get', async () => {
      throw new Error('TMDB should not be called for malformed movie query');
    });

    const agent = await login();
    const arrayRes = await agent.get('/discover/movies?genre=28&genre=12');
    const dateRes = await agent.get(
      '/discover/movies?primaryReleaseDateGte=01/01/2026'
    );
    const impossibleDateRes = await agent.get(
      '/discover/movies?primaryReleaseDateGte=2026-02-30'
    );
    const outOfRangeScoreRes = await agent
      .get('/discover/movies')
      .query({ voteAverageGte: '10.1' });
    const invalidProviderModeRes = await agent
      .get('/discover/movies')
      .query({ watchProviders: '8', watchProviderMode: 'negate' });

    assert.strictEqual(arrayRes.status, 400);
    assert.match(arrayRes.body.message, /Invalid discovery query/);
    assert.strictEqual(dateRes.status, 400);
    assert.match(dateRes.body.message, /Invalid discovery query/);
    assert.strictEqual(impossibleDateRes.status, 400);
    assert.match(impossibleDateRes.body.message, /Invalid discovery query/);
    assert.strictEqual(outOfRangeScoreRes.status, 400);
    assert.match(outOfRangeScoreRes.body.message, /Invalid discovery query/);
    assert.strictEqual(invalidProviderModeRes.status, 400);
    assert.match(
      invalidProviderModeRes.body.message,
      /Invalid discovery query/
    );
    assert.strictEqual(
      (tmdbGet as { mock: { callCount: () => number } }).mock.callCount(),
      0
    );
  });

  it('uses TMDB movie search when a movie keyword search is supplied', async () => {
    mockPrivate(
      ExternalAPI.prototype,
      'get',
      async (endpoint: unknown, options: unknown) => {
        const requestOptions = options as {
          params?: { query?: string; page?: number };
        };
        assert.strictEqual(endpoint, '/search/movie');
        assert.strictEqual(requestOptions.params?.query, 'star trek');
        assert.strictEqual(requestOptions.params?.page, 1);

        return {
          page: 1,
          total_pages: 1,
          total_results: 1,
          results: [
            {
              id: 11,
              media_type: 'movie',
              title: 'Star Trek',
              original_title: 'Star Trek',
              release_date: '2009-05-08',
              adult: false,
              video: false,
              popularity: 50,
              poster_path: '/star-trek.jpg',
              backdrop_path: '/star-trek-backdrop.jpg',
              vote_count: 1000,
              vote_average: 7.4,
              genre_ids: [878],
              overview: '',
              original_language: 'en',
            },
          ],
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/movies?search=star%20trek');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.totalResults, 1);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['Star Trek']
    );
  });

  it('searches movie and series keywords on their main discovery pages', async () => {
    mockPrivate(ExternalAPI.prototype, 'get', async (endpoint: unknown) => {
      if (endpoint === '/search/keyword') {
        return {
          page: 1,
          total_pages: 1,
          total_results: 1,
          results: [{ id: 987, name: 'time travel' }],
        };
      }

      if (endpoint === '/search/movie' || endpoint === '/search/tv') {
        return { page: 1, total_pages: 1, total_results: 0, results: [] };
      }

      if (endpoint === '/discover/movie') {
        return {
          page: 1,
          total_pages: 1,
          total_results: 1,
          results: [
            {
              id: 91,
              media_type: 'movie',
              title: 'A Different Title',
              original_title: 'A Different Title',
              release_date: '2026-01-01',
              adult: false,
              video: false,
              popularity: 20,
              poster_path: undefined,
              backdrop_path: undefined,
              vote_count: 100,
              vote_average: 7,
              genre_ids: [],
              overview: '',
              original_language: 'en',
            },
          ],
        };
      }

      if (endpoint === '/discover/tv') {
        return {
          page: 1,
          total_pages: 1,
          total_results: 1,
          results: [
            {
              id: 92,
              media_type: 'tv',
              name: 'Another Different Title',
              original_name: 'Another Different Title',
              origin_country: ['US'],
              first_air_date: '2026-01-01',
              popularity: 20,
              poster_path: undefined,
              backdrop_path: undefined,
              vote_count: 100,
              vote_average: 7,
              genre_ids: [],
              overview: '',
              original_language: 'en',
            },
          ],
        };
      }

      throw new Error('Unexpected TMDB endpoint: ' + String(endpoint));
    });

    const agent = await login();
    const movie = await agent.get('/discover/movies?search=time%20travel');
    const series = await agent.get('/discover/tv?search=time%20travel');

    assert.strictEqual(movie.status, 200);
    assert.strictEqual(series.status, 200);
    assert.deepStrictEqual(
      movie.body.results.map((result: { title: string }) => result.title),
      ['A Different Title']
    );
    assert.deepStrictEqual(
      series.body.results.map((result: { name: string }) => result.name),
      ['Another Different Title']
    );
  });

  it('drops broad movie search results that do not contain every keyword', async () => {
    mockPrivate(ExternalAPI.prototype, 'get', async (endpoint: unknown) => {
      assert.strictEqual(endpoint, '/search/movie');

      const movie = {
        media_type: 'movie',
        release_date: '2026-01-01',
        adult: false,
        video: false,
        popularity: 20,
        poster_path: undefined,
        backdrop_path: undefined,
        vote_count: 100,
        vote_average: 7,
        genre_ids: [],
        overview: '',
        original_language: 'en',
      };

      return {
        page: 1,
        total_pages: 1,
        total_results: 2,
        results: [
          {
            ...movie,
            id: 21,
            title: 'Star Trek',
            original_title: 'Star Trek',
          },
          {
            ...movie,
            id: 22,
            title: 'Star Warriors',
            original_title: 'Star Warriors',
          },
        ],
      };
    });

    const agent = await login();
    const res = await agent.get('/discover/movies?search=star%20trek');

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['Star Trek']
    );
  });

  it('forwards a linked production country to TMDB movie discovery', async () => {
    mockPrivate(
      ExternalAPI.prototype,
      'get',
      async (endpoint: unknown, options: unknown) => {
        const requestOptions = options as {
          params?: { with_origin_country?: string };
        };
        assert.strictEqual(endpoint, '/discover/movie');
        assert.strictEqual(requestOptions.params?.with_origin_country, 'US');

        return {
          page: 1,
          total_pages: 1,
          total_results: 0,
          results: [],
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/movies?country=US');

    assert.strictEqual(res.status, 200);
  });

  it('forwards the minimum vote count to TMDB movie discovery', async () => {
    mockPrivate(
      ExternalAPI.prototype,
      'get',
      async (endpoint: unknown, options: unknown) => {
        const requestOptions = options as {
          params?: { 'vote_count.gte'?: string };
        };
        assert.strictEqual(endpoint, '/discover/movie');
        assert.strictEqual(requestOptions.params?.['vote_count.gte'], '50');

        return {
          page: 1,
          total_pages: 1,
          total_results: 0,
          results: [],
        };
      }
    );

    const agent = await login();
    const res = await agent.get(
      '/discover/movies?sortBy=vote_average.desc&voteCountGte=50'
    );

    assert.strictEqual(res.status, 200);
  });

  it('forwards fractional ratings and includes or excludes selected providers', async () => {
    const calls: Record<string, unknown>[] = [];
    mockPrivate(
      ExternalAPI.prototype,
      'get',
      async (endpoint: unknown, options: unknown) => {
        const requestOptions = options as {
          params?: Record<string, unknown>;
        };
        assert.strictEqual(endpoint, '/discover/movie');
        calls.push(requestOptions.params ?? {});

        return {
          page: 1,
          total_pages: 1,
          total_results: 0,
          results: [],
        };
      }
    );

    const agent = await login();
    const included = await agent.get('/discover/movies').query({
      voteAverageGte: '7.5',
      watchProviders: '8|9',
      watchProviderMode: 'include',
      watchRegion: 'CA',
    });
    const excluded = await agent.get('/discover/movies').query({
      voteAverageLte: '8.4',
      watchProviders: '8|9',
      watchProviderMode: 'exclude',
      watchRegion: 'CA',
    });

    assert.strictEqual(included.status, 200);
    assert.strictEqual(excluded.status, 200);
    assert.deepStrictEqual(
      calls.map((params) => ({
        minimum: params['vote_average.gte'],
        maximum: params['vote_average.lte'],
        include: params.with_watch_providers,
        exclude: params.without_watch_providers,
        region: params.watch_region,
      })),
      [
        {
          minimum: '7.5',
          maximum: undefined,
          include: '8|9',
          exclude: undefined,
          region: 'CA',
        },
        {
          minimum: undefined,
          maximum: '8.4',
          include: undefined,
          exclude: '8|9',
          region: 'CA',
        },
      ]
    );
  });

  it('forwards genre and movie studio exclusions to TMDB discovery', async () => {
    let requestEndpoint: unknown;
    let requestParams: Record<string, unknown> | undefined;
    mockPrivate(
      ExternalAPI.prototype,
      'get',
      async (endpoint: unknown, options: unknown) => {
        const requestOptions = options as {
          params?: Record<string, unknown>;
        };
        requestEndpoint = endpoint;
        requestParams = requestOptions.params;

        return {
          page: 1,
          total_pages: 1,
          total_results: 0,
          results: [],
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/movies').query({
      genre: '18',
      excludeGenre: 'true',
      studio: '5',
      excludeStudio: 'true',
    });

    assert.strictEqual(res.status, 200, JSON.stringify(res.body));
    assert.strictEqual(requestEndpoint, '/discover/movie');
    assert.strictEqual(requestParams?.with_genres, undefined);
    assert.strictEqual(
      requestParams?.without_genres,
      '18',
      JSON.stringify(requestParams)
    );
    assert.strictEqual(requestParams?.with_companies, undefined);
    assert.strictEqual(requestParams?.without_companies, '5');
  });

  it('rejects malformed or excessive keyword fan-out before provider lookup', async () => {
    const tmdbGet = mockPrivate(ExternalAPI.prototype, 'get', async () => {
      throw new Error('TMDB should not be called for invalid keyword filters');
    });

    const agent = await login();
    const malformed = await agent
      .get('/discover/movies')
      .query({ keywords: '1,not-an-id' });
    const excessive = await agent.get('/discover/movies').query({
      keywords: Array.from({ length: 21 }, (_, index) => index + 1).join(','),
    });

    assert.strictEqual(malformed.status, 400);
    assert.match(malformed.body.message, /positive integer ids/);
    assert.strictEqual(excessive.status, 400);
    assert.match(excessive.body.message, /limited to 20 ids/);
    assert.strictEqual(
      (tmdbGet as { mock: { callCount: () => number } }).mock.callCount(),
      0
    );
  });

  it('ranks default movie discovery by quality signals within the TMDB page', async () => {
    mockPrivate(ExternalAPI.prototype, 'get', async (endpoint: unknown) => {
      assert.strictEqual(endpoint, '/discover/movie');

      return {
        page: 1,
        total_pages: 1,
        total_results: 2,
        results: [
          {
            id: 1,
            media_type: 'movie',
            title: 'Thin Popular Movie',
            original_title: 'Thin Popular Movie',
            release_date: '2026-01-01',
            adult: false,
            video: false,
            popularity: 100,
            poster_path: '/thin.jpg',
            backdrop_path: '/thin-backdrop.jpg',
            vote_count: 1,
            vote_average: 4,
            genre_ids: [],
            overview: '',
            original_language: 'en',
          },
          {
            id: 2,
            media_type: 'movie',
            title: 'Proven Movie',
            original_title: 'Proven Movie',
            release_date: '2025-01-01',
            adult: false,
            video: false,
            popularity: 20,
            poster_path: '/proven.jpg',
            backdrop_path: '/proven-backdrop.jpg',
            vote_count: 1000,
            vote_average: 8,
            genre_ids: [],
            overview: '',
            original_language: 'en',
          },
        ],
      };
    });

    const agent = await login();
    const res = await agent.get('/discover/movies');

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['Proven Movie', 'Thin Popular Movie']
    );
  });

  it('falls back to TMDB popularity sorting when an unsupported movie sort is requested', async () => {
    let callCount = 0;
    mockPrivate(
      ExternalAPI.prototype,
      'get',
      async (endpoint: unknown, options: unknown) => {
        const requestOptions = options as { params?: { sort_by?: string } };
        assert.strictEqual(endpoint, '/discover/movie');
        assert.strictEqual(requestOptions.params?.sort_by, 'popularity.desc');
        callCount += 1;

        return {
          page: 1,
          total_pages: 1,
          total_results: 0,
          results: [],
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/movies?sortBy=unsupported');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(callCount, 1);
  });

  it('accepts shuffle seeds for root movie discovery', async () => {
    mockPrivate(ExternalAPI.prototype, 'get', async (endpoint: unknown) => {
      assert.strictEqual(endpoint, '/discover/movie');

      return {
        page: 1,
        total_pages: 1,
        total_results: 1,
        results: [
          {
            id: 1,
            media_type: 'movie',
            title: 'Seeded Movie',
            original_title: 'Seeded Movie',
            release_date: '2026-01-01',
            adult: false,
            video: false,
            popularity: 20,
            poster_path: '/seeded.jpg',
            backdrop_path: '/seeded-backdrop.jpg',
            vote_count: 100,
            vote_average: 7,
            genre_ids: [],
            overview: '',
            original_language: 'en',
          },
        ],
      };
    });

    const agent = await login();
    const res = await agent.get('/discover/movies?shuffleSeed=refresh-a');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.results[0].title, 'Seeded Movie');
  });

  it('changes root movie order for different shuffle seeds', async () => {
    mockPrivate(ExternalAPI.prototype, 'get', async (endpoint: unknown) => {
      assert.strictEqual(endpoint, '/discover/movie');

      return {
        page: 1,
        total_pages: 1,
        total_results: 5,
        results: Array.from({ length: 5 }, (_, index) => ({
          id: index + 1,
          media_type: 'movie',
          title: `Movie ${index}`,
          original_title: `Movie ${index}`,
          release_date: '2026-01-01',
          adult: false,
          video: false,
          popularity: 20 - index,
          poster_path: `/movie-${index}.jpg`,
          backdrop_path: `/movie-${index}-backdrop.jpg`,
          vote_count: 100,
          vote_average: 7,
          genre_ids: [],
          overview: '',
          original_language: 'en',
        })),
      };
    });

    const agent = await login();
    const firstSeed = await agent.get('/discover/movies?shuffleSeed=refresh-a');
    const secondSeed = await agent.get(
      '/discover/movies?shuffleSeed=refresh-b'
    );
    const repeatedFirstSeed = await agent.get(
      '/discover/movies?shuffleSeed=refresh-a'
    );

    assert.strictEqual(firstSeed.status, 200);
    assert.strictEqual(secondSeed.status, 200);
    assert.strictEqual(repeatedFirstSeed.status, 200);
    assert.deepStrictEqual(
      firstSeed.body.results.map((result: { title: string }) => result.title),
      repeatedFirstSeed.body.results.map(
        (result: { title: string }) => result.title
      )
    );
    assert.notDeepStrictEqual(
      firstSeed.body.results.map((result: { title: string }) => result.title),
      secondSeed.body.results.map((result: { title: string }) => result.title)
    );
  });

  it('accepts numeric query parser values for root movie discovery', async () => {
    mockPrivate(ExternalAPI.prototype, 'get', async (endpoint: unknown) => {
      assert.strictEqual(endpoint, '/discover/movie');

      return {
        page: 1,
        total_pages: 1,
        total_results: 0,
        results: [],
      };
    });

    const agent = await login();
    const res = await agent
      .get('/discover/movies')
      .query({ page: 1, genre: 28, shuffleSeed: 'refresh-a' });

    assert.strictEqual(res.status, 200);
  });

  it('ranks movie genre discovery by quality signals within the TMDB page', async () => {
    mockPrivate(ExternalAPI.prototype, 'get', async (endpoint: unknown) => {
      if (endpoint === '/genre/movie/list') {
        return { genres: [{ id: 28, name: 'Action' }] };
      }

      assert.strictEqual(endpoint, '/discover/movie');

      return {
        page: 1,
        total_pages: 1,
        total_results: 2,
        results: [
          {
            id: 1,
            media_type: 'movie',
            title: 'Thin Genre Movie',
            original_title: 'Thin Genre Movie',
            release_date: '2026-01-01',
            adult: false,
            video: false,
            popularity: 100,
            poster_path: '/thin.jpg',
            backdrop_path: '/thin-backdrop.jpg',
            vote_count: 1,
            vote_average: 4,
            genre_ids: [28],
            overview: '',
            original_language: 'en',
          },
          {
            id: 2,
            media_type: 'movie',
            title: 'Proven Genre Movie',
            original_title: 'Proven Genre Movie',
            release_date: '2025-01-01',
            adult: false,
            video: false,
            popularity: 20,
            poster_path: '/proven.jpg',
            backdrop_path: '/proven-backdrop.jpg',
            vote_count: 1000,
            vote_average: 8,
            genre_ids: [28],
            overview: '',
            original_language: 'en',
          },
        ],
      };
    });

    const agent = await login();
    const res = await agent.get('/discover/movies/genre/28');

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['Proven Genre Movie', 'Thin Genre Movie']
    );
  });

  it('ranks keyword movie discovery by quality signals within the TMDB page', async () => {
    mockPrivate(ExternalAPI.prototype, 'get', async (endpoint: unknown) => {
      assert.strictEqual(endpoint, '/keyword/999/movies');

      return {
        page: 1,
        total_pages: 1,
        total_results: 2,
        results: [
          {
            id: 1,
            media_type: 'movie',
            title: 'Thin Keyword Movie',
            original_title: 'Thin Keyword Movie',
            release_date: '2026-01-01',
            adult: false,
            video: false,
            popularity: 100,
            poster_path: '/thin.jpg',
            backdrop_path: '/thin-backdrop.jpg',
            vote_count: 1,
            vote_average: 4,
            genre_ids: [],
            overview: '',
            original_language: 'en',
          },
          {
            id: 2,
            media_type: 'movie',
            title: 'Proven Keyword Movie',
            original_title: 'Proven Keyword Movie',
            release_date: '2025-01-01',
            adult: false,
            video: false,
            popularity: 20,
            poster_path: '/proven.jpg',
            backdrop_path: '/proven-backdrop.jpg',
            vote_count: 1000,
            vote_average: 8,
            genre_ids: [],
            overview: '',
            original_language: 'en',
          },
        ],
      };
    });

    const agent = await login();
    const res = await agent.get('/discover/keyword/999/movies');

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['Proven Keyword Movie', 'Thin Keyword Movie']
    );
  });
});

describe('GET /discover/tv', () => {
  it('complements the selected TMDB status when status exclusion is active', async () => {
    mockPrivate(
      ExternalAPI.prototype,
      'get',
      async (endpoint: unknown, options: unknown) => {
        const requestOptions = options as {
          params?: { with_status?: string };
        };
        assert.strictEqual(endpoint, '/discover/tv');
        assert.strictEqual(requestOptions.params?.with_status, '0|1|2|4|5');

        return {
          page: 1,
          total_pages: 1,
          total_results: 0,
          results: [],
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/tv?status=3&excludeStatus=true');

    assert.strictEqual(res.status, 200);
  });

  it('rejects TV status exclusion for local availability before provider lookup', async () => {
    const tmdbGet = mockPrivate(ExternalAPI.prototype, 'get', async () => {
      throw new Error('TMDB must not be called for local status exclusion');
    });
    const agent = await login();
    const res = await agent.get(
      '/discover/tv?availability=4k&status=3&excludeStatus=true'
    );

    assert.strictEqual(res.status, 400);
    assert.strictEqual(
      (tmdbGet as { mock: { callCount: () => number } }).mock.callCount(),
      0
    );
  });

  it('rejects malformed series genre IDs before provider lookup', async () => {
    mockPrivate(ExternalAPI.prototype, 'get', async () => {
      throw new Error('TMDB should not be called for malformed genre IDs');
    });

    const agent = await login();
    const res = await agent.get('/discover/tv/genre/not-a-number');

    assert.strictEqual(res.status, 404);
  });

  it('discovers locally available 4K series without depending on TMDB page order', async () => {
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: 987654,
        mediaType: MediaType.TV,
        status: MediaStatus.AVAILABLE,
        status4k: MediaStatus.PARTIALLY_AVAILABLE,
      })
    );
    const metadataRepository = getRepository(MediaSearchMetadata);
    await metadataRepository.save(
      metadataRepository.create({
        mediaId: media.id,
        title: 'Local 4K Series',
        alternateTitle: 'Local 4K Series',
        releaseDate: '2026-01-01',
        genres: 'Drama',
        runtime: '48 minutes',
        searchText: 'local 4k series drama',
      })
    );
    const tmdbGet = mockPrivate(ExternalAPI.prototype, 'get', async () => {
      throw new Error('TMDB must not be called for local availability');
    });

    try {
      const agent = await login();
      const res = await agent.get(
        '/discover/tv?availability=4k&firstAirDateGte=2026-01-01&firstAirDateLte=2026-01-01'
      );

      assert.strictEqual(res.status, 200);
      assert.ok(
        res.body.results.some(
          (result: { id: number; name: string }) =>
            result.id === 987654 && result.name === 'Local 4K Series'
        )
      );
      assert.ok(
        (tmdbGet as { mock: { callCount: () => number } }).mock.callCount() ===
          0
      );
    } finally {
      await getRepository(Media).remove(media);
    }
  });

  it('forwards a linked production country to TMDB series discovery', async () => {
    mockPrivate(
      ExternalAPI.prototype,
      'get',
      async (endpoint: unknown, options: unknown) => {
        const requestOptions = options as {
          params?: { with_origin_country?: string };
        };
        assert.strictEqual(endpoint, '/discover/tv');
        assert.strictEqual(requestOptions.params?.with_origin_country, 'CA');

        return {
          page: 1,
          total_pages: 1,
          total_results: 0,
          results: [],
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/tv?country=CA');

    assert.strictEqual(res.status, 200);
  });

  it('forwards the minimum vote count to TMDB series discovery', async () => {
    mockPrivate(
      ExternalAPI.prototype,
      'get',
      async (endpoint: unknown, options: unknown) => {
        const requestOptions = options as {
          params?: { 'vote_count.gte'?: string };
        };
        assert.strictEqual(endpoint, '/discover/tv');
        assert.strictEqual(requestOptions.params?.['vote_count.gte'], '50');

        return {
          page: 1,
          total_pages: 1,
          total_results: 0,
          results: [],
        };
      }
    );

    const agent = await login();
    const res = await agent.get(
      '/discover/tv?sortBy=vote_average.desc&voteCountGte=50'
    );

    assert.strictEqual(res.status, 200);
  });

  it('prefers the personal Discover region and keeps the previous streaming fallback', async () => {
    const agent = await login();
    const user = await getRepository(User).findOneOrFail({
      where: { email: 'admin@seerr.dev' },
      relations: { settings: true },
    });
    const preferences = user.settings ?? new UserSettings({ user });
    preferences.streamingRegion = 'US';
    const observed: unknown[] = [];
    mockPrivate(ExternalAPI.prototype, 'get', async (endpoint, options) => {
      assert.strictEqual(endpoint, '/discover/tv');
      observed.push((options as { params: { region: unknown } }).params.region);
      return { page: 1, total_pages: 1, total_results: 0, results: [] };
    });

    for (const region of ['CA', 'all', '']) {
      preferences.discoverRegion = region;
      await getRepository(UserSettings).save(preferences);
      assert.strictEqual((await agent.get('/discover/tv')).status, 200);
    }

    assert.deepEqual(observed, ['CA', '', 'US']);
  });

  it('forwards fractional series thresholds and provider exclusions to TMDB', async () => {
    mockPrivate(
      ExternalAPI.prototype,
      'get',
      async (endpoint: unknown, options: unknown) => {
        const requestOptions = options as {
          params?: Record<string, unknown>;
        };
        assert.strictEqual(endpoint, '/discover/tv');
        assert.strictEqual(requestOptions.params?.['vote_average.gte'], '6.7');
        assert.strictEqual(
          requestOptions.params?.without_watch_providers,
          '8|9'
        );
        assert.strictEqual(
          requestOptions.params?.with_watch_providers,
          undefined
        );
        assert.strictEqual(requestOptions.params?.watch_region, 'CA');

        return {
          page: 1,
          total_pages: 1,
          total_results: 0,
          results: [],
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/tv').query({
      voteAverageGte: '6.7',
      watchProviders: '8|9',
      watchProviderMode: 'exclude',
      watchRegion: 'CA',
    });

    assert.strictEqual(res.status, 200);
  });

  it('rejects malformed provider IDs, malformed regions, and exclusion without a region', async () => {
    const agent = await login();

    const badProviders = await agent
      .get('/discover/movies')
      .query({ watchProviders: '8|abc', watchRegion: 'CA' });
    const tooManyProviders = await agent.get('/discover/tv').query({
      watchProviders: Array.from({ length: 51 }, (_, index) => index + 1).join(
        '|'
      ),
      watchRegion: 'CA',
    });
    const badRegion = await agent
      .get('/discover/movies')
      .query({ watchProviders: '8', watchRegion: 'CANADA' });
    const excludeWithoutRegion = await agent
      .get('/discover/tv')
      .query({ watchProviders: '8', watchProviderMode: 'exclude' });

    for (const res of [
      badProviders,
      tooManyProviders,
      badRegion,
      excludeWithoutRegion,
    ]) {
      assert.strictEqual(res.status, 400);
    }
  });

  it('rejects malformed network IDs before provider lookup', async () => {
    mockPrivate(ExternalAPI.prototype, 'get', async () => {
      throw new Error('TMDB should not be called for malformed network IDs');
    });

    const agent = await login();
    const res = await agent.get('/discover/tv/network/not-a-number');

    assert.strictEqual(res.status, 404);
  });

  it('rejects malformed root series discovery query parameters before provider lookup', async () => {
    const tmdbGet = mockPrivate(ExternalAPI.prototype, 'get', async () => {
      throw new Error('TMDB should not be called for malformed series query');
    });

    const agent = await login();
    const languageRes = await agent.get('/discover/tv?language=en&language=fr');
    const dateRes = await agent.get('/discover/tv?firstAirDateLte=01/01/2026');
    const impossibleDateRes = await agent.get(
      '/discover/tv?firstAirDateLte=2026-13-01'
    );
    const networkRes = await agent.get('/discover/tv?network=0x10');

    assert.strictEqual(languageRes.status, 400);
    assert.match(languageRes.body.message, /Invalid discovery query/);
    assert.strictEqual(dateRes.status, 400);
    assert.match(dateRes.body.message, /Invalid discovery query/);
    assert.strictEqual(impossibleDateRes.status, 400);
    assert.match(impossibleDateRes.body.message, /Invalid discovery query/);
    assert.strictEqual(networkRes.status, 400);
    assert.match(networkRes.body.message, /positive decimal identifier/);
    assert.strictEqual(
      (tmdbGet as { mock: { callCount: () => number } }).mock.callCount(),
      0
    );
  });

  it('ranks default series discovery by quality signals within the TMDB page', async () => {
    mockPrivate(ExternalAPI.prototype, 'get', async (endpoint: unknown) => {
      assert.strictEqual(endpoint, '/discover/tv');

      return {
        page: 1,
        total_pages: 1,
        total_results: 2,
        results: [
          {
            id: 1,
            media_type: 'tv',
            name: 'Thin Popular Series',
            original_name: 'Thin Popular Series',
            origin_country: ['US'],
            first_air_date: '2026-01-01',
            popularity: 100,
            poster_path: '/thin.jpg',
            backdrop_path: '/thin-backdrop.jpg',
            vote_count: 1,
            vote_average: 4,
            genre_ids: [],
            overview: '',
            original_language: 'en',
          },
          {
            id: 2,
            media_type: 'tv',
            name: 'Proven Series',
            original_name: 'Proven Series',
            origin_country: ['US'],
            first_air_date: '2025-01-01',
            popularity: 20,
            poster_path: '/proven.jpg',
            backdrop_path: '/proven-backdrop.jpg',
            vote_count: 1000,
            vote_average: 8,
            genre_ids: [],
            overview: '',
            original_language: 'en',
          },
        ],
      };
    });

    const agent = await login();
    const res = await agent.get('/discover/tv');

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results.map((result: { name: string }) => result.name),
      ['Proven Series', 'Thin Popular Series']
    );
  });

  it('falls back to TMDB popularity sorting when an unsupported series sort is requested', async () => {
    let callCount = 0;
    mockPrivate(
      ExternalAPI.prototype,
      'get',
      async (endpoint: unknown, options: unknown) => {
        const requestOptions = options as { params?: { sort_by?: string } };
        assert.strictEqual(endpoint, '/discover/tv');
        assert.strictEqual(requestOptions.params?.sort_by, 'popularity.desc');
        callCount += 1;

        return {
          page: 1,
          total_pages: 1,
          total_results: 0,
          results: [],
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/tv?sortBy=unsupported');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(callCount, 1);
  });

  it('accepts shuffle seeds for root series discovery', async () => {
    mockPrivate(ExternalAPI.prototype, 'get', async (endpoint: unknown) => {
      assert.strictEqual(endpoint, '/discover/tv');

      return {
        page: 1,
        total_pages: 1,
        total_results: 1,
        results: [
          {
            id: 1,
            media_type: 'tv',
            name: 'Seeded Series',
            original_name: 'Seeded Series',
            origin_country: ['US'],
            first_air_date: '2026-01-01',
            popularity: 20,
            poster_path: '/seeded.jpg',
            backdrop_path: '/seeded-backdrop.jpg',
            vote_count: 100,
            vote_average: 7,
            genre_ids: [],
            overview: '',
            original_language: 'en',
          },
        ],
      };
    });

    const agent = await login();
    const res = await agent.get('/discover/tv?shuffleSeed=refresh-a');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.results[0].name, 'Seeded Series');
  });

  it('changes root series order for different shuffle seeds', async () => {
    mockPrivate(ExternalAPI.prototype, 'get', async (endpoint: unknown) => {
      assert.strictEqual(endpoint, '/discover/tv');

      return {
        page: 1,
        total_pages: 1,
        total_results: 5,
        results: Array.from({ length: 5 }, (_, index) => ({
          id: index + 1,
          media_type: 'tv',
          name: `Series ${index}`,
          original_name: `Series ${index}`,
          origin_country: ['US'],
          first_air_date: '2026-01-01',
          popularity: 20 - index,
          poster_path: `/series-${index}.jpg`,
          backdrop_path: `/series-${index}-backdrop.jpg`,
          vote_count: 100,
          vote_average: 7,
          genre_ids: [],
          overview: '',
          original_language: 'en',
        })),
      };
    });

    const agent = await login();
    const firstSeed = await agent.get('/discover/tv?shuffleSeed=refresh-a');
    const secondSeed = await agent.get('/discover/tv?shuffleSeed=refresh-b');

    assert.strictEqual(firstSeed.status, 200);
    assert.strictEqual(secondSeed.status, 200);
    assert.notDeepStrictEqual(
      firstSeed.body.results.map((result: { name: string }) => result.name),
      secondSeed.body.results.map((result: { name: string }) => result.name)
    );
  });

  it('accepts numeric query parser values for root series discovery', async () => {
    mockPrivate(ExternalAPI.prototype, 'get', async (endpoint: unknown) => {
      assert.strictEqual(endpoint, '/discover/tv');

      return {
        page: 1,
        total_pages: 1,
        total_results: 0,
        results: [],
      };
    });

    const agent = await login();
    const res = await agent
      .get('/discover/tv')
      .query({ page: 1, network: 213, shuffleSeed: 'refresh-a' });

    assert.strictEqual(res.status, 200);
  });

  it('searches series when the root series discovery query includes search text', async () => {
    mockPrivate(ExternalAPI.prototype, 'get', async (endpoint: unknown) => {
      assert.strictEqual(endpoint, '/search/tv');

      return {
        page: 1,
        total_pages: 1,
        total_results: 1,
        results: [
          {
            id: 2,
            media_type: 'tv',
            name: 'Search Result Series',
            original_name: 'Search Result Series',
            origin_country: ['US'],
            first_air_date: '2026-01-01',
            popularity: 20,
            poster_path: '/search-series.jpg',
            backdrop_path: '/search-series-backdrop.jpg',
            vote_count: 100,
            vote_average: 7,
            genre_ids: [],
            overview: '',
            original_language: 'en',
          },
        ],
      };
    });

    const agent = await login();
    const res = await agent
      .get('/discover/tv')
      .query({ search: 'search result' });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.results[0].name, 'Search Result Series');
  });

  it('drops broad series search results that do not contain every keyword', async () => {
    mockPrivate(ExternalAPI.prototype, 'get', async (endpoint: unknown) => {
      assert.strictEqual(endpoint, '/search/tv');

      const series = {
        media_type: 'tv',
        origin_country: ['US'],
        first_air_date: '2026-01-01',
        popularity: 20,
        poster_path: undefined,
        backdrop_path: undefined,
        vote_count: 100,
        vote_average: 7,
        genre_ids: [],
        overview: '',
        original_language: 'en',
      };

      return {
        page: 1,
        total_pages: 1,
        total_results: 2,
        results: [
          {
            ...series,
            id: 31,
            name: 'Star Trek',
            original_name: 'Star Trek',
          },
          {
            ...series,
            id: 32,
            name: 'Star Stories',
            original_name: 'Star Stories',
          },
        ],
      };
    });

    const agent = await login();
    const res = await agent.get('/discover/tv?search=star%20trek');

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results.map((result: { name: string }) => result.name),
      ['Star Trek']
    );
  });

  it('ranks series genre discovery by quality signals within the TMDB page', async () => {
    mockPrivate(ExternalAPI.prototype, 'get', async (endpoint: unknown) => {
      if (endpoint === '/genre/tv/list') {
        return { genres: [{ id: 18, name: 'Drama' }] };
      }

      assert.strictEqual(endpoint, '/discover/tv');

      return {
        page: 1,
        total_pages: 1,
        total_results: 2,
        results: [
          {
            id: 1,
            media_type: 'tv',
            name: 'Thin Genre Series',
            original_name: 'Thin Genre Series',
            origin_country: ['US'],
            first_air_date: '2026-01-01',
            popularity: 100,
            poster_path: '/thin.jpg',
            backdrop_path: '/thin-backdrop.jpg',
            vote_count: 1,
            vote_average: 4,
            genre_ids: [18],
            overview: '',
            original_language: 'en',
          },
          {
            id: 2,
            media_type: 'tv',
            name: 'Proven Genre Series',
            original_name: 'Proven Genre Series',
            origin_country: ['US'],
            first_air_date: '2025-01-01',
            popularity: 20,
            poster_path: '/proven.jpg',
            backdrop_path: '/proven-backdrop.jpg',
            vote_count: 1000,
            vote_average: 8,
            genre_ids: [18],
            overview: '',
            original_language: 'en',
          },
        ],
      };
    });

    const agent = await login();
    const res = await agent.get('/discover/tv/genre/18');

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results.map((result: { name: string }) => result.name),
      ['Proven Genre Series', 'Thin Genre Series']
    );
  });
});

describe('Video discovery page limits', () => {
  for (const [route, endpoint] of [
    ['/discover/movies', '/discover/movie'],
    ['/discover/tv', '/discover/tv'],
    ['/discover/trending', '/trending/all/day'],
    ['/discover/movies/upcoming', '/discover/movie'],
    ['/discover/tv/upcoming', '/discover/tv'],
  ]) {
    it(`caps the advertised total on ${route} at the last retrievable page`, async () => {
      mockPrivate(ExternalAPI.prototype, 'get', async (path, options) => {
        assert.equal(path, endpoint);
        const { page } = (options as { params: { page: number } }).params;
        assert.equal(page, 500);
        return { page, total_pages: 512, total_results: 10_240, results: [] };
      });

      const agent = await login();
      const response = await agent.get(route).query({ page: 501 });
      assert.equal(response.status, 200);
      assert.equal(response.body.page, 500);
      assert.equal(response.body.totalPages, 500);
      assert.equal(response.body.totalResults, 10_240);
    });
  }
});

describe('GET /discover/music', () => {
  it('uses the scanned local catalog for music availability filters', async () => {
    const settings = getSettings();
    const previousLidarr = settings.lidarr;
    settings.lidarr = [
      {
        id: 0,
        name: 'Lidarr MP3',
        activeProfileName: 'MP3',
      } as (typeof settings.lidarr)[number],
      {
        id: 1,
        name: 'Lidarr FLAC',
        activeProfileName: 'FLAC',
      } as (typeof settings.lidarr)[number],
    ];

    const searchAlbum = mock.method(MusicBrainz.prototype, 'searchAlbum');
    const getTopAlbums = mock.method(ListenBrainzAPI.prototype, 'getTopAlbums');
    const getFreshReleases = mock.method(
      ListenBrainzAPI.prototype,
      'getFreshReleases'
    );

    try {
      const mediaRepository = getRepository(Media);
      const [mp3Album, flacAlbum] = await mediaRepository.save([
        new Media({
          tmdbId: 0,
          mbId: '11111111-1111-4111-8111-111111111111',
          mediaType: MediaType.MUSIC,
          status: MediaStatus.AVAILABLE,
          serviceId: 0,
          availableMusicServiceIds: [0],
        }),
        new Media({
          tmdbId: 0,
          mbId: '22222222-2222-4222-8222-222222222222',
          mediaType: MediaType.MUSIC,
          status: MediaStatus.AVAILABLE,
          serviceId: 1,
          availableMusicServiceIds: [1],
        }),
      ]);
      const metadataRepository = getRepository(MediaSearchMetadata);
      await metadataRepository.save([
        metadataRepository.create({
          mediaId: mp3Album.id,
          title: 'Fast MP3 Album',
          artist: 'Local Artist',
          releaseDate: '2025-06-07',
          genres: 'Rock, Alternative',
          albumType: 'Album',
          searchText: 'fast mp3 album local artist rock alternative',
        }),
        metadataRepository.create({
          mediaId: flacAlbum.id,
          title: 'FLAC Only Album',
          artist: 'Other Artist',
          releaseDate: '2024-01-02',
          genres: 'Pop',
          albumType: 'Album',
          searchText: 'flac only album other artist pop',
        }),
      ]);

      const agent = await login();
      const res = await agent
        .get('/discover/music')
        .query({ availability: 'mp3' });

      assert.strictEqual(res.status, 200);
      assert.strictEqual(res.body.totalResults, 1);
      assert.strictEqual(res.body.results[0].title, 'Fast MP3 Album');
      assert.strictEqual(
        res.body.results[0]['artist-credit'][0].name,
        'Local Artist'
      );
      assert.deepStrictEqual(res.body.results[0].availableQualities, ['MP3']);
      assert.strictEqual(searchAlbum.mock.callCount(), 0);
      assert.strictEqual(getTopAlbums.mock.callCount(), 0);
      assert.strictEqual(getFreshReleases.mock.callCount(), 0);

      const artistId = '79239441-bfd5-4981-a70c-55c3f15c1287';
      const searchExactArtist = mock.method(
        MusicBrainz.prototype,
        'searchAlbumWithTotal',
        async ({ query }: { query: string }) => {
          assert.ok(query.includes(`arid:"${artistId}"`));
          const matches = query.includes(`rgid:"${mp3Album.mbId}"`);
          return {
            totalResults: matches ? 1 : 0,
            results: matches ? [{ id: mp3Album.mbId }] : [],
          };
        }
      );
      const [matching, excluded] = await Promise.all([
        agent.get('/discover/music').query({ availability: 'mp3', artistId }),
        agent.get('/discover/music').query({ availability: 'flac', artistId }),
      ]);
      assert.equal(matching.status, 200);
      assert.equal(matching.body.totalResults, 1);
      assert.equal(matching.body.results[0].id, mp3Album.mbId);
      assert.equal(excluded.status, 200);
      assert.equal(excluded.body.totalResults, 0);
      assert.equal(searchExactArtist.mock.callCount(), 2);
    } finally {
      settings.lidarr = previousLidarr;
    }
  });

  for (const sortBy of ['popular.week', 'release_date.desc']) {
    it(`reuses detail cover URLs for ${sortBy} without additional artwork lookups`, async () => {
      const releaseMbid = '55f7c1d9-b4f4-4c8d-a578-7d98687c4e45';
      const albumId = 'f5093c06-23e3-404f-aeaa-40f72885ee3a';
      const archive = new CoverArtArchive();
      Object.defineProperty(archive, 'fetchReleaseGroupMetadata', {
        value: async () => ({
          release: `/release/${releaseMbid}`,
          images: [{ id: 123, front: true, approved: true }],
        }),
      });
      const detailArtwork = await archive.getCoverArt(albumId);
      const getCoverArt = mock.method(
        CoverArtArchive.prototype,
        'getCoverArt',
        async () => {
          throw new Error('Discovery must not look up additional artwork');
        }
      );
      const cases = [
        {
          imageId: 123,
          releaseMbid,
          expected: `https://archive.org/download/mbid-${releaseMbid}/mbid-${releaseMbid}-123_thumb250.jpg`,
        },
        ...[undefined, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1].map(
          (imageId) => ({
            imageId,
            releaseMbid,
            expected: `https://coverartarchive.org/release/${releaseMbid}/front-250`,
          })
        ),
        {
          imageId: 123,
          releaseMbid: 'release-not-a-uuid',
          expected:
            'https://coverartarchive.org/release/release-not-a-uuid/front-250',
        },
        { imageId: 123, releaseMbid: '', expected: undefined },
      ];
      const albums = cases.map((entry, index) => ({
        artist_mbids: [`artist-cover-${index}`],
        artist_name: `Cover Artist ${index}`,
        caa_id: entry.imageId as number,
        caa_release_mbid: entry.releaseMbid,
        listen_count: 100 - index,
        release_group_mbid: index === 0 ? albumId : `album-cover-${index}`,
        release_group_name: `Cover Album ${index}`,
      }));
      mock.method(ListenBrainzAPI.prototype, 'getTopAlbums', async () => ({
        payload: {
          count: albums.length,
          from_ts: 0,
          last_updated: 0,
          offset: 0,
          range: 'week',
          release_groups: albums,
          to_ts: 0,
        },
      }));
      mock.method(ListenBrainzAPI.prototype, 'getFreshReleases', async () => ({
        payload: {
          releases: albums.map((album) => ({
            ...album,
            artist_credit_name: album.artist_name,
            release_date: '2026-05-01',
            release_group_primary_type: 'Album',
            release_group_secondary_type: '',
            release_mbid: album.caa_release_mbid,
            release_name: album.release_group_name,
            release_tags: [],
          })),
        },
      }));

      const agent = await login();
      const res = await agent.get('/discover/music').query({ sortBy });

      assert.equal(res.status, 200);
      assert.equal(res.body.results.length, cases.length);
      for (const [index, entry] of cases.entries()) {
        const album = res.body.results.find(
          (result: { title: string }) => result.title === `Cover Album ${index}`
        );
        assert.equal(album?.posterPath, entry.expected);
      }
      assert.equal(
        res.body.results.find((result: { id: string }) => result.id === albumId)
          ?.posterPath,
        detailArtwork.images[0]?.thumbnails[250]
      );
      assert.equal(getCoverArt.mock.callCount(), 0);
    });
  }

  it('rejects oversized music discovery queries before provider lookup', async () => {
    const searchAlbum = mock.method(MusicBrainz.prototype, 'searchAlbum');
    const getFreshReleases = mock.method(
      ListenBrainzAPI.prototype,
      'getFreshReleases'
    );

    const agent = await login();
    const res = await agent
      .get('/discover/music')
      .query({ query: 'x'.repeat(257) });

    assert.strictEqual(res.status, 400);
    assert.strictEqual(searchAlbum.mock.callCount(), 0);
    assert.strictEqual(getFreshReleases.mock.callCount(), 0);
  });

  it('rejects oversized music discovery filters before provider lookup', async () => {
    const searchReleaseGroupsByTag = mock.method(
      MusicBrainz.prototype,
      'searchReleaseGroupsByTag'
    );

    const agent = await login();
    const res = await agent
      .get('/discover/music')
      .query({ genre: 'x'.repeat(513) });

    assert.strictEqual(res.status, 400);
    assert.strictEqual(searchReleaseGroupsByTag.mock.callCount(), 0);
  });

  it('rejects malformed music release date filters before provider lookup', async () => {
    const searchReleaseGroupsByTag = mock.method(
      MusicBrainz.prototype,
      'searchReleaseGroupsByTag'
    );
    const getFreshReleases = mock.method(
      ListenBrainzAPI.prototype,
      'getFreshReleases'
    );

    const agent = await login();
    const res = await agent.get('/discover/music').query({
      genre: 'jazz',
      primaryReleaseDateGte: ['2026-01-01', '2026-02-01'],
    });

    assert.strictEqual(res.status, 400);
    assert.match(
      res.body.message,
      /Primary release date start must be a string/
    );
    assert.strictEqual(searchReleaseGroupsByTag.mock.callCount(), 0);
    assert.strictEqual(getFreshReleases.mock.callCount(), 0);
  });

  it('rejects non-ISO music release date filters', async () => {
    const searchReleaseGroupsByTag = mock.method(
      MusicBrainz.prototype,
      'searchReleaseGroupsByTag'
    );

    const agent = await login();
    const res = await agent.get('/discover/music').query({
      genre: 'jazz',
      primaryReleaseDateLte: '01/31/2026',
    });

    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /YYYY-MM-DD/);
    assert.strictEqual(searchReleaseGroupsByTag.mock.callCount(), 0);
  });

  it('rejects impossible music release dates before provider lookup', async () => {
    const searchReleaseGroupsByTag = mock.method(
      MusicBrainz.prototype,
      'searchReleaseGroupsByTag'
    );
    const getFreshReleases = mock.method(
      ListenBrainzAPI.prototype,
      'getFreshReleases'
    );

    const agent = await login();
    const res = await agent.get('/discover/music').query({
      genre: 'jazz',
      primaryReleaseDateGte: '2026-02-30',
    });

    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /valid YYYY-MM-DD date/);
    assert.strictEqual(searchReleaseGroupsByTag.mock.callCount(), 0);
    assert.strictEqual(getFreshReleases.mock.callCount(), 0);
  });

  it('returns MusicBrainz album search results when a query is provided', async () => {
    const freshReleaseMock = mock.method(
      ListenBrainzAPI.prototype,
      'getFreshReleases',
      async () => {
        throw new Error('ListenBrainz should not be called for music search');
      }
    );
    const searchAlbumMock = mock.method(
      MusicBrainz.prototype,
      'searchAlbumWithTotal',
      async ({
        query,
        limit,
        offset,
      }: {
        query: string;
        limit?: number;
        offset?: number;
      }) => {
        assert.match(query, /releasegroup:kind/);
        assert.strictEqual(limit, 20);
        assert.strictEqual(offset, 20);

        const fillerAlbum = {
          id: 'musicbrainz-release-group-filler',
          score: 10,
          media_type: 'album',
          title: 'Kind of Blue Filler',
          'primary-type': 'Album',
          'primary-type-id': '',
          'type-id': '',
          'first-release-date': '1958',
          'artist-credit': [
            {
              name: 'Miles Davis',
              artist: {
                id: 'artist-id',
                name: 'Miles Davis',
                'sort-name': 'Davis, Miles',
              },
            },
          ],
          posterPath: undefined,
          count: 1,
          releases: [],
          releasedate: '1958',
        };

        return {
          totalResults: 21,
          results: [
            ...Array.from({ length: 20 }, (_, index) => ({
              ...fillerAlbum,
              id: `${fillerAlbum.id}-${index}`,
            })),
            {
              id: 'musicbrainz-release-group-id',
              score: 100,
              media_type: 'album',
              title: 'Kind of Blue',
              'primary-type': 'Album',
              'primary-type-id': '',
              'type-id': '',
              'first-release-date': '1959',
              'artist-credit': [
                {
                  name: 'Miles Davis',
                  artist: {
                    id: 'artist-id',
                    name: 'Miles Davis',
                    'sort-name': 'Davis, Miles',
                  },
                },
              ],
              posterPath: undefined,
              count: 1,
              releases: [],
              releasedate: '1959',
            },
          ].slice(offset, offset! + limit!),
        };
      }
    );

    const agent = await login();
    const res = await agent.get(
      '/discover/music?query=kind%20of%20blue&page=2'
    );

    assert.strictEqual(res.status, 200);
    assert.strictEqual(freshReleaseMock.mock.callCount(), 0);
    assert.strictEqual(searchAlbumMock.mock.callCount(), 1);
    assert.strictEqual(res.body.page, 2);
    assert.strictEqual(res.body.results[0].title, 'Kind of Blue');
  });

  it('finds music by an album tag when title and artist differ', async () => {
    mock.method(
      MusicBrainz.prototype,
      'searchAlbumWithTotal',
      async ({ query }: { query: string }) => {
        assert.strictEqual(
          query,
          '(releasegroup:ambient OR artist:ambient OR tag:ambient)'
        );
        return {
          totalResults: 1,
          results: [
            {
              id: 'ambient-tagged-album',
              score: 100,
              media_type: 'album',
              title: 'A Different Album',
              'primary-type': 'Album',
              'primary-type-id': '',
              'type-id': '',
              'first-release-date': '2024',
              'artist-credit': [
                {
                  name: 'Different Artist',
                  artist: {
                    id: 'different-artist',
                    name: 'Different Artist',
                    'sort-name': 'Different Artist',
                  },
                },
              ],
              tags: [{ name: 'ambient', count: 1 }],
              posterPath: undefined,
              count: 1,
              releases: [],
              releasedate: '2024',
            },
          ],
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/music?query=ambient');

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['A Different Album']
    );
  });

  it('drops broad music results that do not contain every keyword', async () => {
    mock.method(
      MusicBrainz.prototype,
      'searchAlbumWithTotal',
      async ({ query }: { query: string }) => {
        assert.match(query, /releasegroup:microsoft/);

        const album = {
          score: 100,
          media_type: 'album',
          'primary-type': 'Album',
          'primary-type-id': '',
          'type-id': '',
          'first-release-date': '2026',
          posterPath: undefined,
          count: 1,
          releases: [],
          releasedate: '2026',
          tags: [],
        };

        return {
          totalResults: 2,
          results: [
            {
              ...album,
              id: 'relevant-album',
              title: 'Microsoft Windows Sounds',
              'artist-credit': [
                {
                  name: 'System Artist',
                  artist: {
                    id: 'system-artist',
                    name: 'System Artist',
                    'sort-name': 'System Artist',
                  },
                },
              ],
            },
            {
              ...album,
              id: 'broad-album',
              title: 'Windows at Night',
              'artist-credit': [
                {
                  name: 'Novel Band',
                  artist: {
                    id: 'novel-band',
                    name: 'Novel Band',
                    'sort-name': 'Novel Band',
                  },
                },
              ],
            },
          ],
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/music?query=microsoft%20windows');

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['Microsoft Windows Sounds']
    );
  });

  it('exposes every scanned Lidarr quality for discovery filtering', async () => {
    const settings = getSettings();
    const previousLidarr = settings.lidarr;
    settings.lidarr = [
      {
        id: 0,
        name: 'Lidarr MP3',
        activeProfileName: 'MP3',
      } as (typeof settings.lidarr)[number],
      {
        id: 2,
        name: 'Lidarr FLAC',
        activeProfileName: 'FLAC',
      } as (typeof settings.lidarr)[number],
    ];

    try {
      await getRepository(Media).save(
        new Media({
          tmdbId: 0,
          mbId: 'quality-available-album',
          mediaType: MediaType.MUSIC,
          status: MediaStatus.AVAILABLE,
          serviceId: 2,
          availableMusicServiceIds: [0, 2],
        })
      );
      mock.method(MusicBrainz.prototype, 'searchAlbumWithTotal', async () => ({
        totalResults: 1,
        results: [
          {
            id: 'quality-available-album',
            title: 'Quality Available Album',
            score: 100,
            media_type: 'album',
            'primary-type': 'Album',
            'primary-type-id': '',
            'type-id': '',
            'first-release-date': '2026',
            posterPath: undefined,
            count: 1,
            releases: [],
            releasedate: '2026',
            tags: [],
            'artist-credit': [
              {
                name: 'Quality Artist',
                artist: {
                  id: 'quality-artist',
                  name: 'Quality Artist',
                  'sort-name': 'Quality Artist',
                },
              },
            ],
          },
        ],
      }));

      const agent = await login();
      const res = await agent.get('/discover/music?query=quality%20available');

      assert.strictEqual(res.status, 200);
      assert.deepStrictEqual(res.body.results[0].availableQualities, [
        'MP3',
        'FLAC',
      ]);
    } finally {
      settings.lidarr = previousLidarr;
    }
  });

  it('pages and sorts music discovery results', async () => {
    let freshReleaseOffset: number | undefined;
    let freshReleaseCount: number | undefined;
    mock.method(
      ListenBrainzAPI.prototype,
      'getFreshReleases',
      async ({ offset, count }: { offset: number; count: number }) => {
        freshReleaseOffset = offset;
        freshReleaseCount = count;

        return {
          payload: {
            releases: [
              ...Array.from({ length: 40 }, (_, index) => ({
                artist_credit_name: 'Window Filler Artist',
                artist_mbids: [`artist-filler-${index}`],
                caa_id: index,
                caa_release_mbid: `release-filler-${index}`,
                listen_count: 1,
                release_date: '2026-04-01',
                release_group_mbid: `album-filler-${index}`,
                release_group_primary_type: 'Album',
                release_group_secondary_type: '',
                release_mbid: `release-filler-${index}`,
                release_name: `Filler Album ${index}`,
                release_tags: [],
              })),
              {
                artist_credit_name: 'Later Artist',
                artist_mbids: ['artist-later'],
                caa_id: 1,
                caa_release_mbid: 'release-later',
                listen_count: 5,
                release_date: '2026-05-10',
                release_group_mbid: 'album-later',
                release_group_primary_type: 'Album',
                release_group_secondary_type: '',
                release_mbid: 'release-later',
                release_name: 'Later Album',
                release_tags: [],
              },
              {
                artist_credit_name: 'Earlier Artist',
                artist_mbids: ['artist-earlier'],
                caa_id: 2,
                caa_release_mbid: 'release-earlier',
                listen_count: 3,
                release_date: '2026-05-01',
                release_group_mbid: 'album-earlier',
                release_group_primary_type: 'EP',
                release_group_secondary_type: '',
                release_mbid: 'release-earlier',
                release_name: 'Earlier Album',
                release_tags: [],
              },
            ],
          },
        };
      }
    );

    const agent = await login();
    const res = await agent.get(
      '/discover/music?days=30&sortBy=release_date.asc&page=3'
    );

    assert.strictEqual(res.status, 200);
    assert.strictEqual(freshReleaseOffset, 0);
    assert.strictEqual(freshReleaseCount, 100);
    assert.strictEqual(res.body.page, 3);
    assert.strictEqual(res.body.totalPages, 3);
    assert.strictEqual(res.body.totalResults, 42);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['Earlier Album', 'Later Album']
    );
  });

  it('applies release type, genre, and year filters to music searches', async () => {
    mock.method(
      MusicBrainz.prototype,
      'searchAlbumWithTotal',
      async ({ query }: { query: string }) => {
        assert.match(query, /primarytype:"Album"/);
        assert.match(query, /tag:"jazz"/);
        assert.match(query, /firstreleasedate:\[2024-01-01 TO 2024-12-31\]/);
        return {
          totalResults: 1,
          results: [
            {
              id: 'matching-album',
              score: 100,
              media_type: 'album',
              title: 'Matching Album',
              'primary-type': 'Album',
              'primary-type-id': '',
              'type-id': '',
              'first-release-date': '2024-06-01',
              'artist-credit': [],
              posterPath: undefined,
              count: 1,
              releases: [],
              releasedate: '2024-06-01',
              tags: [
                { count: 5, name: 'jazz' },
                { count: 4, name: 'blue' },
              ],
            },
          ],
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/music').query({
      query: 'blue',
      genre: 'jazz',
      releaseType: 'Album',
      primaryReleaseDateGte: '2024-01-01',
      primaryReleaseDateLte: '2024-12-31',
    });

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['Matching Album']
    );
  });

  it('returns all-time ListenBrainz top albums for most-listened music discovery', async () => {
    const topAlbumsMock = mock.method(
      ListenBrainzAPI.prototype,
      'getTopAlbums',
      async ({ range }: { range: string }) => {
        assert.strictEqual(range, 'all_time');

        return {
          payload: {
            count: 2,
            from_ts: 0,
            last_updated: 0,
            offset: 0,
            range,
            to_ts: 0,
            release_groups: [
              {
                artist_mbids: ['artist-most-listened'],
                artist_name: 'Most Listened Artist',
                caa_id: 1,
                caa_release_mbid: 'release-most-listened',
                listen_count: 900,
                release_group_mbid: 'album-most-listened',
                release_group_name: 'Most Listened Album',
              },
              {
                artist_mbids: ['artist-second'],
                artist_name: 'Second Artist',
                caa_id: 2,
                caa_release_mbid: 'release-second',
                listen_count: 800,
                release_group_mbid: 'album-second',
                release_group_name: 'Second Album',
              },
            ],
          },
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/music?sortBy=listen_count.desc');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(topAlbumsMock.mock.callCount(), 1);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['Most Listened Album', 'Second Album']
    );
  });

  it('returns ListenBrainz top albums for popular music discovery', async () => {
    const topAlbumsMock = mock.method(
      ListenBrainzAPI.prototype,
      'getTopAlbums',
      async ({
        range,
        offset,
        count,
      }: {
        range: string;
        offset: number;
        count: number;
      }) => {
        assert.strictEqual(range, 'week');
        assert.strictEqual(offset, 0);
        assert.strictEqual(count, 100);

        return {
          payload: {
            count: 2,
            from_ts: 0,
            last_updated: 0,
            offset: 0,
            range,
            to_ts: 0,
            release_groups: [
              {
                artist_mbids: ['artist-popular'],
                artist_name: 'Popular Artist',
                caa_id: 1,
                caa_release_mbid: 'release-popular',
                listen_count: 500,
                release_group_mbid: 'album-popular',
                release_group_name: 'Popular Album',
              },
              {
                artist_mbids: ['artist-second'],
                artist_name: 'Second Artist',
                caa_id: 2,
                caa_release_mbid: 'release-second',
                listen_count: 300,
                release_group_mbid: 'album-second',
                release_group_name: 'Second Album',
              },
            ],
          },
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/music?sortBy=popular.week');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(topAlbumsMock.mock.callCount(), 1);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['Popular Album', 'Second Album']
    );
  });

  it('diversifies popular music chart discovery by artist', async () => {
    mock.method(ListenBrainzAPI.prototype, 'getTopAlbums', async () => ({
      payload: {
        count: 4,
        from_ts: 0,
        last_updated: 0,
        offset: 0,
        range: 'week',
        to_ts: 0,
        release_groups: [
          {
            artist_mbids: ['artist-one'],
            artist_name: 'Artist One',
            caa_release_mbid: 'release-artist-one-a',
            listen_count: 9000,
            release_group_mbid: 'album-artist-one-a',
            release_group_name: 'Artist One Album A',
          },
          {
            artist_mbids: ['artist-one'],
            artist_name: 'Artist One',
            caa_release_mbid: 'release-artist-one-b',
            listen_count: 8000,
            release_group_mbid: 'album-artist-one-b',
            release_group_name: 'Artist One Album B',
          },
          {
            artist_mbids: ['artist-one'],
            artist_name: 'Artist One',
            caa_release_mbid: 'release-artist-one-c',
            listen_count: 7000,
            release_group_mbid: 'album-artist-one-c',
            release_group_name: 'Artist One Album C',
          },
          {
            artist_mbids: ['artist-two'],
            artist_name: 'Artist Two',
            caa_release_mbid: 'release-artist-two',
            listen_count: 1,
            release_group_mbid: 'album-artist-two',
            release_group_name: 'Artist Two Album',
          },
        ],
      },
    }));

    const agent = await login();
    const res = await agent.get('/discover/music?sortBy=popular.week');

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results
        .slice(0, 3)
        .map((result: { title: string }) => result.title),
      ['Artist One Album A', 'Artist One Album B', 'Artist Two Album']
    );
  });

  it('ranks MusicBrainz genre discovery results by score and metadata', async () => {
    const searchByTagMock = mock.method(
      MusicBrainz.prototype,
      'searchReleaseGroupsByTag',
      async ({ tags }: { tags: string[] }) => {
        assert.deepStrictEqual(tags, ['jazz']);

        return {
          totalCount: 2,
          releaseGroups: [
            {
              id: 'album-low-score',
              score: 1,
              media_type: 'album',
              title: 'Low Score Album',
              'primary-type': 'Single',
              'first-release-date': '2026-05-01',
              'artist-credit': [
                {
                  name: 'Low Score Artist',
                  artist: {
                    id: 'artist-low-score',
                    name: 'Low Score Artist',
                    'sort-name': 'Low Score Artist',
                  },
                },
              ],
              posterPath: undefined,
            },
            {
              id: 'album-high-score',
              score: 100,
              media_type: 'album',
              title: 'High Score Album',
              'primary-type': 'Album',
              'first-release-date': '2025-05-01',
              'artist-credit': [
                {
                  name: 'High Score Artist',
                  artist: {
                    id: 'artist-high-score',
                    name: 'High Score Artist',
                    'sort-name': 'High Score Artist',
                  },
                },
              ],
              posterPath: 'https://cover.example/high-score.jpg',
            },
          ],
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/music?genre=jazz&sortBy=ranked');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(searchByTagMock.mock.callCount(), 1);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['High Score Album', 'Low Score Album']
    );
  });

  it('diversifies ranked MusicBrainz genre discovery results by artist', async () => {
    mock.method(
      MusicBrainz.prototype,
      'searchReleaseGroupsByTag',
      async ({ tags }: { tags: string[] }) => {
        assert.deepStrictEqual(tags, ['jazz']);

        return {
          totalCount: 4,
          releaseGroups: [
            {
              id: 'album-artist-one-a',
              score: 100,
              media_type: 'album',
              title: 'Artist One Album A',
              'primary-type': 'Album',
              'first-release-date': '2026-05-01',
              'artist-credit': [
                {
                  name: 'Artist One',
                  artist: {
                    id: 'artist-one',
                    name: 'Artist One',
                    'sort-name': 'Artist One',
                  },
                },
              ],
              posterPath: 'https://cover.example/one-a.jpg',
            },
            {
              id: 'album-artist-one-b',
              score: 90,
              media_type: 'album',
              title: 'Artist One Album B',
              'primary-type': 'Album',
              'first-release-date': '2026-04-01',
              'artist-credit': [
                {
                  name: 'Artist One',
                  artist: {
                    id: 'artist-one',
                    name: 'Artist One',
                    'sort-name': 'Artist One',
                  },
                },
              ],
              posterPath: 'https://cover.example/one-b.jpg',
            },
            {
              id: 'album-artist-one-c',
              score: 80,
              media_type: 'album',
              title: 'Artist One Album C',
              'primary-type': 'Album',
              'first-release-date': '2026-03-01',
              'artist-credit': [
                {
                  name: 'Artist One',
                  artist: {
                    id: 'artist-one',
                    name: 'Artist One',
                    'sort-name': 'Artist One',
                  },
                },
              ],
              posterPath: 'https://cover.example/one-c.jpg',
            },
            {
              id: 'album-artist-two',
              score: 1,
              media_type: 'album',
              title: 'Artist Two Album',
              'primary-type': 'Album',
              'first-release-date': '2025-01-01',
              'artist-credit': [
                {
                  name: 'Artist Two',
                  artist: {
                    id: 'artist-two',
                    name: 'Artist Two',
                    'sort-name': 'Artist Two',
                  },
                },
              ],
              posterPath: undefined,
            },
          ],
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/music?genre=jazz&sortBy=ranked');

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results
        .slice(0, 3)
        .map((result: { title: string }) => result.title),
      ['Artist One Album A', 'Artist One Album B', 'Artist Two Album']
    );
  });

  it('ranks fresh music discovery results by listens, recency, and metadata', async () => {
    mock.method(ListenBrainzAPI.prototype, 'getFreshReleases', async () => ({
      payload: {
        releases: [
          {
            artist_credit_name: 'Unknown Artist',
            artist_mbids: ['artist-obscure'],
            caa_id: 0,
            caa_release_mbid: '',
            listen_count: 1,
            release_date: '2026-05-01',
            release_group_mbid: 'album-obscure',
            release_group_primary_type: 'Album',
            release_group_secondary_type: '',
            release_mbid: 'release-obscure',
            release_name: 'Obscure Single',
            release_tags: [],
          },
          {
            artist_credit_name: 'Known Artist',
            artist_mbids: ['artist-known'],
            caa_id: 1,
            caa_release_mbid: 'release-known',
            listen_count: 100,
            release_date: '2026-04-25',
            release_group_mbid: 'album-known',
            release_group_primary_type: 'Album',
            release_group_secondary_type: '',
            release_mbid: 'release-known',
            release_name: 'Known Album',
            release_tags: [],
          },
        ],
      },
    }));

    const agent = await login();
    const res = await agent.get('/discover/music?sortBy=ranked&days=14');

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['Known Album', 'Obscure Single']
    );
  });

  it('diversifies ranked fresh music discovery results by artist', async () => {
    mock.method(ListenBrainzAPI.prototype, 'getFreshReleases', async () => ({
      payload: {
        releases: [
          {
            artist_credit_name: 'Artist One',
            artist_mbids: ['artist-one'],
            caa_id: 1,
            caa_release_mbid: 'release-artist-one-a',
            listen_count: 9000,
            release_date: '2026-05-01',
            release_group_mbid: 'album-artist-one-a',
            release_group_primary_type: 'Album',
            release_group_secondary_type: '',
            release_mbid: 'release-artist-one-a',
            release_name: 'Artist One Album A',
            release_tags: [],
          },
          {
            artist_credit_name: 'Artist One',
            artist_mbids: ['artist-one'],
            caa_id: 1,
            caa_release_mbid: 'release-artist-one-b',
            listen_count: 8000,
            release_date: '2026-04-01',
            release_group_mbid: 'album-artist-one-b',
            release_group_primary_type: 'Album',
            release_group_secondary_type: '',
            release_mbid: 'release-artist-one-b',
            release_name: 'Artist One Album B',
            release_tags: [],
          },
          {
            artist_credit_name: 'Artist One',
            artist_mbids: ['artist-one'],
            caa_id: 1,
            caa_release_mbid: 'release-artist-one-c',
            listen_count: 7000,
            release_date: '2026-03-01',
            release_group_mbid: 'album-artist-one-c',
            release_group_primary_type: 'Album',
            release_group_secondary_type: '',
            release_mbid: 'release-artist-one-c',
            release_name: 'Artist One Album C',
            release_tags: [],
          },
          {
            artist_credit_name: 'Artist Two',
            artist_mbids: ['artist-two'],
            caa_id: 1,
            caa_release_mbid: 'release-artist-two',
            listen_count: 1,
            release_date: '2026-02-01',
            release_group_mbid: 'album-artist-two',
            release_group_primary_type: 'Album',
            release_group_secondary_type: '',
            release_mbid: 'release-artist-two',
            release_name: 'Artist Two Album',
            release_tags: [],
          },
        ],
      },
    }));

    const agent = await login();
    const res = await agent.get('/discover/music?sortBy=ranked&days=14');

    assert.strictEqual(res.status, 200);
    const titles = res.body.results
      .slice(0, 3)
      .map((result: { title: string }) => result.title);

    assert.strictEqual(
      titles.filter((title: string) => title.startsWith('Artist One')).length,
      2
    );
    assert.ok(titles.includes('Artist Two Album'));
  });

  it('blends ListenBrainz charts and fresh releases for default ranked music discovery', async () => {
    const topAlbumsMock = mock.method(
      ListenBrainzAPI.prototype,
      'getTopAlbums',
      async () => ({
        payload: {
          count: 2,
          release_groups: [
            {
              artist_mbids: ['artist-charted'],
              artist_name: 'Charted Artist',
              caa_release_mbid: 'release-charted',
              listen_count: 5000,
              release_group_mbid: 'album-charted',
              release_group_name: 'Charted Album',
            },
          ],
        },
      })
    );
    const freshReleasesMock = mock.method(
      ListenBrainzAPI.prototype,
      'getFreshReleases',
      async () => ({
        payload: {
          releases: [
            {
              artist_credit_name: 'Fresh Artist',
              artist_mbids: ['artist-fresh'],
              caa_id: 1,
              caa_release_mbid: 'release-fresh',
              listen_count: 5,
              release_date: '2026-05-01',
              release_group_mbid: 'album-fresh',
              release_group_primary_type: 'Album',
              release_group_secondary_type: '',
              release_mbid: 'release-fresh',
              release_name: 'Fresh Album',
              release_tags: [],
            },
          ],
        },
      })
    );

    const agent = await login();
    const res = await agent.get('/discover/music?sortBy=ranked');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(topAlbumsMock.mock.callCount(), 1);
    assert.strictEqual(freshReleasesMock.mock.callCount(), 1);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['Charted Album', 'Fresh Album']
    );
  });

  it('keeps ranked music results when another source stalls', async () => {
    mock.method(ListenBrainzAPI.prototype, 'getTopAlbums', async () => ({
      payload: {
        count: 1,
        release_groups: [
          {
            artist_mbids: ['artist-charted'],
            artist_name: 'Charted Artist',
            caa_release_mbid: 'release-charted',
            listen_count: 5000,
            release_group_mbid: 'album-charted',
            release_group_name: 'Charted Album',
          },
        ],
      },
    }));
    mock.method(
      ListenBrainzAPI.prototype,
      'getFreshReleases',
      async () => new Promise(() => {})
    );

    const agent = await login();
    const res = await agent.get('/discover/music?sortBy=ranked');

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['Charted Album']
    );
  });

  it('skips ListenBrainz chart albums without release group ids', async () => {
    mock.method(ListenBrainzAPI.prototype, 'getTopAlbums', async () => ({
      payload: {
        count: 2,
        release_groups: [
          {
            artist_mbids: ['artist-missing'],
            artist_name: 'Missing Id Artist',
            caa_release_mbid: 'release-missing',
            listen_count: 6000,
            release_group_mbid: null as unknown as string,
            release_group_name: 'Missing Id Album',
          },
          {
            artist_mbids: ['artist-valid'],
            artist_name: 'Valid Artist',
            caa_release_mbid: 'release-valid',
            listen_count: 5000,
            release_group_mbid: 'album-valid',
            release_group_name: 'Valid Album',
          },
        ],
      },
    }));
    mock.method(ListenBrainzAPI.prototype, 'getFreshReleases', async () => ({
      payload: { releases: [] },
    }));

    const agent = await login();
    const res = await agent.get('/discover/music?sortBy=ranked');

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['Valid Album']
    );
  });

  it('accepts shuffle seeds for ranked music discovery', async () => {
    mock.method(ListenBrainzAPI.prototype, 'getTopAlbums', async () => ({
      payload: {
        count: 1,
        release_groups: [
          {
            artist_mbids: ['artist-charted'],
            artist_name: 'Charted Artist',
            caa_release_mbid: '',
            listen_count: 5000,
            release_group_mbid: 'album-charted',
            release_group_name: 'Charted Album',
          },
        ],
      },
    }));
    mock.method(ListenBrainzAPI.prototype, 'getFreshReleases', async () => ({
      payload: { releases: [] },
    }));

    const agent = await login();
    const res = await agent.get(
      '/discover/music?sortBy=ranked&shuffleSeed=refresh-a'
    );

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.results[0].title, 'Charted Album');
  });

  it('changes ranked music order for different shuffle seeds', async () => {
    mock.method(ListenBrainzAPI.prototype, 'getTopAlbums', async () => ({
      payload: {
        count: 5,
        release_groups: Array.from({ length: 5 }, (_, index) => ({
          artist_mbids: [`artist-${index}`],
          artist_name: `Artist ${index}`,
          caa_release_mbid: '',
          listen_count: 5000 - index,
          release_group_mbid: `album-${index}`,
          release_group_name: `Album ${index}`,
        })),
      },
    }));
    mock.method(ListenBrainzAPI.prototype, 'getFreshReleases', async () => ({
      payload: { releases: [] },
    }));

    const agent = await login();
    const firstSeed = await agent.get(
      '/discover/music?sortBy=ranked&shuffleSeed=refresh-a'
    );
    const secondSeed = await agent.get(
      '/discover/music?sortBy=ranked&shuffleSeed=refresh-b'
    );

    assert.strictEqual(firstSeed.status, 200);
    assert.strictEqual(secondSeed.status, 200);
    assert.notDeepStrictEqual(
      firstSeed.body.results.map((result: { title: string }) => result.title),
      secondSeed.body.results.map((result: { title: string }) => result.title)
    );
  });

  it('keeps richer metadata when ranked music sources return the same album', async () => {
    mock.method(ListenBrainzAPI.prototype, 'getTopAlbums', async () => ({
      payload: {
        count: 1,
        release_groups: [
          {
            artist_mbids: ['artist-duplicate'],
            artist_name: 'Duplicate Artist',
            caa_release_mbid: '',
            listen_count: 5000,
            release_group_mbid: 'album-duplicate',
            release_group_name: 'Duplicate Chart Album',
          },
        ],
      },
    }));
    mock.method(ListenBrainzAPI.prototype, 'getFreshReleases', async () => ({
      payload: {
        releases: [
          {
            artist_credit_name: 'Duplicate Artist',
            artist_mbids: ['artist-duplicate'],
            caa_id: 1,
            caa_release_mbid: 'release-duplicate',
            listen_count: 25,
            release_date: '2026-05-01',
            release_group_mbid: 'album-duplicate',
            release_group_primary_type: 'Album',
            release_group_secondary_type: '',
            release_mbid: 'release-duplicate',
            release_name: 'Duplicate Fresh Album',
            release_tags: [],
          },
        ],
      },
    }));

    const agent = await login();
    const res = await agent.get('/discover/music?sortBy=ranked');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.results.length, 1);
    assert.strictEqual(res.body.results[0].title, 'Duplicate Chart Album');
    assert.strictEqual(res.body.results[0]['first-release-date'], '2026-05-01');
    assert.strictEqual(
      res.body.results[0].posterPath,
      'https://coverartarchive.org/release/release-duplicate/front-250'
    );
  });

  it('diversifies default ranked music discovery by artist', async () => {
    mock.method(ListenBrainzAPI.prototype, 'getTopAlbums', async () => ({
      payload: {
        count: 4,
        release_groups: [
          {
            artist_mbids: ['artist-one'],
            artist_name: 'Artist One',
            caa_release_mbid: 'release-artist-one-a',
            listen_count: 9000,
            release_group_mbid: 'album-artist-one-a',
            release_group_name: 'Artist One Album A',
          },
          {
            artist_mbids: ['artist-one'],
            artist_name: 'Artist One',
            caa_release_mbid: 'release-artist-one-b',
            listen_count: 8000,
            release_group_mbid: 'album-artist-one-b',
            release_group_name: 'Artist One Album B',
          },
          {
            artist_mbids: ['artist-one'],
            artist_name: 'Artist One',
            caa_release_mbid: 'release-artist-one-c',
            listen_count: 7000,
            release_group_mbid: 'album-artist-one-c',
            release_group_name: 'Artist One Album C',
          },
          {
            artist_mbids: ['artist-two'],
            artist_name: 'Artist Two',
            caa_release_mbid: 'release-artist-two',
            listen_count: 1,
            release_group_mbid: 'album-artist-two',
            release_group_name: 'Artist Two Album',
          },
        ],
      },
    }));
    mock.method(ListenBrainzAPI.prototype, 'getFreshReleases', async () => ({
      payload: {
        releases: [],
      },
    }));

    const agent = await login();
    const res = await agent.get('/discover/music?sortBy=ranked');

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results
        .slice(0, 3)
        .map((result: { title: string }) => result.title),
      ['Artist One Album A', 'Artist One Album B', 'Artist Two Album']
    );
  });

  it('uses fresh releases for ranked music discovery when charts are unavailable', async () => {
    mock.method(ListenBrainzAPI.prototype, 'getTopAlbums', async () => {
      throw new Error('charts unavailable');
    });
    const freshReleasesMock = mock.method(
      ListenBrainzAPI.prototype,
      'getFreshReleases',
      async () => ({
        payload: {
          releases: [
            {
              artist_credit_name: 'Fresh Only Artist',
              artist_mbids: ['artist-fresh-only'],
              caa_id: 1,
              caa_release_mbid: 'release-fresh-only',
              listen_count: 25,
              release_date: '2026-05-01',
              release_group_mbid: 'album-fresh-only',
              release_group_primary_type: 'Album',
              release_group_secondary_type: '',
              release_mbid: 'release-fresh-only',
              release_name: 'Fresh Only Album',
              release_tags: [],
            },
          ],
        },
      })
    );

    const agent = await login();
    const res = await agent.get('/discover/music?sortBy=ranked');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(freshReleasesMock.mock.callCount(), 1);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['Fresh Only Album']
    );
  });

  it('uses chart albums for ranked music discovery when fresh releases are unavailable', async () => {
    const topAlbumsMock = mock.method(
      ListenBrainzAPI.prototype,
      'getTopAlbums',
      async () => ({
        payload: {
          count: 1,
          release_groups: [
            {
              artist_mbids: ['artist-chart-only'],
              artist_name: 'Chart Only Artist',
              caa_release_mbid: 'release-chart-only',
              listen_count: 5000,
              release_group_mbid: 'album-chart-only',
              release_group_name: 'Chart Only Album',
            },
          ],
        },
      })
    );
    mock.method(ListenBrainzAPI.prototype, 'getFreshReleases', async () => {
      throw new Error('fresh releases unavailable');
    });

    const agent = await login();
    const res = await agent.get('/discover/music?sortBy=ranked');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(topAlbumsMock.mock.callCount(), 1);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['Chart Only Album']
    );
  });

  it('falls back to MusicBrainz tags when ranked music sources are empty', async () => {
    mock.method(ListenBrainzAPI.prototype, 'getTopAlbums', async () => ({
      payload: {
        count: 0,
        release_groups: [],
      },
    }));
    mock.method(ListenBrainzAPI.prototype, 'getFreshReleases', async () => ({
      payload: {
        releases: [],
      },
    }));
    const searchByTagMock = mock.method(
      MusicBrainz.prototype,
      'searchReleaseGroupsByTag',
      async ({ tags }: { tags: string[] }) => ({
        totalCount: 1,
        releaseGroups: [
          {
            id: `album-${tags[0]}`,
            score: 100,
            media_type: 'album',
            title: `${tags[0]} Album`,
            'primary-type': 'Album',
            'first-release-date': '2026-01-01',
            'artist-credit': [
              {
                name: `${tags[0]} Artist`,
                artist: {
                  id: `artist-${tags[0]}`,
                  name: `${tags[0]} Artist`,
                  'sort-name': `${tags[0]} Artist`,
                },
              },
            ],
            posterPath: `https://cover.example/${tags[0]}.jpg`,
          },
        ],
      })
    );

    const agent = await login();
    const res = await agent.get('/discover/music?sortBy=ranked');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(searchByTagMock.mock.callCount(), 4);
    assert.strictEqual(res.body.results.length, 4);
  });

  it('falls back to ranked music discovery when an unsupported sort is requested', async () => {
    const topAlbumsMock = mock.method(
      ListenBrainzAPI.prototype,
      'getTopAlbums',
      async () => {
        throw new Error('top albums should not be called for invalid sorts');
      }
    );
    mock.method(ListenBrainzAPI.prototype, 'getFreshReleases', async () => ({
      payload: {
        releases: [
          {
            artist_credit_name: 'Low Signal Artist',
            artist_mbids: ['artist-low-signal'],
            caa_id: 0,
            caa_release_mbid: '',
            listen_count: 1,
            release_date: '2026-05-01',
            release_group_mbid: 'album-low-signal',
            release_group_primary_type: 'Album',
            release_group_secondary_type: '',
            release_mbid: 'release-low-signal',
            release_name: 'Low Signal Single',
            release_tags: [],
          },
          {
            artist_credit_name: 'High Signal Artist',
            artist_mbids: ['artist-high-signal'],
            caa_id: 1,
            caa_release_mbid: 'release-high-signal',
            listen_count: 500,
            release_date: '2026-04-01',
            release_group_mbid: 'album-high-signal',
            release_group_primary_type: 'Album',
            release_group_secondary_type: '',
            release_mbid: 'release-high-signal',
            release_name: 'High Signal Album',
            release_tags: [],
          },
        ],
      },
    }));

    const agent = await login();
    const res = await agent.get('/discover/music?sortBy=unsupported&days=14');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(topAlbumsMock.mock.callCount(), 0);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['High Signal Album', 'Low Signal Single']
    );
  });

  it('falls back to a seven day window when a wider ListenBrainz query fails', async () => {
    const freshReleaseMock = mock.method(
      ListenBrainzAPI.prototype,
      'getFreshReleases',
      async ({ days }: { days: number }) => {
        if (days > 7) {
          throw new Error('upstream failed');
        }

        return {
          payload: {
            releases: [
              {
                artist_credit_name: 'Fallback Artist',
                artist_mbids: ['artist-fallback'],
                caa_id: 1,
                caa_release_mbid: 'release-fallback',
                listen_count: 1,
                release_date: '2026-05-08',
                release_group_mbid: 'album-fallback',
                release_group_primary_type: 'Single',
                release_group_secondary_type: '',
                release_mbid: 'release-fallback',
                release_name: 'Fallback Album',
                release_tags: [],
              },
            ],
          },
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/music?days=90');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(freshReleaseMock.mock.callCount(), 2);
    assert.strictEqual(res.body.results[0].title, 'Fallback Album');
  });

  it('returns an empty result set when ListenBrainz is unavailable', async () => {
    mock.method(ListenBrainzAPI.prototype, 'getTopAlbums', async () => {
      throw new Error('provider unavailable');
    });
    mock.method(ListenBrainzAPI.prototype, 'getFreshReleases', async () => {
      throw new Error('provider unavailable');
    });
    mock.method(MusicBrainz.prototype, 'searchReleaseGroupsByTag', async () => {
      throw new Error('fallback provider unavailable');
    });

    const agent = await login();
    const res = await agent.get('/discover/music?page=2');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.page, 2);
    assert.strictEqual(res.body.totalPages, 1);
    assert.strictEqual(res.body.totalResults, 0);
    assert.deepStrictEqual(res.body.results, []);
  });

  it('returns a retryable error when MusicBrainz search is unavailable', async () => {
    mock.method(MusicBrainz.prototype, 'searchAlbumWithTotal', async () => {
      throw new Error('provider unavailable');
    });

    const agent = await login();
    const res = await agent.get('/discover/music?query=kind%20of%20blue');

    assert.strictEqual(res.status, 503);
    assert.match(res.body.message, /temporarily unavailable/);
  });

  it('only exposes the current user watchlist state on music results', async () => {
    mock.method(ListenBrainzAPI.prototype, 'getFreshReleases', async () => ({
      payload: {
        releases: [
          {
            artist_credit_name: 'Watched By Someone Else',
            artist_mbids: ['artist-other-user'],
            caa_id: 1,
            caa_release_mbid: 'release-other-user',
            listen_count: 1,
            release_date: '2026-05-08',
            release_group_mbid: 'album-other-user',
            release_group_primary_type: 'Album',
            release_group_secondary_type: '',
            release_mbid: 'release-other-user',
            release_name: 'Other User Album',
            release_tags: [],
          },
        ],
      },
    }));

    const otherUser = await getRepository(User).save(
      new User({
        email: 'other-music-watchlist@example.com',
        username: 'other-music-watchlist',
        plexUsername: 'other-music-watchlist',
        userType: UserType.LOCAL,
        avatar: '',
      })
    );
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: 0,
        mbId: 'album-other-user',
        mediaType: MediaType.MUSIC,
        serviceUrl: 'http://lidarr.internal/album/1',
        externalServiceSlug: 'other-user-album',
        ratingKey: 'plex-music-key',
      })
    );
    await getRepository(Watchlist).save(
      new Watchlist({
        mbId: 'album-other-user',
        mediaType: MediaType.MUSIC,
        title: 'Other User Album',
        requestedBy: otherUser,
        media,
      })
    );
    await getRepository(MediaRequest).save([
      new MediaRequest({
        type: MediaType.MUSIC,
        media,
        requestedBy: otherUser,
        status: MediaRequestStatus.FAILED,
        is4k: false,
      }),
      new MediaRequest({
        type: MediaType.MUSIC,
        media,
        requestedBy: otherUser,
        status: MediaRequestStatus.PENDING,
        is4k: false,
      }),
    ]);

    const agent = await login('friend@seerr.dev');
    const res = await agent.get('/discover/music?days=14');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.results[0].mediaInfo.watchlists.length, 0);
    assert.strictEqual(res.body.results[0].mediaInfo.serviceUrl, undefined);
    assert.strictEqual(
      res.body.results[0].mediaInfo.externalServiceSlug,
      undefined
    );
    assert.strictEqual(res.body.results[0].mediaInfo.ratingKey, undefined);
    assert.deepStrictEqual(
      res.body.results[0].mediaInfo.requests.map(
        (mediaRequest: { status: number; requestedBy?: unknown }) => ({
          status: mediaRequest.status,
          requestedBy: mediaRequest.requestedBy,
        })
      ),
      [{ status: MediaRequestStatus.PENDING, requestedBy: undefined }]
    );
  });
});

describe('GET /discover/books', () => {
  const audioDiscoveryServer = {
    id: 7,
    hostname: 'audio.test',
    port: 8787,
    apiKey: 'test-key',
    useSsl: false,
    baseUrl: '',
    serviceType: 'audiobook',
  } as ReadarrSettings;

  it('browses paged audio-qualified works beyond the tracked audiobook library', async () => {
    getSettings().readarr = [audioDiscoveryServer];
    const getBooks = mock.method(ReadarrAPI.prototype, 'getBooks', async () => {
      throw new Error('Discovery must not wait for the manager library');
    });
    const search = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async ({
        query,
        page = 1,
        limit = 50,
      }: Parameters<OpenLibraryAPI['searchBooks']>[0]) => {
        assert.match(query, /format:\(audio OR audiobook OR mp3\)/);
        assert.strictEqual(limit, 50);
        return {
          numFound: 120,
          start: (page - 1) * limit,
          docs: Array.from({ length: 50 }, (_, index) => ({
            key: `/works/OL${(page - 1) * limit + index + 1}W`,
            title: `Audio Work ${(page - 1) * limit + index + 1}`,
            author_name: ['Catalogue Author'],
            cover_i: 1000 + index,
          })),
        };
      }
    );
    try {
      const agent = await login();
      const response = await agent
        .get('/discover/books')
        .query({ format: 'audiobook', page: 2 });
      assert.strictEqual(response.status, 200);
      assert.strictEqual(response.body.results.length, 50);
      assert.strictEqual(response.body.totalResults, 120);
      assert.strictEqual(response.body.totalPages, 3);
      assert.strictEqual(search.mock.calls[0].arguments[0].page, 2);
      assert.strictEqual(getBooks.mock.callCount(), 0);
      for (const book of response.body.results) {
        assert.match(book.id, /^OL\d+W$/);
        assert.strictEqual(book.provider, 'openlibrary');
        assert.strictEqual(book.bookFormat, 'audiobook');
        assert.strictEqual(book.mediaInfo, undefined);
        assert.deepStrictEqual(book.metadataSource, {
          name: 'Open Library',
          url: `https://openlibrary.org/works/${book.id}`,
        });
      }

      for (const [sortBy, providerSort] of [
        ['trending', 'trending'],
        ['newest', 'new'],
        ['rating.desc', 'rating'],
      ]) {
        const shelf = await agent
          .get('/discover/books')
          .query({ format: 'audiobook', sortBy });
        assert.strictEqual(shelf.status, 200);
        assert.strictEqual(shelf.body.results.length, 50);
        assert.strictEqual(
          search.mock.calls.at(-1)?.arguments[0].sort,
          providerSort
        );
      }
      assert.strictEqual(getBooks.mock.callCount(), 0);
    } finally {
      getSettings().readarr = [];
    }
  });

  it('names audiobook row works in the viewer language, not by their recording', async () => {
    getSettings().readarr = [audioDiscoveryServer];
    const search = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async ({ query }: Parameters<OpenLibraryAPI['searchBooks']>[0]) => {
        if (query.startsWith('key:(')) {
          return {
            numFound: 2,
            start: 0,
            docs: [
              {
                key: '/works/OL1242878W',
                title: 'La neige était sale',
                edition_title: 'Dirty snow',
                edition_language: ['eng'],
              },
              {
                key: '/works/OL81293W',
                title: 'The Rainbow',
                edition_title: 'The Rainbow',
                edition_language: ['eng'],
              },
            ],
          };
        }
        return {
          numFound: 3,
          start: 0,
          docs: [
            {
              key: '/works/OL1242878W',
              title: 'La neige était sale',
              author_name: ['Georges Simenon'],
              language: ['fre', 'eng'],
            },
            {
              key: '/works/OL81293W',
              title: 'The Rainbow',
              author_name: ['D. H. Lawrence'],
              language: ['eng'],
              edition_title: 'The Rainbow (John Putnam Thatcher Mysteries)',
              edition_language: ['eng'],
            },
            {
              key: '/works/OL45809W',
              title: 'James and the Giant Peach',
              author_name: ['Roald Dahl'],
              language: ['eng'],
              edition_title: 'James and the Giant Peach CD',
              edition_language: ['eng'],
            },
          ],
        };
      }
    );
    try {
      const agent = await login();
      const response = await agent
        .get('/discover/books')
        .query({ format: 'audiobook' });
      assert.strictEqual(response.status, 200);
      assert.deepStrictEqual(
        response.body.results
          .map((book: { title: string }) => book.title)
          .sort(),
        ['Dirty snow', 'James and the Giant Peach', 'The Rainbow']
      );
      // one batched lookup for the page's works
      assert.strictEqual(
        search.mock.calls.filter((call) =>
          call.arguments[0].query.startsWith('key:(')
        ).length,
        1
      );
    } finally {
      getSettings().readarr = [];
    }
  });

  it('retains exact audiobook library matches without inventing ownership for new audio works', async () => {
    getSettings().readarr = [audioDiscoveryServer];
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: 0,
        mediaType: MediaType.BOOK,
        status: MediaStatus.AVAILABLE,
        availableAudiobookServiceIds: [7],
      })
    );
    await getRepository(MediaIdentifier).save(
      new MediaIdentifier({
        media,
        provider: MediaIdentifierProvider.OPENLIBRARY,
        value: 'OL7431W',
        canonical: true,
      })
    );
    mock.method(OpenLibraryAPI.prototype, 'searchBooks', async () => ({
      numFound: 2,
      start: 0,
      docs: [
        { key: '/works/OL7431W', title: 'Owned Recording' },
        { key: '/works/OL7432W', title: 'Untracked Recording' },
      ],
    }));
    try {
      const agent = await login();
      const response = await agent
        .get('/discover/books')
        .query({ format: 'audiobook' });
      assert.strictEqual(response.status, 200);
      const owned = response.body.results.find(
        (book: { id: string }) => book.id === 'OL7431W'
      );
      const untracked = response.body.results.find(
        (book: { id: string }) => book.id === 'OL7432W'
      );
      assert.strictEqual(owned.mediaInfo?.id, media.id);
      assert.deepStrictEqual(
        owned.mediaInfo?.availableAudiobookServiceIds,
        [7]
      );
      assert.strictEqual(untracked.mediaInfo, undefined);
    } finally {
      getSettings().readarr = [];
    }
  });

  it('keeps audiobook catalogue filters inside the audio-qualified metadata query', async () => {
    getSettings().readarr = [audioDiscoveryServer];
    const search = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async () => ({
        numFound: 2,
        start: 0,
        docs: [
          {
            key: '/works/OL7433W',
            title: 'Highly Rated Audio',
            ratings_average: 4.5,
          },
          {
            key: '/works/OL7434W',
            title: 'Lower Rated Audio',
            ratings_average: 3,
          },
        ],
      })
    );
    try {
      const agent = await login();
      const response = await agent.get('/discover/books').query({
        format: 'audiobook',
        subject: 'fantasy|science fiction',
        language: 'eng',
        firstPublishYear: '2024',
        minRating: '4',
      });
      assert.strictEqual(response.status, 200);
      assert.deepStrictEqual(
        response.body.results.map((book: { id: string }) => book.id),
        ['OL7433W']
      );
      const query = search.mock.calls[0].arguments[0]?.query ?? '';
      assert.match(query, /format:\(audio OR audiobook OR mp3\)/);
      assert.match(query, /\(subject:"fantasy" OR subject:"science fiction"\)/);
      assert.match(query, /language:eng/);
      assert.match(query, /first_publish_year:2024/);
    } finally {
      getSettings().readarr = [];
    }
  });

  it('reports an unavailable audio discovery source without substituting tracked library titles', async () => {
    getSettings().readarr = [audioDiscoveryServer];
    mock.method(OpenLibraryAPI.prototype, 'searchBooks', async () => {
      throw new Error('catalogue unavailable');
    });
    const getBooks = mock.method(
      ReadarrAPI.prototype,
      'getBooks',
      async () => []
    );
    try {
      const agent = await login();
      const response = await agent
        .get('/discover/books')
        .query({ format: 'audiobook' });
      assert.strictEqual(response.status, 503);
      assert.match(response.body.message, /unavailable/);
      assert.strictEqual(getBooks.mock.callCount(), 0);
    } finally {
      getSettings().readarr = [];
    }
  });

  it('sends the author constraint to the provider together with the genre and keyword', async () => {
    const searchBooks = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async ({ query }: { query: string }) => {
        assert.match(query, /author:"stephen"/);
        assert.match(query, /author:"king"/);
        assert.match(query, /subject:horror/);
        assert.match(query, /title:"shining"/);
        return { numFound: 0, start: 0, docs: [] };
      }
    );
    const agent = await login();
    const response = await agent
      .get('/discover/books')
      .query({ author: 'Stephen King', query: 'Shining', subject: 'horror' });
    assert.strictEqual(response.status, 200);
    assert.strictEqual(searchBooks.mock.callCount(), 1);
  });

  it('rejects oversized author searches before provider lookup', async () => {
    const searchBooks = mock.method(OpenLibraryAPI.prototype, 'searchBooks');
    const agent = await login();
    const response = await agent
      .get('/discover/books')
      .query({ author: 'x'.repeat(257) });
    assert.strictEqual(response.status, 400);
    assert.strictEqual(searchBooks.mock.callCount(), 0);
  });

  it('searches populated audiobook narrator metadata while retaining the author filter', async () => {
    getSettings().readarr = [
      {
        id: 0,
        hostname: 'bookshelf.test',
        port: 8787,
        apiKey: 'test-key',
        useSsl: false,
        baseUrl: '',
        serviceType: 'audiobook',
      } as ReadarrSettings,
    ];
    const searchOpenLibrary = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks'
    );
    const getBooks = mock.method(ReadarrAPI.prototype, 'getBooks', async () => [
      {
        id: 1,
        title: 'First Story',
        foreignBookId: 'hardcover:first',
        author: { authorName: 'Writer One' },
        narrators: ['Alice Reader'],
      },
      {
        id: 2,
        title: 'Second Story',
        foreignBookId: 'hardcover:second',
        author: { authorName: 'Writer Two' },
        narrators: ['Alice Reader'],
      },
      {
        id: 3,
        title: 'Third Story',
        foreignBookId: 'hardcover:third',
        author: { authorName: 'Writer One' },
      },
    ]);

    try {
      const agent = await login();
      const result = await agent.get('/discover/books').query({
        format: 'audiobook',
        narrator: 'Alice',
        author: 'Writer One',
      });
      assert.strictEqual(result.status, 200);
      assert.deepStrictEqual(
        result.body.results.map((book: { title: string }) => book.title),
        ['First Story']
      );
      assert.deepStrictEqual(result.body.results[0].narrators, [
        'Alice Reader',
      ]);
      assert.strictEqual(getBooks.mock.callCount(), 1);
      assert.strictEqual(searchOpenLibrary.mock.callCount(), 0);
    } finally {
      getSettings().readarr = [];
    }
  });

  it('pages matching manager audiobook titles without querying ebook sources', async () => {
    getSettings().readarr = [
      {
        id: 0,
        hostname: 'audiobookshelf.test',
        port: 8787,
        apiKey: 'audio-key',
        useSsl: false,
        baseUrl: '',
        serviceType: 'audiobook',
      } as ReadarrSettings,
      {
        id: 1,
        hostname: 'ebookshelf.test',
        port: 8787,
        apiKey: 'ebook-key',
        useSsl: false,
        baseUrl: '',
        serviceType: 'ebook',
      } as ReadarrSettings,
    ];
    const searchOpenLibrary = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks'
    );
    // 120 identified records (popularity 1..120) plus records SeerrNG cannot
    // show; the alphabetical provider page used to come back short for them.
    const catalog = [
      ...Array.from({ length: 120 }, (_, index) => ({
        id: index + 1,
        title: `Audiobook ${String(index + 1).padStart(3, '0')}`,
        foreignBookId: `hardcover:audio-work-${index + 1}`,
        author: { authorName: 'Writer One' },
        ratings: {
          votes: index + 1,
          value: 4,
          popularity: index + 1,
        },
      })),
      ...Array.from({ length: 30 }, (_, index) => ({
        id: 500 + index,
        title: `Unidentified Audio Edition ${index}`,
        author: { authorName: 'Writer Two' },
      })),
    ];
    const getBooks = mock.method(
      ReadarrAPI.prototype,
      'getBooks',
      async () => catalog
    );
    const getBooksPage = mock.method(ReadarrAPI.prototype, 'getBooksPage');
    mock.method(ReadarrAPI.prototype, 'lookupBook', async () => []);

    try {
      const agent = await login();
      const result = await agent
        .get('/discover/books')
        .query({ format: 'audiobook', author: 'Writer', page: 2 });

      assert.strictEqual(result.status, 200);
      const titles = result.body.results.map(
        (book: { title: string }) => book.title
      );
      assert.strictEqual(titles.length, 50);
      // Popular orders by popularity: page 2 holds ranks 51-100.
      assert.strictEqual(titles[0], 'Audiobook 070');
      assert.strictEqual(titles[49], 'Audiobook 021');
      assert.strictEqual(result.body.results[0].popularity, 70);
      assert.strictEqual(result.body.totalResults, 120);
      assert.strictEqual(result.body.totalPages, 3);
      assert.strictEqual(getBooksPage.mock.callCount(), 0);
      assert.strictEqual(searchOpenLibrary.mock.callCount(), 0);

      for (const sortBy of ['trending', 'newest', 'rating.desc']) {
        const sorted = await agent
          .get('/discover/books')
          .query({ format: 'audiobook', author: 'Writer', page: 1, sortBy });
        assert.strictEqual(sorted.status, 200);
        assert.strictEqual(sorted.body.results.length, 50);
        assert.strictEqual(sorted.body.totalResults, 120);
      }
      assert.ok(getBooks.mock.callCount() >= 1);
    } finally {
      getSettings().readarr = [];
    }
  });

  it('attaches the library state of owned audiobook catalogue records', async () => {
    getSettings().readarr = [
      {
        id: 3,
        hostname: 'audiobookshelf.test',
        port: 8787,
        apiKey: 'audio-key',
        useSsl: false,
        baseUrl: '',
        serviceType: 'audiobook',
      } as ReadarrSettings,
    ];
    const ownedId = makeBookshelfBookId(3, 'owned-work');
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: 0,
        mediaType: MediaType.BOOK,
        status: MediaStatus.AVAILABLE,
        availableAudiobookServiceIds: [3],
      })
    );
    await getRepository(MediaIdentifier).save(
      new MediaIdentifier({
        media,
        provider: MediaIdentifierProvider.BOOKSHELF,
        value: ownedId,
        canonical: true,
      })
    );
    const searchOpenLibrary = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks'
    );
    mock.method(ReadarrAPI.prototype, 'getBooks', async () => [
      {
        id: 1,
        title: 'Owned Recording',
        foreignBookId: 'owned-work',
        author: { authorName: 'Writer One' },
      },
      {
        id: 2,
        title: 'Catalogue Only',
        foreignBookId: 'other-work',
        author: { authorName: 'Writer Two' },
      },
    ]);
    mock.method(ReadarrAPI.prototype, 'lookupBook', async () => []);

    try {
      const agent = await login();
      const result = await agent
        .get('/discover/books')
        .query({ format: 'audiobook', author: 'Writer' });

      assert.strictEqual(result.status, 200);
      type Item = { id: string; title: string; mediaInfo?: Media };
      const owned = result.body.results.find((b: Item) => b.id === ownedId);
      const other = result.body.results.find((b: Item) => b.id !== ownedId);
      assert.strictEqual(owned.mediaInfo?.id, media.id);
      assert.deepStrictEqual(
        owned.mediaInfo?.availableAudiobookServiceIds,
        [3]
      );
      assert.strictEqual(other.title, 'Catalogue Only');
      assert.strictEqual(other.mediaInfo, undefined);
      assert.strictEqual(searchOpenLibrary.mock.callCount(), 0);
    } finally {
      getSettings().readarr = [];
    }
  });

  it('keeps combined audiobook catalog paging global across multiple services', async () => {
    getSettings().readarr = [
      {
        id: 0,
        hostname: 'audiobookshelf-one.test',
        port: 8787,
        apiKey: 'audio-key-one',
        useSsl: false,
        baseUrl: '',
        serviceType: 'audiobook',
      } as ReadarrSettings,
      {
        id: 1,
        hostname: 'audiobookshelf-two.test',
        port: 8787,
        apiKey: 'audio-key-two',
        useSsl: false,
        baseUrl: '',
        serviceType: 'audiobook',
      } as ReadarrSettings,
    ];
    const searchOpenLibrary = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks'
    );
    const catalog = Array.from({ length: 70 }, (_, index) => ({
      id: index + 1,
      title: `Audiobook ${String(index + 1).padStart(2, '0')}`,
      foreignBookId: `hardcover:audiobook-${index + 1}`,
      author: { authorName: 'Fixture Author' },
    }));
    const getBooks = mock.method(
      ReadarrAPI.prototype,
      'getBooks',
      async () => catalog
    );
    const getBooksPage = mock.method(
      ReadarrAPI.prototype,
      'getBooksPage',
      async () => {
        throw new Error('combined libraries must use global paging');
      }
    );
    mock.method(ReadarrAPI.prototype, 'lookupBook', async () => []);

    try {
      const agent = await login();
      const result = await agent
        .get('/discover/books')
        .query({ format: 'audiobook', author: 'Fixture', page: 2 });

      assert.strictEqual(result.status, 200);
      assert.strictEqual(result.body.totalResults, 140);
      assert.strictEqual(result.body.results.length, 50);
      assert.strictEqual(result.body.results[0].title, 'Audiobook 26');
      assert.strictEqual(getBooks.mock.callCount(), 2);
      assert.strictEqual(getBooksPage.mock.callCount(), 0);
      assert.strictEqual(searchOpenLibrary.mock.callCount(), 0);
    } finally {
      getSettings().readarr = [];
    }
  });

  it('searches audiobook keywords only in audiobook Bookshelf services', async () => {
    getSettings().readarr = [
      {
        id: 0,
        hostname: 'audiobookshelf.test',
        port: 8787,
        apiKey: 'audio-key',
        useSsl: false,
        baseUrl: '',
        serviceType: 'audiobook',
      } as ReadarrSettings,
      {
        id: 1,
        hostname: 'ebookshelf.test',
        port: 8787,
        apiKey: 'ebook-key',
        useSsl: false,
        baseUrl: '',
        serviceType: 'ebook',
      } as ReadarrSettings,
    ];
    const searchOpenLibrary = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks'
    );
    const searchBookshelf = mock.method(
      ReadarrAPI.prototype,
      'lookupBook',
      async () => [
        {
          id: 1,
          title: 'The Da Vinci Code Audiobook',
          foreignBookId: 'hardcover:da-vinci-code-audio',
          author: { authorName: 'Dan Brown' },
          narrators: ['Paul Michael'],
        },
      ]
    );
    const getBooks = mock.method(ReadarrAPI.prototype, 'getBooks');

    try {
      const agent = await login();
      const result = await agent.get('/discover/books').query({
        format: 'audiobook',
        query: 'The Da Vinci Code',
      });

      assert.strictEqual(result.status, 200);
      assert.deepStrictEqual(
        result.body.results.map((book: { title: string }) => book.title),
        ['The Da Vinci Code Audiobook']
      );
      assert.strictEqual(searchBookshelf.mock.callCount(), 1);
      assert.strictEqual(searchOpenLibrary.mock.callCount(), 0);
      assert.strictEqual(getBooks.mock.callCount(), 0);
    } finally {
      getSettings().readarr = [];
    }
  });

  it('returns ebook and audiobook results together for all-format discovery', async () => {
    const settings = getSettings();
    const originalCategories = { ...settings.main.enabledMediaCategories };
    const originalReadarr = settings.readarr;
    settings.main.enabledMediaCategories = {
      ...originalCategories,
      ebook: true,
      audiobook: true,
    };
    settings.readarr = [
      {
        id: 31,
        hostname: 'audiobookshelf.test',
        port: 8787,
        apiKey: 'audio-key',
        useSsl: false,
        baseUrl: '',
        serviceType: 'audiobook',
      } as ReadarrSettings,
    ];
    const searchOpenLibrary = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async () => ({
        numFound: 1,
        start: 0,
        docs: [
          {
            key: '/works/OL-da-vinci-code',
            title: 'The Da Vinci Code',
            author_name: ['Dan Brown'],
          },
        ],
      })
    );
    const searchBookshelf = mock.method(
      ReadarrAPI.prototype,
      'lookupBook',
      async () => [
        {
          title: 'The Da Vinci Code',
          foreignBookId: 'hardcover:da-vinci-code-audiobook',
          author: { authorName: 'Dan Brown' },
          narrators: ['Paul Michael'],
        },
      ]
    );

    try {
      const agent = await login();
      const result = await agent
        .get('/discover/books')
        .query({ query: 'The Da Vinci Code' });

      assert.strictEqual(result.status, 200);
      assert.deepStrictEqual(
        result.body.results.map(
          (book: { title: string; bookFormat: string }) => [
            book.title,
            book.bookFormat,
          ]
        ),
        [
          ['The Da Vinci Code', 'audiobook'],
          ['The Da Vinci Code', 'ebook'],
        ]
      );
      assert.strictEqual(searchOpenLibrary.mock.callCount(), 1);
      assert.strictEqual(searchBookshelf.mock.callCount(), 1);
    } finally {
      settings.main.enabledMediaCategories = originalCategories;
      settings.readarr = originalReadarr;
    }
  });

  it('searches only audiobook catalogs when ebook discovery is disabled', async () => {
    const settings = getSettings();
    const originalCategories = { ...settings.main.enabledMediaCategories };
    const originalReadarr = settings.readarr;
    settings.main.enabledMediaCategories = {
      ...originalCategories,
      ebook: false,
      audiobook: true,
    };
    settings.readarr = [
      {
        id: 32,
        hostname: 'audiobookshelf.test',
        port: 8787,
        apiKey: 'audio-key',
        useSsl: false,
        baseUrl: '',
        serviceType: 'audiobook',
      } as ReadarrSettings,
    ];
    const searchOpenLibrary = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks'
    );
    const searchBookshelf = mock.method(
      ReadarrAPI.prototype,
      'lookupBook',
      async () => [
        {
          title: 'The Da Vinci Code Audiobook',
          foreignBookId: 'hardcover:da-vinci-code-audiobook',
          author: { authorName: 'Dan Brown' },
        },
      ]
    );

    try {
      const agent = await login();
      const result = await agent
        .get('/discover/books')
        .query({ query: 'The Da Vinci Code' });

      assert.strictEqual(result.status, 200);
      assert.deepStrictEqual(
        result.body.results.map(
          (book: { title: string; bookFormat: string }) => [
            book.title,
            book.bookFormat,
          ]
        ),
        [['The Da Vinci Code Audiobook', 'audiobook']]
      );
      assert.strictEqual(searchOpenLibrary.mock.callCount(), 0);
      assert.strictEqual(searchBookshelf.mock.callCount(), 1);
    } finally {
      settings.main.enabledMediaCategories = originalCategories;
      settings.readarr = originalReadarr;
    }
  });

  for (const failure of ['empty', 'error'] as const) {
    it(`falls back to the known audiobook catalogue when provider search is ${failure === 'empty' ? 'empty' : 'failing'}`, async () => {
      const settings = getSettings();
      const originalReadarr = settings.readarr;
      settings.readarr = [
        {
          id: 33,
          hostname: 'audiobookshelf.test',
          port: 8787,
          apiKey: 'audio-key',
          useSsl: false,
          baseUrl: '',
          serviceType: 'audiobook',
        } as ReadarrSettings,
      ];
      const searchBookshelf = mock.method(
        ReadarrAPI.prototype,
        'lookupBook',
        async () => {
          if (failure === 'error') {
            throw new Error('Request failed with status code 404');
          }
          return [];
        }
      );
      const getBooks = mock.method(
        ReadarrAPI.prototype,
        'getBooks',
        async () => [
          {
            id: 2152,
            title: 'Onyx Storm',
            foreignBookId: 'hc:1197328',
            author: { authorName: 'Rebecca Yarros' },
            monitored: true,
          },
          {
            id: 2153,
            title: 'Iron Flame',
            foreignBookId: 'hc:1000001',
            author: { authorName: 'Rebecca Yarros' },
            monitored: true,
          },
        ]
      );

      try {
        const agent = await login();
        const result = await agent.get('/discover/books').query({
          format: 'audiobook',
          query: 'onyx storm',
        });

        assert.strictEqual(result.status, 200);
        assert.deepStrictEqual(
          result.body.results.map(
            (book: { id: string; title: string; bookFormat: string }) => [
              book.id,
              book.title,
              book.bookFormat,
            ]
          ),
          [[makeBookshelfBookId(33, 'hc:1197328'), 'Onyx Storm', 'audiobook']]
        );
        assert.strictEqual(searchBookshelf.mock.callCount(), 1);
        assert.strictEqual(getBooks.mock.callCount(), 1);
      } finally {
        settings.readarr = originalReadarr;
      }
    });
  }

  it('limits narrator search to audiobook format', async () => {
    const searchOpenLibrary = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks'
    );
    const agent = await login();
    const result = await agent.get('/discover/books').query({
      format: 'ebook',
      narrator: 'Alice',
    });
    assert.strictEqual(result.status, 400);
    assert.match(result.body.message, /audiobook format/);
    assert.strictEqual(searchOpenLibrary.mock.callCount(), 0);
  });

  it('keeps completed book subject results when another subject stalls', async () => {
    const result = await settlePromisesWithin(
      [
        Promise.resolve({ numFound: 1, start: 0, docs: [] }),
        new Promise(() => {}),
      ],
      5
    );

    assert.strictEqual(result.timedOut, true);
    assert.strictEqual(result.results.length, 1);
    assert.strictEqual(result.results[0]?.status, 'fulfilled');
  });

  it('rejects oversized book discovery queries before provider lookup', async () => {
    const searchBooks = mock.method(OpenLibraryAPI.prototype, 'searchBooks');

    const agent = await login();
    const res = await agent
      .get('/discover/books')
      .query({ query: 'x'.repeat(257) });

    assert.strictEqual(res.status, 400);
    assert.strictEqual(searchBooks.mock.callCount(), 0);
  });

  it('rejects oversized book discovery subjects before provider lookup', async () => {
    const searchBooks = mock.method(OpenLibraryAPI.prototype, 'searchBooks');

    const agent = await login();
    const res = await agent
      .get('/discover/books')
      .query({ subject: 'x'.repeat(513) });

    assert.strictEqual(res.status, 400);
    assert.strictEqual(searchBooks.mock.callCount(), 0);
  });

  it('rejects unsupported book formats before provider lookup', async () => {
    const searchBooks = mock.method(OpenLibraryAPI.prototype, 'searchBooks');

    const agent = await login();
    const res = await agent.get('/discover/books').query({ format: 'print' });

    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /Format must be valid/);
    assert.strictEqual(searchBooks.mock.callCount(), 0);
  });

  it('uses the selected subject when browsing without a search query', async () => {
    const searchBooksMock = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async ({
        query,
        page,
        limit,
      }: {
        query: string;
        page?: number;
        limit?: number;
      }) => {
        assert.strictEqual(query, 'subject:science_fiction');
        assert.strictEqual(page, 2);
        assert.strictEqual(limit, 50);

        return {
          numFound: 0,
          start: 20,
          docs: [],
        };
      }
    );

    const agent = await login();
    const res = await agent.get(
      '/discover/books?subject=science_fiction&page=2'
    );

    assert.strictEqual(
      res.status,
      200,
      `Book discovery failed: ${JSON.stringify({ status: res.status, body: res.body, text: res.text })}`
    );
    assert.strictEqual(searchBooksMock.mock.callCount(), 1);
    assert.strictEqual(res.body.totalPages, 1);
    assert.strictEqual(res.body.totalResults, 0);
    assert.deepStrictEqual(res.body.results, []);
  });

  it('sends a single quoted book subject to Open Library unchanged', async () => {
    const searchBooksMock = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async ({ query }: { query: string }) => {
        assert.strictEqual(query, 'subject:"science fiction"');
        return { numFound: 0, start: 0, docs: [] };
      }
    );

    const agent = await login();
    const res = await agent
      .get('/discover/books')
      .query({ format: 'ebook', subject: '"science fiction"' });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(searchBooksMock.mock.callCount(), 1);
  });

  it('asks Open Library for books in any of several subjects', async () => {
    const searchBooksMock = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async ({ query }: { query: string }) => {
        assert.strictEqual(
          query,
          '(subject:"fantasy" OR subject:"science fiction" OR subject:"romance")'
        );
        return { numFound: 0, start: 0, docs: [] };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/books').query({
      format: 'ebook',
      // repeats, case, stray quotes and backslashes are tidied away
      subject: 'Fantasy|"science  fiction"|fantasy| ro"man\\ce |',
    });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(searchBooksMock.mock.callCount(), 1);
  });

  it('rejects book subject lists longer than eight genres', async () => {
    const searchBooks = mock.method(OpenLibraryAPI.prototype, 'searchBooks');

    const agent = await login();
    const res = await agent.get('/discover/books').query({
      subject: Array.from({ length: 9 }, (_, i) => `genre ${i}`).join('|'),
    });

    assert.strictEqual(res.status, 400);
    assert.match(res.body.message, /at most 8 genres/);
    assert.strictEqual(searchBooks.mock.callCount(), 0);
  });

  it('matches audiobooks in any of several subjects', async () => {
    getSettings().readarr = [
      {
        id: 3,
        hostname: 'audiobookshelf.test',
        port: 8787,
        apiKey: 'audio-key',
        useSsl: false,
        baseUrl: '',
        serviceType: 'audiobook',
      } as ReadarrSettings,
    ];
    mock.method(ReadarrAPI.prototype, 'getBooks', async () => [
      {
        id: 1,
        title: 'Dragon Tale',
        foreignBookId: 'work-fantasy',
        author: { authorName: 'Writer One' },
        genres: ['Fantasy'],
      },
      {
        id: 2,
        title: 'Star Voyage',
        foreignBookId: 'work-scifi',
        author: { authorName: 'Writer Two' },
        genres: ['Science Fiction', 'Space Opera'],
      },
      {
        id: 3,
        title: 'Lab Notes',
        foreignBookId: 'work-science',
        author: { authorName: 'Writer Three' },
        genres: ['Science'],
      },
      {
        id: 4,
        title: 'Love Letters',
        foreignBookId: 'work-romance',
        author: { authorName: 'Writer Four' },
        genres: ['Romance'],
      },
    ]);
    mock.method(ReadarrAPI.prototype, 'lookupBook', async () => []);

    try {
      const agent = await login();
      const titlesFor = async (subject: string) => {
        const res = await agent
          .get('/discover/books')
          .query({ format: 'audiobook', subject, author: 'Writer' });
        assert.strictEqual(res.status, 200);
        return res.body.results
          .map((book: { title: string }) => book.title)
          .sort();
      };

      assert.deepStrictEqual(await titlesFor('fantasy|science fiction'), [
        'Dragon Tale',
        'Star Voyage',
      ]);
      // one genre still matches on its own, as before
      assert.deepStrictEqual(await titlesFor('romance'), ['Love Letters']);
    } finally {
      getSettings().readarr = [];
    }
  });

  it('returns mapped Open Library book discovery results', async () => {
    mock.method(OpenLibraryAPI.prototype, 'searchBooks', async () => ({
      numFound: 1,
      start: 0,
      docs: [
        {
          key: '/works/OL1W',
          title: 'Alpha Book',
          author_name: ['Writer One'],
          author_key: ['OL1A'],
          first_publish_year: 2024,
          cover_i: 123,
          isbn: ['9780000000001'],
          edition_key: ['OL1M'],
        },
      ],
    }));

    const agent = await login();
    const res = await agent.get('/discover/books?query=alpha');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.totalResults, 1);
    assert.strictEqual(res.body.results[0].mediaType, 'book');
    assert.strictEqual(res.body.results[0].title, 'Alpha Book');
  });

  it('passes Open Library sort options through for book discovery', async () => {
    const searchBooksMock = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async ({ sort }: { sort?: string }) => {
        assert.strictEqual(sort, 'rating');

        return {
          numFound: 1,
          start: 0,
          docs: [
            {
              key: '/works/OL-rating-sort',
              title: 'Rating Sort Book',
            },
          ],
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/books?sortBy=rating');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(searchBooksMock.mock.callCount(), 1);
  });

  for (const [filters, expected] of [
    ['language=eng', 'language:eng'],
    ['firstPublishYear=2024', 'first_publish_year:2024'],
    ['author=tolkien', '(author:"tolkien")'],
    [
      'sortBy=trending&language=eng',
      'language:eng AND trending_score_hourly_sum:[1 TO *]',
    ],
    ['', '*:*'],
  ]) {
    it(`omits the wildcard when book discovery has real clauses: ${filters || 'unfiltered fallback'}`, async () => {
      const searchBooksMock = mock.method(
        OpenLibraryAPI.prototype,
        'searchBooks',
        async ({ query }: { query: string }) => {
          assert.strictEqual(query, expected);
          return {
            numFound: 1,
            start: 0,
            docs: [{ key: '/works/OL-query-shape', title: 'Query Shape Book' }],
          };
        }
      );
      const agent = await login();
      const res = await agent.get(
        `/discover/books${filters ? '?' + filters : ''}`
      );
      assert.strictEqual(res.status, 200);
      assert.ok(searchBooksMock.mock.callCount() > 0);
    });
  }

  it('requests and returns Open Library trending scores for book discovery', async () => {
    const searchBooksMock = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async ({ query, sort }: { query: string; sort?: string }) => {
        assert.strictEqual(query, 'trending_score_hourly_sum:[1 TO *]');
        assert.strictEqual(sort, 'trending');

        return {
          numFound: 2,
          start: 0,
          docs: [
            {
              key: '/works/OL-trending-high',
              cover_i: 12345,
              first_publish_year: 2020,
              title: 'Trending Book',
              trending_score_hourly_sum: 42,
            },
            {
              key: '/works/OL-trending-low',
              cover_i: 12345,
              first_publish_year: 2020,
              title: 'Less Trending Book',
              trending_score_hourly_sum: 8,
            },
          ],
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/books?sortBy=trending');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(searchBooksMock.mock.callCount(), 1);
    assert.deepStrictEqual(
      res.body.results.map((result: { score: number }) => result.score),
      [42, 8]
    );
  });

  it('keeps Open Library date sorts on real, dated books', async () => {
    const queries: { query: string; sort?: string }[] = [];
    mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async ({ query, sort }: { query: string; sort?: string }) => {
        queries.push({ query, sort });
        return {
          numFound: 1,
          start: 0,
          docs: [{ key: '/works/OL-dated', title: 'Dated Book' }],
        };
      }
    );
    const futureCap = `-first_publish_year:[${new Date().getUTCFullYear() + 2} TO *]`;

    const agent = await login();
    for (const path of [
      '/discover/books?format=ebook&sortBy=newest',
      '/discover/books?format=ebook&sortBy=oldest',
      '/discover/books?format=ebook&query=dune',
    ]) {
      const res = await agent.get(path);
      assert.strictEqual(res.status, 200);
    }

    assert.deepStrictEqual(queries[0], {
      query: `cover_i:[1 TO *] AND ${futureCap}`,
      sort: 'new',
    });
    assert.deepStrictEqual(queries[1], {
      query: 'cover_i:[1 TO *] AND -first_publish_year:[* TO 1449]',
      sort: 'old',
    });
    // Searches default to newest: still drop impossible years, but never
    // hide a coverless match.
    assert.strictEqual(queries[2].sort, 'new');
    assert.ok(queries[2].query.endsWith(` AND ${futureCap}`));
    assert.ok(!queries[2].query.includes('cover_i'));
  });

  it('combines book filters and applies the selected minimum rating', async () => {
    const searchBooksMock = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async ({
        query,
        page,
        limit,
      }: {
        query: string;
        page?: number;
        limit?: number;
      }) => {
        assert.strictEqual(
          query,
          '(title:"alpha" OR author:"alpha" OR subject:"alpha") AND (title:"beta" OR author:"beta" OR subject:"beta") AND subject:science_fiction AND language:eng AND first_publish_year:2024'
        );
        assert.strictEqual(page, 1);
        assert.strictEqual(limit, 50);

        return {
          numFound: 2,
          start: 0,
          docs: [
            {
              key: '/works/OL-low-rating',
              title: 'Low Rating',
              author_name: ['Alpha Beta Writer'],
              ratings_average: 3.5,
            },
            {
              key: '/works/OL-high-rating',
              title: 'High Rating',
              author_name: ['Alpha Beta Writer'],
              ratings_average: 4.5,
            },
          ],
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/books').query({
      query: 'alpha beta',
      subject: 'science_fiction',
      firstPublishYear: '2024',
      language: 'eng',
      minRating: '4.0',
    });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(searchBooksMock.mock.callCount(), 1);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['High Rating']
    );
  });

  it('supports ascending book rating order within the provider result window', async () => {
    const searchBooksMock = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async ({ sort }: { sort?: string }) => {
        assert.strictEqual(sort, 'rating');

        return {
          numFound: 2,
          start: 0,
          docs: [
            {
              key: '/works/OL-high-rating',
              title: 'High Rating',
              ratings_average: 4.5,
            },
            {
              key: '/works/OL-low-rating',
              title: 'Low Rating',
              ratings_average: 2.5,
            },
          ],
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/books?sortBy=rating.asc');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(searchBooksMock.mock.callCount(), 1);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['Low Rating', 'High Rating']
    );
  });

  it('allows a working book catalog response beyond the former twelve-second limit', async () => {
    // with no kept row and no trending list to show instead, the row waits
    // for a slow but working catalog
    mock.method(OpenLibraryAPI.prototype, 'getTrendingWorks', async () => {
      throw new Error('trending unavailable');
    });
    mock.method(OpenLibraryAPI.prototype, 'searchBooks', async () => {
      await new Promise((resolve) => setTimeout(resolve, 12_100));
      return {
        numFound: 1,
        start: 0,
        docs: [{ key: '/works/OL1W', title: 'Slow Book', cover_i: 42 }],
      };
    });
    const response = await (
      await login()
    ).get('/discover/books?format=ebook&sortBy=editions');
    assert.equal(response.status, 200);
    assert.equal(response.body.results[0].title, 'Slow Book');
  });

  it('seeds the unfiltered recommended book feed from trending works', async () => {
    const calls: unknown[] = [];
    mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async (options: Parameters<OpenLibraryAPI['searchBooks']>[0]) => {
        calls.push(options);
        return {
          numFound: 1,
          start: 0,
          docs: [{ key: '/works/OL1W', title: 'Popular Book', cover_i: 42 }],
        };
      }
    );
    const agent = await login();
    for (const suffix of ['', '?sortBy=ranked&language=eng']) {
      const response = await agent.get('/discover/books' + suffix);
      assert.equal(response.status, 200);
      assert.equal(response.body.results[0].title, 'Popular Book');
    }
    // each work comes with its edition in the viewer's language (lang)
    assert.deepEqual(calls, [
      { query: '*:*', page: 1, limit: 50, sort: 'trending', lang: 'en' },
      {
        query: 'language:eng',
        page: 1,
        limit: 50,
        sort: 'trending',
        lang: 'en',
      },
    ]);
  });

  it("lists books in the viewer's languages under their translated titles", async () => {
    mock.method(OpenLibraryAPI.prototype, 'searchBooks', async () => ({
      numFound: 6,
      start: 0,
      docs: [
        {
          key: '/works/OL16444720W',
          title: 'Бедные люди',
          language: ['rus', 'ger', 'eng'],
          edition_title: 'Poor Folk',
          edition_language: ['eng'],
        },
        {
          key: '/works/OL1242878W',
          title: 'La neige était sale',
          language: ['fre', 'eng'],
          edition_title: 'Dirty snow',
          edition_language: ['eng'],
        },
        {
          key: '/works/OL2W',
          title: 'Бесы',
          language: ['rus'],
        },
        {
          key: '/works/OL3W',
          title: 'Only Russian editions',
          language: ['rus', 'eng'],
          edition_title: 'Только русские',
          edition_language: ['rus'],
        },
        {
          key: '/works/OL44637055W',
          title: 'El despertar del fuegoeterno',
        },
        { key: '/works/OL4W', title: 'No Language Data' },
      ],
    }));
    const agent = await login();
    const response = await agent.get(
      '/discover/books?format=ebook&sortBy=newest'
    );
    assert.equal(response.status, 200);
    assert.deepEqual(
      response.body.results.map((book: { title: string }) => book.title).sort(),
      ['Dirty snow', 'No Language Data', 'Poor Folk']
    );
  });

  it('supports ascending recommended book order', async () => {
    const searchBooksMock = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async ({ sort }: { sort?: string }) => {
        assert.strictEqual(sort, 'trending');

        return {
          numFound: 2,
          start: 0,
          docs: [
            {
              key: '/works/OL-high-signal',
              title: 'High Signal',
              ratings_average: 4.8,
              ratings_count: 10000,
              edition_count: 100,
            },
            {
              key: '/works/OL-low-signal',
              title: 'Low Signal',
              ratings_average: 1,
              ratings_count: 1,
              edition_count: 1,
            },
          ],
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/books?sortBy=ranked.asc');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(searchBooksMock.mock.callCount(), 1);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['Low Signal', 'High Signal']
    );
  });

  it('supports ascending book edition order within the provider result window', async () => {
    const searchBooksMock = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async ({ sort }: { sort?: string }) => {
        assert.strictEqual(sort, 'editions');

        return {
          numFound: 2,
          start: 0,
          docs: [
            {
              key: '/works/OL-many-editions',
              title: 'Many Editions',
              edition_count: 100,
            },
            {
              key: '/works/OL-few-editions',
              title: 'Few Editions',
              edition_count: 1,
            },
          ],
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/books?sortBy=editions.asc');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(searchBooksMock.mock.callCount(), 1);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['Few Editions', 'Many Editions']
    );
  });

  it('keeps relevant book search order and drops hidden metadata-only matches', async () => {
    const searchBooksMock = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async ({ query, limit }: { query: string; limit?: number }) => {
        assert.strictEqual(
          query,
          `(title:"microsoft" OR author:"microsoft" OR subject:"microsoft") AND (title:"windows" OR author:"windows" OR subject:"windows") AND (title:"11" OR author:"11" OR subject:"11") AND -first_publish_year:[${new Date().getUTCFullYear() + 2} TO *]`
        );
        assert.strictEqual(limit, 50);

        return {
          numFound: 3,
          start: 0,
          docs: [
            {
              key: '/works/OL-windows-guide',
              title: 'Windows 11 Guide',
              subject: ['Microsoft Windows'],
              ratings_count: 1,
            },
            {
              key: '/works/OL-publisher-only-novel',
              title: 'A Completely Unrelated Novel',
              publisher: ['Microsoft Press'],
              ratings_average: 5,
              ratings_count: 10000,
            },
            {
              key: '/works/OL-microsoft-reference',
              title: 'The Microsoft Windows 11 Reference',
              ratings_average: 5,
              ratings_count: 1000,
            },
          ],
        };
      }
    );

    const agent = await login();
    const res = await agent.get(
      '/discover/books?query=microsoft%20windows%2011'
    );

    assert.strictEqual(res.status, 200);
    assert.strictEqual(searchBooksMock.mock.callCount(), 1);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['Windows 11 Guide', 'The Microsoft Windows 11 Reference']
    );
  });

  it('rejects malformed book filter values before provider lookup', async () => {
    const searchBooks = mock.method(OpenLibraryAPI.prototype, 'searchBooks');
    const agent = await login();

    const invalidYear = await agent.get(
      '/discover/books?firstPublishYear=twenty'
    );
    const invalidLanguage = await agent.get('/discover/books?language=en');
    const invalidRating = await agent.get('/discover/books?minRating=4.2');

    assert.strictEqual(invalidYear.status, 400);
    assert.strictEqual(invalidLanguage.status, 400);
    assert.strictEqual(invalidRating.status, 400);
    assert.strictEqual(searchBooks.mock.callCount(), 0);
  });

  it('falls back to ranked book discovery when an unsupported sort is requested', async () => {
    const searchBooksMock = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async ({ query, sort }: { query: string; sort?: string }) => {
        assert.strictEqual(query, 'subject:fiction');
        assert.strictEqual(sort, undefined);

        return {
          numFound: 2,
          start: 0,
          docs: [
            {
              key: '/works/OL-low-signal',
              title: 'Low Signal Book',
              first_publish_year: 2026,
              edition_count: 1,
              ratings_average: 3,
              ratings_count: 1,
              want_to_read_count: 1,
            },
            {
              key: '/works/OL-high-signal',
              title: 'High Signal Book',
              author_name: ['Known Writer'],
              first_publish_year: 2024,
              cover_i: 123,
              edition_count: 50,
              ratings_average: 4.5,
              ratings_count: 100,
              want_to_read_count: 500,
            },
          ],
        };
      }
    );

    const agent = await login();
    const res = await agent.get(
      '/discover/books?subject=fiction&sortBy=unsupported'
    );

    assert.strictEqual(res.status, 200);
    assert.strictEqual(searchBooksMock.mock.callCount(), 1);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['High Signal Book', 'Low Signal Book']
    );
  });

  it('ranks book discovery results by quality signals by default', async () => {
    mock.method(OpenLibraryAPI.prototype, 'searchBooks', async () => ({
      numFound: 2,
      start: 0,
      docs: [
        {
          key: '/works/OL-obscure',
          title: 'Obscure Book',
          first_publish_year: 2026,
          edition_count: 1,
          ratings_average: 3,
          ratings_count: 1,
          want_to_read_count: 1,
        },
        {
          key: '/works/OL-known',
          title: 'Known Book',
          author_name: ['Known Writer'],
          first_publish_year: 2024,
          cover_i: 123,
          edition_count: 50,
          ratings_average: 4.5,
          ratings_count: 100,
          want_to_read_count: 500,
        },
      ],
    }));

    const agent = await login();
    const res = await agent.get('/discover/books');

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results.map((result: { title: string }) => result.title),
      ['Known Book', 'Obscure Book']
    );
  });

  it('uses one broad query for the default all-books feed', async () => {
    const seenQueries: string[] = [];
    const seenLimits: (number | undefined)[] = [];
    mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async ({ query, limit }: { query: string; limit?: number }) => {
        seenQueries.push(query);
        seenLimits.push(limit);

        return {
          numFound: 1,
          start: 0,
          docs: [
            {
              key: `/works/${query.replace(/[^a-z_]/g, '')}`,
              title: query,
              cover_i: 1,
              edition_count: 10,
              ratings_average: 4,
              ratings_count: 10,
              want_to_read_count: 10,
            },
          ],
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/books?sortBy=ranked');

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(seenQueries, ['*:*']);
    assert.deepStrictEqual(seenLimits, [50]);
    assert.strictEqual(res.body.results.length, 1);
  });

  it('accepts shuffle seeds for ranked book discovery', async () => {
    mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async ({ query }: { query: string }) => ({
        numFound: 1,
        start: 0,
        docs: [
          {
            key: `/works/${query.replace(/[^a-z_]/g, '')}`,
            title: query,
            cover_i: 1,
            edition_count: 10,
            ratings_average: 4,
            ratings_count: 10,
            want_to_read_count: 10,
          },
        ],
      })
    );

    const agent = await login();
    const res = await agent.get(
      '/discover/books?sortBy=ranked&shuffleSeed=refresh-a'
    );

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.results.length > 0, true);
  });

  it('changes ranked book order for different shuffle seeds', async () => {
    mock.method(OpenLibraryAPI.prototype, 'searchBooks', async () => ({
      numFound: 5,
      start: 0,
      docs: Array.from({ length: 5 }, (_, index) => ({
        key: `/works/book-${index}`,
        title: `Book ${index}`,
        author_name: [`Author ${index}`],
        author_key: [`AUTHOR${index}`],
        cover_i: 1,
        edition_count: 100 - index,
        ratings_average: 4,
        ratings_count: 100,
        want_to_read_count: 100,
      })),
    }));

    const agent = await login();
    const firstSeed = await agent.get(
      '/discover/books?sortBy=ranked&subject=fiction&shuffleSeed=refresh-a'
    );
    const secondSeed = await agent.get(
      '/discover/books?sortBy=ranked&subject=fiction&shuffleSeed=refresh-b'
    );

    assert.strictEqual(firstSeed.status, 200);
    assert.strictEqual(secondSeed.status, 200);
    assert.notDeepStrictEqual(
      firstSeed.body.results.map((result: { title: string }) => result.title),
      secondSeed.body.results.map((result: { title: string }) => result.title)
    );
  });

  it('keeps distinct books from the broad default feed', async () => {
    mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async ({ query }: { query: string }) => ({
        numFound: 3,
        start: 0,
        docs: [
          {
            key: `/works/${query.replace(/[^a-z_]/g, '')}-author-one-a`,
            title: `${query} Author One A`,
            author_name: ['Author One'],
            author_key: ['OLAUTHOR1A'],
            cover_i: 1,
            edition_count: 100,
            ratings_average: 5,
            ratings_count: 1000,
            want_to_read_count: 1000,
          },
          {
            key: `/works/${query.replace(/[^a-z_]/g, '')}-author-one-b`,
            title: `${query} Author One B`,
            author_name: ['Author One'],
            author_key: ['OLAUTHOR1A'],
            cover_i: 1,
            edition_count: 90,
            ratings_average: 5,
            ratings_count: 900,
            want_to_read_count: 900,
          },
          {
            key: `/works/${query.replace(/[^a-z_]/g, '')}-author-one-c`,
            title: `${query} Author One C`,
            author_name: ['Author One'],
            author_key: ['OLAUTHOR1A'],
            cover_i: 1,
            edition_count: 80,
            ratings_average: 5,
            ratings_count: 800,
            want_to_read_count: 800,
          },
          {
            key: `/works/${query.replace(/[^a-z_]/g, '')}-author-two`,
            title: `${query} Author Two`,
            author_name: ['Author Two'],
            author_key: ['OLAUTHOR2A'],
            cover_i: 1,
            edition_count: 1,
            ratings_average: 3,
            ratings_count: 1,
            want_to_read_count: 1,
          },
        ],
      })
    );

    const agent = await login();
    const res = await agent.get('/discover/books?sortBy=ranked');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.results.length, 4);
    assert.strictEqual(
      res.body.results.filter(
        (result: { author: string }) => result.author === 'Author One'
      ).length,
      3
    );
    assert.strictEqual(
      res.body.results.some(
        (result: { author: string }) => result.author === 'Author Two'
      ),
      true
    );
  });

  it('reports one sanitized structured context when Open Library is unavailable', async () => {
    const errorLog = mock.method(logger, 'error', () => undefined);
    mock.method(OpenLibraryAPI.prototype, 'searchBooks', async () => {
      throw new Error('provider unavailable');
    });

    const agent = await login();
    const res = await agent.get('/discover/books').query({
      page: 3,
      format: 'ebook',
      query: 'space opera',
      sortBy: 'rating',
      subject: 'science_fiction',
      firstPublishYear: '2024',
      language: 'eng',
      minRating: '4.5',
    });

    assert.strictEqual(res.status, 503);
    assert.match(res.body.message, /Open Library.*unavailable/i);
    assert.strictEqual(errorLog.mock.callCount(), 1);
    const [, logContext] = errorLog.mock.calls[0].arguments as unknown as [
      string,
      Record<string, unknown>,
    ];
    const { errorStack, ...stableLogContext } = logContext;
    assert.strictEqual(typeof errorStack, 'string');
    assert.deepStrictEqual(stableLogContext, {
      label: 'Discover Books',
      errorMessage: 'provider unavailable',
      discoveryContext: {
        format: 'book',
        keyword: 'space opera',
        page: 3,
        pageSize: 50,
        sort: 'rating',
        genre: 'science_fiction',
        firstPublishYear: '2024',
        language: 'eng',
        minRating: 4.5,
      },
    });
  });

  it('reports provider failure instead of an empty default book feed', async () => {
    clearBookRowMemory();
    mock.method(OpenLibraryAPI.prototype, 'searchBooks', async () => ({
      numFound: 0,
      start: 0,
      docs: [],
    }));
    mock.method(OpenLibraryAPI.prototype, 'getTrendingWorks', async () => {
      throw new Error('trending unavailable');
    });

    const agent = await login();
    const res = await agent.get('/discover/books?sortBy=ranked');

    assert.strictEqual(res.status, 503);
    assert.match(res.body.message, /Open Library.*timed out/i);
  });

  it('serves the last good book row when Open Library fails', async () => {
    clearBookRowMemory();
    let fail = false;
    const search = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async () => {
        if (fail) throw new Error('Open Library returned 500');
        return {
          numFound: 2,
          start: 0,
          docs: [
            { key: '/works/OL1W', title: 'Kept Book One', author_name: ['A'] },
            { key: '/works/OL2W', title: 'Kept Book Two', author_name: ['B'] },
          ],
        };
      }
    );
    const trending = mock.method(
      OpenLibraryAPI.prototype,
      'getTrendingWorks',
      async () => {
        throw new Error('not used');
      }
    );

    const agent = await login();
    const first = await agent.get('/discover/books?format=ebook&sortBy=newest');
    assert.strictEqual(first.status, 200);
    fail = true;
    const second = await agent.get(
      '/discover/books?format=ebook&sortBy=newest'
    );
    assert.strictEqual(second.status, 200);
    assert.deepStrictEqual(
      second.body.results.map((book: { title: string }) => book.title),
      ['Kept Book One', 'Kept Book Two']
    );
    assert.strictEqual(search.mock.callCount(), 2);
    assert.strictEqual(trending.mock.callCount(), 0);
    clearBookRowMemory();
  });

  it('falls back to the trending list for a home row with nothing kept', async () => {
    clearBookRowMemory();
    mock.method(OpenLibraryAPI.prototype, 'searchBooks', async () => {
      throw new Error('Open Library returned 500');
    });
    mock.method(OpenLibraryAPI.prototype, 'getTrendingWorks', async () => ({
      numFound: 1,
      start: 0,
      docs: [
        { key: '/works/OL9W', title: 'Trending Book', author_name: ['C'] },
      ],
    }));

    const agent = await login();
    const res = await agent.get('/discover/books?format=ebook');
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results.map((book: { title: string }) => book.title),
      ['Trending Book']
    );

    // The trending fallback is kept briefly, so an Open Library outage does
    // not make every consecutive visit wait for the provider timeout.
    const trendingAgain = await agent.get('/discover/books?format=ebook');
    assert.strictEqual(trendingAgain.status, 200);
    assert.deepStrictEqual(
      trendingAgain.body.results.map((book: { title: string }) => book.title),
      ['Trending Book']
    );

    // a filtered row (a genre) does not show unrelated trending books
    const genre = await agent.get(
      '/discover/books?format=ebook&subject=fantasy'
    );
    assert.strictEqual(genre.status, 503);
  });

  it('serves a kept book row immediately while refreshing it in the background', async () => {
    clearBookRowMemory();
    let stalled = false;
    mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async () =>
        stalled
          ? new Promise(() => {})
          : {
              numFound: 1,
              start: 0,
              docs: [{ key: '/works/OL10W', title: 'Fast Cached Book' }],
            }
    );
    const agent = await login();
    const first = await agent.get('/discover/books?format=ebook&sortBy=newest');
    assert.strictEqual(first.status, 200);

    stalled = true;
    const startedAt = Date.now();
    const second = await agent.get(
      '/discover/books?format=ebook&sortBy=newest'
    );
    assert.strictEqual(second.status, 200);
    assert.ok(Date.now() - startedAt < 500);
    assert.deepStrictEqual(
      second.body.results.map((book: { title: string }) => book.title),
      ['Fast Cached Book']
    );
    clearBookRowMemory();
  });

  it('reports when a single Open Library request stalls', async () => {
    const errorLog = mock.method(logger, 'error', () => undefined);
    mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async () => new Promise(() => {})
    );

    const agent = await login();
    const res = await agent.get('/discover/books?subject=fiction');

    assert.strictEqual(res.status, 503);
    assert.match(res.body.message, /Open Library.*timed out/i);
    assert.strictEqual(errorLog.mock.callCount(), 1);
  });

  it('marks an Open Library work owned through one of its edition ISBNs', async () => {
    mock.method(OpenLibraryAPI.prototype, 'searchBooks', async () => ({
      numFound: 2,
      start: 0,
      docs: [
        {
          key: '/works/OL5W',
          title: 'Owned Novel',
          author_name: ['Writer Five'],
          isbn: ['0306406152'],
        },
        {
          key: '/works/OL6W',
          title: 'Unowned Novel',
          author_name: ['Writer Six'],
          isbn: ['9780000000002'],
        },
      ],
    }));
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: 0,
        mediaType: MediaType.BOOK,
        status: MediaStatus.AVAILABLE,
        availableEbookServiceIds: [0],
      })
    );
    await getRepository(MediaIdentifier).save(
      new MediaIdentifier({
        media,
        provider: MediaIdentifierProvider.ISBN,
        value: '9780306406157',
      })
    );

    const agent = await login();
    const res = await agent.get('/discover/books?format=ebook&query=novel');

    assert.strictEqual(res.status, 200);
    type Item = { id: string; mediaInfo?: Media };
    const byId = new Map<string, Item>(
      res.body.results.map((book: Item) => [book.id, book])
    );
    assert.strictEqual(byId.get('OL5W')?.mediaInfo?.id, media.id);
    assert.strictEqual(byId.get('OL6W')?.mediaInfo, undefined);
  });

  it('only exposes the current user watchlist state on book results', async () => {
    mock.method(OpenLibraryAPI.prototype, 'searchBooks', async () => ({
      numFound: 1,
      start: 0,
      docs: [
        {
          key: '/works/OL2W',
          title: 'Other User Book',
          author_name: ['Writer Two'],
          author_key: ['OL2A'],
          first_publish_year: 2025,
          cover_i: 456,
          isbn: ['9780000000002'],
          edition_key: ['OL2M'],
        },
      ],
    }));

    const otherUser = await getRepository(User).save(
      new User({
        email: 'other-book-watchlist@example.com',
        username: 'other-book-watchlist',
        plexUsername: 'other-book-watchlist',
        userType: UserType.LOCAL,
        avatar: '',
      })
    );
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: 0,
        mediaType: MediaType.BOOK,
        status: MediaStatus.UNKNOWN,
        serviceUrl: 'http://readarr.internal/book/1',
        externalServiceSlug: 'other-user-book',
        serviceId: 4,
        externalServiceId: 77,
      })
    );
    await getRepository(Media).save(
      new Media({
        tmdbId: 0,
        mediaType: MediaType.BOOK,
        status: MediaStatus.AVAILABLE,
        serviceId: 4,
        externalServiceId: 77,
        ratingKey: 'linked-plex-book-key',
        availableEbookServiceIds: [4],
      })
    );
    await getRepository(MediaIdentifier).save(
      new MediaIdentifier({
        media,
        provider: MediaIdentifierProvider.OPENLIBRARY,
        value: 'OL2W',
        canonical: true,
      })
    );
    await getRepository(Watchlist).save(
      new Watchlist({
        externalId: 'OL2W',
        mediaType: MediaType.BOOK,
        title: 'Other User Book',
        requestedBy: otherUser,
        media,
      })
    );

    const agent = await login('friend@seerr.dev');
    const res = await agent.get('/discover/books?query=other');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.results[0].mediaInfo.watchlists.length, 0);
    assert.strictEqual(res.body.results[0].mediaInfo.serviceUrl, undefined);
    assert.strictEqual(
      res.body.results[0].mediaInfo.externalServiceSlug,
      undefined
    );
    assert.strictEqual(res.body.results[0].mediaInfo.ratingKey, undefined);
    assert.strictEqual(
      res.body.results[0].mediaInfo.hasPlexAudiobookFile,
      true
    );
  });
});

describe('GET /discover/comics', () => {
  beforeEach(() => {
    // the manga half of a comics search asks AniList first
    mock.method(AnilistAPI.prototype, 'searchManga', async () => []);
  });

  afterEach(() => {
    getSettings().main.comicVineApiKey = '';
  });

  it('puts the English edition of a manga the query names first, with its AniList cover', async () => {
    getSettings().main.comicVineApiKey = 'comicvine-test-key';
    mock.method(AnilistAPI.prototype, 'searchManga', async () => [
      {
        id: 117195,
        format: 'MANGA',
        popularity: 107975,
        title: { romaji: '[Oshi no Ko]', english: '[Oshi no Ko]' },
        coverImage: { extraLarge: 'https://s4.anilist.co/file/oshi.jpg' },
      },
    ]);
    mock.method(ComicVineAPI.prototype, 'searchVolumes', async () => ({
      error: 'OK',
      limit: 20,
      offset: 0,
      number_of_page_results: 2,
      number_of_total_results: 2,
      status_code: 1,
      results: [
        {
          id: 132980,
          name: '【Oshi no Ko】',
          publisher: { id: 1, name: 'Shueisha' },
          count_of_issues: 16,
          resource_type: 'volume' as const,
        },
        {
          id: 147500,
          name: '[Oshi No Ko]',
          publisher: { id: 2, name: 'Yen Press' },
          count_of_issues: 13,
          resource_type: 'volume' as const,
        },
      ],
    }));
    const res = await (
      await login()
    )
      .get('/discover/comics')
      .query({ query: 'Oshi no Ko' });

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results.map(
        (r: { id: string; manga?: boolean; label?: string }) => [
          r.id,
          r.manga ?? false,
          r.label ?? '',
        ]
      ),
      [
        ['147500', true, 'Manga · English edition · Yen Press · 13 vols'],
        ['132980', true, 'Manga · Japanese edition · Shueisha · 16 vols'],
      ]
    );
    assert.strictEqual(
      res.body.results[0].posterPath,
      'https://s4.anilist.co/file/oshi.jpg'
    );
  });

  it('returns an empty result set when ComicVine is not configured', async () => {
    getSettings().main.comicVineApiKey = '';
    const agent = await login();
    const res = await agent.get('/discover/comics');

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body, {
      page: 1,
      totalPages: 0,
      totalResults: 0,
      results: [],
      comicVineConfigured: false,
    });
  });

  it('proxies the query and pagination to ComicVine', async () => {
    getSettings().main.comicVineApiKey = 'test-key';
    const searchVolumes = mock.method(
      ComicVineAPI.prototype,
      'searchVolumes',
      async ({
        query,
        page,
        limit,
      }: {
        query: string;
        page?: number;
        limit?: number;
      }) => {
        assert.strictEqual(query, 'Batman');
        assert.strictEqual(page, 2);
        assert.strictEqual(limit, 20);

        return {
          error: 'OK',
          limit: 20,
          offset: 20,
          number_of_page_results: 1,
          number_of_total_results: 21,
          status_code: 1,
          results: [
            {
              id: 1234,
              name: 'Batman',
              resource_type: 'volume' as const,
            },
          ],
        };
      }
    );

    const agent = await login();
    const res = await agent
      .get('/discover/comics')
      .query({ query: 'Batman', page: 2 });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(searchVolumes.mock.callCount(), 1);
    assert.strictEqual(res.body.totalResults, 21);
    assert.strictEqual(res.body.totalPages, 2);
    assert.strictEqual(res.body.results[0].id, '1234');
    assert.strictEqual(res.body.results[0].title, 'Batman');
  });

  it('merges local availability for comics already tracked by SeerrNG', async () => {
    getSettings().main.comicVineApiKey = 'test-key';
    mock.method(ComicVineAPI.prototype, 'searchVolumes', async () => ({
      error: 'OK',
      limit: 20,
      offset: 0,
      number_of_page_results: 1,
      number_of_total_results: 1,
      status_code: 1,
      results: [{ id: 5678, name: 'Saga', resource_type: 'volume' as const }],
    }));

    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.COMIC,
        tmdbId: 0,
        status: MediaStatus.AVAILABLE,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    await getRepository(MediaIdentifier).save(
      new MediaIdentifier({
        media,
        provider: MediaIdentifierProvider.COMICVINE,
        value: '5678',
        canonical: true,
      })
    );

    const agent = await login();
    const res = await agent.get('/discover/comics').query({ query: 'Saga' });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.results[0].mediaInfo.id, media.id);
    assert.strictEqual(
      res.body.results[0].mediaInfo.status,
      MediaStatus.AVAILABLE
    );
  });

  it('filters a completed volume index before paginating', async () => {
    getSettings().main.comicVineApiKey = 'test-key';
    await getRepository(ComicCatalogScan).save({
      id: 'global',
      scanGeneration: 1,
      completeGeneration: 1,
      nextPage: 2,
      totalResults: 22,
      indexedResults: 22,
      lastVolumeId: 22,
      lastAttemptAt: Math.floor(Date.now() / 1000),
      lastCompletedAt: Math.floor(Date.now() / 1000),
    });
    await getRepository(ComicCatalogVolume).save(
      Array.from({ length: 22 }, (_, index) => {
        const id = index + 1;
        const volume = {
          id,
          name: `Batman ${String(id).padStart(2, '0')}`,
          aliases: ['Dark Knight'],
          publisher: { id: 10, name: index === 21 ? 'Marvel' : 'DC Comics' },
          start_year: index === 20 ? '1995' : '1994',
          count_of_issues: index === 19 ? 1 : 12,
          resource_type: 'volume' as const,
        };
        return {
          generation: 1,
          id,
          title: volume.name,
          searchText: `${volume.name.toLowerCase()} dark knight`,
          publisherKey: volume.publisher.name.toLowerCase(),
          startYear: Number(volume.start_year),
          issueCount: volume.count_of_issues,
          payload: JSON.stringify(volume),
        };
      })
    );

    const response = await (await login()).get('/discover/comics').query({
      query: 'Dark Knight',
      publisher: 'DC',
      startYear: 1994,
      minIssues: 10,
      page: 2,
    });
    assert.strictEqual(response.status, 200);
    assert.strictEqual(response.body.indexing, false);
    assert.strictEqual(response.body.totalResults, 19);
    assert.strictEqual(response.body.totalPages, 1);
    assert.deepStrictEqual(response.body.results, []);

    const firstPage = await (await login()).get('/discover/comics').query({
      query: 'Dark Knight',
      publisher: 'DC',
      startYear: 1994,
      minIssues: 10,
    });
    assert.strictEqual(firstPage.body.results.length, 19);
    assert.strictEqual(firstPage.body.comicVineConfigured, true);
    assert.strictEqual(firstPage.body.results[0].title, 'Batman 01');
  });

  it('uses the completed index to browse a blank query by issue count', async () => {
    getSettings().main.comicVineApiKey = 'test-key';
    await getRepository(ComicCatalogScan).save({
      id: 'global',
      scanGeneration: 9000,
      completeGeneration: 9000,
      nextPage: 2,
      totalResults: 4,
      indexedResults: 4,
      lastVolumeId: 9004,
      lastAttemptAt: Math.floor(Date.now() / 1000),
      lastCompletedAt: Math.floor(Date.now() / 1000),
    });
    const volumes = [
      { id: 9001, name: 'No count', issueCount: null },
      { id: 9002, name: 'Long run', issueCount: 100 },
      { id: 9003, name: 'Short run', issueCount: 4 },
      { id: 9004, name: 'Middle run', issueCount: 12 },
    ];
    await getRepository(ComicCatalogVolume).save(
      volumes.map((volume) => ({
        generation: 9000,
        id: volume.id,
        title: volume.name,
        searchText: volume.name.toLowerCase(),
        issueCount: volume.issueCount,
        payload: JSON.stringify({
          id: volume.id,
          name: volume.name,
          resource_type: 'volume' as const,
          count_of_issues: volume.issueCount,
        }),
      }))
    );
    const upstreamSearch = mock.method(
      ComicVineAPI.prototype,
      'searchVolumes',
      async () => {
        throw new Error('Blank-query browse should use the completed index');
      }
    );

    const response = await (
      await login()
    )
      .get('/discover/comics')
      .query({ query: '   ' });

    assert.strictEqual(response.status, 200, JSON.stringify(response.body));
    assert.deepStrictEqual(
      response.body.results.map((volume: { title: string }) => volume.title),
      ['Long run', 'Middle run', 'Short run', 'No count']
    );
    assert.strictEqual(upstreamSearch.mock.callCount(), 0);
  });

  it('reports first-scan progress without presenting partial filtered results', async () => {
    getSettings().main.comicVineApiKey = 'test-key';
    await getRepository(ComicCatalogScan).save({
      id: 'global',
      scanGeneration: 1,
      completeGeneration: 0,
      nextPage: 2,
      totalResults: 1000,
      indexedResults: 100,
      lastVolumeId: 100,
      lastAttemptAt: Math.floor(Date.now() / 1000),
      lastCompletedAt: 0,
    });
    const response = await (
      await login()
    )
      .get('/discover/comics')
      .query({ publisher: 'DC' });
    assert.strictEqual(response.status, 200);
    assert.strictEqual(response.body.indexing, true);
    assert.strictEqual(response.body.indexedResults, 100);
    assert.strictEqual(response.body.expectedResults, 1000);
    assert.deepStrictEqual(response.body.results, []);
  });

  it('rejects invalid comic index filters', async () => {
    getSettings().main.comicVineApiKey = 'test-key';
    const response = await (
      await login()
    )
      .get('/discover/comics')
      .query({ publisher: 'DC', minIssues: 20, maxIssues: 10 });
    assert.strictEqual(response.status, 400);
  });
});

describe('GET /discover/magazines', () => {
  const magazineService = (id: number): LazyLibrarianSettings => ({
    id,
    name: `LazyLibrarian ${id}`,
    hostname: `lazylibrarian-${id}.test`,
    port: 5299,
    apiKey: 'test-key',
    useSsl: false,
    isDefault: id === 1,
    tags: [],
    syncEnabled: false,
    preventSearch: false,
  });

  afterEach(() => {
    getSettings().main.googleBooksApiKey = '';
    getSettings().lazylibrarian = [];
  });

  it('keeps tracked titles from a healthy service when another fails', async () => {
    getSettings().lazylibrarian = [magazineService(1), magazineService(2)];
    let calls = 0;
    const getMagazines = mock.method(
      LazyLibrarianAPI.prototype,
      'getMagazines',
      async () => {
        if (++calls === 1) {
          throw new Error('First service is unavailable');
        }
        return [{ title: 'Science Monthly' }];
      }
    );

    const agent = await login();
    const res = await agent
      .get('/discover/magazines')
      .query({ catalog: 'tracked' });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(getMagazines.mock.callCount(), 2);
    assert.strictEqual(res.body.results[0].title, 'Science Monthly');
  });

  it('bounds concurrent requests across tracked catalogs', async () => {
    getSettings().lazylibrarian = Array.from({ length: 5 }, (_, index) =>
      magazineService(index + 1)
    );
    let activeRequests = 0;
    let maximumActiveRequests = 0;
    let calls = 0;
    mock.method(LazyLibrarianAPI.prototype, 'getMagazines', async () => {
      const call = ++calls;
      activeRequests += 1;
      maximumActiveRequests = Math.max(maximumActiveRequests, activeRequests);
      await new Promise((resolve) => setTimeout(resolve, 10));
      activeRequests -= 1;
      return [{ title: 'Science Monthly ' + call }];
    });

    const agent = await login();
    const res = await agent
      .get('/discover/magazines')
      .query({ catalog: 'tracked' });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(calls, 5);
    assert.ok(maximumActiveRequests <= 2);
    assert.strictEqual(res.body.results.length, 5);
  });

  it('keeps responsive catalog results and stops scheduling after the deadline', async () => {
    getSettings().lazylibrarian = Array.from({ length: 5 }, (_, index) =>
      magazineService(index + 1)
    );
    const controller = new AbortController();
    const timeout = mock.method(
      AbortSignal,
      'timeout',
      () => controller.signal
    );
    let calls = 0;
    mock.method(
      LazyLibrarianAPI.prototype,
      'getMagazines',
      async (signal?: AbortSignal) => {
        assert.strictEqual(signal, controller.signal);
        const call = ++calls;
        controller.abort();
        return [{ title: `Responsive Magazine ${call}` }];
      }
    );

    const agent = await login();
    const res = await agent
      .get('/discover/magazines')
      .query({ catalog: 'tracked' });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(timeout.mock.calls[0].arguments[0], 19_000);
    assert.ok(calls > 0 && calls <= 2);
    assert.strictEqual(res.body.totalResults, calls);
  });

  it('reports an unavailable catalog when every service fails', async () => {
    getSettings().lazylibrarian = [magazineService(1)];
    mock.method(LazyLibrarianAPI.prototype, 'getMagazines', async () => {
      throw new Error('Service is unavailable');
    });

    const agent = await login();
    const res = await agent.get('/discover/magazines');

    assert.strictEqual(res.status, 503);
    assert.match(res.body.message, /LazyLibrarian is unavailable/);
  });

  it('explains how to enable public catalog search when no key is configured', async () => {
    const agent = await login();
    const res = await agent
      .get('/discover/magazines')
      .query({ catalog: 'public', query: 'Science' });

    assert.strictEqual(res.status, 503);
    assert.match(res.body.message, /Google Books API key/);
  });

  it('searches the public magazine catalog and keeps request identity title-based', async () => {
    getSettings().main.googleBooksApiKey = 'google-books-test-key';
    const searchMagazines = mock.method(
      GoogleBooksAPI.prototype,
      'searchMagazines',
      async ({
        query,
        page,
        limit,
      }: {
        query: string;
        page?: number;
        limit?: number;
      }) => {
        assert.strictEqual(query, 'The New Yorker');
        assert.strictEqual(page, 2);
        assert.strictEqual(limit, 20);

        return {
          totalItems: 21,
          results: [
            {
              id: 'new-yorker-2026',
              title: 'The New Yorker',
              publisher: 'Condé Nast',
              publishedDate: '2026-09',
              imageUrl:
                'https://books.google.com/books/content?id=new-yorker-2026',
              infoUrl: 'https://books.google.com/books?id=new-yorker-2026',
            },
          ],
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/magazines').query({
      catalog: 'public',
      query: 'The New Yorker',
      page: 2,
    });

    assert.strictEqual(res.status, 200);
    assert.strictEqual(searchMagazines.mock.callCount(), 1);
    assert.strictEqual(res.body.totalResults, 21);
    assert.strictEqual(res.body.totalPages, 2);
    assert.deepStrictEqual(res.body.results[0], {
      id: 'The New Yorker',
      provider: 'googlebooks',
      mediaType: 'magazine',
      title: 'The New Yorker',
      posterPath: 'https://books.google.com/books/content?id=new-yorker-2026',
      publisher: 'Condé Nast',
      firstPublishYear: 2026,
      latestIssue: '2026-09',
      requestable: false,
    });
  });
});

describe('GET /discover/watchlist', () => {
  it('filters local items by title and media type and applies stable title sorting', async () => {
    const userRepository = getRepository(User);
    const admin = await userRepository.findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });
    admin.plexToken = null;
    await userRepository.save(admin);

    await getRepository(Watchlist).save([
      new Watchlist({
        tmdbId: 9101,
        mediaType: MediaType.MOVIE,
        title: 'Alpha Movie',
        requestedBy: admin,
      }),
      new Watchlist({
        tmdbId: 9102,
        mediaType: MediaType.MOVIE,
        title: 'alpha 100%_ Match',
        requestedBy: admin,
      }),
      new Watchlist({
        tmdbId: 9103,
        mediaType: MediaType.MOVIE,
        title: '100xx Movie',
        requestedBy: admin,
      }),
      new Watchlist({
        tmdbId: 9104,
        mediaType: MediaType.TV,
        title: 'Alpha Series',
        requestedBy: admin,
      }),
      new Watchlist({
        externalId: 'OLwatchlistFilterW',
        mediaType: MediaType.BOOK,
        title: 'Alpha Book',
        requestedBy: admin,
      }),
    ]);

    const agent = await login();
    const filtered = await agent.get('/discover/watchlist').query({
      search: 'alpha',
      mediaType: MediaType.MOVIE,
      sortBy: 'title-asc',
    });

    assert.equal(filtered.status, 200);
    assert.equal(filtered.body.filtersSupported, true);
    assert.equal(filtered.body.totalResults, 2);
    assert.deepEqual(
      filtered.body.results.map((item: { title: string }) => item.title),
      ['alpha 100%_ Match', 'Alpha Movie']
    );

    const escapedTitle = await agent
      .get('/discover/watchlist')
      .query({ search: '100%_' });

    assert.equal(escapedTitle.status, 200);
    assert.deepEqual(
      escapedTitle.body.results.map((item: { title: string }) => item.title),
      ['alpha 100%_ Match']
    );
  });

  it('sorts recent additions first when selected and preserves saved order by default', async () => {
    const userRepository = getRepository(User);
    const admin = await userRepository.findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });
    admin.plexToken = null;
    await userRepository.save(admin);

    await getRepository(Watchlist).save([
      new Watchlist({
        tmdbId: 9201,
        mediaType: MediaType.MOVIE,
        title: 'Added First',
        createdAt: new Date('2020-01-01T00:00:00.000Z'),
        requestedBy: admin,
      }),
      new Watchlist({
        tmdbId: 9202,
        mediaType: MediaType.MOVIE,
        title: 'Added Second',
        createdAt: new Date('2022-01-01T00:00:00.000Z'),
        requestedBy: admin,
      }),
      new Watchlist({
        tmdbId: 9203,
        mediaType: MediaType.MOVIE,
        title: 'Added Last',
        createdAt: new Date('2024-01-01T00:00:00.000Z'),
        requestedBy: admin,
      }),
    ]);

    const agent = await login();
    const recentlyAdded = await agent
      .get('/discover/watchlist')
      .query({ sortBy: 'added-desc' });
    assert.deepEqual(
      recentlyAdded.body.results.map((item: { title: string }) => item.title),
      ['Added Last', 'Added Second', 'Added First']
    );

    const savedOrder = await agent.get('/discover/watchlist');
    assert.deepEqual(
      savedOrder.body.results.map((item: { title: string }) => item.title),
      ['Added First', 'Added Second', 'Added Last']
    );
  });

  it('keeps combined Plex watchlists unfiltered and reports filtering as unsupported', async () => {
    mock.method(PlexTvAPI.prototype, 'getWatchlist', async () => ({
      totalSize: 1,
      items: [
        {
          ratingKey: 'plex-movie-key',
          title: 'Plex Movie',
          type: 'movie',
          tmdbId: 123,
        },
      ],
    }));

    const userRepository = getRepository(User);
    const admin = await userRepository.findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });
    admin.plexToken = 'plex-token';
    await userRepository.save(admin);
    await getRepository(Watchlist).save(
      new Watchlist({
        externalId: 'OLwatchlistPlexW',
        mediaType: MediaType.BOOK,
        title: 'Local Book',
        requestedBy: admin,
      })
    );

    const agent = await login();
    const response = await agent
      .get('/discover/watchlist')
      .query({ search: 'does not match', mediaType: MediaType.MOVIE });

    assert.equal(response.status, 200);
    assert.equal(response.body.filtersSupported, false);
    assert.deepEqual(
      response.body.results.map((item: { title: string; source: string }) => [
        item.title,
        item.source,
      ]),
      [
        ['Local Book', 'local'],
        ['Plex Movie', 'plex'],
      ]
    );
  });

  it('rejects malformed watchlist filters before reading watchlist data', async () => {
    const agent = await login();
    const response = await agent.get('/discover/watchlist').query({
      mediaType: 'sports',
    });

    assert.equal(response.status, 400);
    assert.equal(response.body.message, 'Invalid watchlist filters.');
  });

  it('includes local book and music watchlist items for Plex users', async () => {
    mock.method(PlexTvAPI.prototype, 'getWatchlist', async () => ({
      totalSize: 1,
      items: [
        {
          ratingKey: 'plex-movie-key',
          title: 'Plex Movie',
          type: 'movie',
          tmdbId: 123,
        },
      ],
    }));

    const userRepository = getRepository(User);
    const admin = await userRepository.findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });
    admin.plexToken = 'plex-token';
    await userRepository.save(admin);

    const musicMedia = await getRepository(Media).save(
      new Media({
        tmdbId: 0,
        mbId: 'profile-release-group',
        mediaType: MediaType.MUSIC,
      })
    );
    await getRepository(Watchlist).save([
      new Watchlist({
        tmdbId: 123,
        mediaType: MediaType.MOVIE,
        title: 'Local Movie',
        requestedBy: admin,
        media: await getRepository(Media).save(
          new Media({
            tmdbId: 123,
            mediaType: MediaType.MOVIE,
          })
        ),
      }),
      new Watchlist({
        mbId: 'profile-release-group',
        mediaType: MediaType.MUSIC,
        title: 'Profile Album',
        requestedBy: admin,
        media: musicMedia,
      }),
      new Watchlist({
        externalId: 'OLprofileW',
        mediaType: MediaType.BOOK,
        title: 'Profile Book',
        requestedBy: admin,
        media: await getRepository(Media).save(
          new Media({
            tmdbId: 0,
            mediaType: MediaType.BOOK,
          })
        ),
      }),
    ]);

    const agent = await login();
    const res = await agent.get('/discover/watchlist');

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results.map(
        (item: {
          title: string;
          mediaType: string;
          mbId?: string;
          externalId?: string;
        }) => ({
          title: item.title,
          mediaType: item.mediaType,
          mbId: item.mbId,
          externalId: item.externalId,
        })
      ),
      [
        {
          title: 'Local Movie',
          mediaType: 'movie',
          mbId: null,
          externalId: null,
        },
        {
          title: 'Profile Album',
          mediaType: 'music',
          mbId: 'profile-release-group',
          externalId: null,
        },
        {
          title: 'Profile Book',
          mediaType: 'book',
          mbId: null,
          externalId: 'OLprofileW',
        },
      ]
    );
    assert.strictEqual(res.body.totalResults, 3);
  });

  it('ignores incomplete local book and music watchlist rows when paginating', async () => {
    mock.method(
      PlexTvAPI.prototype,
      'getWatchlist',
      async (options: unknown) => {
        const { offset } = options as { offset?: number };
        assert.strictEqual(offset, 0);

        return {
          totalSize: 1,
          items: [
            {
              ratingKey: 'plex-movie-key',
              title: 'Plex Movie',
              type: 'movie',
              tmdbId: 123,
            },
          ],
        };
      }
    );

    const userRepository = getRepository(User);
    const admin = await userRepository.findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });
    admin.plexToken = 'plex-token';
    await userRepository.save(admin);

    await getRepository(Watchlist).save([
      new Watchlist({
        mediaType: MediaType.MUSIC,
        title: 'Broken Album',
        requestedBy: admin,
      }),
      new Watchlist({
        mediaType: MediaType.BOOK,
        title: 'Broken Book',
        requestedBy: admin,
      }),
      new Watchlist({
        externalId: 'OLvalidW',
        mediaType: MediaType.BOOK,
        title: 'Valid Book',
        requestedBy: admin,
      }),
    ]);

    const agent = await login();
    const res = await agent.get('/discover/watchlist');

    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(
      res.body.results.map((item: { title: string }) => item.title),
      ['Valid Book', 'Plex Movie']
    );
    assert.strictEqual(res.body.totalResults, 2);
    assert.strictEqual(res.body.totalPages, 1);
  });

  it('paginates renderable local watchlist rows in stable insertion order', async () => {
    const userRepository = getRepository(User);
    const admin = await userRepository.findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });
    admin.plexToken = null;
    await userRepository.save(admin);

    await getRepository(Watchlist).save([
      ...Array.from(
        { length: 22 },
        (_, index) =>
          new Watchlist({
            externalId: `OLPAGE${index}W`,
            mediaType: MediaType.BOOK,
            title: `Local Book ${index}`,
            requestedBy: admin,
          })
      ),
      new Watchlist({
        mediaType: MediaType.MOVIE,
        title: 'Incomplete Movie',
        requestedBy: admin,
      }),
      new Watchlist({
        mbId: '',
        mediaType: MediaType.MUSIC,
        title: 'Incomplete Album',
        requestedBy: admin,
      }),
    ]);

    const agent = await login();
    const response = await agent.get('/discover/watchlist?page=2');

    assert.strictEqual(response.status, 200);
    assert.deepStrictEqual(
      response.body.results.map((item: { title: string }) => item.title),
      ['Local Book 20', 'Local Book 21']
    );
    assert.strictEqual(response.body.totalResults, 22);
    assert.strictEqual(response.body.totalPages, 2);
  });
});

describe('book language discovery policy', () => {
  it('applies policy to the provider query and rejects unknown or disallowed returned books', async (t) => {
    const settings = getSettings();
    const original = structuredClone(settings.metadataSettings);
    settings.metadataSettings = { ...original, allowedBookLanguages: ['eng'] };
    t.after(() => {
      settings.replaceSection('metadataSettings', original);
    });
    let sent = '';
    mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async ({ query }: { query: string }) => {
        sent = query;
        return {
          numFound: 3,
          start: 0,
          docs: [
            {
              key: '/works/OL1W',
              title: 'English Book',
              language: ['eng'],
              first_publish_year: 2020,
              cover_i: 101,
            },
            {
              key: '/works/OL2W',
              title: 'Spanish Book',
              language: ['spa'],
              first_publish_year: 2020,
              cover_i: 102,
            },
            {
              key: '/works/OL3W',
              title: 'Unknown Book',
              first_publish_year: 2020,
              cover_i: 103,
            },
          ],
        };
      }
    );
    const agent = await login();
    const response = await agent.get(
      '/discover/books?format=ebook&sortBy=trending'
    );
    assert.equal(response.status, 200);
    assert.match(sent, /language:eng/);
    assert.doesNotMatch(sent, /\*:\*/);
    assert.deepEqual(
      response.body.results.map((book: { title: string }) => book.title),
      ['English Book']
    );
  });

  it('skips Hardcover trending for audiobooks when only an ebook Bookshelf server is configured', async (t) => {
    const settings = getSettings();
    const originalReadarr = settings.readarr;
    const originalMetadata = structuredClone(settings.metadataSettings);
    settings.readarr = [
      {
        id: 10,
        name: 'Ebook Bookshelf',
        hostname: 'bookshelf.test',
        port: 8787,
        apiKey: 'ebook-key',
        useSsl: false,
        baseUrl: '',
        serviceType: 'ebook',
        isDefault: true,
      } as ReadarrSettings,
      {
        id: 20,
        name: 'Bindery Audio',
        hostname: 'bindery.test',
        port: 8788,
        apiKey: 'audio-key',
        useSsl: false,
        baseUrl: '',
        backend: 'bindery',
        serviceType: 'audiobook',
      } as ReadarrSettings,
    ];
    settings.metadataSettings = {
      ...originalMetadata,
      hardcoverToken: 'hc-trending-token',
    };
    clearHardcoverTrendingCache();
    t.after(() => {
      settings.readarr = originalReadarr;
      settings.replaceSection('metadataSettings', originalMetadata);
      clearHardcoverTrendingCache();
    });

    const fetchMock = mock.method(globalThis, 'fetch', async () => {
      throw new Error(
        'Hardcover should not run for audiobook trending without an audiobook Bookshelf server'
      );
    });
    const searchBooksMock = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async () => ({
        numFound: 1,
        start: 0,
        docs: [
          {
            key: '/works/OL-audio-1',
            title: 'Open Library Audiobook',
            cover_i: 111,
            first_publish_year: 2022,
          },
        ],
      })
    );

    const agent = await login();
    const res = await agent.get(
      '/discover/books?format=audiobook&sortBy=trending'
    );

    assert.strictEqual(res.status, 200);
    assert.strictEqual(fetchMock.mock.callCount(), 0);
    assert.strictEqual(searchBooksMock.mock.callCount(), 1);
    assert.deepStrictEqual(
      res.body.results.map((book: { title: string }) => book.title),
      ['Open Library Audiobook']
    );
  });

  it('falls back to Open Library when Hardcover trending returns no visible results', async (t) => {
    const settings = getSettings();
    const originalReadarr = settings.readarr;
    const originalMetadata = structuredClone(settings.metadataSettings);
    settings.readarr = [
      {
        id: 10,
        name: 'Ebook Bookshelf',
        hostname: 'bookshelf.test',
        port: 8787,
        apiKey: 'ebook-key',
        useSsl: false,
        baseUrl: '',
        serviceType: 'ebook',
        isDefault: true,
      } as ReadarrSettings,
    ];
    settings.metadataSettings = {
      ...originalMetadata,
      hardcoverToken: 'hc-trending-token',
      allowedBookLanguages: ['ger'],
    };
    clearHardcoverTrendingCache();
    t.after(() => {
      settings.readarr = originalReadarr;
      settings.replaceSection('metadataSettings', originalMetadata);
      clearHardcoverTrendingCache();
    });

    mock.method(
      globalThis,
      'fetch',
      async (_url: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          query?: string;
        };
        const data = body.query?.includes('books_trending')
          ? { books_trending: { ids: [101] } }
          : {
              books: [
                {
                  id: 101,
                  title: 'English Only Hardcover Book',
                  cached_contributors: [{ author: { name: 'Author' } }],
                  default_physical_edition: {
                    isbn_13: '9780593135204',
                    language: { code3: 'eng' },
                  },
                },
              ],
            };
        return new Response(JSON.stringify({ data }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    );
    const searchBooksMock = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async ({ query }: { query: string }) => {
        assert.match(query, /language:ger/);
        return {
          numFound: 1,
          start: 0,
          docs: [
            {
              key: '/works/OL-ger-1',
              title: 'Deutsches Buch',
              language: ['ger'],
              cover_i: 222,
              first_publish_year: 2022,
            },
          ],
        };
      }
    );

    const agent = await login();
    const res = await agent.get('/discover/books?format=ebook&sortBy=trending');

    assert.strictEqual(res.status, 200);
    assert.strictEqual(searchBooksMock.mock.callCount(), 1);
    assert.deepStrictEqual(
      res.body.results.map((book: { title: string }) => book.title),
      ['Deutsches Buch']
    );
  });
});
