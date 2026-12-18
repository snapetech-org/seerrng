import {
  bookLanguageAllowed,
  bookListingLanguageAllowed,
} from '@server/lib/bookLanguagePolicy';
import { normalizeValidIsbn } from '@server/lib/isbn';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import type { BookResult } from '@server/models/Book';
import { makeBookshelfBookId } from '@server/utils/bookshelfCatalog';
import { createHash } from 'node:crypto';

const HARDCOVER_GRAPHQL_URL = 'https://api.hardcover.app/v1/graphql';
const HARDCOVER_TRENDING_TIMEOUT_MS = 15_000;
const HARDCOVER_TRENDING_LIMIT = 40;
const HARDCOVER_TRENDING_WINDOW_DAYS = 14;
export const HARDCOVER_TRENDING_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
export const HARDCOVER_TRENDING_STALE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const formatIsoDate = (timestampMs: number): string =>
  new Date(timestampMs).toISOString().slice(0, 10);

const buildTrendingIdsQuery = (fromDate: string, toDate: string): string => {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(fromDate) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(toDate)
  ) {
    throw new Error('Invalid Hardcover trending date range');
  }
  return `query SeerrNGHardcoverTrendingIds {
  books_trending(from: "${fromDate}", to: "${toDate}", limit: ${HARDCOVER_TRENDING_LIMIT}, offset: 0) {
    ids
  }
}`;
};

const hardcoverBookFields = `    id
    title
    slug
    cached_contributors
    cached_image
    release_year
    rating
    ratings_count
    users_read_count
    audio_seconds
    book_series {
      position
      series {
        id
        name
      }
    }
    default_physical_edition {
      isbn_13
      language {
        code3
      }
    }
    default_audio_edition {
      id
      isbn_13
      audio_seconds
      language {
        code3
      }
    }
`;
const HARDCOVER_BOOKS_BY_IDS_QUERY = `query SeerrNGHardcoverTrendingBooks($ids: [Int!]) {
  books(where: { id: { _in: $ids } }) {
    ${hardcoverBookFields}
  }
}`;

interface RawContributor {
  author?: { name?: string } | null;
  name?: string;
}

interface RawHardcoverBook {
  id: number;
  title?: string | null;
  slug?: string | null;
  cached_contributors?: RawContributor[] | string | null;
  cached_image?: { url?: string | null } | string | null;
  release_year?: number | null;
  rating?: number | null;
  ratings_count?: number | null;
  users_read_count?: number | null;
  audio_seconds?: number | null;
  book_series?: {
    position?: number | null;
    series?: { id?: number | null; name?: string | null } | null;
  }[];
  default_physical_edition?: {
    isbn_13?: string | null;
    language?: { code3?: string | null } | null;
  } | null;
  default_audio_edition?: {
    id?: number | null;
    isbn_13?: string | null;
    audio_seconds?: number | null;
    language?: { code3?: string | null } | null;
  } | null;
}

export interface HardcoverTrendingItem {
  hardcoverId: number;
  title: string;
  author?: string;
  firstPublishYear?: number;
  posterPath?: string;
  isbn13?: string;
  audioIsbn13?: string;
  ratingsAverage?: number;
  ratingsCount?: number;
  popularity?: number;
  slug?: string;
  languages?: string[];
  audioLanguages?: string[];
  hasAudiobookEdition: boolean;
  audiobookDuration?: number;
  series?: BookResult['series'];
}

interface TrendingCache {
  credential: string;
  lastGood?: { items: HardcoverTrendingItem[]; fetchedAt: number };
  inFlight?: Promise<void>;
  retryAfter: number;
}

class HardcoverHttpError extends Error {
  constructor(readonly status: number) {
    super(`Hardcover request failed with status ${status}`);
  }
}

const RETRY_BACKOFF_MS = 60_000;
let cache: TrendingCache | undefined;

export const clearHardcoverTrendingCache = () => {
  cache = undefined;
};

const getConfiguredToken = (): string | undefined =>
  getSettings()
    .metadataSettings.hardcoverToken?.trim()
    .replace(/^Bearer\s+/i, '')
    .trim() || undefined;

const normalizeTextKey = (value?: string | null): string =>
  (value ?? '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const parseContributors = (
  value: RawHardcoverBook['cached_contributors']
): RawContributor[] => {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? (parsed as RawContributor[]) : [];
    } catch {
      return [];
    }
  }
  return [];
};

const parseImageUrl = (
  value: RawHardcoverBook['cached_image']
): string | undefined => {
  let rawUrl: string | undefined;
  if (typeof value === 'string') {
    if (/^https?:\/\//i.test(value)) {
      rawUrl = value;
    } else {
      try {
        const parsed = JSON.parse(value) as { url?: unknown } | null;
        if (typeof parsed?.url === 'string') rawUrl = parsed.url;
      } catch {
        rawUrl = undefined;
      }
    }
  } else if (
    value &&
    typeof value === 'object' &&
    typeof value.url === 'string'
  ) {
    rawUrl = value.url;
  }
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl.trim())) return undefined;
  return rawUrl.trim();
};

const hasAudiobook = (raw: RawHardcoverBook): boolean =>
  (typeof raw.audio_seconds === 'number' && raw.audio_seconds > 0) ||
  Boolean(raw.default_audio_edition?.id) ||
  (typeof raw.default_audio_edition?.audio_seconds === 'number' &&
    raw.default_audio_edition.audio_seconds > 0) ||
  Boolean(raw.default_audio_edition?.isbn_13);

const normalizeTrendingBook = (
  raw: RawHardcoverBook
): HardcoverTrendingItem | undefined => {
  const title = raw.title?.trim();
  if (!Number.isSafeInteger(raw.id) || raw.id <= 0 || !title) {
    return undefined;
  }
  const firstContributor = parseContributors(raw.cached_contributors)[0];
  const author = (
    firstContributor?.author?.name ?? firstContributor?.name
  )?.trim();
  const physicalIsbn = raw.default_physical_edition?.isbn_13
    ? normalizeValidIsbn(raw.default_physical_edition.isbn_13)
    : undefined;
  const audioIsbn = raw.default_audio_edition?.isbn_13
    ? normalizeValidIsbn(raw.default_audio_edition.isbn_13)
    : undefined;
  const physicalLanguage = raw.default_physical_edition?.language?.code3
    ?.trim()
    .toLowerCase();
  const series = raw.book_series
    ?.filter(
      (entry) =>
        Number.isSafeInteger(entry.series?.id) &&
        entry.series!.id! > 0 &&
        entry.series?.name?.trim()
    )
    .slice(0, 1)
    .map((entry) => ({
      id: `hc-series:${entry.series!.id}`,
      title: entry.series!.name!.trim(),
      position:
        entry.position !== null && entry.position !== undefined
          ? String(entry.position)
          : undefined,
    }));
  const audioLanguage = raw.default_audio_edition?.language?.code3
    ?.trim()
    .toLowerCase();
  const audioSeconds =
    raw.default_audio_edition?.audio_seconds ?? raw.audio_seconds;

  return {
    hardcoverId: raw.id,
    title,
    author: author || undefined,
    firstPublishYear:
      typeof raw.release_year === 'number' && Number.isFinite(raw.release_year)
        ? raw.release_year
        : undefined,
    posterPath: parseImageUrl(raw.cached_image),
    isbn13: physicalIsbn ?? audioIsbn,
    audioIsbn13: audioIsbn,
    ratingsAverage:
      typeof raw.rating === 'number' &&
      Number.isFinite(raw.rating) &&
      raw.rating > 0
        ? raw.rating
        : undefined,
    ratingsCount:
      typeof raw.ratings_count === 'number' &&
      Number.isFinite(raw.ratings_count)
        ? raw.ratings_count
        : undefined,
    popularity:
      typeof raw.users_read_count === 'number' &&
      Number.isFinite(raw.users_read_count)
        ? raw.users_read_count
        : undefined,
    slug: raw.slug?.trim() || undefined,
    languages: physicalLanguage ? [physicalLanguage] : undefined,
    audioLanguages: audioLanguage ? [audioLanguage] : undefined,
    hasAudiobookEdition: hasAudiobook(raw),
    audiobookDuration:
      typeof audioSeconds === 'number' &&
      Number.isFinite(audioSeconds) &&
      audioSeconds > 0
        ? audioSeconds
        : undefined,
    series: series?.length ? series : undefined,
  };
};

/** Deduplicates Hardcover items by normalized ISBN13 or normalized title+author. */
export const dedupeHardcoverTrendingItems = (
  items: readonly HardcoverTrendingItem[]
): HardcoverTrendingItem[] => {
  const seenIsbns = new Set<string>();
  const seenTitleAuthor = new Set<string>();
  const deduped: HardcoverTrendingItem[] = [];

  for (const item of items) {
    const isbns = [item.isbn13, item.audioIsbn13]
      .map((value) => (value ? normalizeValidIsbn(value) : undefined))
      .filter((value): value is string => Boolean(value));
    if (isbns.some((isbn) => seenIsbns.has(isbn))) continue;

    const titleKey = normalizeTextKey(item.title);
    const authorKey = normalizeTextKey(item.author);
    const titleAuthorKey = `${titleKey}::${authorKey}`;
    if (titleKey && seenTitleAuthor.has(titleAuthorKey)) continue;

    for (const isbn of isbns) seenIsbns.add(isbn);
    if (titleKey) seenTitleAuthor.add(titleAuthorKey);
    deduped.push(item);
  }

  return deduped;
};

const runHardcoverGraphql = async <T>(
  token: string,
  query: string,
  variables: Record<string, unknown>
): Promise<T> => {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    HARDCOVER_TRENDING_TIMEOUT_MS
  );

  try {
    const response = await fetch(HARDCOVER_GRAPHQL_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query, variables }),
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new HardcoverHttpError(response.status);
    }
    const payload = (await response.json()) as {
      data?: T;
      errors?: { message?: string }[];
    };
    if (payload.errors?.length) {
      throw new Error(
        payload.errors[0]?.message || 'Hardcover GraphQL returned errors'
      );
    }
    if (!payload.data) {
      throw new Error('Hardcover GraphQL returned no data');
    }
    return payload.data;
  } finally {
    clearTimeout(timeout);
  }
};

const fetchTrendingFromHardcover = async (
  token: string
): Promise<HardcoverTrendingItem[]> => {
  const now = Date.now();
  const toDate = formatIsoDate(now);
  const fromDate = formatIsoDate(
    now - HARDCOVER_TRENDING_WINDOW_DAYS * 24 * 60 * 60 * 1000
  );
  const trendingData = await runHardcoverGraphql<{
    books_trending?: { ids?: number[] | null } | null;
  }>(token, buildTrendingIdsQuery(fromDate, toDate), {});

  const ids: number[] = [];
  const seenIds = new Set<number>();
  for (const id of trendingData.books_trending?.ids ?? []) {
    if (Number.isSafeInteger(id) && id > 0 && !seenIds.has(id)) {
      seenIds.add(id);
      ids.push(id);
    }
  }
  if (!ids.length) {
    throw new Error('Hardcover returned no trending book IDs');
  }

  const booksData = await runHardcoverGraphql<{ books?: RawHardcoverBook[] }>(
    token,
    HARDCOVER_BOOKS_BY_IDS_QUERY,
    { ids }
  );
  const rawBooks = Array.isArray(booksData.books) ? booksData.books : [];
  const booksById = new Map<number, RawHardcoverBook>();
  for (const book of rawBooks) {
    if (
      Number.isSafeInteger(book.id) &&
      book.id > 0 &&
      !booksById.has(book.id)
    ) {
      booksById.set(book.id, book);
    }
  }

  // Keep Hardcover's trending ID order rather than the SQL/Hasura _in row order.
  const orderedBooks = ids
    .map((id) => booksById.get(id))
    .filter((book): book is RawHardcoverBook => Boolean(book));
  const normalized = orderedBooks
    .map(normalizeTrendingBook)
    .filter((item): item is HardcoverTrendingItem => Boolean(item));
  if (!normalized.length) {
    throw new Error('Hardcover returned no trending books');
  }
  return normalized;
};

const toBookResult = (
  item: HardcoverTrendingItem,
  format: 'ebook' | 'audiobook' | 'all',
  serviceId: number
): BookResult => {
  const foreignId = `hc:${item.hardcoverId}`;
  const isbns = [item.isbn13, item.audioIsbn13].filter((isbn): isbn is string =>
    Boolean(isbn)
  );
  return {
    id: makeBookshelfBookId(serviceId, foreignId),
    provider: 'bookshelf',
    mediaType: 'book',
    bookFormat: format === 'audiobook' ? 'audiobook' : 'ebook',
    title: item.title,
    author: item.author,
    firstPublishYear: item.firstPublishYear,
    posterPath: item.posterPath,
    isbn13: format === 'audiobook' ? item.audioIsbn13 : item.isbn13,
    isbnCandidates:
      format === 'audiobook'
        ? item.audioIsbn13
          ? [{ isbn: item.audioIsbn13 }]
          : undefined
        : isbns.length
          ? [...new Set(isbns)].map((isbn) => ({ isbn }))
          : undefined,
    metadataSource: {
      name: 'Hardcover',
      url: item.slug
        ? `https://hardcover.app/books/${item.slug}`
        : `https://hardcover.app/books/${item.hardcoverId}`,
    },
    ratingsAverage: item.ratingsAverage,
    ratingsCount: item.ratingsCount,
    popularity: item.popularity,
    languages: format === 'audiobook' ? item.audioLanguages : item.languages,
    series: item.series,
    audiobookDuration:
      format === 'audiobook' ? item.audiobookDuration : undefined,
    score: item.popularity ?? item.ratingsCount,
  };
};

export interface HardcoverTrendingResult {
  results: BookResult[];
  source: 'hardcover' | 'hardcover-stale';
}

const TRENDING_SERIES_HEAD_LIMIT = 12;
const TRENDING_MAX_PER_GROUP_IN_HEAD = 2;

const trendingDiversityKey = (
  item: Pick<HardcoverTrendingItem, 'series' | 'author'>
): string | undefined => {
  const seriesTitle = item.series?.[0]?.title?.trim().toLocaleLowerCase();
  if (seriesTitle) return `series:${seriesTitle}`;
  const author = item.author?.trim().toLocaleLowerCase();
  return author ? `author:${author}` : undefined;
};

/**
 * Cap any single series (or author, when not in a series) to at most 2 books
 * in the first 12 trending positions, pushing excess entries after the head.
 */
export const limitTrendingSeriesConcentration = <
  T extends Pick<HardcoverTrendingItem, 'series' | 'author'>,
>(
  items: readonly T[],
  headLimit = TRENDING_SERIES_HEAD_LIMIT,
  maxPerGroup = TRENDING_MAX_PER_GROUP_IN_HEAD
): T[] => {
  const head: T[] = [];
  const overflow: T[] = [];
  const counts = new Map<string, number>();

  for (const item of items) {
    if (head.length < headLimit) {
      const key = trendingDiversityKey(item);
      const count = key ? (counts.get(key) ?? 0) : 0;
      if (!key || count < maxPerGroup) {
        head.push(item);
        if (key) counts.set(key, count + 1);
        continue;
      }
    }
    overflow.push(item);
  }

  return [...head, ...overflow];
};

/**
 * Uses only the credential explicitly configured for the shared feed.
 * Caches successful reads for six hours and keeps a bounded stale fallback.
 */
export const getHardcoverTrendingBooks = async (options: {
  format: 'ebook' | 'audiobook' | 'all';
  serviceId: number;
}): Promise<HardcoverTrendingResult | null> => {
  if (!Number.isSafeInteger(options.serviceId) || options.serviceId < 0) {
    return null;
  }
  const token = getConfiguredToken();
  if (!token) {
    clearHardcoverTrendingCache();
    return null;
  }

  const credential = createHash('sha256').update(token).digest('hex');
  if (cache?.credential !== credential) {
    cache = { credential, retryAfter: 0 };
  }
  const current = cache;
  const now = Date.now();
  if (
    (!current.lastGood ||
      now - current.lastGood.fetchedAt >= HARDCOVER_TRENDING_CACHE_TTL_MS) &&
    now >= current.retryAfter
  ) {
    current.inFlight ??= fetchTrendingFromHardcover(token)
      .then((items) => {
        current.lastGood = { items, fetchedAt: Date.now() };
        current.retryAfter = 0;
      })
      .catch((error: unknown) => {
        const status =
          error instanceof HardcoverHttpError ? error.status : undefined;
        logger.warn('Failed to fetch trending books from Hardcover', {
          label: 'Discover Books',
          status,
        });
        if (status === 401 || status === 403) {
          current.lastGood = undefined;
        }
        current.retryAfter = Date.now() + RETRY_BACKOFF_MS;
      })
      .finally(() => {
        current.inFlight = undefined;
      });
    await current.inFlight;
  }

  // An earlier fetch may finish after the settings change. Its result belongs
  // to the detached cache entry and must never be returned to the caller.
  if (
    cache !== current ||
    getConfiguredToken() !== token ||
    !current.lastGood
  ) {
    return null;
  }
  const age = Date.now() - current.lastGood.fetchedAt;
  if (age >= HARDCOVER_TRENDING_STALE_TTL_MS) return null;

  const eligible = current.lastGood.items.filter((item) =>
    options.format === 'audiobook'
      ? item.hasAudiobookEdition && bookLanguageAllowed(item.audioLanguages)
      : bookLanguageAllowed(item.languages)
  );
  if (!eligible.length) return null;

  return {
    results: limitTrendingSeriesConcentration(
      dedupeHardcoverTrendingItems(eligible)
    ).map((item) => toBookResult(item, options.format, options.serviceId)),
    source:
      age < HARDCOVER_TRENDING_CACHE_TTL_MS ? 'hardcover' : 'hardcover-stale',
  };
};

// Keep provider pages independent of viewer language and Bookshelf credentials.
// Each page is shared only while the same Hardcover token remains configured.
const authorPages = new Map<
  string,
  { expires: number; rows: Promise<RawHardcoverBook[]> }
>();
const authorPageSize = 100;
const authorBooksQuery = `query SeerrNGHardcoverAuthorBooks($authorId:Int!, $limit:Int!, $offset:Int!) {
  books(where:{book_status_id:{_eq:1},is_partial_book:{_neq:true},contributions:{
    author_id:{_eq:$authorId},
    _or:[{contribution:{_is_null:true}},{contribution:{_in:["","Author","Co-Author"]}}]
  }},order_by:[{ratings_count:desc},{id:asc}],limit:$limit,offset:$offset){
    ${hardcoverBookFields}
  }
}`;

export const getHardcoverAuthorWorks = async (
  authorId: number,
  serviceId: number,
  format: 'ebook' | 'audiobook',
  languages: string[],
  needed: number
): Promise<{ books: BookResult[]; partial: boolean } | undefined> => {
  const token = getConfiguredToken();
  if (!token || authorId <= 0 || authorId > 2147483647) return undefined;
  const credential = createHash('sha256').update(token).digest('hex');
  const works = new Map<number, BookResult>();
  const deadline = Date.now() + 15000;
  // Count only language-visible rows when advancing the UI cursor. A lookahead
  // keeps Next available without making every visitor fetch the whole catalog.
  for (let offset = 0; works.size <= needed; offset += authorPageSize) {
    if (offset >= 128 * authorPageSize || Date.now() > deadline)
      return undefined;
    const key = [credential, authorId, offset].join(':');
    let page = authorPages.get(key);
    if (!page || page.expires <= Date.now()) {
      const rows = runHardcoverGraphql<{ books: RawHardcoverBook[] }>(
        token,
        authorBooksQuery,
        { authorId, limit: authorPageSize, offset }
      ).then((data) => data.books);
      page = { expires: Date.now() + 300000, rows };
      authorPages.set(key, page);
      if (authorPages.size > 128)
        authorPages.delete(authorPages.keys().next().value!);
    }
    const rows = await page.rows.catch(() => undefined);
    if (getConfiguredToken() !== token || !Array.isArray(rows)) {
      if (authorPages.get(key) === page) authorPages.delete(key);
      return undefined;
    }
    for (const raw of rows) {
      const item = normalizeTrendingBook(raw);
      if (!item) continue;
      const book = toBookResult(item, format, serviceId);
      if (!bookListingLanguageAllowed(book.languages, languages)) continue;
      works.set(item.hardcoverId, {
        ...book,
        audiobookDuration: item.audiobookDuration,
      });
    }
    if (rows.length < authorPageSize)
      return { books: [...works.values()], partial: false };
  }
  return { books: [...works.values()], partial: true };
};
