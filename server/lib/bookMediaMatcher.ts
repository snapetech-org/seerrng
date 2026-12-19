import type {
  OpenLibraryEdition,
  OpenLibrarySearchDoc,
} from '@server/api/openlibrary';
import { MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import MediaIdentifier, {
  MediaIdentifierProvider,
} from '@server/entity/MediaIdentifier';
import type { User } from '@server/entity/User';
import { projectBookFileObservations } from '@server/lib/bookFileObservations';
import { expandBookshelfBookIds } from '@server/lib/bookshelfIdentity';
import {
  isValidOpenLibraryResourceId,
  normalizeOpenLibraryEditionId,
  normalizeOpenLibraryWorkId,
} from '@server/lib/externalIds';
import { normalizeValidIsbn } from '@server/lib/isbn';
import { restrictMediaOperationalIdentifiersForUser } from '@server/lib/mediaResponse';
import { hydrateMediaSummaryRelations } from '@server/lib/mediaSummaryHydration';
import { parseBookshelfBookId } from '@server/utils/bookshelfCatalog';
import { Brackets, In } from 'typeorm';

type BookMediaLookupResult = {
  id: string;
  provider?: 'openlibrary' | 'bookshelf';
  isbn13?: string;
  isbnCandidates?: { isbn: string }[];
};

const MAX_IDENTIFIER_LOOKUPS = 200;
// Owned-library pages resolve every catalog record. Query them in bounded
// batches instead of silently dropping everything after the first batch.
const MAX_BOOK_RESULT_IDENTIFIER_LOOKUPS = 100_000;
const QUERY_BATCH_SIZE = 200;

const chunk = <T>(values: T[], size = QUERY_BATCH_SIZE): T[][] =>
  Array.from({ length: Math.ceil(values.length / size) }, (_, index) =>
    values.slice(index * size, (index + 1) * size)
  );
// Keep database work bounded even for a large owned catalogue.
const mapQueryBatches = async <T, R>(
  batches: T[][],
  query: (batch: T[]) => Promise<R[]>
): Promise<R[][]> => {
  const results: R[][] = [];
  for (const batch of batches) results.push(await query(batch));
  return results;
};
const MAX_ISBN_INPUT_LENGTH = 32;

type IdentifierLookup = {
  provider: MediaIdentifierProvider;
  value: string;
};

const getBookResultIdentifier = (
  book: BookMediaLookupResult
): IdentifierLookup | undefined => {
  const bookshelfId =
    book.provider === 'openlibrary' ? undefined : parseBookshelfBookId(book.id);

  if (book.provider === 'bookshelf') {
    return bookshelfId
      ? { provider: MediaIdentifierProvider.BOOKSHELF, value: book.id }
      : undefined;
  }

  if (bookshelfId) {
    return { provider: MediaIdentifierProvider.BOOKSHELF, value: book.id };
  }

  const workId = normalizeOpenLibraryWorkId(book.id);
  return isValidOpenLibraryResourceId(workId)
    ? { provider: MediaIdentifierProvider.OPENLIBRARY, value: workId }
    : undefined;
};

const getBookResultIsbns = (book: BookMediaLookupResult): string[] => {
  const candidates = [
    ...(book.isbn13 ? [book.isbn13] : []),
    ...(book.isbnCandidates ?? [])
      .slice(0, MAX_IDENTIFIER_LOOKUPS)
      .map((candidate) => candidate?.isbn),
  ].filter(
    (isbn): isbn is string =>
      typeof isbn === 'string' && isbn.length <= MAX_ISBN_INPUT_LENGTH
  );

  return [
    ...new Set(
      candidates
        .map((isbn) => normalizeValidIsbn(isbn))
        .filter((isbn): isbn is string => !!isbn)
    ),
  ];
};

const uniqIdentifierLookups = (
  lookups: IdentifierLookup[],
  limit = MAX_IDENTIFIER_LOOKUPS
): IdentifierLookup[] => {
  const seen = new Set<string>();
  const unique: IdentifierLookup[] = [];

  for (const lookup of lookups) {
    const key = `${lookup.provider}:${lookup.value}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    unique.push(lookup);

    if (unique.length >= limit) {
      break;
    }
  }

  return unique;
};

const getSearchDocIsbns = (doc: OpenLibrarySearchDoc): string[] => [
  ...new Set(
    (doc.isbn ?? [])
      .map((isbn) => normalizeValidIsbn(isbn))
      .filter((isbn): isbn is string => !!isbn)
  ),
];

const getEditionIsbns = (editions: OpenLibraryEdition[]): string[] => [
  ...new Set(
    editions
      .flatMap((edition) => [
        ...(edition.isbn_13 ?? []),
        ...(edition.isbn_10 ?? []),
      ])
      .map((isbn) => normalizeValidIsbn(isbn))
      .filter((isbn): isbn is string => !!isbn)
  ),
];

const findBookMediaByIdentifiers = async (
  lookups: IdentifierLookup[],
  user?: User,
  options: { includeIssues?: boolean; limit?: number } = {}
): Promise<Map<string, Media>> => {
  const uniqueLookups = uniqIdentifierLookups(lookups, options.limit);

  if (!uniqueLookups.length) {
    return new Map();
  }

  // Resolve identifiers separately from relation hydration. Joining up to 200
  // identifiers directly through requests, watchlists, issues, and comments
  // multiplies all of those relation counts into one potentially enormous
  // intermediate result set.
  const identifiers = (
    await mapQueryBatches(chunk(uniqueLookups), (batch) => {
      const groupedLookups = batch.reduce((acc, lookup) => {
        const values = acc.get(lookup.provider) ?? [];
        values.push(lookup.value);
        acc.set(lookup.provider, values);
        return acc;
      }, new Map<MediaIdentifierProvider, string[]>());

      return getRepository(MediaIdentifier)
        .createQueryBuilder('identifier')
        .innerJoin('identifier.media', 'media')
        .select('identifier.provider', 'provider')
        .addSelect('identifier.value', 'value')
        .addSelect('media.id', 'mediaId')
        .where(
          new Brackets((query) => {
            [...groupedLookups.entries()].forEach(
              ([provider, values], index) => {
                query.orWhere(
                  `(identifier.provider = :provider${index} AND identifier.value IN (:...values${index}))`,
                  {
                    [`provider${index}`]: provider,
                    [`values${index}`]: values,
                  }
                );
              }
            );
          })
        )
        .getRawMany<{
          provider: MediaIdentifierProvider;
          value: string;
          mediaId: number | string;
        }>();
    })
  ).flat();

  const mediaIds = [
    ...new Set(
      identifiers
        .map(({ mediaId }) => Number(mediaId))
        .filter((id) => Number.isSafeInteger(id) && id > 0)
    ),
  ];
  const media = (
    await mapQueryBatches(chunk(mediaIds), (ids) =>
      getRepository(Media).find({
        where: { id: In(ids), mediaType: MediaType.BOOK },
        relations: {
          ...(options.includeIssues
            ? {
                issues: {
                  createdBy: true,
                  modifiedBy: true,
                  comments: {
                    user: true,
                  },
                },
              }
            : {}),
        },
        // Separate relation queries prevent issues and comments from forming a
        // cartesian product for the same media row.
        relationLoadStrategy: 'query',
      })
    )
  ).flat();
  for (const batch of chunk(media))
    await hydrateMediaSummaryRelations(batch, user);
  const mediaById = await projectBookFileObservations(media);
  // File-observation projection can graft manager-only identifiers from a
  // linked row. Download statuses were already tokenized during hydration.
  for (const projectedMedia of mediaById.values())
    restrictMediaOperationalIdentifiersForUser(projectedMedia, user);

  const mediaByIdentifier = new Map<string, Media>();

  identifiers
    .map((identifier) => ({
      identifier,
      media: mediaById.get(Number(identifier.mediaId)),
    }))
    .filter(
      (
        entry
      ): entry is { identifier: (typeof identifiers)[number]; media: Media } =>
        !!entry.media
    )
    .forEach((identifier) => {
      mediaByIdentifier.set(
        `${identifier.identifier.provider}:${identifier.identifier.value}`,
        identifier.media
      );
    });

  return mediaByIdentifier;
};

export const findBookMediaByOpenLibraryIds = async (
  ids: string[],
  user?: User
): Promise<Map<string, Media>> => {
  const normalizedIds = ids.map(normalizeOpenLibraryWorkId);
  const mediaByIdentifier = await findBookMediaByIdentifiers(
    normalizedIds.map((value) => ({
      provider: MediaIdentifierProvider.OPENLIBRARY,
      value,
    })),
    user
  );

  return new Map(
    normalizedIds.flatMap((value) => {
      const media = mediaByIdentifier.get(
        `${MediaIdentifierProvider.OPENLIBRARY}:${value}`
      );
      return media ? [[value, media] as const] : [];
    })
  );
};

/**
 * Finds locally tracked Bookshelf records by their server-scoped provider ID.
 * This deliberately does not fall back to ISBNs: a series catalog's exact
 * Hardcover identity must not be replaced by a different edition or work.
 */
export const findBookMediaByBookshelfIds = async (
  ids: string[],
  user?: User
): Promise<Map<string, Media>> => {
  const uniqueIds = [
    ...new Set(ids.filter((id) => !!parseBookshelfBookId(id))),
  ];
  if (!uniqueIds.length) return new Map();

  const aliasesById = await expandBookshelfBookIds(uniqueIds);
  const lookups = [...uniqueIds, ...[...aliasesById.values()].flat()].map(
    (value) => ({
      provider: MediaIdentifierProvider.BOOKSHELF,
      value,
    })
  );
  const mediaByIdentifier = await findBookMediaByIdentifiers(lookups, user, {
    limit: MAX_BOOK_RESULT_IDENTIFIER_LOOKUPS,
  });

  return new Map(
    uniqueIds.flatMap((value) => {
      const media =
        mediaByIdentifier.get(
          `${MediaIdentifierProvider.BOOKSHELF}:${value}`
        ) ??
        (aliasesById.get(value) ?? [])
          .map((alias) =>
            mediaByIdentifier.get(
              `${MediaIdentifierProvider.BOOKSHELF}:${alias}`
            )
          )
          .find((matchedMedia): matchedMedia is Media => !!matchedMedia);
      return media ? [[value, media] as const] : [];
    })
  );
};

export const findBookMediaForSearchDocs = async (
  docs: OpenLibrarySearchDoc[],
  user?: User
): Promise<Map<string, Media>> => {
  const workLookups = docs.flatMap((doc) =>
    doc.key
      ? [
          {
            provider: MediaIdentifierProvider.OPENLIBRARY,
            value: normalizeOpenLibraryWorkId(doc.key),
          },
        ]
      : []
  );
  const isbnLookups = docs.flatMap((doc) =>
    getSearchDocIsbns(doc).map((isbn) => ({
      provider: MediaIdentifierProvider.ISBN,
      value: isbn,
    }))
  );
  // Every work's own id first: a popular work's long edition ISBN list must
  // not crowd the later works out of the lookup budget.
  const mediaByIdentifier = await findBookMediaByIdentifiers(
    [...workLookups, ...isbnLookups],
    user
  );
  const mediaByWorkId = new Map<string, Media>();

  docs.forEach((doc) => {
    const workId = doc.key ? normalizeOpenLibraryWorkId(doc.key) : undefined;
    const media =
      (workId
        ? mediaByIdentifier.get(
            `${MediaIdentifierProvider.OPENLIBRARY}:${workId}`
          )
        : undefined) ??
      getSearchDocIsbns(doc)
        .map((isbn) =>
          mediaByIdentifier.get(`${MediaIdentifierProvider.ISBN}:${isbn}`)
        )
        .find((matchedMedia): matchedMedia is Media => !!matchedMedia);

    if (workId && media) {
      mediaByWorkId.set(workId, media);
    }
  });

  return mediaByWorkId;
};

export const findBookMediaForBookResults = async (
  books: BookMediaLookupResult[],
  user?: User
): Promise<Map<string, Media>> => {
  const lookups = books.flatMap((book) => {
    const identifier = getBookResultIdentifier(book);
    if (!identifier) {
      return [];
    }

    return [identifier];
  });
  const isbnLookups = books.flatMap((book) =>
    getBookResultIdentifier(book)
      ? getBookResultIsbns(book).map((isbn) => ({
          provider: MediaIdentifierProvider.ISBN,
          value: isbn,
        }))
      : []
  );
  // A ChaptarrNG work can be stored under its bare or its qualified catalog
  // id (rows minted before library ids were qualified); match either.
  const aliasesByBookId = await expandBookshelfBookIds(
    lookups.flatMap((lookup) =>
      lookup.provider === MediaIdentifierProvider.BOOKSHELF
        ? [lookup.value]
        : []
    )
  );
  const aliasLookups = [...aliasesByBookId.values()].flatMap((aliases) =>
    aliases.map((value) => ({
      provider: MediaIdentifierProvider.BOOKSHELF,
      value,
    }))
  );
  // Exact catalog identities first, so ISBN fallbacks can never crowd a book's
  // own identity out of the lookup budget.
  const mediaByIdentifier = await findBookMediaByIdentifiers(
    [...lookups, ...aliasLookups, ...isbnLookups],
    user,
    { limit: MAX_BOOK_RESULT_IDENTIFIER_LOOKUPS }
  );
  const mediaByBookId = new Map<string, Media>();

  books.forEach((book) => {
    const identifier = getBookResultIdentifier(book);
    if (!identifier) {
      return;
    }

    const media =
      mediaByIdentifier.get(`${identifier.provider}:${identifier.value}`) ??
      (aliasesByBookId.get(identifier.value) ?? [])
        .map((alias) =>
          mediaByIdentifier.get(`${MediaIdentifierProvider.BOOKSHELF}:${alias}`)
        )
        .find((matchedMedia): matchedMedia is Media => !!matchedMedia) ??
      getBookResultIsbns(book)
        .map((isbn) =>
          mediaByIdentifier.get(`${MediaIdentifierProvider.ISBN}:${isbn}`)
        )
        .find((matchedMedia): matchedMedia is Media => !!matchedMedia);

    if (media) {
      mediaByBookId.set(identifier.value, media);
    }
  });

  return mediaByBookId;
};

export const findBookMediaForWork = async (
  workId: string,
  editions: OpenLibraryEdition[],
  user?: User
): Promise<Media | undefined> => {
  const editionLookups = editions
    .map((edition) =>
      edition.key ? normalizeOpenLibraryEditionId(edition.key) : undefined
    )
    .filter((editionId): editionId is string => !!editionId)
    .map((editionId) => ({
      provider: MediaIdentifierProvider.OPENLIBRARY_EDITION,
      value: editionId,
    }));
  const isbnLookups = getEditionIsbns(editions).map((isbn) => ({
    provider: MediaIdentifierProvider.ISBN,
    value: isbn,
  }));
  const mediaByIdentifier = await findBookMediaByIdentifiers(
    [
      { provider: MediaIdentifierProvider.OPENLIBRARY, value: workId },
      ...editionLookups,
      ...isbnLookups,
    ],
    user,
    { includeIssues: true }
  );

  return (
    mediaByIdentifier.get(`${MediaIdentifierProvider.OPENLIBRARY}:${workId}`) ??
    editionLookups
      .map((lookup) =>
        mediaByIdentifier.get(`${lookup.provider}:${lookup.value}`)
      )
      .find((media): media is Media => !!media) ??
    isbnLookups
      .map((lookup) =>
        mediaByIdentifier.get(`${lookup.provider}:${lookup.value}`)
      )
      .find((media): media is Media => !!media)
  );
};
