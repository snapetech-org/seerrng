import BinderyAPI, {
  type BinderyQueueItem,
  type BinderyRequestQueueSnapshot,
} from '@server/api/bindery';
import BookOrbitAPI from '@server/api/bookorbit';
import LazyLibrarianAPI, {
  hasLazyBookFile,
  type LazyBook,
} from '@server/api/lazylibrarian';
import ReadarrAPI, {
  type ReadarrBook,
  type ReadarrBookLookupResult,
  type ReadarrPendingAuthorImport,
} from '@server/api/servarr/readarr';
import { MediaRequestStatus, MediaStatus } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import { BookRequestSearch } from '@server/entity/BookRequestSearch';
import Media from '@server/entity/Media';
import MediaIdentifier, {
  MediaIdentifierProvider,
} from '@server/entity/MediaIdentifier';
import {
  MediaRequest,
  getRequestMutationAdmissionKey,
  runWithRequestAdmission,
  type MediaRequestServiceTarget,
} from '@server/entity/MediaRequest';
import {
  isBookRequestFileAvailable,
  recordBookFileAvailability,
} from '@server/lib/bookAvailability';
import { allowedBookLanguages } from '@server/lib/bookLanguagePolicy';
import { hasRequestedEditionFiles } from '@server/lib/editionCompare/availability';
import { getExternalRuntimeConfig } from '@server/lib/externalRuntimeConfig';
import { normalizeValidIsbn } from '@server/lib/isbn';
import { runMediaEntityMutation } from '@server/lib/mediaMutation';
import {
  RequestStatusStage,
  recordRequestStatusOverride,
} from '@server/lib/requestStatus';
import { runWithServarrServiceSnapshot } from '@server/lib/serviceAdmission';
import type { ReadarrSettings } from '@server/lib/settings';
import logger from '@server/logger';
import {
  isProviderBookEdition,
  localEditionIdFrom,
  sameEditionId,
} from '@server/utils/bookEdition';
import type { EntityManager } from 'typeorm';

const providerEditionIdFor = (
  operation: BookRequestSearch
): string | undefined => {
  if (operation.providerEditionId) return operation.providerEditionId;
  const preferred = operation.request.preferredEditionId;
  return preferred && localEditionIdFrom(preferred) === undefined
    ? preferred
    : undefined;
};

const terminalCommandStates = new Set([
  'completed',
  'failed',
  'aborted',
  'cancelled',
  'orphaned',
]);
const COMPLETED_COMMAND_SETTLE_MS = 15_000;
const terminalOperationStates = new Set<BookRequestSearch['state']>([
  'available',
  'unavailable',
  'failed',
]);

// Provider metadata lookups (e.g. Chaptarr returning 503) are retried with
// exponential backoff per service instead of once per reconciliation cycle.
const LOOKUP_BACKOFF_BASE_MS = 60_000;
const LOOKUP_BACKOFF_MAX_MS = 30 * 60_000;

class LookupBackoffError extends Error {}

const normalize = (value: unknown): string =>
  typeof value === 'string' ? value.trim().toLowerCase() : String(value ?? '');

const isGrabbedHistory = (eventType: unknown): boolean =>
  normalize(eventType) === 'grabbed' || Number(eventType) === 1;

const isImportedHistory = (eventType: unknown): boolean =>
  ['bookfileimported', 'downloadimported'].includes(normalize(eventType)) ||
  [3, 8].includes(Number(eventType));

const isFailedHistory = (eventType: unknown): boolean =>
  ['downloadfailed', 'importfailed'].includes(normalize(eventType)) ||
  Number(eventType) === 4;

const isFailedQueueItem = (item: {
  status?: unknown;
  trackedDownloadState?: unknown;
  trackedDownloadStatus?: unknown;
}): boolean =>
  [item.status, item.trackedDownloadState, item.trackedDownloadStatus]
    .map(normalize)
    .some(
      (state) =>
        state.includes('failed') ||
        state.includes('error') ||
        state === 'warning'
    );

const isImportingQueueItem = (item: {
  status?: unknown;
  trackedDownloadState?: unknown;
  trackedDownloadStatus?: unknown;
}): boolean =>
  [item.status, item.trackedDownloadState, item.trackedDownloadStatus]
    .map(normalize)
    .some((state) =>
      ['importing', 'importpending', 'imported'].includes(state)
    );

export class BookRequestSearchManager {
  private activeRun?: Promise<void>;
  private lookupBackoff = new Map<
    string,
    { failures: number; retryAt: number }
  >();
  // Operations whose tracked service book was deleted, keyed by operation ID.
  private missingBookBackoff = new Map<
    number,
    { createdAt?: number; failures: number; retryAt: number }
  >();

  public run(): Promise<void> {
    if (this.activeRun) return this.activeRun;
    const run = this.reconcile().finally(() => {
      if (this.activeRun === run) this.activeRun = undefined;
    });
    this.activeRun = run;
    return run;
  }

  private async reconcile(): Promise<void> {
    const operations = await getRepository(BookRequestSearch).find({
      relations: {
        request: { media: { searchMetadata: true, identifiers: true } },
      },
      order: { id: 'ASC' },
      take: 500,
    });

    const lazyLibraries = new Map<number, Promise<LazyBook[]>>();
    const bookorbitApis = new Map<number, BookOrbitAPI>();
    const binderyLibraries = new Map<
      string,
      Promise<Awaited<ReturnType<BinderyAPI['getImportedBooks']>>>
    >();
    const binderyRequestIds = new Map<number, Set<number>>();
    for (const operation of operations) {
      if (operation.binderyRequestId == null) continue;
      const ids =
        binderyRequestIds.get(operation.serviceId) ?? new Set<number>();
      ids.add(operation.binderyRequestId);
      binderyRequestIds.set(operation.serviceId, ids);
    }
    const binderyRequestQueues = new Map<
      number,
      Promise<BinderyRequestQueueSnapshot>
    >();
    const binderyDownloadQueues = new Map<
      number,
      Promise<BinderyQueueItem[]>
    >();
    for (const operation of operations) {
      await this.reconcileOperation(
        operation,
        lazyLibraries,
        binderyLibraries,
        binderyRequestIds,
        binderyRequestQueues,
        binderyDownloadQueues,
        bookorbitApis
      ).catch((error) => {
        if (error instanceof LookupBackoffError) {
          logger.debug(error.message, {
            label: 'Book Request Search',
            requestId: operation.requestId,
            serviceId: operation.serviceId,
          });
          return;
        }
        logger.warn('Unable to reconcile book service request.', {
          label: 'Book Request Search',
          requestId: operation.requestId,
          serviceId: operation.serviceId,
          commandId: operation.commandId,
          errorMessage: error instanceof Error ? error.message : String(error),
        });
      });
    }
  }

  private async reconcileOperation(
    operation: BookRequestSearch,
    lazyLibraries: Map<number, Promise<LazyBook[]>>,
    binderyLibraries: Map<
      string,
      Promise<Awaited<ReturnType<BinderyAPI['getImportedBooks']>>>
    >,
    binderyRequestIds: Map<number, Set<number>>,
    binderyRequestQueues: Map<number, Promise<BinderyRequestQueueSnapshot>>,
    binderyDownloadQueues: Map<number, Promise<BinderyQueueItem[]>>,
    bookorbitApis: Map<number, BookOrbitAPI>
  ): Promise<void> {
    if (terminalOperationStates.has(operation.state)) {
      await this.finalizeRequest(operation.requestId);
      return;
    }

    const server = getExternalRuntimeConfig().readarr.find(
      (candidate) => candidate.id === operation.serviceId
    );
    if (!server?.syncEnabled) return;

    if (operation.request.status === MediaRequestStatus.COMPLETED) {
      await runWithRequestAdmission(
        [getRequestMutationAdmissionKey(operation.requestId)],
        async () => {
          const request = await getRepository(MediaRequest).findOne({
            where: { id: operation.requestId },
            relations: { media: true },
          });
          if (
            request?.status === MediaRequestStatus.COMPLETED &&
            !isBookRequestFileAvailable(request.media, request)
          ) {
            // Older dispatchers completed on service acceptance. Repair only
            // active tracking with no file evidence, without re-enqueueing a
            // delivery attempt or publishing another approval notification.
            await getRepository(MediaRequest).update(
              { id: request.id, status: MediaRequestStatus.COMPLETED },
              { status: MediaRequestStatus.APPROVED }
            );
            operation.request.status = MediaRequestStatus.APPROVED;
          }
        }
      );
    }

    if (server.backend === 'lazylibrarian') {
      const snapshot =
        lazyLibraries.get(server.id) ??
        LazyLibrarianAPI.forBooks(server).getBooks();
      lazyLibraries.set(server.id, snapshot);
      const book = (await snapshot).find(
        (item) => item.id === operation.providerBookId
      );
      if (book && hasLazyBookFile(book[operation.format])) {
        await this.setState(operation, 'available');
        await this.finalizeRequest(operation.requestId);
      }
      return;
    }
    if (server.backend === 'bookorbit') {
      if (operation.bookorbitRequestId == null) {
        await this.failBinderyRequest(
          operation,
          'The linked BookOrbit request is missing. Ask an administrator to inspect the BookOrbit request queue.'
        );
        return;
      }
      let bookorbit = bookorbitApis.get(server.id);
      if (!bookorbit) {
        bookorbit = new BookOrbitAPI(server);
        bookorbitApis.set(server.id, bookorbit);
      }
      const request = await bookorbit.getRequest(operation.bookorbitRequestId);
      if (request.mediaKind !== operation.format) {
        await this.failBinderyRequest(
          operation,
          'BookOrbit returned a different book format for this request.'
        );
        return;
      }
      if (['rejected', 'cancelled', 'failed'].includes(request.status)) {
        await this.failBinderyRequest(
          operation,
          `BookOrbit marked this ${operation.format} request ${request.status}. Review it in BookOrbit before retrying.`
        );
        return;
      }
      if (request.matchedBookId != null) {
        const book = await bookorbit.getBook(request.matchedBookId);
        if (BookOrbitAPI.hasFormat(book, operation.format)) {
          await getRepository(BookRequestSearch).update(operation.id, {
            bookId: book.id,
            bookorbitRequestId: null,
            state: 'available',
            updatedAt: new Date(),
          });
          operation.bookId = book.id;
          operation.bookorbitRequestId = null;
          operation.state = 'available';
          await this.storeBinderyBookServiceLink(operation, book.id);
          await this.publishAvailableOperations(operation.request.media.id, [
            operation,
          ]);
          await this.finalizeRequest(operation.requestId);
          return;
        }
        if (operation.bookId !== book.id) {
          await getRepository(BookRequestSearch).update(operation.id, {
            bookId: book.id,
            updatedAt: new Date(),
          });
          operation.bookId = book.id;
          await this.storeBinderyBookServiceLink(operation, book.id);
        }
      }
      const nextState: BookRequestSearch['state'] =
        request.status === 'pending'
          ? 'pending'
          : request.status === 'needs_review'
            ? 'needs_review'
            : request.status === 'importing'
              ? 'importing'
              : request.status === 'grabbed' || request.status === 'downloading'
                ? 'grabbed'
                : 'monitoring';
      await this.setState(operation, nextState);
      return;
    }

    if (server.backend === 'bindery') {
      const key = `${server.id}:${operation.format}`;
      let library = binderyLibraries.get(key);
      const bindery = new BinderyAPI(server);
      if (!library) {
        library = bindery.getImportedBooks(operation.format);
        binderyLibraries.set(key, library);
      }
      const importedBooks = await library;
      const imported = importedBooks.find(
        (book) =>
          book.foreignBookId === operation.providerBookId ||
          (operation.bookId != null && book.id === operation.bookId)
      );
      if (imported) {
        await getRepository(BookRequestSearch).update(operation.id, {
          bookId: imported.id,
          binderyRequestId: null,
          state: 'available',
          updatedAt: new Date(),
        });
        operation.bookId = imported.id;
        operation.binderyRequestId = null;
        operation.state = 'available';
        await this.publishAvailableOperations(operation.request.media.id, [
          operation,
        ]);
        await this.storeBinderyBookServiceLink(operation, imported.id);
        await this.finalizeRequest(operation.requestId);
        return;
      }

      if (operation.binderyRequestId != null) {
        let requestQueue = binderyRequestQueues.get(server.id);
        if (!requestQueue) {
          requestQueue = bindery.getRequestsById(
            binderyRequestIds.get(server.id) ??
              new Set([operation.binderyRequestId])
          );
          binderyRequestQueues.set(server.id, requestQueue);
        }
        const snapshot = await requestQueue;
        const binderyRequest = snapshot.requests.get(
          operation.binderyRequestId
        );
        if (binderyRequest?.status === 'declined') {
          await this.failBinderyRequest(
            operation,
            'Bindery declined this request. Ask an administrator to review it in Bindery, then retry here if the book is still wanted.'
          );
          return;
        }
        if (binderyRequest?.status === 'pending') {
          await this.setState(operation, 'pending');
          return;
        }
        if (!binderyRequest && snapshot.complete) {
          await this.failBinderyRequest(
            operation,
            'Bindery no longer has the linked request. Ask an administrator to check Bindery, then retry here if the book is still wanted.'
          );
          return;
        }
        if (!binderyRequest) return;

        const bookId = binderyRequest.resultBookId ?? operation.bookId ?? null;
        const nextBinderyRequestId =
          bookId == null ? operation.binderyRequestId : null;
        await getRepository(BookRequestSearch).update(operation.id, {
          binderyRequestId: nextBinderyRequestId,
          bookId,
          state: 'monitoring',
          updatedAt: new Date(),
        });
        operation.binderyRequestId = nextBinderyRequestId;
        operation.bookId = bookId;
        operation.state = 'monitoring';
        if (bookId != null) {
          await this.storeBinderyBookServiceLink(operation, bookId);
        }
      }

      if (operation.bookId == null) return;

      let downloadQueue = binderyDownloadQueues.get(server.id);
      if (!downloadQueue) {
        downloadQueue = bindery.getQueue();
        binderyDownloadQueues.set(server.id, downloadQueue);
      }
      let queueItems: BinderyQueueItem[];
      try {
        queueItems = await downloadQueue;
      } catch (error) {
        logger.warn('Unable to read Bindery download progress.', {
          label: 'Book Request Search',
          requestId: operation.requestId,
          serviceId: operation.serviceId,
          errorMessage: error instanceof Error ? error.message : String(error),
        });
        return;
      }
      const activeItems = queueItems.filter(
        (item) => item.bookId === operation.bookId
      );
      if (activeItems.some((item) => isFailedQueueItem(item))) {
        await this.failBinderyRequest(
          operation,
          'The connected book service reported a download or import problem. Ask an administrator to check its queue or logs, fix the issue there, then retry the request.'
        );
        return;
      }
      if (activeItems.some((item) => isImportingQueueItem(item))) {
        await this.setState(operation, 'importing');
      } else if (activeItems.length > 0) {
        await this.setState(operation, 'grabbed');
      } else if (operation.state !== 'monitoring') {
        await this.setState(operation, 'monitoring');
      }
      return;
    }

    const readarr = new ReadarrAPI({
      apiKey: server.apiKey,
      url: ReadarrAPI.buildUrl(server, '/api/v1'),
      mediaType: operation.format,
    });

    const missingBook = this.getMissingBookBackoff(operation);
    if (
      operation.bookId == null &&
      missingBook &&
      Date.now() < missingBook.retryAt
    ) {
      throw new LookupBackoffError(
        'Waiting before recovering a book removed from the service.'
      );
    }

    if (operation.providerManagedSearch) {
      await this.reconcileProviderManagedSearch(operation, readarr);
      return;
    }

    if (operation.state === 'monitoring') {
      await this.reconcileMonitoringOperation(operation, readarr);
      return;
    }

    if (
      operation.state === 'pending' ||
      operation.bookId == null ||
      operation.commandId == null
    ) {
      await this.reconcilePendingOperation(operation, readarr, server);
      return;
    }

    const command = await readarr.getCommand(operation.commandId);
    const commandStatus = normalize(command.status);

    if (!terminalCommandStates.has(commandStatus)) {
      await this.setState(operation, 'searching');
      return;
    }
    if (commandStatus !== 'completed') {
      await this.finishWithoutRelease(
        operation,
        readarr,
        RequestStatusStage.FAILED,
        command.exception || command.message || 'Bookshelf search failed.'
      );
      return;
    }

    const providerBookId = await this.getProviderBookId(operation);
    const providerEditionId = providerEditionIdFor(operation);
    const book = await this.getBookAfterSearch(
      operation,
      readarr,
      providerBookId,
      providerEditionId
    );
    if (!book) {
      await this.waitForCatalogBook(operation, providerBookId);
      return;
    }

    const [queue, history] = await Promise.all([
      readarr.getQueue(),
      readarr.getBookHistory(book.id),
    ]);
    const currentHistory = history.filter((item) => {
      const eventTime = item.date ? new Date(item.date).getTime() : Number.NaN;
      return (
        Number.isFinite(eventTime) && eventTime >= operation.createdAt.getTime()
      );
    });
    if (
      await hasRequestedEditionFiles(
        readarr,
        book,
        operation.request.preferredEditionId
      )
    ) {
      await this.setState(operation, 'available');
      await this.finalizeRequest(operation.requestId);
      return;
    }

    const currentQueue = queue.filter(
      (item) => (item.bookId ?? item.book?.id) === book.id
    );
    if (
      currentQueue.some((item) => isFailedQueueItem(item)) ||
      currentHistory.some((item) => isFailedHistory(item.eventType))
    ) {
      await this.finishWithoutRelease(
        operation,
        readarr,
        RequestStatusStage.FAILED,
        'Bookshelf download or import failed.'
      );
      return;
    }
    if (currentQueue.some((item) => isImportingQueueItem(item))) {
      await this.setState(operation, 'importing');
      return;
    }
    if (currentHistory.some((item) => isImportedHistory(item.eventType))) {
      await this.setState(operation, 'importing');
      return;
    }
    if (currentQueue.length > 0) {
      await this.setState(operation, 'grabbed');
      return;
    }
    if (currentHistory.some((item) => isGrabbedHistory(item.eventType))) {
      // The release was handed to the downloader and has since disappeared
      // from Bookshelf's live queue. It is now waiting on import or manual
      // matching, not still downloading.
      await this.setState(operation, 'importing');
      return;
    }

    // Bookshelf can finish BookSearch just before its queue and history
    // projections become visible. Give those projections one reconciliation
    // window before concluding that the search produced no release.
    if (operation.state !== 'settling') {
      await this.setState(operation, 'settling');
      return;
    }
    if (
      Date.now() - operation.updatedAt.getTime() <
      COMPLETED_COMMAND_SETTLE_MS
    ) {
      return;
    }

    await this.finishWithoutRelease(
      operation,
      readarr,
      RequestStatusStage.UNAVAILABLE,
      'No release found.'
    );
  }

  /**
   * Settle tracking from evidence that needs no provider metadata lookup: a
   * request that is still completed after the file-evidence repair above, or
   * requested files on the already-linked service book. Metadata outages must
   * not keep an imported request open forever.
   */
  private async finalizeFromKnownFiles(
    operation: BookRequestSearch,
    readarr: ReadarrAPI
  ): Promise<{ finalized: boolean; currentBook?: ReadarrBook | null }> {
    if (operation.request.status === MediaRequestStatus.COMPLETED) {
      await this.setState(operation, 'available');
      await this.finalizeRequest(operation.requestId);
      return { finalized: true };
    }
    if (operation.bookId == null) return { finalized: false };

    const currentBook = await this.getTrackedBook(operation, readarr);
    const providerBookId = await this.getProviderBookId(operation);
    if (
      currentBook &&
      providerBookId &&
      readarr.matchesBookProviderIdentity(
        currentBook,
        providerBookId,
        operation.providerEditionId ?? undefined,
        readarr.getKnownBookIdentityAliases(providerBookId, {
          formatScopedResponse: true,
        })
      ) &&
      (await hasRequestedEditionFiles(
        readarr,
        currentBook,
        operation.request.preferredEditionId
      ))
    ) {
      await this.setState(operation, 'available');
      await this.finalizeRequest(operation.requestId);
      return { finalized: true };
    }
    return { finalized: false, currentBook };
  }

  private async reconcileMonitoringOperation(
    operation: BookRequestSearch,
    readarr: ReadarrAPI
  ): Promise<void> {
    const known = await this.finalizeFromKnownFiles(operation, readarr);
    if (known.finalized) return;

    const providerBookId = await this.getProviderBookId(operation);
    const providerEditionId = providerEditionIdFor(operation);
    const book = await this.getBookAfterSearch(
      operation,
      readarr,
      providerBookId,
      providerEditionId,
      known.currentBook
    );

    if (
      await hasRequestedEditionFiles(
        readarr,
        book,
        operation.request.preferredEditionId
      )
    ) {
      await this.setState(operation, 'available');
      await this.finalizeRequest(operation.requestId);
      return;
    }

    if (operation.commandId != null) {
      await this.setState(operation, 'searching');
      return;
    }

    const bookId = operation.bookId ?? book?.id;
    if (bookId == null) return;

    // The add endpoint only creates the monitored Book/Author records. In
    // particular, Seerr's Bookshelf payload disables the backend's deferred
    // search flag, so a BookSearch command must be started explicitly. Do it
    // from this retryable job so a temporary command API failure cannot turn a
    // successful add into a failed request or leave it silently unsearched.
    const command = await readarr.startBookSearch(bookId);
    if (!Number.isSafeInteger(command.id) || command.id <= 0) {
      throw new Error('Bookshelf returned an invalid BookSearch command ID.');
    }

    const updatedAt = new Date();
    await getRepository(BookRequestSearch).update(operation.id, {
      commandId: command.id,
      state: 'searching',
      updatedAt,
    });
    operation.commandId = command.id;
    operation.state = 'searching';
    operation.updatedAt = updatedAt;
  }

  private async reconcileProviderManagedSearch(
    operation: BookRequestSearch,
    readarr: ReadarrAPI
  ): Promise<void> {
    const known = await this.finalizeFromKnownFiles(operation, readarr);
    if (known.finalized) return;

    const providerBookId = await this.getProviderBookId(operation);
    const providerEditionId = providerEditionIdFor(operation);
    const book = await this.getBookAfterSearch(
      operation,
      readarr,
      providerBookId,
      providerEditionId,
      known.currentBook
    );

    if (
      await hasRequestedEditionFiles(
        readarr,
        book,
        operation.request.preferredEditionId
      )
    ) {
      await this.setState(operation, 'available');
      await this.finalizeRequest(operation.requestId);
      return;
    }

    await this.setState(operation, 'monitoring');
  }

  private async reconcilePendingOperation(
    operation: BookRequestSearch,
    readarr: ReadarrAPI,
    server: ReadarrSettings
  ): Promise<void> {
    const providerBookId = await this.getProviderBookId(operation);
    if (!providerBookId) {
      logger.warn('Pending Bookshelf add has no saved provider book ID.', {
        label: 'Book Request Search',
        requestId: operation.requestId,
        serviceId: operation.serviceId,
      });
      return;
    }

    if (operation.pendingId != null) {
      const pendingImport = await readarr.getPendingAuthorImport(
        operation.pendingId
      );
      const formatStatus = this.getPendingFormatStatus(
        pendingImport,
        operation.format
      );
      const nextAttemptAt = pendingImport?.nextAttemptAt
        ? new Date(pendingImport.nextAttemptAt)
        : undefined;
      const validNextAttemptAt =
        nextAttemptAt && Number.isFinite(nextAttemptAt.getTime())
          ? nextAttemptAt
          : undefined;
      await getRepository(BookRequestSearch).update(operation.id, {
        pendingAttemptCount: pendingImport?.attemptCount ?? null,
        pendingMaxAttempts: pendingImport?.maxAttempts ?? null,
        pendingNextAttemptAt: validNextAttemptAt ?? null,
      });
      operation.pendingAttemptCount = pendingImport?.attemptCount ?? null;
      operation.pendingMaxAttempts = pendingImport?.maxAttempts ?? null;
      operation.pendingNextAttemptAt = validNextAttemptAt ?? null;
      if (formatStatus === 'failed') {
        await this.finishWithoutRelease(
          operation,
          readarr,
          RequestStatusStage.FAILED,
          'ChaptarrNG could not prepare this author. Check ChaptarrNG’s logs and metadata-source settings, then retry the request.'
        );
        return;
      }
      if (
        pendingImport &&
        formatStatus !== 'succeeded' &&
        formatStatus !== 'partialsuccess'
      ) {
        await this.setState(operation, 'pending');
        return;
      }
    }

    const providerEditionId = providerEditionIdFor(operation);
    const metadata = operation.request.media.searchMetadata;
    const allowedLanguages = [...allowedBookLanguages()];
    if (
      operation.bookId == null &&
      operation.pendingId == null &&
      operation.commandId == null &&
      (operation.request.preferredEditionId == null ||
        isProviderBookEdition(operation.request.preferredEditionId)) &&
      (!allowedLanguages.length ||
        isProviderBookEdition(operation.request.preferredEditionId)) &&
      metadata?.title &&
      metadata.author
    ) {
      const currentEditionId = isProviderBookEdition(
        operation.request.preferredEditionId
      )
        ? operation.request.preferredEditionId!
        : undefined;
      const local = await readarr.findLocalBookByTitle({
        title: metadata.title,
        authorName: metadata.author,
        providerBookId,
        allowedLanguages,
        openLibraryWorkId: operation.request.media.identifiers?.find(
          (identifier) =>
            identifier.provider === MediaIdentifierProvider.OPENLIBRARY
        )?.value,
        isbn: operation.request.preferredIsbn13 ?? undefined,
        editionId: currentEditionId,
      });
      if (local) {
        const recovered = {
          bookId: local.id,
          pendingId: null,
          commandId: null,
          providerBookId: local.foreignBookId,
          providerEditionId:
            localEditionIdFrom(currentEditionId) === undefined
              ? (currentEditionId ?? null)
              : null,
          authorId: local.authorId ?? local.author?.id ?? null,
          createdBook: false,
          createdAuthor: false,
          providerManagedSearch: operation.providerManagedSearch,
          state: 'monitoring' as const,
          updatedAt: new Date(),
        };
        await runWithRequestAdmission(
          [getRequestMutationAdmissionKey(operation.requestId)],
          () =>
            runWithServarrServiceSnapshot('readarr', server, async () => {
              const current = await getRepository(BookRequestSearch).findOneBy({
                id: operation.id,
              });
              const request = await getRepository(MediaRequest).findOne({
                where: { id: operation.requestId },
                relations: { media: true },
              });
              // Local I/O must not restore cancelled, retargeted, or newly pinned
              // requests, nor overwrite an operation another reconciliation owns.
              if (
                !current ||
                !request ||
                ![
                  MediaRequestStatus.APPROVED,
                  MediaRequestStatus.COMPLETED,
                ].includes(request.status) ||
                current.state !== 'pending' ||
                current.bookId != null ||
                current.pendingId != null ||
                current.commandId != null ||
                current.serviceId !== operation.serviceId ||
                current.format !== operation.format ||
                current.providerManagedSearch !==
                  operation.providerManagedSearch ||
                current.providerBookId !== operation.providerBookId ||
                current.providerEditionId !== operation.providerEditionId ||
                request.media.id !== operation.request.media.id ||
                request.bookFormat !== operation.request.bookFormat ||
                request.serverId !== operation.request.serverId ||
                request.profileId !== operation.request.profileId ||
                request.metadataProfileId !==
                  operation.request.metadataProfileId ||
                request.rootFolder !== operation.request.rootFolder ||
                JSON.stringify(request.tags ?? []) !==
                  JSON.stringify(operation.request.tags ?? []) ||
                JSON.stringify(allowedBookLanguages()) !==
                  JSON.stringify(allowedLanguages) ||
                request.editionPolicy !== operation.request.editionPolicy ||
                request.variantKey !== operation.request.variantKey ||
                JSON.stringify(request.serviceTargets ?? []) !==
                  JSON.stringify(operation.request.serviceTargets ?? []) ||
                request.preferredEditionId !==
                  operation.request.preferredEditionId ||
                request.preferredIsbn13 !== operation.request.preferredIsbn13
              )
                return;
              await getRepository(BookRequestSearch).manager.transaction(
                async (manager) => {
                  await manager
                    .getRepository(BookRequestSearch)
                    .update(operation.id, recovered);
                  Object.assign(operation, recovered);
                  operation.request = request;
                  await this.storeBookServiceLink(operation, local, manager);
                }
              );
            })
        );
        return;
      }
    }

    const lookup = await readarr.lookupBookByProviderIdentity(
      providerBookId,
      providerEditionId
    );
    if (!lookup) {
      await this.setState(operation, 'pending');
      return;
    }

    const localEditionId = localEditionIdFrom(
      operation.request.preferredEditionId
    );
    const lookupBookId = (lookup as { id?: unknown }).id;
    if (
      localEditionId !== undefined &&
      !lookup.editions?.some((edition) => edition.id === localEditionId) &&
      typeof lookupBookId === 'number' &&
      Number.isSafeInteger(lookupBookId) &&
      lookupBookId > 0
    ) {
      lookup.editions = await readarr.getEditions(lookupBookId);
    }

    const addOptions = this.buildPendingAddOptions(
      operation,
      server,
      lookup,
      providerBookId,
      providerEditionId
    );
    if (!addOptions) {
      await this.setState(operation, 'pending');
      return;
    }

    const result = await readarr.addBook(addOptions);
    if (result.pending) {
      await getRepository(BookRequestSearch).update(operation.id, {
        bookId: null,
        commandId: null,
        pendingId: result.pendingId ?? null,
        pendingAttemptCount: null,
        pendingMaxAttempts: null,
        pendingNextAttemptAt: null,
        providerBookId: result.foreignBookId || providerBookId,
        providerEditionId,
        createdBook: false,
        createdAuthor: false,
        state: 'pending',
        providerManagedSearch: false,
        updatedAt: new Date(),
      });
      operation.bookId = null;
      operation.commandId = null;
      operation.pendingId = result.pendingId ?? null;
      operation.pendingAttemptCount = null;
      operation.pendingMaxAttempts = null;
      operation.pendingNextAttemptAt = null;
      operation.providerBookId = result.foreignBookId || providerBookId;
      operation.providerEditionId = providerEditionId;
      operation.createdBook = false;
      operation.createdAuthor = false;
      operation.state = 'pending';
      await this.storeBookServiceLink(operation, undefined);
      return;
    }
    const bookId = result.id;
    if (
      typeof bookId !== 'number' ||
      !Number.isSafeInteger(bookId) ||
      bookId <= 0
    ) {
      throw new Error('Bookshelf returned no book ID after its pending add.');
    }

    await getRepository(BookRequestSearch).update(operation.id, {
      bookId,
      commandId: null,
      pendingId: null,
      pendingAttemptCount: null,
      pendingMaxAttempts: null,
      pendingNextAttemptAt: null,
      providerBookId: result.foreignBookId || providerBookId,
      providerEditionId,
      authorId: result.authorId ?? result.author?.id ?? null,
      createdBook: result.createdBook,
      createdAuthor: result.createdAuthor,
      providerManagedSearch: true,
      state: 'monitoring',
      updatedAt: new Date(),
    });
    operation.bookId = bookId;
    operation.commandId = null;
    operation.pendingId = null;
    operation.pendingAttemptCount = null;
    operation.pendingMaxAttempts = null;
    operation.pendingNextAttemptAt = null;
    operation.providerBookId = result.foreignBookId || providerBookId;
    operation.providerEditionId = providerEditionId;
    operation.authorId = result.authorId ?? result.author?.id ?? null;
    operation.createdBook = result.createdBook;
    operation.createdAuthor = result.createdAuthor;
    operation.providerManagedSearch = true;
    operation.state = 'monitoring';
    await this.storeBookServiceLink(operation, result);
  }

  private getPendingFormatStatus(
    pendingImport: ReadarrPendingAuthorImport | undefined,
    format: 'ebook' | 'audiobook'
  ): string | undefined {
    if (!pendingImport) return undefined;
    return normalize(
      format === 'audiobook'
        ? (pendingImport.audiobookStatus ?? pendingImport.overallStatus)
        : (pendingImport.ebookStatus ?? pendingImport.overallStatus)
    );
  }

  private buildPendingAddOptions(
    operation: BookRequestSearch,
    server: ReadarrSettings,
    book: ReadarrBookLookupResult,
    providerBookId: string,
    providerEditionId?: string
  ) {
    const savedTarget = operation.request.serviceTargets?.find(
      (target) =>
        target.serviceType === 'readarr' &&
        target.format === operation.format &&
        target.serverId === operation.serviceId
    );
    const rootFolder = savedTarget?.rootFolder ?? server.activeDirectory;
    const qualityProfileId = savedTarget?.profileId ?? server.activeProfileId;
    const metadataProfileId =
      savedTarget?.metadataProfileId ?? server.activeMetadataProfileId ?? 1;
    const tags = [...(savedTarget?.tags ?? server.tags ?? [])];
    const preferredIsbn = normalizeValidIsbn(
      operation.request.preferredIsbn13 ?? undefined
    );
    const targetEditionId =
      providerEditionId ?? operation.request.preferredEditionId ?? undefined;
    const localEditionId = localEditionIdFrom(targetEditionId);
    const editions = book.editions ?? [];
    const requestedEdition = editions.find((edition) =>
      localEditionId !== undefined
        ? edition.id === localEditionId
        : (targetEditionId &&
            (normalize(edition.foreignEditionId) ===
              normalize(targetEditionId) ||
              sameEditionId(edition.foreignEditionId, targetEditionId))) ||
          (preferredIsbn &&
            normalizeValidIsbn(edition.isbn13) === preferredIsbn)
    );

    if ((targetEditionId || preferredIsbn) && !requestedEdition) {
      return undefined;
    }

    return {
      ...book,
      mediaType: operation.format,
      monitored: true,
      qualityProfileId,
      metadataProfileId,
      rootFolderPath: rootFolder,
      tags,
      author: book.author
        ? {
            ...book.author,
            rootFolderPath: rootFolder,
            qualityProfileId,
            metadataProfileId,
            monitored: true,
            monitorNewItems: 'none',
            addOptions: {
              monitor: 'none',
              searchForMissingBooks: false,
              booksToMonitor: [providerBookId],
            },
            manualAdd: true,
          }
        : book.author,
      editions: editions.map((edition) => ({
        ...edition,
        monitored: requestedEdition
          ? edition === requestedEdition
          : edition.monitored,
      })),
      useRequestedEdition: !!requestedEdition,
      addOptions: { searchForNewBook: true },
    };
  }

  private async getProviderBookId(
    operation: BookRequestSearch
  ): Promise<string | undefined> {
    if (operation.providerBookId?.trim()) return operation.providerBookId;

    const identifier = await getRepository(MediaIdentifier).findOne({
      where: {
        media: { id: operation.request.media.id },
        provider: MediaIdentifierProvider.READARR,
      },
    });
    if (!identifier?.value.trim()) return undefined;

    operation.providerBookId = identifier.value;
    await getRepository(BookRequestSearch).update(operation.id, {
      providerBookId: identifier.value,
    });
    return identifier.value;
  }

  private async getBookAfterSearch(
    operation: BookRequestSearch,
    readarr: ReadarrAPI,
    providerBookId?: string,
    providerEditionId?: string,
    knownCurrentBook?: ReadarrBook | null
  ): Promise<ReadarrBook | undefined> {
    const currentBook =
      knownCurrentBook !== undefined
        ? knownCurrentBook
        : await this.getTrackedBook(operation, readarr);
    if (
      currentBook &&
      (!providerBookId ||
        readarr.matchesBookProviderIdentity(
          currentBook,
          providerBookId,
          providerEditionId,
          readarr.getKnownBookIdentityAliases(providerBookId, {
            formatScopedResponse: true,
          })
        ))
    ) {
      const canonicalBookId = currentBook.foreignBookId?.trim();
      if (
        providerBookId &&
        canonicalBookId &&
        canonicalBookId.includes(':') &&
        canonicalBookId.toLowerCase() !==
          operation.providerBookId?.trim().toLowerCase()
      ) {
        await getRepository(BookRequestSearch).update(operation.id, {
          providerBookId: canonicalBookId,
          updatedAt: new Date(),
        });
        operation.providerBookId = canonicalBookId;
      }
      return currentBook;
    }
    if (!providerBookId) return currentBook ?? undefined;

    const recoveredBook = await this.lookupWithBackoff(
      `${operation.serviceId}:${operation.format}`,
      () =>
        readarr.lookupBookByProviderIdentity(providerBookId, providerEditionId)
    );
    if (
      !recoveredBook?.id ||
      !Number.isSafeInteger(recoveredBook.id) ||
      recoveredBook.id <= 0
    ) {
      const missingBook = this.getMissingBookBackoff(operation);
      if (missingBook && Date.now() >= missingBook.retryAt) {
        this.deferMissingBook(operation);
      }
      return undefined;
    }

    this.missingBookBackoff.delete(operation.id);
    await getRepository(BookRequestSearch).update(operation.id, {
      bookId: recoveredBook.id,
      providerBookId,
      providerEditionId: providerEditionId ?? null,
      updatedAt: new Date(),
    });
    operation.bookId = recoveredBook.id;
    operation.providerBookId = providerBookId;
    operation.providerEditionId = providerEditionId ?? null;
    await this.storeBookServiceLink(operation, recoveredBook);
    return recoveredBook as ReadarrBook;
  }

  /**
   * Read the service book this operation tracks. A book deleted from the
   * service (404, or ChaptarrNG's missing-row 500) falls back to the book the
   * media currently links for this format and service. With no usable
   * fallback the stale ID is dropped and provider recovery backs off instead
   * of failing every reconciliation cycle.
   */
  private async getTrackedBook(
    operation: BookRequestSearch,
    readarr: ReadarrAPI
  ): Promise<ReadarrBook | null> {
    if (operation.bookId == null) return null;
    const trackedBook = await readarr.getBookIfExists(operation.bookId);
    if (trackedBook) return trackedBook;

    const missingBookId = operation.bookId;
    const media = operation.request.media;
    const linkedServiceId =
      operation.format === 'audiobook'
        ? media?.audiobookServiceId
        : media?.serviceId;
    const linkedBookId =
      operation.format === 'audiobook'
        ? media?.audiobookExternalServiceId
        : media?.externalServiceId;
    const fallbackBook =
      linkedServiceId === operation.serviceId &&
      typeof linkedBookId === 'number' &&
      Number.isSafeInteger(linkedBookId) &&
      linkedBookId > 0 &&
      linkedBookId !== missingBookId
        ? await readarr.getBookIfExists(linkedBookId)
        : null;
    const nextBookId = fallbackBook?.id ?? null;

    await getRepository(BookRequestSearch).update(operation.id, {
      bookId: nextBookId,
      commandId: null,
      updatedAt: new Date(),
    });
    operation.bookId = nextBookId;
    operation.commandId = null;

    if (fallbackBook) {
      this.missingBookBackoff.delete(operation.id);
      logger.info(
        'Tracked service book was removed; following the book linked to the media.',
        {
          label: 'Book Request Search',
          requestId: operation.requestId,
          serviceId: operation.serviceId,
          missingBookId,
          bookId: fallbackBook.id,
        }
      );
      return fallbackBook;
    }

    this.deferMissingBook(operation);
    logger.info(
      'Tracked service book was removed; recovering it by provider identity with backoff.',
      {
        label: 'Book Request Search',
        requestId: operation.requestId,
        serviceId: operation.serviceId,
        missingBookId,
      }
    );
    return null;
  }

  private getMissingBookBackoff(
    operation: BookRequestSearch
  ): { failures: number; retryAt: number } | undefined {
    const entry = this.missingBookBackoff.get(operation.id);
    // Bind the entry to this operation row, not just a reusable numeric ID.
    if (entry && entry.createdAt !== operation.createdAt?.getTime()) {
      this.missingBookBackoff.delete(operation.id);
      return undefined;
    }
    return entry;
  }

  private deferMissingBook(operation: BookRequestSearch): void {
    const failures = (this.getMissingBookBackoff(operation)?.failures ?? 0) + 1;
    this.missingBookBackoff.set(operation.id, {
      createdAt: operation.createdAt?.getTime(),
      failures,
      retryAt:
        Date.now() +
        Math.min(
          LOOKUP_BACKOFF_BASE_MS * 2 ** (failures - 1),
          LOOKUP_BACKOFF_MAX_MS
        ),
    });
  }

  private async lookupWithBackoff<T>(
    key: string,
    lookup: () => Promise<T>
  ): Promise<T> {
    const backoff = this.lookupBackoff.get(key);
    if (backoff && Date.now() < backoff.retryAt) {
      throw new LookupBackoffError(
        'Skipping book metadata lookup while the service recovers.'
      );
    }
    try {
      const result = await lookup();
      this.lookupBackoff.delete(key);
      return result;
    } catch (error) {
      const failures = (backoff?.failures ?? 0) + 1;
      this.lookupBackoff.set(key, {
        failures,
        retryAt:
          Date.now() +
          Math.min(
            LOOKUP_BACKOFF_BASE_MS * 2 ** (failures - 1),
            LOOKUP_BACKOFF_MAX_MS
          ),
      });
      throw error;
    }
  }

  private async waitForCatalogBook(
    operation: BookRequestSearch,
    providerBookId?: string
  ): Promise<void> {
    const updatedAt = new Date();
    await getRepository(BookRequestSearch).update(operation.id, {
      bookId: null,
      commandId: null,
      pendingId: null,
      providerBookId: providerBookId ?? null,
      createdBook: false,
      createdAuthor: false,
      state: 'pending',
      updatedAt,
    });
    operation.bookId = null;
    operation.commandId = null;
    operation.pendingId = null;
    operation.providerBookId = providerBookId ?? null;
    operation.createdBook = false;
    operation.createdAuthor = false;
    operation.state = 'pending';
    operation.updatedAt = updatedAt;
    await this.storeBookServiceLink(operation, undefined);
  }

  private async storeBookServiceLink(
    operation: BookRequestSearch,
    book: ReadarrBookLookupResult | undefined,
    manager?: EntityManager
  ): Promise<void> {
    const providerBookId = operation.providerBookId ?? book?.foreignBookId;
    const externalServiceId = book?.id ?? null;
    const externalServiceSlug =
      book?.titleSlug ?? providerBookId ?? book?.title ?? null;
    const media = operation.request.media;
    const mediaPatch: Partial<Media> = {};
    if (operation.format === 'audiobook') {
      mediaPatch.audiobookServiceId = operation.serviceId;
      mediaPatch.audiobookExternalServiceId = externalServiceId;
      mediaPatch.audiobookExternalServiceSlug = externalServiceSlug;
    } else {
      mediaPatch.serviceId = operation.serviceId;
      mediaPatch.externalServiceId = externalServiceId;
      mediaPatch.externalServiceSlug = externalServiceSlug;
    }
    await (manager?.getRepository(Media) ?? getRepository(Media)).update(
      media.id,
      mediaPatch
    );
    Object.assign(media, mediaPatch);

    const targets = operation.request.serviceTargets ?? [];
    const target: MediaRequestServiceTarget = {
      serviceType: 'readarr',
      format: operation.format,
      serverId: operation.serviceId,
      externalServiceId,
      externalServiceSlug,
    };
    const targetIndex = targets.findIndex(
      (candidate) =>
        candidate.serviceType === target.serviceType &&
        candidate.format === target.format &&
        candidate.serverId === target.serverId
    );
    const nextTargets =
      targetIndex === -1
        ? [...targets, target]
        : targets.map((candidate, index) =>
            index === targetIndex ? { ...candidate, ...target } : candidate
          );
    await (
      manager?.getRepository(MediaRequest) ?? getRepository(MediaRequest)
    ).update(operation.requestId, {
      serviceTargets: nextTargets,
    });
    operation.request.serviceTargets = nextTargets;
  }

  private async storeBinderyBookServiceLink(
    operation: BookRequestSearch,
    bookId: number
  ): Promise<void> {
    const externalServiceSlug = operation.providerBookId ?? String(bookId);
    const media = operation.request.media;
    const mediaPatch: Partial<Media> =
      operation.format === 'audiobook'
        ? {
            audiobookServiceId: operation.serviceId,
            audiobookExternalServiceId: bookId,
            audiobookExternalServiceSlug: externalServiceSlug,
          }
        : {
            serviceId: operation.serviceId,
            externalServiceId: bookId,
            externalServiceSlug,
          };
    await getRepository(Media).update(media.id, mediaPatch);
    Object.assign(media, mediaPatch);

    const targets = operation.request.serviceTargets ?? [];
    const target: MediaRequestServiceTarget = {
      serviceType: 'readarr',
      format: operation.format,
      serverId: operation.serviceId,
      externalServiceId: bookId,
      externalServiceSlug,
    };
    const targetIndex = targets.findIndex(
      (candidate) =>
        candidate.serviceType === target.serviceType &&
        candidate.format === target.format &&
        candidate.serverId === target.serverId
    );
    const nextTargets =
      targetIndex === -1
        ? [...targets, target]
        : targets.map((candidate, index) =>
            index === targetIndex ? { ...candidate, ...target } : candidate
          );
    await getRepository(MediaRequest).update(operation.requestId, {
      serviceTargets: nextTargets,
    });
    operation.request.serviceTargets = nextTargets;
  }

  private async failBinderyRequest(
    operation: BookRequestSearch,
    message: string
  ): Promise<void> {
    const repository = getRepository(BookRequestSearch);
    const relatedOperations =
      operation.binderyRequestId == null && operation.bookorbitRequestId == null
        ? [operation]
        : operation.bookorbitRequestId != null
          ? [operation]
          : await repository.find({
              where: {
                requestId: operation.requestId,
                serviceId: operation.serviceId,
                binderyRequestId: operation.binderyRequestId!,
              },
            });
    const targets = operation.request.serviceTargets ?? [];
    const failedFormats = new Set(
      relatedOperations.map((related) => related.format)
    );
    const mediaPatch: Partial<Media> = {};
    if (failedFormats.has('ebook')) {
      mediaPatch.serviceId = null;
      mediaPatch.externalServiceId = null;
      mediaPatch.externalServiceSlug = null;
    }
    if (failedFormats.has('audiobook')) {
      mediaPatch.audiobookServiceId = null;
      mediaPatch.audiobookExternalServiceId = null;
      mediaPatch.audiobookExternalServiceSlug = null;
    }
    if (Object.keys(mediaPatch).length > 0) {
      await getRepository(Media).update(operation.request.media.id, mediaPatch);
      Object.assign(operation.request.media, mediaPatch);
    }
    const nextTargets = targets.map((target) =>
      target.serviceType === 'readarr' &&
      target.serverId === operation.serviceId &&
      failedFormats.has(target.format as 'ebook' | 'audiobook')
        ? { ...target, externalServiceId: null, externalServiceSlug: null }
        : target
    );
    await getRepository(MediaRequest).update(operation.requestId, {
      serviceTargets: nextTargets,
    });
    operation.request.serviceTargets = nextTargets;

    for (const related of relatedOperations) {
      await repository.update(related.id, {
        binderyRequestId: null,
        bookorbitRequestId: null,
        state: 'failed',
        updatedAt: new Date(),
      });
      related.binderyRequestId = null;
      related.bookorbitRequestId = null;
      related.state = 'failed';
    }
    await this.finalizeRequest(operation.requestId, {
      stage: RequestStatusStage.FAILED,
      message,
    });
  }

  private async setState(
    operation: BookRequestSearch,
    state: BookRequestSearch['state']
  ): Promise<void> {
    if (operation.state === state) return;
    await getRepository(BookRequestSearch).update(operation.id, {
      state,
      updatedAt: new Date(),
    });
    operation.state = state;
    if (state === 'available')
      await this.publishAvailableOperations(operation.request.media.id, [
        operation,
      ]);
  }

  private async publishAvailableOperations(
    mediaId: number,
    operations: BookRequestSearch[]
  ): Promise<Media> {
    const repository = getRepository(Media);
    const media = await repository.findOneOrFail({
      where: { id: mediaId },
      relations: { identifiers: true },
    });
    return runMediaEntityMutation(media, async () => {
      const current = await repository.findOneByOrFail({ id: mediaId });
      for (const operation of operations) {
        if (operation.state === 'available')
          recordBookFileAvailability(
            current,
            operation.format,
            operation.serviceId,
            true
          );
      }
      current.status = MediaStatus.AVAILABLE;
      return repository.save(current);
    });
  }

  private async finishWithoutRelease(
    operation: BookRequestSearch,
    readarr: ReadarrAPI,
    stage: RequestStatusStage.UNAVAILABLE | RequestStatusStage.FAILED,
    message: string
  ): Promise<void> {
    if (operation.createdBook && operation.bookId != null) {
      await readarr.removeBook(operation.bookId, { deleteFiles: false });
    }

    if (operation.createdAuthor && operation.authorId) {
      const remainingBooks = await readarr.getBooksByAuthor(operation.authorId);
      if (remainingBooks.length === 0) {
        await readarr.removeAuthor(operation.authorId, { deleteFiles: true });
      }
    }

    const media = operation.request.media;
    const mediaPatch: Partial<Media> = {};
    if (operation.format === 'audiobook') {
      mediaPatch.audiobookServiceId = null;
      mediaPatch.audiobookExternalServiceId = null;
      mediaPatch.audiobookExternalServiceSlug = null;
    } else {
      mediaPatch.serviceId = null;
      mediaPatch.externalServiceId = null;
      mediaPatch.externalServiceSlug = null;
    }
    await getRepository(Media).update(media.id, mediaPatch);
    const targets = operation.request.serviceTargets ?? [];
    const nextTargets = targets.map((target) =>
      target.serviceType === 'readarr' &&
      target.format === operation.format &&
      target.serverId === operation.serviceId
        ? {
            ...target,
            externalServiceId: null,
            externalServiceSlug: null,
          }
        : target
    );
    await getRepository(MediaRequest).update(operation.requestId, {
      serviceTargets: nextTargets,
    });
    operation.request.serviceTargets = nextTargets;
    await this.setState(
      operation,
      stage === RequestStatusStage.FAILED ? 'failed' : 'unavailable'
    );
    await this.finalizeRequest(operation.requestId, { stage, message });
  }

  private async finalizeRequest(
    requestId: number,
    detail?: {
      stage: RequestStatusStage.UNAVAILABLE | RequestStatusStage.FAILED;
      message: string;
    }
  ): Promise<void> {
    return runWithRequestAdmission(
      [getRequestMutationAdmissionKey(requestId)],
      () => this.finalizeLockedRequest(requestId, detail)
    );
  }

  private async finalizeLockedRequest(
    requestId: number,
    detail?: {
      stage: RequestStatusStage.UNAVAILABLE | RequestStatusStage.FAILED;
      message: string;
    }
  ): Promise<void> {
    const operations = await getRepository(BookRequestSearch).find({
      where: { requestId },
    });
    if (
      operations.length === 0 ||
      operations.some((item) => !terminalOperationStates.has(item.state))
    ) {
      return;
    }

    const request = await getRepository(MediaRequest).findOne({
      where: { id: requestId },
      relations: { media: true },
    });
    if (
      !request ||
      ![MediaRequestStatus.APPROVED, MediaRequestStatus.COMPLETED].includes(
        request.status
      )
    ) {
      await getRepository(BookRequestSearch).delete({ requestId });
      return;
    }

    const failed = operations.find((item) => item.state === 'failed');
    const unavailable = operations.find((item) => item.state === 'unavailable');
    const terminalFailure = failed ?? unavailable;
    if (!terminalFailure) {
      // The full media save publishes file observations before request history
      // and notifications inspect the selected recording's completion.
      request.media = await this.publishAvailableOperations(
        request.media.id,
        operations
      );
      if (isProviderBookEdition(request.preferredEditionId)) {
        request.status = MediaRequestStatus.COMPLETED;
        request.failureReason = null;
        request.serviceTargets = request.serviceTargets?.map((target) =>
          operations.some(
            (operation) =>
              target.serviceType === 'readarr' &&
              target.serverId === operation.serviceId &&
              target.format === operation.format
          )
            ? { ...target, status: MediaStatus.AVAILABLE }
            : target
        );
        // The request admission lock is shared with cancellation. Save the full
        // entity so the existing transactional notification outbox and status
        // history subscribers observe this exact recording's completion.
        await getRepository(MediaRequest).save(request);
      }
      // Publish availability before removing the operation. Otherwise the
      // status projection loses its authoritative tracking state and falls
      // back to "Adding to library" until the next availability scan.
      await getRepository(BookRequestSearch).delete({ requestId });
      return;
    }

    await getRepository(BookRequestSearch).delete({ requestId });

    const stage = failed
      ? RequestStatusStage.FAILED
      : RequestStatusStage.UNAVAILABLE;
    await getRepository(MediaRequest).update(requestId, {
      status: failed ? MediaRequestStatus.FAILED : MediaRequestStatus.APPROVED,
    });
    if (
      !operations.some((item) => item.state === 'available') &&
      request.media.status !== MediaStatus.AVAILABLE
    ) {
      await getRepository(Media).update(request.media.id, {
        status: MediaStatus.UNKNOWN,
      });
    }
    await recordRequestStatusOverride(
      requestId,
      stage,
      detail?.stage === stage
        ? detail.message
        : failed
          ? 'The request could not be completed.'
          : 'No usable edition is available from the connected book service. Check the requested edition and the service catalog or acquisition sources, then retry when they are ready.',
      detail?.stage === stage
        ? undefined
        : failed
          ? 'couldNotComplete'
          : 'bookUnavailable'
    );
  }
}

const bookRequestSearchManager = new BookRequestSearchManager();

export default bookRequestSearchManager;
