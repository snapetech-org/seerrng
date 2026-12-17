import ReadarrAPI, {
  type ReadarrBookLookupResult,
} from '@server/api/servarr/readarr';
import type Media from '@server/entity/Media';
import {
  bookListingLanguageAllowed,
  listingBookLanguages,
  normalizeBookLanguage,
} from '@server/lib/bookLanguagePolicy';
import { withBookLookupBudget } from '@server/lib/bookLookupBudget';
import { plausibleFirstPublishYear, yearOf } from '@server/lib/bookYear';
import { normalizeValidIsbn } from '@server/lib/isbn';
import type { ReadarrSettings } from '@server/lib/settings';
import logger from '@server/logger';
import type {
  AuthorDetails,
  AuthorResult,
  BookDetails,
  BookIsbnCandidate,
  BookResult,
  BookSeriesDetails,
  BookSeriesReference,
} from '@server/models/Book';
import {
  isReadarrBackend,
  readarrServiceSupportsFormat,
} from '@server/utils/readarrService';
import { matchesAllSearchTerms } from '@server/utils/searchTerms';

export const BOOKSHELF_BOOK_ID_PREFIX = 'bookshelf:';
export const BOOKSHELF_AUTHOR_ID_PREFIX = 'bookshelf-author:';
export const BOOKSHELF_SERIES_ID_PREFIX = 'bookshelf-series:';
const BOOK_LOOKUP_CACHE_TTL_MS = 5 * 60 * 1000;
const BOOK_LOOKUP_CACHE_LIMIT = 500;
const bookLookupCache = new Map<
  string,
  {
    book: ReadarrBookLookupResult;
    expiresAt: number;
    serviceUrl: string;
    apiKey: string;
    serviceType: 'ebook' | 'audiobook';
    /** A library record: Chaptarr omits editions (and blurbs) from these. */
    libraryRecord?: boolean;
  }
>();

const getCachedBookEntry = (id: string, server: ReadarrSettings) => {
  const entry = bookLookupCache.get(id);
  if (!entry) return undefined;
  if (
    entry.expiresAt <= Date.now() ||
    entry.serviceUrl !== ReadarrAPI.buildUrl(server, '/api/v1') ||
    entry.apiKey !== server.apiKey ||
    entry.serviceType !== (server.serviceType ?? 'ebook')
  ) {
    bookLookupCache.delete(id);
    return undefined;
  }
  return entry;
};

const encodeForeignId = (foreignBookId: string) =>
  Buffer.from(foreignBookId, 'utf8').toString('base64url');

const decodeSourceId = (value: string): string =>
  Buffer.from(value, 'base64url').toString('utf8');

export const getBookshelfMetadataSource = (
  foreignBookId: string
): { name: string; url: string } | undefined => {
  const separator = foreignBookId.indexOf(':');
  if (separator < 1) return undefined;
  const provider = foreignBookId.slice(0, separator).toLowerCase();
  const value = foreignBookId.slice(separator + 1);

  if (provider === 'hc' && /^[1-9]\d{0,9}$/.test(value)) {
    return {
      name: 'Hardcover',
      url: `https://hardcover.app/books/${value}`,
    };
  }

  if (provider === 'googlebooks' && /^[A-Za-z0-9_-]{1,256}$/.test(value)) {
    return {
      name: 'Google Books',
      url: `https://books.google.com/books?id=${encodeURIComponent(value)}`,
    };
  }

  if (provider === 'loc') {
    try {
      const url = new URL(decodeSourceId(value));
      if (
        url.protocol === 'https:' &&
        (url.hostname === 'www.loc.gov' || url.hostname === 'loc.gov')
      ) {
        return { name: 'Library of Congress', url: url.href };
      }
    } catch {
      return undefined;
    }
  }

  if (provider === 'europeana') {
    try {
      const id = decodeSourceId(value).replace(/^\/+/, '');
      if (/^\d+\/[A-Za-z0-9._-]+$/.test(id)) {
        return {
          name: 'Europeana',
          url: `https://www.europeana.eu/item/${id}`,
        };
      }
    } catch {
      return undefined;
    }
  }

  if (provider === 'gutendex' && /^[1-9]\d{0,8}$/.test(value)) {
    return {
      name: 'Project Gutenberg',
      url: `https://www.gutenberg.org/ebooks/${value}`,
    };
  }

  if (provider === 'internetarchive') {
    try {
      const id = decodeSourceId(value);
      if (/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id)) {
        return {
          name: 'Internet Archive',
          url: `https://archive.org/details/${encodeURIComponent(id)}`,
        };
      }
    } catch {
      return undefined;
    }
  }

  if (provider === 'ndl') {
    try {
      const id = decodeSourceId(value);
      if (/^R\d{9}-[A-Za-z0-9-]+$/.test(id)) {
        return {
          name: 'NDL Search API',
          url: `https://ndlsearch.ndl.go.jp/books/${encodeURIComponent(id)}`,
        };
      }
    } catch {
      return undefined;
    }
  }

  return undefined;
};

export const makeBookshelfBookId = (serviceId: number, foreignBookId: string) =>
  `${BOOKSHELF_BOOK_ID_PREFIX}${serviceId}:${encodeForeignId(foreignBookId)}`;

// Book IDs are minted as unpadded base64url. Hand-built or older links can
// carry standard base64 padding ("bookshelf:1:aGM6MTE5NzMyOA=="), which the
// strict parser rejects, so a read-only lookup canonicalizes it first.
export const canonicalizeBookshelfBookId = (value: string): string =>
  value.match(/^(bookshelf:\d{1,10}:[A-Za-z0-9_-]{1,2048})={1,2}$/)?.[1] ??
  value;

export const parseBookshelfBookId = (
  value: string
): { serviceId: number; foreignBookId: string } | undefined => {
  const match = value.match(/^bookshelf:(\d{1,10}):([A-Za-z0-9_-]{1,2048})$/);
  if (!match) return undefined;
  const serviceId = Number(match[1]);
  if (!Number.isSafeInteger(serviceId) || serviceId < 0) return undefined;
  try {
    const foreignBookId = Buffer.from(match[2], 'base64url').toString('utf8');
    return foreignBookId && foreignBookId.length <= 1024
      ? { serviceId, foreignBookId }
      : undefined;
  } catch {
    return undefined;
  }
};

// Resolve only the selection made against the current catalog connection.
// A request body is not an authoritative source for a work's title or author.
export const cachedBookshelfSelection = (
  id: string,
  servers: ReadarrSettings[]
) => {
  const parsed = parseBookshelfBookId(id);
  if (!parsed) return undefined;
  const server = servers.find((candidate) => candidate.id === parsed.serviceId);
  if (!server) return undefined;
  const result = getCachedBookEntry(
    makeBookshelfBookId(server.id, parsed.foreignBookId),
    server
  )?.book;
  if (!result?.title?.trim() || result.foreignBookId !== parsed.foreignBookId)
    return undefined;
  return {
    title: result.title.trim(),
    author: result.author?.authorName?.trim(),
    externalIds: id,
  };
};

export const makeBookshelfAuthorId = (
  serviceId: number,
  foreignAuthorId: string,
  authorName: string
) =>
  `${BOOKSHELF_AUTHOR_ID_PREFIX}${serviceId}:${encodeForeignId(JSON.stringify({ foreignAuthorId, authorName }))}`;

export const makeBookshelfSeriesId = (
  serviceId: number,
  title: string,
  authorId?: number
) =>
  `${BOOKSHELF_SERIES_ID_PREFIX}${serviceId}:${encodeForeignId(title)}${authorId ? `:${authorId}` : ''}`;

export const parseBookshelfAuthorId = (
  value: string
):
  | { serviceId: number; foreignAuthorId: string; authorName: string }
  | undefined => {
  const match = value.match(
    /^bookshelf-author:(\d{1,10}):([A-Za-z0-9_-]{1,2048})$/
  );
  if (!match) return undefined;
  const serviceId = Number(match[1]);
  if (!Number.isSafeInteger(serviceId) || serviceId < 0) return undefined;
  try {
    const payload = JSON.parse(
      Buffer.from(match[2], 'base64url').toString('utf8')
    ) as {
      foreignAuthorId?: unknown;
      authorName?: unknown;
    };
    return typeof payload.foreignAuthorId === 'string' &&
      typeof payload.authorName === 'string' &&
      payload.foreignAuthorId.length <= 1024 &&
      payload.authorName.length <= 256
      ? {
          serviceId,
          foreignAuthorId: payload.foreignAuthorId,
          authorName: payload.authorName,
        }
      : undefined;
  } catch {
    return undefined;
  }
};

const hardcoverWorkId = (value: string) =>
  /^hc:([1-9]\d{0,9})$/i.exec(
    parseBookshelfBookId(value)?.foreignBookId ?? ''
  )?.[1];

export const isHardcoverBookId = (value: string): boolean =>
  !!hardcoverWorkId(value);

export const isHardcoverAuthorId = (value: string): boolean =>
  /^hc(?::|-author-|:author-)[1-9]\d{0,9}$/i.test(
    parseBookshelfAuthorId(value)?.foreignAuthorId ?? ''
  );

export const parseBookshelfSeriesId = (
  value: string
): { serviceId: number; title: string; authorId?: number } | undefined => {
  const match = value.match(
    /^bookshelf-series:(\d{1,10}):([A-Za-z0-9_-]{1,2048})(?::(\d{1,10}))?$/
  );
  if (!match) return undefined;
  const serviceId = Number(match[1]);
  if (!Number.isSafeInteger(serviceId) || serviceId < 0) return undefined;
  try {
    const title = Buffer.from(match[2], 'base64url').toString('utf8').trim();
    const authorId = match[3] ? Number(match[3]) : undefined;
    return title &&
      title.length <= 512 &&
      (authorId === undefined ||
        (Number.isSafeInteger(authorId) && authorId > 0))
      ? { serviceId, title, authorId }
      : undefined;
  } catch {
    return undefined;
  }
};

const parseSeriesTitle = (value?: string) =>
  (value ?? '')
    .split(/\s*;\s*/)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .flatMap((entry) => {
      const match = entry.match(/^(.*?)\s+#\s*([\d]+(?:\.[\d]+)?)$/);
      const title = (match?.[1] ?? entry).trim();
      return title ? [{ title, position: match?.[2] }] : [];
    });

const normalizeSeriesTitle = (value: string) =>
  value
    .toLocaleLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

type LinkedBookMedia = Pick<
  Media,
  | 'serviceId'
  | 'externalServiceId'
  | 'audiobookServiceId'
  | 'audiobookExternalServiceId'
>;

export const getBookshelfLibraryBookSeries = async (
  servers: ReadarrSettings[],
  media?: LinkedBookMedia
): Promise<BookSeriesReference[]> => {
  if (!media) return [];

  const candidates = [
    {
      serviceId: media.serviceId,
      bookId: media.externalServiceId,
    },
    {
      serviceId: media.audiobookServiceId,
      bookId: media.audiobookExternalServiceId,
    },
  ].filter(
    (candidate): candidate is { serviceId: number; bookId: number } =>
      typeof candidate.serviceId === 'number' &&
      Number.isSafeInteger(candidate.serviceId) &&
      candidate.serviceId > 0 &&
      typeof candidate.bookId === 'number' &&
      Number.isSafeInteger(candidate.bookId) &&
      candidate.bookId > 0
  );

  const results = await Promise.all(
    candidates.map(async ({ serviceId, bookId }) => {
      const server = servers.find(
        (candidate) => candidate.id === serviceId && isReadarrBackend(candidate)
      );
      if (!server) return [];

      try {
        const book = await getApi(server).getBook(bookId, 300);
        if (book.id !== bookId) return [];

        const mapped = mapBookshelfBook(book, serviceId, server, {
          libraryRecord: true,
        });
        const authorId =
          typeof book.authorId === 'number' &&
          Number.isSafeInteger(book.authorId) &&
          book.authorId > 0
            ? book.authorId
            : undefined;
        return (mapped.series ?? []).map((series) => ({
          ...series,
          id: authorId
            ? makeBookshelfSeriesId(serviceId, series.title, authorId)
            : series.id,
        }));
      } catch {
        return [];
      }
    })
  );

  const unique = new Map<string, BookSeriesReference>();
  for (const series of results.flat()) {
    const source = series.id.match(/^bookshelf-series:\d+:/)?.[0] ?? series.id;
    const key = `${source}:${normalizeSeriesTitle(series.title)}:${series.position ?? ''}`;
    if (!unique.has(key)) unique.set(key, series);
  }
  return [...unique.values()];
};

const getIsbnCandidates = (
  result: ReadarrBookLookupResult
): BookIsbnCandidate[] => {
  const unique = new Map<string, BookIsbnCandidate>();
  for (const edition of result.editions ?? []) {
    const isbn = normalizeValidIsbn(edition.isbn13);
    if (isbn && !unique.has(isbn)) {
      unique.set(isbn, {
        isbn,
        editionId: edition.foreignEditionId,
        title: edition.title,
      });
    }
  }
  return [...unique.values()];
};

const finiteNonNegative = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : undefined;

/**
 * Readarr and ChaptarrNG report ratings as `ratings: { votes, value,
 * popularity }` (popularity is roughly votes x value); other Bookshelf
 * backends send flat `ratingsAverage`/`ratingsCount`. A zero-vote rating of 0
 * means "unrated", not one star.
 */
export const getBookshelfRatings = (
  result: Pick<
    ReadarrBookLookupResult,
    'ratingsAverage' | 'ratingsCount' | 'ratings'
  >
): Pick<BookResult, 'ratingsAverage' | 'ratingsCount' | 'popularity'> => {
  const ratingsCount =
    finiteNonNegative(result.ratingsCount) ??
    finiteNonNegative(result.ratings?.votes);
  const nestedAverage = finiteNonNegative(result.ratings?.value);
  const ratingsAverage =
    result.ratingsAverage ??
    (nestedAverage && ratingsCount !== 0 ? nestedAverage : undefined);
  const popularity =
    finiteNonNegative(result.ratings?.popularity) ??
    (ratingsCount !== undefined && ratingsAverage !== undefined
      ? ratingsCount * ratingsAverage
      : ratingsCount);
  return { ratingsAverage, ratingsCount, popularity };
};

const getBookshelfReleaseDate = (value?: string): string | undefined => {
  const time = value ? Date.parse(value) : Number.NaN;
  // Readarr-family APIs send 0001-01-01 when a book has no release date.
  return Number.isFinite(time) && new Date(time).getUTCFullYear() > 1
    ? new Date(time).toISOString()
    : undefined;
};

type Recording =
  | ReadarrBookLookupResult
  | NonNullable<ReadarrBookLookupResult['editions']>[number];

const durationInSeconds = (record: Recording): number | undefined => {
  for (const value of [
    record.audiobookDuration,
    record.audioSeconds,
    record.durationSeconds,
    typeof record.durationMinutes === 'number'
      ? record.durationMinutes * 60
      : undefined,
  ]) {
    if (
      typeof value === 'number' &&
      value > 0 &&
      Number.isSafeInteger(Math.round(value)) &&
      Math.round(value) > 0
    )
      return Math.round(value);
  }
  // .NET TimeSpan includes an optional day component and fractional seconds.
  const match =
    typeof record.duration === 'string'
      ? /^(?:(\d{1,5})\.)?(\d{1,5}):([0-5]\d):([0-5]\d)(?:\.\d{1,7})?$/.exec(
          record.duration.trim()
        )
      : null;
  if (!match || (match[1] && Number(match[2]) >= 24)) return undefined;
  return (
    (Number(match[1] ?? 0) * 24 + Number(match[2])) * 3600 +
      Number(match[3]) * 60 +
      Number(match[4]) || undefined
  );
};

const voices = (record: Recording): string[] | undefined => {
  const contributors =
    'contributors' in record && Array.isArray(record.contributors)
      ? record.contributors
          .filter(
            (person) =>
              typeof person?.role === 'string' && /narrat/i.test(person.role)
          )
          .map((person) => person.name)
      : [];
  for (const names of [
    record.narrators,
    record.narratorNames,
    contributors,
    record.availableNarrators,
  ]) {
    if (!Array.isArray(names)) continue;
    const valid = names.flatMap((name) =>
      typeof name === 'string' && name.trim() ? [name.trim()] : []
    );
    if (valid.length) return [...new Set(valid)];
  }
  return undefined;
};

const audioMetadata = (work: ReadarrBookLookupResult) => {
  const editions = work.editions ?? [];
  const ordered = [
    work,
    ...editions.filter((edition) => edition.monitored),
    ...editions.filter((edition) => !edition.monitored),
  ];
  return {
    audiobookDuration: ordered.map(durationInSeconds).find(Boolean),
    narrators: ordered.map(voices).find(Boolean),
  };
};

export const mapBookshelfBook = (
  result: ReadarrBookLookupResult,
  serviceId: number,
  server?: ReadarrSettings,
  options: { libraryRecord?: boolean; format?: 'ebook' | 'audiobook' } = {}
): BookResult => {
  if (result.foreignBookId && server?.id === serviceId) {
    const id = makeBookshelfBookId(serviceId, result.foreignBookId);
    // Library and lookup records of one work now share a qualified id; a thin
    // library record must not replace a fresh lookup record that has editions.
    const current = options.libraryRecord
      ? getCachedBookEntry(id, server)
      : undefined;
    if (!current || current.libraryRecord) {
      bookLookupCache.delete(id);
      bookLookupCache.set(id, {
        book: result,
        expiresAt: Date.now() + BOOK_LOOKUP_CACHE_TTL_MS,
        serviceUrl: ReadarrAPI.buildUrl(server, '/api/v1'),
        apiKey: server.apiKey,
        serviceType:
          options.format ??
          (server.serviceType === 'audiobook' ? 'audiobook' : 'ebook'),
        ...(options.libraryRecord ? { libraryRecord: true } : {}),
      });
    }
    if (bookLookupCache.size > BOOK_LOOKUP_CACHE_LIMIT) {
      bookLookupCache.delete(bookLookupCache.keys().next().value!);
    }
  }
  const isbnCandidates = getIsbnCandidates(result);
  const languages = [
    ...new Set(
      (result.languages?.length
        ? result.languages
        : (result.editions ?? []).map((edition) => edition.language)
      )
        .map(normalizeBookLanguage)
        .filter((language): language is string => !!language)
    ),
  ];

  const series = parseSeriesTitle(result.seriesTitle).map(
    ({ title, position }) => ({
      id: makeBookshelfSeriesId(serviceId, title),
      title,
      position,
    })
  );
  const { audiobookDuration, narrators } = audioMetadata(result);
  const image = result.images?.find(
    (entry) => entry.coverType?.toLowerCase() === 'cover'
  );
  const subjects = [...(result.genres ?? []), ...(result.subjects ?? [])]
    .map((subject) => subject.trim())
    .filter(Boolean);
  const providerYear = Number(result.releaseDate?.match(/\d{4}/)?.[0]);
  // an impossible early date ("1868" for a 2013 comic) gives way to the editions' year
  const releaseYear =
    plausibleFirstPublishYear(
      providerYear > 1 ? providerYear : undefined,
      (result.editions ?? []).map((edition) => yearOf(edition.releaseDate))
    ) ?? 0;
  return {
    id: makeBookshelfBookId(serviceId, result.foreignBookId),
    provider: 'bookshelf',
    metadataSource: getBookshelfMetadataSource(result.foreignBookId),
    mediaType: 'book',
    bookFormat:
      options.format ??
      (server?.serviceType === 'audiobook' ? 'audiobook' : 'ebook'),
    title: result.title,
    author: result.author?.authorName,
    authorId: result.author?.foreignAuthorId
      ? makeBookshelfAuthorId(
          serviceId,
          result.author.foreignAuthorId,
          result.author.authorName ?? result.authorTitle ?? ''
        )
      : undefined,
    posterPath:
      realCoverUrl(image?.remoteUrl ?? image?.url) ??
      realCoverUrl(publicCoverUrl(result.remoteCover)),
    isbn13: isbnCandidates.find((candidate) => candidate.isbn.length === 13)
      ?.isbn,
    firstPublishYear: releaseYear > 1 ? releaseYear : undefined,
    releaseDate:
      releaseYear > 1 && releaseYear !== providerYear
        ? `${releaseYear}-01-01T00:00:00.000Z`
        : getBookshelfReleaseDate(result.releaseDate),
    isbnCandidates,
    editionId:
      result.foreignEditionId ?? result.editions?.[0]?.foreignEditionId,
    subjects: subjects.length ? [...new Set(subjects)] : undefined,
    languages: languages.length ? languages : undefined,
    ...getBookshelfRatings(result),
    series,
    audiobookDuration,
    narrators,
  };
};

// Amazon serves a stock "No image available" GIF for books without art, and catalogues pass it
// on as the cover. Treat it as no cover so clients can fall back to other artwork.
const PLACEHOLDER_COVER =
  /\/images\/I\/01RmK\+J4pJL\.|\/nophoto\/|no[-_]image[-_]available/i;
export const realCoverUrl = (url?: string | null) =>
  url && !PLACEHOLDER_COVER.test(url) ? url : undefined;

// ChaptarrNG's remote cover can also hold one of its own local paths, which
// clients outside ChaptarrNG cannot load.
const publicCoverUrl = (url?: string | null) =>
  url && /^https?:\/\//i.test(url) ? url : undefined;

export const searchBookshelfAuthors = async (
  servers: ReadarrSettings[],
  term: string
): Promise<AuthorResult[]> => {
  const results = await Promise.all(
    servers
      .filter((server) => isReadarrBackend(server))
      .map(async (server) => {
        try {
          const authors = await getApi(server).lookupAuthor(term);
          return authors.map((author) => ({
            id: makeBookshelfAuthorId(
              server.id,
              author.foreignAuthorId,
              author.authorName
            ),
            provider: 'bookshelf' as const,
            mediaType: 'author' as const,
            name: author.authorName,
            posterPath:
              author.images?.find(
                (image) => image.coverType?.toLowerCase() === 'poster'
              )?.remoteUrl ?? author.remotePoster,
          }));
        } catch {
          return [];
        }
      })
  );

  return results.flat();
};

export const getBookshelfSeriesDetails = async (
  servers: ReadarrSettings[],
  id: string,
  options: { languages?: string[] } = {}
): Promise<BookSeriesDetails | undefined> => {
  const parsed = parseBookshelfSeriesId(id);
  const server =
    parsed &&
    servers.find(
      (candidate) =>
        candidate.id === parsed.serviceId && isReadarrBackend(candidate)
    );
  if (!parsed || !server) return undefined;

  try {
    const expectedTitle = normalizeSeriesTitle(parsed.title);
    const api = getApi(server);
    const [libraryBooks, catalogBooks] = await Promise.all([
      parsed.authorId
        ? api.getBooksByAuthor(parsed.authorId).catch(() => [])
        : Promise.resolve([]),
      api.lookupBook(parsed.title).catch(() => []),
    ]);
    const nativeMatches = libraryBooks.filter((book) =>
      parseSeriesTitle(book.seriesTitle).some(
        (series) => normalizeSeriesTitle(series.title) === expectedTitle
      )
    );
    const catalogMatches = catalogBooks.filter((book) =>
      parseSeriesTitle(book.seriesTitle).some(
        (series) => normalizeSeriesTitle(series.title) === expectedTitle
      )
    );
    const books = [
      ...nativeMatches.map((book) => ({ book, libraryRecord: true })),
      ...catalogMatches.map((book) => ({ book, libraryRecord: false })),
    ].map(({ book, libraryRecord }) => {
      const mappedBook = mapBookshelfBook(book, server.id, server, {
        libraryRecord,
      });
      return {
        ...mappedBook,
        series: mappedBook.series?.map((series) =>
          normalizeSeriesTitle(series.title) === expectedTitle
            ? { ...series, id, title: parsed.title }
            : parsed.authorId
              ? {
                  ...series,
                  id: makeBookshelfSeriesId(
                    server.id,
                    series.title,
                    parsed.authorId
                  ),
                }
              : series
        ),
      };
    });
    // A translation the catalog files as its own work is not another book in
    // the series for this viewer.
    const dedupedBooks = [
      ...new Map(books.map((book) => [book.id, book])).values(),
    ].filter((book) =>
      bookListingLanguageAllowed(book.languages, options.languages ?? [])
    );
    dedupedBooks.sort((left, right) => {
      const leftPosition = Number(
        left.series?.find(
          (entry) => normalizeSeriesTitle(entry.title) === expectedTitle
        )?.position
      );
      const rightPosition = Number(
        right.series?.find(
          (entry) => normalizeSeriesTitle(entry.title) === expectedTitle
        )?.position
      );
      const leftHasPosition = Number.isFinite(leftPosition);
      const rightHasPosition = Number.isFinite(rightPosition);
      if (
        leftHasPosition &&
        rightHasPosition &&
        leftPosition !== rightPosition
      ) {
        return leftPosition - rightPosition;
      }
      if (leftHasPosition !== rightHasPosition) return leftHasPosition ? -1 : 1;
      return left.title.localeCompare(right.title, undefined, {
        numeric: true,
      });
    });

    return dedupedBooks.length
      ? { id, title: parsed.title, books: dedupedBooks }
      : undefined;
  } catch {
    return undefined;
  }
};

export const getBookshelfAuthorDetails = async (
  servers: ReadarrSettings[],
  id: string,
  limit = 20,
  offset = 0,
  options: { languages?: string[] } = {}
): Promise<AuthorDetails | undefined> => {
  const parsed = parseBookshelfAuthorId(id);
  const server =
    parsed &&
    servers.find(
      (candidate) =>
        candidate.id === parsed.serviceId && isReadarrBackend(candidate)
    );
  if (!parsed || !server) return undefined;
  try {
    const api = getApi(server);
    const hardcoverId = /^hc(?::|-author-|:author-)([1-9]\d{0,9})$/i.exec(
      parsed.foreignAuthorId
    )?.[1];
    const identity = hardcoverId ? 'hc:' + hardcoverId : parsed.foreignAuthorId;
    const findAuthor = async (term: string) => {
      const matches = await api.lookupAuthor(term).catch(() => []);
      const ids = new Set([
        ...api.getKnownBookIdentityAliases(identity),
        parsed.foreignAuthorId,
      ]);
      return matches.find((candidate) => ids.has(candidate.foreignAuthorId));
    };
    const author =
      (hardcoverId ? await findAuthor(identity) : undefined) ??
      (await findAuthor(parsed.authorName));
    if (!author) return undefined;
    const authorIds = new Set([
      ...api.getKnownBookIdentityAliases(identity),
      parsed.foreignAuthorId,
      author.foreignAuthorId,
    ]);
    const languages = options.languages ?? [];
    const catalog = hardcoverId
      ? await (
          await import('@server/lib/hardcoverTrending')
        )
          .getHardcoverAuthorWorks(
            Number(hardcoverId),
            server.id,
            server.serviceType === 'audiobook' ? 'audiobook' : 'ebook',
            languages,
            offset + limit
          )
          .catch(() => undefined)
      : undefined;
    let books: BookResult[];
    if (catalog) {
      books = catalog.books.map((book) => ({
        ...book,
        authorId: id,
        author: book.author || author.authorName,
      }));
    } else {
      const local =
        author.id && author.id > 0
          ? await api.getBooksByAuthor(author.id, 300).catch(() => [])
          : [];
      const results: ReadarrBookLookupResult[] = await api
        .lookupBook(author.authorName)
        .catch(() => []);
      const byId = new Map<string, BookResult>();
      for (const result of [
        ...(Array.isArray(author.books) ? author.books : []),
        ...local,
        ...results,
      ]) {
        if (
          !result.foreignBookId ||
          !result.title ||
          byId.has(result.foreignBookId)
        )
          continue;
        const contributor = result.author;
        if (
          contributor?.foreignAuthorId
            ? !authorIds.has(contributor.foreignAuthorId)
            : contributor?.authorName &&
              contributor.authorName.toLowerCase() !==
                author.authorName.toLowerCase()
        )
          continue;
        if (
          !contributor?.foreignAuthorId &&
          !contributor?.authorName &&
          results.includes(result)
        )
          continue;
        const mapped = mapBookshelfBook(result, server.id, server);
        if (bookListingLanguageAllowed(mapped.languages, languages))
          byId.set(result.foreignBookId, mapped);
      }
      books = [...byId.values()];
    }
    const works = books.slice(offset, offset + limit);
    // One bounded search per audio catalog, never one request per visible title.
    if (server.serviceType !== 'audiobook' && works.length) {
      const siblings = servers.filter(
        (candidate) =>
          candidate.id !== server.id &&
          isReadarrBackend(candidate) &&
          candidate.serviceType === 'audiobook'
      );
      const matches = await Promise.all(
        siblings.map((sibling) =>
          getApi(sibling)
            .lookupBook(author.authorName)
            .catch(() => [])
        )
      );
      const audio = new Map(
        matches
          .flat()
          .filter((book) => book.foreignBookId?.includes(':'))
          .map((book) => [book.foreignBookId, book])
      );
      for (const work of works) {
        const foreignId = parseBookshelfBookId(work.id)?.foreignBookId;
        const sibling = foreignId ? audio.get(foreignId) : undefined;
        if (!sibling) continue;
        const metadata = audioMetadata(sibling);
        work.audiobookDuration ||= metadata.audiobookDuration;
        work.narrators ||= metadata.narrators;
      }
    }
    const links = (Array.isArray(author.links) ? author.links : [])
      .flatMap((link) => {
        if (
          typeof link?.url !== 'string' ||
          link.url.length > 2048 ||
          !URL.canParse(link.url)
        )
          return [];
        const url = new URL(link.url);
        if (url.protocol !== 'https:' || url.username || url.password)
          return [];
        return [
          {
            name:
              typeof link.name === 'string' && link.name.trim()
                ? link.name.trim().slice(0, 80)
                : url.hostname,
            url: url.href,
          },
        ];
      })
      .slice(0, 10);
    return {
      id,
      name: author.authorName,
      biography:
        typeof author.overview === 'string'
          ? author.overview.trim().slice(0, 20000) || undefined
          : undefined,
      links,
      posterPath:
        author.images?.find(
          (image) => image.coverType?.toLowerCase() === 'poster'
        )?.remoteUrl ?? author.remotePoster,
      works,
      pagination: {
        limit,
        offset,
        totalItems: books.length,
        ...(catalog?.partial ? { partial: true } : {}),
      },
    };
  } catch {
    return undefined;
  }
};

const getApi = (server: ReadarrSettings) =>
  new ReadarrAPI({
    apiKey: server.apiKey,
    url: ReadarrAPI.buildUrl(server, '/api/v1'),
    mediaType: server.serviceType === 'audiobook' ? 'audiobook' : 'ebook',
  });

export const searchBookshelfCatalogs = async (
  servers: ReadarrSettings[],
  term: string,
  serviceType?: 'ebook' | 'audiobook',
  options: { failOnAllUnavailable?: boolean } = {}
): Promise<BookResult[]> => {
  const matches = servers.filter(
    (server) =>
      isReadarrBackend(server) &&
      (!serviceType || readarrServiceSupportsFormat(server, serviceType))
  );
  const responses = await Promise.allSettled(
    matches.map(async (server) => {
      const books = await getApi(server).lookupBook(term);
      return books.map((book) => mapBookshelfBook(book, server.id, server));
    })
  );
  if (
    options.failOnAllUnavailable &&
    matches.length > 0 &&
    responses.every((response) => response.status === 'rejected')
  ) {
    throw new Error('Configured Bookshelf catalogs are unavailable.');
  }

  const deduped = new Map<string, BookResult>();
  for (const result of responses.flatMap((response) =>
    response.status === 'fulfilled' ? response.value : []
  )) {
    // Provider catalogs can return many editions of one work as separate
    // lookup rows. Keep one card per title and author; the detail page retains
    // the edition choices from the selected work.
    const normalize = (value: string | undefined) =>
      (value ?? '')
        .normalize('NFKD')
        .toLowerCase()
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
    const title = normalize(result.title);
    const author = normalize(result.author);
    const workId = hardcoverWorkId(result.id);
    const key = workId
      ? `hardcover:${workId}`
      : `${result.bookFormat ?? 'ebook'}:${
          author ? `${title}:${author}` : `${title}:${result.id}`
        }`;
    if (!deduped.has(key)) deduped.set(key, result);
  }
  return [...deduped.values()];
};

export const getBookshelfBookLibrary = async (
  servers: ReadarrSettings[],
  format: 'ebook' | 'audiobook' = 'audiobook',
  requireComplete = false
): Promise<BookResult[]> => {
  const audiobookServers = servers.filter(
    (server) =>
      server.backend !== 'lazylibrarian' &&
      server.backend !== 'bookorbit' &&
      readarrServiceSupportsFormat(server, format)
  );
  if (!audiobookServers.length) return [];

  const responses = await Promise.allSettled(
    audiobookServers.map(async (server) =>
      (await getApi(server).getBooks({ includeUnmonitored: false }))
        .filter((book) => {
          const fileCount =
            (format === 'ebook'
              ? book.statistics?.ebookFileCount
              : book.statistics?.audiobookFileCount) ??
            book.statistics?.bookFileCount;
          return !!book.foreignBookId && (fileCount == null || fileCount > 0);
        })
        .map((book) =>
          mapBookshelfBook(book, server.id, server, {
            libraryRecord: true,
            format,
          })
        )
    )
  );
  if (
    responses.every((response) => response.status === 'rejected') ||
    (requireComplete &&
      responses.some((response) => response.status === 'rejected'))
  ) {
    throw new Error('Configured audiobook catalogs are unavailable.');
  }

  const deduped = new Map<string, BookResult>();
  for (const book of responses.flatMap((response) =>
    response.status === 'fulfilled' ? response.value : []
  )) {
    deduped.set(book.id, book);
  }
  return [...deduped.values()];
};

export const getBookshelfAudiobookLibrary = (servers: ReadarrSettings[]) =>
  getBookshelfBookLibrary(servers, 'audiobook');

export const getBookshelfAudiobookLibraryPage = async (
  servers: ReadarrSettings[],
  offset: number,
  pageSize: number
): Promise<{ books: BookResult[]; totalCount: number }> => {
  const audiobookServers = servers.filter(
    (server) =>
      server.backend !== 'lazylibrarian' &&
      server.backend !== 'bookorbit' &&
      readarrServiceSupportsFormat(server, 'audiobook')
  );
  if (!audiobookServers.length) return { books: [], totalCount: 0 };

  const responses = await Promise.allSettled(
    audiobookServers.map(async (server) => {
      const page = await getApi(server).getBooksPage(offset, pageSize);
      return {
        books: page.books
          .filter((book) => book.foreignBookId)
          .map((book) =>
            mapBookshelfBook(book, server.id, server, {
              libraryRecord: true,
              format: 'audiobook',
            })
          ),
        totalCount: page.totalCount,
      };
    })
  );
  if (responses.every((response) => response.status === 'rejected')) {
    throw new Error('Configured audiobook catalogs are unavailable.');
  }

  const successfulResponses = responses.flatMap((response) =>
    response.status === 'fulfilled' ? [response.value] : []
  );
  const deduped = new Map<string, BookResult>();
  for (const { books } of successfulResponses) {
    for (const book of books) deduped.set(book.id, book);
  }

  return {
    books: [...deduped.values()],
    totalCount: successfulResponses.reduce(
      (total, response) => total + response.totalCount,
      0
    ),
  };
};

export const searchBookshelfNarrators = async (
  servers: ReadarrSettings[],
  narrator: string
): Promise<BookResult[]> => {
  const audiobookServers = servers.filter(
    (server) =>
      isReadarrBackend(server) &&
      readarrServiceSupportsFormat(server, 'audiobook')
  );
  if (!audiobookServers.length) return [];

  const responses = await Promise.allSettled(
    audiobookServers.map(async (server) => {
      const books = await getApi(server).getBooks();
      return books
        .filter((book) => book.foreignBookId)
        .map((book) =>
          mapBookshelfBook(book, server.id, server, { libraryRecord: true })
        )
        .filter(
          (book) =>
            book.narrators?.length &&
            matchesAllSearchTerms(book.narrators, narrator)
        );
    })
  );
  if (responses.every((response) => response.status === 'rejected')) {
    throw new Error('Configured audiobook catalogs are unavailable.');
  }

  const deduped = new Map<string, BookResult>();
  for (const response of responses) {
    if (response.status === 'fulfilled') {
      for (const book of response.value) deduped.set(book.id, book);
    }
  }
  return [...deduped.values()];
};

const hasEditionOverview = (result: ReadarrBookLookupResult): boolean =>
  ((result.editions ?? []) as { overview?: string }[]).some(
    (edition) => !!edition.overview
  );

type DescribedEdition = {
  overview?: string;
  publisher?: string;
  pageCount?: number;
  language?: string;
};

/**
 * Editions in the order a book page should describe them: the viewer's
 * languages first (English and the interface language when no languages are
 * set), then editions without a language, then translations. Saga, Volume Two
 * showed a French publisher because the catalog listed that edition first.
 */
export const orderEditionsByLanguage = <T extends { language?: string }>(
  editions: T[],
  languages: string[] = listingBookLanguages()
): T[] => {
  const preferred = languages.length ? languages : ['eng'];
  const rank = (edition: T) => {
    const language = normalizeBookLanguage(edition.language);
    if (!language) return preferred.length;
    const index = preferred.indexOf(language);
    return index === -1 ? preferred.length + 1 : index;
  };
  return editions
    .map((edition, index) => ({ edition, index }))
    .sort(
      (left, right) =>
        rank(left.edition) - rank(right.edition) || left.index - right.index
    )
    .map(({ edition }) => edition);
};

const describeEditions = (result: ReadarrBookLookupResult) => {
  const editions = orderEditionsByLanguage(
    (result.editions ?? []) as DescribedEdition[]
  );
  return {
    description: editions.map((edition) => edition.overview).find(Boolean),
    publisher: editions.map((edition) => edition.publisher).find(Boolean),
    numberOfPages: editions
      .map((edition) => edition.pageCount)
      .find(
        (value) => value !== undefined && Number.isFinite(value) && value > 0
      ),
  };
};

// An ebook and an audiobook catalog often hold the same provider work, and one
// of them can return it without a cover or blurb (an audiobook catalog's record
// of a book it has no audio edition art for, say). Borrow the missing art and
// blurb from another catalog's record of that exact work. Bare numeric ids are
// local to one server, so they are never matched across catalogs.
const getSiblingCatalogDetails = async (
  servers: ReadarrSettings[],
  server: ReadarrSettings,
  foreignBookId: string,
  audioOnly: boolean
) => {
  if (!foreignBookId.includes(':')) return undefined;
  const siblings = servers
    .filter(
      (candidate) =>
        candidate.id !== server.id &&
        isReadarrBackend(candidate) &&
        (!audioOnly || candidate.serviceType === 'audiobook')
    )
    .sort(
      (a, b) =>
        Number(b.serviceType === 'audiobook') -
        Number(a.serviceType === 'audiobook')
    );
  const found: Partial<BookDetails> = {};
  for (const sibling of siblings) {
    let result = getCachedBookEntry(
      makeBookshelfBookId(sibling.id, foreignBookId),
      sibling
    )?.book;
    if (!result || !hasEditionOverview(result)) {
      try {
        result =
          (await getApi(sibling).lookupBookByProviderIdentity(foreignBookId)) ??
          result;
      } catch {
        // Another catalog being down must not fail this book's page.
      }
    }
    // Cache entries are keyed by this exact id, and the identity lookup only
    // returns a record matching it, so either one is the same work.
    if (!result) continue;
    const mapped = mapBookshelfBook(result, sibling.id, sibling);
    const edition = describeEditions(result);
    found.posterPath ||= mapped.posterPath;
    found.description ||= edition.description;
    found.publisher ||= edition.publisher;
    found.numberOfPages ||= edition.numberOfPages;
    if (sibling.serviceType === 'audiobook') {
      found.audiobookDuration ||= mapped.audiobookDuration;
      found.narrators ||= mapped.narrators;
    }
    if (
      (audioOnly || (found.posterPath && found.description)) &&
      (sibling.serviceType !== 'audiobook' ||
        (found.audiobookDuration && found.narrators?.length))
    )
      break;
  }
  return found;
};

const getBookshelfBookDetailsUnbounded = async (
  servers: ReadarrSettings[],
  requestedId: string,
  lookupTitle?: string,
  options: { failOnUnavailable?: boolean } = {}
): Promise<BookDetails | undefined> => {
  const id = canonicalizeBookshelfBookId(requestedId);
  const parsed = parseBookshelfBookId(id);
  if (!parsed) return undefined;
  const server = servers.find(
    (candidate) =>
      candidate.id === parsed.serviceId && isReadarrBackend(candidate)
  );
  if (!server) return undefined;
  try {
    const api = getApi(server);
    const cached = getCachedBookEntry(id, server);
    let result: ReadarrBookLookupResult | undefined = cached?.book;
    // Library listings cache the server's book resource, and Chaptarr omits
    // editions (so every blurb) from those. Such a record cannot describe the
    // book: resolve it through the provider lookup instead, and keep the
    // cached record only if that finds nothing.
    const thinCachedBook =
      result &&
      (cached?.libraryRecord || /^\d+$/.test(parsed.foreignBookId)) &&
      !hasEditionOverview(result)
        ? result
        : undefined;
    if (!result || thinCachedBook) {
      let refreshed: ReadarrBookLookupResult | undefined;
      try {
        refreshed = await api.lookupBookByProviderIdentity(
          parsed.foreignBookId
        );
      } catch (error) {
        if (!thinCachedBook) throw error;
      }
      result = refreshed ?? thinCachedBook;
    }
    // A legacy title fallback is allowed only after an exact identity miss,
    // and its result still has to match the negotiated provider identity.
    if (!result && lookupTitle?.trim()) {
      const aliases = api.getKnownBookIdentityAliases(parsed.foreignBookId);
      result = (await api.lookupBook(lookupTitle)).find((candidate) =>
        aliases.includes(candidate.foreignBookId)
      );
    }
    if (!result) return undefined;
    if (result.foreignBookId !== parsed.foreignBookId) {
      result = { ...result, foreignBookId: parsed.foreignBookId };
    }
    const base = mapBookshelfBook(result, server.id, server);
    const details = { ...base, ...describeEditions(result) };
    const needsArt = !details.posterPath || !details.description;
    if (
      needsArt ||
      (server.serviceType !== 'audiobook' &&
        (!details.narrators?.length || !details.audiobookDuration))
    ) {
      const sibling = await getSiblingCatalogDetails(
        servers,
        server,
        parsed.foreignBookId,
        !needsArt
      );
      details.audiobookDuration ||= sibling?.audiobookDuration;
      details.narrators ||= sibling?.narrators;
      details.posterPath ||= sibling?.posterPath;
      details.description ||= sibling?.description;
      details.publisher ||= sibling?.publisher;
      details.numberOfPages ||= sibling?.numberOfPages;
    }
    return { ...details, onUserWatchlist: false };
  } catch (error) {
    if (options.failOnUnavailable) throw error;
    logger.warn('Bookshelf book details lookup failed.', {
      label: 'Bookshelf Catalog',
      bookId: id,
      serviceId: server.id,
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
};

export const getBookshelfBookDetails = (
  ...args: Parameters<typeof getBookshelfBookDetailsUnbounded>
): Promise<BookDetails | undefined> =>
  withBookLookupBudget(() => getBookshelfBookDetailsUnbounded(...args));
