import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  api,
  ApiError,
  bookCovers,
  bookMediaForFormat,
  MediaStatus,
  type BookResult,
  type MediaInfo,
  type Paged,
} from './api';
import {
  cached,
  cacheGeneration,
  forget,
  FRESH_MS,
  isFresh,
  onMarkStale,
  RECHECK_MS,
  remember,
  shared,
} from './apiCache';
import { friendlyError } from './errors';
import { useLumenLocale } from './i18n';
import { recentPublicSettings } from './mediaServer';
import { onSessionReset, sessionGeneration } from './sessionState';

const PUBLIC_PATH = '/settings/public';

type UseApiOptions = {
  currentPathOnly?: boolean;
  keepDuringRefresh?: boolean;
  formatError?: (error: unknown, fallback: string) => string;
};

// A saved answer shows at once; a fresh one isn't asked for again (see apiCache.ts).
export function useApi<T>(
  path: string | null,
  {
    currentPathOnly = false,
    keepDuringRefresh = false,
    formatError = friendlyError,
  }: UseApiOptions = {}
) {
  const [responsePath, setResponsePath] = useState(path);
  const lastRequestedPath = useRef<string | null>(null);
  const [data, setData] = useState<T | null>(
    path ? (cached<T>(path) ?? null) : null
  );
  const { t } = useLumenLocale();
  const [errorCause, setErrorCause] = useState<unknown | null>(null);
  const [customError, setCustomError] = useState<string | null>(null);
  const error =
    errorCause == null
      ? null
      : formatError === friendlyError
        ? friendlyError(
            errorCause,
            t('lumen.error.loadFailed', 'Couldn’t load this content.'),
            t
          )
        : customError;
  const [apiError, setApiError] = useState<ApiError>();
  const [trigger, setTrigger] = useState<{ forcePath?: string }>({});
  useEffect(() => {
    if (!path) return;
    let live = true;
    const generation = sessionGeneration();
    const samePath = lastRequestedPath.current === path;
    const keep = keepDuringRefresh && samePath;
    const force = samePath && trigger.forcePath === path;
    lastRequestedPath.current = path;
    setResponsePath(path);
    setErrorCause(null);
    setCustomError(null);
    setApiError(undefined);
    const saved = cached<T>(path);
    if (!keep || saved !== undefined) setData(saved ?? null);
    if (saved !== undefined && isFresh(path) && !force) return;
    fetchShared<T>(path)
      .then((d) => {
        if (generation !== sessionGeneration()) return;
        if (live) setData(d);
      })
      .catch((e) => {
        // a saved answer stays up if refreshing it fails
        const denied =
          e instanceof ApiError && (e.status === 401 || e.status === 403);
        if (
          live &&
          generation === sessionGeneration() &&
          (saved === undefined || (force && denied))
        ) {
          if (denied) {
            if (force) forget(path);
            setData(null);
          }
          setErrorCause(e);
          if (formatError !== friendlyError)
            setCustomError(formatError(e, 'Failed to load'));
          setApiError(e instanceof ApiError ? e : undefined);
        }
      });
    return () => {
      live = false;
    };
  }, [path, trigger, keepDuringRefresh, formatError]);
  const reload = useCallback(() => {
    if (path) forget(path);
    setTrigger({});
  }, [path]);
  // ask again but keep what is on screen meanwhile (after a request the saved copy is already
  // marked stale, so the page updates in place instead of blanking)
  const refresh = useCallback(() => setTrigger({}), []);
  const revalidate = useCallback(() => {
    if (path) setTrigger({ forcePath: path });
  }, [path]);
  const current = !currentPathOnly || responsePath === path;
  return {
    data: current ? data : null,
    error: current ? error : null,
    errorStatus: current ? (apiError?.status ?? 0) : 0,
    apiError: current ? apiError : undefined,
    reload,
    refresh,
    revalidate,
  };
}

export function useVisibleMediaRefresh(
  active: boolean,
  revalidate: () => void,
  intervalMs = 30_000
) {
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') revalidate();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [active, intervalMs, revalidate]);
}

// one call for everyone asking for the same path at once; the answer is saved
function fetchShared<T>(path: string): Promise<T> {
  // Members can switch Audiobookshelf accounts without ending the SeerrNG session.
  if (path.startsWith('/my-books/')) return api<T>(path, { cache: 'no-store' });
  return shared(path, async () => {
    const generation = sessionGeneration();
    const cacheVersion = cacheGeneration();
    const d =
      path === PUBLIC_PATH
        ? ((recentPublicSettings(RECHECK_MS) as T | null) ??
          (await api<T>(path)))
        : await api<T>(path);
    if (generation === sessionGeneration()) remember(path, d, cacheVersion);
    return d;
  });
}

// one answer, from the saved copy while it's fresh
export async function cachedApi<T>(path: string): Promise<T> {
  if (isFresh(path)) return cached<T>(path) as T;
  return fetchShared<T>(path);
}

export interface PublicSettings {
  hideAvailable?: boolean;
  hideRequested?: boolean;
  hideBlocklisted?: boolean;
  youtubeUrl?: string;
  initialized?: boolean;
  versionCheck?: boolean;
  openIdProviders?: { slug: string; name: string }[];
  mediaServerType?: number;
  jellyfinQuickConnectOnly?: boolean;
  otherUsersAvailability?: 'show' | 'distinguish' | 'hide';
  lockLumenForNonAdmins?: boolean;
  softwareEnabled?: boolean;
  swipeEnabled?: boolean;
  romarrEnabled?: boolean;
  emailEnabled?: boolean;
  streamingRegion?: string;
  discoverRegion?: string;
  applicationTitle: string;
  movie4kEnabled: boolean;
  personMovieBulkRequestsEnabled?: boolean;
  enable4k?: boolean;
  enableSpecialEpisodes?: boolean;
  trackEpisodeAvailability?: boolean;
  tvSeasonWatchGateEnabled?: boolean;
  series4kEnabled: boolean;
  musicEnabled?: boolean;
  trackRequestsEnabled?: boolean;
  movie3dEnabled?: boolean;
  partialRequestsEnabled: boolean;
  booksEnabled: boolean;
  ebookServiceEnabled: boolean;
  audiobookServiceEnabled: boolean;
  readmeabookEnabled?: boolean;
  enabledMediaCategories?: Record<string, boolean>;
  adultEnabled?: boolean;
  ageGate?: { defaultRestricted?: boolean };
  /** request types whose finished files this server can hand out */
  requestDownloadTypes?: string[];
}
export const usePublicSettings = () =>
  useApi<PublicSettings>('/settings/public').data;

/**
 * Can this server hand out files for this kind of request? The server lists the
 * types it has download folders for; a server that doesn't say (older SeerrNG)
 * keeps the old behaviour, and nothing is offered before the settings load.
 */
export function useRequestDownloadsSupported(type: string | undefined) {
  const settings = usePublicSettings();
  if (!settings || !type) return false;
  const types = settings.requestDownloadTypes;
  return !Array.isArray(types) || types.includes(type);
}

// page-at-a-time lists (discover endpoints return { page, totalPages, results })
// each history entry keeps what it had loaded, so Back lands on the same rows (and scroll spot)
const pagedSnap = new Map<
  string,
  {
    items: unknown[];
    page: number;
    total: number;
    gen: number;
    firstPage: unknown;
  }
>();
const pageItemId = (item: unknown) => String((item as { id?: unknown }).id);

async function readCatalogPage<T>(base: string, page: number) {
  const separator = base.includes('?') ? '&' : '?';
  const path = `${base}${separator}page=${page}`;
  const result = await cachedApi<T & { page: number }>(path);
  if (result?.page !== page) {
    forget(path);
    throw new Error('The server returned a different page. Try again.');
  }
  return result;
}

export function usePaged<T, Metadata extends object = object>(
  base: string | null,
  idOf: (item: T) => string = pageItemId
) {
  const { t } = useLumenLocale();
  const entry = useLocation().key;
  const snapKey = `${entry}|${base}`;
  const snap = pagedSnap.get(snapKey);
  const [items, setItems] = useState<T[]>((snap?.items as T[]) || []);
  const [page, setPage] = useState(snap?.page || 0);
  const [firstPage, setFirstPage] = useState(
    snap?.firstPage as Metadata | undefined
  );
  const [total, setTotal] = useState(snap?.total || 1);
  const [loading, setLoading] = useState(false);
  const [loadedBase, setLoadedBase] = useState(base);
  const [errorCause, setErrorCause] = useState<unknown | null>(null);
  const error =
    errorCause == null
      ? null
      : friendlyError(
          errorCause,
          t('lumen.error.loadFailed', 'Couldn’t load this content.'),
          t
        );
  // the cache generation these rows were fetched under: a request made since then means the
  // restored rows may show a title as not requested
  const rowsGen = useRef(snap?.gen ?? cacheGeneration());
  // one page in flight at a time: scroll triggers can fire twice before state catches up
  const inFlight = useRef<string | null>(null);
  const generation = useRef(0);
  const shownBase = useRef(base);
  useEffect(() => {
    if (shownBase.current === base) return; // first render: state already set above
    shownBase.current = base;
    setLoadedBase(base);
    generation.current += 1;
    setLoading(false);
    const s = pagedSnap.get(`${entry}|${base}`);
    setItems((s?.items as T[]) || []);
    setPage(s?.page || 0);
    setFirstPage(s?.firstPage as Metadata | undefined);
    setTotal(s?.total || 1);
    setErrorCause(null);
    rowsGen.current = s?.gen ?? cacheGeneration();
    inFlight.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base]);
  // Back to a list after something changed (a request): quietly re-read the top of the list
  // and the last pages loaded (where Back lands, near the title just opened), and swap them
  // in place so scroll position holds. Re-reading every page shown would cost one call per
  // page after each request, back to back; the pages between keep their rows.
  useEffect(() => {
    const s = pagedSnap.get(snapKey);
    if (!base || !s || s.gen === cacheGeneration()) return;
    let live = true;
    const gen = cacheGeneration();
    const head = Math.min(2, s.page);
    const tail = [s.page - 1, s.page].filter((p) => p > head);
    (async () => {
      const read = (p: number) => readCatalogPage<Paged<T> & Metadata>(base, p);
      const rows: T[] = [];
      const seen = new Set<string>();
      let totalPages = s.total;
      for (let p = 1; p <= head; p++) {
        const d = await read(p);
        if (!live) return;
        if (p === 1) {
          totalPages = d.totalPages || 1;
          setFirstPage(d);
        }
        for (const r of d.results)
          if (!seen.has(idOf(r))) {
            seen.add(idOf(r));
            rows.push(r);
          }
      }
      const later = new Map<string, T>();
      for (const p of tail) {
        const d = await read(p);
        if (!live) return;
        for (const r of d.results) later.set(idOf(r), r);
      }
      rowsGen.current = gen;
      // the rest (and pages scrolled in while this ran) stay after the refreshed top
      setItems((cur) =>
        rows.concat(
          cur
            .filter((x) => !seen.has(idOf(x)))
            .map((x) => later.get(idOf(x)) ?? x)
        )
      );
      setTotal(totalPages);
    })().catch(() => {
      // the restored rows stay up if refreshing them fails
    });
    return () => {
      live = false;
    };
  }, [snapKey, base, idOf]);
  useEffect(() => {
    if (loadedBase === base && page > 0)
      pagedSnap.set(snapKey, {
        items,
        page,
        total,
        gen: rowsGen.current,
        firstPage,
      });
    // keep memory bounded: a long session visits many lists
    if (pagedSnap.size > 30)
      pagedSnap.delete(pagedSnap.keys().next().value as string);
  }, [base, loadedBase, snapKey, items, page, total, firstPage]);
  const loadNext = useCallback(
    async (retrying: boolean) => {
      // after a failure only Retry asks again: retrying by itself would hammer the rate limit
      if (
        !base ||
        loadedBase !== base ||
        loading ||
        page >= total ||
        (error && !retrying)
      )
        return;
      const key = `${base}#${page + 1}`;
      if (inFlight.current === key) return;
      inFlight.current = key;
      if (page === 0) rowsGen.current = cacheGeneration();
      const requestGeneration = generation.current;
      const ownsRequest = () =>
        generation.current === requestGeneration && inFlight.current === key;
      setErrorCause(null);
      setLoading(true);
      try {
        const d = await readCatalogPage<Paged<T> & Metadata>(base, page + 1);
        if (!ownsRequest()) return; // an old filter must not replace the current list
        // popular lists shift between pages, so a title can come back; show it once
        setItems((x) => {
          const seen = new Set(x.map(idOf));
          return x.concat(d.results.filter((r) => !seen.has(idOf(r))));
        });
        if (page === 0) setFirstPage(d);
        setPage(d.page);
        setTotal(d.totalPages || 1);
      } catch (e) {
        if (ownsRequest()) setErrorCause(e ?? new Error('Failed to load'));
      } finally {
        if (ownsRequest()) {
          inFlight.current = null;
          setLoading(false);
        }
      }
    },
    [base, loadedBase, page, total, loading, error, idOf, t]
  );
  const recheckEmptyFirstPage = useCallback(() => {
    if (!base || loadedBase !== base || page !== 1 || items.length || loading)
      return;
    const separator = base.includes('?') ? '&' : '?';
    forget(`${base}${separator}page=1`);
    setPage(0);
    setErrorCause(null);
  }, [base, loadedBase, page, items.length, loading]);
  const more = useCallback(() => loadNext(false), [loadNext]);
  const retry = useCallback(() => loadNext(true), [loadNext]);
  useEffect(() => {
    if (page === 0 && !loading && !error) void more();
  }, [base, page, loading, error, more]);
  return {
    items,
    firstPage: loadedBase === base ? firstPage : undefined,
    recheckEmptyFirstPage,
    more,
    retry,
    loading,
    error,
    page,
    // a failed page also stops endless scrolling until Retry
    done: page >= total || !!error,
  };
}

// ---- book library state ----
// Active requests supplement the native book response while acquisition is pending.
// Availability always comes from scanned, format-specific library evidence.
export type BookState = { ebook?: number; audiobook?: number };
let bookStates: Promise<Map<string, BookState>> | null = null;
let bookStatesAt = 0;
export function loadBookStates(): Promise<Map<string, BookState>> {
  if (bookStates && Date.now() - bookStatesAt < 60_000) return bookStates;
  bookStatesAt = Date.now();
  const p: Promise<Map<string, BookState>> = api<{
    results: {
      status: number;
      bookFormat?: string;
      media: { status: number; identifiers?: { value: string }[] };
    }[];
    // only pending and approved requests count below: "active" (pending,
    // approved, failed; any media status) instead of the whole history
  }>('/request?take=500&skip=0&filter=active&sort=added&mediaType=book')
    .then((d) => {
      const m = new Map<string, BookState>();
      for (const r of d.results) {
        // Request history is not file availability. Completed/declined/failed
        // requests must not turn deleted or other-format files into ownership.
        if (r.status !== 1 && r.status !== 2) continue;
        for (const i of r.media.identifiers || []) {
          if (!i.value.startsWith('bookshelf:') && !/^OL\d+W$/.test(i.value))
            continue;
          const work = i.value;
          // a request for both formats counts for each
          const formats: ('ebook' | 'audiobook')[] =
            r.bookFormat === 'both'
              ? ['ebook', 'audiobook']
              : [r.bookFormat === 'audiobook' ? 'audiobook' : 'ebook'];
          const cur = m.get(work) || {};
          for (const f of formats) cur[f] = Math.max(cur[f] || 0, 2);
          m.set(work, cur);
        }
      }
      return m;
    })
    .catch(() => {
      // a failed read shows nothing for now but isn't kept: the next ask tries again
      if (bookStates === p) bookStates = null;
      return new Map<string, BookState>();
    });
  bookStates = p;
  return p;
}
export const dropBookStates = () => {
  bookStates = null;
};
// cancelling, declining or removing a request (any change) must not leave "Requested" up
onMarkStale(dropBookStates);
export function useBookStates() {
  const [m, setM] = useState<Map<string, BookState> | null>(null);
  useEffect(() => {
    let live = true;
    loadBookStates().then((x) => live && setM(x));
    return () => {
      live = false;
    };
  }, []);
  return m;
}

// ---- books already in the library ----
// The catalogue feeds don't say which books are owned (SeerrNG before the fix sends no
// mediaInfo on them), so book cards also check the owned list: the same /book/library answer
// the "In library" filter shows, from the shared answer cache. SeerrNG lists only books with
// that format's files, and bookMediaForFormat checks the file evidence again.
type BookFormat = 'ebook' | 'audiobook';
export type OwnedBooks = {
  byId: Map<string, MediaInfo>;
  byWork: Map<string, MediaInfo>;
  complete: boolean;
  unavailable: boolean;
};
// SeerrNG pages the owned list 50 at a time; past this the rest is left to the server
const MAX_LIBRARY_PAGES = 200;
const LIBRARY_PAGE_SIZE = 50;
const owned = new Map<BookFormat, { at: number; p: Promise<OwnedBooks> }>();
// The Hardcover work number of a Bookshelf id, for matching owned rows only: rows from
// older installs carry the bare number, newer ones "hc:<n>", so accept both spellings
const ownedWorkKey = (id: string): string | null => {
  if (!id.startsWith('bookshelf:')) return null;
  try {
    const raw = atob(
      (id.split(':')[2] ?? '').replace(/-/g, '+').replace(/_/g, '/')
    );
    return /^(?:hc:)?(\d+)$/.exec(raw)?.[1] ?? null;
  } catch {
    return null;
  }
};
async function fetchOwnedBooks(format: BookFormat): Promise<OwnedBooks> {
  const rows: BookResult[] = [];
  let complete = false;
  for (let page = 1; page <= MAX_LIBRARY_PAGES; page++) {
    const d = await cachedApi<
      Partial<Paged<BookResult>> & { totalResults?: number }
    >(`/book/library?format=${format}&page=${page}`);
    if (!d || !Array.isArray(d.results)) {
      throw new Error('Invalid book library response');
    }
    if (
      typeof d.totalPages !== 'number' ||
      !Number.isSafeInteger(d.totalPages) ||
      d.totalPages < 1 ||
      d.page !== page ||
      typeof d.totalResults !== 'number' ||
      !Number.isSafeInteger(d.totalResults) ||
      d.totalResults < 0 ||
      d.totalPages !==
        Math.max(1, Math.ceil(d.totalResults / LIBRARY_PAGE_SIZE))
    ) {
      throw new Error('Invalid book library pagination');
    }
    rows.push(...d.results);
    const totalPages = d.totalPages;
    if (page >= totalPages) {
      complete = true;
      break;
    }
  }
  const out: OwnedBooks = {
    byId: new Map(),
    byWork: new Map(),
    complete,
    unavailable: false,
  };
  for (const b of rows) {
    const mi = bookMediaForFormat(b.mediaInfo, format);
    if (!b?.id || !mi || mi.status !== MediaStatus.AVAILABLE) continue;
    out.byId.set(b.id, mi);
    const work = ownedWorkKey(b.id);
    if (work) out.byWork.set(work, mi);
  }
  return out;
}
export function loadOwnedBooks(format: BookFormat): Promise<OwnedBooks> {
  const cur = owned.get(format);
  if (cur && Date.now() - cur.at < FRESH_MS) return cur.p;
  const p = fetchOwnedBooks(format).catch(() => {
    // no access to the category, or the library is down: nothing is marked, and the next
    // look asks again
    if (owned.get(format)?.p === p) owned.delete(format);
    return {
      byId: new Map(),
      byWork: new Map(),
      complete: false,
      unavailable: true,
    };
  });
  owned.set(format, { at: Date.now(), p });
  return p;
}
// a request, an import or another account: ask again next time
onMarkStale(() => owned.clear());
onSessionReset(() => owned.clear());
// null while the owned list loads
export function useOwnedBooks(format: BookFormat | null) {
  const [m, setM] = useState<OwnedBooks | null>(null);
  useEffect(() => {
    if (!format) return;
    let live = true;
    loadOwnedBooks(format).then((x) => live && setM(x));
    return () => {
      live = false;
    };
  }, [format]);
  return m;
}
// The book's state in one format: SeerrNG's resolved answer when present, else the
// matching owned-list row by exact identifier or Hardcover work identity. Open Library
// catalogue entries must be resolved by the server; title similarity can conflate editions.
export function bookMediaWithLibrary(
  b: Pick<BookResult, 'id' | 'mediaInfo'>,
  format: BookFormat,
  lib: OwnedBooks | null
): MediaInfo | undefined {
  const mi = bookMediaForFormat(b.mediaInfo, format);
  if (mi?.status === MediaStatus.AVAILABLE || !lib) return mi;
  const work = ownedWorkKey(b.id);
  const match = lib.byId.get(b.id) ?? (work ? lib.byWork.get(work) : undefined);
  return match ?? mi;
}

// books that came back with no cover get the one on their own detail page (a few at a time)
const MAX_COVER_LOOKUPS = 12;
export function useMissingCovers<
  T extends { id: string; posterPath?: string | null },
>(books: T[]): T[] {
  const [covers, setCovers] = useState<Map<string, string | undefined>>(
    new Map()
  );
  const wanted = books
    .filter((b) => !b.posterPath)
    .map((b) => b.id)
    .slice(0, MAX_COVER_LOOKUPS);
  const key = wanted.join(',');
  useEffect(() => {
    if (!wanted.length) return;
    let live = true;
    bookCovers(wanted).then((m) => live && setCovers(m));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return books.map((b) => {
    const c = b.posterPath ? undefined : covers.get(b.id);
    return c ? { ...b, posterPath: c } : b;
  });
}

// Back inside the app; a page opened straight from a link has nothing behind it, so go to Discover
// instead of leaving the site (detail pages hide the tab bar, so this is the only way out)
export function useBack() {
  const nav = useNavigate();
  const { key } = useLocation();
  return useCallback(() => {
    if (key === 'default') nav('/', { replace: true });
    else nav(-1);
  }, [key, nav]);
}

// pull down at the top of the page to refresh (touch only). The page's own overscroll is turned
// off meanwhile so Android Chrome doesn't also reload the whole app.
export function usePullToRefresh(onRefresh: () => void) {
  const [dist, setDist] = useState(0);
  const fire = useRef(onRefresh);
  fire.current = onRefresh;
  useEffect(() => {
    const ARM = 70;
    let startY: number | null = null;
    let d = 0;
    const start = (e: TouchEvent) => {
      startY =
        window.scrollY <= 0 && e.touches.length === 1
          ? e.touches[0].clientY
          : null;
      d = 0;
    };
    const move = (e: TouchEvent) => {
      if (startY == null) return;
      const dy = e.touches[0].clientY - startY;
      if (dy <= 0 || window.scrollY > 0) {
        if (d) setDist((d = 0));
        return;
      }
      d = Math.min(110, dy * 0.5); // resistance
      setDist(d);
    };
    const end = () => {
      if (startY != null && d >= ARM) fire.current();
      startY = null;
      d = 0;
      setDist(0);
    };
    document.documentElement.classList.add('no-overscroll');
    window.addEventListener('touchstart', start, { passive: true });
    window.addEventListener('touchmove', move, { passive: true });
    window.addEventListener('touchend', end, { passive: true });
    window.addEventListener('touchcancel', end, { passive: true });
    return () => {
      document.documentElement.classList.remove('no-overscroll');
      window.removeEventListener('touchstart', start);
      window.removeEventListener('touchmove', move);
      window.removeEventListener('touchend', end);
      window.removeEventListener('touchcancel', end);
    };
  }, []);
  return { dist, state: dist >= 70 ? 'armed' : dist > 0 ? 'pull' : 'idle' };
}

// a mouse (or trackpad) that can hover; phones and tablets get tap versions of hover controls
export const CAN_HOVER =
  typeof window !== 'undefined' &&
  window.matchMedia('(hover: hover) and (pointer: fine)').matches;

// In-flight responses from an earlier principal cannot refill the new cache.
onSessionReset(() => {
  pagedSnap.clear();
  bookStates = null;
  bookStatesAt = 0;
});

// Polls while the page is visible: downloads move quickly.
export function usePolledApi<T>(path: string | null, everyMs: number) {
  const result = useApi<T>(path, { keepDuringRefresh: true });
  const { revalidate } = result;
  useEffect(() => {
    if (!path) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') revalidate();
    }, everyMs);
    return () => window.clearInterval(timer);
  }, [path, everyMs, revalidate]);
  return result;
}
