import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import dataSource from '@server/datasource';
import { getSettings } from '@server/lib/settings';
import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import type { DownloadingItem } from './downloadtracker';
import downloadTracker from './downloadtracker';
import {
  GRAB_QUEUE_LAG_MS,
  MEMBER_REQUEST_APPROVED_MESSAGE,
  MEMBER_REQUEST_FAILED_MESSAGE,
  MEMBER_REQUEST_QUEUED_MESSAGE,
  MEMBER_REQUEST_SEARCHING_DELAYED_MESSAGE,
  MEMBER_REQUEST_SEARCHING_LONG_DELAYED_MESSAGE,
  MEMBER_REQUEST_SEARCHING_MESSAGE,
  MEMBER_REQUEST_UNAVAILABLE_MESSAGE,
  QUEUE_FAILURE_FORGET_MS,
  QUEUE_FAILURE_PERSIST_MS,
  RequestStatusStage,
  SEARCHING_DELAY_MS,
  SEARCHING_LONG_DELAY_MS,
  getRequestStatus,
  getRequestStatusHistory,
  getRequestStatusMessageKey,
  requestStatusForViewer,
  resetQueueFailureMemory,
  sortRequestStatusHistoryEvents,
  withoutSupersededFailures,
} from './requestStatus';

const date = new Date('2026-01-01T00:00:00.000Z');

const request = (overrides: Record<string, unknown> = {}) => ({
  id: 1,
  status: MediaRequestStatus.APPROVED,
  type: MediaType.MOVIE,
  is4k: false,
  bookFormat: null,
  createdAt: date,
  updatedAt: date,
  requestedBy: { id: 2 },
  media: {
    id: 3,
    mediaType: MediaType.MOVIE,
    status: MediaStatus.PROCESSING,
    status4k: MediaStatus.UNKNOWN,
    serviceId: 10,
    externalServiceId: 20,
    serviceId4k: null,
    externalServiceId4k: null,
    audiobookServiceId: null,
    audiobookExternalServiceId: null,
    seasons: [],
  },
  seasons: [],
  ...overrides,
});

const download = (
  overrides: Partial<DownloadingItem> = {}
): DownloadingItem => ({
  mediaType: MediaType.MOVIE,
  externalId: 20,
  size: 1_000,
  sizeLeft: 250,
  status: 'downloading',
  timeLeft: '00:10:00',
  estimatedCompletionTime: new Date('2026-01-01T00:10:00.000Z'),
  title: 'Example',
  downloadId: 'download-1',
  ...overrides,
});

test('built-in request status explanations expose locale keys and preserve dynamic provider text', () => {
  const pending = getRequestStatus(
    request({ status: MediaRequestStatus.PENDING })
  );
  assert.equal(pending.messageKey, 'waitingForApproval');
  assert.equal(
    getRequestStatusMessageKey(
      'Radarr reported: custom queue status from the configured server.'
    ),
    undefined
  );
  assert.equal(
    getRequestStatusMessageKey('The media is being added to your library.'),
    'addingToLibrary'
  );
  assert.equal(
    getRequestStatusMessageKey(
      'Bindery declined this request. Ask an administrator to review it in Bindery, then retry here if the book is still wanted.'
    ),
    'binderyDeclined'
  );
  assert.equal(
    getRequestStatusMessageKey(
      'Bindery no longer has the linked request. Ask an administrator to check Bindery, then retry here if the book is still wanted.'
    ),
    'binderyRequestMissing'
  );
});

test('a request stays requested or approved while its media row is linking', () => {
  const pending = getRequestStatus(
    request({
      media: null,
      status: MediaRequestStatus.PENDING,
    }) as unknown as Parameters<typeof getRequestStatus>[0]
  );
  const awaitingDispatch = getRequestStatus(
    request({ media: null }) as unknown as Parameters<
      typeof getRequestStatus
    >[0],
    { dispatchPending: true }
  );

  assert.equal(pending.stage, RequestStatusStage.REQUESTED);
  assert.equal(awaitingDispatch.stage, RequestStatusStage.APPROVED);
});

test('pending Bindery approval has a localized, actionable request status', () => {
  const status = getRequestStatus(request({ type: MediaType.BOOK }), {
    bookSearchState: 'pending',
    binderyRequestPending: true,
  });

  assert.equal(status.stage, RequestStatusStage.SEARCHING);
  assert.equal(status.messageKey, 'waitingForBinderyApproval');
  assert.match(
    status.message,
    /Auto-approve requests for this account in Bindery/
  );
});

test('request lifecycle uses authoritative queue progress and never invents a percentage', () => {
  const awaitingDispatch = request({
    media: {
      ...request().media,
      serviceId: null,
      externalServiceId: null,
    },
  });
  assert.equal(
    getRequestStatus(request({ status: MediaRequestStatus.PENDING }), {
      dispatchPending: true,
    }).stage,
    RequestStatusStage.REQUESTED
  );
  assert.equal(
    getRequestStatus(awaitingDispatch, { dispatchPending: true }).stage,
    RequestStatusStage.APPROVED
  );
  assert.equal(
    getRequestStatus(awaitingDispatch, { dispatchPending: false }).stage,
    RequestStatusStage.SEARCHING
  );

  const downloading = getRequestStatus(request(), {
    downloads: [download()],
  });
  assert.equal(downloading.stage, RequestStatusStage.DOWNLOADING);
  assert.equal(downloading.percent, 75);
  assert.equal(downloading.size, 1_000);
  assert.equal(downloading.sizeLeft, 250);

  const unknownProgress = getRequestStatus(request(), {
    downloads: [download({ size: 0, sizeLeft: 0 })],
  });
  assert.equal(unknownProgress.stage, RequestStatusStage.DOWNLOADING);
  assert.equal(unknownProgress.percent, null);

  const mixedProgress = getRequestStatus(request(), {
    downloads: [download(), download({ size: 0, sizeLeft: 0 })],
  });
  assert.equal(mixedProgress.stage, RequestStatusStage.DOWNLOADING);
  assert.equal(mixedProgress.percent, null);
  assert.equal(mixedProgress.size, null);

  assert.equal(
    getRequestStatus(request(), {
      downloads: [download({ status: 'importPending' })],
    }).stage,
    RequestStatusStage.IMPORTING
  );
  // a failed queue item is a failure once it has stayed failed
  resetQueueFailureMemory();
  const failedAt = Date.parse('2026-01-01T00:00:00.000Z');
  assert.equal(
    getRequestStatus(request(), {
      downloads: [download({ status: 'failed' })],
      now: failedAt,
    }).stage,
    RequestStatusStage.DOWNLOADING
  );
  assert.equal(
    getRequestStatus(request(), {
      downloads: [download({ status: 'failed' })],
      now: failedAt + QUEUE_FAILURE_PERSIST_MS,
    }).stage,
    RequestStatusStage.FAILED
  );
  resetQueueFailureMemory();
});

test('linked video requests without transfer evidence wait instead of claiming a library import', () => {
  for (const type of [MediaType.MOVIE, MediaType.TV]) {
    for (const is4k of [false, true]) {
      for (const status of [
        MediaStatus.PROCESSING,
        MediaStatus.PARTIALLY_AVAILABLE,
      ]) {
        for (const requestStatus of [
          MediaRequestStatus.APPROVED,
          MediaRequestStatus.COMPLETED,
        ]) {
          const videoRequest = request({
            type,
            is4k,
            status: requestStatus,
            media: {
              ...request().media,
              mediaType: type,
              status: is4k ? MediaStatus.UNKNOWN : status,
              status4k: is4k ? status : MediaStatus.UNKNOWN,
              serviceId: is4k ? null : 10,
              externalServiceId: is4k ? null : 20,
              serviceId4k: is4k ? 11 : null,
              externalServiceId4k: is4k ? 21 : null,
            },
            seasons: type === MediaType.TV ? [{ seasonNumber: 1 }] : [],
          });
          const result = getRequestStatus(videoRequest, { downloads: [] });
          assert.equal(result.stage, RequestStatusStage.SEARCHING);
          assert.equal(
            result.message,
            'Waiting for a usable release. No active download or import is currently reported.'
          );
          assert.equal(result.downloadCount, 0);
          assert.equal(result.percent, null);
          assert.equal(result.isTerminal, false);
        }
      }
    }
  }
});

test('linked video requests still waiting for dispatch remain approved', () => {
  assert.equal(
    getRequestStatus(request(), { downloads: [], dispatchPending: true }).stage,
    RequestStatusStage.APPROVED
  );
});

test('an old false library event cannot keep an unfulfilled movie in the library stage', () => {
  const result = getRequestStatus(request(), {
    downloads: [],
    latestEvent: {
      id: 1,
      requestId: 1,
      requestedById: 2,
      mediaId: 3,
      mediaType: MediaType.MOVIE,
      stage: RequestStatusStage.LIBRARY,
      attempt: 0,
      format: null,
      service: 'Radarr',
      fingerprint: 'old-library-event',
      message: 'The media is being added to your library.',
      percent: null,
      size: null,
      sizeLeft: null,
      estimatedCompletionTime: null,
      downloadCount: 0,
      downloadId: null,
      createdAt: date,
    },
  });
  assert.equal(result.stage, RequestStatusStage.SEARCHING);
  assert.equal(result.downloadCount, 0);
});

test('music remains importing after its download leaves the queue until Lidarr confirms files', () => {
  const musicRequest = request({
    type: MediaType.MUSIC,
    media: {
      ...request().media,
      mediaType: MediaType.MUSIC,
      status: MediaStatus.PROCESSING,
    },
  });

  assert.equal(
    getRequestStatus(musicRequest, { downloads: [] }).stage,
    RequestStatusStage.SEARCHING
  );

  assert.equal(
    getRequestStatus(musicRequest, {
      downloads: [],
      latestEvent: {
        id: 1,
        requestId: 1,
        requestedById: 2,
        mediaId: 3,
        mediaType: MediaType.MUSIC,
        stage: RequestStatusStage.DOWNLOADING,
        attempt: 1,
        format: null,
        service: 'Lidarr',
        fingerprint: 'downloading:1',
        message: 'A usable release is downloading.',
        percent: 100,
        size: 1_000,
        sizeLeft: 0,
        estimatedCompletionTime: date,
        downloadCount: 1,
        downloadId: 'music-download',
        createdAt: new Date(date.getTime() + 1_000),
      },
    }).stage,
    RequestStatusStage.IMPORTING
  );

  assert.equal(
    getRequestStatus(musicRequest, {
      downloads: [],
      servarrHistory: {
        stage: 'grabbed',
        observedAt: new Date(date.getTime() + 1_000),
        downloadId: 'fast-music-download',
      },
    }).stage,
    RequestStatusStage.IMPORTING
  );

  assert.equal(
    getRequestStatus(musicRequest, {
      downloads: [download({ mediaType: MediaType.MUSIC })],
      servarrHistory: {
        stage: 'grabbed',
        observedAt: new Date(date.getTime() + 1_000),
      },
    }).stage,
    RequestStatusStage.DOWNLOADING
  );
});

test('music reports no release found after Lidarr completes a search with no grab', () => {
  const musicRequest = request({
    type: MediaType.MUSIC,
    media: {
      ...request().media,
      mediaType: MediaType.MUSIC,
      status: MediaStatus.PROCESSING,
    },
  });

  const status = getRequestStatus(musicRequest, {
    downloads: [],
    musicSearchTime: new Date('2026-01-01T00:00:01.000Z'),
  });

  assert.equal(status.stage, RequestStatusStage.UNAVAILABLE);
  assert.equal(
    status.message,
    'No release found. Use an interactive search in Lidarr.'
  );
  assert.equal(status.needsAttention, true);
});

test('music ignores a Lidarr search that predates the current request', () => {
  const musicRequest = request({
    type: MediaType.MUSIC,
    updatedAt: new Date('2026-01-01T00:01:00.000Z'),
    media: {
      ...request().media,
      mediaType: MediaType.MUSIC,
      status: MediaStatus.PROCESSING,
    },
  });

  assert.equal(
    getRequestStatus(musicRequest, {
      downloads: [],
      musicSearchTime: new Date('2026-01-01T00:00:30.000Z'),
    }).stage,
    RequestStatusStage.SEARCHING
  );
});

test('Arr import-pending queue details remain importing instead of failing', () => {
  const importPending = download({
    status: 'completed',
    trackedDownloadStatus: 'warning',
    trackedDownloadState: 'importPending',
  });
  assert.equal(
    getRequestStatus(request(), { downloads: [importPending] }).stage,
    RequestStatusStage.IMPORTING
  );

  const importPendingWithError = download({
    status: 'completed',
    trackedDownloadStatus: 'error',
    trackedDownloadState: 'importPending',
  });
  assert.equal(
    getRequestStatus(request(), {
      downloads: [importPendingWithError],
    }).stage,
    RequestStatusStage.IMPORTING
  );

  const importFailed = download({
    status: 'completed',
    sizeLeft: 0,
    trackedDownloadStatus: 'error',
    trackedDownloadState: 'importFailed',
  });
  resetQueueFailureMemory();
  const seenAt = Date.parse('2026-01-01T00:00:00.000Z');
  // the *arr retries the import: still importing, not "We couldn't get this one"
  assert.equal(
    getRequestStatus(request(), { downloads: [importFailed], now: seenAt })
      .stage,
    RequestStatusStage.IMPORTING
  );
  assert.equal(
    getRequestStatus(request(), {
      downloads: [importFailed],
      now: seenAt + QUEUE_FAILURE_PERSIST_MS - 1,
    }).stage,
    RequestStatusStage.IMPORTING
  );
  // it stayed failed: now it is a failure
  assert.equal(
    getRequestStatus(request(), {
      downloads: [importFailed],
      now: seenAt + QUEUE_FAILURE_PERSIST_MS,
    }).stage,
    RequestStatusStage.FAILED
  );
  resetQueueFailureMemory();
});

test('a queue failure that clears starts its wait again next time', () => {
  resetQueueFailureMemory();
  const start = Date.parse('2026-01-01T00:00:00.000Z');
  const failing = download({
    status: 'completed',
    trackedDownloadState: 'importFailed',
  });
  const recovered = download({
    status: 'completed',
    trackedDownloadState: 'importPending',
  });
  getRequestStatus(request(), { downloads: [failing], now: start });
  getRequestStatus(request(), { downloads: [recovered], now: start + 60_000 });
  assert.equal(
    getRequestStatus(request(), {
      downloads: [failing],
      now: start + QUEUE_FAILURE_PERSIST_MS + 60_000,
    }).stage,
    RequestStatusStage.IMPORTING
  );
  resetQueueFailureMemory();
});

test('a queue failure that left the queue or expired without refresh starts a fresh wait', () => {
  resetQueueFailureMemory();
  const start = Date.parse('2026-01-01T00:00:00.000Z');
  const failing = download({
    status: 'completed',
    trackedDownloadState: 'importFailed',
  });

  assert.equal(
    getRequestStatus(request(), { downloads: [failing], now: start }).stage,
    RequestStatusStage.IMPORTING
  );
  // Item leaves the queue (e.g. cancelled) and is later re-grabbed with the same downloadId.
  getRequestStatus(request(), { downloads: [], now: start + 60_000 });
  assert.equal(
    getRequestStatus(request(), {
      downloads: [failing],
      now: start + QUEUE_FAILURE_PERSIST_MS,
    }).stage,
    RequestStatusStage.IMPORTING
  );
  assert.equal(
    getRequestStatus(request(), {
      downloads: [failing],
      now: start + QUEUE_FAILURE_PERSIST_MS * 2,
    }).stage,
    RequestStatusStage.FAILED
  );

  // A rarely opened request still reaches Failed: the first sighting is kept
  // between checks that are further apart than the persistence window.
  resetQueueFailureMemory();
  assert.equal(
    getRequestStatus(request(), { downloads: [failing], now: start }).stage,
    RequestStatusStage.IMPORTING
  );
  assert.equal(
    getRequestStatus(request(), {
      downloads: [failing],
      now: start + QUEUE_FAILURE_PERSIST_MS + 60_000,
    }).stage,
    RequestStatusStage.FAILED
  );

  // A failure nobody has looked at for a day is forgotten and starts a fresh wait.
  resetQueueFailureMemory();
  getRequestStatus(request(), { downloads: [failing], now: start });
  assert.equal(
    getRequestStatus(request(), {
      downloads: [failing],
      now: start + QUEUE_FAILURE_FORGET_MS + 60_000,
    }).stage,
    RequestStatusStage.IMPORTING
  );
  resetQueueFailureMemory();
});

test('a fresh failed grab waits in downloading for the *arr to try again', () => {
  const observedAt = new Date('2026-01-01T00:05:00.000Z');
  const failedHistory = { stage: 'failed' as const, observedAt };
  const completedMovie = request({ status: MediaRequestStatus.COMPLETED });
  const downloadingBook = request({
    type: MediaType.BOOK,
    status: MediaRequestStatus.COMPLETED,
    media: {
      ...request().media,
      mediaType: MediaType.BOOK,
      status: MediaStatus.PROCESSING,
    },
  });
  const latestDownloading = {
    id: 5,
    stage: RequestStatusStage.DOWNLOADING,
    attempt: 1,
    createdAt: new Date(date.getTime() + 1_000),
  } as never;

  for (const target of [request(), completedMovie, downloadingBook]) {
    assert.equal(
      getRequestStatus(target, {
        downloads: [],
        servarrHistory: failedHistory,
        latestEvent: latestDownloading,
        now: observedAt.getTime() + 60_000,
      }).stage,
      RequestStatusStage.DOWNLOADING
    );
    assert.equal(
      getRequestStatus(target, {
        downloads: [],
        servarrHistory: failedHistory,
        latestEvent: latestDownloading,
        now: observedAt.getTime() + QUEUE_FAILURE_PERSIST_MS,
      }).stage,
      RequestStatusStage.FAILED
    );
  }
});

test('a grab the download queue has not picked up yet is downloading, not importing', () => {
  const observedAt = new Date('2026-01-01T00:05:00.000Z');
  const grabbed = { stage: 'grabbed' as const, observedAt };
  assert.equal(
    getRequestStatus(request(), {
      downloads: [],
      servarrHistory: grabbed,
      now: observedAt.getTime() + 30_000,
    }).stage,
    RequestStatusStage.DOWNLOADING
  );
  assert.equal(
    getRequestStatus(request(), {
      downloads: [],
      servarrHistory: grabbed,
      now: observedAt.getTime() + GRAB_QUEUE_LAG_MS,
    }).stage,
    RequestStatusStage.IMPORTING
  );
});

test('a book just sent to the book service is searching, not being added to the library', () => {
  const bookRequest = request({
    type: MediaType.BOOK,
    bookFormat: 'audiobook',
    media: {
      ...request().media,
      mediaType: MediaType.BOOK,
      status: MediaStatus.PROCESSING,
      audiobookServiceId: 1,
      audiobookExternalServiceId: 5,
    },
  });
  assert.notEqual(
    getRequestStatus(bookRequest, { downloads: [] }).stage,
    RequestStatusStage.LIBRARY
  );
  // after its download left the queue it is being added
  assert.equal(
    getRequestStatus(bookRequest, {
      downloads: [],
      latestEvent: {
        id: 9,
        stage: RequestStatusStage.DOWNLOADING,
        attempt: 1,
        createdAt: new Date(date.getTime() + 1_000),
      } as never,
    }).stage,
    RequestStatusStage.LIBRARY
  );
});

test('History drops a failure the same attempt got past, keeps one that was retried', () => {
  // newest first, as the history query returns them
  const transient = [
    { id: 5, stage: 'available', attempt: 1 },
    { id: 4, stage: 'downloading', attempt: 1 },
    { id: 3, stage: 'failed', attempt: 1 },
    { id: 2, stage: 'downloading', attempt: 1 },
    { id: 1, stage: 'approved', attempt: 0 },
  ];
  assert.deepEqual(
    withoutSupersededFailures(transient).map((event) => event.id),
    [5, 4, 2, 1]
  );
  const retried = [
    { id: 4, stage: 'downloading', attempt: 2 },
    { id: 3, stage: 'searching', attempt: 2 },
    { id: 2, stage: 'failed', attempt: 1 },
    { id: 1, stage: 'downloading', attempt: 1 },
  ];
  assert.deepEqual(
    withoutSupersededFailures(retried).map((event) => event.id),
    [4, 3, 2, 1]
  );
  // the latest step is the failure: it stays
  assert.deepEqual(
    withoutSupersededFailures([
      { id: 2, stage: 'failed', attempt: 1 },
      { id: 1, stage: 'downloading', attempt: 1 },
    ]).map((event) => event.id),
    [2, 1]
  );
});

test('getRequestStatusHistory filters superseded failures before paging and counts total', async (t) => {
  const events = [
    {
      id: 4,
      requestId: 1,
      requestedById: 2,
      mediaId: 3,
      mediaType: MediaType.MOVIE,
      stage: RequestStatusStage.AVAILABLE,
      attempt: 1,
      format: null,
      service: 'Radarr',
      message: 'Available',
      messageKey: 'available',
      percent: 100,
      size: null,
      sizeLeft: null,
      estimatedCompletionTime: null,
      downloadCount: 0,
      downloadId: null,
      createdAt: date,
    },
    {
      id: 3,
      requestId: 1,
      requestedById: 2,
      mediaId: 3,
      mediaType: MediaType.MOVIE,
      stage: RequestStatusStage.DOWNLOADING,
      attempt: 1,
      format: null,
      service: 'Radarr',
      message: 'Downloading',
      messageKey: 'downloading',
      percent: 50,
      size: null,
      sizeLeft: null,
      estimatedCompletionTime: null,
      downloadCount: 1,
      downloadId: 'dl-1',
      createdAt: date,
    },
    {
      id: 2,
      requestId: 1,
      requestedById: 2,
      mediaId: 3,
      mediaType: MediaType.MOVIE,
      stage: RequestStatusStage.FAILED,
      attempt: 1,
      format: null,
      service: 'Radarr',
      message: 'Failed',
      messageKey: 'downloadImportFailed',
      percent: null,
      size: null,
      sizeLeft: null,
      estimatedCompletionTime: null,
      downloadCount: 0,
      downloadId: 'dl-1',
      createdAt: date,
    },
    {
      id: 1,
      requestId: 1,
      requestedById: 2,
      mediaId: 3,
      mediaType: MediaType.MOVIE,
      stage: RequestStatusStage.APPROVED,
      attempt: 0,
      format: null,
      service: 'Radarr',
      message: 'Approved',
      messageKey: 'approvedForProcessing',
      percent: null,
      size: null,
      sizeLeft: null,
      estimatedCompletionTime: null,
      downloadCount: 0,
      downloadId: null,
      createdAt: date,
    },
  ];
  t.after(() => mock.restoreAll());
  mock.method(dataSource, 'getRepository', () => ({
    find: async () => events,
  }));

  const page1 = await getRequestStatusHistory(1, 2, 0);
  assert.deepEqual(
    page1.results.map((event) => event.id),
    [4, 3]
  );
  assert.equal(page1.total, 3);

  const page2 = await getRequestStatusHistory(1, 2, 2);
  assert.deepEqual(
    page2.results.map((event) => event.id),
    [1]
  );
  assert.equal(page2.total, 3);
});

test('recent Arr history bridges downloads that disappear between queue polls', () => {
  const movieRequest = request();
  assert.equal(
    getRequestStatus(movieRequest, {
      downloads: [],
      servarrHistory: {
        stage: 'grabbed',
        observedAt: new Date(date.getTime() + 1_000),
      },
    }).stage,
    RequestStatusStage.IMPORTING
  );
  assert.equal(
    getRequestStatus(movieRequest, {
      downloads: [],
      servarrHistory: {
        stage: 'imported',
        observedAt: new Date(date.getTime() + 2_000),
      },
    }).stage,
    RequestStatusStage.LIBRARY
  );
});

test('tracked Bookshelf operations report observed lifecycle stages', () => {
  const bookRequest = request({
    status: MediaRequestStatus.COMPLETED,
    type: MediaType.BOOK,
    bookFormat: 'ebook',
    media: {
      ...request().media,
      mediaType: MediaType.BOOK,
      status: MediaStatus.PROCESSING,
    },
  });

  assert.equal(
    getRequestStatus(bookRequest, { bookSearchState: 'searching' }).stage,
    RequestStatusStage.SEARCHING
  );
  const monitoring = getRequestStatus(bookRequest, {
    bookSearchState: 'monitoring',
  });
  assert.equal(monitoring.stage, RequestStatusStage.SEARCHING);
  assert.match(
    monitoring.message ?? '',
    /connected book service is handling acquisition/
  );
  const pending = getRequestStatus(bookRequest, {
    bookSearchState: 'pending',
    bookImportProgresses: [
      {
        format: 'audiobook',
        attemptCount: 2,
        maxAttempts: 8,
        nextAttemptAt: date,
      },
    ],
  });
  assert.equal(pending.stage, RequestStatusStage.SEARCHING);
  assert.match(
    pending.message,
    /ChaptarrNG is preparing the requested audiobook/
  );
  assert.deepEqual(pending.bookImportProgresses, [
    {
      format: 'audiobook',
      attemptCount: 2,
      maxAttempts: 8,
      nextAttemptAt: date,
    },
  ]);
  const searchingWithPendingImport = getRequestStatus(bookRequest, {
    bookSearchState: 'searching',
    bookImportProgresses: [
      { format: 'ebook', attemptCount: 1, maxAttempts: 5 },
    ],
  });
  assert.deepEqual(searchingWithPendingImport.bookImportProgresses, [
    { format: 'ebook', attemptCount: 1, maxAttempts: 5 },
  ]);
  assert.equal(
    getRequestStatus(bookRequest, { bookSearchState: 'grabbed' }).stage,
    RequestStatusStage.DOWNLOADING
  );
  assert.equal(
    getRequestStatus(bookRequest, { bookSearchState: 'importing' }).stage,
    RequestStatusStage.IMPORTING
  );
});

test('both-format book requests show a terminal missing-format result', () => {
  const bookRequest = request({
    status: MediaRequestStatus.APPROVED,
    type: MediaType.BOOK,
    bookFormat: 'both',
    media: {
      ...request().media,
      mediaType: MediaType.BOOK,
      status: MediaStatus.AVAILABLE,
      serviceId: null,
      externalServiceId: null,
      audiobookServiceId: 21,
      audiobookExternalServiceId: 66,
    },
  });

  const status = getRequestStatus(bookRequest, {
    latestEvent: {
      id: 1,
      requestId: 1,
      requestedById: 2,
      mediaId: 3,
      mediaType: MediaType.BOOK,
      stage: RequestStatusStage.UNAVAILABLE,
      attempt: 1,
      format: 'both',
      service: 'Bookshelf',
      fingerprint: 'unavailable:1',
      message: 'No release found.',
      percent: null,
      size: null,
      sizeLeft: null,
      estimatedCompletionTime: null,
      downloadCount: 0,
      downloadId: null,
      createdAt: new Date(date.getTime() + 1_000),
    },
  });

  assert.equal(status.stage, RequestStatusStage.UNAVAILABLE);
  assert.equal(status.message, 'No release found.');
});

test('series progress only includes requested seasons', () => {
  mock.method(downloadTracker, 'getSeriesProgress', () => [
    download({
      mediaType: MediaType.TV,
      episode: {
        seasonNumber: 1,
        episodeNumber: 1,
        absoluteEpisodeNumber: 1,
        id: 1,
      },
    }),
    download({
      mediaType: MediaType.TV,
      episode: {
        seasonNumber: 2,
        episodeNumber: 1,
        absoluteEpisodeNumber: 9,
        id: 2,
      },
    }),
  ]);

  const status = getRequestStatus(
    request({
      type: MediaType.TV,
      media: {
        ...request().media,
        mediaType: MediaType.TV,
        serviceId: 10,
        externalServiceId: 20,
      },
      seasons: [{ seasonNumber: 1 }],
    })
  );

  assert.equal(status.stage, RequestStatusStage.DOWNLOADING);
  assert.equal(status.downloadCount, 1);
  assert.equal(status.percent, 75);
  mock.restoreAll();
});

test('declined season selections do not satisfy a TV request or cover downloads', () => {
  mock.method(downloadTracker, 'getSeriesProgress', () => [
    download({
      mediaType: MediaType.TV,
      episode: {
        seasonNumber: 1,
        episodeNumber: 1,
        absoluteEpisodeNumber: 1,
        id: 1,
      },
    }),
  ]);

  const status = getRequestStatus(
    request({
      type: MediaType.TV,
      media: {
        ...request().media,
        mediaType: MediaType.TV,
        status: MediaStatus.AVAILABLE,
        seasons: [
          {
            seasonNumber: 1,
            status: MediaStatus.AVAILABLE,
            status4k: MediaStatus.UNKNOWN,
          },
        ],
      },
      seasons: [{ seasonNumber: 1, status: MediaRequestStatus.DECLINED }],
    })
  );

  assert.equal(status.stage, RequestStatusStage.SEARCHING);
  assert.equal(status.downloadCount, 0);
  mock.restoreAll();
});

test('movie, series, music, ebook, audiobook, and mixed book requests share the same projection', () => {
  const movie = request({
    status: MediaRequestStatus.COMPLETED,
    media: {
      ...request().media,
      status: MediaStatus.AVAILABLE,
    },
  });
  assert.equal(getRequestStatus(movie).stage, RequestStatusStage.AVAILABLE);

  const tvMedia = {
    ...request().media,
    mediaType: MediaType.TV,
    status: MediaStatus.PARTIALLY_AVAILABLE,
    seasons: [
      {
        seasonNumber: 1,
        status: MediaStatus.AVAILABLE,
        status4k: MediaStatus.UNKNOWN,
      },
      {
        seasonNumber: 2,
        status: MediaStatus.PROCESSING,
        status4k: MediaStatus.UNKNOWN,
      },
    ],
  };
  const tv = request({
    type: MediaType.TV,
    media: tvMedia,
    seasons: [{ seasonNumber: 1 }, { seasonNumber: 2 }],
  });
  assert.equal(getRequestStatus(tv).stage, RequestStatusStage.SEARCHING);
  assert.equal(
    getRequestStatus({
      ...request({ type: MediaType.TV, seasons: tv.seasons }),
      media: {
        ...tvMedia,
        seasons: tvMedia.seasons.map((season) => ({
          ...season,
          status: MediaStatus.AVAILABLE,
        })),
      },
    }).stage,
    RequestStatusStage.AVAILABLE
  );

  const music = request({
    type: MediaType.MUSIC,
    media: {
      ...request().media,
      mediaType: MediaType.MUSIC,
      status: MediaStatus.AVAILABLE,
    },
  });
  assert.equal(getRequestStatus(music).stage, RequestStatusStage.AVAILABLE);

  const bookBase = {
    ...request().media,
    mediaType: MediaType.BOOK,
    status: MediaStatus.AVAILABLE,
    availableEbookServiceIds: [10],
    availableAudiobookServiceIds: [11],
    serviceId: 10,
    externalServiceId: 20,
    audiobookServiceId: 11,
    audiobookExternalServiceId: 21,
  };
  assert.equal(
    getRequestStatus(
      request({ type: MediaType.BOOK, media: bookBase, bookFormat: 'ebook' })
    ).stage,
    RequestStatusStage.AVAILABLE
  );
  assert.equal(
    getRequestStatus(
      request({
        type: MediaType.BOOK,
        media: bookBase,
        bookFormat: 'audiobook',
      })
    ).stage,
    RequestStatusStage.AVAILABLE
  );
  assert.equal(
    getRequestStatus(
      request({
        type: MediaType.BOOK,
        media: {
          ...bookBase,
          availableAudiobookServiceIds: [],
          audiobookServiceId: null,
          audiobookExternalServiceId: null,
        },
        bookFormat: 'both',
      })
    ).stage,
    RequestStatusStage.LIBRARY
  );
});

test('reports incomplete for a mixed-format book with both services linked but not yet available', () => {
  const bothLinkedButProcessing = {
    ...request().media,
    mediaType: MediaType.BOOK,
    status: MediaStatus.PROCESSING,
    serviceId: 10,
    externalServiceId: 20,
    audiobookServiceId: 11,
    audiobookExternalServiceId: 21,
  };
  assert.equal(
    getRequestStatus(
      request({
        type: MediaType.BOOK,
        media: bothLinkedButProcessing,
        bookFormat: 'both',
      }),
      { downloads: [] }
    ).stage,
    // both formats were just sent and nothing has downloaded yet: it is
    // looking for a release, not "Adding to Library"
    RequestStatusStage.SEARCHING
  );
  assert.equal(
    getRequestStatus(
      request({
        type: MediaType.BOOK,
        media: bothLinkedButProcessing,
        bookFormat: 'both',
      }),
      {
        downloads: [],
        latestEvent: {
          id: 4,
          stage: RequestStatusStage.IMPORTING,
          attempt: 1,
          createdAt: new Date(date.getTime() + 1_000),
        } as never,
      }
    ).stage,
    RequestStatusStage.LIBRARY
  );
});

test('reports music and book queue progress with only the requested services', () => {
  const settings = getSettings();
  const originalLidarr = settings.lidarr;
  const originalReadarr = settings.readarr;

  try {
    settings.lidarr = [
      {
        id: 30,
        name: 'Lidarr',
        isDefault: true,
      } as (typeof settings.lidarr)[number],
    ];
    settings.readarr = [
      {
        id: 10,
        name: 'Ebooks',
        serviceType: 'ebook',
      } as (typeof settings.readarr)[number],
      {
        id: 11,
        name: 'Audiobooks',
        serviceType: 'audiobook',
      } as (typeof settings.readarr)[number],
    ];

    const musicStatus = getRequestStatus(
      request({
        type: MediaType.MUSIC,
        media: {
          ...request().media,
          mediaType: MediaType.MUSIC,
          serviceId: 30,
          externalServiceId: 40,
        },
      }),
      {
        downloads: [download({ mediaType: MediaType.MUSIC, externalId: 40 })],
      }
    );
    assert.equal(musicStatus.stage, RequestStatusStage.DOWNLOADING);
    assert.equal(musicStatus.percent, 75);
    assert.equal(musicStatus.service, 'Lidarr');

    const bookMedia = {
      ...request().media,
      mediaType: MediaType.BOOK,
      status: MediaStatus.PROCESSING,
      serviceId: 10,
      externalServiceId: 20,
      audiobookServiceId: 11,
      audiobookExternalServiceId: 21,
    };
    const audiobookStatus = getRequestStatus(
      request({
        type: MediaType.BOOK,
        bookFormat: 'audiobook',
        media: bookMedia,
      }),
      {
        downloads: [download({ mediaType: MediaType.BOOK, externalId: 21 })],
      }
    );
    assert.equal(audiobookStatus.stage, RequestStatusStage.DOWNLOADING);
    assert.equal(audiobookStatus.service, 'Audiobooks');

    const bothStatus = getRequestStatus(
      request({ type: MediaType.BOOK, bookFormat: 'both', media: bookMedia }),
      {
        downloads: [download({ mediaType: MediaType.BOOK, externalId: 20 })],
      }
    );
    assert.equal(bothStatus.service, 'Ebooks + Audiobooks');
  } finally {
    settings.lidarr = originalLidarr;
    settings.readarr = originalReadarr;
  }
});

test('request failures and declines remain visible as terminal attention states', () => {
  assert.equal(
    getRequestStatus(request({ status: MediaRequestStatus.FAILED })).stage,
    RequestStatusStage.FAILED
  );
  assert.equal(
    getRequestStatus(request({ status: MediaRequestStatus.DECLINED })).stage,
    RequestStatusStage.DECLINED
  );
  const deleted = getRequestStatus(
    request({
      media: { ...request().media, status: MediaStatus.DELETED },
    })
  );
  assert.equal(deleted.stage, RequestStatusStage.UNAVAILABLE);
  assert.equal(deleted.needsAttention, true);
});

test('a global available book with two manager records does not complete the missing format', () => {
  const media = {
    ...request().media,
    mediaType: MediaType.BOOK,
    status: MediaStatus.AVAILABLE,
    availableEbookServiceIds: [10],
    availableAudiobookServiceIds: [],
    audiobookServiceId: 11,
    audiobookExternalServiceId: 21,
  };
  for (const bookFormat of ['audiobook', 'both'])
    assert.notEqual(
      getRequestStatus(
        request({
          type: MediaType.BOOK,
          status: MediaRequestStatus.COMPLETED,
          bookFormat,
          media,
        }),
        { downloads: [] }
      ).stage,
      RequestStatusStage.AVAILABLE
    );
});
test('a provider recording stays incomplete until its exact target confirms imported files', () => {
  const media = {
    ...request().media,
    mediaType: MediaType.BOOK,
    status: MediaStatus.AVAILABLE,
    availableEbookServiceIds: [10],
  };
  const pending = request({
    type: MediaType.BOOK,
    status: MediaRequestStatus.COMPLETED,
    preferredEditionId: 'provider-recording-1',
    bookFormat: 'ebook',
    media,
    serviceTargets: [
      {
        serviceType: 'readarr',
        format: 'ebook',
        serverId: 10,
        status: MediaStatus.PROCESSING,
      },
    ],
  });
  assert.notEqual(
    getRequestStatus(pending, { downloads: [] }).stage,
    RequestStatusStage.AVAILABLE
  );
  assert.equal(
    getRequestStatus(
      {
        ...pending,
        serviceTargets: [
          {
            serviceType: 'readarr',
            format: 'ebook',
            serverId: 10,
            status: MediaStatus.AVAILABLE,
          },
        ],
      },
      { downloads: [] }
    ).stage,
    RequestStatusStage.AVAILABLE
  );
});

for (const status of [
  MediaRequestStatus.APPROVED,
  MediaRequestStatus.COMPLETED,
]) {
  test(`comic acquisition acceptance is searching without file evidence (request status ${status})`, () => {
    const comic = request({
      type: MediaType.COMIC,
      status,
      serverId: 40,
      serviceTargets: [
        {
          serviceType: 'mylar',
          format: 'comic',
          serverId: 40,
          externalServiceId: 557,
          status: MediaStatus.PROCESSING,
        },
      ],
      media: {
        ...request().media,
        mediaType: MediaType.COMIC,
        comicServiceType: 'mylar',
        serviceId: 40,
        externalServiceId: 557,
      },
    });
    assert.equal(
      getRequestStatus(comic, { downloads: [] }).stage,
      RequestStatusStage.SEARCHING
    );
  });
}
test('a part-owned comic series reports how much is in the library', () => {
  const comic = request({
    type: MediaType.COMIC,
    serverId: 7,
    serviceTargets: [
      {
        serviceType: 'backissue',
        format: 'comic',
        serverId: 7,
        externalServiceId: 31,
        status: MediaStatus.PARTIALLY_AVAILABLE,
      },
    ],
    media: {
      ...request().media,
      mediaType: MediaType.COMIC,
      status: MediaStatus.PARTIALLY_AVAILABLE,
      comicServiceType: 'backissue',
      serviceId: 7,
      externalServiceId: 31,
      comicProgress: { owned: 9, total: 16 },
    },
  });
  const status = getRequestStatus(comic, { downloads: [] });
  assert.equal(status.stage, RequestStatusStage.LIBRARY);
  assert.match(status.message ?? '', /^9 of 16 in the library/);
  assert.equal(status.isTerminal, false);
});
test('comic availability belongs to the requested destination, not another library', () => {
  const comic = request({
    type: MediaType.COMIC,
    serverId: 40,
    serviceTargets: [
      {
        serviceType: 'kapowarr',
        format: 'comic',
        serverId: 40,
        externalServiceId: 557,
        status: MediaStatus.PROCESSING,
      },
    ],
    media: {
      ...request().media,
      mediaType: MediaType.COMIC,
      status: MediaStatus.AVAILABLE,
      comicServiceType: 'mylar',
      serviceId: 30,
      externalServiceId: 1234,
    },
  });
  assert.equal(
    getRequestStatus(comic, { downloads: [] }).stage,
    RequestStatusStage.SEARCHING
  );
  const available = {
    ...comic,
    serviceTargets: [
      {
        serviceType: 'kapowarr' as const,
        format: 'comic' as const,
        serverId: 40,
        externalServiceId: 557,
        status: MediaStatus.AVAILABLE,
      },
    ],
  };
  assert.equal(
    getRequestStatus(available, { downloads: [] }).stage,
    RequestStatusStage.AVAILABLE
  );
});

for (const [type, serviceType, format] of [
  [MediaType.MAGAZINE, 'lazylibrarian', 'magazine'],
  [MediaType.SPORTS, 'sportarr', 'sports'],
] as const) {
  test(`${type} monitoring acceptance and completed flags do not prove file availability`, () => {
    const tracked = request({
      type,
      status: MediaRequestStatus.COMPLETED,
      serverId: 0,
      media: { ...request().media, mediaType: type, serviceId: 0 },
      serviceTargets: [
        {
          serviceType,
          format,
          serverId: 0,
          externalServiceId: 20,
          status: MediaStatus.PROCESSING,
        },
      ],
    });
    assert.equal(getRequestStatus(tracked).stage, RequestStatusStage.SEARCHING);
    assert.equal(getRequestStatus(tracked).isTerminal, false);
    const observed = {
      ...tracked,
      media: { ...tracked.media, status: MediaStatus.AVAILABLE },
    };
    assert.equal(
      getRequestStatus(observed).stage,
      type === MediaType.MAGAZINE
        ? RequestStatusStage.AVAILABLE
        : RequestStatusStage.SEARCHING
    );
  });
}

test('members read failures in plain words while managers keep the detail', () => {
  const failed = {
    stage: RequestStatusStage.FAILED,
    message:
      'The connected book service could not accept this request. Check its connection and metadata provider settings, then retry.',
    messageKey: 'bookCouldNotAccept' as const,
  };
  assert.deepEqual(requestStatusForViewer(failed, true), failed);
  const member = requestStatusForViewer(failed, false);
  assert.equal(member.message, MEMBER_REQUEST_FAILED_MESSAGE);
  assert.equal(member.messageKey, undefined);
  assert.doesNotMatch(member.message, /connection|provider|settings/i);

  assert.equal(
    requestStatusForViewer(
      {
        stage: RequestStatusStage.UNAVAILABLE,
        message: 'No release found. Use an interactive search in Lidarr.',
      },
      false
    ).message,
    MEMBER_REQUEST_UNAVAILABLE_MESSAGE
  );
  // service jargon in a running request becomes the plain stage wording
  const waiting = requestStatusForViewer(
    {
      stage: RequestStatusStage.SEARCHING,
      message:
        'Waiting for Bindery to approve this request. Enable Auto-approve requests for this account in Bindery if acquisition should start immediately.',
    },
    false
  );
  assert.equal(waiting.message, 'Your request is waiting for approval.');
  // text the app did not write (a service error) is not shown to members
  assert.equal(
    requestStatusForViewer(
      { stage: RequestStatusStage.DOWNLOADING, message: 'qBittorrent: 500' },
      false
    ).message,
    'A usable release is downloading.'
  );
  // plain messages pass through
  const plain = {
    stage: RequestStatusStage.REQUESTED,
    message: 'Your request is waiting for approval.',
  };
  assert.equal(requestStatusForViewer(plain, false), plain);
});

test('members do not see the service name, and a 0% download reads as queued', () => {
  const downloading = {
    stage: RequestStatusStage.DOWNLOADING,
    message: 'A usable release is downloading.',
    messageKey: 'downloading' as const,
    service: 'Sonarr',
    percent: 2,
  };
  // managers keep everything
  assert.equal(requestStatusForViewer(downloading, true), downloading);
  const member = requestStatusForViewer(downloading, false);
  assert.equal(member.service, null);
  assert.equal(member.message, 'A usable release is downloading.');
  assert.equal(member.percent, 2);

  const queued = requestStatusForViewer({ ...downloading, percent: 0 }, false);
  assert.equal(queued.message, MEMBER_REQUEST_QUEUED_MESSAGE);
  assert.equal(queued.service, null);
  // an unknown percentage is still "downloading"
  assert.equal(
    requestStatusForViewer({ ...downloading, percent: null }, false).message,
    'A usable release is downloading.'
  );
  // managers see the queue as it is
  assert.equal(
    requestStatusForViewer({ ...downloading, percent: 0 }, true).message,
    'A usable release is downloading.'
  );
});

test('members read plain words for a request waiting to be sent', () => {
  const approved = requestStatusForViewer(
    {
      stage: RequestStatusStage.APPROVED,
      message: 'Your request was approved and is waiting to be dispatched.',
    },
    false
  );
  assert.equal(approved.message, MEMBER_REQUEST_APPROVED_MESSAGE);
  assert.ok(!/dispatch/i.test(approved.message ?? ''));
  // request managers keep the service wording
  assert.equal(
    requestStatusForViewer(
      {
        stage: RequestStatusStage.APPROVED,
        message: 'Your request was approved and is waiting to be dispatched.',
      },
      true
    ).message,
    'Your request was approved and is waiting to be dispatched.'
  );
});

test('members get plain searching copy and delay explanations after 6 hours and 7 days', () => {
  const rawSearching = {
    stage: RequestStatusStage.SEARCHING,
    message:
      'Waiting for a usable release. No active download or import is currently reported.',
    messageKey: 'waitingForUsableRelease' as const,
  };
  assert.equal(
    requestStatusForViewer(rawSearching, true).message,
    rawSearching.message
  );
  assert.equal(
    requestStatusForViewer(rawSearching, false).message,
    MEMBER_REQUEST_SEARCHING_MESSAGE
  );
  assert.equal(
    requestStatusForViewer(rawSearching, false, {
      searchingAgeMs: SEARCHING_DELAY_MS,
    }).message,
    MEMBER_REQUEST_SEARCHING_DELAYED_MESSAGE
  );
  assert.equal(
    requestStatusForViewer(rawSearching, false, {
      searchingAgeMs: SEARCHING_LONG_DELAY_MS,
    }).message,
    MEMBER_REQUEST_SEARCHING_LONG_DELAYED_MESSAGE
  );
  assert.equal(
    requestStatusForViewer(rawSearching, true, {
      searchingAgeMs: SEARCHING_LONG_DELAY_MS,
    }).message,
    rawSearching.message
  );
});

test('sortRequestStatusHistoryEvents sorts by event time and places earlier lifecycle steps before later ones within a short window', () => {
  const base = Date.parse('2026-01-01T12:00:00.000Z');
  const events = [
    {
      id: 1,
      stage: RequestStatusStage.REQUESTED,
      attempt: 0,
      percent: null,
      message: null,
      createdAt: new Date(base),
    },
    {
      id: 2,
      stage: RequestStatusStage.IMPORTING,
      attempt: 1,
      percent: null,
      message: null,
      createdAt: new Date(base + 10_000),
    },
    {
      id: 3,
      stage: RequestStatusStage.DOWNLOADING,
      attempt: 1,
      percent: 45,
      message: null,
      createdAt: new Date(base + 15_000),
    },
    {
      id: 4,
      stage: RequestStatusStage.LIBRARY,
      attempt: 1,
      percent: null,
      message: null,
      createdAt: new Date(base + 20_000),
    },
    {
      id: 5,
      stage: RequestStatusStage.DOWNLOADING,
      attempt: 1,
      percent: 0,
      message: null,
      createdAt: new Date(base + 25_000),
    },
    // Same attempt but days later: stays in chronological event order
    {
      id: 6,
      stage: RequestStatusStage.SEARCHING,
      attempt: 1,
      percent: null,
      message: null,
      createdAt: new Date(base + 3 * 24 * 60 * 60 * 1000),
    },
  ];

  const sortedNewestFirst = sortRequestStatusHistoryEvents(events);
  assert.deepEqual(
    sortedNewestFirst.map((e) => e.id),
    [6, 4, 2, 3, 5, 1]
  );
});
