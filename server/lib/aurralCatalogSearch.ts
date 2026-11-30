import AurralAPI, { AURRAL_CATALOG_SEARCH_WINDOW } from '@server/api/aurral';
import type MusicBrainz from '@server/api/musicbrainz';
import {
  sanitizeMusicBrainzAlbum,
  sanitizeMusicBrainzArtist,
} from '@server/api/musicbrainz';
import type {
  MbAlbumDetails,
  MbArtistDetails,
} from '@server/api/musicbrainz/interfaces';
import {
  isValidMusicBrainzResourceId,
  normalizeMusicBrainzId,
} from '@server/lib/externalIds';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';

/**
 * Global search asks Aurral's catalog (AurralBrainz, built from MusicBrainz
 * data, same ids) before musicbrainz.org. musicbrainz.org allows one request
 * a second for the whole server, so two search calls plus everything else
 * queued behind them often ran past the 5 s provider budget. Aurral answers
 * in well under a second; musicbrainz.org stays the fallback.
 *
 * The two race rather than queue: Aurral gets a head start, and when it has
 * not answered by then musicbrainz.org is asked too. Whichever answers first
 * with results wins; a late Aurral answer still lands in its cache for the
 * next search. A cold Aurral (right after a restart) therefore costs one slow
 * search at most, instead of a fallback plus a minute of skipping it.
 */
export const AURRAL_CATALOG_SEARCH_TIMEOUT_MS = 4_000;

/** How long Aurral has the search to itself before musicbrainz.org joins. */
export const AURRAL_CATALOG_SEARCH_HEAD_START_MS = 1_500;

/**
 * After Aurral could not be reached this many times in a row (refused
 * connection, unknown host, a 5xx answer), skip it for a while. A timeout is
 * not a reason to skip it: Aurral is up, just slow or cold.
 */
export const AURRAL_CATALOG_SEARCH_FAILURES_BEFORE_BACKOFF = 2;
export const AURRAL_CATALOG_SEARCH_BACKOFF_MS = 60_000;

let aurralSkipUntil = 0;
let consecutiveConnectionFailures = 0;
let headStartMs = AURRAL_CATALOG_SEARCH_HEAD_START_MS;

export const resetAurralCatalogSearchBackoff = (): void => {
  aurralSkipUntil = 0;
  consecutiveConnectionFailures = 0;
  headStartMs = AURRAL_CATALOG_SEARCH_HEAD_START_MS;
};

/** For tests: a shorter head start than the real one. */
export const setAurralCatalogSearchHeadStartMs = (ms: number): void => {
  headStartMs = ms;
};

const CONNECTION_FAILURE_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EAI_AGAIN',
]);

/**
 * Aurral could not be reached at all, or answered with a server error. Looks
 * through wrapped errors (`cause`) for the network code or HTTP status.
 */
export const isAurralConnectionFailure = (error: unknown): boolean => {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current && typeof current === 'object';) {
    const candidate = current as {
      code?: unknown;
      status?: unknown;
      response?: { status?: unknown };
      cause?: unknown;
    };
    if (
      typeof candidate.code === 'string' &&
      CONNECTION_FAILURE_CODES.has(candidate.code)
    ) {
      return true;
    }
    const status =
      typeof candidate.response?.status === 'number'
        ? candidate.response.status
        : typeof candidate.status === 'number'
          ? candidate.status
          : undefined;
    if (status !== undefined) return status >= 500;
    if (candidate.cause === current) return false;
    current = candidate.cause;
    depth++;
  }
  return false;
};

const getAurralCatalogClient = (): AurralAPI | undefined => {
  if (Date.now() < aurralSkipUntil) return undefined;
  const servers = getSettings().aurral ?? [];
  const server = servers.find((entry) => entry.isDefault) ?? servers[0];
  if (!server?.hostname || !server.apiKey) return undefined;
  return new AurralAPI({
    url: AurralAPI.buildUrl(server),
    apiKey: server.apiKey,
  });
};

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

const mbid = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const normalized = normalizeMusicBrainzId(value);
  return normalized && isValidMusicBrainzResourceId(normalized)
    ? normalized
    : undefined;
};

const strings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter(
        (entry): entry is string => typeof entry === 'string' && !!entry.trim()
      )
    : [];

/**
 * Aurral orders results by its own match ranking. The search page sorts music
 * by score, so the score is taken from the position: 100 for the first match,
 * counting down across pages.
 */
const positionScore = (position: number): number => Math.max(1, 100 - position);

/** An Aurral album item in the shape MusicBrainz release-group search gives. */
export const mapAurralAlbumToMusicBrainz = (
  item: Record<string, unknown>,
  position: number
): MbAlbumDetails | undefined => {
  const id = mbid(item.id);
  if (!id) return undefined;
  const artistName = text(item.artistName);
  const artistId = mbid(item.artistMbid);
  return sanitizeMusicBrainzAlbum({
    id,
    title: item.title,
    score: positionScore(position),
    'primary-type': text(item.primaryType) ?? 'Album',
    'secondary-types': strings(item.secondaryTypes),
    'first-release-date': text(item.releaseDate) ?? '',
    'artist-credit':
      artistName && artistId
        ? [
            {
              name: artistName,
              artist: {
                id: artistId,
                name: artistName,
                'sort-name': artistName,
              },
            },
          ]
        : [],
  });
};

/** An Aurral artist item in the shape MusicBrainz artist search gives. */
export const mapAurralArtistToMusicBrainz = (
  item: Record<string, unknown>,
  position: number
): MbArtistDetails | undefined => {
  const id = mbid(item.id);
  if (!id) return undefined;
  const name = text(item.name);
  return sanitizeMusicBrainzArtist({
    id,
    name,
    score: positionScore(position),
    type: text(item.artistType),
    'sort-name': text(item.sortName) ?? name,
    disambiguation: text(item.disambiguation),
    tags: strings(item.genres).map((tag) => ({ name: tag, count: 0 })),
  });
};

type SearchPage<T> = { results: T[]; totalResults: number };

/**
 * Runs the Aurral search, or returns undefined when the caller should use
 * musicbrainz.org: no Aurral server, a page past Aurral's result window, a
 * failure or timeout, or an empty first page (Aurral's artist search answers
 * an upstream failure with an empty list).
 */
const searchAurral = async <T>(
  scope: 'album' | 'artist',
  {
    query,
    limit,
    offset,
    releaseTypes,
  }: {
    query: string;
    limit: number;
    offset: number;
    releaseTypes?: readonly string[];
  },
  map: (item: Record<string, unknown>, position: number) => T | undefined
): Promise<SearchPage<T> | undefined> => {
  if (!query.trim() || offset >= AURRAL_CATALOG_SEARCH_WINDOW) {
    return undefined;
  }
  const aurral = getAurralCatalogClient();
  if (!aurral) return undefined;
  try {
    const page = await aurral.searchCatalog({
      scope,
      query,
      limit,
      offset,
      releaseTypes,
      timeoutMs: AURRAL_CATALOG_SEARCH_TIMEOUT_MS,
    });
    consecutiveConnectionFailures = 0;
    const results = page.items
      .map((item, index) => map(item, offset + index))
      .filter((item): item is NonNullable<typeof item> => item !== undefined);
    if (!results.length && offset === 0) return undefined;
    return { results, totalResults: page.count };
  } catch (error) {
    const unreachable = isAurralConnectionFailure(error);
    if (unreachable) {
      consecutiveConnectionFailures++;
      if (
        consecutiveConnectionFailures >=
        AURRAL_CATALOG_SEARCH_FAILURES_BEFORE_BACKOFF
      ) {
        aurralSkipUntil = Date.now() + AURRAL_CATALOG_SEARCH_BACKOFF_MS;
        consecutiveConnectionFailures = 0;
      }
    }
    logger.debug('Aurral catalog search failed; using MusicBrainz', {
      label: 'Search',
      scope,
      unreachable,
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
};

/**
 * Aurral first, musicbrainz.org once Aurral has had its head start (or at
 * once when Aurral has nothing). The first answer with results wins; when
 * neither has results, musicbrainz.org's answer (or error) stands.
 */
const raceAurral = <T>(
  aurralSearch: Promise<SearchPage<T> | undefined> | undefined,
  musicBrainzSearch: () => Promise<SearchPage<T>>
): Promise<SearchPage<T>> => {
  if (!aurralSearch) return musicBrainzSearch();
  return new Promise<SearchPage<T>>((resolve, reject) => {
    let settled = false;
    let aurralDone = false;
    let musicBrainz:
      | { status: 'pending' }
      | { status: 'fulfilled'; page: SearchPage<T> }
      | { status: 'rejected'; error: unknown }
      | undefined;
    const settle = (page: SearchPage<T> | undefined, error?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (page) resolve(page);
      else reject(error);
    };
    const startMusicBrainz = () => {
      if (musicBrainz) return;
      musicBrainz = { status: 'pending' };
      musicBrainzSearch().then(
        (page) => {
          musicBrainz = { status: 'fulfilled', page };
          if (page.results.length || aurralDone) settle(page);
        },
        (error: unknown) => {
          musicBrainz = { status: 'rejected', error };
          if (aurralDone) settle(undefined, error);
        }
      );
    };
    // settle only ever runs after this line (from promise callbacks)
    const timer = setTimeout(startMusicBrainz, headStartMs);
    void aurralSearch.then((page) => {
      aurralDone = true;
      if (page) return settle(page);
      if (!musicBrainz) return startMusicBrainz();
      if (musicBrainz.status === 'fulfilled') settle(musicBrainz.page);
      else if (musicBrainz.status === 'rejected')
        settle(undefined, musicBrainz.error);
    });
  });
};

/**
 * Aurral's catalog alone (no musicbrainz.org fallback), for suggestions while
 * typing: artists and albums matching the query, in MusicBrainz's shape.
 * Empty when no Aurral server is set up or Aurral fails; a late answer still
 * fills Aurral's cache for the next keystroke.
 */
export const searchAurralCatalogOnly = async (
  query: string,
  limit: number
): Promise<{ artists: MbArtistDetails[]; albums: MbAlbumDetails[] }> => {
  const [artists, albums] = await Promise.all([
    searchAurral(
      'artist',
      { query, limit, offset: 0 },
      mapAurralArtistToMusicBrainz
    ),
    searchAurral(
      'album',
      { query, limit, offset: 0 },
      mapAurralAlbumToMusicBrainz
    ),
  ]);
  return {
    artists: artists?.results ?? [],
    albums: albums?.results ?? [],
  };
};

/** Whether global search can ask Aurral's catalog (a server is set up). */
export const aurralCatalogConfigured = (): boolean =>
  (getSettings().aurral ?? []).some(
    (server) => !!server.hostname && !!server.apiKey
  );

/**
 * Album search for the global search page. `aurralQuery` is the plain text
 * Aurral can take (undefined keeps musicbrainz.org, for fielded Lucene
 * queries); `mbQuery` is what musicbrainz.org gets on a fallback.
 */
export const searchAlbumsPreferAurral = async ({
  musicbrainz,
  aurralQuery,
  releaseTypes,
  mbQuery,
  limit,
  offset,
}: {
  musicbrainz: MusicBrainz;
  aurralQuery: string | undefined;
  releaseTypes?: readonly string[];
  mbQuery: string;
  limit: number;
  offset: number;
}): Promise<SearchPage<MbAlbumDetails>> =>
  raceAurral(
    aurralQuery !== undefined
      ? searchAurral(
          'album',
          { query: aurralQuery, limit, offset, releaseTypes },
          mapAurralAlbumToMusicBrainz
        )
      : undefined,
    () => musicbrainz.searchAlbumWithTotal({ query: mbQuery, limit, offset })
  );

/** Artist search for the global search page; see searchAlbumsPreferAurral. */
export const searchArtistsPreferAurral = async ({
  musicbrainz,
  aurralQuery,
  mbQuery,
  limit,
  offset,
}: {
  musicbrainz: MusicBrainz;
  aurralQuery: string | undefined;
  mbQuery: string;
  limit: number;
  offset: number;
}): Promise<SearchPage<MbArtistDetails>> =>
  raceAurral(
    aurralQuery !== undefined
      ? searchAurral(
          'artist',
          { query: aurralQuery, limit, offset },
          mapAurralArtistToMusicBrainz
        )
      : undefined,
    () => musicbrainz.searchArtistWithTotal({ query: mbQuery, limit, offset })
  );
