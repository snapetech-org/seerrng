import OpenLibraryAPI from '@server/api/openlibrary';
import ReadarrAPI from '@server/api/servarr/readarr';
import { MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { Watchlist } from '@server/entity/Watchlist';
import { hasAvailableBookFormat } from '@server/lib/bookAvailability';
import {
  bookLanguageAllowed,
  bookLanguageQuery,
} from '@server/lib/bookLanguagePolicy';
import {
  findBookMediaForBookResults,
  findBookMediaForSearchDocs,
  findBookMediaForWork,
} from '@server/lib/bookMediaMatcher';
import { findSeriesForBook } from '@server/lib/bookSeries';
import { normalizeOpenLibraryWorkId } from '@server/lib/externalIds';
import { upsertMediaSearchMetadata } from '@server/lib/mediaSearchMetadata';
import {
  createMusicReadCache,
  type MusicReadOptions,
} from '@server/lib/musicReadCache';
import { getSettings, type ReadarrSettings } from '@server/lib/settings';
import { isUserMediaCategoryEnabled } from '@server/lib/userMediaCategories';
import logger from '@server/logger';
import {
  mapOpenLibrarySearchDoc,
  mapOpenLibraryWork,
  type BookDetails,
  type BookSeriesReference,
} from '@server/models/Book';
import {
  canonicalizeBookshelfBookId,
  getBookshelfBookDetails,
  getBookshelfBookLibrary,
  getBookshelfLibraryBookSeries,
  parseBookshelfBookId,
  parseBookshelfSeriesId,
  searchBookshelfCatalogs,
} from '@server/utils/bookshelfCatalog';
import { filterEntityResponse } from '@server/utils/entityResponse';
import { isHttpNotFoundError } from '@server/utils/httpError';
import {
  parseOptionalPositiveInt,
  parsePositiveInt,
} from '@server/utils/pagination';
import { isReadarrBackend } from '@server/utils/readarrService';
import {
  parseBoundedString,
  parseOptionalBoundedString,
} from '@server/utils/validation';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';

const bookRoutes = Router();
const MAX_BOOK_SEARCH_QUERY_LENGTH = 256;
const MAX_OPENLIBRARY_WORK_ID_LENGTH = 128;
export const BOOK_RATE_LIMIT = {
  windowMs: 60 * 1000,
  limit: 30,
} as const;
const bookRateLimit = rateLimit({
  ...BOOK_RATE_LIMIT,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () =>
    process.env.NODE_ENV === 'test' || process.env.E2E_TESTS === 'true',
  keyGenerator: (req) => `user:${req.user?.id ?? 'anonymous'}`,
});

bookRoutes.use(bookRateLimit);

// The owned list reads the monitored ChaptarrNG library and matches it against
// the database. Lumen shares each format/user result and refreshes it in the
// background, so avoid repeatedly downloading unmonitored author-catalogue rows.
const bookLibraryReads = createMusicReadCache(50);
const BOOK_LIBRARY_READ: MusicReadOptions = {
  ttlMs: 5 * 60_000,
  revalidateMs: 5 * 60_000,
  maxStaleMs: 30 * 60_000,
  waitMs: 3_000,
};
export const resetBookLibraryCache = () => bookLibraryReads.reset();

bookRoutes.get('/library', async (req, res) => {
  const format = req.query.format;
  if (format !== 'ebook' && format !== 'audiobook' && format !== 'all')
    return res.status(400).json({ message: 'Invalid book format.' });
  const requestedFormats: ('ebook' | 'audiobook')[] =
    format === 'all' ? ['ebook', 'audiobook'] : [format];
  const formats = requestedFormats.filter((candidate) =>
    isUserMediaCategoryEnabled(req.user, candidate)
  );
  if (!formats.length)
    return res.status(403).json({ message: 'Media category is disabled.' });
  const page = parsePositiveInt(req.query.page, 1, 500);
  const pageSize = 50;
  try {
    // Reuse each format's cache for combined browsing. Resolve every permitted
    // source before returning a page so an outage cannot appear as a complete
    // (but silently partial) owned library.
    const available = (
      await Promise.all(
        formats.map((candidate) =>
          bookLibraryReads.read(
            `${candidate}:${req.user?.id ?? 'anonymous'}`,
            BOOK_LIBRARY_READ,
            () => listOwnedBooks(candidate, req.user)
          )
        )
      )
    ).flat();
    return res.json(
      filterEntityResponse(
        {
          page,
          totalPages: Math.max(1, Math.ceil(available.length / pageSize)),
          totalResults: available.length,
          results: available.slice((page - 1) * pageSize, page * pageSize),
        },
        req.user
      )
    );
  } catch (error) {
    logger.error('Failed to retrieve book library', {
      label: 'Books',
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    return res
      .status(503)
      .json({ message: 'Book library is unavailable. Please try again.' });
  }
});

const listOwnedBooks = async (
  format: 'ebook' | 'audiobook',
  user: Express.Request['user']
) => {
  const books = await getBookshelfBookLibrary(
    getSettings().readarr,
    format,
    true
  );
  const media = await findBookMediaForBookResults(books, user);
  // Several catalog records (editions, aliases, duplicate media rows) can
  // resolve to one owned manager record; list it once per format (#625).
  const listed = new Set<string>();
  const ownedKey = (info: Media): string => {
    const serviceId =
      format === 'audiobook' ? info.audiobookServiceId : info.serviceId;
    const externalId =
      format === 'audiobook'
        ? info.audiobookExternalServiceId
        : info.externalServiceId;
    return serviceId != null && externalId != null
      ? `record:${serviceId}:${externalId}`
      : `media:${info.id}`;
  };
  return books.flatMap((book) => {
    const info = media.get(book.id);
    if (!info || !hasAvailableBookFormat(info, format)) return [];
    const key = ownedKey(info);
    if (listed.has(key)) return [];
    listed.add(key);
    return [{ ...book, mediaInfo: info }];
  });
};

bookRoutes.get('/:id/series', async (req, res) => {
  const id = parseOpenLibraryWorkId(req.params.id);
  if ('error' in id || !/^OL[0-9]+W$/.test(id.value)) {
    return res.status(400).json({ message: 'Book ID is invalid.' });
  }
  try {
    return res.json(await findSeriesForBook(id.value, req.user));
  } catch {
    return res
      .status(503)
      .json({ message: 'Book series metadata is unavailable.' });
  }
});

const parseBookSearchQuery = (value: unknown) =>
  parseBoundedString(value, {
    fieldName: 'Query',
    maxLength: MAX_BOOK_SEARCH_QUERY_LENGTH,
  });

const parseOpenLibraryWorkId = (value: unknown) => {
  const parsed = parseBoundedString(value, {
    fieldName: 'Book ID',
    maxLength: MAX_OPENLIBRARY_WORK_ID_LENGTH,
  });
  if ('error' in parsed) {
    return parsed;
  }

  const normalized = normalizeOpenLibraryWorkId(parsed.value);
  return /^OL[1-9]\d*W$/.test(normalized)
    ? { value: normalized }
    : { error: 'Book ID is invalid.' };
};

export const mergeBookSeriesReferences = (
  ...seriesLists: (BookSeriesReference[] | undefined)[]
): BookSeriesReference[] => {
  const unique = new Map<string, BookSeriesReference>();
  for (const series of seriesLists.flatMap((entries) => entries ?? [])) {
    const bookshelfSeries = parseBookshelfSeriesId(series.id);
    const source = bookshelfSeries ? 'bookshelf' : series.id;
    const position = series.position?.trim() ?? '';
    const key = `${series.title
      .toLocaleLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()}:${source}:${position}`;
    const existing = unique.get(key);
    const hasAuthorId = bookshelfSeries?.authorId !== undefined;
    const existingHasAuthorId = existing
      ? parseBookshelfSeriesId(existing.id)?.authorId !== undefined
      : false;
    if (!existing || (hasAuthorId && !existingHasAuthorId)) {
      unique.set(key, series);
    }
  }
  return [...unique.values()];
};

const normalizeBookIdentity = (value: string) =>
  value
    .normalize('NFKD')
    .toLocaleLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');

const findMatchingOpenLibraryWorkId = async (
  api: OpenLibraryAPI,
  book: BookDetails
): Promise<string | undefined> => {
  const bookAuthor = book.author;
  if (!bookAuthor) return undefined;

  const quoted = (value: string) => value.replace(/["\\]/g, ' ').slice(0, 256);
  const matches = await api.searchBooks({
    query: `title:"${quoted(book.title)}" author:"${quoted(bookAuthor)}"`,
    limit: 20,
  });
  const candidates = matches.docs
    .filter(
      (candidate) =>
        normalizeBookIdentity(candidate.title) ===
          normalizeBookIdentity(book.title) &&
        candidate.author_name?.some(
          (author) =>
            normalizeBookIdentity(author) === normalizeBookIdentity(bookAuthor)
        )
    )
    .sort((left, right) => {
      const year = book.firstPublishYear;
      const leftYearMatch = year && left.first_publish_year === year ? 1 : 0;
      const rightYearMatch = year && right.first_publish_year === year ? 1 : 0;
      return (
        rightYearMatch - leftYearMatch ||
        (right.ratings_count ?? 0) - (left.ratings_count ?? 0)
      );
    });
  const workId = candidates[0]
    ? normalizeOpenLibraryWorkId(candidates[0].key)
    : undefined;
  return workId && /^OL\d+W$/.test(workId) ? workId : undefined;
};

const getBookCoverService = (
  media?: Media,
  format?: 'ebook' | 'audiobook'
):
  | { server: ReadarrSettings; bookId: number; format: 'ebook' | 'audiobook' }
  | undefined => {
  if (!media) {
    return undefined;
  }

  const settings = getSettings();
  const candidates =
    format === 'ebook'
      ? [
          {
            serviceId: media.serviceId,
            externalServiceId: media.externalServiceId,
            format: 'ebook' as const,
          },
        ]
      : format === 'audiobook'
        ? [
            {
              serviceId: media.audiobookServiceId,
              externalServiceId: media.audiobookExternalServiceId,
              format: 'audiobook' as const,
            },
          ]
        : [
            {
              serviceId: media.audiobookServiceId,
              externalServiceId: media.audiobookExternalServiceId,
              format: 'audiobook' as const,
            },
            {
              serviceId: media.serviceId,
              externalServiceId: media.externalServiceId,
              format: 'ebook' as const,
            },
          ];

  for (const candidate of candidates) {
    if (
      candidate.serviceId === null ||
      candidate.serviceId === undefined ||
      candidate.externalServiceId === null ||
      candidate.externalServiceId === undefined
    ) {
      continue;
    }

    const server = settings.readarr.find(
      (readarr) =>
        readarr.id === candidate.serviceId && isReadarrBackend(readarr)
    );

    if (server) {
      return {
        server,
        bookId: candidate.externalServiceId,
        format: candidate.format,
      };
    }
  }

  return undefined;
};

bookRoutes.get('/search', async (req, res, next) => {
  const parsedQuery = parseBookSearchQuery(req.query.query);
  const page = parsePositiveInt(req.query.page, 1, 500);

  if ('error' in parsedQuery) {
    return res.status(400).json({ status: 400, message: parsedQuery.error });
  }

  const query = parsedQuery.value;
  const settings = getSettings();

  try {
    const [openLibraryResponse, bookshelfResults] = await Promise.allSettled([
      new OpenLibraryAPI().searchBooks({
        query: [query, bookLanguageQuery()].filter(Boolean).join(' AND '),
        page,
        limit: 20,
      }),
      searchBookshelfCatalogs(settings.readarr, query),
    ]);
    const docs =
      openLibraryResponse.status === 'fulfilled'
        ? openLibraryResponse.value.docs
        : [];
    if (
      openLibraryResponse.status === 'rejected' &&
      (bookshelfResults.status !== 'fulfilled' ||
        !bookshelfResults.value.length)
    ) {
      throw openLibraryResponse.reason;
    }
    const mappedOpenLibrary = docs.map((doc) => mapOpenLibrarySearchDoc(doc));
    const mappedBookshelf =
      bookshelfResults.status === 'fulfilled' ? bookshelfResults.value : [];
    const deduped = new Map<string, (typeof mappedOpenLibrary)[number]>();
    for (const result of [...mappedOpenLibrary, ...mappedBookshelf]) {
      const key = result.isbn13
        ? `isbn:${result.isbn13}`
        : `${result.title.toLowerCase()}:${result.author?.toLowerCase() ?? ''}`;
      if (!deduped.has(key)) deduped.set(key, result);
    }
    const results = [...deduped.values()]
      .filter((book) => bookLanguageAllowed(book.languages))
      .slice(0, 40);
    const mediaByOpenLibraryId = await findBookMediaForSearchDocs(
      docs,
      req.user
    );
    const allMediaByBookId = await findBookMediaForBookResults(
      results,
      req.user
    );

    return res.status(200).json({
      page,
      totalPages: Math.max(
        Math.ceil(
          ((openLibraryResponse.status === 'fulfilled'
            ? openLibraryResponse.value.numFound
            : 0) +
            mappedBookshelf.length) /
            20
        ),
        1
      ),
      totalResults:
        (openLibraryResponse.status === 'fulfilled'
          ? openLibraryResponse.value.numFound
          : 0) + mappedBookshelf.length,
      results: results.map((result) =>
        result.provider === 'openlibrary'
          ? {
              ...result,
              mediaInfo: mediaByOpenLibraryId.get(
                normalizeOpenLibraryWorkId(result.id)
              ),
            }
          : { ...result, mediaInfo: allMediaByBookId.get(result.id) }
      ),
    });
  } catch (e) {
    logger.error('Failed to search books', {
      label: 'Book',
      errorMessage: e instanceof Error ? e.message : 'Unknown error',
      query,
    });
    return next({ status: 500, message: 'Unable to search books.' });
  }
});

bookRoutes.get('/:id', async (req, res, next) => {
  const bookshelfId = parseBookshelfBookId(
    canonicalizeBookshelfBookId(req.params.id)
  );
  if (bookshelfId) {
    const lookupTitle = parseOptionalBoundedString(req.query.lookupTitle, {
      fieldName: 'Lookup title',
      maxLength: 512,
    });
    if ('error' in lookupTitle) {
      return res.status(400).json({ status: 400, message: lookupTitle.error });
    }
    const settings = getSettings();
    const hasConfiguredServer = settings.readarr.some(
      (server) => server.id === bookshelfId.serviceId
    );
    if (
      !hasConfiguredServer ||
      !/^[A-Za-z0-9:._-]{1,128}$/.test(bookshelfId.foreignBookId)
    ) {
      return res.status(404).json({ status: 404, message: 'Book not found' });
    }
    let details;
    try {
      details = await getBookshelfBookDetails(
        settings.readarr,
        req.params.id,
        lookupTitle.value,
        { failOnUnavailable: true }
      );
    } catch {
      return res
        .status(503)
        .json({ message: 'Book library is unavailable. Please try again.' });
    }
    if (!details)
      return res.status(404).json({ status: 404, message: 'Book not found' });
    try {
      const mediaMap = await findBookMediaForBookResults([details], req.user);
      const media = mediaMap.get(details.id);
      const librarySeries = await getBookshelfLibraryBookSeries(
        getSettings().readarr,
        media
      );
      const series = mergeBookSeriesReferences(librarySeries, details.series);
      await upsertMediaSearchMetadata(undefined, {
        title: details.title,
        author: details.author,
        publisher: details.publisher,
        provider: 'Bookshelf catalog',
        externalIds: [details.id, details.isbn13].filter(Boolean).join(' '),
      });
      return res
        .status(200)
        .json(
          filterEntityResponse(
            { ...details, series, mediaInfo: media },
            req.user
          )
        );
    } catch (e) {
      return next(e);
    }
  }
  const parsedBookId = parseOpenLibraryWorkId(req.params.id);
  if ('error' in parsedBookId) {
    return res.status(404).json({ status: 404, message: 'Book not found' });
  }

  const bookId = parsedBookId.value;

  try {
    const openLibrary = new OpenLibraryAPI();
    const [work, editions, onUserWatchlist] = await Promise.all([
      openLibrary.getWork(bookId),
      openLibrary.getWorkEditions(bookId).catch(() => ({
        size: 0,
        entries: [],
      })),
      req.user
        ? getRepository(Watchlist).exists({
            where: {
              externalId: bookId,
              mediaType: MediaType.BOOK,
              requestedBy: { id: req.user.id },
            },
          })
        : false,
    ]);

    const media = await findBookMediaForWork(
      bookId,
      editions.entries,
      req.user
    );
    const authorId = work.authors?.[0]?.author.key.replace('/authors/', '');
    const author = authorId
      ? await openLibrary.getAuthor(authorId).catch(() => undefined)
      : undefined;
    const bookDetails = {
      ...mapOpenLibraryWork(
        work,
        media,
        editions.entries,
        onUserWatchlist,
        author?.name
      ),
      editionCount: editions.size,
    };

    const settings = getSettings();
    const [librarySeries, bookshelfSeriesResults] = await Promise.all([
      getBookshelfLibraryBookSeries(settings.readarr, media),
      bookDetails.isbn13
        ? searchBookshelfCatalogs(
            settings.readarr,
            `isbn:${bookDetails.isbn13}`
          )
        : Promise.resolve([]),
    ]);
    const matchingSeries = bookshelfSeriesResults
      .filter((result) =>
        result.isbnCandidates?.some(
          (candidate) => candidate.isbn === bookDetails.isbn13
        )
      )
      .flatMap((result) => result.series ?? []);
    const series = mergeBookSeriesReferences(librarySeries, matchingSeries);
    const bookDetailsWithSeries = series.length
      ? {
          ...bookDetails,
          series,
        }
      : bookDetails;

    await upsertMediaSearchMetadata(media?.id, {
      title: bookDetails.title,
      releaseDate: bookDetails.firstPublishYear?.toString(),
      genres: bookDetails.subjects?.join(', '),
      runtime: bookDetails.numberOfPages
        ? `${bookDetails.numberOfPages} pages`
        : undefined,
      author: bookDetails.author,
      publisher: bookDetails.publisher,
      format: 'Book Ebook Audiobook',
      provider: 'Open Library',
      externalIds: [bookDetails.id, bookDetails.editionId, bookDetails.isbn13]
        .filter(Boolean)
        .join(' '),
    });

    return res
      .status(200)
      .json(filterEntityResponse(bookDetailsWithSeries, req.user));
  } catch (e) {
    if (isHttpNotFoundError(e)) {
      return res.status(404).json({ status: 404, message: 'Book not found' });
    }
    logger.error('Failed to retrieve book details', {
      label: 'Book',
      errorMessage: e instanceof Error ? e.message : 'Unknown error',
      bookId,
    });
    return next({ status: 500, message: 'Unable to retrieve book details.' });
  }
});

bookRoutes.get('/:id/ratings', async (req, res) => {
  if (parseBookshelfBookId(canonicalizeBookshelfBookId(req.params.id))) {
    const lookupTitle = parseOptionalBoundedString(req.query.lookupTitle, {
      fieldName: 'Lookup title',
      maxLength: 512,
    });
    if ('error' in lookupTitle) {
      return res.status(400).json({ status: 400, message: lookupTitle.error });
    }

    const book = await getBookshelfBookDetails(
      getSettings().readarr,
      req.params.id,
      lookupTitle.value
    );
    if (!book) {
      return res.status(404).json({ status: 404, message: 'Book not found' });
    }

    const nativeRating = {
      average:
        book.ratingsAverage !== undefined &&
        Number.isFinite(book.ratingsAverage) &&
        book.ratingsAverage >= 0 &&
        book.ratingsAverage <= 5
          ? book.ratingsAverage
          : undefined,
      count: book.ratingsCount ?? 0,
      source: 'bookshelf' as const,
    };

    const isHardcoverBook =
      book.metadataSource?.name?.toLowerCase() === 'hardcover' ||
      canonicalizeBookshelfBookId(req.params.id).startsWith('hc-') ||
      canonicalizeBookshelfBookId(book.id).startsWith('hc-');
    if (
      isHardcoverBook &&
      nativeRating.average !== undefined &&
      nativeRating.count > 0
    ) {
      return res.status(200).json(nativeRating);
    }

    try {
      const openLibrary = new OpenLibraryAPI();
      const workId = await findMatchingOpenLibraryWorkId(openLibrary, book);
      if (!workId) return res.status(200).json(nativeRating);

      const rating = await openLibrary.getWorkRatings(workId);
      return res
        .status(200)
        .json(
          rating.average !== undefined && rating.count > 0
            ? { ...rating, source: 'openlibrary', workId }
            : { ...nativeRating, workId }
        );
    } catch (error) {
      logger.debug('Failed to match Bookshelf ratings to Open Library', {
        label: 'Book',
        bookId: req.params.id,
        errorMessage: error instanceof Error ? error.message : 'Unknown error',
      });
      return res.status(200).json(nativeRating);
    }
  }

  const parsedBookId = parseOpenLibraryWorkId(req.params.id);
  if ('error' in parsedBookId) {
    return res.status(404).json({ status: 404, message: 'Book not found' });
  }

  try {
    const ratings = await new OpenLibraryAPI().getWorkRatings(
      parsedBookId.value
    );
    return res.status(200).json({
      ...ratings,
      source: 'openlibrary',
      workId: parsedBookId.value,
    });
  } catch (error) {
    if (isHttpNotFoundError(error)) {
      return res.status(404).json({ status: 404, message: 'Book not found' });
    }
    logger.debug('Failed to retrieve book ratings', {
      label: 'Book',
      errorMessage: error instanceof Error ? error.message : 'Unknown error',
      bookId: parsedBookId.value,
    });
    return res.status(503).json({
      status: 503,
      message: 'Unable to retrieve book ratings.',
    });
  }
});

bookRoutes.get('/:id/cover', async (req, res) => {
  const parsedBookId = parseOpenLibraryWorkId(req.params.id);
  if ('error' in parsedBookId) {
    return res.status(404).send('Book cover not found');
  }

  const mediaId = parseOptionalPositiveInt(req.query.mediaId, 1_000_000_000);
  const format =
    req.query.format === 'ebook' || req.query.format === 'audiobook'
      ? req.query.format
      : undefined;

  if (!mediaId) {
    return res.status(404).send('Book cover not found');
  }

  const media = await getRepository(Media).findOne({
    where: { id: mediaId, mediaType: MediaType.BOOK },
  });
  const coverService = getBookCoverService(media ?? undefined, format);

  if (!coverService) {
    return res.status(404).send('Book cover not found');
  }

  try {
    const readarrApi = new ReadarrAPI({
      apiKey: coverService.server.apiKey,
      url: ReadarrAPI.buildUrl(coverService.server, '/api/v1'),
      mediaType: coverService.format,
    });
    const cover = await readarrApi.getBookCover(coverService.bookId);

    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Content-Type', cover.contentType);
    res.setHeader('Content-Length', cover.imageBuffer.length);
    return res.status(200).send(cover.imageBuffer);
  } catch (e) {
    logger.warn('Failed to retrieve Bookshelf cover fallback', {
      label: 'Book',
      bookId: normalizeOpenLibraryWorkId(parsedBookId.value),
      mediaId,
      format: coverService.format,
      errorMessage: e instanceof Error ? e.message : 'Unknown error',
    });
    return res.status(404).send('Book cover not found');
  }
});

export default bookRoutes;
