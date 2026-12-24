import BinderyAPI, { type BinderyBook } from '@server/api/bindery';
import BookOrbitAPI, { type BookOrbitLibraryBook } from '@server/api/bookorbit';
import LazyLibrarianAPI, {
  hasLazyBookFile,
  type LazyBook,
} from '@server/api/lazylibrarian';
import type { ReadarrBook } from '@server/api/servarr/readarr';
import ReadarrAPI from '@server/api/servarr/readarr';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { getRepository } from '@server/datasource';
import BookRequestSearch from '@server/entity/BookRequestSearch';
import Media from '@server/entity/Media';
import { MediaIdentifierProvider } from '@server/entity/MediaIdentifier';
import {
  MediaRequest,
  getRequestMutationAdmissionKey,
  runWithRequestAdmission,
} from '@server/entity/MediaRequest';
import {
  getBookAvailabilityStatus,
  isBookRequestFileAvailable,
  recordBookFileAvailability,
} from '@server/lib/bookAvailability';
import { resolveOpenLibraryIdentifiersForReadarrBook } from '@server/lib/bookIdentifierResolver';
import { hasRequestedEditionFiles } from '@server/lib/editionCompare/availability';
import {
  normalizeExternalBookId,
  normalizeValidAsin,
} from '@server/lib/externalIds';
import { getExternalRuntimeConfig } from '@server/lib/externalRuntimeConfig';
import { normalizeIsbn, normalizeValidIsbn } from '@server/lib/isbn';
import { runMediaEntityMutation } from '@server/lib/mediaMutation';
import type {
  ProcessOptions,
  RunnableScanner,
  StatusBase,
} from '@server/lib/scanners/baseScanner';
import BaseScanner from '@server/lib/scanners/baseScanner';
import { forEachMediaCleanupBatch } from '@server/lib/scanners/mediaCleanupBatches';
import {
  ServarrServiceAuthorityChangedError,
  runWithServarrServiceSnapshot,
  runWithServarrServiceSnapshots,
} from '@server/lib/serviceAdmission';
import type { ReadarrSettings } from '@server/lib/settings';
import { isProviderBookEdition } from '@server/utils/bookEdition';
import {
  makeBookshelfBookId,
  parseBookshelfBookId,
} from '@server/utils/bookshelfCatalog';
import { getHttpErrorDetails } from '@server/utils/httpError';
import {
  getReadarrServiceFormats,
  isReadarrBackend,
  type BookServiceFormat,
} from '@server/utils/readarrService';
import { uniqWith } from 'lodash';
import { Between, In } from 'typeorm';

type SyncStatus = StatusBase & {
  currentServer: ReadarrSettings;
  servers: ReadarrSettings[];
};

type LazyScanBook = LazyBook & { format: BookServiceFormat };
type BinderyScanBook = BinderyBook & { binderyFormat: BookServiceFormat };
type BookOrbitScanBook = BookOrbitLibraryBook & {
  bookorbitFormat: BookServiceFormat;
};

const normalizeReadarrIsbn = (isbn?: string): string | undefined =>
  normalizeValidIsbn(isbn) ?? normalizeIsbn(isbn);

const getBookIdentifierKey = (
  provider: MediaIdentifierProvider,
  value: string
): string => `${provider}:${normalizeExternalBookId(value, provider)}`;

const getObservedReadarrFileCount = (
  book: ReadarrBook,
  serviceType: BookServiceFormat
): number | undefined => {
  const count =
    (serviceType === 'audiobook'
      ? book.statistics?.audiobookFileCount
      : book.statistics?.ebookFileCount) ?? book.statistics?.bookFileCount;
  return typeof count === 'number' && Number.isFinite(count) && count >= 0
    ? count
    : undefined;
};

// Service links name one record on one server; a scan that observed that
// record owns its file evidence even when the row's identity is scoped elsewhere.
const getServiceRecordKey = (
  serviceId: number,
  format: BookServiceFormat,
  externalServiceId: number | string
): string => `${serviceId}:${format}:record:${externalServiceId}`;

const getLinkedServiceRecordKey = (
  media: Media,
  format: BookServiceFormat
): string | undefined => {
  const serviceId =
    format === 'audiobook' ? media.audiobookServiceId : media.serviceId;
  const externalServiceId =
    format === 'audiobook'
      ? (media.audiobookExternalServiceId ?? media.audiobookExternalServiceSlug)
      : (media.externalServiceId ?? media.externalServiceSlug);
  return serviceId != null && externalServiceId != null
    ? getServiceRecordKey(serviceId, format, externalServiceId)
    : undefined;
};

const SQLITE_BUSY_RETRY_ATTEMPTS = 3;
const SQLITE_BUSY_RETRY_DELAY_MS = 750;

const isSqliteBusyError = (error: unknown): boolean =>
  error instanceof Error &&
  (error.message.includes('SQLITE_BUSY') ||
    error.message.includes('database is locked'));

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

class ReadarrScanner
  extends BaseScanner<
    LazyScanBook | ReadarrBook | BinderyScanBook | BookOrbitScanBook
  >
  implements RunnableScanner<SyncStatus>
{
  private servers: ReadarrSettings[];
  private currentServer: ReadarrSettings;
  private readarrApi: ReadarrAPI;
  private binderyPrimaryProvider?: string;
  private scannedIdentifierKeys: Set<string> = new Set();
  private scannedFormatKeys = new Set<string>();
  // Records of one format that share a work identity (duplicate Chaptarr
  // books) pool their file evidence: the record with the most files wins.
  private readarrWorkFileRecords = new Map<string, ReadarrBook>();
  private readarrInventoryRecordKeys = new Set<string>();
  private scanItemsComplete = true;
  private didScan = false;

  constructor() {
    super('Bookshelf Scan', { bundleSize: 10 });
  }

  public status(): SyncStatus {
    return {
      running: this.running,
      progress: this.progress,
      total: this.items.length,
      currentServer: this.currentServer,
      servers: this.servers,
    };
  }

  public async run(): Promise<void> {
    const settings = getExternalRuntimeConfig();
    const sessionId = this.startRun();
    if (!sessionId) {
      return;
    }
    this.scannedIdentifierKeys.clear();
    this.scannedFormatKeys.clear();
    this.readarrInventoryRecordKeys.clear();
    this.didScan = false;
    this.scanItemsComplete = true;

    try {
      const requestedRecordKeys = new Set<string>();
      const requests = await getRepository(MediaRequest).find({
        where: {
          type: MediaType.BOOK,
          status: In([
            MediaRequestStatus.PENDING,
            MediaRequestStatus.APPROVED,
            MediaRequestStatus.COMPLETED,
          ]),
        },
        relations: { media: true },
      });
      for (const request of requests) {
        for (const format of ['ebook', 'audiobook'] as const) {
          if (
            request.bookFormat !== 'both' &&
            (request.bookFormat ?? 'ebook') !== format
          )
            continue;
          const linked = getLinkedServiceRecordKey(request.media, format);
          if (linked) requestedRecordKeys.add(linked);
        }
        for (const target of request.serviceTargets ?? []) {
          if (
            target.serviceType === 'readarr' &&
            (target.format === 'ebook' || target.format === 'audiobook') &&
            target.externalServiceId != null
          ) {
            requestedRecordKeys.add(
              getServiceRecordKey(
                target.serverId,
                target.format,
                target.externalServiceId
              )
            );
          }
        }
      }
      this.servers = uniqWith(
        structuredClone(settings.readarr),
        (readarrA, readarrB) =>
          readarrA.hostname === readarrB.hostname &&
          readarrA.port === readarrB.port &&
          readarrA.baseUrl === readarrB.baseUrl &&
          (readarrA.serviceType ?? 'ebook') ===
            (readarrB.serviceType ?? 'ebook')
      );

      for (const server of this.servers) {
        this.currentServer = server;
        if (server.syncEnabled) {
          this.log(
            `Beginning to process Bookshelf server: ${server.name}`,
            'info'
          );

          this.items = await runWithServarrServiceSnapshot(
            'readarr',
            server,
            async (current) => {
              if (current.backend === 'lazylibrarian') {
                const library =
                  await LazyLibrarianAPI.forBooks(current).getBooks();
                return library.flatMap((book) =>
                  getReadarrServiceFormats(current)
                    .filter((format) => hasLazyBookFile(book[format]))
                    .map((format) => ({ ...book, format }))
                );
              }
              if (current.backend === 'bindery') {
                const bindery = new BinderyAPI(current);
                this.binderyPrimaryProvider =
                  await bindery.getPrimaryMetadataProvider();
                const formats = getReadarrServiceFormats(current);
                const books = await Promise.all(
                  formats.map(async (format) =>
                    (await bindery.getImportedBooks(format)).map((book) => ({
                      ...book,
                      binderyFormat: format,
                    }))
                  )
                );
                return books.flat();
              }
              if (current.backend === 'bookorbit') {
                const bookorbit = new BookOrbitAPI(current);
                const books = await Promise.all(
                  getReadarrServiceFormats(current).map(async (format) =>
                    (await bookorbit.getImportedBooks(format)).map((book) => ({
                      ...book,
                      bookorbitFormat: format,
                    }))
                  )
                );
                return books.flat();
              }

              this.readarrApi = new ReadarrAPI({
                apiKey: current.apiKey,
                url: ReadarrAPI.buildUrl(current, '/api/v1'),
                mediaType:
                  current.serviceType === 'audiobook' ? 'audiobook' : 'ebook',
              });
              const books = await this.readarrApi.getBooks();
              const format = this.getReadarrServiceType();
              // Chaptarr includes an author's entire catalog. Keep its local
              // inventory for absence checks, but enrich only tracked titles or
              // actual files. Unknown file counts stay conservative.
              for (const book of books) {
                this.readarrInventoryRecordKeys.add(
                  getServiceRecordKey(current.id, format, book.id)
                );
              }
              return books.filter((book) => {
                const fileCount = getObservedReadarrFileCount(book, format);
                return (
                  book.monitored ||
                  fileCount === undefined ||
                  fileCount > 0 ||
                  requestedRecordKeys.has(
                    getServiceRecordKey(current.id, format, book.id)
                  )
                );
              });
            }
          );
          this.didScan = true;
          this.log(
            'Selected tracked and file-backed Bookshelf books.',
            'info',
            {
              selectedBooks: this.items.length,
              inventoryRecords: this.readarrInventoryRecordKeys.size,
            }
          );
          this.indexReadarrWorkFileRecords();
          await this.loop(
            async (book) =>
              this.currentServer.backend === 'lazylibrarian'
                ? this.processLazyBook(book as LazyScanBook)
                : this.currentServer.backend === 'bindery'
                  ? this.processBinderyBook(book as BinderyScanBook)
                  : this.currentServer.backend === 'bookorbit'
                    ? this.processBookOrbitBook(book as BookOrbitScanBook)
                    : this.processReadarrBook(book as ReadarrBook),
            { sessionId }
          );
          if (isReadarrBackend(this.currentServer))
            await this.completeVerifiedEditionRequests();
        } else {
          this.log(
            `Sync not enabled. Skipping Bookshelf server: ${server.name}`
          );
        }
      }

      if (
        !this.scanItemsComplete ||
        !this.servers.every((server) => server.syncEnabled)
      ) {
        this.didScan = false;
      }

      await this.cleanupOrphanedBooks();
      this.log('Bookshelf scan complete', 'info');
    } catch (e) {
      this.log('Scan interrupted', 'error', {
        ...getHttpErrorDetails(e),
        errorStack: e instanceof Error ? e.stack : undefined,
      });
    } finally {
      this.endRun(sessionId);
    }
  }

  private getReadarrServiceType(): BookServiceFormat {
    return this.currentServer.serviceType === 'audiobook'
      ? 'audiobook'
      : 'ebook';
  }

  /**
   * Every spelling of the book's provider id on this server, the facade's
   * bare spelling first: when a bare-id row and a qualified-id row both
   * exist, the older bare row (the one requests were made against) stays the
   * scanned record's primary match, as it was before ids were qualified.
   */
  private getReadarrProviderIdAliases(book: ReadarrBook): string[] {
    const foreignBookId = book.foreignBookId?.trim();
    if (!foreignBookId) return [];
    const aliases = this.readarrApi.getKnownBookIdentityAliases(foreignBookId);
    return [
      ...aliases.filter((id) => /^\d+$/.test(id)),
      ...aliases.filter((id) => !/^\d+$/.test(id)),
    ];
  }

  private getReadarrWorkKey(book: ReadarrBook): string | undefined {
    const foreignBookId = book.foreignBookId?.trim();
    if (!foreignBookId) return undefined;
    // Every spelling of one work (hc:N, hardcover:N, bare N) yields the same
    // alias set, so its smallest member is a stable group key. Opaque provider
    // IDs can be case-sensitive; only the negotiated adapter defines aliases.
    return this.readarrApi.getKnownBookIdentityAliases(foreignBookId).sort()[0];
  }

  private indexReadarrWorkFileRecords(): void {
    this.readarrWorkFileRecords.clear();
    if (
      this.currentServer.backend === 'bindery' ||
      this.currentServer.backend === 'bookorbit' ||
      this.currentServer.backend === 'lazylibrarian'
    )
      return;
    const serviceType = this.getReadarrServiceType();
    for (const book of this.items as ReadarrBook[]) {
      const key = this.getReadarrWorkKey(book);
      const count = getObservedReadarrFileCount(book, serviceType) ?? 0;
      if (!key || count <= 0) continue;
      const current = this.readarrWorkFileRecords.get(key);
      if (
        !current ||
        count > (getObservedReadarrFileCount(current, serviceType) ?? 0)
      ) {
        this.readarrWorkFileRecords.set(key, book);
      }
    }
  }

  /**
   * An exact-edition request is only completed when its search operation sees
   * the edition arrive. A file imported any other way (a manual import, an
   * import retried after the operation ended, a server restart in between)
   * left the request target "processing" forever, so the request stayed at
   * "Adding to library" with the book on disk. Complete those targets from the
   * same exact-edition evidence the search uses.
   */
  private async completeVerifiedEditionRequests(): Promise<void> {
    const format = this.getReadarrServiceType();
    const serverId = this.currentServer.id;
    const repository = getRepository(MediaRequest);
    const statuses = [
      MediaRequestStatus.APPROVED,
      MediaRequestStatus.COMPLETED,
    ];
    const books = new Map(
      (this.items as ReadarrBook[]).map((book) => [book.id, book])
    );
    const highWatermark =
      (
        await repository.findOne({
          where: { type: MediaType.BOOK, status: In(statuses) },
          order: { id: 'DESC' },
          select: { id: true },
        })
      )?.id ?? 0;
    let cursor = 0;
    while (this.running && cursor < highWatermark) {
      const requests = await repository.find({
        where: {
          type: MediaType.BOOK,
          status: In(statuses),
          id: Between(cursor + 1, highWatermark),
        },
        relations: { media: { identifiers: true } },
        order: { id: 'ASC' },
        take: 100,
      });
      if (!requests.length) break;
      cursor = requests[requests.length - 1].id;
      for (const candidate of requests) {
        if (!this.running) return;
        if (!isProviderBookEdition(candidate.preferredEditionId)) continue;
        const targetFor = (request: MediaRequest, bookId?: number) =>
          statuses.includes(request.status) &&
          (request.bookFormat === format ||
            request.bookFormat === 'both' ||
            (!request.bookFormat && format === 'ebook')) &&
          ![MediaStatus.BLOCKLISTED, MediaStatus.DELETED].includes(
            request.media.status
          )
            ? request.serviceTargets?.find(
                (item) =>
                  item.serviceType === 'readarr' &&
                  item.format === format &&
                  item.serverId === serverId &&
                  (bookId == null || item.externalServiceId === bookId) &&
                  (item.status === MediaStatus.PENDING ||
                    item.status === MediaStatus.PROCESSING)
              )
            : undefined;
        const target = targetFor(candidate);
        const book =
          target?.externalServiceId != null
            ? books.get(target.externalServiceId)
            : undefined;
        if (!target || !book || !getObservedReadarrFileCount(book, format))
          continue;
        const matchesWork = (request: MediaRequest, slug?: string | null) => {
          const aliases = new Set(
            this.readarrApi.getKnownBookIdentityAliases(
              book.foreignBookId ?? ''
            )
          );
          if (slug && aliases.has(slug)) return true;
          return (
            request.media.identifiers?.some((identifier) => {
              if (identifier.provider === MediaIdentifierProvider.READARR)
                return aliases.has(identifier.value);
              if (identifier.provider === MediaIdentifierProvider.BOOKSHELF) {
                const scoped = parseBookshelfBookId(identifier.value);
                return (
                  scoped?.serviceId === serverId &&
                  aliases.has(scoped.foreignBookId)
                );
              }
              return (
                identifier.provider === MediaIdentifierProvider.ISBN &&
                !!normalizeReadarrIsbn(identifier.value) &&
                book.editions?.some(
                  (edition) =>
                    normalizeReadarrIsbn(edition.isbn13) ===
                    normalizeReadarrIsbn(identifier.value)
                )
              );
            }) ?? false
          );
        };
        if (!matchesWork(candidate, target.externalServiceSlug)) continue;
        try {
          await runWithRequestAdmission(
            [getRequestMutationAdmissionKey(candidate.id)],
            async () => {
              const operationOwned = () =>
                getRepository(BookRequestSearch).exists({
                  where: {
                    requestId: candidate.id,
                    format,
                    serviceId: serverId,
                  },
                });
              if (await operationOwned()) return;
              const request = await repository.findOne({
                where: { id: candidate.id },
                relations: { media: { identifiers: true } },
              });
              if (
                !request ||
                request.preferredEditionId !== candidate.preferredEditionId ||
                request.media.id !== candidate.media.id
              )
                return;
              const current = targetFor(request, book.id);
              if (
                !current ||
                !matchesWork(request, current.externalServiceSlug)
              )
                return;
              const owned = await runWithServarrServiceSnapshot(
                'readarr',
                this.currentServer,
                () =>
                  hasRequestedEditionFiles(
                    this.readarrApi,
                    book,
                    request.preferredEditionId
                  )
              );
              if (!owned) return;
              // Match the existing media -> service lock order, and revalidate both
              // authorities after metadata I/O before publishing any file evidence.
              await runMediaEntityMutation(request.media, () =>
                runWithServarrServiceSnapshot(
                  'readarr',
                  this.currentServer,
                  async () => {
                    const fresh = await repository.findOne({
                      where: { id: candidate.id },
                      relations: { media: { identifiers: true } },
                    });
                    if (
                      !fresh ||
                      fresh.preferredEditionId !==
                        candidate.preferredEditionId ||
                      fresh.media.id !== candidate.media.id ||
                      (await operationOwned())
                    )
                      return;
                    const freshTarget = targetFor(fresh, book.id);
                    if (
                      !freshTarget ||
                      !matchesWork(fresh, freshTarget.externalServiceSlug)
                    )
                      return;
                    recordBookFileAvailability(
                      fresh.media,
                      format,
                      serverId,
                      true
                    );
                    fresh.media.status = getBookAvailabilityStatus(fresh.media);
                    fresh.media = await getRepository(Media).save(fresh.media);
                    fresh.serviceTargets = fresh.serviceTargets?.map((item) =>
                      item === freshTarget
                        ? { ...item, status: MediaStatus.AVAILABLE }
                        : item
                    );
                    // One completed format does not complete a both-format request.
                    if (isBookRequestFileAvailable(fresh.media, fresh)) {
                      fresh.status = MediaRequestStatus.COMPLETED;
                      fresh.failureReason = null;
                    }
                    await repository.save(fresh);
                    this.log(
                      'Verified an exact-edition request target found on disk.',
                      'info',
                      { requestId: fresh.id, bookId: book.id, format }
                    );
                  }
                )
              );
            }
          );
        } catch (error) {
          this.log('Could not complete an exact-edition request.', 'warn', {
            requestId: candidate.id,
            ...getHttpErrorDetails(error),
          });
        }
      }
    }
  }

  private async processReadarrBook(readarrBook: ReadarrBook): Promise<void> {
    try {
      if (!readarrBook.editions?.length) {
        try {
          readarrBook.editions = await runWithServarrServiceSnapshot(
            'readarr',
            this.currentServer,
            async () => this.readarrApi.getEditions(readarrBook.id)
          );
        } catch {
          // Edition enrichment is optional when inventory supplies a scoped work
          // identity and file counts. Keep cleanup conservative after this gap.
          this.scanItemsComplete = false;
          this.log(
            'Book edition metadata is unavailable; retaining catalog file observations.',
            'warn',
            { bookId: readarrBook.id }
          );
          readarrBook.editions = [];
        }
      }

      const identifier =
        readarrBook.editions
          ?.map((edition) => normalizeReadarrIsbn(edition.isbn13))
          .find((isbn): isbn is string => !!isbn) ?? readarrBook.foreignBookId;

      if (!identifier) {
        this.scanItemsComplete = false;
        this.log(
          'No supported identifier found for this book. Skipping item.',
          'debug',
          {
            title: readarrBook.title,
          }
        );
        return;
      }

      const provider = readarrBook.editions?.some(
        (edition) => normalizeReadarrIsbn(edition.isbn13) === identifier
      )
        ? MediaIdentifierProvider.ISBN
        : MediaIdentifierProvider.READARR;
      const resolvedOpenLibraryIdentifiers =
        await resolveOpenLibraryIdentifiersForReadarrBook(readarrBook);
      const providerIdAliases = this.getReadarrProviderIdAliases(readarrBook);

      const secondaryIdentifiers = [
        // Catalog requests use an opaque identity scoped to the selected server.
        // Keep that same record when ISBN/Readarr identifiers become available.
        ...providerIdAliases.map((id) => ({
          provider: MediaIdentifierProvider.BOOKSHELF,
          value: makeBookshelfBookId(this.currentServer.id, id),
        })),
        readarrBook.foreignBookId
          ? {
              provider: MediaIdentifierProvider.READARR,
              value: readarrBook.foreignBookId,
            }
          : undefined,
        // ChaptarrNG library ids used to be read bare (431561) and are now
        // qualified (hc:431561). Rows stored under the bare Readarr id must
        // keep matching and stay observed, or a requested book's row loses
        // its service link and a PROCESSING row is cleaned up as orphaned.
        ...providerIdAliases
          .filter((id) => id !== readarrBook.foreignBookId && /^\d+$/.test(id))
          .map((id) => ({
            provider: MediaIdentifierProvider.READARR,
            value: id,
          })),
        ...((readarrBook.editions ?? [])
          .map((edition) => {
            const isbn = normalizeReadarrIsbn(edition.isbn13);

            return isbn
              ? {
                  provider: MediaIdentifierProvider.ISBN,
                  value: isbn,
                }
              : undefined;
          })
          .filter(Boolean) as {
          provider: MediaIdentifierProvider;
          value: string;
        }[]),
        ...resolvedOpenLibraryIdentifiers,
        ...(readarrBook.editions ?? []).flatMap((edition) => {
          const asin = normalizeValidAsin(edition.asin);
          return asin
            ? [{ provider: MediaIdentifierProvider.ASIN, value: asin }]
            : [];
        }),
      ].filter(
        (
          item
        ): item is {
          provider: MediaIdentifierProvider;
          value: string;
        } =>
          !!item && !(item.provider === provider && item.value === identifier)
      );

      [{ provider, value: identifier }, ...secondaryIdentifiers].forEach(
        (item) =>
          this.scannedIdentifierKeys.add(
            getBookIdentifierKey(item.provider, item.value)
          )
      );

      const serviceType = this.getReadarrServiceType();
      for (const item of [
        { provider, value: identifier },
        ...secondaryIdentifiers,
      ]) {
        this.scannedFormatKeys.add(
          `${this.currentServer.id}:${serviceType}:${getBookIdentifierKey(item.provider, item.value)}`
        );
      }
      const ownFileCount = getObservedReadarrFileCount(
        readarrBook,
        serviceType
      );
      const workKey = this.getReadarrWorkKey(readarrBook);
      const workFileRecord = workKey
        ? this.readarrWorkFileRecords.get(workKey)
        : undefined;
      // A duplicate record of the same work and format must not erase file
      // evidence held by its sibling, and the sibling with files owns the
      // media's service link so downstream lookups see those files.
      const evidenceRecord =
        workFileRecord &&
        workFileRecord.id !== readarrBook.id &&
        (getObservedReadarrFileCount(workFileRecord, serviceType) ?? 0) >
          (ownFileCount ?? 0)
          ? workFileRecord
          : readarrBook;
      const observedFileCount =
        evidenceRecord === readarrBook
          ? ownFileCount
          : getObservedReadarrFileCount(evidenceRecord, serviceType);
      const bookFileObservationKnown = observedFileCount !== undefined;
      if (bookFileObservationKnown)
        this.scannedFormatKeys.add(
          getServiceRecordKey(
            this.currentServer.id,
            serviceType,
            evidenceRecord.id
          )
        );
      const bookFileCount = observedFileCount ?? 0;
      const hasFile = bookFileCount > 0;
      const totalBooks = evidenceRecord.statistics?.totalBookCount ?? 1;

      if (!evidenceRecord.monitored && !hasFile) {
        await this.processBookWithRetry(provider, identifier, {
          serviceId: this.currentServer.id,
          externalServiceId: evidenceRecord.id,
          externalServiceSlug:
            evidenceRecord.titleSlug ?? evidenceRecord.foreignBookId,
          title: readarrBook.title,
          mediaAddedAt: readarrBook.added
            ? new Date(readarrBook.added)
            : undefined,
          hasFile: false,
          bookFileObservationKnown,
          secondaryIdentifiers,
          processing: false,
          bookServiceType: serviceType,
          mutationGuard: (callback) =>
            runWithServarrServiceSnapshot(
              'readarr',
              this.currentServer,
              callback
            ),
        });
        return;
      }

      await this.processBookWithRetry(provider, identifier, {
        serviceId: this.currentServer.id,
        externalServiceId: evidenceRecord.id,
        externalServiceSlug:
          evidenceRecord.titleSlug ?? evidenceRecord.foreignBookId,
        title: readarrBook.title,
        mediaAddedAt: readarrBook.added
          ? new Date(readarrBook.added)
          : undefined,
        hasFile,
        bookFileObservationKnown,
        secondaryIdentifiers,
        bookServiceType: serviceType,
        processing:
          evidenceRecord.monitored &&
          (evidenceRecord.statistics ? bookFileCount < totalBooks : !hasFile),
        mutationGuard: (callback) =>
          runWithServarrServiceSnapshot(
            'readarr',
            this.currentServer,
            callback
          ),
      });
    } catch (e) {
      this.scanItemsComplete = false;
      if (e instanceof ServarrServiceAuthorityChangedError) throw e;
      this.log('Failed to process Bookshelf media', 'error', {
        errorMessage: e.message,
        title: readarrBook.title,
      });
    }
  }

  private async processBinderyBook(book: BinderyScanBook): Promise<void> {
    try {
      const mappedProvider =
        this.binderyPrimaryProvider === 'openlibrary'
          ? MediaIdentifierProvider.OPENLIBRARY
          : this.binderyPrimaryProvider === 'hardcover'
            ? MediaIdentifierProvider.HARDCOVER
            : undefined;
      const primaryIsbn =
        this.binderyPrimaryProvider === 'isbn'
          ? normalizeReadarrIsbn(book.foreignBookId)
          : undefined;
      const foreignBookId = mappedProvider
        ? normalizeExternalBookId(book.foreignBookId, mappedProvider)
        : undefined;
      const isbns = [book.isbn, ...(book.isbns ?? [])]
        .map((isbn) => normalizeReadarrIsbn(isbn))
        .filter(
          (isbn, index, values): isbn is string =>
            Boolean(isbn) && values.indexOf(isbn) === index
        );
      const provider = foreignBookId
        ? mappedProvider!
        : MediaIdentifierProvider.ISBN;
      const identifier = foreignBookId ?? primaryIsbn ?? isbns[0];

      if (!identifier) {
        this.scanItemsComplete = false;
        this.log(
          'No supported Bindery book identifier found. Skipping item.',
          'debug',
          { title: book.title, foreignBookId: book.foreignBookId }
        );
        return;
      }

      const secondaryIdentifiers = [
        ...(foreignBookId
          ? isbns.map((isbn) => ({
              provider: MediaIdentifierProvider.ISBN,
              value: isbn,
            }))
          : []),
        ...(foreignBookId
          ? []
          : mappedProvider
            ? [
                {
                  provider: mappedProvider,
                  value: normalizeExternalBookId(
                    book.foreignBookId,
                    mappedProvider
                  ),
                },
              ]
            : []),
      ];
      [{ provider, value: identifier }, ...secondaryIdentifiers].forEach(
        (item) =>
          this.scannedIdentifierKeys.add(
            getBookIdentifierKey(item.provider, item.value)
          )
      );

      for (const item of [
        { provider, value: identifier },
        ...secondaryIdentifiers,
      ]) {
        this.scannedFormatKeys.add(
          `${this.currentServer.id}:${book.binderyFormat}:${getBookIdentifierKey(item.provider, item.value)}`
        );
      }
      if (book.id != null)
        this.scannedFormatKeys.add(
          getServiceRecordKey(
            this.currentServer.id,
            book.binderyFormat,
            book.id
          )
        );
      await this.processBookWithRetry(provider, identifier, {
        serviceId: this.currentServer.id,
        externalServiceId: book.id,
        externalServiceSlug: book.titleSlug ?? book.foreignBookId,
        title: book.title,
        hasFile: true,
        processing: false,
        secondaryIdentifiers,
        bookServiceType: book.binderyFormat,
        mutationGuard: (callback) =>
          runWithServarrServiceSnapshot(
            'readarr',
            this.currentServer,
            callback
          ),
      });
    } catch (error) {
      this.scanItemsComplete = false;
      if (error instanceof ServarrServiceAuthorityChangedError) throw error;
      this.log('Failed to process Bindery media', 'error', {
        errorMessage: error instanceof Error ? error.message : String(error),
        title: book.title,
      });
    }
  }

  private async processLazyBook(book: LazyScanBook): Promise<void> {
    const serviceId = this.currentServer.id;
    this.scannedFormatKeys.add(
      getServiceRecordKey(serviceId, book.format, book.id)
    );
    // Only the originating request can link an opaque provider ID without an ISBN.
    if (!book.isbn) return;
    const provider = MediaIdentifierProvider.ISBN;
    const key = getBookIdentifierKey(provider, book.isbn);
    this.scannedIdentifierKeys.add(key);
    this.scannedFormatKeys.add([serviceId, book.format, key].join(':'));
    await this.processBookWithRetry(provider, book.isbn, {
      serviceId,
      externalServiceSlug: book.id,
      title: book.title,
      hasFile: true,
      processing: false,
      bookServiceType: book.format,
      mutationGuard: (callback) =>
        runWithServarrServiceSnapshot('readarr', this.currentServer, callback),
    });
  }

  private async processBookOrbitBook(book: BookOrbitScanBook): Promise<void> {
    try {
      const recordKey = getServiceRecordKey(
        this.currentServer.id,
        book.bookorbitFormat,
        book.id
      );
      this.scannedFormatKeys.add(recordKey);
      this.readarrInventoryRecordKeys.add(recordKey);

      let metadata: BookOrbitLibraryBook = book;
      let openLibraryId =
        book.providerIds?.openLibrary || book.providerIds?.openlibrary;
      if (
        !openLibraryId &&
        !book.hardcoverId &&
        !normalizeReadarrIsbn(book.isbn13 ?? undefined)
      ) {
        metadata = await runWithServarrServiceSnapshot(
          'readarr',
          this.currentServer,
          (current) => new BookOrbitAPI(current).getBook(book.id)
        );
        if (metadata.id !== book.id) {
          throw new Error('BookOrbit returned an unexpected book ID.');
        }
        openLibraryId =
          metadata.providerIds?.openLibrary ||
          metadata.providerIds?.openlibrary;
      }

      const identifiers = [
        [MediaIdentifierProvider.OPENLIBRARY, openLibraryId],
        [MediaIdentifierProvider.HARDCOVER, metadata.hardcoverId],
        [
          MediaIdentifierProvider.ISBN,
          normalizeReadarrIsbn(metadata.isbn13 ?? undefined),
        ],
      ] as const;
      const usableIdentifiers = identifiers.flatMap(([provider, id]) => {
        const value = id && normalizeExternalBookId(id, provider);
        return value ? [{ provider, value }] : [];
      });
      if (!usableIdentifiers.length) {
        this.log(
          'BookOrbit book has no supported work identifier; skipping.',
          'debug',
          { bookId: book.id }
        );
        return;
      }
      for (const identifier of usableIdentifiers) {
        this.scannedIdentifierKeys.add(
          getBookIdentifierKey(identifier.provider, identifier.value)
        );
        this.scannedFormatKeys.add(
          `${this.currentServer.id}:${book.bookorbitFormat}:${getBookIdentifierKey(identifier.provider, identifier.value)}`
        );
      }
      await this.processBookWithRetry(
        usableIdentifiers[0].provider,
        usableIdentifiers[0].value,
        {
          serviceId: this.currentServer.id,
          externalServiceId: book.id,
          externalServiceSlug: String(book.id),
          title: book.title,
          hasFile: true,
          processing: false,
          secondaryIdentifiers: usableIdentifiers.slice(1),
          bookServiceType: book.bookorbitFormat,
          mutationGuard: (callback) =>
            runWithServarrServiceSnapshot(
              'readarr',
              this.currentServer,
              callback
            ),
        }
      );
    } catch (error) {
      this.scanItemsComplete = false;
      if (error instanceof ServarrServiceAuthorityChangedError) throw error;
      this.log('Failed to process BookOrbit media', 'error', {
        errorMessage: error instanceof Error ? error.message : String(error),
        bookId: book.id,
      });
    }
  }

  private async processBookWithRetry(
    provider: MediaIdentifierProvider,
    identifier: string,
    options: ProcessOptions
  ): Promise<void> {
    for (let attempt = 1; attempt <= SQLITE_BUSY_RETRY_ATTEMPTS; attempt += 1) {
      try {
        await this.processBook(provider, identifier, options);
        return;
      } catch (e) {
        if (!isSqliteBusyError(e) || attempt === SQLITE_BUSY_RETRY_ATTEMPTS) {
          throw e;
        }

        await sleep(SQLITE_BUSY_RETRY_DELAY_MS * attempt);
      }
    }
  }

  private async cleanupOrphanedBooks(): Promise<void> {
    const mediaRepository = getRepository(Media);

    if (!this.didScan) {
      this.log(
        'Skipping orphaned book cleanup: not all Bookshelf servers were scanned.',
        'info'
      );
      return;
    }

    await forEachMediaCleanupBatch(
      { mediaType: MediaType.BOOK },
      async (media) => {
        const identifierKeys = (media.identifiers ?? []).map((identifier) =>
          getBookIdentifierKey(identifier.provider, identifier.value)
        );

        const missingSources = (['ebook', 'audiobook'] as const).flatMap(
          (format) => {
            const linkedRecordKey = getLinkedServiceRecordKey(media, format);
            return (
              format === 'ebook'
                ? (media.availableEbookServiceIds ?? [])
                : (media.availableAudiobookServiceIds ?? [])
            )
              .filter(
                (serviceId) =>
                  this.servers.some(
                    (server) => server.id === serviceId && server.syncEnabled
                  ) &&
                  !identifierKeys.some((key) =>
                    this.scannedFormatKeys.has(`${serviceId}:${format}:${key}`)
                  ) &&
                  !(
                    linkedRecordKey?.startsWith(`${serviceId}:${format}:`) &&
                    this.scannedFormatKeys.has(linkedRecordKey)
                  )
              )
              .map((serviceId) => ({ format, serviceId }));
          }
        );
        const orphanedProcessing =
          media.status === MediaStatus.PROCESSING &&
          identifierKeys.length > 0 &&
          !identifierKeys.some((key) => this.scannedIdentifierKeys.has(key)) &&
          !(['ebook', 'audiobook'] as const).some((format) => {
            const linked = getLinkedServiceRecordKey(media, format);
            return (
              linked != null && this.readarrInventoryRecordKeys.has(linked)
            );
          });
        if (missingSources.length || orphanedProcessing) {
          const changed = await runMediaEntityMutation(media, () =>
            runWithServarrServiceSnapshots(
              'readarr',
              this.servers.filter((server) => server.syncEnabled),
              async () => {
                const current = await mediaRepository.findOne({
                  where: { id: media.id },
                  relations: { identifiers: true },
                });
                if (!current) return false;
                for (const { format, serviceId } of missingSources)
                  recordBookFileAvailability(current, format, serviceId, false);
                current.status = getBookAvailabilityStatus(
                  current,
                  !orphanedProcessing &&
                    current.status === MediaStatus.PROCESSING
                );
                await mediaRepository.save(current);
                return true;
              },
              {
                requireExactAuthoritySet: true,
                includeCurrent: (server) => server.syncEnabled,
              }
            )
          );
          if (changed) {
            this.log(
              `Book ${identifierKeys[0]} not found in any Bookshelf server. File availability refreshed.`,
              'info'
            );
          }
        }
      },
      { relations: { identifiers: true } }
    );
  }
}

export const readarrScanner = new ReadarrScanner();
