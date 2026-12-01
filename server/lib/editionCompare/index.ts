import type { ChaptarrNarratorMatrix } from '@server/api/servarr/readarr';
import ReadarrAPI from '@server/api/servarr/readarr';
import { MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { bookLanguageAllowed } from '@server/lib/bookLanguagePolicy';
import { withBookLookupBudget } from '@server/lib/bookLookupBudget';
import { getExternalRuntimeConfig } from '@server/lib/externalRuntimeConfig';
import { titleSimilarity } from '@server/lib/resolve/match';
import type { ReadarrSettings } from '@server/lib/settings';
import { localEditionIdFrom } from '@server/utils/bookEdition';
import { parseBookshelfBookId } from '@server/utils/bookshelfCatalog';
import { readarrServiceSupportsFormat } from '@server/utils/readarrService';
import { hasExactEditionFiles } from './availability';
import {
  cardFromCatalog,
  cardFromLookup,
  type BookFormat,
  type EditionComparison,
  type LookupEdition,
} from './cards';

export * from './cards';

export interface LibraryBookService {
  server: ReadarrSettings;
  bookId: number;
  format: BookFormat;
  api: ReadarrAPI;
}

export const getLibraryBookService = async (
  mediaId: number,
  format: BookFormat
): Promise<LibraryBookService | undefined> => {
  const media = await getRepository(Media).findOne({
    where: { id: mediaId, mediaType: MediaType.BOOK },
  });
  if (!media) return undefined;
  const serviceId =
    format === 'audiobook' ? media.audiobookServiceId : media.serviceId;
  const bookId =
    format === 'audiobook'
      ? media.audiobookExternalServiceId
      : media.externalServiceId;
  if (
    serviceId === null ||
    serviceId === undefined ||
    bookId === null ||
    bookId === undefined
  ) {
    return undefined;
  }
  const servers = getExternalRuntimeConfig().readarr;
  const server = servers.find(
    (entry) =>
      entry.id === serviceId &&
      entry.backend !== 'bindery' &&
      entry.backend !== 'bookorbit' &&
      readarrServiceSupportsFormat(entry, format)
  );
  if (!server) return undefined;
  return {
    server,
    bookId,
    format,
    api: new ReadarrAPI({
      apiKey: server.apiKey,
      url: ReadarrAPI.buildUrl(server, '/api/v1'),
      mediaType: format,
    }),
  };
};

const compareLibraryEditions = async (
  api: ReadarrAPI,
  bookId: number,
  format: BookFormat,
  options: { linkedToMedia?: boolean } = {}
): Promise<EditionComparison | undefined> => {
  const catalog = await api.getEditionCatalog(bookId);
  if (catalog.length) {
    return {
      format,
      editions: catalog
        .filter((edition) => edition.isEbook === (format === 'ebook'))
        .map((edition) => cardFromCatalog(edition, format))
        // A companion-local edition (local:NNN, no provider id) can only be
        // dispatched through the book this media row is linked to. Found by
        // lookup alone, the request could not resolve it and failed after
        // approval, so it is shown but not offered.
        .map((card) =>
          !options.linkedToMedia && localEditionIdFrom(card.id) !== undefined
            ? { ...card, requestable: false }
            : card
        ),
      supportsAlongside: api.supportsWantedEditionVariants(),
      source: 'library',
    };
  }
  const [book, editions] = await Promise.all([
    api.getBookIfExists(bookId),
    api.getEditions(bookId),
  ]);
  if (editions.length)
    return {
      format,
      supportsAlongside: false,
      source: 'library',
      editions: (editions as LookupEdition[])
        .filter(
          (edition) =>
            edition.isEbook === undefined ||
            edition.isEbook === (format === 'ebook')
        )
        .map((edition) => ({
          ...cardFromLookup(edition, format),
          owned: hasExactEditionFiles(
            edition.foreignEditionId,
            [],
            editions,
            book?.statistics?.bookFileCount ?? 0
          ),
        })),
    };
  return undefined;
};

const compareBookEditionsUnfiltered = async (options: {
  mediaId?: number;
  bookId?: string;
  /** Configured destination used for edition lookup and exact ownership. */
  serverId?: number;
  author?: string;
  format: BookFormat;
  /** Lookup term (title or ISBN) for books not yet in the library. */
  term?: string;
  foreignBookId?: string;
  /** Expected title; a lookup result must match it closely. */
  title?: string;
}): Promise<EditionComparison> => {
  if (options.mediaId) {
    const service = await getLibraryBookService(
      options.mediaId,
      options.format
    );
    if (
      service &&
      (options.serverId === undefined || service.server.id === options.serverId)
    ) {
      const comparison = await compareLibraryEditions(
        service.api,
        service.bookId,
        options.format,
        { linkedToMedia: true }
      );
      if (comparison) return comparison;
    }
  }

  const identity = options.bookId
    ? parseBookshelfBookId(options.bookId)
    : undefined;
  const servers = getExternalRuntimeConfig().readarr;
  const wantedServer = options.serverId ?? identity?.serviceId;
  const candidates = servers.filter(
    (entry) =>
      entry.backend !== 'bindery' &&
      entry.backend !== 'bookorbit' &&
      (wantedServer === undefined || entry.id === wantedServer) &&
      readarrServiceSupportsFormat(entry, options.format)
  );
  const server =
    wantedServer === undefined
      ? (candidates.find((entry) => entry.isDefault) ?? candidates[0])
      : candidates[0];
  if (
    server &&
    options.term &&
    (options.title || identity || options.foreignBookId)
  ) {
    const api = new ReadarrAPI({
      apiKey: server.apiKey,
      url: ReadarrAPI.buildUrl(server, '/api/v1'),
      mediaType: options.format,
    });
    const foreignBookId = options.foreignBookId ?? identity?.foreignBookId;
    const exact = foreignBookId
      ? await api.lookupBookByProviderIdentity(foreignBookId)
      : undefined;
    const results = foreignBookId
      ? exact
        ? [exact]
        : []
      : await api.lookupBook(options.term);
    const matches = foreignBookId
      ? results.filter((entry) =>
          api
            .getKnownBookIdentityAliases(foreignBookId)
            .includes(entry.foreignBookId)
        )
      : results.filter(
          (entry) =>
            (!options.title ||
              titleSimilarity(options.title, entry.title) >= 0.95) &&
            (!options.author ||
              (entry.author?.authorName &&
                titleSimilarity(options.author, entry.author.authorName) >=
                  0.95))
        );
    const match = matches.length === 1 ? matches[0] : undefined;
    if (match?.id && match.id > 0) {
      const localBook = await api.getBookIfExists(match.id);
      // Chaptarr lookups qualify the work id (hc:427578) while the stored
      // book can keep the bare form (427578); both name the same work.
      if (
        localBook?.foreignBookId &&
        api
          .getKnownBookIdentityAliases(match.foreignBookId)
          .includes(localBook.foreignBookId)
      ) {
        const comparison = await compareLibraryEditions(
          api,
          match.id,
          options.format
        );
        if (comparison) return comparison;
      }
    }
    const editions = (match?.editions ?? []) as LookupEdition[];
    if (editions.length) {
      return {
        format: options.format,
        editions: editions
          .filter(
            (edition) =>
              !!edition.foreignEditionId &&
              (edition.isEbook === undefined ||
                edition.isEbook === (options.format === 'ebook'))
          )
          .map((edition) => cardFromLookup(edition, options.format)),
        supportsAlongside: api.supportsWantedEditionVariants(),
        source: 'lookup',
      };
    }
  }

  return {
    format: options.format,
    editions: [],
    supportsAlongside: false,
    source: 'none',
  };
};

export const compareBookEditions = async (
  options: Parameters<typeof compareBookEditionsUnfiltered>[0]
): Promise<EditionComparison> => {
  const comparison = await withBookLookupBudget(() =>
    compareBookEditionsUnfiltered(options)
  );
  return {
    ...comparison,
    editions: comparison.editions.map((edition) =>
      bookLanguageAllowed([edition.language])
        ? edition
        : { ...edition, requestable: false }
    ),
  };
};

export interface NarratorSeriesPlan {
  narrator: string;
  production: 'solo' | 'full-cast' | 'unknown';
  covered: number[];
  missing: number[];
  owned: number[];
  totalBooks: number;
  complete: boolean;
  /** Volumes only available in another performance. */
  otherPerformanceOnly: number[];
}

export const planSeriesWithNarrator = (
  matrix: ChaptarrNarratorMatrix
): NarratorSeriesPlan[] =>
  matrix.narrators
    .map((narrator) => {
      const missing = new Set(narrator.missingBookIds);
      const otherPerformanceOnly = matrix.books
        .filter(
          (book) =>
            missing.has(book.bookId) &&
            book.narrators.some((entry) => entry.name !== narrator.name)
        )
        .map((book) => book.bookId);
      return {
        narrator: narrator.name,
        production: narrator.production,
        covered: narrator.coveredBookIds,
        missing: narrator.missingBookIds,
        owned: narrator.ownedBookIds,
        totalBooks: matrix.totalBooks,
        complete: narrator.missingBookIds.length === 0,
        otherPerformanceOnly,
      };
    })
    .sort(
      (a, b) =>
        b.covered.length - a.covered.length ||
        a.narrator.localeCompare(b.narrator)
    );
