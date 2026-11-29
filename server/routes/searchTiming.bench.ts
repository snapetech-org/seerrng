/**
 * Search timing benchmark with mocked providers.
 *
 * Run it on demand (the default test glob skips *.bench.ts):
 *   node server/test/index.mts server/routes/searchTiming.bench.ts
 * Each provider answers after a fixed, realistic
 * delay (or hangs, like a busy Bookshelf or a 503-ing MusicBrainz), and the
 * bench reports how long the classic GET /search takes, how long the streamed
 * GET /search/stream takes to deliver its first results and to finish, and how
 * long GET /search/suggest takes.
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, describe, it, mock } from 'node:test';

import ComicVineAPI from '@server/api/comicvine';
import ExternalAPI from '@server/api/externalapi';
import MusicBrainz from '@server/api/musicbrainz';
import OpenLibraryAPI from '@server/api/openlibrary';
import ReadarrAPI from '@server/api/servarr/readarr';
import TheAudioDb from '@server/api/theaudiodb';
import TmdbPersonMapper from '@server/api/themoviedb/personMapper';
import { clearSearchProviderCache } from '@server/lib/searchProviderCache';
import { resetSearchSuggestIndex } from '@server/lib/searchSuggest';
import {
  getSettings,
  type LidarrSettings,
  type ReadarrSettings,
} from '@server/lib/settings';
import { checkUser } from '@server/middleware/auth';
import { setupTestDb } from '@server/test/db';
import { waitForBackgroundTasks } from '@server/utils/backgroundTasks';
import express from 'express';
import rateLimit from 'express-rate-limit';
import session from 'express-session';
import type { Server } from 'node:http';
import authRoutes from './auth';
import searchRoutes from './search';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Scenario = {
  name: string;
  tmdbMs: number;
  musicBrainzMs: number | 'hang';
  openLibraryMs: number;
  bookshelfMs: number | 'hang';
  comicVineMs: number;
};
const scenarios: Scenario[] = [
  {
    name: 'healthy',
    tmdbMs: 250,
    musicBrainzMs: 1_400,
    openLibraryMs: 1_100,
    bookshelfMs: 600,
    comicVineMs: 800,
  },
  {
    name: 'busy (Bookshelf + MusicBrainz stall)',
    tmdbMs: 250,
    musicBrainzMs: 'hang',
    openLibraryMs: 1_100,
    bookshelfMs: 'hang',
    comicVineMs: 800,
  },
];

const NATE = {
  id: 1_000_001,
  media_type: 'person',
  name: 'Nate Bargatze',
  known_for_department: 'Acting',
  popularity: 12,
  profile_path: '/nate.jpg',
  known_for: [
    {
      id: 2_000_001,
      media_type: 'movie',
      title: 'Nate Bargatze: Hello World',
      genre_ids: [35],
    },
  ],
};
const specials = [
  ['Nate Bargatze: Hello World', '2023-01-31'],
  ['Nate Bargatze: The Greatest Average American', '2021-04-27'],
  ['Nate Bargatze: The Tennessee Kid', '2019-01-29'],
  ['Your Friend, Nate Bargatze', '2024-12-24'],
].map(([title, date], index) => ({
  id: 2_000_001 + index,
  media_type: 'movie',
  title,
  original_title: title,
  release_date: date,
  genre_ids: [35],
  character: 'Himself',
  popularity: 8 - index,
  vote_average: 7.5,
  vote_count: 100,
  poster_path: `/special-${index}.jpg`,
  overview: 'Stand-up special',
  adult: false,
  original_language: 'en',
}));

let server: Server;
let baseUrl = '';
let cookie = '';

const install = (s: Scenario) => {
  const wait = async (value: number | 'hang') => {
    if (value === 'hang') {
      await sleep(16_000);
      throw new Error('503 Service Unavailable');
    }
    await sleep(value);
  };
  (
    mock.method as unknown as (
      o: object,
      m: string,
      f: (...a: unknown[]) => unknown
    ) => void
  ).call(mock, ExternalAPI.prototype, 'get', async (endpoint: unknown) => {
    const path = String(endpoint);
    await sleep(s.tmdbMs);
    if (path === '/search/multi')
      return {
        page: 1,
        total_pages: 1,
        total_results: 2,
        results: [{ ...NATE }, { ...specials[0], character: undefined }],
      };
    if (path === '/search/person')
      return { page: 1, total_pages: 1, total_results: 1, results: [NATE] };
    if (path.startsWith('/person/') && path.endsWith('/combined_credits'))
      return { id: NATE.id, cast: specials, crew: [] };
    if (path === '/discover/movie')
      return {
        page: 1,
        total_pages: 1,
        total_results: specials.length,
        results: specials,
      };
    if (
      path === '/search/collection' ||
      path === '/search/movie' ||
      path === '/search/tv'
    )
      return { page: 1, total_pages: 1, total_results: 0, results: [] };
    if (path === '/search.json') {
      return { numFound: 0, start: 0, docs: [] };
    }
    if (path.startsWith('/movie/') || path.startsWith('/tv/'))
      return {
        id: 1,
        release_dates: { results: [] },
        content_ratings: { results: [] },
      };
    return { page: 1, total_pages: 1, total_results: 0, results: [] };
  });
  mock.method(MusicBrainz.prototype, 'searchAlbumWithTotal', async () => {
    await wait(s.musicBrainzMs);
    return { results: [], totalResults: 0 };
  });
  mock.method(MusicBrainz.prototype, 'searchArtistWithTotal', async () => {
    await wait(s.musicBrainzMs);
    return { results: [], totalResults: 0 };
  });
  mock.method(OpenLibraryAPI.prototype, 'searchBooks', async () => {
    await sleep(s.openLibraryMs);
    return { numFound: 0, start: 0, docs: [] };
  });
  mock.method(OpenLibraryAPI.prototype, 'searchAuthors', async () => {
    await sleep(s.openLibraryMs);
    return { numFound: 0, start: 0, docs: [] };
  });
  mock.method(ReadarrAPI.prototype, 'lookupBook', async () => {
    await wait(s.bookshelfMs);
    return [];
  });
  mock.method(ReadarrAPI.prototype, 'lookupAuthor', async () => {
    await wait(s.bookshelfMs);
    return [];
  });
  mock.method(ComicVineAPI.prototype, 'searchVolumes', async () => {
    await sleep(s.comicVineMs);
    return {
      error: 'OK',
      limit: 20,
      offset: 0,
      number_of_page_results: 0,
      number_of_total_results: 0,
      status_code: 1,
      results: [],
    };
  });
  mock.method(TmdbPersonMapper.prototype, 'batchGetMappings', async () => ({}));
  mock.method(TheAudioDb.prototype, 'batchGetArtistImages', async () => ({}));
};

const timeClassic = async (query: string) => {
  const started = performance.now();
  const response = await fetch(
    `${baseUrl}/search?${new URLSearchParams({ query })}`,
    { headers: { cookie } }
  );
  await response.json();
  return Math.round(performance.now() - started);
};

const timeStream = async (query: string) => {
  const started = performance.now();
  const response = await fetch(
    `${baseUrl}/search/stream?${new URLSearchParams({ query })}`,
    { headers: { cookie } }
  );
  if (response.status === 404) return undefined;
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let first: number | undefined;
  let topResult: number | undefined;
  let video: number | undefined;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf('\n');
      if (!line.trim()) continue;
      const event = JSON.parse(line) as {
        type: string;
        group?: string;
        results?: unknown[];
        topResult?: unknown;
      };
      const now = Math.round(performance.now() - started);
      if (event.type === 'results' && event.results?.length && !first)
        first = now;
      if (event.type === 'results' && event.group === 'video') video = now;
      if (event.topResult && !topResult) topResult = now;
    }
  }
  return {
    firstResults: first,
    video,
    topResult,
    complete: Math.round(performance.now() - started),
  };
};

const timeSuggest = async (query: string) => {
  const started = performance.now();
  const response = await fetch(
    `${baseUrl}/search/suggest?${new URLSearchParams({ q: query })}`,
    { headers: { cookie } }
  );
  if (response.status === 404) return undefined;
  await response.json();
  return Math.round(performance.now() - started);
};

describe('search timing benchmark', () => {
  setupTestDb();

  before(async () => {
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
    app.use('/search', searchRoutes);
    server = app.listen(0);
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => {
    server?.close();
    server?.closeAllConnections?.();
  });
  afterEach(async () => {
    await waitForBackgroundTasks();
    mock.restoreAll();
  });

  it('reports classic, streamed and suggest timings', async () => {
    const settings = getSettings();
    settings.main.localLogin = true;
    const login = await fetch(`${baseUrl}/auth/local`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'friend@seerr.dev', password: 'test1234' }),
    });
    assert.equal(login.status, 200);
    cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
    settings.main.comicVineApiKey = 'bench-key';
    settings.lidarr = [{ id: 0, name: 'Lidarr' } as LidarrSettings];
    settings.readarr = [
      {
        id: 7,
        hostname: 'bookshelf.test',
        port: 8787,
        apiKey: 'bench',
        useSsl: false,
        baseUrl: '',
        serviceType: 'ebook',
      } as ReadarrSettings,
    ];

    const rows: string[] = [];
    for (const scenario of scenarios) {
      install(scenario);
      // every run starts with cold caches and an empty suggestion index
      const cold = () => {
        clearSearchProviderCache();
        resetSearchSuggestIndex();
      };
      cold();
      const suggestCold = await timeSuggest('nate barg');
      cold();
      const classic = await timeClassic('nate standup');
      cold();
      const stream = await timeStream('nate standup');
      // the stream taught the index "Nate Bargatze"
      const suggest = await timeSuggest('nate barg');
      const suggestTypo = await timeSuggest('bergatze');
      rows.push(
        `${scenario.name}: classic GET /search ${classic} ms` +
          (stream
            ? ` | stream: first results ${stream.firstResults} ms, video+top result ${stream.topResult} ms, all done ${stream.complete} ms`
            : ' | stream n/a') +
          (suggest !== undefined
            ? ` | suggest: cold ${suggestCold} ms, warm ${suggest} ms, typo ${suggestTypo} ms`
            : ' | suggest n/a')
      );
      await waitForBackgroundTasks();
      mock.restoreAll();
    }
    // eslint-disable-next-line no-console
    console.log(`\nSEARCH BENCH\n${rows.join('\n')}\n`);
  });
});
