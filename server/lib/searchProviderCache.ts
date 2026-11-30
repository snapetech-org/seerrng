/**
 * Short-lived cache for search provider answers.
 *
 * TMDB, MusicBrainz and Open Library already cache through ExternalAPI. The
 * local catalogs (Bookshelf, LazyLibrarian) and ComicVine/Metron do not, and
 * they are the slow ones: a busy Bookshelf can take 5 s or more per lookup.
 *
 * - Answers are kept for a short time (2 minutes by default), so the streamed
 *   search, the classic search and a Retry right after share one lookup.
 * - Concurrent identical lookups share one in-flight promise.
 * - A lookup that outlives the search that started it keeps running and its
 *   answer still lands here, so the next keystroke or Retry gets it at once.
 * - Failures are not cached.
 */
import { createHash } from 'node:crypto';

export const SEARCH_PROVIDER_CACHE_TTL_MS = 2 * 60 * 1000;
/**
 * Bookshelf (Chaptarr/Readarr) catalog lookups go out to its metadata
 * provider and take 3 to 20 seconds each; the answers change rarely, so they
 * are kept longer than other provider answers.
 */
export const BOOKSHELF_SEARCH_CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_ENTRIES = 500;

type Entry = { expiresAt: number; value: unknown };

const settled = new Map<string, Entry>();
const inFlight = new Map<string, Promise<unknown>>();

const keyFor = (provider: string, args: unknown) =>
  `${provider}:${createHash('sha256').update(JSON.stringify(args)).digest('hex')}`;

const prune = (now: number) => {
  for (const [key, entry] of settled) {
    if (entry.expiresAt <= now) settled.delete(key);
  }
  // Map keeps insertion order: drop the oldest when still over the cap
  while (settled.size > MAX_ENTRIES) {
    const oldest = settled.keys().next().value;
    if (oldest === undefined) break;
    settled.delete(oldest);
  }
};

export const cachedSearchProvider = <T>(
  provider: string,
  args: unknown,
  lookup: () => Promise<T>,
  ttlMs = SEARCH_PROVIDER_CACHE_TTL_MS
): Promise<T> => {
  const key = keyFor(provider, args);
  const now = Date.now();
  const hit = settled.get(key);
  if (hit && hit.expiresAt > now) return Promise.resolve(hit.value as T);
  const pending = inFlight.get(key);
  if (pending) return pending as Promise<T>;
  const promise = lookup().then(
    (value) => {
      inFlight.delete(key);
      settled.set(key, { value, expiresAt: Date.now() + ttlMs });
      prune(Date.now());
      return value;
    },
    (error: unknown) => {
      inFlight.delete(key);
      throw error;
    }
  );
  inFlight.set(key, promise);
  return promise;
};

/** For tests. */
export const clearSearchProviderCache = () => {
  settled.clear();
  inFlight.clear();
};
