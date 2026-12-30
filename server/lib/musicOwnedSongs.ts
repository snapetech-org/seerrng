import type {
  AurralLibraryAlbumEntry,
  AurralLibraryTrackEntry,
} from '@server/api/aurral';
import AurralAPI from '@server/api/aurral';
import type { MusicProvider } from '@server/lib/musicProviders';
import {
  compactMusicSearchText,
  musicMatchKey,
  stripTrackTitleExtras,
} from '@server/lib/musicSearch';
import { getSettings } from '@server/lib/settings';
import { getDefaultAurralServer } from '@server/lib/soulseek/trackRequests';
import logger from '@server/logger';
import { appDataPath } from '@server/utils/appDataVolume';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Songs in the music library by normalised artist + title, so a song owned on
 * a compilation shows as owned on its single, in charts and in playlists.
 *
 * One index per Aurral server: a full read of the library's tracks (paged,
 * at most every FULL_REFRESH_MS, in the background once there is an index,
 * one page at a time with a pause so Aurral keeps answering everyone else),
 * plus the newest page at most every DELTA_REFRESH_MS so a song that just
 * finished downloading flips to owned within a minute. A failed read never
 * marks anything: without an index nothing is marked; a partial read only
 * holds songs that are really there.
 */

export const OWNED_SONGS_DELTA_REFRESH_MS = 60_000;
// A full read is heavy for Aurral (each 100-song page is about 1 MB and blocks
// its process for up to seconds; 160k songs is ~1,600 pages). New songs arrive
// through the minute-by-minute newest-page delta, so the full read only has to
// catch removals and edits.
export const OWNED_SONGS_FULL_REFRESH_MS = 6 * 60 * 60_000;
// Aurral's largest library page
const PAGE_SIZE = 100;
// The index must hold the whole library: songs past the cap (read in title
// order) showed Get although they were owned. 400k songs is ~30 MB in memory.
const MAX_KEYS = 400_000;
const MAX_PAGES = Math.ceil(MAX_KEYS / PAGE_SIZE);
// Aurral counts songs that are on no album but never lists them. Up to this
// share of the library may stay unlisted before the index counts as partial.
const MAX_UNLISTED_SHARE = 0.05;
// how often short or shifted pages are read again before giving up
const MAX_REREAD_ROUNDS = 4;
// the first read (nothing to answer with yet) goes faster than a refresh
const FIRST_BUILD_CONCURRENCY = 2;
const REFRESH_CONCURRENCY = 1;
const REFRESH_PAGE_PAUSE_MS = 250;
// a page slower than this means Aurral is busy (a library scan):
// wait longer before the next one, up to SLOW_PAGE_MAX_PAUSE_MS
const SLOW_PAGE_MS = 3_000;
const SLOW_PAGE_MAX_PAUSE_MS = 60_000;
// a saved index older than this is not used after a restart
const SAVED_INDEX_MAX_AGE_MS = 24 * 60 * 60_000;
// how long a page view waits for the first index or a newest-songs refresh
const FIRST_BUILD_WAIT_MS = 1_500;
/** How long a caller that must not guess (Get all) waits for a first build. */
export const OWNED_INDEX_MUST_KNOW_WAIT_MS = 20_000;

export interface OwnedIndexOptions {
  /** Wait this long for the first build instead of the page's short wait. */
  firstBuildWaitMs?: number;
  /** A partial index proves presence but cannot establish absence. */
  requireComplete?: boolean;
}
const DELTA_WAIT_MS = 1_500;
const DELTA_RETRY_MS = 15_000;

const VERSION_WORDS =
  /\b(?:live|remix(?:ed)?|instrumental|acoustic|demo|karaoke|a ?cappella|unplugged)\b/g;
const FEATURED_ARTIST = /\s+(?:feat\.?|ft\.?|featuring)\s+.*$/i;

/** "STELLA LEFTY|boston": artist without "feat." parts, title without extras. */
export const ownedSongKey = (
  artistName: string | null | undefined,
  title: string | null | undefined
): string => {
  const artist = (artistName ?? '').trim();
  const song = (title ?? '').trim();
  if (!artist || !song) return '';
  const artistKey = compactMusicSearchText(
    musicMatchKey(artist.replace(FEATURED_ARTIST, '').trim() || artist)
  );
  const titleKey = compactMusicSearchText(stripTrackTitleExtras(song));
  if (!artistKey || !titleKey) return '';
  // a live take, remix or instrumental is not the studio song (a remaster or
  // radio edit is): such versions only match the same kind of version
  const versions = [
    ...new Set(
      (song.toLowerCase().match(VERSION_WORDS) ?? []).map((word) =>
        word.replace(/[^a-z]/g, '')
      )
    ),
  ].sort();
  return `${artistKey}|${titleKey}${versions.map((v) => `#${v}`).join('')}`;
};

// "Noah Kahan with Post Malone", "Lily & Madeleine", "Artist x Artist"
const ARTIST_CREDIT_JOINER = /\s+(?:with|&|x|and|\+)\s+|\s*,\s+/i;

/**
 * Every key a library song is owned under: its full artist credit, and for a
 * shared credit ("Noah Kahan with Post Malone") also the first artist alone,
 * so the song counts as that artist's ("Noah Kahan|dial drunk").
 */
export const ownedSongKeysFor = (
  artistName: string | null | undefined,
  title: string | null | undefined
): string[] => {
  const full = ownedSongKey(artistName, title);
  if (!full) return [];
  const artist = (artistName ?? '').replace(FEATURED_ARTIST, '').trim();
  const first = artist.split(ARTIST_CREDIT_JOINER)[0]?.trim();
  if (!first || first === artist) return [full];
  const primary = ownedSongKey(first, title);
  return primary && primary !== full ? [full, primary] : [full];
};

interface OwnedSongIndex {
  keys: Set<string>;
  builtAt: number;
  deltaAt: number;
  // keys the newest-page check added, and when: a full read that started
  // before them keeps them when it replaces this index
  recent?: Map<string, number>;
  // false when a page failed: the next index keeps this one's keys
  complete?: boolean;
  total: number;
  // songs the server counts but does not list
  unlisted?: number;
  deltaFailed?: boolean;
}

const indexes = new Map<string, OwnedSongIndex>();
const builds = new Map<string, Promise<OwnedSongIndex | null>>();
const deltas = new Map<string, Promise<void>>();

const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms).unref?.();
  });

const pagesAfterFirst = (pages: number) =>
  Array.from({ length: Math.max(0, pages - 1) }, (_, i) => i + 2);

/**
 * Reads the given pages with a few workers (one for a refresh, with a pause
 * between pages). A failed page only leaves its entries out.
 */
const readPages = async (
  rest: number[],
  refresh: boolean,
  readPage: (page: number) => Promise<void>,
  stop: () => boolean = () => false
): Promise<number> => {
  let next = 0;
  let failed = 0;
  let slowPause = 0;
  const worker = async () => {
    while (next < rest.length && !stop()) {
      const page = rest[next++];
      const started = Date.now();
      try {
        await readPage(page);
      } catch {
        // a missing page only leaves its entries unmarked (the replaced
        // index's entries are kept, see startBuild)
        failed += 1;
      }
      if (next < rest.length) {
        // the first build skips the fixed pause but still backs off when
        // Aurral is slow, so a restart during a library scan doesn't pile on
        const took = Date.now() - started;
        slowPause =
          took > SLOW_PAGE_MS
            ? Math.min(SLOW_PAGE_MAX_PAUSE_MS, Math.max(slowPause * 2, took))
            : 0;
        const wait = (refresh ? REFRESH_PAGE_PAUSE_MS : 0) + slowPause;
        if (wait > 0) await pause(wait);
      }
    }
  };
  await Promise.all(
    Array.from(
      { length: refresh ? REFRESH_CONCURRENCY : FIRST_BUILD_CONCURRENCY },
      worker
    )
  );
  return failed;
};

// Saved indexes: a restart (every update) otherwise re-reads the whole
// library and leaves owned badges off until that finishes.
type SavedIndexKind = 'songs' | 'albums';

const savedIndexFile = (kind: SavedIndexKind, serverKey: string) =>
  path.join(
    appDataPath(),
    'cache',
    `music-owned-${kind}-${createHash('sha256')
      .update(serverKey)
      .digest('hex')
      .slice(0, 16)}.json`
  );

// tests read and write no files
const persistIndexes = () => process.env.NODE_ENV !== 'test';

const saveIndex = async (
  kind: SavedIndexKind,
  serverKey: string,
  data: { builtAt: number; [field: string]: unknown }
) => {
  if (!persistIndexes()) return;
  const file = savedIndexFile(kind, serverKey);
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await writeFile(temporary, JSON.stringify(data), { mode: 0o600 });
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    logger.debug('Unable to save the owned music index', {
      label: 'Music API',
      errorMessage: error instanceof Error ? error.message : String(error),
    });
  }
};

const loadIndex = async (
  kind: SavedIndexKind,
  serverKey: string
): Promise<Record<string, unknown> | null> => {
  if (!persistIndexes()) return null;
  try {
    const saved = JSON.parse(
      await readFile(savedIndexFile(kind, serverKey), 'utf8')
    ) as Record<string, unknown> | null;
    const builtAt = saved?.builtAt;
    if (
      typeof builtAt !== 'number' ||
      !Number.isFinite(builtAt) ||
      Date.now() - builtAt > SAVED_INDEX_MAX_AGE_MS ||
      builtAt > Date.now() + 60_000
    )
      return null;
    return saved;
  } catch {
    return null;
  }
};

// one disk read per server and kind after a start
const restored = new Map<string, Promise<void>>();
const restoreOnce = (key: string, restore: () => Promise<void>) => {
  let done = restored.get(key);
  if (!done) {
    done = restore().catch(() => undefined);
    restored.set(key, done);
  }
  return done;
};

const restoreSongIndex = (serverKey: string) =>
  restoreOnce(`songs:${serverKey}`, async () => {
    const saved = await loadIndex('songs', serverKey);
    if (!saved || !Array.isArray(saved.keys) || indexes.has(serverKey)) return;
    const keys = new Set<string>();
    for (const key of saved.keys.slice(0, MAX_KEYS))
      if (typeof key === 'string' && key.length <= 1024) keys.add(key);
    // deltaAt 0: the newest page is read on the next view
    indexes.set(serverKey, {
      keys,
      builtAt: saved.builtAt as number,
      deltaAt: 0,
      total: typeof saved.total === 'number' ? saved.total : 0,
      complete:
        saved.complete === true &&
        Number.isSafeInteger(saved.total) &&
        keys.size === saved.keys.length,
      unlisted: Number.isSafeInteger(saved.unlisted)
        ? (saved.unlisted as number)
        : 0,
    });
  });

const addEntries = (keys: Set<string>, entries: AurralLibraryTrackEntry[]) => {
  for (const entry of entries) {
    if (keys.size >= MAX_KEYS) return;
    for (const key of ownedSongKeysFor(entry.artistName, entry.title)) {
      if (keys.size >= MAX_KEYS) return;
      keys.add(key);
    }
  }
};

const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('timed out')), ms);
      timer.unref?.();
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
};

// How many entries a page is short, or null when it does not fit the total.
const missingOnPage = (
  result: { page: number; total: number; items: unknown[]; hasMore: boolean },
  page: number,
  size: number,
  total: number
): number | null => {
  const missing =
    Math.max(0, Math.min(size, total - (page - 1) * size)) -
    result.items.length;
  return result.page === page &&
    result.total === total &&
    missing >= 0 &&
    !(result.hasMore && page * size >= total)
    ? missing
    : null;
};

// A successful HTTP response can still contain a partial inventory.
const coversPage = (...page: Parameters<typeof missingOnPage>) =>
  missingOnPage(...page) === 0;

const buildIndex = async (
  aurral: MusicProvider,
  refresh: boolean
): Promise<OwnedSongIndex | null> => {
  const first = await aurral.getLibraryTrackPage(1, PAGE_SIZE, 'name');
  const keys = new Set<string>();
  let least = first.total;
  let most = first.total;
  let covered = true;
  const pageCount = () => Math.min(MAX_PAGES, Math.ceil(most / PAGE_SIZE));
  // the library size each page was read with
  const totals = new Map<number, number>();
  const short = new Map<number, number>();
  const again = new Set<number>();
  const consume = (result: typeof first, page: number) => {
    addEntries(keys, result.items);
    totals.set(page, result.total);
    least = Math.min(least, result.total);
    most = Math.max(most, result.total);
    const missing = missingOnPage(result, page, PAGE_SIZE, result.total);
    if (missing === null) covered = false;
    else if (missing === 0) short.delete(page);
    else if (short.get(page) !== missing) {
      // An answer that was cut short once is complete the next time. Songs the
      // server never lists are missing again, and reading everything again for
      // them would never end.
      short.set(page, missing);
      again.add(page);
    }
  };
  const readAll = (numbers: number[]) =>
    readPages(
      numbers,
      refresh,
      async (page) =>
        consume(
          await aurral.getLibraryTrackPage(page, PAGE_SIZE, 'name'),
          page
        ),
      () => keys.size >= MAX_KEYS
    );
  const unlistedSongs = () =>
    [...short.values()].reduce((sum, missing) => sum + missing, 0);
  // more changes than one page can hold may have moved songs further away
  const readable = () =>
    covered &&
    most - least <= PAGE_SIZE &&
    unlistedSongs() <= most * MAX_UNLISTED_SHARE;
  consume(first, 1);
  const pages = pageCount();
  let failed = await readAll(pagesAfterFirst(pages));
  // Songs were added or removed between two neighbouring pages: a song may
  // have moved from the one not read yet to the one already read.
  const moved = new Set<number>();
  for (let page = 1; page < pages; page += 1)
    if (totals.get(page) !== totals.get(page + 1))
      for (const near of [page - 1, page, page + 1, page + 2]) moved.add(near);
  // a library that grew onto a new last page
  if (pageCount() > pages)
    for (let page = pages; page <= pageCount(); page += 1) moved.add(page);
  let settled = !moved.size && !again.size;
  for (
    let round = 0;
    round < MAX_REREAD_ROUNDS && !settled && !failed && readable();
    round += 1
  ) {
    const numbers = [...new Set([...moved, ...again])].filter(
      (page) => page >= 1 && page <= pageCount()
    );
    again.clear();
    totals.clear();
    failed = await readAll(numbers);
    // the moved songs are found once nothing changes while looking for them
    settled =
      !again.size && (!moved.size || new Set(totals.values()).size === 1);
  }
  const unlisted = unlistedSongs();
  const now = Date.now();
  const truncated =
    !readable() ||
    !settled ||
    most > MAX_PAGES * PAGE_SIZE ||
    keys.size >= MAX_KEYS;
  if (truncated || failed > 0) {
    // a short index quietly shows owned songs as missing: say so
    logger.warn('Owned song index does not cover the whole library', {
      label: 'Music API',
      librarySongs: most,
      indexedKeys: keys.size,
      pagesRead: pages - failed,
      pagesFailed: failed,
      unlisted,
      changedDuringRead: most - least,
      truncated,
    });
  }
  return {
    keys,
    builtAt: now,
    // songs added during the read are among the newest: look at those first
    deltaAt: most > least ? 0 : now,
    total: least,
    unlisted,
    complete: failed === 0 && !truncated,
  };
};

const startBuild = (serverKey: string, aurral: MusicProvider) => {
  const running = builds.get(serverKey);
  if (running) return running;
  const startedAt = Date.now();
  const build = buildIndex(aurral, indexes.has(serverKey))
    .then((index) => {
      if (index) {
        // A refresh takes minutes: songs the newest-page check added while it
        // ran stay, and so does everything when a page could not be read.
        const previous = indexes.get(serverKey);
        if (previous) {
          const keep = index.complete
            ? [...(previous.recent ?? [])]
                .filter(([, addedAt]) => addedAt >= startedAt)
                .map(([key]) => key)
            : previous.keys;
          for (const key of keep) {
            if (index.keys.size >= MAX_KEYS) {
              index.complete = false;
              break;
            }
            index.keys.add(key);
          }
        }
        indexes.set(serverKey, index);
        void saveIndex('songs', serverKey, {
          builtAt: index.builtAt,
          complete: index.complete,
          total: index.total,
          unlisted: index.unlisted,
          keys: [...index.keys],
        });
      }
      return index;
    })
    .catch((error: unknown) => {
      logger.debug('Owned song index could not be read', {
        label: 'Music API',
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      return null;
    })
    .finally(() => builds.delete(serverKey));
  builds.set(serverKey, build);
  return build;
};

const refreshDelta = (
  serverKey: string,
  aurral: MusicProvider,
  index: OwnedSongIndex
) => {
  const running = deltas.get(serverKey);
  if (running) return running;
  const delta = aurral
    .getLibraryTrackPage(1, PAGE_SIZE, 'newest')
    .then((page) => {
      const now = Date.now();
      const recent = (index.recent ??= new Map());
      for (const entry of page.items) {
        for (const key of ownedSongKeysFor(entry.artistName, entry.title)) {
          if (index.keys.has(key) || index.keys.size >= MAX_KEYS) continue;
          index.keys.add(key);
          recent.set(key, now);
        }
      }
      index.deltaFailed = false;
      const missing = missingOnPage(page, 1, PAGE_SIZE, page.total);
      // A single newest page cannot fill a larger gap after downtime.
      if (
        index.keys.size >= MAX_KEYS ||
        missing === null ||
        missing > (index.unlisted ?? 0) ||
        page.total - index.total > page.items.length
      )
        index.complete = false;
      index.total = page.total;
      index.deltaAt = now;
    })
    .catch(() => {
      index.deltaFailed = true;
      // try again soon, not on every page view
      index.deltaAt =
        Date.now() - OWNED_SONGS_DELTA_REFRESH_MS + DELTA_RETRY_MS;
    })
    .finally(() => deltas.delete(serverKey));
  deltas.set(serverKey, delta);
  return delta;
};

/**
 * The owned-song keys for this Aurral server, or null when no index could be
 * read (then callers mark nothing). Never throws.
 */
export const getOwnedSongKeys = async (
  aurral: MusicProvider,
  serverKey: string,
  {
    firstBuildWaitMs = FIRST_BUILD_WAIT_MS,
    requireComplete = false,
  }: OwnedIndexOptions = {}
): Promise<ReadonlySet<string> | null> => {
  try {
    if (!indexes.has(serverKey)) await restoreSongIndex(serverKey);
    const now = Date.now();
    // An old index keeps answering while a new one is read: dropping it made
    // every page after a quiet half hour think the library was empty.
    let index = indexes.get(serverKey);
    if (
      !index ||
      now - index.builtAt > OWNED_SONGS_FULL_REFRESH_MS ||
      (requireComplete &&
        !index.complete &&
        now - index.builtAt > OWNED_SONGS_DELTA_REFRESH_MS)
    ) {
      const build = startBuild(serverKey, aurral);
      if (!index || requireComplete) {
        index = (await withTimeout(build, firstBuildWaitMs)) ?? undefined;
        if (!index) return null;
      }
    }
    if (requireComplete && !index.complete) return null;
    if (now - index.deltaAt > OWNED_SONGS_DELTA_REFRESH_MS) {
      try {
        await withTimeout(
          refreshDelta(serverKey, aurral, index),
          DELTA_WAIT_MS
        );
      } catch {
        if (requireComplete) return null;
      }
    }
    if (requireComplete && (index.deltaFailed || !index.complete)) return null;
    return index.keys;
  } catch {
    return null;
  }
};

/** Marks songs whose artist + title are in the library as owned. */
export const markOwnedSongs = <
  T extends { artistName: string; title: string; inLibrary: boolean },
>(
  tracks: T[],
  keys: ReadonlySet<string> | null
): T[] => {
  if (!keys || keys.size === 0) return tracks;
  return tracks.map((track) =>
    !track.inLibrary && keys.has(ownedSongKey(track.artistName, track.title))
      ? { ...track, inLibrary: true }
      : track
  );
};

/**
 * Owned-song keys of library tracks a search found: owned whatever the index
 * says, so search is right while the index is still being read.
 */
export const ownedSongKeysOfHits = (
  tracks: readonly { artistName: string; title: string }[]
): ReadonlySet<string> =>
  new Set(
    tracks.flatMap((track) => ownedSongKeysFor(track.artistName, track.title))
  );

/**
 * Albums in the music library by release-group (or release) MBID, with how
 * many of their songs are there: the same Aurral library album pages the
 * Library tab shows, so "1 of 10 songs" there is "partly in library" on the
 * artist page, in search, in charts and on the album page.
 *
 * Same refresh rules as the song index: a full read at most every
 * OWNED_SONGS_FULL_REFRESH_MS (about one call per 60 albums), the newest page
 * at most every OWNED_SONGS_DELTA_REFRESH_MS. A failed read marks nothing.
 */
export interface OwnedAlbumCounts {
  trackCount: number;
  availableTrackCount: number;
}

export interface OwnedAlbumState extends OwnedAlbumCounts {
  status: 'owned' | 'partial';
}

export interface OwnedAlbumLookup {
  complete?: boolean;
  byId: ReadonlyMap<string, OwnedAlbumCounts>;
  // albums the library has without any MBID, by normalised artist + title
  byName: ReadonlyMap<string, OwnedAlbumCounts>;
  // normalised names of artists with at least one song in the library
  artistNames: ReadonlySet<string>;
  // counts straight from the library for albums looked up by id; null =
  // the batch found nothing for that id (the index entry, if any, stays)
  checked?: ReadonlyMap<string, OwnedAlbumCounts | null>;
}

interface OwnedAlbumIndex {
  byId: Map<string, OwnedAlbumCounts>;
  byName: Map<string, OwnedAlbumCounts>;
  artistNames: Set<string>;
  builtAt: number;
  deltaAt: number;
  // entries the newest-page check set, and when (see OwnedSongIndex.recent)
  recent?: Map<string, number>;
  complete?: boolean;
}

const ALBUM_PAGE_SIZE = 60;
const MAX_ALBUM_PAGES = 400;
const MAX_ALBUMS = 50_000;

const albumIndexes = new Map<string, OwnedAlbumIndex>();
const albumBuilds = new Map<string, Promise<OwnedAlbumIndex | null>>();
const albumDeltas = new Map<string, Promise<void>>();

export const OWNED_ALBUM_CHECK_TTL_MS = 2 * 60_000;
const OWNED_ALBUM_CHECK_MAX_IDS = 300;
const OWNED_ALBUM_CHECK_BATCH_SIZE = 100;
const OWNED_ALBUM_CHECK_CACHE_LIMIT = 5_000;
const ALBUM_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const albumCheckCaches = new Map<
  string,
  Map<string, { counts: OwnedAlbumCounts | null; at: number }>
>();

const getAlbumCheckCache = (serverKey: string) => {
  let cache = albumCheckCaches.get(serverKey);
  if (!cache) {
    cache = new Map();
    albumCheckCaches.set(serverKey, cache);
  }
  return cache;
};

const setAlbumCheckEntry = (
  cache: Map<string, { counts: OwnedAlbumCounts | null; at: number }>,
  id: string,
  counts: OwnedAlbumCounts | null,
  at: number
) => {
  cache.delete(id);
  cache.set(id, { counts, at });
  while (cache.size > OWNED_ALBUM_CHECK_CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
};

const normalizeId = (value: string | null | undefined) =>
  (value ?? '').trim().toLowerCase();

/** Normalised artist name, the way the owned-album index keeps it. */
export const ownedArtistKey = (name: string | null | undefined): string => {
  const artist = (name ?? '').trim();
  if (!artist) return '';
  return compactMusicSearchText(
    musicMatchKey(artist.replace(FEATURED_ARTIST, '').trim() || artist)
  );
};

const albumState = (
  counts: OwnedAlbumCounts | undefined
): OwnedAlbumState | null => {
  if (!counts || counts.availableTrackCount <= 0) return null;
  const owned =
    counts.trackCount <= 0 || counts.availableTrackCount >= counts.trackCount;
  return {
    status: owned ? 'owned' : 'partial',
    trackCount: Math.max(counts.trackCount, counts.availableTrackCount),
    availableTrackCount: counts.availableTrackCount,
  };
};

// Two library albums can be one release group (two editions): keep the one
// that has more of its songs, a complete one first.
const better = (
  current: OwnedAlbumCounts | undefined,
  next: OwnedAlbumCounts
): OwnedAlbumCounts => {
  if (!current) return next;
  const ratio = (counts: OwnedAlbumCounts) =>
    counts.trackCount > 0
      ? counts.availableTrackCount / counts.trackCount
      : counts.availableTrackCount > 0
        ? 1
        : 0;
  const a = ratio(current);
  const b = ratio(next);
  if (b !== a) return b > a ? next : current;
  return next.availableTrackCount > current.availableTrackCount
    ? next
    : current;
};

const addAlbumEntries = (
  index: OwnedAlbumIndex,
  entries: AurralLibraryAlbumEntry[],
  touched?: (key: string) => void
) => {
  for (const entry of entries) {
    if (index.byId.size + index.byName.size >= MAX_ALBUMS) {
      index.complete = false;
      return;
    }
    const counts: OwnedAlbumCounts = {
      trackCount: Math.max(0, entry.trackCount || 0),
      availableTrackCount: Math.max(0, entry.availableTrackCount || 0),
    };
    const ids = [entry.releaseGroupMbid, entry.mbid]
      .map(normalizeId)
      .filter(Boolean);
    if (counts.availableTrackCount > 0) {
      const artist = ownedArtistKey(entry.artistName);
      if (artist) index.artistNames.add(artist);
    }
    if (ids.length) {
      for (const id of new Set(ids)) {
        if (better(index.byId.get(id), counts) !== counts) continue;
        index.byId.set(id, counts);
        touched?.(`id:${id}`);
      }
    } else {
      const key = ownedSongKey(entry.artistName, entry.title);
      if (key && better(index.byName.get(key), counts) === counts) {
        index.byName.set(key, counts);
        touched?.(`name:${key}`);
      }
    }
  }
};

const buildAlbumIndex = async (
  aurral: MusicProvider,
  refresh: boolean
): Promise<OwnedAlbumIndex | null> => {
  const first = await aurral.getLibraryAlbumPage(1, ALBUM_PAGE_SIZE, 'album');
  const index: OwnedAlbumIndex = {
    byId: new Map(),
    byName: new Map(),
    artistNames: new Set(),
    builtAt: 0,
    deltaAt: 0,
  };
  const size = first.pageSize;
  if (!Number.isSafeInteger(size) || size <= 0 || size > ALBUM_PAGE_SIZE)
    return null;
  const pages = Math.min(MAX_ALBUM_PAGES, Math.ceil(first.total / size));
  const seen = new Set<number>();
  index.complete = first.total <= MAX_ALBUM_PAGES * size;
  const consume = (result: typeof first, page: number) => {
    if (
      result.pageSize !== size ||
      !coversPage(result, page, size, first.total)
    )
      index.complete = false;
    for (const entry of result.items) seen.add(entry.id);
    addAlbumEntries(index, result.items);
  };
  consume(first, 1);
  const failed = await readPages(
    pagesAfterFirst(pages),
    refresh,
    async (page) =>
      consume(await aurral.getLibraryAlbumPage(page, size, 'album'), page)
  );
  index.complete &&= failed === 0 && seen.size === first.total;
  const now = Date.now();
  index.builtAt = now;
  index.deltaAt = now;
  return index;
};

const savedCounts = (value: unknown): Map<string, OwnedAlbumCounts> => {
  const counts = new Map<string, OwnedAlbumCounts>();
  if (!Array.isArray(value)) return counts;
  for (const pair of value.slice(0, MAX_ALBUMS)) {
    if (!Array.isArray(pair) || typeof pair[0] !== 'string') continue;
    const entry = pair[1] as Partial<OwnedAlbumCounts> | null;
    const trackCount = Number(entry?.trackCount);
    const availableTrackCount = Number(entry?.availableTrackCount);
    if (
      !Number.isSafeInteger(trackCount) ||
      !Number.isSafeInteger(availableTrackCount)
    )
      continue;
    counts.set(pair[0], { trackCount, availableTrackCount });
  }
  return counts;
};

const restoreAlbumIndex = (serverKey: string) =>
  restoreOnce(`albums:${serverKey}`, async () => {
    const saved = await loadIndex('albums', serverKey);
    if (!saved || albumIndexes.has(serverKey)) return;
    const artistNames = new Set<string>();
    if (Array.isArray(saved.artistNames))
      for (const name of saved.artistNames.slice(0, MAX_ALBUMS))
        if (typeof name === 'string') artistNames.add(name);
    albumIndexes.set(serverKey, {
      complete: saved.complete === true,
      byId: savedCounts(saved.byId),
      byName: savedCounts(saved.byName),
      artistNames,
      builtAt: saved.builtAt as number,
      deltaAt: 0,
    });
  });

const startAlbumBuild = (serverKey: string, aurral: MusicProvider) => {
  const running = albumBuilds.get(serverKey);
  if (running) return running;
  const startedAt = Date.now();
  const build = buildAlbumIndex(aurral, albumIndexes.has(serverKey))
    .then((index) => {
      if (index) {
        // as for songs: newest-page updates made while the read ran stay, and
        // a read with a failed page keeps the old entries it could not see
        const previous = albumIndexes.get(serverKey);
        if (previous) {
          const recent = new Set(
            [...(previous.recent ?? [])]
              .filter(([, at]) => at >= startedAt)
              .map(([key]) => key)
          );
          for (const [map, from, to] of [
            ['id', previous.byId, index.byId],
            ['name', previous.byName, index.byName],
          ] as const) {
            for (const [key, counts] of from) {
              if (index.complete && !recent.has(`${map}:${key}`)) continue;
              if (
                !to.has(key) &&
                index.byId.size + index.byName.size >= MAX_ALBUMS
              ) {
                index.complete = false;
                continue;
              }
              to.set(key, better(to.get(key), counts));
            }
          }
          if (!index.complete)
            for (const name of previous.artistNames) {
              if (index.artistNames.size >= MAX_ALBUMS) break;
              index.artistNames.add(name);
            }
        }
        albumIndexes.set(serverKey, index);
        void saveIndex('albums', serverKey, {
          builtAt: index.builtAt,
          complete: index.complete,
          byId: [...index.byId],
          byName: [...index.byName],
          artistNames: [...index.artistNames],
        });
      }
      return index;
    })
    .catch((error: unknown) => {
      logger.debug('Owned album index could not be read', {
        label: 'Music API',
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      return null;
    })
    .finally(() => albumBuilds.delete(serverKey));
  albumBuilds.set(serverKey, build);
  return build;
};

const refreshAlbumDelta = (
  serverKey: string,
  aurral: MusicProvider,
  index: OwnedAlbumIndex
) => {
  const running = albumDeltas.get(serverKey);
  if (running) return running;
  const delta = aurral
    .getLibraryAlbumPage(1, ALBUM_PAGE_SIZE, 'newest')
    .then((page) => {
      // A newest-page delta may omit the best edition. Only a full scan can remove it.
      const now = Date.now();
      const touched = new Map<string, number>();
      addAlbumEntries(index, page.items, (key) => touched.set(key, now));
      index.recent ??= new Map();
      for (const [key, at] of touched) index.recent.set(key, at);
      index.deltaAt = now;
    })
    .catch(() => {
      index.deltaAt =
        Date.now() - OWNED_SONGS_DELTA_REFRESH_MS + DELTA_RETRY_MS;
    })
    .finally(() => albumDeltas.delete(serverKey));
  albumDeltas.set(serverKey, delta);
  return delta;
};

/**
 * The owned-album lookup for this Aurral server, or null when no index could
 * be read (then callers mark nothing). Never throws.
 */
export const getOwnedAlbums = async (
  aurral: MusicProvider,
  serverKey: string,
  { firstBuildWaitMs = FIRST_BUILD_WAIT_MS }: OwnedIndexOptions = {}
): Promise<OwnedAlbumLookup | null> => {
  try {
    if (!albumIndexes.has(serverKey)) await restoreAlbumIndex(serverKey);
    const now = Date.now();
    // kept while a new one is read, as for songs
    let index = albumIndexes.get(serverKey);
    if (!index) {
      index =
        (await withTimeout(startAlbumBuild(serverKey, aurral), firstBuildWaitMs)
          .then((built) => built ?? undefined)
          .catch(() => undefined)) ?? undefined;
      return index ?? null;
    }
    if (now - index.builtAt > OWNED_SONGS_FULL_REFRESH_MS) {
      void startAlbumBuild(serverKey, aurral);
    }
    if (now - index.deltaAt > OWNED_SONGS_DELTA_REFRESH_MS) {
      await withTimeout(
        refreshAlbumDelta(serverKey, aurral, index),
        DELTA_WAIT_MS
      ).catch(() => undefined);
    }
    return index;
  } catch {
    return null;
  }
};

/**
 * What the library holds of one album: by MBID (release group or release),
 * or, for library albums without any MBID, by artist + title. Null when the
 * library has none of its songs or there is no index.
 */
export const ownedAlbumState = (
  lookup: OwnedAlbumLookup | null | undefined,
  album: {
    mbid?: string | null;
    artistName?: string | null;
    title?: string | null;
  }
): OwnedAlbumState | null => {
  if (!lookup) return null;
  const id = normalizeId(album.mbid);
  if (id) {
    // a batch hit is the library's own current count; a miss can be an id
    // the batch does not match (another edition), so the index still answers
    const counts = lookup.checked?.get(id) ?? lookup.byId.get(id);
    const byId = albumState(counts);
    if (byId) return byId;
  }
  const key = ownedSongKey(album.artistName, album.title);
  return key ? albumState(lookup.byName.get(key)) : null;
};

/**
 * Refreshes the owned counts for the album MBIDs on the current page via
 * Aurral's batch lookup (cached briefly per server), returning a new lookup
 * without mutating the index.
 */
export const withCheckedAlbums = async (
  aurral: MusicProvider,
  serverKey: string,
  lookup: OwnedAlbumLookup | null,
  mbids: readonly (string | null | undefined)[],
  { waitMs = 1_500 }: { waitMs?: number } = {}
): Promise<OwnedAlbumLookup | null> => {
  const lookupCounts = aurral.lookupLibraryAlbumCounts;
  if (!lookupCounts) return lookup;

  const ids = [
    ...new Set(
      mbids.map(normalizeId).filter((id) => ALBUM_UUID_PATTERN.test(id))
    ),
  ].slice(0, OWNED_ALBUM_CHECK_MAX_IDS);
  if (ids.length === 0) return lookup;

  const now = Date.now();
  const cache = getAlbumCheckCache(serverKey);
  const missing = ids.filter((id) => {
    const cached = cache.get(id);
    return !cached || now - cached.at >= OWNED_ALBUM_CHECK_TTL_MS;
  });

  if (missing.length > 0) {
    const lookupMissing = async () => {
      for (
        let offset = 0;
        offset < missing.length;
        offset += OWNED_ALBUM_CHECK_BATCH_SIZE
      ) {
        const chunk = missing.slice(
          offset,
          offset + OWNED_ALBUM_CHECK_BATCH_SIZE
        );
        const found = await lookupCounts.call(aurral, chunk);
        const checkedAt = Date.now();
        for (const id of chunk) {
          setAlbumCheckEntry(cache, id, found.get(id) ?? null, checkedAt);
        }
      }
    };
    const pending = lookupMissing();
    try {
      await withTimeout(pending, waitMs);
    } catch (error) {
      // A timed-out lookup keeps running to fill the cache; ignore a later failure.
      pending.catch(() => undefined);
      logger.debug('Checked album lookup did not finish', {
        label: 'Music API',
        errorMessage: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const resultNow = Date.now();
  const checked = new Map<string, OwnedAlbumCounts | null>();
  for (const id of ids) {
    const cached = cache.get(id);
    if (cached && resultNow - cached.at < OWNED_ALBUM_CHECK_TTL_MS) {
      checked.set(id, cached.counts);
    }
  }
  if (checked.size === 0) return lookup;

  return {
    byId: lookup?.byId ?? new Map(),
    byName: lookup?.byName ?? new Map(),
    artistNames: lookup?.artistNames ?? new Set(),
    checked,
  };
};

/**
 * The owned-album lookup for the default Aurral server, for routes that do
 * not go through the music permission gate (album page, catalog, global
 * search). Null when Aurral is not configured or the library cannot be read.
 */
export const loadDefaultOwnedAlbums =
  async (): Promise<OwnedAlbumLookup | null> => {
    try {
      const server = getDefaultAurralServer(getSettings().aurral);
      if (!server?.hostname || !server.apiKey) return null;
      const url = AurralAPI.buildUrl(server);
      return await getOwnedAlbums(
        new AurralAPI({ url, apiKey: server.apiKey }),
        url
      );
    } catch {
      return null;
    }
  };

/**
 * Like loadDefaultOwnedAlbums, then checks the given album MBIDs against
 * Aurral's batch lookup. Returns null when Aurral is unconfigured or fails.
 */
export const loadDefaultCheckedAlbums = async (
  mbids: readonly (string | null | undefined)[],
  lookupPromise?: Promise<OwnedAlbumLookup | null>
): Promise<OwnedAlbumLookup | null> => {
  try {
    const server = getDefaultAurralServer(getSettings().aurral);
    if (!server?.hostname || !server.apiKey) return null;
    const url = AurralAPI.buildUrl(server);
    const aurral = new AurralAPI({ url, apiKey: server.apiKey });
    const lookup = await (lookupPromise ?? getOwnedAlbums(aurral, url));
    return await withCheckedAlbums(aurral, url, lookup, mbids);
  } catch {
    return null;
  }
};

/**
 * Adds the library state to MusicBrainz album results (global search, home
 * shelves, the catalog browser): inLibrary / partial plus the library's song
 * counts, the same answer the music pages give. Other results pass through.
 */
export const markOwnedAlbumResults = <T>(
  results: T[],
  lookup: OwnedAlbumLookup | null | undefined
): T[] => {
  if (!lookup) return results;
  return results.map((result) => {
    const album = result as unknown as {
      mediaType?: string;
      id?: string;
      title?: string;
      'artist-credit'?: { name?: string }[];
    };
    if (album?.mediaType !== 'album' || typeof album.id !== 'string') {
      return result;
    }
    const state = ownedAlbumState(lookup, {
      mbid: album.id,
      artistName: album['artist-credit']?.[0]?.name ?? null,
      title: album.title ?? null,
    });
    if (!state) return result;
    return {
      ...result,
      inLibrary: state.status === 'owned',
      partial: state.status === 'partial',
      libraryTrackCount: state.trackCount,
      libraryAvailableTrackCount: state.availableTrackCount,
    };
  });
};

/** Whether the library has songs by this artist (by normalised name). */

export const isOwnedArtist = (
  lookup: OwnedAlbumLookup | null | undefined,
  name: string | null | undefined
): boolean => {
  const key = ownedArtistKey(name);
  return Boolean(lookup && key && lookup.artistNames.has(key));
};

/** Test hook: forget every index. */
export const resetOwnedSongIndexes = () => {
  indexes.clear();
  builds.clear();
  deltas.clear();
  albumIndexes.clear();
  albumBuilds.clear();
  albumDeltas.clear();
  albumCheckCaches.clear();
  restored.clear();
};
