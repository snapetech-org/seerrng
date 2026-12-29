/**
 * Smarter global search: intent lookups, the top result, ranking, the
 * streamed search and suggestions.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import {
  after,
  afterEach,
  before,
  beforeEach,
  describe,
  it,
  mock,
} from 'node:test';

import AudiobookshelfPodcastsAPI from '@server/api/audiobookshelfPodcasts';
import AurralAPI from '@server/api/aurral';
import CoverArtArchive from '@server/api/coverartarchive';
import ExternalAPI from '@server/api/externalapi';
import MusicBrainz from '@server/api/musicbrainz';
import OpenLibraryAPI from '@server/api/openlibrary';
import ReadarrAPI from '@server/api/servarr/readarr';
import TheAudioDb from '@server/api/theaudiodb';
import TmdbPersonMapper from '@server/api/themoviedb/personMapper';
import { resetAurralCatalogSearchBackoff } from '@server/lib/aurralCatalogSearch';
import { clearSearchProviderCache } from '@server/lib/searchProviderCache';
import {
  bookPageId,
  learnSearchResults,
  resetSearchSuggestIndex,
} from '@server/lib/searchSuggest';
import { SUGGEST_LIVE_BUDGET_MS } from '@server/lib/searchSuggestLive';
import {
  getSettings,
  type AudiobookshelfSettings,
  type AurralSettings,
  type LidarrSettings,
  type ReadarrSettings,
} from '@server/lib/settings';
import { checkUser } from '@server/middleware/auth';
import { setupTestDb } from '@server/test/db';
import { waitForBackgroundTasks } from '@server/utils/backgroundTasks';
import express from 'express';
import * as OpenApiValidator from 'express-openapi-validator';
import rateLimit from 'express-rate-limit';
import session from 'express-session';
import request from 'supertest';
import authRoutes from './auth';
import { clearPodcastCaches } from './podcast';
import searchRoutes, { SUGGEST_BUDGET_MS } from './search';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const NATE = {
  id: 1_000_001,
  media_type: 'person',
  name: 'Nate Bargatze',
  known_for_department: 'Acting',
  popularity: 9,
  profile_path: '/nate.jpg',
  adult: false,
  known_for: [
    {
      id: 2_000_001,
      media_type: 'movie',
      title: 'Nate Bargatze: Hello World',
      genre_ids: [35],
    },
  ],
};
const NATE_DIAZ = {
  id: 1_000_002,
  media_type: 'person',
  name: 'Nate Diaz',
  known_for_department: 'Acting',
  popularity: 14,
  adult: false,
  known_for: [
    { id: 3_000_001, media_type: 'movie', title: 'UFC 196', genre_ids: [99] },
  ],
};
const movie = (id: number, title: string, date: string, extra = {}) => ({
  id,
  media_type: 'movie',
  title,
  original_title: title,
  release_date: date,
  genre_ids: [35],
  popularity: 5,
  vote_average: 7.4,
  vote_count: 120,
  poster_path: `/${id}.jpg`,
  overview: '',
  adult: false,
  original_language: 'en',
  video: false,
  ...extra,
});
const SPECIALS = [
  movie(2_000_001, 'Nate Bargatze: Hello World', '2023-01-31', {
    character: 'Himself',
  }),
  movie(
    2_000_002,
    'Nate Bargatze: The Greatest Average American',
    '2021-04-27',
    {
      character: 'Himself',
    }
  ),
  movie(2_000_003, 'Nate Bargatze: The Tennessee Kid', '2019-01-29', {
    character: 'Himself',
  }),
];
// a film he acted in: not a special, must not land in the specials
const ACTING_ROLE = movie(2_000_009, 'The Underdoggs', '2024-01-26', {
  character: 'Coach',
  genre_ids: [35],
});
const NATE_FILM = movie(4_000_001, 'Nate', '2017-05-05', {
  genre_ids: [18],
  popularity: 30,
});

type TmdbHandler = (path: string, params: Record<string, unknown>) => unknown;
let tmdbCalls: { path: string; params: Record<string, unknown> }[] = [];
const mockTmdb = (handler: TmdbHandler, delayMs = 0) => {
  (
    mock.method as unknown as (
      object: object,
      name: string,
      implementation: (...args: unknown[]) => unknown
    ) => void
  ).call(
    mock,
    ExternalAPI.prototype,
    'get',
    async (endpoint: unknown, config: unknown) => {
      const params = ((config as { params?: Record<string, unknown> })
        ?.params ?? {}) as Record<string, unknown>;
      const path = String(endpoint);
      tmdbCalls.push({ path, params });
      if (delayMs) await sleep(delayMs);
      const answer = handler(path, params);
      if (answer !== undefined) return answer;
      if (path === '/search.json') return { numFound: 0, start: 0, docs: [] };
      return { page: 1, total_pages: 1, total_results: 0, results: [] };
    }
  );
};

const nateHandler: TmdbHandler = (path, params) => {
  if (path === '/search/multi') {
    return {
      page: 1,
      total_pages: 1,
      total_results: 2,
      results: [
        NATE_FILM,
        // TMDB's own multi search for "nate standup" finds next to nothing
      ].filter(() => String(params.query) !== 'nate standup'),
    };
  }
  if (path === '/search/person')
    return {
      page: 1,
      total_pages: 1,
      total_results: 2,
      results: [NATE_DIAZ, NATE],
    };
  if (path === '/search/movie')
    return {
      page: 1,
      total_pages: 1,
      total_results: 2,
      results: [NATE_FILM, SPECIALS[0]],
    };
  if (path === `/person/${NATE.id}/combined_credits`)
    return { id: NATE.id, cast: [...SPECIALS, ACTING_ROLE], crew: [] };
  if (path === '/discover/movie')
    return {
      page: 1,
      total_pages: 1,
      total_results: 1,
      results: [SPECIALS[2]],
    };
  return undefined;
};

const quietProviders = () => {
  mock.method(MusicBrainz.prototype, 'searchAlbumWithTotal', async () => ({
    results: [],
    totalResults: 0,
  }));
  mock.method(MusicBrainz.prototype, 'searchArtistWithTotal', async () => ({
    results: [],
    totalResults: 0,
  }));
  mock.method(TmdbPersonMapper.prototype, 'batchGetMappings', async () => ({}));
  mock.method(TheAudioDb.prototype, 'batchGetArtistImages', async () => ({}));
};

let app: express.Express;
let server: Server;
let baseUrl = '';

const createApp = () => {
  const created = express();
  created.use(express.json());
  created.use(
    session({
      secret: randomBytes(32).toString('hex'),
      cookie: { secure: 'auto' },
      resave: false,
      saveUninitialized: false,
    })
  );
  created.use(rateLimit({ windowMs: 60_000, limit: 10_000 }), checkUser);
  created.use('/auth', authRoutes);
  created.use('/search', searchRoutes);
  created.use(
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
  return created;
};

const login = async () => {
  const settings = getSettings();
  const prior = settings.main.localLogin;
  settings.main.localLogin = true;
  try {
    const agent = request.agent(app);
    const res = await agent
      .post('/auth/local')
      .send({ email: 'friend@seerr.dev', password: 'test1234' });
    assert.equal(res.status, 200);
    return {
      agent,
      cookie: String(res.headers['set-cookie']?.[0] ?? '').split(';')[0],
    };
  } finally {
    settings.main.localLogin = prior;
  }
};

type StreamEvent = {
  type: string;
  group?: string;
  results?: {
    mediaType: string;
    id: number | string;
    title?: string;
    name?: string;
  }[];
  topResult?: {
    kind: string;
    item: { id: number; name?: string };
    works: { id: number }[];
  };
  failedSources?: string[];
  intent?: { kind: string; entity: string };
  at: number;
};
const readStream = async (query: Record<string, string>, cookie: string) => {
  const started = performance.now();
  const response = await fetch(
    `${baseUrl}/search/stream?${new URLSearchParams(query)}`,
    {
      headers: { cookie },
    }
  );
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /ndjson/);
  const reader = (response.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  const events: StreamEvent[] = [];
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf('\n');
      if (line)
        events.push({ ...JSON.parse(line), at: performance.now() - started });
    }
  }
  return events;
};

setupTestDb();

before(() => {
  app = createApp();
  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
  server.closeAllConnections?.();
});
beforeEach(() => {
  tmdbCalls = [];
  getSettings().lidarr = [{ id: 0, name: 'Lidarr' } as LidarrSettings];
  getSettings().readarr = [];
});
afterEach(async () => {
  await waitForBackgroundTasks();
  mock.restoreAll();
  clearSearchProviderCache();
  resetSearchSuggestIndex();
  getSettings().lidarr = [];
  getSettings().readarr = [];
});

describe('music search with DroppedNeedle as the only music service', () => {
  const album = {
    id: 'a1a2a3a4-b1b2-41c2-91d2-e1e2e3e4e5e6',
    title: 'Needle Drops',
    'primary-type': 'Album',
  };

  beforeEach(() => {
    const settings = getSettings();
    settings.lidarr = [];
    settings.droppedneedle = [
      {
        id: 0,
        name: 'DroppedNeedle',
        hostname: 'droppedneedle.test',
        port: 8080,
        useSsl: false,
        apiKey: 'key',
        isDefault: true,
        syncEnabled: false,
      },
    ];
    mock.method(
      CoverArtArchive.prototype,
      'batchGetCoverArt',
      async () => ({})
    );
    mockTmdb((path) =>
      path === '/release-group'
        ? { 'release-groups': [album], count: 1 }
        : undefined
    );
  });

  afterEach(() => {
    getSettings().droppedneedle = [];
  });

  it('finds albums through MusicBrainz and suggests them on subsequent searches', async () => {
    const { agent } = await login();
    const search = await agent
      .get('/search')
      .query({ query: album.title, type: 'music' })
      .expect(200);
    assert.equal(search.body.results[0]?.id, album.id);

    const suggestions = await agent
      .get('/search/suggest')
      .query({ q: 'needle', types: 'album' })
      .expect(200);
    assert.equal(suggestions.body.titles[0]?.id, album.id);
  });

  it('keeps disabled music out of searches and suggestions', async () => {
    const settings = getSettings();
    const categories = settings.main.enabledMediaCategories;
    settings.main.enabledMediaCategories = { ...categories, music: false };
    try {
      learnSearchResults([{ ...album, mediaType: 'album' }]);
      const { agent } = await login();
      const search = await agent
        .get('/search')
        .query({ query: album.title, type: 'music' })
        .expect(200);
      const suggestions = await agent
        .get('/search/suggest')
        .query({ q: 'needle', types: 'album' })
        .expect(200);
      assert.deepEqual(search.body.results, []);
      assert.deepEqual(suggestions.body.titles, []);
      assert.ok(!tmdbCalls.some(({ path }) => path === '/release-group'));
    } finally {
      settings.main.enabledMediaCategories = categories;
    }
  });
});

describe('intent-aware global search', () => {
  it('answers "nate standup" with Nate Bargatze and his specials on top', async () => {
    mockTmdb(nateHandler);
    quietProviders();
    const { agent } = await login();
    const res = await agent.get('/search').query({ query: 'nate standup' });
    assert.equal(res.status, 200);
    assert.equal(res.body.intent.kind, 'person-works');
    assert.equal(res.body.intent.format, 'standup');
    assert.equal(res.body.topResult.kind, 'person');
    assert.equal(res.body.topResult.item.name, 'Nate Bargatze');
    assert.equal(res.body.topResult.label, 'Stand-up specials');
    const workIds = res.body.topResult.works.map(
      (work: { id: number }) => work.id
    );
    assert.deepEqual(
      workIds,
      [2_000_001, 2_000_002, 2_000_003],
      'newest special first'
    );
    assert.ok(
      !workIds.includes(ACTING_ROLE.id),
      'an acting role is not a special'
    );
    const movies = res.body.results.filter(
      (result: { mediaType: string }) => result.mediaType === 'movie'
    );
    assert.equal(movies[0].title, 'Nate Bargatze: Hello World');
    assert.ok(
      movies[0].matchScore >
        (movies.find((m: { id: number }) => m.id === NATE_FILM.id)
          ?.matchScore ?? 0)
    );
    const keywordCall = tmdbCalls.find(
      (call) => call.path === '/discover/movie'
    );
    assert.equal(keywordCall?.params.with_keywords, '9716');
    assert.equal(keywordCall?.params.with_people, String(NATE.id));
  });

  it('opens a series at the asked season', async () => {
    mockTmdb((path) =>
      path === '/search/tv'
        ? {
            page: 1,
            total_pages: 1,
            total_results: 1,
            results: [
              {
                id: 136_315,
                media_type: 'tv',
                name: 'The Bear',
                original_name: 'The Bear',
                first_air_date: '2022-06-23',
                origin_country: ['US'],
                genre_ids: [18, 35],
                popularity: 80,
                overview: '',
                vote_average: 8,
                vote_count: 1000,
                original_language: 'en',
              },
            ],
          }
        : undefined
    );
    quietProviders();
    const { agent } = await login();
    const res = await agent
      .get('/search')
      .query({ query: 'the bear season 3' });
    assert.equal(res.status, 200);
    assert.equal(res.body.topResult.kind, 'title');
    assert.equal(res.body.topResult.item.id, 136_315);
    assert.equal(res.body.topResult.season, 3);
  });

  it('browses "2015 horror" by genre and year', async () => {
    mockTmdb((path) =>
      path === '/discover/movie'
        ? {
            page: 1,
            total_pages: 1,
            total_results: 1,
            results: [
              movie(270_303, 'It Follows', '2015-03-13', {
                genre_ids: [27],
                popularity: 40,
              }),
            ],
          }
        : undefined
    );
    quietProviders();
    const { agent } = await login();
    const res = await agent.get('/search').query({ query: '2015 horror' });
    assert.equal(res.status, 200);
    assert.equal(res.body.intent.kind, 'discover');
    const discover = tmdbCalls.find((call) => call.path === '/discover/movie');
    assert.equal(discover?.params.with_genres, '27');
    assert.equal(discover?.params['primary_release_date.gte'], '2015-01-01');
    assert.equal(discover?.params['primary_release_date.lte'], '2015-12-31');
    assert.equal(res.body.results[0].title, 'It Follows');
  });

  it('asks MusicBrainz for live albums on "<artist> live"', async () => {
    mockTmdb(() => undefined);
    const albumSearch = mock.method(
      MusicBrainz.prototype,
      'searchAlbumWithTotal',
      async () => ({
        results: [],
        totalResults: 0,
      })
    );
    const artistSearch = mock.method(
      MusicBrainz.prototype,
      'searchArtistWithTotal',
      async () => ({
        results: [],
        totalResults: 0,
      })
    );
    mock.method(
      TmdbPersonMapper.prototype,
      'batchGetMappings',
      async () => ({})
    );
    mock.method(TheAudioDb.prototype, 'batchGetArtistImages', async () => ({}));
    const { agent } = await login();
    const res = await agent.get('/search').query({ query: 'metallica live' });
    assert.equal(res.status, 200);
    const albumQuery = (
      albumSearch.mock.calls[0].arguments[0] as { query: string }
    ).query;
    assert.match(albumQuery, /artist:\(metallica\)/);
    assert.match(albumQuery, /secondarytype:live/);
    assert.equal(
      (artistSearch.mock.calls[0].arguments[0] as { query: string }).query,
      'metallica'
    );
  });

  it('falls back to a "did you mean" correction when nothing matches', async () => {
    mockTmdb(nateHandler);
    quietProviders();
    const { agent } = await login();
    // teach the index the name, as an earlier search would
    await agent.get('/search').query({ query: 'nate standup' });
    mock.restoreAll();
    mockTmdb((path, params) =>
      path === '/search/multi' && params.query === 'nate bargatze'
        ? { page: 1, total_pages: 1, total_results: 1, results: [NATE] }
        : undefined
    );
    quietProviders();
    const res = await agent.get('/search').query({ query: 'nate bergatze' });
    assert.equal(res.status, 200);
    assert.equal(res.body.correctedQuery, 'nate bargatze');
    assert.equal(res.body.results[0].name, 'Nate Bargatze');
    assert.equal(res.body.topResult?.item.name, 'Nate Bargatze');
  });
});

describe('stand-up specials of the person only', () => {
  it("leaves out a relative's special, guest spots and specials they produced", async () => {
    // his father's special shares the surname; he guests in another comedian's
    // special; he produced a third, which TMDB's people filter also returns
    const RELATIVE = movie(
      5_000_001,
      'Stephen Bargatze: Out in a Minute',
      '2023-06-01',
      {
        character: 'Himself',
        order: 2,
      }
    );
    const GUEST = movie(5_000_002, 'Are We Good?', '2024-02-01', {
      character: 'Self',
      order: 3,
    });
    const PRODUCED = movie(
      5_000_003,
      'Ryan Hamilton: This Just Hit Me',
      '2024-05-01',
      {
        job: 'Executive Producer',
        department: 'Production',
      }
    );
    mockTmdb((path, params) => {
      if (path === `/person/${NATE.id}/combined_credits`)
        return {
          id: NATE.id,
          cast: [...SPECIALS, ACTING_ROLE, RELATIVE, GUEST],
          crew: [{ ...PRODUCED, job: 'Writer', department: 'Writing' }],
        };
      if (path === '/discover/movie')
        return {
          page: 1,
          total_pages: 1,
          total_results: 2,
          results: [SPECIALS[2], PRODUCED],
        };
      if (path === '/search/movie')
        return {
          page: 1,
          total_pages: 1,
          total_results: 3,
          results: [NATE_FILM, SPECIALS[0], RELATIVE],
        };
      return nateHandler(path, params);
    });
    quietProviders();
    const { agent } = await login();
    const res = await agent.get('/search').query({ query: 'nate standup' });
    assert.equal(res.status, 200);
    assert.deepEqual(
      res.body.topResult.works.map((work: { id: number }) => work.id),
      [2_000_001, 2_000_002, 2_000_003]
    );
  });
});

describe('GET /search/stream', () => {
  it('streams fast results first while a slow catalog fills in later', async () => {
    mockTmdb(nateHandler, 40);
    quietProviders();
    getSettings().readarr = [
      {
        id: 7,
        hostname: 'bookshelf.test',
        port: 8787,
        apiKey: 'test',
        useSsl: false,
        baseUrl: '',
        serviceType: 'ebook',
      } as ReadarrSettings,
    ];
    mock.method(ReadarrAPI.prototype, 'lookupAuthor', async () => {
      await sleep(1_500);
      return [{ foreignAuthorId: 'a-1', authorName: 'Nate Standup' }];
    });
    mock.method(OpenLibraryAPI.prototype, 'searchAuthors', async () => ({
      numFound: 0,
      start: 0,
      docs: [],
    }));
    const { cookie } = await login();
    const events = await readStream(
      { query: 'nate standup', groups: 'video,music,authors' },
      cookie
    );
    assert.equal(events[0].type, 'intent');
    assert.equal(events[0].intent?.entity, 'nate');
    const video = events.find(
      (event) => event.type === 'results' && event.group === 'video'
    );
    const authors = events.find(
      (event) => event.type === 'results' && event.group === 'authors'
    );
    assert.ok(video && authors);
    assert.equal(video.topResult?.item.name, 'Nate Bargatze');
    assert.ok(video.at < 700, `first results after ${Math.round(video.at)} ms`);
    assert.ok(authors.at > video.at + 1_000, 'the slow catalog answered later');
    assert.equal(authors.results?.[0].name, 'Nate Standup');
    const done = events[events.length - 1];
    assert.equal(done.type, 'done');
    assert.deepEqual(done.failedSources, []);
  });

  it('names the sources that did not answer and keeps the rest', async () => {
    mockTmdb(nateHandler);
    mock.method(MusicBrainz.prototype, 'searchAlbumWithTotal', async () => {
      throw Object.assign(new Error('503 Service Unavailable'), {
        response: { status: 503 },
      });
    });
    mock.method(MusicBrainz.prototype, 'searchArtistWithTotal', async () => {
      throw new Error('503 Service Unavailable');
    });
    mock.method(
      TmdbPersonMapper.prototype,
      'batchGetMappings',
      async () => ({})
    );
    mock.method(TheAudioDb.prototype, 'batchGetArtistImages', async () => ({}));
    const { cookie } = await login();
    const events = await readStream(
      { query: 'nate standup', groups: 'video,music' },
      cookie
    );
    const video = events.find(
      (event) => event.type === 'results' && event.group === 'video'
    );
    assert.ok(video?.results?.length);
    const done = events[events.length - 1];
    assert.equal(done.type, 'done');
    assert.deepEqual(done.failedSources, ['Music']);
  });

  it('shows the first book catalog to answer while the slower one is still looking', async () => {
    mockTmdb(() => undefined);
    getSettings().readarr = [
      {
        id: 7,
        hostname: 'bookshelf.test',
        port: 8787,
        apiKey: 'test',
        useSsl: false,
        baseUrl: '',
        serviceType: 'ebook',
      } as ReadarrSettings,
    ];
    const openLibrary = mock.method(
      OpenLibraryAPI.prototype,
      'searchBooks',
      async () => {
        await sleep(50);
        return {
          numFound: 1,
          start: 0,
          docs: [
            {
              key: '/works/OL27448W',
              title: 'The Left Hand of Darkness',
              author_name: ['Ursula K. Le Guin'],
            },
          ],
        };
      }
    );
    const bookshelf = mock.method(
      ReadarrAPI.prototype,
      'lookupBook',
      async () => {
        await sleep(1_200);
        return [
          {
            id: 0,
            foreignBookId: 'hc:12345',
            title: 'The Dispossessed',
            authorTitle: 'Ursula K. Le Guin',
          },
        ];
      }
    );
    const { cookie } = await login();
    const events = await readStream(
      { query: 'ursula le guin', groups: 'books' },
      cookie
    );
    const books = events.filter(
      (event) => event.type === 'results' && event.group === 'books'
    );
    assert.equal(books.length, 2, JSON.stringify(books));
    const [early, full] = books as (StreamEvent & { more?: boolean })[];
    assert.equal(early.more, true);
    assert.ok(early.at < 700, `early books after ${Math.round(early.at)} ms`);
    assert.deepEqual(
      early.results?.map((result) => result.title),
      ['The Left Hand of Darkness']
    );
    assert.equal(full.more, undefined);
    assert.ok(full.at > 1_000, 'the full answer waits for Bookshelf');
    assert.deepEqual(full.results?.map((result) => result.title).sort(), [
      'The Dispossessed',
      'The Left Hand of Darkness',
    ]);
    // each catalog was asked once for the three searches
    assert.equal(openLibrary.mock.callCount(), 1);
    assert.equal(bookshelf.mock.callCount(), 1);
    assert.equal(events[events.length - 1].type, 'done');
  });

  it('finds podcast shows when a podcast library is set up, and keeps the answer', async () => {
    // the stream refreshes trending suggestions from TMDB in the background
    mockTmdb(() => undefined);
    const settings = getSettings();
    const original = settings.audiobookshelf;
    const { cookie } = await login();
    try {
      settings.audiobookshelf = null;
      const unconfigured = await readStream(
        { query: 'the daily', groups: 'podcasts' },
        cookie
      );
      assert.deepEqual(
        unconfigured.map((event) => event.type),
        ['intent', 'done']
      );

      settings.audiobookshelf = {
        id: 1,
        name: 'ABS',
        hostname: 'abs.local',
        port: 13378,
        apiKey: 'secret-abs-key',
        useSsl: false,
        baseUrl: '',
        libraryId: 'books',
        libraryName: 'Books',
        syncEnabled: true,
      } as AudiobookshelfSettings;
      mock.method(
        AudiobookshelfPodcastsAPI.prototype,
        'getLibraries',
        async () => [
          {
            id: 'pod-lib',
            name: 'Podcasts',
            mediaType: 'podcast',
            folders: [],
          },
        ]
      );
      mock.method(
        AudiobookshelfPodcastsAPI.prototype,
        'getPodcastLibraryItems',
        async () => ({
          total: 1,
          limit: 500,
          page: 0,
          results: [
            {
              id: 'li_daily',
              title: 'The Daily',
              tags: [],
              feedUrl: 'https://feeds.example.test/daily',
            },
          ],
        })
      );
      mock.method(
        AudiobookshelfPodcastsAPI.prototype,
        'getUsers',
        async () => []
      );
      const directory = mock.method(
        AudiobookshelfPodcastsAPI.prototype,
        'searchPodcasts',
        async () => [
          {
            itunesId: '1200361736',
            title: 'The Daily',
            author: 'The New York Times',
            coverUrl: 'https://images.example.test/daily.jpg',
            feedUrl: 'https://feeds.example.test/daily',
            genres: ['News'],
            episodeCount: 2795,
            explicit: false,
          },
          {
            itunesId: '42',
            title: 'The Daily Show: Ears Edition',
            author: 'Comedy Central',
            coverUrl: null,
            feedUrl: 'https://feeds.example.test/tds',
            genres: [],
            episodeCount: 900,
            explicit: false,
          },
        ]
      );

      const events = await readStream(
        { query: 'the daily', groups: 'podcasts' },
        cookie
      );
      const podcasts = events.find(
        (event) => event.type === 'results' && event.group === 'podcasts'
      );
      assert.ok(podcasts, JSON.stringify(events));
      const shows = (podcasts.results ?? []) as unknown as {
        mediaType: string;
        id: string;
        title: string;
        inLibrary: boolean;
      }[];
      assert.deepEqual(
        shows.map((show) => [
          show.mediaType,
          show.id,
          show.title,
          show.inLibrary,
        ]),
        [
          ['podcast', 'li_daily', 'The Daily', true],
          ['podcast', '42', 'The Daily Show: Ears Edition', false],
        ]
      );

      // the same search again (another tab, a Retry) does not ask iTunes
      await readStream({ query: 'The  Daily', groups: 'podcasts' }, cookie);
      assert.equal(directory.mock.callCount(), 1);
    } finally {
      settings.audiobookshelf = original;
      clearPodcastCaches();
    }
  });

  it('rejects unknown groups', async () => {
    const { agent } = await login();
    const res = await agent
      .get('/search/stream')
      .query({ query: 'x', groups: 'video,nope' });
    assert.equal(res.status, 400);
  });
});

describe('GET /search/suggest', () => {
  it('suggests people, titles and intent queries from what search learned', async () => {
    mockTmdb(nateHandler);
    quietProviders();
    const { agent } = await login();
    await agent.get('/search').query({ query: 'nate standup' });

    const partial = await agent
      .get('/search/suggest')
      .query({ q: 'nate barg' });
    assert.equal(partial.status, 200);
    assert.equal(partial.body.people[0].title, 'Nate Bargatze');
    assert.ok(partial.body.elapsedMs <= SUGGEST_BUDGET_MS + 50);

    const typing = await agent.get('/search/suggest').query({ q: 'nate st' });
    assert.ok(
      typing.body.queries.some(
        (entry: { text: string; kind: string }) =>
          entry.text === 'Nate Bargatze stand-up specials' &&
          entry.kind === 'intent'
      ),
      JSON.stringify(typing.body.queries)
    );
    assert.ok(
      typing.body.titles.some((title: { title: string }) =>
        title.title.startsWith('Nate Bargatze:')
      )
    );

    const typo = await agent.get('/search/suggest').query({ q: 'bergatze' });
    assert.equal(typo.body.didYouMean, 'bargatze');
    assert.equal(typo.body.people[0]?.title, 'Nate Bargatze');
  });

  it('corrects a misspelled comedian from the seeded dictionary without a prior search', async () => {
    mockTmdb((path, params) => {
      if (path === '/person/popular')
        return params.page === 1
          ? { page: 1, total_pages: 5, total_results: 1, results: [NATE_DIAZ] }
          : {
              page: params.page,
              total_pages: 5,
              total_results: 1,
              results: [],
            };
      if (path === '/discover/movie' && params.with_keywords === '9716')
        return params.page === 1
          ? {
              page: 1,
              total_pages: 5,
              total_results: 1,
              results: [SPECIALS[1]],
            }
          : {
              page: params.page,
              total_pages: 5,
              total_results: 1,
              results: [],
            };
      return undefined;
    });
    const { agent } = await login();
    // the first suggestion request seeds the dictionary in the background
    await agent.get('/search/suggest').query({ q: 'zz' });
    await agent.get('/search/suggest').query({ q: 'zzz' });
    await waitForBackgroundTasks();
    assert.ok(tmdbCalls.some((call) => call.path === '/person/popular'));
    const typo = await agent.get('/search/suggest').query({ q: 'bergatze' });
    assert.equal(typo.body.didYouMean, 'bargatze');
    assert.ok(
      typo.body.titles.some((title: { title: string }) =>
        title.title.includes('Bargatze')
      )
    );
  });

  it('answers within the budget from TMDB when the index knows nothing yet', async () => {
    mockTmdb(nateHandler, 20);
    const { agent } = await login();
    const res = await agent.get('/search/suggest').query({ q: 'nate' });
    assert.equal(res.status, 200);
    assert.ok(
      res.body.elapsedMs <= SUGGEST_BUDGET_MS + 50,
      `${res.body.elapsedMs} ms`
    );
    assert.ok(
      res.body.titles.some((title: { title: string }) => title.title === 'Nate')
    );
  });

  const useBookshelf = () => {
    getSettings().readarr = [
      {
        id: 7,
        hostname: 'bookshelf.test',
        port: 8787,
        apiKey: 'test',
        useSsl: false,
        baseUrl: '',
        serviceType: 'ebook',
      } as ReadarrSettings,
    ];
  };
  const mockOpenLibrary = (delayMs = 0) => {
    const books = mock.method(
      OpenLibraryAPI.prototype,
      'suggestBooks',
      async () => {
        if (delayMs) await sleep(delayMs);
        return [
          {
            key: '/works/OL15358691W',
            title: 'The Final Empire',
            author_name: ['Brandon Sanderson'],
            first_publish_year: 2006,
            cover_i: 8291547,
          },
        ];
      }
    );
    const authors = mock.method(
      OpenLibraryAPI.prototype,
      'searchAuthors',
      async () => {
        if (delayMs) await sleep(delayMs);
        return {
          numFound: 1,
          start: 0,
          docs: [
            {
              key: 'OL1394865A',
              name: 'Brandon Sanderson',
              top_work: 'Mistborn',
              work_count: 300,
            },
          ],
        };
      }
    );
    return { books, authors };
  };

  it('suggests books and authors from Open Library before anyone searched for them', async () => {
    mockTmdb(nateHandler);
    useBookshelf();
    const { books } = mockOpenLibrary();
    const { agent } = await login();
    const res = await agent
      .get('/search/suggest')
      .query({ q: 'brandon sanderson', types: 'book,author' });
    assert.equal(res.status, 200);
    assert.ok(
      res.body.elapsedMs <= SUGGEST_LIVE_BUDGET_MS + 50,
      `${res.body.elapsedMs} ms`
    );
    assert.deepEqual(
      res.body.titles.map((item: { mediaType: string; id: string }) => [
        item.mediaType,
        item.id,
      ]),
      [['book', 'OL15358691W']]
    );
    assert.equal(
      res.body.titles[0].image,
      'https://covers.openlibrary.org/b/id/8291547-S.jpg'
    );
    assert.equal(res.body.titles[0].subtitle, 'Brandon Sanderson');
    assert.deepEqual(
      res.body.people.map((item: { mediaType: string; id: string }) => [
        item.mediaType,
        item.id,
      ]),
      [['author', 'OL1394865A']]
    );
    // a Books box asks for books and authors only: TMDB is not asked
    assert.ok(!tmdbCalls.some((call) => call.path === '/search/multi'));
    assert.equal(books.mock.callCount(), 1);
  });

  it('answers within the budget when Open Library is slow, and the late answer teaches the next keystroke', async () => {
    mockTmdb(() => undefined);
    useBookshelf();
    mockOpenLibrary(SUGGEST_LIVE_BUDGET_MS + 300);
    const { agent } = await login();
    const first = await agent
      .get('/search/suggest')
      .query({ q: 'brandon sand', types: 'book,author' });
    assert.ok(
      first.body.elapsedMs <= SUGGEST_LIVE_BUDGET_MS + 50,
      `${first.body.elapsedMs} ms`
    );
    assert.deepEqual(first.body.titles, []);
    await waitForBackgroundTasks();
    const next = await agent
      .get('/search/suggest')
      .query({ q: 'brandon sande', types: 'book,author' });
    assert.equal(next.body.people[0]?.title, 'Brandon Sanderson');
  });

  it('suggests artists and albums from Aurral before anyone searched for them', async () => {
    mockTmdb(() => undefined);
    resetAurralCatalogSearchBackoff();
    getSettings().aurral = [
      {
        id: 1,
        name: 'Aurral',
        hostname: 'aurral.test',
        port: 3001,
        useSsl: false,
        apiKey: 'key',
        isDefault: true,
        syncEnabled: false,
      } as AurralSettings,
    ];
    const catalog = mock.method(
      AurralAPI.prototype,
      'searchCatalog',
      async ({ scope }: { scope: string }) => ({
        count: 1,
        offset: 0,
        items:
          scope === 'artist'
            ? [
                {
                  id: 'a2f8e6d5-8c7f-4a0e-a0c4-2a1c2d43b5c1',
                  name: 'Khruangbin',
                  sortName: 'Khruangbin',
                  artistType: 'Group',
                  disambiguation: 'Houston trio',
                },
              ]
            : [
                {
                  id: 'c1f45a8a-63c4-4b77-97e8-1a2a3c4b5d6e',
                  title: 'Mordechai',
                  artistName: 'Khruangbin',
                  artistMbid: 'a2f8e6d5-8c7f-4a0e-a0c4-2a1c2d43b5c1',
                  releaseDate: '2020-06-26',
                  primaryType: 'Album',
                },
              ],
      })
    );
    try {
      const { agent } = await login();
      const res = await agent.get('/search/suggest').query({ q: 'khruangbin' });
      assert.equal(res.status, 200);
      assert.deepEqual(
        res.body.people.map((item: { mediaType: string; title: string }) => [
          item.mediaType,
          item.title,
        ]),
        [['artist', 'Khruangbin']]
      );
      const album = res.body.titles.find(
        (item: { mediaType: string }) => item.mediaType === 'album'
      );
      assert.equal(album?.title, 'Mordechai');
      assert.equal(album?.subtitle, 'Khruangbin');
      assert.equal(
        album?.image,
        '/api/v1/music/album-art/c1f45a8a-63c4-4b77-97e8-1a2a3c4b5d6e'
      );
      assert.equal(catalog.mock.callCount(), 2);
    } finally {
      getSettings().aurral = [];
    }
  });

  it('learns books from Discover-style results and opens library books by their page id', async () => {
    mockTmdb(() => undefined);
    useBookshelf();
    learnSearchResults([
      {
        mediaType: 'book',
        id: 'bookshelf:7:aGM6MTIz',
        title: 'Piranesi',
        author: 'Susanna Clarke',
        posterPath: 'https://assets.hardcover.app/piranesi.jpg',
      },
    ]);
    const { agent } = await login();
    const res = await agent
      .get('/search/suggest')
      .query({ q: 'piranesi', types: 'book' });
    assert.equal(res.body.titles[0]?.id, 'bookshelf:7:aGM6MTIz');
    assert.equal(
      res.body.titles[0]?.image,
      'https://assets.hardcover.app/piranesi.jpg'
    );
    assert.equal(res.body.titles[0]?.posterPath, undefined);
    assert.equal(bookPageId('OL45804W OL7353617M 9780140328721'), 'OL45804W');
    assert.equal(
      bookPageId('bookshelf:1:aGM6NzQ4NjYx 9781538732199'),
      'bookshelf:1:aGM6NzQ4NjYx'
    );
    assert.equal(bookPageId('9780140328721'), undefined);
  });

  it('leaves out categories the account cannot use and short queries', async () => {
    const { agent } = await login();
    const short = await agent.get('/search/suggest').query({ q: 'n' });
    assert.deepEqual(short.body.titles, []);
    const oversized = await agent
      .get('/search/suggest')
      .query({ q: 'x'.repeat(101) });
    assert.equal(oversized.status, 400);
  });
});

describe('search endpoints behind the OpenAPI validator', () => {
  it('admits the stream and suggest parameters', async () => {
    const validated = express();
    validated.use(
      OpenApiValidator.middleware({
        apiSpec: path.join(process.cwd(), 'seerr-api.yml'),
        validateRequests: true,
        validateSecurity: false,
      })
    );
    validated.get('/api/v1/search/stream', (_req, res) =>
      res.status(200).json({})
    );
    validated.get('/api/v1/search/suggest', (_req, res) =>
      res.status(200).json({})
    );
    validated.use(
      (
        error: { status?: number; message?: string },
        _req: express.Request,
        res: express.Response,
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        _next: express.NextFunction
      ) => res.status(error.status ?? 500).json({ message: error.message })
    );
    const stream = await request(validated).get('/api/v1/search/stream').query({
      query: 'nate standup',
      page: 1,
      groups: 'video,music,authors,magazines,podcasts',
      language: 'en',
    });
    assert.equal(stream.status, 200, JSON.stringify(stream.body));
    const suggest = await request(validated)
      .get('/api/v1/search/suggest')
      .query({ q: 'nate barg', language: 'en', types: 'book,author' });
    assert.equal(suggest.status, 200, JSON.stringify(suggest.body));
  });
});
