import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { getRepository } from '@server/datasource';
import { BookRequestSearch } from '@server/entity/BookRequestSearch';
import {
  MediaRequest,
  type MediaRequestServiceTarget,
} from '@server/entity/MediaRequest';
import MediaRequestStatusEvent from '@server/entity/MediaRequestStatusEvent';
import { RequestDispatchOutbox } from '@server/entity/RequestDispatchOutbox';
import { isOutstandingSeasonRequest } from '@server/entity/SeasonRequest';
import type { User } from '@server/entity/User';
import { isBookRequestFileAvailable } from '@server/lib/bookAvailability';
import { getComicRequestTarget } from '@server/lib/comicAvailability';
import type {
  DownloadingItem,
  ServarrHistoryEvidence,
} from '@server/lib/downloadtracker';
import downloadTracker from '@server/lib/downloadtracker';
import { getExternalRuntimeConfig } from '@server/lib/externalRuntimeConfig';
import { isMagazineRequestFileAvailable } from '@server/lib/magazineAvailability';
import { hydrateMediaRequestRelations } from '@server/lib/mediaRequestHydration';
import {
  getRequestedAurralAlbumStatus,
  getRequestedMusicSearchTime,
  reconcileRequestedMusicAvailability,
} from '@server/lib/musicAvailability';
import logger from '@server/logger';
import { readarrServiceSupportsFormat } from '@server/utils/readarrService';
import type { EntityManager, Repository } from 'typeorm';
import { In, MoreThan } from 'typeorm';
import { isIncompleteRequestStatus } from './requestStatusIncomplete';
import {
  filterRequestStatusItems,
  rankRequestStatusItems,
  sortRequestStatusRanks,
  type RequestStatusRank,
  type RequestStatusSortDirection,
  type RequestStatusSortField,
} from './requestStatusSort';

export enum RequestStatusStage {
  REQUESTED = 'requested',
  APPROVED = 'approved',
  SEARCHING = 'searching',
  DOWNLOADING = 'downloading',
  IMPORTING = 'importing',
  LIBRARY = 'library',
  AVAILABLE = 'available',
  UNAVAILABLE = 'unavailable',
  FAILED = 'failed',
  DECLINED = 'declined',
  CANCELLED = 'cancelled',
}

export const REQUEST_STATUS_TIMELINE: readonly RequestStatusStage[] = [
  RequestStatusStage.REQUESTED,
  RequestStatusStage.APPROVED,
  RequestStatusStage.SEARCHING,
  RequestStatusStage.DOWNLOADING,
  RequestStatusStage.IMPORTING,
  RequestStatusStage.LIBRARY,
  RequestStatusStage.AVAILABLE,
];

export const REQUEST_STATUS_TERMINAL_STAGES: readonly RequestStatusStage[] = [
  RequestStatusStage.AVAILABLE,
  RequestStatusStage.UNAVAILABLE,
  RequestStatusStage.FAILED,
  RequestStatusStage.DECLINED,
  RequestStatusStage.CANCELLED,
];

export type RequestStatusMessageKey =
  | 'bookUnavailable'
  | 'bookQueueFailed'
  | 'bookCouldNotAccept'
  | 'binderyDeclined'
  | 'binderyRequestMissing'
  | 'comicUnavailable'
  | 'comicQueueFailed'
  | 'comicCouldNotAccept'
  | 'adultUnavailable'
  | 'adultQueueFailed'
  | 'adultCouldNotAccept'
  | 'waitingForApproval'
  | 'approvedWaitingDispatch'
  | 'searching'
  | 'downloading'
  | 'importing'
  | 'addingToLibrary'
  | 'available'
  | 'unavailable'
  | 'downloadImportFailed'
  | 'couldNotComplete'
  | 'declined'
  | 'cancelled'
  | 'noReleaseFound'
  | 'waitingForUsableRelease'
  | 'preparingEbook'
  | 'preparingAudiobook'
  | 'waitingForBookshelf'
  | 'waitingForBinderyApproval'
  | 'preparingBookshelfSearch'
  | 'preparingBookServiceAcquisition'
  | 'aurralSearching'
  | 'aurralDownloading'
  | 'aurralImporting'
  | 'aurralFailed'
  | 'requestRetried'
  | 'approvedForProcessing';

export interface RequestStatusSnapshot {
  stage: RequestStatusStage;
  attempt: number;
  percent: number | null;
  size: number | null;
  sizeLeft: number | null;
  estimatedCompletionTime: Date | null;
  downloadCount: number;
  downloadId: string | null;
  service: string | null;
  message: string;
  messageKey?: RequestStatusMessageKey;
  observedAt: Date;
  isTerminal: boolean;
  needsAttention: boolean;
  retryable: boolean;
  bookImportProgresses?: {
    format: 'ebook' | 'audiobook';
    attemptCount?: number;
    maxAttempts?: number;
    nextAttemptAt?: Date | null;
  }[];
}

interface BookSearchSnapshot {
  state?: BookRequestSearch['state'];
  pendingImports: NonNullable<RequestStatusSnapshot['bookImportProgresses']>;
  binderyRequestPending?: boolean;
  bookorbitRequestPending?: boolean;
}

export interface RequestStatusHistoryItem {
  id: number;
  requestId: number;
  requestedById: number;
  mediaId: number;
  mediaType: string;
  stage: RequestStatusStage;
  attempt: number;
  format: string | null;
  service: string | null;
  message: string | null;
  messageKey?: RequestStatusMessageKey;
  percent: number | null;
  size: number | null;
  sizeLeft: number | null;
  estimatedCompletionTime: Date | null;
  downloadCount: number;
  downloadId: string | null;
  createdAt: Date;
}

export interface RequestStatusPageItem {
  request: MediaRequest;
  status: RequestStatusSnapshot;
}

export interface RequestStatusPage {
  pageInfo: {
    pages: number;
    pageSize: number;
    results: number;
    page: number;
  };
  results: RequestStatusPageItem[];
  counts: {
    total: number;
    pending: number;
    active: number;
    incomplete: number;
    attention: number;
    completed: number;
    unavailable: number;
    failed: number;
  };
  /** Requests in the same scope that predate the selected rolling window. */
  olderCount: number;
}

type RequestMediaLike = {
  id: number;
  mediaType: MediaType;
  status: MediaStatus;
  status4k: MediaStatus;
  availableEbookServiceIds?: number[] | null;
  availableAudiobookServiceIds?: number[] | null;
  ratingKey?: string | null;
  serviceId?: number | null;
  serviceId4k?: number | null;
  externalServiceId?: number | null;
  externalServiceId4k?: number | null;
  audiobookServiceId?: number | null;
  audiobookExternalServiceId?: number | null;
  audiobookLibraryServiceId?: number | null;
  audiobookLibraryItemId?: string | null;
  comicServiceType?: 'mylar' | 'kapowarr' | 'backissue' | null;
  musicServiceType?: 'lidarr' | 'aurral' | 'droppedneedle' | null;
  seasons?: {
    seasonNumber: number;
    status: MediaStatus;
    status4k: MediaStatus;
  }[];
};

type RequestLike = {
  id: number;
  status: MediaRequestStatus;
  type: MediaType;
  is4k: boolean;
  bookFormat?: 'ebook' | 'audiobook' | 'both' | null;
  preferredEditionId?: string | null;
  serverId?: number | null;
  serviceTargets?: MediaRequestServiceTarget[] | null;
  createdAt: Date;
  updatedAt: Date;
  requestedBy: { id: number };
  media: RequestMediaLike;
  seasons?: {
    seasonNumber: number;
    status?: MediaRequestStatus;
  }[];
};

type StatusEventLike = Pick<
  MediaRequestStatusEvent,
  | 'id'
  | 'requestId'
  | 'requestedById'
  | 'mediaId'
  | 'mediaType'
  | 'stage'
  | 'attempt'
  | 'format'
  | 'service'
  | 'message'
  | 'messageKey'
  | 'percent'
  | 'size'
  | 'sizeLeft'
  | 'estimatedCompletionTime'
  | 'downloadCount'
  | 'downloadId'
  | 'fingerprint'
  | 'createdAt'
>;

type StatusOptions = {
  downloads?: DownloadingItem[];
  dispatchPending?: boolean;
  bookSearchState?: BookRequestSearch['state'];
  binderyRequestPending?: boolean;
  bookorbitRequestPending?: boolean;
  bookImportProgresses?: RequestStatusSnapshot['bookImportProgresses'];
  musicSearchTime?: Date | null;
  servarrHistory?: ServarrHistoryEvidence;
  resetTerminalOverride?: boolean;
  latestEvent?: StatusEventLike;
  /** the time to judge queue and history evidence against (tests) */
  now?: number;
};

const ACTIVE_STAGES = [
  RequestStatusStage.REQUESTED,
  RequestStatusStage.APPROVED,
  RequestStatusStage.SEARCHING,
  RequestStatusStage.DOWNLOADING,
  RequestStatusStage.IMPORTING,
  RequestStatusStage.LIBRARY,
];
const REQUEST_STATUS_RECONCILIATION_BATCH_SIZE = 500;
const COMPLETED_MUSIC_SEARCH_SETTLE_MS = 15_000;
const REQUEST_STATUS_RECONCILIATION_STATUSES = [
  MediaRequestStatus.PENDING,
  MediaRequestStatus.APPROVED,
  MediaRequestStatus.FAILED,
  MediaRequestStatus.COMPLETED,
  MediaRequestStatus.DECLINED,
];
// The synchronizer runs on a schedule and must not starve requests after the
// first batch when a large installation has more than 500 active requests.
let requestStatusReconciliationCursor = 0;

const isAvailableStatus = (status: MediaStatus): boolean =>
  status === MediaStatus.AVAILABLE;

const isDeletedStatus = (status: MediaStatus): boolean =>
  status === MediaStatus.DELETED;

const hasLink = (
  serviceId: number | null | undefined,
  externalServiceId: number | null | undefined
): boolean =>
  serviceId !== null &&
  serviceId !== undefined &&
  externalServiceId !== null &&
  externalServiceId !== undefined;

const hasRequestedBookFormat = (
  media: RequestMediaLike,
  format: 'ebook' | 'audiobook'
): boolean =>
  format === 'audiobook'
    ? hasLink(media.audiobookServiceId, media.audiobookExternalServiceId) ||
      (media.audiobookLibraryServiceId !== null &&
        media.audiobookLibraryServiceId !== undefined &&
        !!media.audiobookLibraryItemId)
    : hasLink(media.serviceId, media.externalServiceId);

const getTarget = (
  request: RequestLike,
  serviceType: MediaRequestServiceTarget['serviceType'],
  format?: MediaRequestServiceTarget['format']
): MediaRequestServiceTarget | undefined =>
  request.serviceTargets?.find(
    (target) =>
      target.serviceType === serviceType &&
      (format === undefined || target.format === format)
  );

const getMusicTarget = (
  request: RequestLike
): MediaRequestServiceTarget | undefined => {
  const savedTarget =
    getTarget(request, 'droppedneedle', 'music') ??
    getTarget(request, 'aurral', 'music') ??
    getTarget(request, 'lidarr', 'music');
  if (savedTarget) {
    return savedTarget;
  }
  if (!request.media) {
    return undefined;
  }

  return (request.serverId == null ||
    request.media.serviceId === request.serverId) &&
    request.media.serviceId != null &&
    request.media.externalServiceId != null
    ? {
        serviceType:
          request.media.musicServiceType === 'aurral'
            ? 'aurral'
            : request.media.musicServiceType === 'droppedneedle'
              ? 'droppedneedle'
              : 'lidarr',
        format: 'music',
        serverId: request.media.serviceId,
        externalServiceId: request.media.externalServiceId,
        status: request.media.status,
      }
    : undefined;
};

const getAdultTarget = (
  request: RequestLike
): MediaRequestServiceTarget | undefined => {
  const savedTarget = getTarget(request, 'whisparr', 'adult');
  if (savedTarget) return savedTarget;
  if (!request.media) return undefined;

  const serverId = request.serverId ?? request.media.serviceId;
  return serverId != null &&
    request.media.serviceId === serverId &&
    request.media.externalServiceId != null
    ? {
        serviceType: 'whisparr',
        format: 'adult',
        serverId,
        externalServiceId: request.media.externalServiceId,
        status: request.media.status,
      }
    : undefined;
};

const getCatalogTrackingTarget = (
  request: RequestLike
): MediaRequestServiceTarget | undefined => {
  if (!request.media) return undefined;
  const magazine = request.type === MediaType.MAGAZINE;
  const serviceType = magazine ? 'lazylibrarian' : 'sportarr';
  const format = magazine ? 'magazine' : 'sports';
  const saved = getTarget(request, serviceType, format);
  if (saved)
    return request.serverId == null || request.serverId === saved.serverId
      ? saved
      : undefined;
  if (
    request.serviceTargets?.length ||
    (request.serverId != null &&
      request.serverId !== request.media.serviceId) ||
    !hasLink(request.media.serviceId, request.media.externalServiceId)
  )
    return undefined;
  return {
    serviceType,
    format,
    serverId: request.media.serviceId!,
    externalServiceId: request.media.externalServiceId,
    status: request.media.status,
  };
};

const hasRequestedServiceLink = (request: RequestLike): boolean => {
  if (!request.media) {
    return false;
  }

  if (request.type === MediaType.BOOK) {
    if (request.bookFormat === 'audiobook') {
      return hasRequestedBookFormat(request.media, 'audiobook');
    }
    if (request.bookFormat === 'both') {
      return (
        hasRequestedBookFormat(request.media, 'ebook') ||
        hasRequestedBookFormat(request.media, 'audiobook')
      );
    }
    return hasRequestedBookFormat(request.media, 'ebook');
  }

  if (request.type === MediaType.COMIC) {
    const target = getComicRequestTarget(request.media, request);
    return hasLink(target?.serverId, target?.externalServiceId);
  }
  if (request.type === MediaType.MOVIE || request.type === MediaType.TV) {
    return request.is4k
      ? hasLink(request.media.serviceId4k, request.media.externalServiceId4k)
      : hasLink(request.media.serviceId, request.media.externalServiceId);
  }

  if (request.type === MediaType.ADULT) {
    const target = getAdultTarget(request);
    return hasLink(target?.serverId, target?.externalServiceId);
  }

  if (
    request.type === MediaType.MAGAZINE ||
    request.type === MediaType.SPORTS
  ) {
    const target = getCatalogTrackingTarget(request);
    return hasLink(target?.serverId, target?.externalServiceId);
  }

  const musicTarget = getMusicTarget(request);
  return hasLink(musicTarget?.serverId, musicTarget?.externalServiceId);
};

const getRequestedMediaStatus = (request: RequestLike): MediaStatus => {
  if (!request.media) {
    return MediaStatus.UNKNOWN;
  }

  if (request.type === MediaType.MUSIC) {
    return getMusicTarget(request)?.status ?? request.media.status;
  }
  if (request.type === MediaType.COMIC) {
    return (
      getComicRequestTarget(request.media, request)?.status ??
      MediaStatus.UNKNOWN
    );
  }
  if (request.type === MediaType.ADULT) {
    return getAdultTarget(request)?.status ?? request.media.status;
  }
  if (request.type === MediaType.MAGAZINE)
    return getCatalogTrackingTarget(request)?.status ?? request.media.status;
  if (request.type === MediaType.BOOK) return request.media.status;
  return request.is4k ? request.media.status4k : request.media.status;
};

const isRequestSatisfied = (request: RequestLike): boolean => {
  if (!request.media) {
    return false;
  }

  const mediaStatus = getRequestedMediaStatus(request);
  if (isDeletedStatus(mediaStatus)) {
    return false;
  }

  if (request.type === MediaType.BOOK)
    return isBookRequestFileAvailable(request.media, request);
  if (request.type === MediaType.MAGAZINE)
    return isMagazineRequestFileAvailable(request.media, request);
  // Monitoring a league does not identify a downloaded event file.
  if (request.type === MediaType.SPORTS) return false;

  if (request.type === MediaType.TV && request.seasons?.length) {
    const seasonStatus = request.is4k ? 'status4k' : 'status';
    const seasons = request.media.seasons ?? [];
    const activeSeasonRequests = request.seasons.filter(isOutstandingSeasonRequest);
    return (
      activeSeasonRequests.length > 0 &&
      activeSeasonRequests.every((requestedSeason) => {
        const season = seasons.find(
          (candidate) => candidate.seasonNumber === requestedSeason.seasonNumber
        );
        return !!season && isAvailableStatus(season[seasonStatus]);
      })
    );
  }

  return isAvailableStatus(mediaStatus);
};

const normalizedQueueStates = (item: DownloadingItem): string[] =>
  [item.status, item.trackedDownloadStatus, item.trackedDownloadState]
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.toLocaleLowerCase().replace(/[\s_-]+/g, ''));

const isFailedQueueItem = (item: DownloadingItem): boolean => {
  const states = normalizedQueueStates(item);
  const explicitFailure = states.some(
    (status) =>
      status.includes('downloadfailed') ||
      status.includes('importfailed') ||
      status === 'failed'
  );

  if (explicitFailure) {
    return true;
  }

  const waitingForImport = states.some(
    (status) =>
      status.includes('importpending') ||
      status.includes('manualimport') ||
      status.includes('postprocess') ||
      status.includes('moving') ||
      status.includes('copying') ||
      status === 'completed'
  );

  return (
    !waitingForImport &&
    states.some(
      (status) => status.includes('failed') || status.includes('error')
    )
  );
};

// A queue item can say importFailed/failed for a poll or two while the *arr
// retries an import (or drops a bad release and grabs another): requests went
// "Failed" at 100% and then "Available" within a minute. A failure only counts
// once the same queue item has reported it for this long.
export const QUEUE_FAILURE_PERSIST_MS = 10 * 60_000;
// A grab shows in the *arr history a poll before the download client's queue
// picks it up. A fresh grab with no queue item yet is waiting to download, not
// importing.
export const GRAB_QUEUE_LAG_MS = 3 * 60_000;
// a failure nobody has looked at for a day is forgotten (a rarely opened request
// must still reach Failed: its first sighting is kept between checks)
export const QUEUE_FAILURE_FORGET_MS = 24 * 60 * 60_000;
interface QueueFailureEntry {
  firstSeen: number;
  lastSeen: number;
}

const QUEUE_FAILURE_MEMORY_LIMIT = 2_000;
const queueFailureFirstSeen = new Map<string, QueueFailureEntry>();

const queueFailureKey = (item: DownloadingItem): string =>
  `${item.mediaType}:${item.externalId}:${item.downloadId || item.title}`;

const getQueueFailureScopes = (request: RequestLike): string[] => {
  const { media } = request;
  if (!media) return [];
  const scopes: string[] = [];
  const addScope = (
    mediaType: MediaType,
    externalId: number | null | undefined
  ) => {
    if (externalId !== null && externalId !== undefined) {
      scopes.push(`${mediaType}:${externalId}:`);
    }
  };
  if (request.type === MediaType.MOVIE) {
    addScope(
      MediaType.MOVIE,
      request.is4k ? media.externalServiceId4k : media.externalServiceId
    );
  } else if (request.type === MediaType.TV && !request.seasons?.length) {
    addScope(
      MediaType.TV,
      request.is4k ? media.externalServiceId4k : media.externalServiceId
    );
  } else if (request.type === MediaType.MUSIC) {
    addScope(MediaType.MUSIC, getMusicTarget(request)?.externalServiceId);
  } else if (request.type === MediaType.COMIC) {
    addScope(
      MediaType.COMIC,
      getComicRequestTarget(media, request)?.externalServiceId
    );
  } else if (request.type === MediaType.ADULT) {
    addScope(MediaType.ADULT, getAdultTarget(request)?.externalServiceId);
  } else if (request.type === MediaType.BOOK) {
    if (request.bookFormat !== 'audiobook') {
      addScope(MediaType.BOOK, media.externalServiceId);
    }
    if (request.bookFormat === 'audiobook' || request.bookFormat === 'both') {
      addScope(MediaType.BOOK, media.audiobookExternalServiceId);
    }
  }
  return scopes;
};

/** Test hook: forget the queue failures seen so far. */
export const resetQueueFailureMemory = (): void => {
  queueFailureFirstSeen.clear();
};

/**
 * Has any queue item been failing long enough to call the request failed?
 * Items that recovered, left the queue, or were not refreshed within the
 * persistence window are forgotten, so a later failure starts a fresh wait.
 */
const hasPersistentQueueFailure = (
  downloads: DownloadingItem[],
  now: number,
  scopes: readonly string[] = []
): boolean => {
  const activeFailedKeys = new Set<string>();
  const activeScopes = new Set(scopes);
  for (const item of downloads) {
    activeScopes.add(`${item.mediaType}:${item.externalId}:`);
    if (isFailedQueueItem(item)) {
      activeFailedKeys.add(queueFailureKey(item));
    }
  }
  for (const [key, entry] of queueFailureFirstSeen) {
    if (
      now - entry.lastSeen > QUEUE_FAILURE_FORGET_MS ||
      ([...activeScopes].some((scope) => key.startsWith(scope)) &&
        !activeFailedKeys.has(key))
    ) {
      queueFailureFirstSeen.delete(key);
    }
  }

  let persistent = false;
  for (const item of downloads) {
    if (!isFailedQueueItem(item)) {
      continue;
    }
    const key = queueFailureKey(item);
    const existing = queueFailureFirstSeen.get(key);
    if (!existing) {
      if (queueFailureFirstSeen.size >= QUEUE_FAILURE_MEMORY_LIMIT) {
        const oldest = queueFailureFirstSeen.keys().next().value;
        if (oldest !== undefined) queueFailureFirstSeen.delete(oldest);
      }
      queueFailureFirstSeen.set(key, { firstSeen: now, lastSeen: now });
    } else {
      existing.lastSeen = now;
      if (now - existing.firstSeen >= QUEUE_FAILURE_PERSIST_MS) {
        persistent = true;
      }
    }
  }
  return persistent;
};

const isImportingQueueItem = (item: DownloadingItem): boolean => {
  return normalizedQueueStates(item).some(
    (status) =>
      status.includes('import') ||
      status.includes('postprocess') ||
      status.includes('moving') ||
      status.includes('copying') ||
      status === 'completed'
  );
};

const calculateDownloadMetrics = (downloads: DownloadingItem[]) => {
  const sizedDownloads = downloads.filter(
    (item) =>
      Number.isFinite(item.size) &&
      item.size > 0 &&
      Number.isFinite(item.sizeLeft) &&
      item.sizeLeft >= 0
  );
  // An aggregate percentage is only trustworthy when every queue item has a
  // usable size. Showing the percentage for only the known subset would make
  // a mixed queue look further along than it really is.
  const hasCompleteSizeData =
    downloads.length > 0 && sizedDownloads.length === downloads.length;
  const size = hasCompleteSizeData
    ? sizedDownloads.reduce((total, item) => total + item.size, 0)
    : 0;
  const sizeLeft = sizedDownloads.reduce(
    (total, item) => total + Math.min(item.size, item.sizeLeft),
    0
  );
  const reportedPercents = downloads
    .map((item) => item.percent)
    .filter(
      (percent): percent is number =>
        typeof percent === 'number' &&
        Number.isFinite(percent) &&
        percent >= 0 &&
        percent <= 100
    );
  const percent =
    hasCompleteSizeData && size > 0
      ? Math.round(((size - sizeLeft) / size) * 1000) / 10
      : downloads.length > 0 && reportedPercents.length === downloads.length
        ? Math.round(
            (reportedPercents.reduce((total, value) => total + value, 0) /
              reportedPercents.length) *
              10
          ) / 10
        : null;
  const completionTimes = downloads
    .map((item) => item.estimatedCompletionTime)
    .filter(
      (value): value is Date =>
        value instanceof Date && !Number.isNaN(value.getTime())
    );

  return {
    percent,
    size: hasCompleteSizeData && size > 0 ? size : null,
    sizeLeft: hasCompleteSizeData && size > 0 ? sizeLeft : null,
    estimatedCompletionTime:
      downloads.length > 0 && completionTimes.length === downloads.length
        ? new Date(Math.max(...completionTimes.map((value) => value.getTime())))
        : null,
    downloadId: downloads[0]?.downloadId ?? null,
  };
};

const getDownloadItems = (request: RequestLike): DownloadingItem[] => {
  const media = request.media;
  if (!media) {
    return [];
  }

  if (request.type === MediaType.MOVIE) {
    return request.is4k &&
      media.serviceId4k !== null &&
      media.serviceId4k !== undefined &&
      media.externalServiceId4k !== null &&
      media.externalServiceId4k !== undefined
      ? downloadTracker.getMovieProgress(
          media.serviceId4k,
          media.externalServiceId4k
        )
      : media.serviceId !== null &&
          media.serviceId !== undefined &&
          media.externalServiceId !== null &&
          media.externalServiceId !== undefined
        ? downloadTracker.getMovieProgress(
            media.serviceId,
            media.externalServiceId
          )
        : [];
  }
  if (request.type === MediaType.TV) {
    const downloads =
      request.is4k &&
      media.serviceId4k !== null &&
      media.serviceId4k !== undefined &&
      media.externalServiceId4k !== null &&
      media.externalServiceId4k !== undefined
        ? downloadTracker.getSeriesProgress(
            media.serviceId4k,
            media.externalServiceId4k
          )
        : media.serviceId !== null &&
            media.serviceId !== undefined &&
            media.externalServiceId !== null &&
            media.externalServiceId !== undefined
          ? downloadTracker.getSeriesProgress(
              media.serviceId,
              media.externalServiceId
            )
          : [];
    if (!request.seasons?.length) {
      return downloads;
    }

    const requestedSeasons = new Set(
      request.seasons
        .filter(isOutstandingSeasonRequest)
        .map((season) => season.seasonNumber)
    );
    return downloads.filter(
      (download) =>
        !download.episode || requestedSeasons.has(download.episode.seasonNumber)
    );
  }
  if (request.type === MediaType.MUSIC) {
    const target = getMusicTarget(request);
    return target?.serverId !== null &&
      target?.serverId !== undefined &&
      target.externalServiceId !== null &&
      target.externalServiceId !== undefined
      ? downloadTracker.getMusicProgress(
          target.serverId,
          target.externalServiceId
        )
      : [];
  }
  if (request.type === MediaType.COMIC) {
    // Kapowarr and BackIssue expose live download queues; Mylar3 does not
    // (and cannot cancel an individual queued download), so a Mylar-backed
    // comic never has live progress data here.
    const target = getComicRequestTarget(media, request);
    return (target?.serviceType === 'kapowarr' ||
      target?.serviceType === 'backissue') &&
      target.externalServiceId != null
      ? downloadTracker.getComicProgress(
          target.serverId,
          target.externalServiceId,
          target.serviceType
        )
      : [];
  }
  if (request.type === MediaType.ADULT) {
    const target = getAdultTarget(request);
    return target?.serverId != null && target.externalServiceId != null
      ? downloadTracker.getAdultProgress(
          target.serverId,
          target.externalServiceId
        )
      : [];
  }

  const ebookDownloads =
    media.serviceId !== null &&
    media.serviceId !== undefined &&
    media.externalServiceId !== null &&
    media.externalServiceId !== undefined
      ? downloadTracker.getBookProgress(
          media.serviceId,
          media.externalServiceId
        )
      : [];
  const audiobookDownloads =
    media.audiobookServiceId !== null &&
    media.audiobookServiceId !== undefined &&
    media.audiobookExternalServiceId !== null &&
    media.audiobookExternalServiceId !== undefined
      ? downloadTracker.getBookProgress(
          media.audiobookServiceId,
          media.audiobookExternalServiceId
        )
      : [];

  if (request.bookFormat === 'audiobook') {
    return audiobookDownloads;
  }
  if (request.bookFormat === 'both') {
    return [...ebookDownloads, ...audiobookDownloads];
  }
  return ebookDownloads;
};

const getServarrHistoryEvidence = (
  request: RequestLike
): ServarrHistoryEvidence | undefined => {
  const { media } = request;
  if (!media) {
    return undefined;
  }

  if (request.type === MediaType.ADULT) {
    const target = getAdultTarget(request);
    return target?.serverId != null && target.externalServiceId != null
      ? downloadTracker.getAdultHistoryEvidence(
          target.serverId,
          target.externalServiceId,
          request.createdAt
        )
      : undefined;
  }
  const musicTarget =
    request.type === MediaType.MUSIC ? getMusicTarget(request) : undefined;
  const serverId =
    request.type === MediaType.MUSIC
      ? musicTarget?.serverId
      : request.is4k &&
          (request.type === MediaType.MOVIE || request.type === MediaType.TV)
        ? media.serviceId4k
        : media.serviceId;
  const externalServiceId =
    request.type === MediaType.MUSIC
      ? musicTarget?.externalServiceId
      : request.is4k &&
          (request.type === MediaType.MOVIE || request.type === MediaType.TV)
        ? media.externalServiceId4k
        : media.externalServiceId;
  if (
    serverId === null ||
    serverId === undefined ||
    externalServiceId === null ||
    externalServiceId === undefined
  ) {
    return undefined;
  }

  if (request.type === MediaType.MOVIE) {
    return downloadTracker.getMovieHistoryEvidence(
      serverId,
      externalServiceId,
      request.createdAt
    );
  }
  if (request.type === MediaType.TV) {
    return downloadTracker.getSeriesHistoryEvidence(
      serverId,
      externalServiceId,
      request.createdAt
    );
  }
  if (request.type === MediaType.MUSIC) {
    return downloadTracker.getMusicHistoryEvidence(
      serverId,
      externalServiceId,
      request.createdAt
    );
  }
  return undefined;
};

const getServiceName = (request: RequestLike): string | null => {
  if (!request.media) {
    return null;
  }

  const settings = getExternalRuntimeConfig();
  const names = new Set<string>();
  const add = (name: string | undefined) => {
    if (name) names.add(name);
  };

  if (request.type === MediaType.MOVIE) {
    add(
      settings.radarr.find(
        (server) =>
          server.id ===
          (request.is4k ? request.media.serviceId4k : request.media.serviceId)
      )?.name
    );
  } else if (request.type === MediaType.TV) {
    add(
      settings.sonarr.find(
        (server) =>
          server.id ===
          (request.is4k ? request.media.serviceId4k : request.media.serviceId)
      )?.name
    );
  } else if (request.type === MediaType.MUSIC) {
    const target = getMusicTarget(request);
    const musicServices =
      target?.serviceType === 'droppedneedle'
        ? settings.droppedneedle
        : target?.serviceType === 'aurral'
          ? settings.aurral
          : settings.lidarr;
    add(musicServices.find((server) => server.id === target?.serverId)?.name);
  } else if (request.type === MediaType.COMIC) {
    const target = getComicRequestTarget(request.media, request);
    const comicServices =
      target?.serviceType === 'kapowarr'
        ? settings.kapowarr
        : target?.serviceType === 'backissue'
          ? settings.backissue
          : settings.mylar;
    add(comicServices.find((server) => server.id === target?.serverId)?.name);
  } else if (request.type === MediaType.ADULT) {
    add(
      settings.whisparr.find(
        (server) => server.id === getAdultTarget(request)?.serverId
      )?.name
    );
  } else if (
    request.type === MediaType.MAGAZINE ||
    request.type === MediaType.SPORTS
  ) {
    const target = getCatalogTrackingTarget(request);
    const services =
      request.type === MediaType.MAGAZINE
        ? settings.lazylibrarian
        : settings.sportarr;
    add(services.find((server) => server.id === target?.serverId)?.name);
  } else {
    const formats =
      request.bookFormat === 'both'
        ? (['ebook', 'audiobook'] as const)
        : request.bookFormat === 'audiobook'
          ? (['audiobook'] as const)
          : (['ebook'] as const);
    for (const format of formats) {
      add(
        settings.readarr.find((server) => {
          const serviceId =
            format === 'audiobook'
              ? request.media.audiobookServiceId
              : request.media.serviceId;
          return (
            server.id === serviceId &&
            readarrServiceSupportsFormat(server, format)
          );
        })?.name
      );
    }
  }

  return names.size > 0 ? [...names].join(' + ') : null;
};

const getMessage = (
  stage: RequestStatusStage,
  queueFailure = false,
  mediaType?: MediaType
): string => {
  if (mediaType === MediaType.BOOK) {
    if (stage === RequestStatusStage.UNAVAILABLE) {
      return 'No usable edition is available from the connected book service. Check the requested edition and the service catalog or acquisition sources, then retry when they are ready.';
    }
    if (stage === RequestStatusStage.FAILED) {
      return queueFailure
        ? 'The connected book service reported a download or import failure. Check its queue or logs for the cause, fix it there, then retry here.'
        : 'The connected book service could not accept this request. Check its connection and metadata provider settings, then retry.';
    }
  }

  if (mediaType === MediaType.COMIC) {
    if (stage === RequestStatusStage.UNAVAILABLE) {
      return 'No usable release is available from the connected comics service. Check the requested comic and the service catalog or acquisition sources, then retry when they are ready.';
    }
    if (stage === RequestStatusStage.FAILED) {
      return queueFailure
        ? 'The connected comics service reported a download or import failure. Check its queue or logs for the cause, fix it there, then retry here.'
        : 'The connected comics service could not accept this request. Check its connection and ComicVine metadata settings, then retry.';
    }
  }

  if (mediaType === MediaType.ADULT) {
    if (stage === RequestStatusStage.UNAVAILABLE) {
      return 'Whisparr has not found a usable release for this adult scene yet. Check its indexer categories and acquisition settings, then retry.';
    }
    if (stage === RequestStatusStage.FAILED) {
      return queueFailure
        ? 'Whisparr reported a download or import failure. Check its queue and logs, fix the issue there, then retry.'
        : 'Whisparr could not accept this scene request. Check the connection and scene metadata, then retry.';
    }
  }

  switch (stage) {
    case RequestStatusStage.REQUESTED:
      return 'Your request is waiting for approval.';
    case RequestStatusStage.APPROVED:
      return 'Your request was approved and is waiting to be dispatched.';
    case RequestStatusStage.SEARCHING:
      return 'Searching for a usable release.';
    case RequestStatusStage.DOWNLOADING:
      return 'A usable release is downloading.';
    case RequestStatusStage.IMPORTING:
      return 'The download is being imported.';
    case RequestStatusStage.LIBRARY:
      return 'The media is being added to your library.';
    case RequestStatusStage.AVAILABLE:
      return 'The requested media is available.';
    case RequestStatusStage.UNAVAILABLE:
      return 'No usable release is currently available.';
    case RequestStatusStage.FAILED:
      return queueFailure
        ? 'The download or import failed.'
        : 'The request could not be completed.';
    case RequestStatusStage.DECLINED:
      return 'This request was declined.';
    case RequestStatusStage.CANCELLED:
      return 'This request was cancelled.';
  }
};

const REQUEST_STATUS_MESSAGE_KEYS = new Map<string, RequestStatusMessageKey>([
  [
    'No usable edition is available from the connected book service. Check the requested edition and the service catalog or acquisition sources, then retry when they are ready.',
    'bookUnavailable',
  ],
  [
    'The connected book service reported a download or import problem. Ask an administrator to check its queue or logs, fix the issue there, then retry the request.',
    'bookQueueFailed',
  ],
  [
    'Bindery declined this request. Ask an administrator to review it in Bindery, then retry here if the book is still wanted.',
    'binderyDeclined',
  ],
  [
    'Bindery no longer has the linked request. Ask an administrator to check Bindery, then retry here if the book is still wanted.',
    'binderyRequestMissing',
  ],
  [
    'The connected book service could not accept this request. Check its connection and metadata provider settings, then retry.',
    'bookCouldNotAccept',
  ],
  [
    'No usable release is available from the connected comics service. Check the requested comic and the service catalog or acquisition sources, then retry when they are ready.',
    'comicUnavailable',
  ],
  [
    'The connected comics service reported a download or import failure. Check its queue or logs for the cause, fix it there, then retry here.',
    'comicQueueFailed',
  ],
  [
    'The connected comics service could not accept this request. Check its connection and ComicVine metadata settings, then retry.',
    'comicCouldNotAccept',
  ],
  [
    'Whisparr has not found a usable release for this adult scene yet. Check its indexer categories and acquisition settings, then retry.',
    'adultUnavailable',
  ],
  [
    'Whisparr reported a download or import failure. Check its queue and logs, fix the issue there, then retry.',
    'adultQueueFailed',
  ],
  [
    'Whisparr could not accept this scene request. Check the connection and scene metadata, then retry.',
    'adultCouldNotAccept',
  ],
  ['Your request is waiting for approval.', 'waitingForApproval'],
  [
    'Your request was approved and is waiting to be dispatched.',
    'approvedWaitingDispatch',
  ],
  ['Searching for a usable release.', 'searching'],
  ['A usable release is downloading.', 'downloading'],
  ['The download is being imported.', 'importing'],
  ['The media is being added to your library.', 'addingToLibrary'],
  ['The requested media is available.', 'available'],
  ['No usable release is currently available.', 'unavailable'],
  ['The download or import failed.', 'downloadImportFailed'],
  ['The request could not be completed.', 'couldNotComplete'],
  ['This request was declined.', 'declined'],
  ['This request was cancelled.', 'cancelled'],
  ['No release found. Use an interactive search in Lidarr.', 'noReleaseFound'],
  [
    'Waiting for a usable release. No active download or import is currently reported.',
    'waitingForUsableRelease',
  ],
  [
    'ChaptarrNG is preparing the requested ebook while it imports the author.',
    'preparingEbook',
  ],
  [
    'ChaptarrNG is preparing the requested audiobook while it imports the author.',
    'preparingAudiobook',
  ],
  [
    'Waiting for Bookshelf to prepare the requested book.',
    'waitingForBookshelf',
  ],
  [
    'Waiting for Bindery to approve this request. Enable Auto-approve requests for this account in Bindery if acquisition should start immediately.',
    'waitingForBinderyApproval',
  ],
  [
    'SeerrNG is preparing a Bookshelf search for this title. Availability will update after a library scan finds the book.',
    'preparingBookshelfSearch',
  ],
  [
    'The connected book service is handling acquisition for this title. SeerrNG will update availability when the book appears in its library.',
    'preparingBookServiceAcquisition',
  ],
  ['Aurral is searching for this album.', 'aurralSearching'],
  ['Aurral is downloading this album.', 'aurralDownloading'],
  ['Aurral is importing tracks for this album.', 'aurralImporting'],
  [
    'Aurral could not download this album. Check activity in Aurral and retry when ready.',
    'aurralFailed',
  ],
  [
    'The request was retried and is waiting to be dispatched.',
    'requestRetried',
  ],
  ['Approved for processing.', 'approvedForProcessing'],
]);

/** Resolve only app-authored source phrases, never persisted/provider text. */
export const getRequestStatusMessageKey = (
  message: string | null | undefined
): RequestStatusMessageKey | undefined =>
  message ? REQUEST_STATUS_MESSAGE_KEYS.get(message) : undefined;

// ---- member wording ----
// Status messages are written for the people who run the services ("check its
// queue", "Bindery", "Lidarr"). Someone who only asked for a title gets a short
// version that says what happens next; request managers keep the detail.
export const MEMBER_REQUEST_FAILED_MESSAGE =
  "We couldn't get this one. You can try again, and if it still doesn't work, let your admin know.";
export const MEMBER_REQUEST_UNAVAILABLE_MESSAGE =
  "There's no copy to get right now. You can try again later.";
export const MEMBER_REQUEST_PREPARING_MESSAGE =
  "Getting this ready. It will show as available once it's in the library.";
// a download the client has queued but not started (0%): "Queued", not "downloading"
export const MEMBER_REQUEST_QUEUED_MESSAGE =
  "It's in line to download and will start soon.";
// "waiting to be dispatched" is how the services see it
export const MEMBER_REQUEST_APPROVED_MESSAGE =
  'Your request was approved. It will start soon.';
export const MEMBER_REQUEST_RETRIED_MESSAGE =
  "We're trying this one again. It will start soon.";
export const MEMBER_REQUEST_SEARCHING_MESSAGE =
  'Looking for a copy to download.';
export const MEMBER_REQUEST_SEARCHING_DELAYED_MESSAGE =
  'No copy has been found yet. It keeps looking automatically — new releases can take days or weeks.';
export const MEMBER_REQUEST_SEARCHING_LONG_DELAYED_MESSAGE =
  'No copy has been found yet. It keeps looking automatically — new releases can take days or weeks. If it has been waiting this long, you can ask an admin.';

export const SEARCHING_DELAY_MS = 6 * 60 * 60 * 1000;
export const SEARCHING_LONG_DELAY_MS = 7 * 24 * 60 * 60 * 1000;

const MEMBER_MESSAGES: Partial<Record<RequestStatusMessageKey, string>> = {
  approvedWaitingDispatch: MEMBER_REQUEST_APPROVED_MESSAGE,
  requestRetried: MEMBER_REQUEST_RETRIED_MESSAGE,
  waitingForBinderyApproval: 'Your request is waiting for approval.',
  binderyDeclined: 'This request was declined.',
  binderyRequestMissing: MEMBER_REQUEST_FAILED_MESSAGE,
  noReleaseFound: MEMBER_REQUEST_UNAVAILABLE_MESSAGE,
  waitingForUsableRelease: MEMBER_REQUEST_SEARCHING_MESSAGE,
  aurralFailed: MEMBER_REQUEST_FAILED_MESSAGE,
  aurralSearching: 'Searching for a usable release.',
  aurralDownloading: 'A usable release is downloading.',
  aurralImporting: 'The download is being imported.',
  preparingEbook: MEMBER_REQUEST_PREPARING_MESSAGE,
  preparingAudiobook: MEMBER_REQUEST_PREPARING_MESSAGE,
  waitingForBookshelf: MEMBER_REQUEST_PREPARING_MESSAGE,
  preparingBookshelfSearch: MEMBER_REQUEST_PREPARING_MESSAGE,
  preparingBookServiceAcquisition: MEMBER_REQUEST_PREPARING_MESSAGE,
};

const isMemberSearchingDelayEligible = (
  key: RequestStatusMessageKey | undefined,
  message: string | null
): boolean =>
  key === 'waitingForUsableRelease' ||
  key === 'searching' ||
  key === 'aurralSearching' ||
  !message ||
  message === MEMBER_REQUEST_SEARCHING_MESSAGE ||
  message === MEMBER_REQUEST_SEARCHING_DELAYED_MESSAGE ||
  message === MEMBER_REQUEST_SEARCHING_LONG_DELAYED_MESSAGE;

/**
 * The status as the viewer should read it: unchanged for request managers.
 * Members also don't see which service handles the request ("Sonarr").
 */
export const requestStatusForViewer = <
  T extends {
    stage: RequestStatusStage;
    message: string | null;
    messageKey?: RequestStatusMessageKey;
    service?: string | null;
    percent?: number | null;
  },
>(
  status: T,
  canManageRequests: boolean,
  options?: { searchingAgeMs?: number }
): T => {
  if (canManageRequests) return status;
  const key = status.messageKey ?? getRequestStatusMessageKey(status.message);
  let message: string | null;
  if (status.stage === RequestStatusStage.FAILED)
    message = MEMBER_REQUEST_FAILED_MESSAGE;
  else if (status.stage === RequestStatusStage.UNAVAILABLE)
    message = MEMBER_REQUEST_UNAVAILABLE_MESSAGE;
  else if (
    status.stage === RequestStatusStage.DOWNLOADING &&
    status.percent === 0
  )
    // Lumen labels a download at 0% "Queued": the sentence says the same
    message = MEMBER_REQUEST_QUEUED_MESSAGE;
  else if (
    status.stage === RequestStatusStage.SEARCHING &&
    typeof options?.searchingAgeMs === 'number' &&
    Number.isFinite(options.searchingAgeMs) &&
    isMemberSearchingDelayEligible(key, status.message)
  ) {
    message =
      options.searchingAgeMs >= SEARCHING_LONG_DELAY_MS
        ? MEMBER_REQUEST_SEARCHING_LONG_DELAYED_MESSAGE
        : options.searchingAgeMs >= SEARCHING_DELAY_MS
          ? MEMBER_REQUEST_SEARCHING_DELAYED_MESSAGE
          : MEMBER_REQUEST_SEARCHING_MESSAGE;
  } else if (key && MEMBER_MESSAGES[key]) message = MEMBER_MESSAGES[key]!;
  else if (key) message = status.message;
  // text from a service (or a person) that the app did not write: the plain
  // stage wording instead
  else message = status.message ? getMessage(status.stage) : status.message;
  const hideService = !!status.service;
  if (message === status.message && !hideService) return status;
  return {
    ...status,
    ...(hideService ? { service: null } : {}),
    ...(message === status.message
      ? {}
      : { message, messageKey: getRequestStatusMessageKey(message) }),
  };
};

const isRequestStatusMessageKey = (
  value: string | null | undefined
): value is RequestStatusMessageKey =>
  !!value &&
  [...REQUEST_STATUS_MESSAGE_KEYS.values()].includes(
    value as RequestStatusMessageKey
  );

const getStageFromRequest = (
  request: RequestLike,
  options: StatusOptions
): {
  stage: RequestStatusStage;
  queueFailure: boolean;
  downloads: DownloadingItem[];
  message?: string;
} => {
  if (request.status === MediaRequestStatus.DECLINED) {
    return {
      stage: RequestStatusStage.DECLINED,
      queueFailure: false,
      downloads: [],
    };
  }
  if (request.status === MediaRequestStatus.FAILED) {
    const failedMusicTarget =
      request.type === MediaType.MUSIC ? getMusicTarget(request) : undefined;
    const failedAurralStatus =
      failedMusicTarget?.serviceType === 'aurral' &&
      failedMusicTarget.externalServiceId != null
        ? getRequestedAurralAlbumStatus(
            failedMusicTarget.serverId,
            failedMusicTarget.externalServiceId
          )
        : undefined;
    return {
      stage: RequestStatusStage.FAILED,
      queueFailure: false,
      downloads: [],
      ...(failedAurralStatus === 'blocked' ||
      failedAurralStatus === 'cancelled' ||
      failedAurralStatus === 'failed'
        ? {
            message:
              'Aurral could not download this album. Check activity in Aurral and retry when ready.',
          }
        : {}),
    };
  }

  const now = options.now ?? Date.now();
  const downloads = options.downloads ?? getDownloadItems(request);
  const servarrHistory =
    options.servarrHistory ?? getServarrHistoryEvidence(request);
  // a failing queue item that hasn't persisted yet reads as the import (or
  // download) it is retrying, below
  if (
    hasPersistentQueueFailure(downloads, now, getQueueFailureScopes(request))
  ) {
    return { stage: RequestStatusStage.FAILED, queueFailure: true, downloads };
  }

  if (isDeletedStatus(getRequestedMediaStatus(request))) {
    return {
      stage: RequestStatusStage.UNAVAILABLE,
      queueFailure: false,
      downloads,
    };
  }
  if (isRequestSatisfied(request)) {
    return {
      stage: RequestStatusStage.AVAILABLE,
      queueFailure: false,
      downloads,
    };
  }
  if (downloads.some(isImportingQueueItem)) {
    return {
      stage: RequestStatusStage.IMPORTING,
      queueFailure: false,
      downloads,
    };
  }
  if (downloads.length > 0) {
    return {
      stage: RequestStatusStage.DOWNLOADING,
      queueFailure: false,
      downloads,
    };
  }

  const historyAge = servarrHistory
    ? now - servarrHistory.observedAt.getTime()
    : Number.POSITIVE_INFINITY;
  // a failed grab is usually followed by another grab: give the *arr the
  // same time to try again before telling anyone it failed
  if (servarrHistory?.stage === 'failed') {
    return historyAge >= QUEUE_FAILURE_PERSIST_MS
      ? { stage: RequestStatusStage.FAILED, queueFailure: true, downloads }
      : {
          stage: RequestStatusStage.DOWNLOADING,
          queueFailure: false,
          downloads,
        };
  }
  if (servarrHistory?.stage === 'grabbed') {
    return {
      stage:
        historyAge < GRAB_QUEUE_LAG_MS
          ? RequestStatusStage.DOWNLOADING
          : RequestStatusStage.IMPORTING,
      queueFailure: false,
      downloads,
    };
  }
  if (servarrHistory?.stage === 'imported') {
    return {
      stage:
        request.type === MediaType.MUSIC
          ? RequestStatusStage.IMPORTING
          : RequestStatusStage.LIBRARY,
      queueFailure: false,
      downloads,
    };
  }

  if (options.bookSearchState === 'importing') {
    return {
      stage: RequestStatusStage.IMPORTING,
      queueFailure: false,
      downloads,
    };
  }
  if (options.bookSearchState === 'grabbed') {
    return {
      stage: RequestStatusStage.DOWNLOADING,
      queueFailure: false,
      downloads,
    };
  }
  if (options.bookSearchState === 'searching') {
    return {
      stage: RequestStatusStage.SEARCHING,
      queueFailure: false,
      downloads,
    };
  }
  if (options.bookSearchState === 'pending') {
    const pendingFormat = options.bookImportProgresses?.[0]?.format;
    const message = options.bookorbitRequestPending
      ? 'Waiting for BookOrbit to approve this request. Configure approval and download automation in BookOrbit to continue automatically.'
      : options.binderyRequestPending
        ? 'Waiting for Bindery to approve this request. Enable Auto-approve requests for this account in Bindery if acquisition should start immediately.'
        : pendingFormat
          ? `ChaptarrNG is preparing the requested ${pendingFormat === 'audiobook' ? 'audiobook' : 'ebook'} while it imports the author.`
          : 'Waiting for Bookshelf to prepare the requested book.';
    return {
      stage: RequestStatusStage.SEARCHING,
      queueFailure: false,
      downloads,
      message,
    };
  }
  if (options.bookSearchState === 'needs_review') {
    return {
      stage: RequestStatusStage.SEARCHING,
      queueFailure: false,
      downloads,
      message:
        'BookOrbit needs a review or manual acquisition step. Open the request in BookOrbit to continue.',
    };
  }
  if (options.bookSearchState === 'monitoring') {
    return {
      stage: RequestStatusStage.SEARCHING,
      queueFailure: false,
      downloads,
      message:
        'The connected book service is handling acquisition for this title. SeerrNG will update availability when the book appears in its library.',
    };
  }

  if (request.type === MediaType.MUSIC && hasRequestedServiceLink(request)) {
    const musicTarget = getMusicTarget(request);
    if (musicTarget?.serviceType === 'aurral') {
      const aurralStatus =
        musicTarget.externalServiceId != null
          ? getRequestedAurralAlbumStatus(
              musicTarget.serverId,
              musicTarget.externalServiceId
            )
          : undefined;
      if (aurralStatus === 'complete') {
        return {
          stage: RequestStatusStage.AVAILABLE,
          queueFailure: false,
          downloads,
        };
      }
      if (aurralStatus === 'downloading') {
        return {
          stage: RequestStatusStage.DOWNLOADING,
          queueFailure: false,
          downloads,
          message: 'Aurral is downloading this album.',
        };
      }
      if (aurralStatus === 'partial') {
        return {
          stage: RequestStatusStage.IMPORTING,
          queueFailure: false,
          downloads,
          message:
            'Aurral has some of the tracks for this album. The rest may not be available yet.',
        };
      }
      if (
        aurralStatus === 'blocked' ||
        aurralStatus === 'cancelled' ||
        aurralStatus === 'failed'
      ) {
        return {
          stage: RequestStatusStage.FAILED,
          queueFailure: true,
          downloads,
          message:
            'Aurral could not download this album. Check activity in Aurral and retry when ready.',
        };
      }
      return {
        stage: RequestStatusStage.SEARCHING,
        queueFailure: false,
        downloads,
        message: 'Aurral is searching for this album.',
      };
    }
    if (
      options.latestEvent &&
      (options.latestEvent.stage === RequestStatusStage.DOWNLOADING ||
        options.latestEvent.stage === RequestStatusStage.IMPORTING ||
        options.latestEvent.stage === RequestStatusStage.LIBRARY)
    ) {
      return {
        stage: RequestStatusStage.IMPORTING,
        queueFailure: false,
        downloads,
      };
    }
    const searchTime =
      options.musicSearchTime === undefined
        ? musicTarget?.externalServiceId != null
          ? getRequestedMusicSearchTime(
              musicTarget.serverId,
              musicTarget.externalServiceId
            )
          : undefined
        : (options.musicSearchTime ?? undefined);
    if (
      searchTime &&
      searchTime.getTime() >= request.updatedAt.getTime() &&
      Date.now() - searchTime.getTime() >= COMPLETED_MUSIC_SEARCH_SETTLE_MS
    ) {
      return {
        stage: RequestStatusStage.UNAVAILABLE,
        queueFailure: false,
        downloads,
        message: 'No release found. Use an interactive search in Lidarr.',
      };
    }
  }

  const latestEventIsCurrent =
    !!options.latestEvent &&
    options.latestEvent.createdAt.getTime() >= request.updatedAt.getTime();
  if (
    !options.resetTerminalOverride &&
    latestEventIsCurrent &&
    options.latestEvent?.stage === RequestStatusStage.UNAVAILABLE &&
    request.status === MediaRequestStatus.APPROVED &&
    (!hasRequestedServiceLink(request) ||
      (request.type === MediaType.BOOK &&
        request.bookFormat === 'both' &&
        !isRequestSatisfied(request)))
  ) {
    return {
      stage: RequestStatusStage.UNAVAILABLE,
      queueFailure: false,
      downloads,
    };
  }
  if (
    !options.resetTerminalOverride &&
    latestEventIsCurrent &&
    options.latestEvent?.stage === RequestStatusStage.FAILED &&
    request.status === MediaRequestStatus.APPROVED
  ) {
    return { stage: RequestStatusStage.FAILED, queueFailure: true, downloads };
  }

  if (request.status === MediaRequestStatus.PENDING) {
    return {
      stage: RequestStatusStage.REQUESTED,
      queueFailure: false,
      downloads,
    };
  }
  if (
    request.type === MediaType.COMIC &&
    hasRequestedServiceLink(request) &&
    getRequestedMediaStatus(request) === MediaStatus.PARTIALLY_AVAILABLE
  ) {
    // Some volumes/issues are in the library, nothing is downloading now.
    const progress = (
      request.media as { comicProgress?: { owned: number; total: number } }
    )?.comicProgress;
    return {
      stage: RequestStatusStage.LIBRARY,
      queueFailure: false,
      downloads,
      message: progress
        ? `${progress.owned} of ${progress.total} in the library. The rest arrive as they are found.`
        : 'Part of this series is in the library. The rest arrive as they are found.',
    };
  }
  if (
    (request.type === MediaType.MOVIE ||
      request.type === MediaType.TV ||
      request.type === MediaType.COMIC ||
      request.type === MediaType.MAGAZINE ||
      request.type === MediaType.SPORTS) &&
    hasRequestedServiceLink(request)
  ) {
    // A service tracking entry and PROCESSING status are created at dispatch,
    // before any release is grabbed. Only the queue/import-history evidence
    // above may advance an unavailable video into download/import stages.
    // Recompute this even when old events or a request flag claim completion.
    return {
      stage: options.dispatchPending
        ? RequestStatusStage.APPROVED
        : RequestStatusStage.SEARCHING,
      queueFailure: false,
      downloads,
      ...(options.dispatchPending
        ? {}
        : {
            message:
              'Waiting for a usable release. No active download or import is currently reported.',
          }),
    };
  }
  // A book is linked to the book service (and its media PROCESSING) the moment
  // it is sent, before any release is found: History said "Adding to Library"
  // a second after "Approved", then "Downloading". It is only being added once
  // a download or import was seen for it.
  const bookAwaitingDownload =
    request.type === MediaType.BOOK &&
    getRequestedMediaStatus(request) === MediaStatus.PROCESSING &&
    !(
      request.bookFormat === 'both' &&
      hasRequestedBookFormat(request.media, 'ebook') !==
        hasRequestedBookFormat(request.media, 'audiobook')
    ) &&
    !(
      options.latestEvent &&
      (options.latestEvent.stage === RequestStatusStage.DOWNLOADING ||
        options.latestEvent.stage === RequestStatusStage.IMPORTING ||
        options.latestEvent.stage === RequestStatusStage.LIBRARY)
    );
  if (
    request.status === MediaRequestStatus.COMPLETED &&
    !bookAwaitingDownload
  ) {
    return {
      stage: hasRequestedServiceLink(request)
        ? RequestStatusStage.LIBRARY
        : RequestStatusStage.APPROVED,
      queueFailure: false,
      downloads,
    };
  }
  if (
    hasRequestedServiceLink(request) &&
    request.type !== MediaType.MUSIC &&
    !bookAwaitingDownload
  ) {
    const isMixedBookFormatProgress =
      request.type === MediaType.BOOK &&
      request.bookFormat === 'both' &&
      hasRequestedBookFormat(request.media, 'ebook') !==
        hasRequestedBookFormat(request.media, 'audiobook');
    const isIncompleteMediaStatus = [
      MediaStatus.PROCESSING,
      MediaStatus.PARTIALLY_AVAILABLE,
    ].includes(getRequestedMediaStatus(request));

    if (isMixedBookFormatProgress || isIncompleteMediaStatus) {
      return {
        stage: RequestStatusStage.LIBRARY,
        queueFailure: false,
        downloads,
      };
    }
  }
  if (options.dispatchPending) {
    return {
      stage: RequestStatusStage.APPROVED,
      queueFailure: false,
      downloads,
    };
  }

  return {
    stage: RequestStatusStage.SEARCHING,
    queueFailure: false,
    downloads,
  };
};

export const getRequestStatus = (
  request: RequestLike,
  options: StatusOptions = {}
): RequestStatusSnapshot => {
  const result = getStageFromRequest(request, options);
  const metrics = calculateDownloadMetrics(result.downloads);
  const stage = result.stage;
  const latestEvent = options.latestEvent;
  const hasGenericBookFailureMessage =
    request.type === MediaType.BOOK &&
    (latestEvent?.messageKey === 'unavailable' ||
      latestEvent?.messageKey === 'downloadImportFailed' ||
      latestEvent?.messageKey === 'couldNotComplete');
  const useLatestEventMessage =
    !result.message &&
    latestEvent &&
    (stage === RequestStatusStage.UNAVAILABLE ||
      stage === RequestStatusStage.FAILED) &&
    latestEvent.stage === stage &&
    !!latestEvent.message &&
    !hasGenericBookFailureMessage;
  const message =
    result.message ??
    (useLatestEventMessage
      ? latestEvent.message!
      : getMessage(stage, result.queueFailure, request.type));
  const messageKey = result.message
    ? getRequestStatusMessageKey(result.message)
    : useLatestEventMessage
      ? isRequestStatusMessageKey(latestEvent?.messageKey)
        ? latestEvent.messageKey
        : undefined
      : getRequestStatusMessageKey(message);

  return {
    stage,
    attempt: latestEvent?.attempt ?? 0,
    percent: metrics.percent,
    size: metrics.size,
    sizeLeft: metrics.sizeLeft,
    estimatedCompletionTime: metrics.estimatedCompletionTime,
    downloadCount: result.downloads.length,
    downloadId: metrics.downloadId,
    service: getServiceName(request) ?? latestEvent?.service ?? null,
    message,
    ...(messageKey ? { messageKey } : {}),
    observedAt: new Date(),
    isTerminal: (REQUEST_STATUS_TERMINAL_STAGES as readonly string[]).includes(
      stage
    ),
    needsAttention:
      stage === RequestStatusStage.UNAVAILABLE ||
      stage === RequestStatusStage.FAILED ||
      stage === RequestStatusStage.DECLINED ||
      stage === RequestStatusStage.CANCELLED,
    retryable:
      request.status === MediaRequestStatus.FAILED ||
      (stage === RequestStatusStage.UNAVAILABLE &&
        request.status === MediaRequestStatus.APPROVED &&
        !hasRequestedServiceLink(request)),
    ...(options.bookImportProgresses?.length
      ? { bookImportProgresses: options.bookImportProgresses }
      : {}),
  };
};

const getStatusEventRepository = (
  manager?: EntityManager
): Repository<MediaRequestStatusEvent> =>
  manager?.getRepository(MediaRequestStatusEvent) ??
  getRepository(MediaRequestStatusEvent);

const getLatestStatusEvent = async (
  requestId: number,
  manager?: EntityManager
): Promise<MediaRequestStatusEvent | null> =>
  getStatusEventRepository(manager).findOne({
    where: { requestId },
    order: { id: 'DESC' },
  });

const getDispatchPending = async (
  requestId: number,
  manager?: EntityManager
): Promise<boolean> =>
  (
    manager?.getRepository(RequestDispatchOutbox) ??
    getRepository(RequestDispatchOutbox)
  ).exists({ where: { requestId } });

const getBookSearchSnapshot = async (
  requestId: number,
  manager?: EntityManager
): Promise<BookSearchSnapshot> => {
  const records = await (
    manager?.getRepository(BookRequestSearch) ??
    getRepository(BookRequestSearch)
  ).find({
    where: { requestId },
    select: {
      state: true,
      providerManagedSearch: true,
      binderyRequestId: true,
      bookorbitRequestId: true,
      format: true,
      pendingId: true,
      pendingAttemptCount: true,
      pendingMaxAttempts: true,
      pendingNextAttemptAt: true,
    },
  });
  const trackedSearches = records.filter(
    (record) => !record.providerManagedSearch
  );
  const state = trackedSearches.some((record) => record.state === 'importing')
    ? 'importing'
    : trackedSearches.some((record) => record.state === 'grabbed')
      ? 'grabbed'
      : trackedSearches.some(
            (record) =>
              record.state === 'searching' || record.state === 'settling'
          )
        ? 'searching'
        : trackedSearches.some((record) => record.state === 'needs_review')
          ? 'needs_review'
          : trackedSearches.some((record) => record.state === 'pending')
            ? 'pending'
            : trackedSearches.some((record) => record.state === 'monitoring')
              ? 'monitoring'
              : undefined;
  return {
    state,
    binderyRequestPending: trackedSearches.some(
      (record) => record.state === 'pending' && record.binderyRequestId != null
    ),
    bookorbitRequestPending: trackedSearches.some(
      (record) =>
        record.state === 'pending' && record.bookorbitRequestId != null
    ),
    pendingImports: trackedSearches
      .filter(
        (record) => record.state === 'pending' && record.pendingId != null
      )
      .map((record) => ({
        format: record.format,
        ...(record.pendingAttemptCount != null
          ? { attemptCount: record.pendingAttemptCount }
          : {}),
        ...(record.pendingMaxAttempts != null
          ? { maxAttempts: record.pendingMaxAttempts }
          : {}),
        ...(record.pendingNextAttemptAt
          ? { nextAttemptAt: record.pendingNextAttemptAt }
          : {}),
      })),
  };
};

const eventToHistoryItem = (
  event: MediaRequestStatusEvent
): RequestStatusHistoryItem => {
  const message = event.message ?? null;
  const messageKey = isRequestStatusMessageKey(event.messageKey)
    ? event.messageKey
    : undefined;
  return {
    id: event.id,
    requestId: event.requestId,
    requestedById: event.requestedById,
    mediaId: event.mediaId,
    mediaType: event.mediaType,
    stage: event.stage as RequestStatusStage,
    attempt: event.attempt,
    format: event.format ?? null,
    service: event.service ?? null,
    message,
    ...(messageKey ? { messageKey } : {}),
    percent: event.percent ?? null,
    size: event.size ?? null,
    sizeLeft: event.sizeLeft ?? null,
    estimatedCompletionTime: event.estimatedCompletionTime ?? null,
    downloadCount: event.downloadCount,
    downloadId: event.downloadId ?? null,
    createdAt: event.createdAt,
  };
};

const makeFingerprint = (status: RequestStatusSnapshot): string =>
  [
    status.stage,
    status.attempt,
    status.percent === null ? 'unknown' : status.percent.toFixed(1),
    status.sizeLeft === null ? 'unknown' : Math.round(status.sizeLeft),
    status.service ?? 'unknown',
    status.messageKey ?? 'opaque',
    status.downloadCount,
    status.downloadId ?? 'unknown',
  ]
    .join(':')
    .slice(0, 255);

const getAttempt = (
  stage: RequestStatusStage,
  latestEvent?: StatusEventLike
): number =>
  (latestEvent?.attempt ?? 0) +
  (stage === RequestStatusStage.SEARCHING &&
  latestEvent?.stage !== RequestStatusStage.SEARCHING &&
  latestEvent?.messageKey !== 'requestRetried'
    ? 1
    : 0);

const persistStatusEvent = async (
  request: RequestLike,
  status: RequestStatusSnapshot,
  latestEvent: StatusEventLike | undefined,
  manager?: EntityManager
): Promise<void> => {
  if (!request.media) {
    logger.debug(
      'Waiting to record request status until the media row is linked',
      {
        label: 'Request Status',
        requestId: request.id,
      }
    );
    return;
  }

  const repository = getStatusEventRepository(manager);
  const attempt = getAttempt(status.stage, latestEvent);
  status.attempt = attempt;
  const fingerprint = makeFingerprint(status);
  if (
    latestEvent &&
    latestEvent.stage === status.stage &&
    latestEvent.attempt === attempt &&
    latestEvent.fingerprint === fingerprint
  ) {
    return;
  }

  try {
    await repository
      .createQueryBuilder()
      .insert()
      .values(
        new MediaRequestStatusEvent({
          requestId: request.id,
          requestedById: request.requestedBy.id,
          mediaId: request.media.id,
          mediaType: request.type,
          stage: status.stage,
          attempt,
          format: request.bookFormat ?? null,
          service: status.service,
          message: status.message,
          messageKey: status.messageKey ?? null,
          percent: status.percent,
          size: status.size,
          sizeLeft: status.sizeLeft,
          estimatedCompletionTime: status.estimatedCompletionTime,
          downloadCount: status.downloadCount,
          downloadId: status.downloadId,
          fingerprint,
        })
      )
      .orIgnore()
      .execute();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Unable to persist request status event', {
      label: 'Request Status',
      requestId: request.id,
      errorMessage: message,
    });
  }
};

const loadRequest = async (
  requestId: number,
  manager?: EntityManager
): Promise<MediaRequest | null> =>
  (manager?.getRepository(MediaRequest) ?? getRepository(MediaRequest)).findOne(
    {
      where: { id: requestId },
      relations: {
        media: { seasons: true },
        seasons: true,
        requestedBy: true,
      },
      relationLoadStrategy: 'query',
      loadEagerRelations: false,
    }
  );

export const recordRequestStatus = async (
  requestId: number,
  options: {
    manager?: EntityManager;
    resetTerminalOverride?: boolean;
  } = {}
): Promise<RequestStatusSnapshot | undefined> => {
  const request = await loadRequest(requestId, options.manager);
  if (!request) {
    return undefined;
  }
  const latestEvent = await getLatestStatusEvent(requestId, options.manager);
  const [dispatchPending, bookSearch] = await Promise.all([
    getDispatchPending(requestId, options.manager),
    getBookSearchSnapshot(requestId, options.manager),
  ]);
  const status = getRequestStatus(request, {
    latestEvent: latestEvent ?? undefined,
    dispatchPending,
    bookSearchState: bookSearch.state,
    binderyRequestPending: bookSearch.binderyRequestPending,
    bookorbitRequestPending: bookSearch.bookorbitRequestPending,
    bookImportProgresses: bookSearch.pendingImports,
    resetTerminalOverride: options.resetTerminalOverride,
  });
  await persistStatusEvent(
    request,
    status,
    latestEvent ?? undefined,
    options.manager
  );
  return status;
};

export const recordRequestStatusOverride = async (
  requestId: number,
  stage: RequestStatusStage,
  message: string,
  messageKey?: RequestStatusMessageKey
): Promise<void> => {
  const request = await loadRequest(requestId);
  if (!request) {
    return;
  }
  const latestEvent = await getLatestStatusEvent(requestId);
  const status = getRequestStatus(request, {
    latestEvent: latestEvent ?? undefined,
    dispatchPending: false,
  });
  status.stage = stage;
  status.message = message.slice(0, 512);
  status.messageKey = messageKey;
  status.isTerminal = (
    REQUEST_STATUS_TERMINAL_STAGES as readonly string[]
  ).includes(stage);
  status.needsAttention = stage !== RequestStatusStage.AVAILABLE;
  status.observedAt = new Date();
  await persistStatusEvent(request, status, latestEvent ?? undefined);
};

export const recordRequestRetry = async (
  requestId: number,
  manager?: EntityManager
): Promise<void> => {
  const request = await loadRequest(requestId, manager);
  if (!request) {
    return;
  }
  if (!request.media) {
    logger.debug(
      'Waiting to record request retry until the media row is linked',
      {
        label: 'Request Status',
        requestId,
      }
    );
    return;
  }

  const repository = getStatusEventRepository(manager);
  const latestEvent = await getLatestStatusEvent(requestId, manager);
  // A dispatch can fail again before reaching Searching. Give the retry its
  // own attempt so identical failures have distinct history fingerprints.
  const attempt = (latestEvent?.attempt ?? 0) + 1;
  const fingerprint = `retry:${latestEvent?.id ?? 0}:${attempt}`.slice(0, 255);

  try {
    await repository
      .createQueryBuilder()
      .insert()
      .values(
        new MediaRequestStatusEvent({
          requestId: request.id,
          requestedById: request.requestedBy.id,
          mediaId: request.media.id,
          mediaType: request.type,
          stage: RequestStatusStage.APPROVED,
          attempt,
          format: request.bookFormat ?? null,
          service: getServiceName(request) ?? latestEvent?.service ?? null,
          message: 'The request was retried and is waiting to be dispatched.',
          messageKey: 'requestRetried',
          percent: null,
          size: null,
          sizeLeft: null,
          estimatedCompletionTime: null,
          downloadCount: 0,
          downloadId: null,
          fingerprint,
        })
      )
      .orIgnore()
      .execute();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Unable to persist request retry event', {
      label: 'Request Status',
      requestId,
      errorMessage: message,
    });
  }
};

export const recordRequestCancellation = async (
  request: Pick<
    RequestLike,
    'id' | 'type' | 'bookFormat' | 'requestedBy' | 'media'
  >,
  options: { manager?: EntityManager } = {}
): Promise<void> => {
  if (!request.requestedBy || !request.media) {
    logger.warn(
      'Skipping request cancellation event without request relations',
      {
        label: 'Request Status',
        requestId: request.id,
        hasRequestedBy: !!request.requestedBy,
        hasMedia: !!request.media,
      }
    );
    return;
  }
  const repository = getStatusEventRepository(options.manager);
  const existing = await getLatestStatusEvent(request.id, options.manager);
  const status: RequestStatusSnapshot = {
    stage: RequestStatusStage.CANCELLED,
    attempt: existing?.attempt ?? 0,
    percent: null,
    size: null,
    sizeLeft: null,
    estimatedCompletionTime: null,
    downloadCount: 0,
    downloadId: null,
    service: null,
    message: getMessage(RequestStatusStage.CANCELLED),
    messageKey: 'cancelled',
    observedAt: new Date(),
    isTerminal: true,
    needsAttention: true,
    retryable: false,
  };
  const fingerprint = makeFingerprint(status);
  try {
    await repository.insert(
      new MediaRequestStatusEvent({
        requestId: request.id,
        requestedById: request.requestedBy.id,
        mediaId: request.media.id,
        mediaType: request.type,
        stage: status.stage,
        attempt: status.attempt,
        format: request.bookFormat ?? null,
        message: status.message,
        messageKey: status.messageKey,
        downloadCount: 0,
        fingerprint,
      })
    );
  } catch (error) {
    // A duplicate cancellation event is harmless; surface other persistence
    // failures so operators can repair the history table or migration.
    const message = error instanceof Error ? error.message : String(error);
    if (!message.toLocaleLowerCase().includes('unique')) {
      logger.warn('Unable to persist request cancellation event', {
        label: 'Request Status',
        requestId: request.id,
        errorMessage: message,
      });
    }
  }
};

export const HISTORY_STAGE_REORDER_WINDOW_MS = 10 * 60 * 1000;

const historyLifecycleRank = (event: {
  stage: string;
  percent?: number | null;
  message?: string | null;
}): number | null => {
  switch (event.stage) {
    case RequestStatusStage.REQUESTED:
      return 0;
    case RequestStatusStage.APPROVED:
      return 1;
    case RequestStatusStage.SEARCHING:
      return 2;
    case RequestStatusStage.DOWNLOADING:
      return event.percent === 0 ||
        event.message === MEMBER_REQUEST_QUEUED_MESSAGE
        ? 3
        : 4;
    case RequestStatusStage.IMPORTING:
      return 5;
    case RequestStatusStage.LIBRARY:
      return 6;
    case RequestStatusStage.AVAILABLE:
      return 7;
    default:
      return null;
  }
};

const eventTimestampMs = (createdAt: Date | string): number => {
  const value =
    createdAt instanceof Date ? createdAt.getTime() : Date.parse(createdAt);
  return Number.isFinite(value) ? value : 0;
};

/**
 * Order request history events newest-first by event time, pulling any earlier
 * lifecycle stage recorded shortly after a later stage of the same attempt
 * before that later stage in the timeline.
 */
export const sortRequestStatusHistoryEvents = <
  T extends {
    id: number;
    stage: string;
    attempt: number;
    percent?: number | null;
    message?: string | null;
    createdAt: Date | string;
  },
>(
  events: T[]
): T[] => {
  const chronological = [...events].sort((left, right) => {
    const timeDiff =
      eventTimestampMs(left.createdAt) - eventTimestampMs(right.createdAt);
    if (timeDiff !== 0) return timeDiff;
    if (left.attempt === right.attempt) {
      const leftRank = historyLifecycleRank(left);
      const rightRank = historyLifecycleRank(right);
      if (leftRank !== null && rightRank !== null && leftRank !== rightRank) {
        return leftRank - rightRank;
      }
    }
    return left.id - right.id;
  });

  for (let index = 0; index < chronological.length; index++) {
    const current = chronological[index];
    const currentRank = historyLifecycleRank(current);
    if (currentRank === null) continue;
    const currentTime = eventTimestampMs(current.createdAt);
    let targetIndex = index;
    for (let probe = index - 1; probe >= 0; probe--) {
      const prior = chronological[probe];
      if (prior.attempt !== current.attempt) break;
      const priorTime = eventTimestampMs(prior.createdAt);
      if (currentTime - priorTime > HISTORY_STAGE_REORDER_WINDOW_MS) break;
      const priorRank = historyLifecycleRank(prior);
      if (priorRank !== null && priorRank > currentRank) {
        targetIndex = probe;
      }
    }
    if (targetIndex < index) {
      chronological.splice(index, 1);
      chronological.splice(targetIndex, 0, current);
    }
  }

  return chronological.reverse();
};

export const getRequestStatusHistory = async (
  requestId: number,
  take = 100,
  skip = 0
): Promise<{ results: RequestStatusHistoryItem[]; total: number }> => {
  const repository = getStatusEventRepository();
  const limit = Math.min(Math.max(take, 1), 100);
  const offset = Math.max(skip, 0);
  const events = await repository.find({
    where: { requestId },
    order: { createdAt: 'DESC', id: 'DESC' },
  });
  const ordered = sortRequestStatusHistoryEvents(events);
  const filtered = withoutSupersededFailures(ordered);
  return {
    results: filtered.slice(offset, offset + limit).map(eventToHistoryItem),
    total: filtered.length,
  };
};

const PROGRESS_AFTER_FAILURE_STAGES: readonly string[] = [
  RequestStatusStage.DOWNLOADING,
  RequestStatusStage.IMPORTING,
  RequestStatusStage.LIBRARY,
  RequestStatusStage.AVAILABLE,
];

/**
 * Drop "Failed" steps that the same attempt got past: the request kept
 * downloading or importing (or became available) without being retried, so
 * the failure was a passing queue state. A failure that led to a retry (a new
 * attempt) stays. Events are newest first.
 */
export const withoutSupersededFailures = <
  T extends { stage: string; attempt: number },
>(
  events: T[]
): T[] =>
  events.filter(
    (event, index) =>
      event.stage !== RequestStatusStage.FAILED ||
      !events
        .slice(0, index)
        .some(
          (later) =>
            later.attempt === event.attempt &&
            PROGRESS_AFTER_FAILURE_STAGES.includes(later.stage)
        )
  );

const getLatestEvents = async (
  requestIds: number[]
): Promise<Map<number, MediaRequestStatusEvent>> => {
  if (requestIds.length === 0) {
    return new Map();
  }
  const latest = new Map<number, MediaRequestStatusEvent>();
  for (
    let index = 0;
    index < requestIds.length;
    index += REQUEST_STATUS_RECONCILIATION_BATCH_SIZE
  ) {
    const events = await getStatusEventRepository()
      .createQueryBuilder('event')
      .where('event.requestId IN (:...ids)', {
        ids: requestIds.slice(
          index,
          index + REQUEST_STATUS_RECONCILIATION_BATCH_SIZE
        ),
      })
      .andWhere((qb) => {
        const newest = qb
          .subQuery()
          .select('candidate.id')
          .from(MediaRequestStatusEvent, 'candidate')
          .where('candidate.requestId = event.requestId')
          .orderBy('candidate.createdAt', 'DESC')
          .addOrderBy('candidate.id', 'DESC')
          .limit(1)
          .getQuery();
        return 'event.id = ' + newest;
      })
      .getMany();
    for (const event of events) latest.set(event.requestId, event);
  }
  return latest;
};

const getPendingDispatchRequestIds = async (
  requestIds: number[]
): Promise<Set<number>> => {
  if (requestIds.length === 0) {
    return new Set();
  }
  const records: RequestDispatchOutbox[] = [];
  for (
    let index = 0;
    index < requestIds.length;
    index += REQUEST_STATUS_RECONCILIATION_BATCH_SIZE
  ) {
    records.push(
      ...(await getRepository(RequestDispatchOutbox).find({
        where: {
          requestId: In(
            requestIds.slice(
              index,
              index + REQUEST_STATUS_RECONCILIATION_BATCH_SIZE
            )
          ),
        },
        select: { requestId: true },
      }))
    );
  }
  return new Set(records.map((record) => record.requestId));
};

const getBookSearchStates = async (
  requestIds: number[]
): Promise<Map<number, BookSearchSnapshot>> => {
  if (requestIds.length === 0) return new Map();
  const records = await getRepository(BookRequestSearch).find({
    where: { requestId: In(requestIds) },
    select: {
      requestId: true,
      state: true,
      providerManagedSearch: true,
      binderyRequestId: true,
      bookorbitRequestId: true,
      format: true,
      pendingId: true,
      pendingAttemptCount: true,
      pendingMaxAttempts: true,
      pendingNextAttemptAt: true,
    },
  });
  const states = new Map<number, BookSearchSnapshot>();
  const statePriority: Record<BookRequestSearch['state'], number> = {
    monitoring: 1,
    pending: 2,
    needs_review: 2.5,
    searching: 3,
    settling: 3,
    grabbed: 4,
    importing: 5,
    available: 6,
    unavailable: 6,
    failed: 6,
  };
  for (const record of records) {
    if (record.providerManagedSearch) continue;
    if (
      record.state === 'available' ||
      record.state === 'unavailable' ||
      record.state === 'failed'
    ) {
      continue;
    }
    const nextState =
      record.state === 'settling' ? ('searching' as const) : record.state;
    const current = states.get(record.requestId);
    const pendingImports = current?.pendingImports ?? [];
    if (record.state === 'pending' && record.pendingId != null) {
      pendingImports.push({
        format: record.format,
        ...(record.pendingAttemptCount != null
          ? { attemptCount: record.pendingAttemptCount }
          : {}),
        ...(record.pendingMaxAttempts != null
          ? { maxAttempts: record.pendingMaxAttempts }
          : {}),
        ...(record.pendingNextAttemptAt
          ? { nextAttemptAt: record.pendingNextAttemptAt }
          : {}),
      });
    }
    states.set(record.requestId, {
      state:
        !current?.state ||
        statePriority[nextState] > statePriority[current.state]
          ? nextState
          : current.state,
      pendingImports,
      binderyRequestPending:
        current?.binderyRequestPending === true ||
        (record.state === 'pending' && record.binderyRequestId != null),
      bookorbitRequestPending:
        current?.bookorbitRequestPending === true ||
        (record.state === 'pending' && record.bookorbitRequestId != null),
    });
  }
  return states;
};

const mapRequestStatusItem = async (
  request: MediaRequest,
  latestEvent: MediaRequestStatusEvent | undefined,
  dispatchPending: boolean,
  bookSearch: BookSearchSnapshot | undefined,
  persist: boolean
): Promise<RequestStatusPageItem> => {
  const status = getRequestStatus(request, {
    latestEvent,
    dispatchPending,
    bookSearchState: bookSearch?.state,
    binderyRequestPending: bookSearch?.binderyRequestPending,
    bookorbitRequestPending: bookSearch?.bookorbitRequestPending,
    bookImportProgresses: bookSearch?.pendingImports,
  });
  if (persist) {
    await persistStatusEvent(request, status, latestEvent);
  }
  return { request, status };
};

/** Project already-authorized, hydrated requests without changing status history. */
export const projectRequestStatuses = async (
  requests: readonly MediaRequest[],
  persist = false
): Promise<RequestStatusPageItem[]> => {
  if (!requests.length) return [];
  const requestIds = requests.map((request) => request.id);
  const [latestEvents, pendingRequestIds, bookSearchStates] = await Promise.all(
    [
      getLatestEvents(requestIds),
      getPendingDispatchRequestIds(requestIds),
      getBookSearchStates(requestIds),
    ]
  );
  const items: RequestStatusPageItem[] = [];
  for (const request of requests) {
    items.push(
      await mapRequestStatusItem(
        request,
        latestEvents.get(request.id),
        pendingRequestIds.has(request.id),
        bookSearchStates.get(request.id),
        persist
      )
    );
  }
  return items;
};

const stageMatchesFilter = (
  stage: RequestStatusStage,
  filter: string | undefined,
  request: MediaRequest
): boolean => {
  switch (filter) {
    case 'all':
      return true;
    case 'pending':
      return request.status === MediaRequestStatus.PENDING;
    case 'processing':
      return [
        RequestStatusStage.SEARCHING,
        RequestStatusStage.DOWNLOADING,
        RequestStatusStage.IMPORTING,
        RequestStatusStage.LIBRARY,
      ].includes(stage);
    case 'deleted':
      return getRequestedMediaStatus(request) === MediaStatus.DELETED;
    case 'active':
      return ACTIVE_STAGES.includes(stage);
    case 'incomplete':
      return isIncompleteRequestStatus(
        stage,
        request.type,
        getRequestedMediaStatus(request)
      );
    case 'attention':
      return [
        RequestStatusStage.UNAVAILABLE,
        RequestStatusStage.FAILED,
        RequestStatusStage.DECLINED,
        RequestStatusStage.CANCELLED,
      ].includes(stage);
    case 'completed':
      return request.status === MediaRequestStatus.COMPLETED;
    case 'available':
      return stage === RequestStatusStage.AVAILABLE;
    default:
      return !filter || stage === filter;
  }
};

export const getRequestStatusCounts = async (
  options: {
    ownerId?: number;
    mediaId?: number;
    mediaType?: MediaType;
    excludeAdult?: boolean;
    bookFormat?: 'ebook' | 'audiobook';
    since?: Date;
  },
  manager?: EntityManager
): Promise<RequestStatusPage['counts']> => {
  const requestRepository =
    manager?.getRepository(MediaRequest) ?? getRepository(MediaRequest);
  const latestEventQuery = getStatusEventRepository(manager)
    .createQueryBuilder('statusEventCountFilter')
    .select('statusEventCountFilter.requestId', 'request_id')
    .addSelect('MAX(statusEventCountFilter.id)', 'event_id')
    .groupBy('statusEventCountFilter.requestId');
  const query = requestRepository
    .createQueryBuilder('requestCount')
    .leftJoin('requestCount.media', 'mediaCount')
    .leftJoin('requestCount.requestedBy', 'requestedByCount')
    .leftJoin(
      `(${latestEventQuery.getQuery()})`,
      'latest_status_count_id',
      'latest_status_count_id.request_id = requestCount.id'
    )
    .leftJoin(
      MediaRequestStatusEvent,
      'latest_status_count',
      'latest_status_count.id = latest_status_count_id.event_id'
    )
    .select('requestCount.status', 'requestStatus')
    .addSelect('latest_status_count.stage', 'stage')
    .addSelect('requestCount.type', 'mediaType')
    .addSelect(
      'CASE WHEN requestCount.is4k THEN mediaCount.status4k ELSE mediaCount.status END',
      'mediaStatus'
    )
    .addSelect('COUNT(*)', 'quantity')
    .groupBy('requestCount.status')
    .addGroupBy('latest_status_count.stage')
    .addGroupBy('requestCount.type')
    .addGroupBy('requestCount.is4k')
    .addGroupBy('mediaCount.status')
    .addGroupBy('mediaCount.status4k');
  query.setParameters(latestEventQuery.getParameters());
  if (options.ownerId) {
    query.andWhere('requestedByCount.id = :countOwnerId', {
      countOwnerId: options.ownerId,
    });
  }
  if (options.mediaId) {
    query.andWhere('mediaCount.id = :countMediaId', {
      countMediaId: options.mediaId,
    });
  }
  if (options.since) {
    query.andWhere('requestCount.createdAt >= :countSince', {
      countSince: options.since,
    });
  }
  if (options.mediaType) {
    query.andWhere('requestCount.type = :countMediaType', {
      countMediaType: options.mediaType,
    });
  }
  if (options.excludeAdult) {
    query.andWhere('requestCount.type != :hiddenAdultType', {
      hiddenAdultType: MediaType.ADULT,
    });
  }
  if (options.bookFormat) {
    query.andWhere(
      options.bookFormat === 'ebook'
        ? `requestCount.type = :countBookType
           AND COALESCE(requestCount.bookFormat, 'ebook') IN ('ebook', 'both')`
        : `requestCount.type = :countBookType
           AND requestCount.bookFormat IN ('audiobook', 'both')`,
      { countBookType: MediaType.BOOK }
    );
  }

  const rows = await query.getRawMany<{
    quantity: string | number;
    requestStatus: string | number;
    stage?: string | null;
    mediaType: MediaType;
    mediaStatus: string | number;
  }>();
  let total = 0;
  let pending = 0;
  let active = 0;
  let incomplete = 0;
  let attention = 0;
  let completed = 0;
  let unavailable = 0;
  let failed = 0;
  for (const row of rows) {
    const quantity = Number(row.quantity);
    total += quantity;
    if (Number(row.requestStatus) === MediaRequestStatus.COMPLETED)
      completed += quantity;
    if (Number(row.requestStatus) === MediaRequestStatus.PENDING) {
      pending += quantity;
    }
    let stage = row.stage as RequestStatusStage | undefined;
    if (!stage) {
      const coarseStatus = Number(row.requestStatus);
      stage =
        coarseStatus === MediaRequestStatus.PENDING
          ? RequestStatusStage.REQUESTED
          : coarseStatus === MediaRequestStatus.DECLINED
            ? RequestStatusStage.DECLINED
            : coarseStatus === MediaRequestStatus.FAILED
              ? RequestStatusStage.FAILED
              : coarseStatus === MediaRequestStatus.COMPLETED
                ? RequestStatusStage.AVAILABLE
                : RequestStatusStage.APPROVED;
    }
    if (
      stage === RequestStatusStage.UNAVAILABLE ||
      stage === RequestStatusStage.FAILED ||
      stage === RequestStatusStage.DECLINED ||
      stage === RequestStatusStage.CANCELLED
    ) {
      attention += quantity;
    } else if (stage !== RequestStatusStage.AVAILABLE) {
      active += quantity;
      if (
        isIncompleteRequestStatus(stage, row.mediaType, Number(row.mediaStatus))
      ) {
        incomplete += quantity;
      }
    }
    if (stage === RequestStatusStage.UNAVAILABLE) {
      unavailable += quantity;
    } else if (stage === RequestStatusStage.FAILED) {
      failed += quantity;
    }
  }
  return {
    total,
    pending,
    active,
    incomplete,
    attention,
    completed,
    unavailable,
    failed,
  };
};

const getRequestStatusOlderCount = async (options: {
  ownerId?: number;
  mediaId?: number;
  mediaType?: MediaType;
  excludeAdult?: boolean;
  bookFormat?: 'ebook' | 'audiobook';
  since: Date;
}): Promise<number> => {
  const requestRepository = getRepository(MediaRequest);
  const query = requestRepository
    .createQueryBuilder('requestOlder')
    .leftJoin('requestOlder.media', 'mediaOlder')
    .leftJoin('requestOlder.requestedBy', 'requestedByOlder')
    .where('requestOlder.createdAt < :olderSince', {
      olderSince: options.since,
    });

  if (options.ownerId) {
    query.andWhere('requestedByOlder.id = :olderOwnerId', {
      olderOwnerId: options.ownerId,
    });
  }
  if (options.mediaId) {
    query.andWhere('mediaOlder.id = :olderMediaId', {
      olderMediaId: options.mediaId,
    });
  }
  if (options.mediaType) {
    query.andWhere('requestOlder.type = :olderMediaType', {
      olderMediaType: options.mediaType,
    });
  }
  if (options.excludeAdult) {
    query.andWhere('requestOlder.type != :hiddenAdultType', {
      hiddenAdultType: MediaType.ADULT,
    });
  }
  if (options.bookFormat) {
    query.andWhere(
      options.bookFormat === 'ebook'
        ? `requestOlder.type = :olderBookType
           AND COALESCE(requestOlder.bookFormat, 'ebook') IN ('ebook', 'both')`
        : `requestOlder.type = :olderBookType
           AND requestOlder.bookFormat IN ('audiobook', 'both')`,
      { olderBookType: MediaType.BOOK }
    );
  }

  return query.getCount();
};

export const getRequestStatusPage = async (options: {
  take: number;
  skip: number;
  requestId?: number;
  mediaId?: number;
  ownerId?: number;
  mediaType?: MediaType;
  bookFormat?: 'ebook' | 'audiobook';
  search?: string;
  since?: Date;
  excludeAdult?: boolean;
  filter?: string;
  sort?: RequestStatusSortField;
  sortDirection?: RequestStatusSortDirection;
  viewer?: User;
}): Promise<RequestStatusPage> => {
  const requestRepository = getRepository(MediaRequest);
  const query = requestRepository
    .createQueryBuilder('request')
    .leftJoinAndSelect('request.media', 'media')
    .leftJoinAndSelect('request.requestedBy', 'requestedBy')
    .leftJoinAndSelect('request.modifiedBy', 'modifiedBy');

  if (options.requestId) {
    query.andWhere('request.id = :requestId', {
      requestId: options.requestId,
    });
  }
  if (options.mediaId) {
    query.andWhere('media.id = :mediaId', { mediaId: options.mediaId });
  }
  if (options.ownerId) {
    query.andWhere('requestedBy.id = :ownerId', { ownerId: options.ownerId });
  }
  if (options.since) {
    query.andWhere('request.createdAt >= :since', { since: options.since });
  }
  if (options.excludeAdult) {
    query.andWhere('request.type != :hiddenAdultType', {
      hiddenAdultType: MediaType.ADULT,
    });
  }
  if (options.mediaType) {
    query.andWhere('request.type = :mediaType', {
      mediaType: options.mediaType,
    });
  }
  if (options.bookFormat) {
    query.andWhere(
      options.bookFormat === 'ebook'
        ? `request.type = :bookType
           AND COALESCE(request.bookFormat, 'ebook') IN ('ebook', 'both')`
        : `request.type = :bookType
           AND request.bookFormat IN ('audiobook', 'both')`,
      { bookType: MediaType.BOOK }
    );
  }

  const pageSize = Math.min(Math.max(options.take, 1), 100);
  const skip = Math.max(options.skip, 0);
  const hasStatusFilter = !!options.filter && options.filter !== 'all';
  const hasSearch = !!options.search?.trim();
  const sortField = options.sort ?? 'added';
  const sortDirection = options.sortDirection ?? 'desc';
  const coarseFilter =
    options.filter === 'pending'
      ? MediaRequestStatus.PENDING
      : options.filter === 'completed'
        ? MediaRequestStatus.COMPLETED
        : undefined;
  if (coarseFilter !== undefined)
    query.andWhere('request.status = :coarseFilter', { coarseFilter });
  const liveFilter = hasStatusFilter && coarseFilter === undefined;
  const project = async (rows: MediaRequest[], persist: boolean) =>
    projectRequestStatuses(
      await hydrateMediaRequestRelations(rows, {
        includeMediaIdentifiers: true,
        viewer: options.viewer,
      }),
      persist
    );

  let resultItems: RequestStatusPageItem[];
  let requestCount: number;
  if (
    !liveFilter &&
    !hasSearch &&
    (sortField === 'added' || sortField === 'modified')
  ) {
    const direction = sortDirection === 'asc' ? 'ASC' : 'DESC';
    const [rows, count] = await query
      .orderBy(
        sortField === 'added' ? 'request.createdAt' : 'request.updatedAt',
        direction
      )
      .addOrderBy('request.id', direction)
      .take(pageSize)
      .skip(skip)
      .getManyAndCount();
    requestCount = count;
    resultItems = await project(rows, true);
  } else {
    // A stored event may lag the queue. Evaluate live state in descending ID
    // batches so new requests cannot extend a scan already in progress.
    const batchSize = 250;
    const ranks: RequestStatusRank[] = [];
    const keep = skip + pageSize;
    let before: number | undefined;
    requestCount = 0;
    for (;;) {
      const batch = query
        .clone()
        .select('request.id')
        .orderBy('request.id', 'DESC')
        .limit(batchSize);
      if (before !== undefined)
        batch.andWhere('request.id < :before', { before });
      const rows = await batch.getMany();
      if (!rows.length) break;
      before = rows[rows.length - 1].id;
      // A concurrent delete can leave only the ID stub during hydration.
      const hydrated = await hydrateMediaRequestRelations(rows, {
        includeMediaIdentifiers: true,
        viewer: options.viewer,
      });
      let items = await projectRequestStatuses(
        hydrated.filter((request) => request.media)
      );
      if (liveFilter)
        items = items.filter(({ request, status }) =>
          stageMatchesFilter(status.stage, options.filter, request)
        );
      if (hasSearch && items.length)
        items = await filterRequestStatusItems(items, options.search ?? '');
      requestCount += items.length;
      ranks.push(...(await rankRequestStatusItems(items, sortField)));
      if (ranks.length >= 2 * keep) {
        sortRequestStatusRanks(ranks, sortDirection);
        ranks.length = keep;
      }
      if (rows.length < batchSize) break;
    }
    const ids = sortRequestStatusRanks(ranks, sortDirection)
      .slice(skip, keep)
      .map((row) => row.id);
    // Reapply the authorized query and persist only the displayed page.
    const page = ids.length
      ? await query.andWhere('request.id IN (:...ids)', { ids }).getMany()
      : [];
    const order = new Map(ids.map((id, index) => [id, index]));
    resultItems = await project(
      page.sort((a, b) => order.get(a.id)! - order.get(b.id)!),
      true
    );
  }

  const [counts, olderCount] = await Promise.all([
    getRequestStatusCounts({
      ownerId: options.ownerId,
      mediaId: options.mediaId,
      mediaType: options.mediaType,
      excludeAdult: options.excludeAdult,
      bookFormat: options.bookFormat,
      since: options.since,
    }),
    options.since && !hasStatusFilter
      ? getRequestStatusOlderCount({
          ownerId: options.ownerId,
          mediaId: options.mediaId,
          mediaType: options.mediaType,
          excludeAdult: options.excludeAdult,
          bookFormat: options.bookFormat,
          since: options.since,
        })
      : Promise.resolve(0),
  ]);

  return {
    pageInfo: {
      pages: Math.ceil(requestCount / pageSize),
      pageSize,
      results: requestCount,
      page: Math.floor(skip / pageSize) + 1,
    },
    results: resultItems,
    counts,
    olderCount,
  };
};

export const reconcileActiveRequests = async (limit = 500): Promise<void> => {
  const repository = getRepository(MediaRequest);
  const batchSize = Math.min(Math.max(limit, 1), 1_000);
  let requests = await repository.find({
    where: {
      id: MoreThan(requestStatusReconciliationCursor),
      status: In(REQUEST_STATUS_RECONCILIATION_STATUSES),
    },
    relations: {
      media: true,
      seasons: true,
      requestedBy: true,
    },
    order: { id: 'ASC' },
    take: batchSize,
  });
  if (requests.length === 0 && requestStatusReconciliationCursor > 0) {
    requestStatusReconciliationCursor = 0;
    requests = await repository.find({
      where: {
        status: In(REQUEST_STATUS_RECONCILIATION_STATUSES),
      },
      relations: {
        media: true,
        seasons: true,
        requestedBy: true,
      },
      order: { id: 'ASC' },
      take: batchSize,
    });
  }
  await reconcileRequestedMusicAvailability(requests);
  for (const request of requests) {
    await recordRequestStatus(request.id);
    requestStatusReconciliationCursor = request.id;
  }
};

export const hasRequestServiceLink = (request: MediaRequest): boolean =>
  hasRequestedServiceLink(request);
