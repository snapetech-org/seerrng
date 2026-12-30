import AurralAPI from '@server/api/aurral';
import BinderyAPI, { type BinderyBook } from '@server/api/bindery';
import BookOrbitAPI, { type BookOrbitFormat } from '@server/api/bookorbit';
import BackIssueAPI from '@server/api/comics/backissue';
import KapowarrAPI from '@server/api/comics/kapowarr';
import MylarAPI from '@server/api/comics/mylar';
import DroppedNeedleAPI from '@server/api/droppedneedle';
import LazyLibrarianAPI, { hasLazyBookFile } from '@server/api/lazylibrarian';
import ListenBrainzAPI from '@server/api/listenbrainz';
import MusicBrainz from '@server/api/musicbrainz';
import OpenLibraryAPI from '@server/api/openlibrary';
import type { LidarrAlbumOptions } from '@server/api/servarr/lidarr';
import LidarrAPI from '@server/api/servarr/lidarr';
import type { RadarrMovieOptions } from '@server/api/servarr/radarr';
import RadarrAPI from '@server/api/servarr/radarr';
import type {
  ReadarrBookLookupResult,
  ReadarrEdition,
} from '@server/api/servarr/readarr';
import ReadarrAPI from '@server/api/servarr/readarr';
import type {
  AddSeriesOptions,
  SonarrSeries,
} from '@server/api/servarr/sonarr';
import SonarrAPI, {
  SonarrEpisodeSelectionPendingError,
  SonarrMissingSeasonsError,
} from '@server/api/servarr/sonarr';
import SportarrAPI from '@server/api/servarr/sportarr';
import WhisparrAPI from '@server/api/servarr/whisparr';
import TheMovieDb from '@server/api/themoviedb';
import { ANIME_KEYWORD_ID } from '@server/api/themoviedb/constants';
import Tvdb from '@server/api/tvdb';
import WikidataAPI from '@server/api/wikidata';
import {
  MediaRequestFailureReason,
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { getRepository } from '@server/datasource';
import { BookRequestSearch } from '@server/entity/BookRequestSearch';
import Media from '@server/entity/Media';
import MediaAvailabilitySubscription from '@server/entity/MediaAvailabilitySubscription';
import MediaIdentifier, {
  MediaIdentifierProvider,
} from '@server/entity/MediaIdentifier';
import {
  MediaRequest,
  getRequestMutationAdmissionKey,
  runWithRequestAdmission,
  type MediaRequestServiceTarget,
} from '@server/entity/MediaRequest';
import MediaRequestStatusEvent from '@server/entity/MediaRequestStatusEvent';
import { MediaSearchMetadata } from '@server/entity/MediaSearchMetadata';
import MediaServiceStatus from '@server/entity/MediaServiceStatus';
import { RequestDispatchOutbox } from '@server/entity/RequestDispatchOutbox';
import Season from '@server/entity/Season';
import SeasonRequest, {
  isActiveSeasonRequest,
  isOutstandingSeasonRequest,
} from '@server/entity/SeasonRequest';
import {
  hasAvailableBookFormat,
  isBookRequestFileAvailable,
  recordBookFileAvailability,
} from '@server/lib/bookAvailability';
import {
  allowedBookLanguages,
  bookLanguageAllowed,
} from '@server/lib/bookLanguagePolicy';
import {
  getBookRequestLookupBudgetMs,
  isBookLookupTimeout,
  withBookLookupBudget,
} from '@server/lib/bookLookupBudget';
import {
  getComicRequestTarget,
  hasDeliveredComicTarget,
  isComicRequestAvailable,
} from '@server/lib/comicAvailability';
import { existingRequestExperienceBlock } from '@server/lib/experienceRequestGate';
import {
  normalizeMusicBrainzId,
  normalizeOpenLibraryWorkId,
} from '@server/lib/externalIds';
import { getExternalRuntimeConfig } from '@server/lib/externalRuntimeConfig';
import { resolveFutureSeasonMonitoring } from '@server/lib/futureSeasonMonitoring';
import { normalizeValidIsbn } from '@server/lib/isbn';
import {
  cleanMagazineTitle,
  normalizeMagazineTitle,
} from '@server/lib/magazineIdentity';
import { isMangaComicVineVolume } from '@server/lib/mangaVolume';
import { runMediaEntityMutation } from '@server/lib/mediaMutation';
import { upsertMissingBookMetadata } from '@server/lib/mediaSearchMetadata';
import { upsertMediaServiceStatus } from '@server/lib/mediaServiceStatus';
import {
  getLidarrAlbumMediaStatus,
  resolveAurralRequestTargetStatus,
} from '@server/lib/musicAvailability';
import notificationManager, { Notification } from '@server/lib/notifications';
import requestDispatchManager, {
  REQUEST_DISPATCH_IMPORT_POLL_INTERVAL_MS,
  type RequestDispatchOutcome,
} from '@server/lib/requestDispatch';
import { resolveRequesterTag } from '@server/lib/requesterTags';
import {
  RequestStatusStage,
  hasRequestServiceLink,
  recordRequestCancellation,
  recordRequestStatus,
  recordRequestStatusOverride,
} from '@server/lib/requestStatus';
import { titleSimilarity } from '@server/lib/resolve/match';
import { externalSeasonNumberFor } from '@server/lib/seasonNumberMapping';
import {
  ServarrServiceAuthorityChangedError,
  runWithServarrServiceAdmission,
  runWithServarrServiceCollectionAdmission,
  type ServarrServiceType,
} from '@server/lib/serviceAdmission';
import {
  type ReadarrSettings,
  type SonarrSettings,
} from '@server/lib/settings';
import { isSportarrLeagueExternalId } from '@server/lib/sportarrIdentity';
import { isTvSeasonWatchGateEnabledForUser } from '@server/lib/tvSeasonWatchGate';
import logger from '@server/logger';
import {
  isProviderBookEdition,
  localEditionIdFrom,
  sameEditionId,
} from '@server/utils/bookEdition';
import {
  cachedBookshelfSelection,
  parseBookshelfBookId,
} from '@server/utils/bookshelfCatalog';
import {
  hydrateBookshelfLookupResult,
  isAddableBookshelfLookupResult,
} from '@server/utils/bookshelfLookup';
import { mapWithConcurrency } from '@server/utils/concurrency';
import { getHttpErrorDetails } from '@server/utils/httpError';
import { withNestedTransaction } from '@server/utils/nestedTransaction';
import { readarrServiceSupportsFormat } from '@server/utils/readarrService';
import { resolveSonarrMonitorNewItems } from '@server/utils/servarrSettings';
import { isEqual } from 'lodash';
import type {
  EntityManager,
  EntitySubscriberInterface,
  InsertEvent,
  RemoveEvent,
  TransactionCommitEvent,
  TransactionRollbackEvent,
  UpdateEvent,
} from 'typeorm';
import { EventSubscriber, In, Not, QueryFailedError } from 'typeorm';

const sanitizeDisplayName = (displayName: string): string => {
  return displayName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/gi, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
};

const READARR_LOOKUP_RETRY_DELAYS_MS =
  process.env.NODE_ENV === 'test' ? [1, 1, 1] : [500, 1500, 3000];
const READARR_MAX_EXPANDED_LOOKUP_TERMS = 18;
const READARR_APPROVED_RETRY_BATCH_SIZE = 1;
const READARR_MIN_PROVIDER_RETRY_DELAY_MS = 1_000;
const READARR_MAX_PROVIDER_RETRY_DELAY_MS = 3_600_000;
const READARR_MAX_RECONCILIATION_BATCH_SIZE = 100;
export const READARR_FAILED_RETRY_DELAY_MS = 6 * 60 * 60 * 1_000;
export const READARR_MAX_LOOKUP_RESULTS = 50;
export const READARR_LOOKUP_HYDRATION_CONCURRENCY = 5;
const activeReadarrDispatches = new Map<number, Promise<number | undefined>>();
const activeComicDispatches = new Map<number, Promise<number | undefined>>();
const activeAurralDispatches = new Map<number, Promise<number | undefined>>();
const activeMagazineDispatches = new Map<number, Promise<number | undefined>>();
const activeSportarrDispatches = new Map<number, Promise<number | undefined>>();

const saveRequestServiceTarget = async (
  request: MediaRequest,
  target: MediaRequestServiceTarget,
  manager?: EntityManager
): Promise<void> => {
  const targets = request.serviceTargets ?? [];
  const targetIndex = targets.findIndex(
    (candidate) =>
      candidate.serviceType === target.serviceType &&
      candidate.format === target.format &&
      candidate.serverId === target.serverId
  );
  request.serviceTargets =
    targetIndex === -1
      ? [...targets, target]
      : targets.map((candidate, index) =>
          index === targetIndex ? { ...candidate, ...target } : candidate
        );
  await (
    manager?.getRepository(MediaRequest) ?? getRepository(MediaRequest)
  ).save(request);
};

interface RequestDispatchServiceSelection {
  serviceType: ServarrServiceType;
  serviceIds: number[];
}

const getRequestDispatchServiceSelection = (
  request: MediaRequest
): RequestDispatchServiceSelection => {
  const settings = getExternalRuntimeConfig();
  const uniqueIds = (ids: (number | undefined)[]) =>
    [...new Set(ids.filter((id): id is number => id !== undefined))].sort(
      (left, right) => left - right
    );

  if (request.type === MediaType.MOVIE) {
    const selected =
      request.serverId !== null && request.serverId >= 0
        ? settings.radarr.find(({ id }) => id === request.serverId)
        : settings.radarr.find(
            ({ isDefault, is4k }) => isDefault && is4k === request.is4k
          ) ?? settings.radarr.find(({ is4k }) => is4k === request.is4k);
    return { serviceType: 'radarr', serviceIds: uniqueIds([selected?.id]) };
  }
  if (request.type === MediaType.TV) {
    const selected =
      request.serverId !== null && request.serverId >= 0
        ? settings.sonarr.find(({ id }) => id === request.serverId)
        : settings.sonarr.find(
            ({ isDefault, is4k }) => isDefault && is4k === request.is4k
          ) ?? settings.sonarr.find(({ is4k }) => is4k === request.is4k);
    return { serviceType: 'sonarr', serviceIds: uniqueIds([selected?.id]) };
  }
  if (request.type === MediaType.MUSIC) {
    const savedTarget = request.serviceTargets?.find(
      (target) =>
        (target.serviceType === 'aurral' ||
          target.serviceType === 'droppedneedle' ||
          target.serviceType === 'lidarr') &&
        target.format === 'music'
    );
    if (savedTarget) {
      return {
        serviceType:
          savedTarget.serviceType === 'aurral'
            ? 'aurral'
            : savedTarget.serviceType === 'droppedneedle'
              ? 'droppedneedle'
              : 'lidarr',
        serviceIds: uniqueIds([savedTarget.serverId]),
      };
    }
    const requestedServerId =
      request.serverId !== null && request.serverId >= 0
        ? request.serverId
        : undefined;
    const requestedLidarr =
      requestedServerId !== undefined
        ? settings.lidarr.find(({ id }) => id === requestedServerId)
        : undefined;
    if (requestedLidarr) {
      return {
        serviceType: 'lidarr',
        serviceIds: uniqueIds([requestedLidarr.id]),
      };
    }
    const requestedAurral =
      requestedServerId !== undefined
        ? settings.aurral.find(({ id }) => id === requestedServerId)
        : undefined;
    if (requestedAurral) {
      return {
        serviceType: 'aurral',
        serviceIds: uniqueIds([requestedAurral.id]),
      };
    }
    const requestedDroppedNeedle =
      requestedServerId !== undefined
        ? settings.droppedneedle.find(({ id }) => id === requestedServerId)
        : undefined;
    if (requestedDroppedNeedle) {
      return {
        serviceType: 'droppedneedle',
        serviceIds: uniqueIds([requestedDroppedNeedle.id]),
      };
    }
    const defaultAurral = settings.aurral.find(({ isDefault }) => isDefault);
    if (defaultAurral) {
      return {
        serviceType: 'aurral',
        serviceIds: uniqueIds([defaultAurral.id]),
      };
    }
    const defaultDroppedNeedle = settings.droppedneedle.find(
      ({ isDefault }) => isDefault
    );
    if (defaultDroppedNeedle) {
      return {
        serviceType: 'droppedneedle',
        serviceIds: uniqueIds([defaultDroppedNeedle.id]),
      };
    }
    const defaultLidarr = settings.lidarr.find(({ isDefault }) => isDefault);
    if (defaultLidarr) {
      return {
        serviceType: 'lidarr',
        serviceIds: uniqueIds([defaultLidarr.id]),
      };
    }
    const fallbackLidarr = settings.lidarr[0];
    if (fallbackLidarr) {
      return {
        serviceType: 'lidarr',
        serviceIds: uniqueIds([fallbackLidarr.id]),
      };
    }
    const fallbackAurral = settings.aurral[0];
    if (fallbackAurral) {
      return {
        serviceType: 'aurral',
        serviceIds: uniqueIds([fallbackAurral.id]),
      };
    }
    const fallbackDroppedNeedle = settings.droppedneedle[0];
    if (fallbackDroppedNeedle) {
      return {
        serviceType: 'droppedneedle',
        serviceIds: uniqueIds([fallbackDroppedNeedle.id]),
      };
    }
    return { serviceType: 'lidarr', serviceIds: [] };
  }
  if (request.type === MediaType.COMIC) {
    const requestedMylar =
      request.serverId !== null && request.serverId >= 0
        ? settings.mylar.find(({ id }) => id === request.serverId)
        : undefined;
    const requestedKapowarr =
      request.serverId !== null && request.serverId >= 0 && !requestedMylar
        ? settings.kapowarr.find(({ id }) => id === request.serverId)
        : undefined;
    const requestedBackIssue =
      request.serverId !== null &&
      request.serverId >= 0 &&
      !requestedMylar &&
      !requestedKapowarr
        ? settings.backissue.find(({ id }) => id === request.serverId)
        : undefined;
    if (requestedMylar) {
      return {
        serviceType: 'mylar',
        serviceIds: uniqueIds([requestedMylar.id]),
      };
    }
    if (requestedKapowarr) {
      return {
        serviceType: 'kapowarr',
        serviceIds: uniqueIds([requestedKapowarr.id]),
      };
    }
    if (requestedBackIssue) {
      return {
        serviceType: 'backissue',
        serviceIds: uniqueIds([requestedBackIssue.id]),
      };
    }
    const defaultMylar = settings.mylar.find(({ isDefault }) => isDefault);
    if (defaultMylar) {
      return { serviceType: 'mylar', serviceIds: uniqueIds([defaultMylar.id]) };
    }
    const defaultKapowarr = settings.kapowarr.find(
      ({ isDefault }) => isDefault
    );
    if (!defaultKapowarr) {
      const defaultBackIssue = settings.backissue.find(
        ({ isDefault }) => isDefault
      );
      if (defaultBackIssue) {
        return {
          serviceType: 'backissue',
          serviceIds: uniqueIds([defaultBackIssue.id]),
        };
      }
      if (settings.mylar[0]) {
        return {
          serviceType: 'mylar',
          serviceIds: uniqueIds([settings.mylar[0].id]),
        };
      }
      if (settings.kapowarr[0]) {
        return {
          serviceType: 'kapowarr',
          serviceIds: uniqueIds([settings.kapowarr[0].id]),
        };
      }
      if (settings.backissue[0]) {
        return {
          serviceType: 'backissue',
          serviceIds: uniqueIds([settings.backissue[0].id]),
        };
      }
      return {
        serviceType: 'backissue',
        serviceIds: [],
      };
    }
    return {
      serviceType: 'kapowarr',
      serviceIds: uniqueIds([defaultKapowarr?.id]),
    };
  }
  if (request.type === MediaType.MAGAZINE) {
    const selected =
      request.serverId !== null && request.serverId >= 0
        ? settings.lazylibrarian.find(({ id }) => id === request.serverId)
        : settings.lazylibrarian.find(({ isDefault }) => isDefault) ??
          settings.lazylibrarian[0];
    return {
      serviceType: 'lazylibrarian',
      serviceIds: uniqueIds([selected?.id]),
    };
  }
  if (request.type === MediaType.ADULT) {
    const selected =
      request.serverId !== null && request.serverId >= 0
        ? settings.whisparr.find(({ id }) => id === request.serverId)
        : settings.whisparr.find(({ isDefault }) => isDefault) ??
          settings.whisparr[0];
    return { serviceType: 'whisparr', serviceIds: uniqueIds([selected?.id]) };
  }
  if (request.type === MediaType.SPORTS) {
    const selected =
      request.serverId !== null && request.serverId >= 0
        ? settings.sportarr.find(({ id }) => id === request.serverId)
        : settings.sportarr.find(({ isDefault }) => isDefault) ??
          settings.sportarr[0];
    return { serviceType: 'sportarr', serviceIds: uniqueIds([selected?.id]) };
  }

  const savedBookTargets = (request.serviceTargets ?? []).filter(
    (target) => target.serviceType === 'readarr'
  );
  if (savedBookTargets.length > 0) {
    return {
      serviceType: 'readarr',
      serviceIds: uniqueIds(savedBookTargets.map((target) => target.serverId)),
    };
  }

  const format = request.bookFormat ?? 'ebook';
  const targetFormats =
    format === 'both'
      ? (['ebook', 'audiobook'] as const)
      : format === 'audiobook'
        ? (['audiobook'] as const)
        : (['ebook'] as const);
  const selectedService =
    request.serverId !== null && request.serverId >= 0
      ? settings.readarr.find(({ id }) => id === request.serverId)
      : undefined;
  const serviceIds = targetFormats.map((serviceType) => {
    if (
      selectedService &&
      readarrServiceSupportsFormat(selectedService, serviceType)
    ) {
      return selectedService.id;
    }
    return settings.readarr.find(
      (service) =>
        service.isDefault && readarrServiceSupportsFormat(service, serviceType)
    )?.id ??
      settings.readarr.find((service) =>
        readarrServiceSupportsFormat(service, serviceType)
      )?.id;
  });
  return { serviceType: 'readarr', serviceIds: uniqueIds(serviceIds) };
};

const hasSameRequestDispatchServiceSelection = (
  left: RequestDispatchServiceSelection,
  right: RequestDispatchServiceSelection
): boolean =>
  left.serviceType === right.serviceType &&
  left.serviceIds.length === right.serviceIds.length &&
  left.serviceIds.every((id, index) => id === right.serviceIds[index]);

const sleep = (delayMs: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, delayMs));

const isPositiveSafeInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

const getSeasonYear = (date?: string): number | undefined => {
  const year = /^([0-9]{4})(?:-|$)/.exec(date ?? '')?.[1];
  return year ? Number(year) : undefined;
};

function* dispatchErrorCauses(error: unknown): Generator<unknown> {
  let current = error;
  const seen = new Set<unknown>();
  for (
    let depth = 0;
    current != null && depth < 8 && !seen.has(current);
    depth++
  ) {
    seen.add(current);
    yield current;
    current = current instanceof Error ? current.cause : undefined;
  }
}

const isTransientExternalError = (error: unknown): boolean => {
  for (const current of dispatchErrorCauses(error)) {
    const message =
      current instanceof Error ? current.message : String(current);

    if (
      /(?:status code|status)\s*(429|502|503|504)|\b(429|502|503|504)\b|ECONNRESET|ETIMEDOUT|ESOCKETTIMEDOUT|EAI_AGAIN|ENOTFOUND|socket hang up|timeout of \d+ms exceeded/i.test(
        message
      ) ||
      /500\.InternalServerError|InternalServerError/i.test(message)
    ) {
      return true;
    }
  }

  return false;
};

const isRetryableRequestDispatchError = (error: unknown): boolean => {
  const { status } = getHttpErrorDetails(error);
  if (
    status === 408 ||
    status === 429 ||
    (status !== undefined && status >= 500)
  ) {
    return true;
  }

  if (isTransientExternalError(error)) {
    return true;
  }

  for (const current of dispatchErrorCauses(error)) {
    const message =
      current instanceof Error ? current.message : String(current);
    if (
      /(?:status code|status|HTTP)\D{0,12}(?:408|5\d{2})|ECONNABORTED|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|EPIPE|ERR_NETWORK/i.test(
        message
      )
    ) {
      return true;
    }
  }

  return false;
};

const getRetryAfterMs = (error: unknown): number | undefined => {
  for (const current of dispatchErrorCauses(error)) {
    if (!(current instanceof Error)) continue;
    const response = (
      current as Error & {
        response?: { headers?: Record<string, string | string[] | undefined> };
      }
    ).response;
    const retryAfterHeader = response?.headers?.['retry-after'];
    const retryAfter = Array.isArray(retryAfterHeader)
      ? retryAfterHeader[0]
      : retryAfterHeader;

    if (retryAfter) {
      const retryAfterSeconds = Number(retryAfter);
      if (Number.isFinite(retryAfterSeconds)) {
        return Math.max(retryAfterSeconds * 1000, 0);
      }

      const retryAfterDate = Date.parse(retryAfter);
      if (!Number.isNaN(retryAfterDate)) {
        return Math.max(retryAfterDate - Date.now(), 0);
      }
    }
  }

  return undefined;
};

export const clampReadarrProviderRetryDelay = (delayMs: number): number =>
  Math.min(
    READARR_MAX_PROVIDER_RETRY_DELAY_MS,
    Math.max(READARR_MIN_PROVIDER_RETRY_DELAY_MS, delayMs)
  );

const lookupReadarrWithRetry = async <T>(
  readarr: ReadarrAPI,
  term: string,
  context: {
    mediaId: number;
    requestId: number;
    serviceType: 'ebook' | 'audiobook';
  },
  lookup: () => Promise<T>
): Promise<T> =>
  withBookLookupBudget(async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await lookup();
      } catch (error) {
        if (
          !isTransientExternalError(error) ||
          isBookLookupTimeout(error) ||
          attempt >= READARR_LOOKUP_RETRY_DELAYS_MS.length
        ) {
          const errorMessage =
            error instanceof Error ? error.message : String(error);
          throw new Error(
            `Bookshelf lookup failed for ${context.serviceType} term "${term}": ${errorMessage}`,
            { cause: error }
          );
        }

        const delayMs = READARR_LOOKUP_RETRY_DELAYS_MS[attempt];
        logger.warn('Bookshelf lookup failed transiently; retrying.', {
          label: 'Readarr',
          mediaId: context.mediaId,
          requestId: context.requestId,
          serviceType: context.serviceType,
          lookupTerm: term,
          attempt: attempt + 1,
          nextAttempt: attempt + 2,
          delayMs,
          errorMessage:
            error instanceof Error ? error.message : 'Unknown lookup error',
        });

        await sleep(delayMs);
      }
    }
  }, getBookRequestLookupBudgetMs());

const lookupReadarrBookWithRetry = (
  readarr: ReadarrAPI,
  term: string,
  context: {
    mediaId: number;
    requestId: number;
    serviceType: 'ebook' | 'audiobook';
  }
): Promise<ReadarrBookLookupResult[]> =>
  lookupReadarrWithRetry(readarr, term, context, () =>
    readarr.lookupBook(term)
  );

const lookupReadarrBookByProviderIdentityWithRetry = (
  readarr: ReadarrAPI,
  providerBookId: string,
  providerEditionId: string | undefined,
  context: {
    recoverMissingTitle: boolean;
    mediaId: number;
    requestId: number;
    serviceType: 'ebook' | 'audiobook';
  }
): Promise<ReadarrBookLookupResult[]> =>
  lookupReadarrWithRetry(
    readarr,
    `provider ID ${providerBookId}`,
    context,
    async () => {
      const book = await readarr.lookupBookByProviderIdentity(
        providerBookId,
        providerEditionId,
        { recoverMissingTitle: context.recoverMissingTitle }
      );
      return book ? [book] : [];
    }
  );

const hydrateBookshelfLookupResults = async (
  readarr: ReadarrAPI,
  results: ReadarrBookLookupResult[],
  normalizedIsbn?: string
): Promise<ReadarrBookLookupResult[]> => {
  const authorCache = new Map<
    string,
    Promise<ReadarrBookLookupResult['author'] | undefined>
  >();

  return mapWithConcurrency(
    results.slice(0, READARR_MAX_LOOKUP_RESULTS),
    READARR_LOOKUP_HYDRATION_CONCURRENCY,
    (result) =>
      hydrateBookshelfLookupResult(readarr, result, normalizedIsbn, (name) => {
        let pending = authorCache.get(name);
        if (!pending) {
          pending = readarr.lookupAuthor(name).then((authors) => {
            const normalized = name
              .toLocaleLowerCase()
              .normalize('NFKD')
              .replace(/[\u0300-\u036f]/g, '')
              .replace(/[^\p{L}\p{N}]+/gu, ' ')
              .trim();
            const complete = authors.filter(
              (author) =>
                !!author.foreignAuthorId?.trim() && !!author.authorName?.trim()
            );
            const match = complete.find(
              (author) =>
                author.authorName
                  .toLocaleLowerCase()
                  .normalize('NFKD')
                  .replace(/[\u0300-\u036f]/g, '')
                  .replace(/[^\p{L}\p{N}]+/gu, ' ')
                  .trim() === normalized
            );
            const resolved = match ?? complete[0];
            return resolved
              ? {
                  foreignAuthorId: resolved.foreignAuthorId,
                  authorName: resolved.authorName,
                  id: resolved.id,
                }
              : undefined;
          });
          authorCache.set(name, pending);
        }
        return pending;
      })
  );
};

const normalizeOpenLibraryAuthorId = (authorKey: string): string =>
  authorKey.replace(/^\/?authors\//i, '');

class ClassifiedMediaRequestError extends Error {
  constructor(
    public readonly failureReason: MediaRequestFailureReason,
    message: string
  ) {
    super(message);
    this.name = 'ClassifiedMediaRequestError';
  }
}

@EventSubscriber()
export class MediaRequestSubscriber implements EntitySubscriberInterface<MediaRequest> {
  private getReadarrDispatchRetryDelay(
    entity: MediaRequest,
    error: unknown
  ): number {
    const providerRetryDelay = getRetryAfterMs(error);
    const retryAfterMs =
      providerRetryDelay === undefined
        ? // Zero asks the outbox to use its normal exponential backoff.
          // Undefined is reserved for successful delivery by sendToReadarr.
          0
        : clampReadarrProviderRetryDelay(providerRetryDelay);

    logger.warn(
      'Bookshelf request hit a transient metadata limit; leaving request in the durable dispatch queue.',
      {
        label: 'Media Request',
        requestId: entity.id,
        mediaId: entity.media.id,
        retryAfterMs,
        errorMessage: error instanceof Error ? error.message : String(error),
      }
    );

    return retryAfterMs;
  }

  public async retryApprovedReadarrRequests(
    limit = READARR_APPROVED_RETRY_BATCH_SIZE
  ): Promise<void> {
    const requestRepository = getRepository(MediaRequest);
    const boundedLimit =
      Number.isSafeInteger(limit) && limit > 0
        ? Math.min(limit, READARR_MAX_RECONCILIATION_BATCH_SIZE)
        : READARR_APPROVED_RETRY_BATCH_SIZE;
    const requests = await requestRepository
      .createQueryBuilder('mediaRequest')
      .leftJoinAndSelect('mediaRequest.media', 'media')
      .leftJoinAndSelect('mediaRequest.requestedBy', 'requestedBy')
      .where('mediaRequest.type = :type', { type: MediaType.BOOK })
      .andWhere('mediaRequest.status = :status', {
        status: MediaRequestStatus.APPROVED,
      })
      .andWhere((query) => {
        const queued = query
          .subQuery()
          .select('1')
          .from(RequestDispatchOutbox, 'dispatch')
          .where('dispatch.requestId = mediaRequest.id')
          .getQuery();
        return `NOT EXISTS ${queued}`;
      })
      .andWhere((query) => {
        const tracked = query
          .subQuery()
          .select('1')
          .from(BookRequestSearch, 'bookSearch')
          .where('bookSearch.requestId = mediaRequest.id')
          .getQuery();
        // File/search tracking owns an accepted request after outbox delivery.
        return `NOT EXISTS ${tracked}`;
      })
      .andWhere((query) => {
        const latestStage = query
          .subQuery()
          .select('latestStatus.stage')
          .from(MediaRequestStatusEvent, 'latestStatus')
          .where('latestStatus.requestId = mediaRequest.id')
          .orderBy('latestStatus.createdAt', 'DESC')
          .addOrderBy('latestStatus.id', 'DESC')
          .limit(1)
          .getQuery();

        return `COALESCE(${latestStage}, '') NOT IN (:...terminalStages)`;
      })
      .setParameter('terminalStages', [
        RequestStatusStage.UNAVAILABLE,
        RequestStatusStage.FAILED,
        RequestStatusStage.CANCELLED,
        RequestStatusStage.DECLINED,
      ])
      .orderBy('mediaRequest.updatedAt', 'ASC')
      .addOrderBy('mediaRequest.id', 'ASC')
      .take(boundedLimit)
      .getMany();

    for (const request of requests) {
      await requestDispatchManager.enqueue(request.id);
    }
  }

  private getBookStatusAfterLastRequest(media: Media): MediaStatus {
    // Manager IDs identify monitored records, including books with no files.
    // Only a scanned library item independently proves availability here;
    // callers already retain an existing AVAILABLE or DELETED status.
    const hasAudiobookLibraryItem =
      media.audiobookLibraryServiceId != null && !!media.audiobookLibraryItemId;
    const hasPlexLibraryItem = !!media.ratingKey;

    return hasAudiobookLibraryItem || hasPlexLibraryItem
      ? MediaStatus.AVAILABLE
      : MediaStatus.UNKNOWN;
  }

  private async enqueueRequestNotification(
    type: Notification,
    entity: MediaRequest,
    event: InsertEvent<MediaRequest> | UpdateEvent<MediaRequest>
  ): Promise<void> {
    await notificationManager.sendNotificationIntent(
      type,
      { kind: 'media-request', requestId: entity.id },
      event.queryRunner
    );

    if (
      type !== Notification.MEDIA_AVAILABLE ||
      !entity.media?.id ||
      ![MediaType.MOVIE, MediaType.TV].includes(entity.type)
    ) {
      return;
    }

    const subscriptionRepository = event.manager.getRepository(
      MediaAvailabilitySubscription
    );
    const subscriptions = await subscriptionRepository.find({
      where: { media: { id: entity.media.id } },
      relations: { user: true },
    });

    const media = await event.manager.getRepository(Media).findOne({
      where: { id: entity.media.id },
      relations: { seasons: true },
    });
    const fulfilled: MediaAvailabilitySubscription[] = [];

    for (const subscription of subscriptions) {
      if (subscription.is4k != null && subscription.is4k !== entity.is4k)
        continue;
      if (subscription.seasonNumber != null) {
        const number = subscription.seasonNumber;
        if (
          entity.type !== MediaType.TV ||
          !entity.seasons?.some(
            (season) =>
              season.seasonNumber === number &&
              isOutstandingSeasonRequest(season) &&
              season.episodeNumbers == null
          )
        )
          continue;
        const season = media?.seasons?.find(
          (row) => row.seasonNumber === number
        );
        if (
          !season ||
          (subscription.is4k === null
            ? season.status !== MediaStatus.AVAILABLE &&
              season.status4k !== MediaStatus.AVAILABLE
            : season[subscription.is4k ? 'status4k' : 'status'] !==
              MediaStatus.AVAILABLE)
        )
          continue;
      } else if (
        subscription.is4k != null &&
        media?.[subscription.is4k ? 'status4k' : 'status'] !==
          MediaStatus.AVAILABLE
      ) {
        continue;
      }
      if (subscription.user.id === entity.requestedBy.id) {
        fulfilled.push(subscription); // Their own request already notifies them.
        continue;
      }
      await notificationManager.sendNotificationIntent(
        Notification.MEDIA_AVAILABLE,
        {
          kind: 'media-availability-subscription',
          mediaId: entity.media.id,
          userId: subscription.user.id,
          ...(subscription.is4k == null ? {} : { is4k: subscription.is4k }),
          ...(subscription.seasonNumber == null
            ? {}
            : { seasonNumber: subscription.seasonNumber }),
        },
        event.queryRunner
      );
      fulfilled.push(subscription);
    }

    if (fulfilled.length > 0) {
      await subscriptionRepository.remove(fulfilled);
    }
  }

  private async removeIneligibleAvailabilitySubscriptions(
    manager: EntityManager,
    mediaId: number
  ): Promise<void> {
    const subscriptionRepository = manager.getRepository(
      MediaAvailabilitySubscription
    );
    const subscriptions = await subscriptionRepository.find({
      where: { media: { id: mediaId } },
      relations: { user: true },
    });
    if (subscriptions.length === 0) {
      return;
    }

    const activeRequests = await manager.getRepository(MediaRequest).find({
      where: {
        media: { id: mediaId },
        status: In([MediaRequestStatus.PENDING, MediaRequestStatus.APPROVED]),
      },
      relations: { requestedBy: true, seasons: true },
      select: { id: true, is4k: true, requestedBy: { id: true } },
    });
    const ineligibleSubscriptions = subscriptions.filter(
      (subscription) =>
        !activeRequests.some(
          (request) =>
            request.requestedBy.id !== subscription.user.id &&
            (subscription.is4k == null || request.is4k === subscription.is4k) &&
            (subscription.seasonNumber == null ||
              request.seasons.length === 0 ||
              request.seasons.some(
                (season) =>
                  season.seasonNumber === subscription.seasonNumber &&
                  isOutstandingSeasonRequest(season) &&
                  season.episodeNumbers == null
              ))
        )
    );

    if (ineligibleSubscriptions.length > 0) {
      await subscriptionRepository.remove(ineligibleSubscriptions);
    }
  }

  private getVideoRequestDestination(
    entity: MediaRequest
  ): { serviceType: 'radarr' | 'sonarr'; serverId?: number } | undefined {
    if (entity.type !== MediaType.MOVIE && entity.type !== MediaType.TV) {
      return undefined;
    }
    const serviceType = entity.type === MediaType.MOVIE ? 'radarr' : 'sonarr';
    const format = entity.is4k ? '4k' : 'standard';
    const savedTarget = entity.serviceTargets?.find(
      (target) => target.serviceType === serviceType && target.format === format
    );
    if (savedTarget) {
      return { serviceType, serverId: savedTarget.serverId };
    }
    if (
      entity.serverId !== null &&
      entity.serverId !== undefined &&
      entity.serverId >= 0
    ) {
      return { serviceType, serverId: entity.serverId };
    }

    const settings = getExternalRuntimeConfig();
    const configuredService =
      entity.type === MediaType.MOVIE ? settings.radarr : settings.sonarr;
    const defaultService = configuredService.find(
      (service) => service.isDefault && service.is4k === entity.is4k
    );
    return { serviceType, serverId: defaultService?.id };
  }

  private isRequestMediaAvailable(entity: MediaRequest): boolean {
    if (entity.type !== MediaType.MOVIE && entity.type !== MediaType.TV) {
      return false;
    }
    const destination = this.getVideoRequestDestination(entity);
    if (destination?.serverId === undefined) return false;
    const format = entity.is4k ? '4k' : 'standard';
    const savedTarget = entity.serviceTargets?.find(
      (target) =>
        target.serviceType === destination.serviceType &&
        target.format === format &&
        target.serverId === destination.serverId
    );
    if (savedTarget?.status === MediaStatus.AVAILABLE) return true;

    const media = entity.media;
    const legacyServerId = entity.is4k ? media.serviceId4k : media.serviceId;
    if (legacyServerId !== destination.serverId) return false;
    const statusKey = entity.is4k ? 'status4k' : 'status';
    if (entity.type === MediaType.MOVIE) {
      return media[statusKey] === MediaStatus.AVAILABLE;
    }
    if (media[statusKey] === MediaStatus.AVAILABLE) return true;
    const requestedSeasonNumbers = (entity.seasons ?? [])
      .filter(isOutstandingSeasonRequest)
      .map((season) => season.seasonNumber);
    return (
      requestedSeasonNumbers.length > 0 &&
      requestedSeasonNumbers.every(
        (seasonNumber) =>
          media.seasons.find(
            (season) => season.seasonNumber === seasonNumber
          )?.[statusKey] === MediaStatus.AVAILABLE
      )
    );
  }

  private async isRequestedMediaAvailable(
    entity: MediaRequest,
    media: Media
  ): Promise<boolean> {
    if (entity.type !== MediaType.MOVIE && entity.type !== MediaType.TV) {
      return false;
    }
    const destination = this.getVideoRequestDestination(entity);
    if (destination?.serverId === undefined) return false;
    const format = entity.is4k ? '4k' : 'standard';
    const savedTarget = entity.serviceTargets?.find(
      (target) =>
        target.serviceType === destination.serviceType &&
        target.format === format &&
        target.serverId === destination.serverId
    );
    if (savedTarget?.status === MediaStatus.AVAILABLE) return true;

    const serviceStatus = await getRepository(MediaServiceStatus).findOne({
      where: {
        mediaId: media.id,
        serviceType: destination.serviceType,
        serverId: destination.serverId,
        format,
      },
    });
    if (serviceStatus) {
      if (entity.type === MediaType.MOVIE) {
        return serviceStatus.status === MediaStatus.AVAILABLE;
      }
      if (serviceStatus.status === MediaStatus.AVAILABLE) return true;
      const requestedSeasonNumbers = (entity.seasons ?? [])
        .filter(isOutstandingSeasonRequest)
        .map((season) => season.seasonNumber);
      return (
        requestedSeasonNumbers.length > 0 &&
        requestedSeasonNumbers.every(
          (seasonNumber) =>
            serviceStatus.seasonStatuses?.[seasonNumber] ===
            MediaStatus.AVAILABLE
        )
      );
    }

    const legacyServerId = entity.is4k ? media.serviceId4k : media.serviceId;
    if (legacyServerId !== destination.serverId) return false;
    const statusKey = entity.is4k ? 'status4k' : 'status';
    if (entity.type === MediaType.MOVIE) {
      return media[statusKey] === MediaStatus.AVAILABLE;
    }
    if (media[statusKey] === MediaStatus.AVAILABLE) return true;
    const requestedSeasonNumbers = (entity.seasons ?? [])
      .filter(isOutstandingSeasonRequest)
      .map((season) => season.seasonNumber);
    return (
      requestedSeasonNumbers.length > 0 &&
      requestedSeasonNumbers.every(
        (seasonNumber) =>
          media.seasons.find(
            (season) => season.seasonNumber === seasonNumber
          )?.[statusKey] === MediaStatus.AVAILABLE
      )
    );
  }

  private async completeAvailableRequest(
    entity: MediaRequest,
    media: Media
  ): Promise<boolean> {
    if (!(await this.isRequestedMediaAvailable(entity, media))) {
      return false;
    }

    logger.info('Requested media is already available, completing request', {
      label: 'Media Request',
      requestId: entity.id,
      mediaId: entity.media.id,
    });

    entity.status = MediaRequestStatus.COMPLETED;
    entity.failureReason = null;
    if (entity.type === MediaType.TV) {
      entity.seasons.forEach((season) => {
        season.status = MediaRequestStatus.COMPLETED;
      });
    }
    await getRepository(MediaRequest).save(entity);
    return true;
  }

  private getRequesterTagOnlyTarget(
    entity: MediaRequest,
    serviceType: 'radarr' | 'sonarr'
  ): MediaRequestServiceTarget {
    const targets = (entity.serviceTargets ?? []).filter(
      (target) => target.requesterTagOnly === true
    );
    const target = targets[0];
    const expectedFormat = entity.is4k ? '4k' : 'standard';
    if (
      targets.length !== 1 ||
      !target ||
      target.serviceType !== serviceType ||
      target.serverId !== entity.serverId ||
      target.format !== expectedFormat ||
      !isPositiveSafeInteger(target.externalServiceId)
    ) {
      throw new Error('The requester-tag request has no valid service target.');
    }
    return target;
  }

  private async verifyRequesterTagOnlyAvailability(
    entity: MediaRequest,
    target: MediaRequestServiceTarget
  ): Promise<void> {
    if (!entity.media?.id) {
      throw new Error('The requester-tag request has no media record.');
    }
    const status = await getRepository(MediaServiceStatus).findOne({
      where: {
        mediaId: entity.media.id,
        serviceType: target.serviceType as 'radarr' | 'sonarr',
        serverId: target.serverId,
        format: target.format as 'standard' | '4k',
      },
    });
    if (
      !status ||
      status.status !== MediaStatus.AVAILABLE ||
      status.externalServiceId !== target.externalServiceId
    ) {
      throw new Error(
        'The selected service no longer confirms this available item.'
      );
    }

    if (target.serviceType === 'sonarr') {
      const requestedSeasons = (entity.seasons ?? []).filter(
        isOutstandingSeasonRequest
      );
      if (
        requestedSeasons.length === 0 ||
        requestedSeasons.some(
          (season) =>
            season.episodeNumbers?.length ||
            status.seasonStatuses?.[season.seasonNumber] !==
              MediaStatus.AVAILABLE
        )
      ) {
        throw new Error(
          'The selected Sonarr seasons are no longer fully available.'
        );
      }
    }
  }

  private async resolveRequiredRequesterTag(
    client: RadarrAPI | SonarrAPI,
    entity: MediaRequest,
    serviceType: 'radarr' | 'sonarr',
    serverId: number
  ): Promise<{ id: number; label: string }> {
    const label = `${entity.requestedBy.id}-${sanitizeDisplayName(
      entity.requestedBy.displayName
    )}`;
    const resolution = await resolveRequesterTag(
      client,
      [],
      entity.requestedBy.id,
      label
    );
    if (resolution.failureStage || resolution.tags.length !== 1) {
      logger.warn(
        'Unable to resolve the requester tag for an available-media request.',
        {
          label: 'Media Request',
          requestId: entity.id,
          mediaId: entity.media.id,
          userId: entity.requestedBy.id,
          serviceType,
          serverId,
          tagOperation: resolution.failureStage ?? 'invalid-result',
        }
      );
      throw new Error('The requester tag could not be resolved.');
    }
    return { id: resolution.tags[0], label };
  }

  private async completeRequesterTagOnlyRequest(
    entity: MediaRequest,
    target: MediaRequestServiceTarget,
    tagId: number
  ): Promise<void> {
    const repository = getRepository(MediaRequest);
    const current = await repository.findOne({
      where: { id: entity.id },
      relations: { seasons: true },
    });
    if (!current || current.status !== MediaRequestStatus.APPROVED) {
      throw new Error('The requester-tag request is no longer approved.');
    }

    current.status = MediaRequestStatus.COMPLETED;
    current.failureReason = null;
    current.serviceTargets = (current.serviceTargets ?? []).map((candidate) =>
      candidate.requesterTagOnly &&
      candidate.serviceType === target.serviceType &&
      candidate.serverId === target.serverId &&
      candidate.format === target.format
        ? {
            ...candidate,
            externalServiceId: target.externalServiceId,
            externalServiceSlug: target.externalServiceSlug,
            tags: [tagId],
            status: MediaStatus.AVAILABLE,
          }
        : candidate
    );
    if (current.type === MediaType.TV) {
      current.seasons.forEach((season) => {
        season.status = MediaRequestStatus.COMPLETED;
      });
    }
    await repository.save(current);
  }

  private async sendRequesterTagOnlyToRadarr(
    entity: MediaRequest,
    media: Media
  ): Promise<void> {
    const target = this.getRequesterTagOnlyTarget(entity, 'radarr');
    const settings = getExternalRuntimeConfig().radarr.find(
      (server) =>
        server.id === target.serverId &&
        server.is4k === entity.is4k &&
        server.tagRequests
    );
    if (!settings) {
      throw new Error(
        'Requester tags are disabled on the selected Radarr service.'
      );
    }
    await this.verifyRequesterTagOnlyAvailability(entity, target);

    const radarr = new RadarrAPI({
      apiKey: settings.apiKey,
      url: RadarrAPI.buildUrl(settings, '/api/v3'),
    });
    const movie = await radarr.getMovie({ id: target.externalServiceId! });
    if (
      movie.id !== target.externalServiceId ||
      movie.tmdbId !== media.tmdbId ||
      !movie.hasFile
    ) {
      throw new Error('Radarr no longer confirms the matching movie file.');
    }

    const requesterTag = await this.resolveRequiredRequesterTag(
      radarr,
      entity,
      'radarr',
      settings.id
    );
    if (!movie.tags.includes(requesterTag.id)) {
      await radarr.addTagsToMovie(movie.id, [requesterTag.id]);
      const updatedMovie = await radarr.getMovie({ id: movie.id });
      if (
        updatedMovie.id !== movie.id ||
        updatedMovie.tmdbId !== media.tmdbId ||
        !updatedMovie.hasFile ||
        !updatedMovie.tags.includes(requesterTag.id)
      ) {
        throw new Error('Radarr did not confirm the requester tag update.');
      }
    }

    radarr.clearCache({ tmdbId: media.tmdbId, externalId: movie.id });
    await this.completeRequesterTagOnlyRequest(entity, target, requesterTag.id);
  }

  private async sendRequesterTagOnlyToSonarr(
    entity: MediaRequest,
    media: Media
  ): Promise<void> {
    const target = this.getRequesterTagOnlyTarget(entity, 'sonarr');
    const settings = getExternalRuntimeConfig().sonarr.find(
      (server) =>
        server.id === target.serverId &&
        server.is4k === entity.is4k &&
        server.tagRequests
    );
    if (!settings) {
      throw new Error(
        'Requester tags are disabled on the selected Sonarr service.'
      );
    }
    await this.verifyRequesterTagOnlyAvailability(entity, target);

    const sonarr = new SonarrAPI({
      apiKey: settings.apiKey,
      url: SonarrAPI.buildUrl(settings, '/api/v3'),
    });
    const seriesId = target.externalServiceId!;
    const series = await sonarr.getSeriesById(seriesId);
    const expectedTvdbId = isPositiveSafeInteger(entity.overrideTvdbId)
      ? entity.overrideTvdbId
      : media.tvdbId;
    if (
      !isPositiveSafeInteger(expectedTvdbId) ||
      series.id !== seriesId ||
      series.tvdbId !== expectedTvdbId
    ) {
      throw new Error(
        'Sonarr no longer confirms the matching series identity.'
      );
    }
    const selectedSeasonNumbers = (entity.seasons ?? [])
      .filter(isOutstandingSeasonRequest)
      .map((season) => season.seasonNumber);
    const providerSeasons = new Map(
      series.seasons.map((season) => [season.seasonNumber, season])
    );
    if (
      selectedSeasonNumbers.length === 0 ||
      selectedSeasonNumbers.some((seasonNumber) => {
        const statistics = providerSeasons.get(seasonNumber)?.statistics;
        return (
          !statistics ||
          statistics.episodeCount <= 0 ||
          statistics.episodeFileCount < statistics.episodeCount
        );
      })
    ) {
      throw new Error(
        'Sonarr no longer confirms every selected season is complete.'
      );
    }

    const requesterTag = await this.resolveRequiredRequesterTag(
      sonarr,
      entity,
      'sonarr',
      settings.id
    );
    if (!series.tags.includes(requesterTag.id)) {
      await sonarr.addTagsToSeries(seriesId, [requesterTag.id]);
      const updatedSeries = await sonarr.getSeriesById(seriesId);
      if (
        updatedSeries.id !== seriesId ||
        updatedSeries.tvdbId !== expectedTvdbId ||
        !updatedSeries.tags.includes(requesterTag.id)
      ) {
        throw new Error('Sonarr did not confirm the requester tag update.');
      }
    }

    sonarr.clearCache({
      tvdbId: expectedTvdbId,
      externalId: series.id,
    });
    await this.completeRequesterTagOnlyRequest(entity, target, requesterTag.id);
  }

  private async failRequestForMissingServer(
    entity: MediaRequest,
    media: Media,
    serviceName: 'Radarr' | 'Sonarr'
  ): Promise<void> {
    entity.status = MediaRequestStatus.FAILED;
    entity.failureReason = MediaRequestFailureReason.SERVICE_UNAVAILABLE;
    await getRepository(MediaRequest).save(entity);

    logger.warn(
      `No usable ${entity.is4k ? '4K ' : ''}${serviceName} server is configured for this request; marking request as FAILED`,
      {
        label: 'Media Request',
        requestId: entity.id,
        mediaId: entity.media.id,
        serverId: entity.serverId,
        is4k: entity.is4k,
      }
    );

    await MediaRequest.sendNotification(
      entity,
      media,
      Notification.MEDIA_FAILED
    );
  }

  private async enqueueInsertedRequestNotifications(
    entity: MediaRequest,
    event: InsertEvent<MediaRequest>
  ): Promise<void> {
    // Watch-ahead enrollments can create one small request batch per watched
    // episode. The owner already opted into that automation, so avoid sending
    // a fresh approval/request notification for each generated child.
    if (entity.watchAheadParent || entity.watchAheadParentRequestId) {
      return;
    }
    if (entity.status === MediaRequestStatus.PENDING) {
      await this.enqueueRequestNotification(
        Notification.MEDIA_PENDING,
        entity,
        event
      );
      if (entity.isAutoRequest) {
        await this.enqueueRequestNotification(
          Notification.MEDIA_AUTO_REQUESTED,
          entity,
          event
        );
      }
      return;
    }
    if (entity.status === MediaRequestStatus.APPROVED) {
      await this.enqueueRequestNotification(
        this.isRequestMediaAvailable(entity)
          ? Notification.MEDIA_AVAILABLE
          : Notification.MEDIA_AUTO_APPROVED,
        entity,
        event
      );
      if (entity.isAutoRequest) {
        await this.enqueueRequestNotification(
          Notification.MEDIA_AUTO_REQUESTED,
          entity,
          event
        );
      }
    }
  }

  private async enqueueUpdatedRequestNotification(
    entity: MediaRequest,
    event: UpdateEvent<MediaRequest>
  ): Promise<void> {
    if (entity.suppressStatusNotifications) {
      return;
    }
    // Repository.update()/query-builder updates emit a partial object without
    // a stable request id or relations, so they cannot describe one durable
    // per-request notification intent.
    if (!Number.isSafeInteger(entity.id) || !entity.media) {
      return;
    }
    if (entity.status === event.databaseEntity?.status) {
      return;
    }
    if (entity.status === MediaRequestStatus.APPROVED) {
      await this.enqueueRequestNotification(
        this.isRequestMediaAvailable(entity)
          ? Notification.MEDIA_AVAILABLE
          : Notification.MEDIA_APPROVED,
        entity,
        event
      );
    } else if (entity.status === MediaRequestStatus.DECLINED) {
      await this.enqueueRequestNotification(
        Notification.MEDIA_DECLINED,
        entity,
        event
      );
    } else if (entity.status === MediaRequestStatus.COMPLETED) {
      await this.enqueueRequestNotification(
        Notification.MEDIA_AVAILABLE,
        entity,
        event
      );
    }
  }

  public async dispatchRequestById(
    requestId: number
  ): Promise<RequestDispatchOutcome> {
    return runWithRequestAdmission(
      [getRequestMutationAdmissionKey(requestId)],
      async () => {
        const request = await getRepository(MediaRequest).findOne({
          where: { id: requestId },
        });
        const isRetryableFailedRequest =
          (request?.type === MediaType.BOOK ||
            request?.type === MediaType.COMIC ||
            request?.type === MediaType.MAGAZINE ||
            request?.type === MediaType.ADULT ||
            request?.type === MediaType.SPORTS ||
            (request?.type === MediaType.MUSIC &&
              getRequestDispatchServiceSelection(request).serviceType ===
                'aurral')) &&
          request.status === MediaRequestStatus.FAILED;
        if (
          !request ||
          (request.status !== MediaRequestStatus.APPROVED &&
            !isRetryableFailedRequest)
        ) {
          return { delivered: true };
        }

        const profileDenial = await existingRequestExperienceBlock(
          request.requestedBy,
          request.modifiedBy,
          request.type,
          request.media?.tmdbId
        );
        if (profileDenial) {
          await getRepository(MediaRequest).update(
            { id: request.id },
            { status: MediaRequestStatus.FAILED }
          );
          await recordRequestStatusOverride(
            request.id,
            RequestStatusStage.FAILED,
            profileDenial
          );
          return { delivered: true };
        }

        return runMediaEntityMutation(request.media, () =>
          this.dispatchWithServiceAuthority(request)
        );
      }
    );
  }

  private async dispatchWithServiceAuthority(
    request: MediaRequest
  ): Promise<RequestDispatchOutcome> {
    const selection = await runWithServarrServiceCollectionAdmission(
      getRequestDispatchServiceSelection(request).serviceType,
      async () => getRequestDispatchServiceSelection(request)
    );

    if (selection.serviceIds.length === 0) {
      return runWithServarrServiceCollectionAdmission(
        selection.serviceType,
        async () => {
          const current = getRequestDispatchServiceSelection(request);
          if (!hasSameRequestDispatchServiceSelection(selection, current)) {
            throw new ServarrServiceAuthorityChangedError(
              `${selection.serviceType} service selection changed during dispatch admission.`
            );
          }
          return this.dispatchApprovedRequest(request);
        }
      );
    }

    return runWithServarrServiceAdmission(
      selection.serviceIds.map((serviceId) => ({
        serviceType: selection.serviceType,
        serviceId,
      })),
      async () => {
        const current = getRequestDispatchServiceSelection(request);
        if (!hasSameRequestDispatchServiceSelection(selection, current)) {
          throw new ServarrServiceAuthorityChangedError(
            `${selection.serviceType} service selection changed during dispatch admission.`
          );
        }
        return this.dispatchApprovedRequest(request);
      }
    );
  }

  private async dispatchApprovedRequest(
    request: MediaRequest
  ): Promise<RequestDispatchOutcome> {
    if (request.type === MediaType.MOVIE) {
      const dispatch = await this.sendToRadarr(request);
      if (typeof dispatch !== 'boolean') {
        return dispatch;
      }
      const delivered = dispatch;
      if (!delivered) {
        await recordRequestStatusOverride(
          request.id,
          RequestStatusStage.UNAVAILABLE,
          'No usable release is currently available.',
          'unavailable'
        );
      }
      return { delivered };
    }
    if (request.type === MediaType.TV) {
      const dispatch = await this.sendToSonarr(request);
      if (typeof dispatch !== 'boolean') {
        return dispatch;
      }
      const delivered = dispatch;
      if (!delivered) {
        await recordRequestStatusOverride(
          request.id,
          RequestStatusStage.UNAVAILABLE,
          'No usable release is currently available.',
          'unavailable'
        );
      }
      return { delivered };
    }
    if (request.type === MediaType.MUSIC) {
      const musicSelection = getRequestDispatchServiceSelection(request);
      if (musicSelection.serviceType === 'aurral') {
        const retryAfterMs = await this.sendToAurral(request);
        if (retryAfterMs !== undefined) {
          return { delivered: false, retryAfterMs };
        }
        const updatedMusicRequest = await getRepository(MediaRequest).findOne({
          where: { id: request.id },
          relations: { media: true },
        });
        return {
          delivered:
            !updatedMusicRequest ||
            updatedMusicRequest.status !== MediaRequestStatus.FAILED,
        };
      }
      if (musicSelection.serviceType === 'droppedneedle') {
        const retryAfterMs = await this.sendToDroppedNeedle(request);
        if (retryAfterMs !== undefined) {
          return { delivered: false, retryAfterMs };
        }
        const updatedMusicRequest = await getRepository(MediaRequest).findOne({
          where: { id: request.id },
          relations: { media: true },
        });
        return {
          delivered:
            !updatedMusicRequest ||
            updatedMusicRequest.status !== MediaRequestStatus.FAILED,
        };
      }

      const delivered = await this.sendToLidarr(request);
      const updatedMusicRequest = await getRepository(MediaRequest).findOne({
        where: { id: request.id },
        relations: { media: true },
      });
      if (
        updatedMusicRequest?.status === MediaRequestStatus.APPROVED &&
        !hasRequestServiceLink(updatedMusicRequest)
      ) {
        await recordRequestStatusOverride(
          request.id,
          RequestStatusStage.UNAVAILABLE,
          'No usable release is currently available.',
          'unavailable'
        );
      }
      return { delivered };
    } else if (request.type === MediaType.BOOK) {
      const retryAfterMs = await this.sendToReadarr(request);
      if (retryAfterMs !== undefined) {
        return { delivered: false, retryAfterMs };
      }
      // Successful delivery retires the dispatch attempt. File tracking, not
      // service acceptance, completes the user request and sends availability.
      return { delivered: true };
    } else if (request.type === MediaType.COMIC) {
      const retryAfterMs = await this.sendToComicBackend(request);
      if (retryAfterMs !== undefined) {
        return { delivered: false, retryAfterMs };
      }
      const updatedComicRequest = await getRepository(MediaRequest).findOne({
        where: { id: request.id },
        relations: { media: true },
      });
      const comicTarget = updatedComicRequest
        ? getComicRequestTarget(updatedComicRequest.media, updatedComicRequest)
        : undefined;
      // Delivery to the acquisition service is distinct from library
      // availability. Finish the outbox attempt without completing the request.
      return {
        delivered:
          !updatedComicRequest ||
          updatedComicRequest.status === MediaRequestStatus.COMPLETED ||
          (updatedComicRequest.status === MediaRequestStatus.APPROVED &&
            Boolean(comicTarget && hasDeliveredComicTarget(comicTarget))),
      };
    } else if (request.type === MediaType.MAGAZINE) {
      const retryAfterMs = await this.sendToMagazineBackend(request);
      if (retryAfterMs !== undefined) {
        return { delivered: false, retryAfterMs };
      }
    } else if (request.type === MediaType.ADULT) {
      const delivered = await this.sendToWhisparr(request);
      if (!delivered) {
        await recordRequestStatusOverride(
          request.id,
          RequestStatusStage.UNAVAILABLE,
          'Whisparr has not found a usable release for this adult scene yet.',
          'adultUnavailable'
        );
      }
      return { delivered };
    } else if (request.type === MediaType.SPORTS) {
      const retryAfterMs = await this.sendToSportarr(request);
      if (retryAfterMs !== undefined) {
        return { delivered: false, retryAfterMs };
      }
    } else {
      return { delivered: true };
    }
    const updated = await getRepository(MediaRequest).findOne({
      where: { id: request.id },
      select: { id: true, status: true },
    });
    return {
      delivered: !updated || updated.status !== MediaRequestStatus.APPROVED,
    };
  }

  /**
   * True when an update leaves the request's status alone and the music
   * service (Aurral or Lidarr) already has the album. Saving such a request
   * (the status poll does, to record the album's progress) must not send the
   * album again: every resend makes the service search for the missing songs
   * once more, and a send that records a different status than the poll
   * would loop. Retries and approvals change the status, so they still go.
   */
  private isBookkeepingUpdateOfDeliveredMusicRequest(
    entity: MediaRequest,
    event: UpdateEvent<MediaRequest>
  ): boolean {
    if (
      entity.type !== MediaType.MUSIC ||
      entity.status !== MediaRequestStatus.APPROVED
    ) {
      return false;
    }
    const statusChanged = (event.updatedColumns ?? []).some(
      (column) => column.propertyName === 'status'
    );
    if (statusChanged) {
      return false;
    }
    return (entity.serviceTargets ?? []).some(
      (target) =>
        (target.serviceType === 'aurral' ||
          target.serviceType === 'droppedneedle' ||
          target.serviceType === 'lidarr') &&
        ((target.externalServiceId !== undefined &&
          target.externalServiceId !== null) ||
          Boolean(target.externalServiceSlug))
    );
  }

  private async enqueueRequestDispatch(
    entity: MediaRequest,
    event: InsertEvent<MediaRequest> | UpdateEvent<MediaRequest>
  ): Promise<void> {
    if (entity.status === MediaRequestStatus.APPROVED) {
      if (Number.isSafeInteger(entity.id) && entity.media) {
        await requestDispatchManager.enqueue(entity.id, event.queryRunner);
      }
      return;
    }
    if (entity.status !== undefined && Number.isSafeInteger(entity.id)) {
      await requestDispatchManager.cancel(entity.id, event.queryRunner);
    }
  }

  public async sendToRadarr(
    entity: MediaRequest
  ): Promise<boolean | RequestDispatchOutcome> {
    if (
      entity.status === MediaRequestStatus.APPROVED &&
      entity.type === MediaType.MOVIE
    ) {
      try {
        const mediaRepository = getRepository(Media);
        const media = await mediaRepository.findOne({
          where: { id: entity.media.id },
        });

        if (!media) {
          logger.error('Media data not found', {
            label: 'Media Request',
            requestId: entity.id,
            mediaId: entity.media.id,
          });
          return false;
        }

        if (entity.serviceTargets?.some((target) => target.requesterTagOnly)) {
          await this.sendRequesterTagOnlyToRadarr(entity, media);
          return true;
        }

        if (await this.completeAvailableRequest(entity, media)) {
          return true;
        }

        const settings = getExternalRuntimeConfig();

        let radarrSettings = settings.radarr.find(
          (radarr) => radarr.isDefault && radarr.is4k === entity.is4k
        );

        const hasExplicitServer =
          entity.serverId !== null && entity.serverId >= 0;
        if (hasExplicitServer && radarrSettings?.id !== entity.serverId) {
          radarrSettings = settings.radarr.find(
            (radarr) =>
              radarr.id === entity.serverId && radarr.is4k === entity.is4k
          );
          logger.info(
            `Request has an override server: ${radarrSettings?.name}`,
            {
              label: 'Media Request',
              requestId: entity.id,
              mediaId: entity.media.id,
            }
          );
        }

        if (!radarrSettings) {
          await this.failRequestForMissingServer(entity, media, 'Radarr');
          return true;
        }

        let rootFolder = radarrSettings.activeDirectory;
        let qualityProfile = radarrSettings.activeProfileId;
        let tags = radarrSettings.tags ? [...radarrSettings.tags] : [];

        if (
          entity.rootFolder &&
          entity.rootFolder !== '' &&
          entity.rootFolder !== radarrSettings.activeDirectory
        ) {
          rootFolder = entity.rootFolder;
          logger.info(`Request has an override root folder: ${rootFolder}`, {
            label: 'Media Request',
            requestId: entity.id,
            mediaId: entity.media.id,
          });
        }

        if (
          entity.profileId !== null &&
          entity.profileId !== undefined &&
          entity.profileId !== radarrSettings.activeProfileId
        ) {
          qualityProfile = entity.profileId;
          logger.info(
            `Request has an override quality profile ID: ${qualityProfile}`,
            {
              label: 'Media Request',
              requestId: entity.id,
              mediaId: entity.media.id,
            }
          );
        }

        if (entity.tags && !isEqual(entity.tags, radarrSettings.tags)) {
          tags = entity.tags;
          logger.info(`Request has override tags`, {
            label: 'Media Request',
            requestId: entity.id,
            mediaId: entity.media.id,
            tagIds: tags,
          });
        }

        const tmdb = new TheMovieDb();
        const radarr = new RadarrAPI({
          apiKey: radarrSettings.apiKey,
          url: RadarrAPI.buildUrl(radarrSettings, '/api/v3'),
        });
        const movie = await tmdb.getMovie({ movieId: entity.media.tmdbId });

        if (radarrSettings.tagRequests) {
          const tagLabel = `${entity.requestedBy.id}-${sanitizeDisplayName(
            entity.requestedBy.displayName
          )}`;
          const result = await resolveRequesterTag(
            radarr,
            tags,
            entity.requestedBy.id,
            tagLabel
          );
          tags = result.tags;

          if (result.failureStage) {
            logger.warn(
              'Unable to apply requester tag; continuing without it.',
              {
                label: 'Media Request',
                requestId: entity.id,
                mediaId: entity.media.id,
                userId: entity.requestedBy.id,
                serviceType: 'radarr',
                serverId: radarrSettings.id,
                tagOperation: result.failureStage,
              }
            );
          } else if (result.created) {
            logger.info('Requester has no active tag. Created a new tag.', {
              label: 'Media Request',
              requestId: entity.id,
              mediaId: entity.media.id,
              userId: entity.requestedBy.id,
              newTag: tagLabel,
            });
          }
        }

        const radarrMovieOptions: RadarrMovieOptions = {
          profileId: qualityProfile,
          qualityProfileId: qualityProfile,
          require4k: entity.is4k,
          rootFolderPath: rootFolder,
          minimumAvailability: radarrSettings.minimumAvailability,
          title: movie.title,
          tmdbId: movie.id,
          year: Number(movie.release_date.slice(0, 4)),
          monitored: true,
          tags,
          searchNow: !radarrSettings.preventSearch,
        };

        try {
          const radarrMovie = await radarr.addMovie(radarrMovieOptions);
          const freshMedia = await mediaRepository.findOne({
            where: { id: entity.media.id },
          });
          if (!freshMedia) {
            throw new Error('Media data not found');
          }
          freshMedia[
            entity.is4k ? 'externalServiceId4k' : 'externalServiceId'
          ] = radarrMovie.id;
          freshMedia[
            entity.is4k ? 'externalServiceSlug4k' : 'externalServiceSlug'
          ] = radarrMovie.titleSlug;
          freshMedia[entity.is4k ? 'serviceId4k' : 'serviceId'] =
            radarrSettings.id;
          await mediaRepository.save(freshMedia);
          await saveRequestServiceTarget(entity, {
            serviceType: 'radarr',
            format: entity.is4k ? '4k' : 'standard',
            serverId: radarrSettings.id,
            profileId: qualityProfile,
            rootFolder,
            tags,
            externalServiceId: radarrMovie.id,
            externalServiceSlug: radarrMovie.titleSlug,
            status:
              freshMedia[entity.is4k ? 'status4k' : 'status'] ??
              MediaStatus.PROCESSING,
          });
        } finally {
          radarr.clearCache({
            tmdbId: movie.id,
            externalId: entity.is4k
              ? media.externalServiceId4k
              : media.externalServiceId,
          });
        }
        logger.info('Sent request to Radarr', {
          label: 'Media Request',
          requestId: entity.id,
          mediaId: entity.media.id,
        });
        return true;
      } catch (e) {
        if (isRetryableRequestDispatchError(e)) {
          const details = getHttpErrorDetails(e);
          logger.warn(
            'Temporary Radarr dispatch failure; keeping the approved request in the automatic retry queue.',
            {
              label: 'Media Request',
              requestId: entity.id,
              mediaId: entity.media.id,
              serviceType: 'radarr',
              ...(details.errorCode ? { errorCode: details.errorCode } : {}),
              ...(details.status ? { httpStatus: details.status } : {}),
            }
          );
          // Radarr reconciles an existing movie by TMDB ID before creating one,
          // so a retry can recover a request accepted before its response was lost.
          const retryAfterMs = getRetryAfterMs(e);
          return {
            delivered: false,
            ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
          };
        }

        const requestRepository = getRepository(MediaRequest);
        const mediaRepository = getRepository(Media);
        const media = await mediaRepository.findOne({
          where: { id: entity.media.id },
        });

        if (media) {
          entity.status = MediaRequestStatus.FAILED;
          entity.failureReason = MediaRequestFailureReason.DISPATCH_FAILED;
          await requestRepository.save(entity);

          logger.warn(
            'Failed to send movie request to Radarr due to connection or configuration error, marking status as FAILED',
            {
              label: 'Media Request',
              requestId: entity.id,
              mediaId: entity.media.id,
              errorMessage: e.message,
            }
          );

          await MediaRequest.sendNotification(
            entity,
            media,
            Notification.MEDIA_FAILED
          );
        }
        return true;
      }
    }
    return true;
  }

  private async resolveAnimeQualityProfile(
    entity: MediaRequest,
    sonarrSettings: SonarrSettings,
    sonarr: SonarrAPI,
    requestedProfileId: number
  ): Promise<number> {
    try {
      const profiles = await sonarr.getProfiles({ forceRefresh: true });
      if (profiles.some((profile) => profile.id === requestedProfileId)) {
        return requestedProfileId;
      }

      logger.warn(
        `Anime quality profile ${requestedProfileId} was not found on Sonarr server "${sonarrSettings.name}"; falling back to default profile ${sonarrSettings.activeProfileId}.`,
        {
          label: 'Media Request',
          requestId: entity.id,
          mediaId: entity.media.id,
          sonarrServerId: sonarrSettings.id,
          requestedProfileId,
          fallbackProfileId: sonarrSettings.activeProfileId,
        }
      );
    } catch {
      logger.warn(
        `Unable to verify anime quality profile ${requestedProfileId} on Sonarr server "${sonarrSettings.name}"; falling back to default profile ${sonarrSettings.activeProfileId}.`,
        {
          label: 'Media Request',
          requestId: entity.id,
          mediaId: entity.media.id,
          sonarrServerId: sonarrSettings.id,
          requestedProfileId,
          fallbackProfileId: sonarrSettings.activeProfileId,
        }
      );
    }

    return sonarrSettings.activeProfileId;
  }

  public async sendToSonarr(
    entity: MediaRequest
  ): Promise<boolean | RequestDispatchOutcome> {
    if (
      entity.type === MediaType.TV &&
      entity.seasons?.length > 0 &&
      entity.seasons.every(
        (season) => season.status === MediaRequestStatus.COMPLETED
      )
    ) {
      // Completed selections are history; do not send them back to Sonarr.
      entity.status = MediaRequestStatus.COMPLETED;
      entity.failureReason = null;
      await getRepository(MediaRequest).save(entity);
      return true;
    }

    if (
      entity.status === MediaRequestStatus.APPROVED &&
      entity.type === MediaType.TV
    ) {
      let selectedSonarrServerId: number | undefined;
      try {
        const mediaRepository = getRepository(Media);
        const media = await mediaRepository.findOne({
          where: { id: entity.media.id },
        });

        if (!media) {
          throw new Error('Media data not found');
        }

        if (entity.serviceTargets?.some((target) => target.requesterTagOnly)) {
          await this.sendRequesterTagOnlyToSonarr(entity, media);
          return true;
        }

        if (await this.completeAvailableRequest(entity, media)) {
          return true;
        }

        const settings = getExternalRuntimeConfig();

        let sonarrSettings = settings.sonarr.find(
          (sonarr) => sonarr.isDefault && sonarr.is4k === entity.is4k
        );

        const hasExplicitServer =
          entity.serverId !== null && entity.serverId >= 0;
        if (hasExplicitServer && sonarrSettings?.id !== entity.serverId) {
          sonarrSettings = settings.sonarr.find(
            (sonarr) =>
              sonarr.id === entity.serverId && sonarr.is4k === entity.is4k
          );
          logger.info(
            `Request has an override server: ${sonarrSettings?.name}`,
            {
              label: 'Media Request',
              requestId: entity.id,
              mediaId: entity.media.id,
            }
          );
        }

        if (!sonarrSettings) {
          await this.failRequestForMissingServer(entity, media, 'Sonarr');
          return true;
        }
        selectedSonarrServerId = sonarrSettings.id;

        const tmdb = new TheMovieDb();
        const sonarr = new SonarrAPI({
          apiKey: sonarrSettings.apiKey,
          url: SonarrAPI.buildUrl(sonarrSettings, '/api/v3'),
        });
        const series = await tmdb.getTvShow({ tvId: media.tmdbId });
        const tmdbTvdbId = series.external_ids?.tvdb_id;
        const hasTvdbOverride = isPositiveSafeInteger(entity.overrideTvdbId);
        const hasDirectTvdbId =
          hasTvdbOverride || isPositiveSafeInteger(tmdbTvdbId);
        let tvdbId = hasTvdbOverride
          ? entity.overrideTvdbId!
          : isPositiveSafeInteger(tmdbTvdbId)
            ? tmdbTvdbId
            : isPositiveSafeInteger(media.tvdbId)
              ? media.tvdbId
              : undefined;

        let tvdb: Tvdb | undefined;
        if (!hasDirectTvdbId) {
          try {
            tvdb = await Tvdb.getInstance();
          } catch {
            logger.debug('Could not initialize TVDB for series resolution', {
              label: 'Media Request',
              requestId: entity.id,
              mediaId: media.id,
            });
          }
        }

        if (!tvdbId && tvdb) {
          tvdbId = await tvdb.resolveTvdbId(media.tmdbId);
        }

        if (!tvdbId) {
          tvdbId = (await sonarr.getSeriesByTmdbId(media.tmdbId))?.tvdbId;
        }

        if (!isPositiveSafeInteger(tvdbId)) {
          throw new ClassifiedMediaRequestError(
            MediaRequestFailureReason.TVDB_ID_UNRESOLVED,
            'Could not resolve a valid TVDB ID for this series'
          );
        }

        const tvdbIdentifier = await getRepository(MediaIdentifier).findOne({
          where: {
            media: { id: media.id },
            provider: MediaIdentifierProvider.TVDB,
            value: String(tvdbId),
          },
          relations: { seasonMappings: true },
        });
        let sonarrSeasonType = entity.sonarrSeasonType ?? 'standard';
        const hasAlternateSeasonMapping =
          !entity.sonarrSeasonType &&
          tvdbIdentifier?.seasonMappings?.some(
            (mapping) =>
              mapping.sonarrServerId === sonarrSettings.id &&
              mapping.is4k === entity.is4k &&
              mapping.seasonType !== 'standard'
          );
        if (hasAlternateSeasonMapping) {
          const existingSonarrSeries = await sonarr
            .getLibrarySeriesByTvdbId(tvdbId)
            .catch(() => []);
          sonarrSeasonType =
            existingSonarrSeries.find((item) => item.tvdbId === tvdbId)
              ?.seasonType ?? 'standard';
        }

        const seasonNumberMappings =
          tvdbIdentifier?.seasonMappings?.filter(
            (mapping) =>
              mapping.sonarrServerId === sonarrSettings.id &&
              mapping.is4k === entity.is4k &&
              mapping.seasonType === sonarrSeasonType
          ) ?? [];

        if (
          !hasDirectTvdbId ||
          hasTvdbOverride ||
          seasonNumberMappings.length > 0
        ) {
          if (!tvdb) {
            try {
              tvdb = await Tvdb.getInstance();
            } catch {
              throw new ClassifiedMediaRequestError(
                MediaRequestFailureReason.TVDB_SEASON_DATA_UNVERIFIED,
                'Could not verify official TVDB season data'
              );
            }
          }

          const officialSeasons = await tvdb
            .getOfficialSeasons(tvdbId)
            .catch(() => null);
          if (!officialSeasons) {
            throw new ClassifiedMediaRequestError(
              MediaRequestFailureReason.TVDB_SEASON_DATA_UNVERIFIED,
              'Could not verify official TVDB season data'
            );
          }

          const explicitSeasonNumbers = new Set(
            seasonNumberMappings.map((mapping) => mapping.seasonNumber)
          );

          const unmatchedSeasons = entity.seasons
            .filter(isOutstandingSeasonRequest)
            .map((season) => season.seasonNumber)
            .filter((seasonNumber) => {
              const externalSeasonNumber = externalSeasonNumberFor(
                seasonNumber,
                seasonNumberMappings
              );
              if (explicitSeasonNumbers.has(seasonNumber)) {
                return !officialSeasons.some(
                  (officialSeason) =>
                    officialSeason.seasonNumber === externalSeasonNumber
                );
              }
              if (seasonNumber === 0) {
                return false;
              }

              const tmdbSeason = series.seasons.find(
                (season) => season.season_number === seasonNumber
              );
              const candidates = officialSeasons.filter(
                (season) => season.seasonNumber === externalSeasonNumber
              );
              if (!tmdbSeason || candidates.length !== 1) {
                return true;
              }

              const tmdbYear = getSeasonYear(tmdbSeason.air_date);
              const tvdbYear = candidates[0].year ?? undefined;
              return !!tmdbYear && !!tvdbYear && tmdbYear !== tvdbYear;
            });

          if (unmatchedSeasons.length > 0) {
            throw new ClassifiedMediaRequestError(
              MediaRequestFailureReason.TVDB_SEASON_MISMATCH,
              `Requested seasons do not match TVDB season data: ${unmatchedSeasons.join(', ')}`
            );
          }
        }

        const isAnime = series.keywords.results.some(
          (keyword) => keyword.id === ANIME_KEYWORD_ID
        );

        // seriesType only controls how Sonarr parses/numbers episodes
        // it is sent in the addSeries payload and must not gate anime routing
        let seriesType: SonarrSeries['seriesType'] =
          sonarrSettings.seriesType ?? 'standard';

        if (isAnime) {
          seriesType = sonarrSettings.animeSeriesType ?? 'anime';
        }

        let rootFolder =
          isAnime && sonarrSettings.activeAnimeDirectory
            ? sonarrSettings.activeAnimeDirectory
            : sonarrSettings.activeDirectory;
        let qualityProfile = isAnime
          ? (sonarrSettings.activeAnimeProfileId ??
            sonarrSettings.activeProfileId)
          : sonarrSettings.activeProfileId;
        let languageProfile =
          isAnime && sonarrSettings.activeAnimeLanguageProfileId
            ? sonarrSettings.activeAnimeLanguageProfileId
            : sonarrSettings.activeLanguageProfileId;
        let tags = isAnime
          ? sonarrSettings.animeTags
            ? [...sonarrSettings.animeTags]
            : []
          : sonarrSettings.tags
            ? [...sonarrSettings.tags]
            : [];

        if (
          entity.rootFolder &&
          entity.rootFolder !== '' &&
          entity.rootFolder !== sonarrSettings.activeDirectory
        ) {
          // Requests without a selected folder carry the standard directory;
          // that default must not override the anime-specific directory.
          rootFolder = entity.rootFolder;
          logger.info(`Request has an override root folder: ${rootFolder}`, {
            label: 'Media Request',
            requestId: entity.id,
            mediaId: entity.media.id,
          });
        }

        if (
          entity.profileId !== null &&
          entity.profileId !== undefined &&
          entity.profileId !== qualityProfile
        ) {
          qualityProfile = entity.profileId;
          logger.info(
            `Request has an override quality profile ID: ${qualityProfile}`,
            {
              label: 'Media Request',
              requestId: entity.id,
              mediaId: entity.media.id,
            }
          );
        }

        if (isAnime && sonarrSettings.activeAnimeProfileId !== undefined) {
          qualityProfile = await this.resolveAnimeQualityProfile(
            entity,
            sonarrSettings,
            sonarr,
            qualityProfile
          );
        }

        if (
          entity.languageProfileId !== null &&
          entity.languageProfileId !== undefined &&
          entity.languageProfileId !== languageProfile
        ) {
          languageProfile = entity.languageProfileId;
          logger.info(
            `Request has an override language profile ID: ${languageProfile}`,
            {
              label: 'Media Request',
              requestId: entity.id,
              mediaId: entity.media.id,
            }
          );
        }

        if (entity.tags && !isEqual(entity.tags, tags)) {
          tags = entity.tags;
          logger.info(`Request has override tags`, {
            label: 'Media Request',
            requestId: entity.id,
            mediaId: entity.media.id,
            tagIds: tags,
          });
        }

        if (sonarrSettings.tagRequests) {
          const tagLabel = `${entity.requestedBy.id}-${sanitizeDisplayName(
            entity.requestedBy.displayName
          )}`;
          const result = await resolveRequesterTag(
            sonarr,
            tags,
            entity.requestedBy.id,
            tagLabel
          );
          tags = result.tags;

          if (result.failureStage) {
            logger.warn(
              'Unable to apply requester tag; continuing without it.',
              {
                label: 'Media Request',
                requestId: entity.id,
                mediaId: entity.media.id,
                userId: entity.requestedBy.id,
                serviceType: 'sonarr',
                serverId: sonarrSettings.id,
                tagOperation: result.failureStage,
              }
            );
          } else if (result.created) {
            logger.info('Requester has no active tag. Created a new tag.', {
              label: 'Media Request',
              requestId: entity.id,
              mediaId: entity.media.id,
              userId: entity.requestedBy.id,
              newTag: tagLabel,
            });
          }
        }

        const sonarrSeriesOptions: AddSeriesOptions = {
          profileId: qualityProfile,
          require4k: entity.is4k,
          languageProfileId: languageProfile,
          metadataLanguageId: entity.metadataLanguageId ?? undefined,
          defaults: {
            defaultMetadataLanguageId: sonarrSettings.defaultMetadataLanguageId,
            defaultSeasonType: sonarrSettings.defaultSeasonType ?? 'official',
          },
          seasonType: entity.sonarrSeasonType ?? undefined,
          rootFolderPath: rootFolder,
          title: series.name,
          tvdbid: tvdbId,
          seasons: entity.seasons
            .filter(isOutstandingSeasonRequest)
            .map((season) =>
              externalSeasonNumberFor(season.seasonNumber, seasonNumberMappings)
            ),
          episodeSelections: entity.seasons
            .filter(isOutstandingSeasonRequest)
            .some((season) => season.episodeNumbers != null)
            ? entity.seasons
                .filter(isOutstandingSeasonRequest)
                .map((season) => ({
                  seasonNumber: externalSeasonNumberFor(
                    season.seasonNumber,
                    seasonNumberMappings
                  ),
                  ...(season.episodeNumbers
                    ? { episodeNumbers: season.episodeNumbers }
                    : {}),
                }))
            : undefined,
          seasonFolder: sonarrSettings.enableSeasonFolders,
          seriesType,
          tags,
          monitored: true,
          ...resolveFutureSeasonMonitoring(
            entity.monitorFutureSeasons,
            (entity.watchAheadEpisodeCount ?? 0) > 0 ||
              entity.seasons
                .filter(isOutstandingSeasonRequest)
                .some((season) => season.episodeNumbers != null) ||
              isTvSeasonWatchGateEnabledForUser(entity.requestedBy),
            resolveSonarrMonitorNewItems(
              sonarrSettings.monitorNewItems,
              entity.seasons
                .filter(isOutstandingSeasonRequest)
                .map((season) => season.seasonNumber),
              series.seasons.map((season) => season.season_number)
            )
          ),
          searchNow: !sonarrSettings.preventSearch,
        };

        try {
          const sonarrSeries = await sonarr.addSeries(sonarrSeriesOptions);
          const freshMedia = await mediaRepository.findOne({
            where: { id: entity.media.id },
          });
          if (!freshMedia) {
            throw new Error('Media data not found');
          }
          freshMedia[
            entity.is4k ? 'externalServiceId4k' : 'externalServiceId'
          ] = sonarrSeries.id;
          freshMedia[
            entity.is4k ? 'externalServiceSlug4k' : 'externalServiceSlug'
          ] = sonarrSeries.titleSlug;
          freshMedia[entity.is4k ? 'serviceId4k' : 'serviceId'] =
            sonarrSettings.id;
          await mediaRepository.save(freshMedia);
          await saveRequestServiceTarget(entity, {
            serviceType: 'sonarr',
            format: entity.is4k ? '4k' : 'standard',
            serverId: sonarrSettings.id,
            profileId: qualityProfile,
            languageProfileId: languageProfile,
            rootFolder,
            tags,
            externalServiceId: sonarrSeries.id,
            externalServiceSlug: sonarrSeries.titleSlug,
            status:
              freshMedia[entity.is4k ? 'status4k' : 'status'] ??
              MediaStatus.PROCESSING,
          });
        } finally {
          sonarr.clearCache({
            tvdbId,
            externalId: entity.is4k
              ? media.externalServiceId4k
              : media.externalServiceId,
            title: series.name,
          });
        }
        logger.info('Sent request to Sonarr', {
          label: 'Media Request',
          requestId: entity.id,
          mediaId: entity.media.id,
        });
        return true;
      } catch (e) {
        if (e instanceof SonarrEpisodeSelectionPendingError) {
          logger.info(
            'Waiting for Sonarr to finish importing the selected episodes before dispatching the request.',
            {
              label: 'Media Request',
              requestId: entity.id,
              mediaId: entity.media.id,
              seriesId: e.seriesId,
            }
          );
          return {
            delivered: false,
            retryAfterMs: REQUEST_DISPATCH_IMPORT_POLL_INTERVAL_MS,
            retryMode: 'poll',
          };
        }
        if (isRetryableRequestDispatchError(e)) {
          const details = getHttpErrorDetails(e);
          logger.warn(
            'Temporary Sonarr dispatch failure; keeping the approved request in the automatic retry queue.',
            {
              label: 'Media Request',
              requestId: entity.id,
              mediaId: entity.media.id,
              serviceType: 'sonarr',
              ...(details.errorCode ? { errorCode: details.errorCode } : {}),
              ...(details.status ? { httpStatus: details.status } : {}),
            }
          );
          // Sonarr reconciles an existing series by TVDB ID before creating one,
          // so a retry can recover a request accepted before its response was lost.
          const retryAfterMs = getRetryAfterMs(e);
          return {
            delivered: false,
            ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
          };
        }

        const requestRepository = getRepository(MediaRequest);
        const mediaRepository = getRepository(Media);
        const media = await mediaRepository.findOne({
          where: { id: entity.media.id },
        });

        if (media) {
          const failureReason =
            e instanceof ClassifiedMediaRequestError
              ? e.failureReason
              : MediaRequestFailureReason.DISPATCH_FAILED;
          const partialSeries =
            e instanceof SonarrMissingSeasonsError ? e.series : undefined;
          let serviceTargets: MediaRequestServiceTarget[] | undefined;
          if (partialSeries?.id && selectedSonarrServerId !== undefined) {
            const format = entity.is4k ? '4k' : 'standard';
            const target: MediaRequestServiceTarget = {
              serviceType: 'sonarr',
              format,
              serverId: selectedSonarrServerId,
              externalServiceId: partialSeries.id,
              externalServiceSlug: partialSeries.titleSlug,
              status:
                media[entity.is4k ? 'status4k' : 'status'] ??
                MediaStatus.PROCESSING,
            };
            const targetIndex = (entity.serviceTargets ?? []).findIndex(
              (existingTarget) =>
                existingTarget.serviceType === target.serviceType &&
                existingTarget.format === target.format &&
                existingTarget.serverId === target.serverId
            );
            const currentTargets = entity.serviceTargets ?? [];
            serviceTargets =
              targetIndex < 0
                ? [...currentTargets, target]
                : currentTargets.map((currentTarget, index) =>
                    index === targetIndex
                      ? { ...currentTarget, ...target }
                      : currentTarget
                  );
          }
          const updateResult = await requestRepository.update(
            { id: entity.id, status: MediaRequestStatus.APPROVED },
            {
              status: MediaRequestStatus.FAILED,
              failureReason,
              ...(serviceTargets ? { serviceTargets } : {}),
            }
          );

          // A library scan can complete the request while Sonarr is in flight.
          // Update only the parent row so a stale entity cannot cascade old
          // season states back over the scan's completed season updates.
          if (!updateResult.affected) {
            return true;
          }

          entity.status = MediaRequestStatus.FAILED;
          entity.failureReason = failureReason;
          if (serviceTargets) {
            entity.serviceTargets = serviceTargets;
            try {
              await mediaRepository.update(
                { id: media.id },
                entity.is4k
                  ? {
                      externalServiceId4k: partialSeries!.id,
                      externalServiceSlug4k: partialSeries!.titleSlug,
                      serviceId4k: selectedSonarrServerId,
                    }
                  : {
                      externalServiceId: partialSeries!.id,
                      externalServiceSlug: partialSeries!.titleSlug,
                      serviceId: selectedSonarrServerId,
                    }
              );
            } catch (linkError) {
              logger.error('Failed to save the partial Sonarr series link', {
                label: 'Media Request',
                requestId: entity.id,
                errorMessage:
                  linkError instanceof Error
                    ? linkError.message
                    : String(linkError),
              });
            }
          }

          logger.warn(
            'Failed to send series request to Sonarr due to connection or configuration error, marking status as FAILED',
            {
              label: 'Media Request',
              requestId: entity.id,
              mediaId: entity.media.id,
              errorMessage: e.message,
            }
          );

          await MediaRequest.sendNotification(
            entity,
            media,
            Notification.MEDIA_FAILED
          );
        }
        return true;
      }
    }
    return true;
  }

  public async sendToLidarr(entity: MediaRequest): Promise<boolean> {
    if (
      entity.status !== MediaRequestStatus.APPROVED ||
      entity.type !== MediaType.MUSIC
    ) {
      return true;
    }

    try {
      const mediaRepository = getRepository(Media);
      const settings = getExternalRuntimeConfig();

      let lidarrSettings = settings.lidarr.find((lidarr) => lidarr.isDefault);

      if (
        entity.serverId !== null &&
        entity.serverId >= 0 &&
        lidarrSettings?.id !== entity.serverId
      ) {
        lidarrSettings = settings.lidarr.find(
          (lidarr) => lidarr.id === entity.serverId
        );
      }

      if (!lidarrSettings) {
        logger.warn('There is no default Lidarr server configured.', {
          label: 'Media Request',
          requestId: entity.id,
          mediaId: entity.media.id,
        });
        return false;
      }

      const media = await mediaRepository.findOne({
        where: { id: entity.media.id },
      });

      if (!media?.mbId) {
        logger.error('Music media data not found or missing mbId', {
          label: 'Media Request',
          requestId: entity.id,
          mediaId: entity.media.id,
        });
        return false;
      }

      const existingTarget = entity.serviceTargets?.find(
        (target) =>
          target.serviceType === 'lidarr' &&
          target.format === 'music' &&
          target.serverId === lidarrSettings.id
      );
      if (
        existingTarget?.status === MediaStatus.AVAILABLE ||
        (media.status === MediaStatus.AVAILABLE &&
          media.serviceId === lidarrSettings.id)
      ) {
        logger.warn('Music already exists, marking request as COMPLETED', {
          label: 'Media Request',
          requestId: entity.id,
          mediaId: entity.media.id,
        });

        const requestRepository = getRepository(MediaRequest);
        entity.status = MediaRequestStatus.COMPLETED;
        await requestRepository.save(entity);
        return true;
      }

      const lidarr = new LidarrAPI({
        apiKey: lidarrSettings.apiKey,
        url: LidarrAPI.buildUrl(lidarrSettings, '/api/v1'),
      });

      const mediaMbId = normalizeMusicBrainzId(media.mbId);
      const searchResults = await lidarr.searchAlbumByMusicBrainzId(mediaMbId);

      if (!searchResults?.length) {
        throw new Error('Album not found in Lidarr search');
      }

      const albumInfo = searchResults[0].album;
      const rootFolder = entity.rootFolder || lidarrSettings.activeDirectory;
      const qualityProfile = entity.profileId ?? lidarrSettings.activeProfileId;
      const metadataProfile =
        entity.metadataProfileId ?? lidarrSettings.activeMetadataProfileId ?? 1;
      const tags = entity.tags
        ? [...entity.tags]
        : [...(lidarrSettings.tags ?? [])];

      if (lidarrSettings.tagRequests) {
        let userTag = (await lidarr.getTags()).find((tag) =>
          tag.label.startsWith(`${entity.requestedBy.id} - `)
        );

        if (!userTag) {
          userTag = await lidarr.createTag({
            label: `${entity.requestedBy.id} - ${entity.requestedBy.displayName}`,
          });
        }

        if (userTag.id && !tags.includes(userTag.id)) {
          tags.push(userTag.id);
        }
      }

      const artistPath = `${rootFolder}/${albumInfo.artist.artistName}`;
      const wantedRelease = entity.variantKey?.trim().toLowerCase();
      const chosenRelease = wantedRelease
        ? albumInfo.releases?.find(
            (release) =>
              normalizeMusicBrainzId(release.foreignReleaseId).toLowerCase() ===
              wantedRelease
          )
        : undefined;
      if (wantedRelease && !chosenRelease) {
        logger.warn(
          'The chosen album release is not in Lidarr metadata; any release will be accepted',
          {
            label: 'Media Request',
            requestId: entity.id,
            release: wantedRelease,
          }
        );
      }
      const addAlbumPayload: LidarrAlbumOptions = {
        title: albumInfo.title,
        disambiguation: albumInfo.disambiguation || '',
        overview: albumInfo.overview,
        artistId: albumInfo.artist.id,
        foreignAlbumId: albumInfo.foreignAlbumId,
        monitored: true,
        // A chosen release (standard, deluxe, a remaster) pins that exact
        // release in Lidarr; otherwise any release is acceptable.
        anyReleaseOk: !chosenRelease,
        profileId: qualityProfile,
        duration: albumInfo.duration || 0,
        albumType: albumInfo.albumType,
        secondaryTypes: [],
        mediumCount: albumInfo.mediumCount || 0,
        ratings: albumInfo.ratings,
        releaseDate: albumInfo.releaseDate,
        releases: chosenRelease
          ? (albumInfo.releases ?? []).map((release) => ({
              ...release,
              monitored: release === chosenRelease,
            }))
          : [],
        genres: albumInfo.genres,
        media: [],
        artist: {
          status: albumInfo.artist.status,
          ended: albumInfo.artist.ended,
          artistName: albumInfo.artist.artistName,
          foreignArtistId: albumInfo.artist.foreignArtistId,
          tadbId: albumInfo.artist.tadbId || 0,
          discogsId: albumInfo.artist.discogsId || 0,
          overview: albumInfo.artist.overview,
          artistType: albumInfo.artist.artistType,
          disambiguation: albumInfo.artist.disambiguation,
          links: albumInfo.artist.links || [],
          images: albumInfo.artist.images || [],
          path: artistPath,
          qualityProfileId: qualityProfile,
          metadataProfileId: metadataProfile,
          monitored: true,
          monitorNewItems: 'none',
          rootFolderPath: rootFolder,
          genres: albumInfo.artist.genres || [],
          cleanName: albumInfo.artist.cleanName,
          sortName: albumInfo.artist.sortName,
          tags,
          added: albumInfo.artist.added || new Date().toISOString(),
          ratings: albumInfo.artist.ratings,
          id: albumInfo.artist.id,
        },
        images: albumInfo.images || [],
        links: albumInfo.links || [],
        addOptions: {
          searchForNewAlbum: true,
        },
      };

      const result = await lidarr.addAlbum(addAlbumPayload);

      media.externalServiceId = result.id;
      media.externalServiceSlug = result.titleSlug;
      media.serviceId = lidarrSettings.id;
      const observedStatus = getLidarrAlbumMediaStatus(result);
      media.status =
        observedStatus === MediaStatus.UNKNOWN
          ? MediaStatus.PROCESSING
          : observedStatus;
      await mediaRepository.save(media);
      await saveRequestServiceTarget(entity, {
        serviceType: 'lidarr',
        format: 'music',
        serverId: lidarrSettings.id,
        profileId: qualityProfile,
        metadataProfileId: metadataProfile,
        rootFolder,
        tags,
        externalServiceId: result.id,
        externalServiceSlug: result.titleSlug,
        status: media.status,
      });

      logger.info('Sent request to Lidarr', {
        label: 'Media Request',
        requestId: entity.id,
        mediaId: entity.media.id,
      });
      return true;
    } catch (e) {
      const requestRepository = getRepository(MediaRequest);
      const mediaRepository = getRepository(Media);
      const media = await mediaRepository.findOne({
        where: { id: entity.media.id },
      });

      entity.status = MediaRequestStatus.FAILED;
      await requestRepository.save(entity);

      logger.warn('Something went wrong sending album request to Lidarr', {
        label: 'Media Request',
        requestId: entity.id,
        mediaId: entity.media.id,
        errorMessage: e instanceof Error ? e.message : String(e),
      });

      if (media) {
        await MediaRequest.sendNotification(
          entity,
          media,
          Notification.MEDIA_FAILED
        );
      }
      return true;
    }
  }

  public async sendToAurral(entity: MediaRequest): Promise<number | undefined> {
    if (entity.type !== MediaType.MUSIC) {
      return;
    }

    if (
      entity.status !== MediaRequestStatus.APPROVED &&
      entity.status !== MediaRequestStatus.FAILED
    ) {
      return;
    }

    const activeDispatch = activeAurralDispatches.get(entity.id);
    if (activeDispatch) {
      return activeDispatch;
    }

    const dispatch = this.dispatchAurralRequest(entity);
    const trackedDispatch = dispatch.finally(() => {
      if (activeAurralDispatches.get(entity.id) === trackedDispatch) {
        activeAurralDispatches.delete(entity.id);
      }
    });
    activeAurralDispatches.set(entity.id, trackedDispatch);

    return trackedDispatch;
  }

  private async dispatchAurralRequest(
    entity: MediaRequest
  ): Promise<number | undefined> {
    try {
      const mediaRepository = getRepository(Media);
      const requestRepository = getRepository(MediaRequest);
      const settings = getExternalRuntimeConfig();
      const selection = getRequestDispatchServiceSelection(entity);
      const aurralSettings =
        settings.aurral.find(({ id }) => id === selection.serviceIds[0]) ??
        settings.aurral.find(({ isDefault }) => isDefault) ??
        settings.aurral[0];

      if (!aurralSettings) {
        throw new Error('No default Aurral server configured.');
      }

      const media = await mediaRepository.findOne({
        where: { id: entity.media.id },
        relations: { searchMetadata: true },
      });

      if (!media?.mbId) {
        throw new Error('Music media data not found or missing mbId');
      }

      const existingTarget = entity.serviceTargets?.find(
        (target) =>
          target.serviceType === 'aurral' &&
          target.format === 'music' &&
          target.serverId === aurralSettings.id
      );
      if (
        existingTarget?.status === MediaStatus.AVAILABLE ||
        (media.status === MediaStatus.AVAILABLE &&
          media.serviceId === aurralSettings.id &&
          media.musicServiceType === 'aurral')
      ) {
        logger.warn(
          'Music already exists in Aurral, marking request as COMPLETED',
          {
            label: 'Media Request',
            requestId: entity.id,
            mediaId: entity.media.id,
          }
        );

        entity.status = MediaRequestStatus.COMPLETED;
        await requestRepository.save(entity);
        return;
      }

      const mediaMbId = normalizeMusicBrainzId(media.mbId);
      const listenbrainz = new ListenBrainzAPI();
      const musicbrainz = new MusicBrainz();

      let albumName = '';
      let artistName = '';
      let artistMbid = '';
      let releaseMbid = entity.variantKey?.trim() || undefined;

      try {
        const lbAlbum = await listenbrainz.getAlbum(mediaMbId);
        const primaryArtist =
          lbAlbum.release_group_metadata?.artist?.artists?.[0];
        albumName = lbAlbum.release_group_metadata?.release_group?.name ?? '';
        artistName =
          primaryArtist?.name ??
          lbAlbum.release_group_metadata?.artist?.name ??
          '';
        artistMbid = primaryArtist?.artist_mbid
          ? normalizeMusicBrainzId(primaryArtist.artist_mbid)
          : '';
        if (!releaseMbid) {
          releaseMbid =
            lbAlbum.recordings_release_mbid ||
            lbAlbum.release_group_metadata?.release?.caa_release_mbid ||
            undefined;
        }
      } catch {
        // Fallback to MusicBrainz below.
      }

      if (!albumName || !artistName || !artistMbid) {
        const rg = await musicbrainz.getReleaseGroupDetails({
          releaseGroupId: mediaMbId,
        });
        const primaryCredit = rg['artist-credit']?.[0];
        albumName = albumName || rg.title || '';
        artistName =
          artistName ||
          primaryCredit?.name ||
          primaryCredit?.artist?.name ||
          '';
        artistMbid =
          artistMbid ||
          (primaryCredit?.artist?.id
            ? normalizeMusicBrainzId(primaryCredit.artist.id)
            : '');
        if (!releaseMbid) {
          releaseMbid = rg.releases?.[0]?.id;
        }
      }

      if (!albumName) {
        albumName = media.searchMetadata?.title ?? '';
      }
      if (!artistName) {
        artistName = media.searchMetadata?.artist ?? '';
      }
      if (!albumName || !artistName || !artistMbid) {
        throw new Error(
          `Missing album/artist metadata to send music request ${mediaMbId} to Aurral.`
        );
      }

      const aurral = new AurralAPI({
        apiKey: aurralSettings.apiKey,
        url: AurralAPI.buildUrl(aurralSettings),
      });

      const result = await aurral.requestAlbum({
        albumMbid: mediaMbId,
        albumName,
        artistMbid,
        artistName,
        ...(releaseMbid ? { releaseMbid } : {}),
      });

      // The status poll records the same value for the same album state
      // (one shared rule): if the two disagreed each would keep rewriting the
      // other's value, and every rewrite sent the album again.
      const nextStatus = resolveAurralRequestTargetStatus(
        { status: result.status },
        media.status
      );

      media.externalServiceId = result.album.id;
      media.externalServiceSlug = mediaMbId;
      media.serviceId = aurralSettings.id;
      media.musicServiceType = 'aurral';
      media.status = nextStatus;
      if (nextStatus === MediaStatus.AVAILABLE) {
        media.availableMusicServiceIds = [
          ...new Set([
            ...(media.availableMusicServiceIds ?? []),
            aurralSettings.id,
          ]),
        ];
      }
      await mediaRepository.save(media);

      await saveRequestServiceTarget(entity, {
        serviceType: 'aurral',
        format: 'music',
        serverId: aurralSettings.id,
        profileId: null,
        metadataProfileId: null,
        rootFolder: null,
        tags: null,
        externalServiceId: result.album.id,
        externalServiceSlug: mediaMbId,
        status: nextStatus,
      });

      if (nextStatus === MediaStatus.AVAILABLE) {
        entity.status = MediaRequestStatus.COMPLETED;
      } else {
        entity.status = MediaRequestStatus.APPROVED;
        entity.failureReason = null;
      }
      await requestRepository.save(entity);

      logger.info('Sent request to Aurral', {
        label: 'Media Request',
        requestId: entity.id,
        mediaId: entity.media.id,
        aurralAlbumId: result.album.id,
      });
      return;
    } catch (e) {
      if (isTransientExternalError(e)) {
        const providerRetryDelay = getRetryAfterMs(e);
        return providerRetryDelay === undefined
          ? 0
          : clampReadarrProviderRetryDelay(providerRetryDelay);
      }

      const wasAlreadyFailed = entity.status === MediaRequestStatus.FAILED;
      const requestRepository = getRepository(MediaRequest);
      const mediaRepository = getRepository(Media);
      const media = await mediaRepository.findOne({
        where: { id: entity.media.id },
      });

      if (!wasAlreadyFailed) {
        entity.status = MediaRequestStatus.FAILED;
        // say why, like the other services do, instead of a bare "Failed"
        entity.failureReason = MediaRequestFailureReason.DISPATCH_FAILED;
        await requestRepository.save(entity);
      }

      logger.warn(
        'Something went wrong sending album request to Aurral; retaining the failed request in the durable dispatch queue.',
        {
          label: 'Media Request',
          requestId: entity.id,
          mediaId: entity.media.id,
          retryAfterMs: READARR_FAILED_RETRY_DELAY_MS,
          errorMessage: e instanceof Error ? e.message : String(e),
        }
      );

      if (media && !wasAlreadyFailed) {
        await MediaRequest.sendNotification(
          entity,
          media,
          Notification.MEDIA_FAILED
        );
      }

      return READARR_FAILED_RETRY_DELAY_MS;
    }
  }

  public async sendToDroppedNeedle(
    entity: MediaRequest
  ): Promise<number | undefined> {
    if (entity.type !== MediaType.MUSIC) {
      return;
    }

    if (
      entity.status !== MediaRequestStatus.APPROVED &&
      entity.status !== MediaRequestStatus.FAILED
    ) {
      return;
    }

    try {
      const mediaRepository = getRepository(Media);
      const requestRepository = getRepository(MediaRequest);
      const settings = getExternalRuntimeConfig();
      const selection = getRequestDispatchServiceSelection(entity);
      const dnSettings =
        selection.serviceType === 'droppedneedle'
          ? settings.droppedneedle.find(
              ({ id }) => id === selection.serviceIds[0]
            )
          : undefined;
      if (!dnSettings) {
        throw new Error('No default DroppedNeedle server configured.');
      }

      const media = await mediaRepository.findOne({
        where: { id: entity.media.id },
        relations: { searchMetadata: true },
      });

      if (!media?.mbId) {
        throw new Error('Music media data not found or missing mbId');
      }

      const existingTarget = entity.serviceTargets?.find(
        (target) =>
          target.serviceType === 'droppedneedle' &&
          target.format === 'music' &&
          target.serverId === dnSettings.id
      );
      if (
        existingTarget?.status === MediaStatus.AVAILABLE ||
        (media.status === MediaStatus.AVAILABLE &&
          media.serviceId === dnSettings.id &&
          media.musicServiceType === 'droppedneedle')
      ) {
        entity.status = MediaRequestStatus.COMPLETED;
        await requestRepository.save(entity);
        return;
      }

      const mediaMbId = normalizeMusicBrainzId(media.mbId);
      const listenbrainz = new ListenBrainzAPI();
      const musicbrainz = new MusicBrainz();

      let albumName = '';
      let artistName = '';
      let artistMbid = '';
      let releaseMbid = entity.variantKey?.trim() || undefined;

      try {
        const lbAlbum = await listenbrainz.getAlbum(mediaMbId);
        const primaryArtist =
          lbAlbum.release_group_metadata?.artist?.artists?.[0];
        albumName = lbAlbum.release_group_metadata?.release_group?.name ?? '';
        artistName =
          primaryArtist?.name ??
          lbAlbum.release_group_metadata?.artist?.name ??
          '';
        artistMbid = primaryArtist?.artist_mbid
          ? normalizeMusicBrainzId(primaryArtist.artist_mbid)
          : '';
        if (!releaseMbid) {
          releaseMbid =
            lbAlbum.recordings_release_mbid ||
            lbAlbum.release_group_metadata?.release?.caa_release_mbid ||
            undefined;
        }
      } catch {
        // Fallback to MusicBrainz below.
      }

      if (!albumName || !artistName || !artistMbid) {
        const rg = await musicbrainz.getReleaseGroupDetails({
          releaseGroupId: mediaMbId,
        });
        const primaryCredit = rg['artist-credit']?.[0];
        albumName = albumName || rg.title || '';
        artistName =
          artistName ||
          primaryCredit?.name ||
          primaryCredit?.artist?.name ||
          '';
        artistMbid =
          artistMbid ||
          (primaryCredit?.artist?.id
            ? normalizeMusicBrainzId(primaryCredit.artist.id)
            : '');
        if (!releaseMbid) {
          releaseMbid = rg.releases?.[0]?.id;
        }
      }

      if (!albumName) {
        albumName = media.searchMetadata?.title ?? '';
      }
      if (!artistName) {
        artistName = media.searchMetadata?.artist ?? '';
      }

      const client = new DroppedNeedleAPI({
        apiKey: dnSettings.apiKey,
        url: DroppedNeedleAPI.buildUrl(dnSettings),
      });

      const result = await client.requestAlbum({
        albumMbid: mediaMbId,
        ...(albumName ? { albumName } : {}),
        ...(artistName ? { artistName } : {}),
        ...(artistMbid ? { artistMbid } : {}),
        ...(releaseMbid ? { releaseMbid } : {}),
      });

      const nextStatus = result.alreadyOwned
        ? MediaStatus.AVAILABLE
        : MediaStatus.PROCESSING;

      media.externalServiceSlug = mediaMbId;
      media.serviceId = dnSettings.id;
      media.musicServiceType = 'droppedneedle';
      media.status = nextStatus;
      if (nextStatus === MediaStatus.AVAILABLE) {
        media.availableMusicServiceIds = [
          ...new Set([
            ...(media.availableMusicServiceIds ?? []),
            dnSettings.id,
          ]),
        ];
      }
      await mediaRepository.save(media);

      await saveRequestServiceTarget(entity, {
        serviceType: 'droppedneedle',
        format: 'music',
        serverId: dnSettings.id,
        profileId: null,
        metadataProfileId: null,
        rootFolder: null,
        tags: null,
        externalServiceId: null,
        externalServiceSlug: mediaMbId,
        status: nextStatus,
      });

      if (nextStatus === MediaStatus.AVAILABLE) {
        entity.status = MediaRequestStatus.COMPLETED;
      } else {
        entity.status = MediaRequestStatus.APPROVED;
        entity.failureReason = null;
      }
      await requestRepository.save(entity);

      logger.info('Sent request to DroppedNeedle', {
        label: 'Media Request',
        requestId: entity.id,
        mediaId: entity.media.id,
        droppedNeedleTaskId: result.taskId,
        status: result.status,
      });
      return;
    } catch (e) {
      if (isTransientExternalError(e)) {
        const providerRetryDelay = getRetryAfterMs(e);
        return providerRetryDelay === undefined
          ? 0
          : clampReadarrProviderRetryDelay(providerRetryDelay);
      }

      const wasAlreadyFailed = entity.status === MediaRequestStatus.FAILED;
      const requestRepository = getRepository(MediaRequest);
      const mediaRepository = getRepository(Media);
      const media = await mediaRepository.findOne({
        where: { id: entity.media.id },
      });

      if (!wasAlreadyFailed) {
        entity.status = MediaRequestStatus.FAILED;
        entity.failureReason = MediaRequestFailureReason.DISPATCH_FAILED;
        await requestRepository.save(entity);
      }

      logger.warn(
        'Something went wrong sending album request to DroppedNeedle; retaining the failed request in the durable dispatch queue.',
        {
          label: 'Media Request',
          requestId: entity.id,
          mediaId: entity.media.id,
          retryAfterMs: READARR_FAILED_RETRY_DELAY_MS,
          errorMessage: e instanceof Error ? e.message : String(e),
        }
      );

      if (media && !wasAlreadyFailed) {
        await MediaRequest.sendNotification(
          entity,
          media,
          Notification.MEDIA_FAILED
        );
      }

      return READARR_FAILED_RETRY_DELAY_MS;
    }
  }

  public async sendToReadarr(
    entity: MediaRequest
  ): Promise<number | undefined> {
    if (entity.type !== MediaType.BOOK) {
      return;
    }

    if (
      entity.status !== MediaRequestStatus.APPROVED &&
      entity.status !== MediaRequestStatus.FAILED
    ) {
      return;
    }

    const activeDispatch = activeReadarrDispatches.get(entity.id);
    if (activeDispatch) {
      return activeDispatch;
    }

    const dispatch = this.dispatchReadarrRequest(entity);
    const trackedDispatch = dispatch.finally(() => {
      if (activeReadarrDispatches.get(entity.id) === trackedDispatch) {
        activeReadarrDispatches.delete(entity.id);
      }
    });
    activeReadarrDispatches.set(entity.id, trackedDispatch);

    return trackedDispatch;
  }

  private async dispatchReadarrRequest(
    entity: MediaRequest
  ): Promise<number | undefined> {
    try {
      const mediaRepository = getRepository(Media);
      const settings = getExternalRuntimeConfig();

      const media = await mediaRepository.findOne({
        where: { id: entity.media.id },
        relations: { identifiers: true, searchMetadata: true },
      });

      if (!media) {
        throw new Error('Book media data not found');
      }

      const requestedBookFormat = entity.bookFormat ?? 'ebook';
      const bookFormatAlreadyAvailable =
        requestedBookFormat !== 'both' &&
        hasAvailableBookFormat(media, requestedBookFormat);

      if (
        requestedBookFormat !== 'both' &&
        bookFormatAlreadyAvailable &&
        !isProviderBookEdition(entity.preferredEditionId)
      ) {
        logger.warn('Book already exists, marking request as COMPLETED', {
          label: 'Media Request',
          requestId: entity.id,
          mediaId: entity.media.id,
        });

        const requestRepository = getRepository(MediaRequest);
        entity.status = MediaRequestStatus.COMPLETED;
        await requestRepository.save(entity);
        return;
      }

      const openLibraryId = media.identifiers?.find(
        (identifier) =>
          identifier.provider === MediaIdentifierProvider.OPENLIBRARY
      )?.value;
      const isbn = media.identifiers?.find(
        (identifier) => identifier.provider === MediaIdentifierProvider.ISBN
      )?.value;
      const bookshelfId = media.identifiers?.find(
        (identifier) =>
          identifier.provider === MediaIdentifierProvider.BOOKSHELF
      )?.value;
      const bookshelfLookupId = bookshelfId
        ? (parseBookshelfBookId(bookshelfId)?.foreignBookId ?? bookshelfId)
        : undefined;
      const preferredEditionId = entity.preferredEditionId?.trim() || undefined;
      const preferredIsbn = normalizeValidIsbn(
        entity.preferredIsbn13 ?? undefined
      );

      if (!openLibraryId && !isbn && !bookshelfId) {
        throw new Error('Book request is missing lookup identifiers');
      }

      const normalizedOpenLibraryId = openLibraryId
        ? normalizeOpenLibraryWorkId(openLibraryId)
        : undefined;
      const openLibrary = new OpenLibraryAPI();
      const work = normalizedOpenLibraryId
        ? await openLibrary.getWork(normalizedOpenLibraryId)
        : undefined;
      let openLibraryAuthorNamePromise: Promise<string | undefined> | undefined;
      const getOpenLibraryAuthorName = (): Promise<string | undefined> => {
        if (!openLibraryAuthorNamePromise) {
          const authorKey = work?.authors?.[0]?.author?.key;
          openLibraryAuthorNamePromise = authorKey
            ? openLibrary
                .getAuthor(normalizeOpenLibraryAuthorId(authorKey))
                .then((author) => author?.name)
                .catch(() => undefined)
            : Promise.resolve(undefined);
        }
        return openLibraryAuthorNamePromise;
      };
      const lookupTerms = [
        bookshelfLookupId,
        preferredIsbn,
        preferredIsbn ? `isbn:${preferredIsbn}` : undefined,
        isbn,
        isbn ? `isbn:${isbn}` : undefined,
        work?.title,
      ].filter(
        (term, index, terms): term is string =>
          !!term && terms.indexOf(term) === index
      );

      if (!lookupTerms.length) {
        throw new Error('Book request is missing a Readarr lookup term');
      }

      const getExpandedLookupTerms = async () => {
        if (!normalizedOpenLibraryId) {
          return [];
        }

        const wikidata = new WikidataAPI();
        const [editions, author] = await Promise.all([
          openLibrary.getWorkEditions(normalizedOpenLibraryId).catch(() => ({
            size: 0,
            entries: [],
          })),
          work?.authors?.[0]?.author.key
            ? openLibrary
                .getAuthor(
                  normalizeOpenLibraryAuthorId(work.authors[0].author.key)
                )
                .catch(() => undefined)
            : Promise.resolve(undefined),
        ]);
        const wikidataTerms = work?.title
          ? await wikidata
              .getCanonicalBookTerms({
                title: work.title,
                authorName: author?.name,
              })
              .catch((error) => {
                logger.warn(
                  'Wikidata canonical book lookup failed; continuing Bookshelf lookup without translated title terms.',
                  {
                    label: 'Readarr',
                    mediaId: media.id,
                    requestId: entity.id,
                    openLibraryId: normalizedOpenLibraryId,
                    errorMessage:
                      error instanceof Error ? error.message : String(error),
                  }
                );

                return [];
              })
          : [];
        const editionIsbns = editions.entries
          .flatMap((edition) => [
            ...(edition.isbn_13 ?? []),
            ...(edition.isbn_10 ?? []),
          ])
          .map((editionIsbn) => normalizeValidIsbn(editionIsbn))
          .filter((editionIsbn): editionIsbn is string => !!editionIsbn);
        const expandedTerms = [
          work?.title && author?.name
            ? `${work.title} ${author.name}`
            : undefined,
          work?.title && author?.name
            ? `${author.name} ${work.title}`
            : undefined,
          ...wikidataTerms.flatMap((term) => [
            term.title,
            term.authorName ? `${term.title} ${term.authorName}` : undefined,
            term.authorName ? `${term.authorName} ${term.title}` : undefined,
            term.isbn13 ? `isbn:${term.isbn13}` : undefined,
            term.isbn13,
          ]),
          ...editionIsbns.flatMap((editionIsbn) => [
            `isbn:${editionIsbn}`,
            editionIsbn,
          ]),
        ];

        return expandedTerms
          .filter(
            (term, index, terms): term is string =>
              !!term &&
              !lookupTerms.includes(term) &&
              terms.indexOf(term) === index
          )
          .slice(0, READARR_MAX_EXPANDED_LOOKUP_TERMS);
      };
      const normalizedIsbn = preferredIsbn ?? normalizeValidIsbn(isbn);
      const existingIdentifierKeys = new Set(
        (media.identifiers ?? []).map(
          (identifier) => `${identifier.provider}:${identifier.value}`
        )
      );
      const getReadarrSettings = (
        serviceType: 'ebook' | 'audiobook',
        allowServerOverride: boolean
      ): ReadarrSettings | undefined => {
        const savedTarget = entity.serviceTargets?.find(
          (target) =>
            target.serviceType === 'readarr' && target.format === serviceType
        );
        if (savedTarget) {
          const savedService = settings.readarr.find(
            (readarr) => readarr.id === savedTarget.serverId
          );
          if (
            savedService &&
            !readarrServiceSupportsFormat(savedService, serviceType)
          ) {
            throw new Error(
              `Selected Bookshelf server is not configured for ${serviceType}`
            );
          }
          return savedService;
        }
        if (
          allowServerOverride &&
          entity.serverId !== null &&
          entity.serverId !== undefined &&
          entity.serverId >= 0
        ) {
          const selectedReadarrSettings = settings.readarr.find(
            (readarr) => readarr.id === entity.serverId
          );

          if (
            selectedReadarrSettings &&
            !readarrServiceSupportsFormat(selectedReadarrSettings, serviceType)
          ) {
            throw new Error(
              `Selected Bookshelf server is not configured for ${serviceType}`
            );
          }

          return selectedReadarrSettings;
        }

        return settings.readarr.find(
          (readarr) =>
            readarr.isDefault &&
            readarrServiceSupportsFormat(readarr, serviceType)
        ) ??
          settings.readarr.find((readarr) =>
            readarrServiceSupportsFormat(readarr, serviceType)
          );
      };
      const resolveBinderyBook = async (
        bindery: BinderyAPI
      ): Promise<{
        foreignBookId: string;
        provider?: MediaIdentifierProvider;
        book?: BinderyBook;
      }> => {
        const primaryProvider = await bindery.getPrimaryMetadataProvider();
        const provider =
          primaryProvider === 'openlibrary'
            ? MediaIdentifierProvider.OPENLIBRARY
            : primaryProvider === 'hardcover'
              ? MediaIdentifierProvider.HARDCOVER
              : primaryProvider === 'isbn'
                ? MediaIdentifierProvider.ISBN
                : undefined;
        const primaryIdentifier = provider
          ? media.identifiers?.find(
              (identifier) => identifier.provider === provider
            )
          : undefined;
        if (primaryIdentifier?.value.trim()) {
          return {
            foreignBookId:
              provider === MediaIdentifierProvider.OPENLIBRARY
                ? normalizeOpenLibraryWorkId(primaryIdentifier.value)
                : provider === MediaIdentifierProvider.ISBN
                  ? (normalizeValidIsbn(primaryIdentifier.value) ??
                    primaryIdentifier.value.trim())
                  : primaryIdentifier.value.trim(),
            provider,
          };
        }

        const isbnCandidates = [
          preferredIsbn,
          normalizeValidIsbn(isbn),
          ...(media.identifiers ?? [])
            .filter(
              (identifier) =>
                identifier.provider === MediaIdentifierProvider.ISBN
            )
            .map((identifier) => normalizeValidIsbn(identifier.value)),
        ].filter(
          (value, index, values): value is string =>
            Boolean(value) && values.indexOf(value) === index
        );
        for (const candidateIsbn of isbnCandidates) {
          const result = await bindery.lookupBookByIsbn(candidateIsbn);
          if (result?.foreignBookId) {
            return {
              foreignBookId: result.foreignBookId,
              provider,
              book: result,
            };
          }
        }

        if (
          provider === MediaIdentifierProvider.OPENLIBRARY &&
          normalizedOpenLibraryId
        ) {
          return {
            foreignBookId: normalizedOpenLibraryId,
            provider,
          };
        }

        const searchTerms = [...isbnCandidates, work?.title].filter(
          (term, index, terms): term is string =>
            !!term && terms.indexOf(term) === index
        );
        const normalizedTitle = (work?.title ?? '')
          .toLowerCase()
          .replace(/[^\p{L}\p{N}]+/gu, ' ')
          .trim();
        const resolvedAuthorName = await getOpenLibraryAuthorName();
        const normalizedAuthor = resolvedAuthorName
          ? resolvedAuthorName
              .toLowerCase()
              .replace(/[^\p{L}\p{N}]+/gu, ' ')
              .trim()
          : undefined;
        for (const term of searchTerms) {
          const results = await bindery.searchBooks(term);
          const exactIsbnMatch = results.find((result) =>
            [result.isbn, ...(result.isbns ?? [])]
              .map((value) => normalizeValidIsbn(value))
              .some((value) => value && isbnCandidates.includes(value))
          );
          if (exactIsbnMatch) {
            return {
              foreignBookId: exactIsbnMatch.foreignBookId,
              provider,
              book: exactIsbnMatch,
            };
          }

          const exactTitleMatches = results.filter((result) => {
            const resultTitle = result.title
              .toLowerCase()
              .replace(/[^\p{L}\p{N}]+/gu, ' ')
              .trim();
            if (resultTitle !== normalizedTitle) return false;
            if (!normalizedAuthor) return true;
            const author = (result.authorName ?? result.author?.name ?? '')
              .toLowerCase()
              .replace(/[^\p{L}\p{N}]+/gu, ' ')
              .trim();
            return author === normalizedAuthor;
          });
          if (exactTitleMatches.length === 1) {
            return {
              foreignBookId: exactTitleMatches[0].foreignBookId,
              provider,
              book: exactTitleMatches[0],
            };
          }
          if (exactTitleMatches.length > 1) {
            throw new Error(
              `Bindery returned multiple exact matches for “${work?.title ?? 'this book'}”.`
            );
          }
        }

        throw new Error(
          'Bindery could not resolve this book through its configured metadata provider. Check the provider setting or add a supported identifier.'
        );
      };
      const dispatchBinderyFormats = async (
        service: ReadarrSettings,
        formats: ('ebook' | 'audiobook')[]
      ): Promise<string | undefined> => {
        if (allowedBookLanguages().length)
          throw new Error(
            'Bindery cannot verify the requested edition language under the current book language policy.'
          );
        const bindery = new BinderyAPI(service);
        const status = await bindery.getSystemStatus();
        const resolved = await resolveBinderyBook(bindery);
        const binderyMediaType = formats.length === 2 ? 'both' : formats[0];
        let localBookId: number | null;
        let binderyRequestId: number | null = null;
        let state: BookRequestSearch['state'] = 'monitoring';
        let createdBook = false;
        let createdAuthor = false;

        if (bindery.supportsForUserRequests(status)) {
          const mappedUserId =
            service.binderyUserMappings?.[String(entity.requestedBy.id)];
          if (
            !Number.isSafeInteger(mappedUserId) ||
            !mappedUserId ||
            mappedUserId < 1
          ) {
            throw new Error(
              'Ask an administrator to map this SeerrNG user to a Bindery account in the Bindery service settings.'
            );
          }
          const matchedUsers = (await bindery.getUsers()).filter(
            (user) => user.id === mappedUserId
          );
          if (matchedUsers.length !== 1) {
            throw new Error(
              'The configured Bindery requester account is unavailable. Ask an administrator to update the account mapping.'
            );
          }
          const result = await bindery.createUserRequest(
            {
              foreignBookId: resolved.foreignBookId,
              mediaType: binderyMediaType,
              searchOnAdd: true,
            },
            matchedUsers[0].id
          );
          if (result.status === 'declined') {
            throw new Error(
              'Bindery declined the requester-owned book request.'
            );
          }
          localBookId = result.resultBookId ?? null;
          state = result.status === 'pending' ? 'pending' : 'monitoring';
          binderyRequestId = result.id;
        } else {
          const provider = await bindery.getPrimaryMetadataProvider();
          const foreignAuthorId =
            provider === 'openlibrary'
              ? work?.authors?.[0]?.author?.key
                ? normalizeOpenLibraryAuthorId(work.authors[0].author.key)
                : undefined
              : undefined;
          const authorName =
            provider === 'openlibrary'
              ? await getOpenLibraryAuthorName()
              : undefined;
          const result = await bindery.addBook({
            foreignBookId: resolved.foreignBookId,
            ...(foreignAuthorId ? { foreignAuthorId } : {}),
            ...(authorName ? { authorName } : {}),
            mediaType: binderyMediaType,
            searchOnAdd: true,
          });
          localBookId = result.id;
          createdBook = true;
          createdAuthor = Boolean(result.author?.foreignAuthorId);
        }

        const serviceSlug = resolved.book?.titleSlug ?? resolved.foreignBookId;
        const bookSearchRepository = getRepository(BookRequestSearch);
        for (const format of formats) {
          const existingOperation = await bookSearchRepository.findOneBy({
            requestId: entity.id,
            format,
          });
          await bookSearchRepository.save(
            new BookRequestSearch({
              ...(existingOperation ? { id: existingOperation.id } : {}),
              requestId: entity.id,
              serviceId: service.id,
              format,
              bookId: localBookId,
              providerBookId: resolved.foreignBookId,
              binderyRequestId,
              providerEditionId: preferredEditionId ?? null,
              pendingId: null,
              authorId: null,
              commandId: null,
              createdBook,
              createdAuthor,
              providerManagedSearch: false,
              state,
            })
          );

          if (format === 'audiobook') {
            media.audiobookExternalServiceId = localBookId;
            media.audiobookExternalServiceSlug = serviceSlug;
            media.audiobookServiceId = service.id;
          } else {
            media.externalServiceId = localBookId;
            media.externalServiceSlug = serviceSlug;
            media.serviceId = service.id;
          }
          await saveRequestServiceTarget(entity, {
            serviceType: 'readarr',
            format,
            serverId: service.id,
            profileId: null,
            metadataProfileId: null,
            rootFolder: null,
            tags: null,
            externalServiceId: localBookId,
            externalServiceSlug: serviceSlug,
            status:
              state === 'pending'
                ? MediaStatus.PENDING
                : MediaStatus.PROCESSING,
          });
        }
        await mediaRepository.save(media);
        return lookupTerms[0];
      };
      const dispatchBookOrbitFormats = async (
        service: ReadarrSettings,
        formats: BookOrbitFormat[]
      ): Promise<string | undefined> => {
        const metadata = await getRepository(MediaSearchMetadata).findOneBy({
          mediaId: media.id,
        });
        const title = work?.title?.trim() || metadata?.title?.trim();
        if (!title)
          throw new Error(
            'BookOrbit needs a book title. Refresh this book’s metadata and retry.'
          );
        const authorName =
          (await getOpenLibraryAuthorName()) || metadata?.author?.trim();
        const isbn13 = preferredIsbn || normalizeValidIsbn(isbn);
        if (allowedBookLanguages().length)
          throw new Error(
            'BookOrbit cannot verify the selected edition language under the current book language policy.'
          );

        const bookorbit = new BookOrbitAPI(service);
        const input = {
          title,
          authors: authorName ? [authorName] : [],
          ...(isbn13 ? { isbn13 } : {}),
          ...(normalizedOpenLibraryId
            ? {
                providerKey: 'openlibrary',
                providerId: normalizedOpenLibraryId,
              }
            : {}),
        };
        const requests =
          formats.length === 2
            ? await bookorbit.submitPair(input)
            : ({
                [formats[0]]: (
                  await bookorbit.submit({ ...input, mediaKind: formats[0] })
                ).request,
              } as Record<
                BookOrbitFormat,
                Awaited<ReturnType<BookOrbitAPI['getRequest']>>
              >);
        const repository = getRepository(BookRequestSearch);
        for (const format of formats) {
          const request = requests[format];
          if (
            !request ||
            request.mediaKind !== format ||
            request.status === 'rejected' ||
            request.status === 'cancelled' ||
            request.status === 'failed'
          )
            throw new Error(`BookOrbit declined the ${format} request.`);
          const state: BookRequestSearch['state'] =
            request.status === 'pending' ? 'pending' : 'monitoring';
          const existing = await repository.findOneBy({
            requestId: entity.id,
            format,
          });
          await repository.save(
            new BookRequestSearch({
              ...(existing ? { id: existing.id } : {}),
              requestId: entity.id,
              serviceId: service.id,
              format,
              bookorbitRequestId: request.id,
              bookId: request.matchedBookId,
              providerBookId: normalizedOpenLibraryId ?? isbn13 ?? null,
              providerEditionId: preferredEditionId ?? null,
              pendingId: null,
              authorId: null,
              commandId: null,
              createdBook: false,
              createdAuthor: false,
              providerManagedSearch: false,
              state,
            })
          );
          await saveRequestServiceTarget(entity, {
            serviceType: 'readarr',
            format,
            serverId: service.id,
            profileId: null,
            metadataProfileId: null,
            rootFolder: null,
            tags: null,
            externalServiceId: request.matchedBookId,
            externalServiceSlug: request.matchedBookId
              ? String(request.matchedBookId)
              : null,
            status:
              state === 'pending'
                ? MediaStatus.PENDING
                : MediaStatus.PROCESSING,
          });
          if (request.matchedBookId) {
            if (format === 'ebook') {
              media.serviceId = service.id;
              media.externalServiceId = request.matchedBookId;
              media.externalServiceSlug = String(request.matchedBookId);
            } else {
              media.audiobookServiceId = service.id;
              media.audiobookExternalServiceId = request.matchedBookId;
              media.audiobookExternalServiceSlug = String(
                request.matchedBookId
              );
            }
          }
        }
        await mediaRepository.update(media.id, {
          serviceId: media.serviceId,
          externalServiceId: media.externalServiceId,
          externalServiceSlug: media.externalServiceSlug,
          audiobookServiceId: media.audiobookServiceId,
          audiobookExternalServiceId: media.audiobookExternalServiceId,
          audiobookExternalServiceSlug: media.audiobookExternalServiceSlug,
        });
        return title;
      };
      const dispatchFormat = async (
        serviceType: 'ebook' | 'audiobook',
        allowServerOverride: boolean
      ): Promise<string | undefined> => {
        const readarrSettings = getReadarrSettings(
          serviceType,
          allowServerOverride
        );

        if (!readarrSettings) {
          throw new Error(
            `No default Bookshelf server configured for ${serviceType}`
          );
        }

        if (readarrSettings.backend === 'lazylibrarian') {
          if (allowedBookLanguages().length)
            throw new Error(
              'LazyLibrarian cannot verify the selected edition language under the current book language policy.'
            );
          if (preferredEditionId && !preferredIsbn)
            throw new Error(
              'LazyLibrarian needs an ISBN to verify a selected edition.'
            );
          const metadata = await getRepository(MediaSearchMetadata).findOneBy({
            mediaId: media.id,
          });
          const book = await LazyLibrarianAPI.forBooks(
            readarrSettings
          ).requestBook(
            {
              title: work?.title?.trim() || metadata?.title?.trim(),
              author:
                (await getOpenLibraryAuthorName()) || metadata?.author?.trim(),
              isbn: normalizedIsbn,
            },
            serviceType
          );
          const available = hasLazyBookFile(book[serviceType]);
          const repository = getRepository(BookRequestSearch);
          const existing = await repository.findOneBy({
            requestId: entity.id,
            format: serviceType,
          });
          await repository.save(
            new BookRequestSearch({
              id: existing?.id,
              requestId: entity.id,
              serviceId: readarrSettings.id,
              format: serviceType,
              providerBookId: book.id,
              providerEditionId: preferredEditionId ?? null,
              bookorbitRequestId: null,
              binderyRequestId: null,
              bookId: null,
              pendingId: null,
              authorId: null,
              commandId: null,
              createdBook: false,
              createdAuthor: false,
              providerManagedSearch: false,
              state: available ? 'available' : 'monitoring',
            })
          );
          await saveRequestServiceTarget(entity, {
            serviceType: 'readarr',
            format: serviceType,
            serverId: readarrSettings.id,
            profileId: null,
            metadataProfileId: null,
            rootFolder: null,
            tags: null,
            externalServiceId: null,
            externalServiceSlug: book.id,
            status: available ? MediaStatus.AVAILABLE : MediaStatus.PROCESSING,
          });
          if (serviceType === 'ebook') {
            media.serviceId = readarrSettings.id;
            media.externalServiceId = null;
            media.externalServiceSlug = book.id;
          } else {
            media.audiobookServiceId = readarrSettings.id;
            media.audiobookExternalServiceId = null;
            media.audiobookExternalServiceSlug = book.id;
          }
          if (available) {
            recordBookFileAvailability(
              media,
              serviceType,
              readarrSettings.id,
              true
            );
            media.status = MediaStatus.AVAILABLE;
          } else if (media.status !== MediaStatus.AVAILABLE)
            media.status = MediaStatus.PROCESSING;
          await mediaRepository.save(media);
          return book.title;
        }
        if (readarrSettings.backend === 'bindery') {
          return dispatchBinderyFormats(readarrSettings, [serviceType]);
        }
        if (readarrSettings.backend === 'bookorbit') {
          return dispatchBookOrbitFormats(readarrSettings, [serviceType]);
        }

        const readarr = new ReadarrAPI({
          apiKey: readarrSettings.apiKey,
          url: ReadarrAPI.buildUrl(readarrSettings, '/api/v1'),
          mediaType: serviceType,
        });
        const localEditionId = localEditionIdFrom(preferredEditionId);
        const savedTarget = entity.serviceTargets?.find(
          (target) =>
            target.serviceType === 'readarr' && target.format === serviceType
        );
        const findPreferredEdition = (
          editions?: ReadarrEdition[]
        ): ReadarrEdition | undefined =>
          (preferredEditionId
            ? editions?.find((edition) =>
                localEditionId !== undefined
                  ? edition.id === localEditionId
                  : // Chaptarr lookups qualify edition ids (hc:31923605) while the
                    // library catalog and narrator lists offer them bare (31923605).
                    sameEditionId(edition.foreignEditionId, preferredEditionId)
              )
            : undefined) ??
          (localEditionId === undefined && preferredIsbn
            ? editions?.find(
                (edition) =>
                  normalizeValidIsbn(edition.isbn13) === preferredIsbn
              )
            : undefined);
        const resolveLocalBookById = async (
          bookId: number
        ): Promise<ReadarrBookLookupResult | undefined> => {
          const localBook = await readarr.getBookIfExists(bookId);
          if (!localBook) return undefined;
          if (!findPreferredEdition(localBook.editions)) {
            localBook.editions = await readarr.getEditions(bookId);
          }
          return findPreferredEdition(localBook.editions)
            ? localBook
            : undefined;
        };
        const hydrateLocalEditions = async (
          results: ReadarrBookLookupResult[]
        ): Promise<ReadarrBookLookupResult[]> => {
          if (localEditionId === undefined) return results;
          return Promise.all(
            results.map(async (result) => {
              if (findPreferredEdition(result.editions)) return result;
              const bookId = (result as { id?: unknown }).id;
              if (
                typeof bookId === 'number' &&
                Number.isSafeInteger(bookId) &&
                bookId > 0
              ) {
                const localBook = await resolveLocalBookById(bookId);
                if (localBook) return localBook;
              }
              return result;
            })
          );
        };

        let searchResults: ReadarrBookLookupResult[] = [];
        let lookupTerm: string | undefined;

        const termsToTry = lookupTerms.filter(
          (term) => term !== bookshelfLookupId
        );
        // Plain Chaptarr can translate a Goodreads ID into a Hardcover
        // record that has lost the requested ID. Repeat the original search,
        // then require the returned work to carry the requested identity.
        const cached =
          bookshelfId && !media.searchMetadata?.title?.trim()
            ? cachedBookshelfSelection(bookshelfId, settings.readarr)
            : undefined;
        const catalogTitle =
          bookshelfLookupId && !work?.title
            ? media.searchMetadata?.title?.trim() || cached?.title
            : undefined;
        const catalogAuthor =
          media.searchMetadata?.author?.trim() || cached?.author;
        const catalogTerms = new Set<string>();
        if (catalogTitle) {
          for (const term of [
            catalogTitle,
            catalogAuthor && `${catalogTitle} ${catalogAuthor}`,
          ]) {
            if (
              term &&
              term.length <= 512 &&
              !lookupTerms.includes(term) &&
              !catalogTerms.has(term)
            ) {
              catalogTerms.add(term);
              termsToTry.push(term);
            }
          }
        }
        const titleOnlyLookup =
          !bookshelfLookupId && !preferredIsbn && !normalizeValidIsbn(isbn);
        const requestedBookAuthor = titleOnlyLookup
          ? await getOpenLibraryAuthorName()
          : undefined;
        const validateTitleLookup = (
          term: string,
          results: ReadarrBookLookupResult[]
        ) => {
          if (bookshelfLookupId && catalogTerms.has(term)) {
            return results.filter((result) =>
              readarr.matchesBookProviderIdentity(result, bookshelfLookupId)
            );
          }
          if (!titleOnlyLookup || !work?.title || /^isbn(?::|\s)/i.test(term)) {
            return results;
          }

          const normalizedTerm = term.toLocaleLowerCase();
          const normalizedAuthor = requestedBookAuthor?.toLocaleLowerCase();
          const authorLength = requestedBookAuthor?.length ?? 0;
          const expectedTitle =
            normalizedAuthor &&
            normalizedTerm.startsWith(`${normalizedAuthor} `)
              ? term.slice(authorLength).trim()
              : normalizedAuthor &&
                  normalizedTerm.endsWith(` ${normalizedAuthor}`)
                ? term.slice(0, -authorLength).trim()
                : term;

          return results.filter((result) => {
            if (
              Math.max(
                titleSimilarity(work.title, result.title),
                titleSimilarity(expectedTitle, result.title)
              ) < 0.8
            ) {
              return false;
            }
            if (!requestedBookAuthor) return true;
            const candidateAuthor = result.author?.authorName?.trim();
            return (
              !!candidateAuthor &&
              titleSimilarity(requestedBookAuthor, candidateAuthor) >= 0.8
            );
          });
        };
        let expandedLookupTermsAdded = false;
        let sawIncompleteLookupResult = false;

        if (localEditionId !== undefined) {
          const mediaServiceId =
            serviceType === 'audiobook'
              ? media.audiobookServiceId
              : media.serviceId;
          const mediaExternalId =
            serviceType === 'audiobook'
              ? media.audiobookExternalServiceId
              : media.externalServiceId;
          const linkedBookId =
            savedTarget?.serverId === readarrSettings.id
              ? savedTarget.externalServiceId
              : mediaServiceId === readarrSettings.id || mediaServiceId == null
                ? mediaExternalId
                : undefined;
          if (
            typeof linkedBookId === 'number' &&
            Number.isSafeInteger(linkedBookId) &&
            linkedBookId > 0
          ) {
            const localBook = await resolveLocalBookById(linkedBookId);
            if (localBook) {
              searchResults = [localBook];
            }
          }
        }

        if (!searchResults.length && bookshelfLookupId) {
          lookupTerm = bookshelfLookupId;
          searchResults = await lookupReadarrBookByProviderIdentityWithRetry(
            readarr,
            bookshelfLookupId,
            localEditionId !== undefined ? undefined : preferredEditionId,
            {
              recoverMissingTitle: termsToTry.length === 0,
              mediaId: media.id,
              requestId: entity.id,
              serviceType,
            }
          );
          searchResults = await hydrateBookshelfLookupResults(
            readarr,
            searchResults,
            normalizedIsbn
          );
          if (localEditionId !== undefined) {
            searchResults = await hydrateLocalEditions(searchResults);
            searchResults = searchResults.filter(
              (result) => findPreferredEdition(result.editions) !== undefined
            );
          } else {
            const addableSearchResults = searchResults.filter(
              isAddableBookshelfLookupResult
            );
            if (addableSearchResults.length) {
              searchResults = addableSearchResults;
            } else if (searchResults.length) {
              sawIncompleteLookupResult = true;
              logger.warn(
                'Bookshelf provider-ID lookup returned incomplete metadata; continuing fallback lookup.',
                {
                  label: 'Readarr',
                  mediaId: media.id,
                  requestId: entity.id,
                  serviceType,
                  lookupTerm: bookshelfLookupId,
                  resultCount: searchResults.length,
                }
              );
              searchResults = [];
            }
          }
        }

        if (!searchResults.length) {
          const localTitle =
            work?.title?.trim() ||
            media.searchMetadata?.title?.trim() ||
            catalogTitle;
          if (localTitle) {
            const localBook = await readarr.findLocalBookByTitle({
              title: localTitle,
              authorName: (await getOpenLibraryAuthorName()) || catalogAuthor,
              openLibraryWorkId: normalizedOpenLibraryId,
              isbn: preferredIsbn,
              editionId: preferredEditionId,
            });
            if (
              localBook &&
              (!catalogTitle ||
                !bookshelfLookupId ||
                readarr.matchesBookProviderIdentity(
                  localBook,
                  bookshelfLookupId
                ))
            ) {
              lookupTerm = localTitle;
              searchResults = [localBook];
              logger.info(
                'Reused an exact local Chaptarr book before remote metadata search.',
                {
                  label: 'Readarr',
                  mediaId: media.id,
                  requestId: entity.id,
                  serviceType,
                  localBookId: localBook.id,
                }
              );
            }
          }
        }

        for (
          let index = 0;
          !searchResults.length && index < termsToTry.length;
          index++
        ) {
          const term = termsToTry[index];
          lookupTerm = term;
          searchResults = await lookupReadarrBookWithRetry(readarr, term, {
            mediaId: media.id,
            requestId: entity.id,
            serviceType,
          });
          searchResults = await hydrateBookshelfLookupResults(
            readarr,
            searchResults,
            normalizedIsbn
          );
          searchResults = validateTitleLookup(term, searchResults);

          if (localEditionId !== undefined) {
            searchResults = await hydrateLocalEditions(searchResults);
            const localMatches = searchResults.filter(
              (result) => findPreferredEdition(result.editions) !== undefined
            );
            if (localMatches.length) {
              searchResults = localMatches;
              break;
            }
            searchResults = [];
          } else {
            const addableSearchResults = searchResults.filter(
              isAddableBookshelfLookupResult
            );

            if (addableSearchResults.length) {
              searchResults = addableSearchResults;
              break;
            }

            if (searchResults.length) {
              sawIncompleteLookupResult = true;
              logger.warn(
                'Bookshelf lookup returned incomplete metadata; continuing fallback lookup.',
                {
                  label: 'Readarr',
                  mediaId: media.id,
                  requestId: entity.id,
                  serviceType,
                  lookupTerm: term,
                  resultCount: searchResults.length,
                }
              );
              searchResults = [];
            }
          }

          if (index === termsToTry.length - 1 && !expandedLookupTermsAdded) {
            expandedLookupTermsAdded = true;
            const expandedTerms = await getExpandedLookupTerms();
            termsToTry.push(
              ...expandedTerms.filter((term) => !termsToTry.includes(term))
            );
            if (titleOnlyLookup && work?.title && requestedBookAuthor) {
              termsToTry.push(
                `${work.title} ${requestedBookAuthor}`,
                `${requestedBookAuthor} ${work.title}`
              );
            }
          }
        }

        if (!searchResults?.length) {
          if (normalizedOpenLibraryId) {
            logger.warn(
              'Bookshelf lookup did not return provider-backed metadata for OpenLibrary work; OpenLibrary ids cannot be used as Bookshelf foreign ids.',
              {
                label: 'Readarr',
                mediaId: media.id,
                requestId: entity.id,
                serviceType,
                openLibraryId: normalizedOpenLibraryId,
                lookupTerms: termsToTry,
              }
            );
          }

          const attempted = bookshelfLookupId
            ? [bookshelfLookupId, ...termsToTry]
            : termsToTry;
          if (sawIncompleteLookupResult) {
            throw new Error(
              `Bookshelf returned incomplete book metadata for ${attempted.length} lookup terms. The Bookshelf/Readarr metadata provider may be unavailable.`
            );
          }

          throw new Error(
            `Book not found in Bookshelf search for ${attempted.join(', ')}`
          );
        }

        const bookInfo =
          searchResults.find(
            (result) => findPreferredEdition(result.editions) !== undefined
          ) ??
          (!preferredEditionId && !preferredIsbn
            ? (searchResults.find((result) =>
                result.editions?.some(
                  (edition) =>
                    normalizeValidIsbn(edition.isbn13) === normalizedIsbn
                )
              ) ?? searchResults[0])
            : undefined);

        if (!bookInfo) {
          throw new Error(
            `Bookshelf metadata does not contain the selected edition${preferredIsbn ? ` (ISBN ${preferredIsbn})` : ''}. Choose another edition or update the Bookshelf metadata source.`
          );
        }
        const matchedPreferredEdition =
          preferredEditionId || preferredIsbn
            ? findPreferredEdition(bookInfo.editions)
            : undefined;
        if ((preferredEditionId || preferredIsbn) && !matchedPreferredEdition) {
          throw new Error(
            `Bookshelf metadata does not contain the selected edition${preferredIsbn ? ` (ISBN ${preferredIsbn})` : ''}. Choose another edition or update the Bookshelf metadata source.`
          );
        }
        if (!bookLanguageAllowed([matchedPreferredEdition?.language]))
          throw new Error(
            'The selected edition language is unknown or disallowed by the current book language policy.'
          );
        const bookEditions = matchedPreferredEdition
          ? (bookInfo.editions ?? []).map((edition) => ({
              ...edition,
              monitored: edition === matchedPreferredEdition,
            }))
          : (bookInfo.editions ?? []);
        const rootFolder =
          savedTarget?.rootFolder ||
          (allowServerOverride && entity.rootFolder
            ? entity.rootFolder
            : readarrSettings.activeDirectory);
        const qualityProfile =
          savedTarget?.profileId ??
          (allowServerOverride &&
          entity.profileId !== null &&
          entity.profileId !== undefined
            ? entity.profileId
            : readarrSettings.activeProfileId);
        const metadataProfile =
          savedTarget?.metadataProfileId ??
          (allowServerOverride &&
          entity.metadataProfileId !== null &&
          entity.metadataProfileId !== undefined
            ? entity.metadataProfileId
            : (readarrSettings.activeMetadataProfileId ?? 1));
        const tags = savedTarget?.tags
          ? [...savedTarget.tags]
          : allowServerOverride && entity.tags
            ? [...entity.tags]
            : [...(readarrSettings.tags ?? [])];

        if (readarrSettings.tagRequests) {
          const readarrTags = await readarr.getTags();
          // old tags had space around the hyphen
          let userTag = readarrTags.find((v) =>
            v.label.startsWith(entity.requestedBy.id + ' - ')
          );
          // new tags do not have spaces around the hyphen, since spaces are not allowed anymore
          if (!userTag) {
            userTag = readarrTags.find((v) =>
              v.label.startsWith(entity.requestedBy.id + '-')
            );
          }
          if (!userTag) {
            logger.info(`Requester has no active tag. Creating new`, {
              label: 'Media Request',
              requestId: entity.id,
              mediaId: entity.media.id,
              userId: entity.requestedBy.id,
              newTag:
                entity.requestedBy.id + '-' + entity.requestedBy.displayName,
            });
            userTag = await readarr.createTag({
              label:
                entity.requestedBy.id + '-' + entity.requestedBy.displayName,
            });
          }
          if (userTag.id) {
            if (!tags?.find((v) => v === userTag?.id)) {
              tags?.push(userTag.id);
            }
          } else {
            logger.warn(`Requester has no tag and failed to add one`, {
              label: 'Media Request',
              requestId: entity.id,
              mediaId: entity.media.id,
              userId: entity.requestedBy.id,
              radarrServer:
                readarrSettings.hostname + ':' + readarrSettings.port,
            });
          }
        }

        const result = await readarr.addBook({
          ...bookInfo,
          mediaType: serviceType,
          monitored: true,
          qualityProfileId: qualityProfile,
          metadataProfileId: metadataProfile,
          rootFolderPath: rootFolder,
          tags,
          author: bookInfo.author
            ? {
                ...bookInfo.author,
                rootFolderPath: rootFolder,
                qualityProfileId: qualityProfile,
                metadataProfileId: metadataProfile,
                monitored: true,
                monitorNewItems: 'none',
                addOptions: {
                  monitor: 'none',
                  searchForMissingBooks: false,
                  booksToMonitor: [bookInfo.foreignBookId],
                },
                manualAdd: true,
              }
            : bookInfo.author,
          editions: bookEditions,
          useRequestedEdition: !!(preferredEditionId || preferredIsbn),
          editionPolicy: entity.editionPolicy ?? undefined,
          addOptions: {
            // Let Bookshelf own acquisition. Seerr only checks for the file
            // through library availability tracking.
            searchForNewBook: true,
          },
        });

        const providerBookId =
          result.foreignBookId?.trim() || bookInfo.foreignBookId;
        const providerEditionId =
          bookEditions
            .find((edition) => edition.monitored)
            ?.foreignEditionId?.trim() || undefined;
        const hasLocalBookId =
          typeof result.id === 'number' &&
          Number.isSafeInteger(result.id) &&
          result.id > 0;
        const localBookId = hasLocalBookId ? (result.id as number) : null;

        if (!hasLocalBookId && !result.pending) {
          throw new Error(
            'Bookshelf returned no book ID after adding the book.'
          );
        }

        const externalServiceSlug = result.titleSlug ?? providerBookId;
        const mediaLink =
          serviceType === 'audiobook'
            ? {
                audiobookExternalServiceId: localBookId,
                audiobookExternalServiceSlug: externalServiceSlug,
                audiobookServiceId: readarrSettings.id,
              }
            : {
                externalServiceId: localBookId,
                externalServiceSlug,
                serviceId: readarrSettings.id,
              };

        const resultIsbn =
          result.editions?.find((edition) => edition.isbn13)?.isbn13 ??
          bookInfo.editions?.find((edition) => edition.isbn13)?.isbn13;
        const normalizedResultIsbn = normalizeValidIsbn(resultIsbn);
        const identifierCandidates = [
          providerBookId
            ? {
                provider: MediaIdentifierProvider.READARR,
                value: providerBookId,
              }
            : undefined,
          normalizedResultIsbn
            ? {
                provider: MediaIdentifierProvider.ISBN,
                value: normalizedResultIsbn,
              }
            : undefined,
        ].filter(
          (
            identifier
          ): identifier is {
            provider: MediaIdentifierProvider;
            value: string;
          } => !!identifier
        );
        const requestWithTarget = Object.assign(new MediaRequest(), entity);
        const identifiersToSave = await mediaRepository.manager.transaction(
          async (manager) => {
            // A details lookup can create metadata while the provider add is
            // in flight. Update only the link columns so TypeORM cannot try
            // to detach that row using the stale inverse relation.
            await manager.getRepository(Media).update(media.id, mediaLink);
            await manager.getRepository(BookRequestSearch).upsert(
              {
                requestId: entity.id,
                serviceId: readarrSettings.id,
                format: serviceType,
                bookId: localBookId,
                providerBookId,
                providerEditionId: providerEditionId ?? null,
                pendingId: result.pendingId ?? null,
                authorId: result.authorId ?? result.author?.id ?? null,
                commandId: null,
                createdBook: result.createdBook,
                createdAuthor: result.createdAuthor,
                providerManagedSearch: !result.pending,
                state: result.pending ? 'pending' : 'monitoring',
              },
              ['requestId', 'format']
            );
            await saveRequestServiceTarget(
              requestWithTarget,
              {
                serviceType: 'readarr',
                format: serviceType,
                serverId: readarrSettings.id,
                profileId: qualityProfile,
                metadataProfileId: metadataProfile,
                rootFolder,
                tags,
                externalServiceId: localBookId,
                externalServiceSlug,
                status: hasAvailableBookFormat(media, serviceType)
                  ? MediaStatus.AVAILABLE
                  : MediaStatus.PROCESSING,
              },
              manager
            );
            const existingCandidateIdentifiers = identifierCandidates.length
              ? await manager.getRepository(MediaIdentifier).find({
                  where: identifierCandidates.map((identifier) => ({
                    provider: identifier.provider,
                    value: identifier.value,
                  })),
                  relations: { media: true },
                })
              : [];
            const existingCandidateKeys = new Set(
              existingCandidateIdentifiers.map(
                (identifier) => `${identifier.provider}:${identifier.value}`
              )
            );
            const identifiersToSave = identifierCandidates.filter(
              (identifier) => {
                const key = `${identifier.provider}:${identifier.value}`;

                return (
                  !existingIdentifierKeys.has(key) &&
                  !existingCandidateKeys.has(key)
                );
              }
            );

            if (identifiersToSave.length) {
              await manager.getRepository(MediaIdentifier).insert(
                identifiersToSave.map((identifier) => ({
                  media: { id: media.id },
                  provider: identifier.provider,
                  value: identifier.value,
                  canonical: false,
                }))
              );
            }
            return identifiersToSave;
          }
        );
        entity.serviceTargets = requestWithTarget.serviceTargets;
        Object.assign(media, mediaLink);
        identifiersToSave.forEach((identifier) =>
          existingIdentifierKeys.add(
            `${identifier.provider}:${identifier.value}`
          )
        );
        await upsertMissingBookMetadata(media.id, {
          title: result.title || bookInfo.title,
          author:
            result.author?.authorName ||
            bookInfo.author?.authorName ||
            bookInfo.authorTitle,
          externalIds: providerBookId,
        });

        return lookupTerm;
      };

      const targetFormats =
        requestedBookFormat === 'both'
          ? (['ebook', 'audiobook'] as const)
          : requestedBookFormat === 'audiobook'
            ? (['audiobook'] as const)
            : (['ebook'] as const);
      let lookupTerm: string | undefined;
      const existingOperations = await getRepository(BookRequestSearch).find({
        where: { requestId: entity.id },
      });
      const formatsToDispatch = targetFormats.filter((serviceType) => {
        if (
          hasAvailableBookFormat(media, serviceType) &&
          !isProviderBookEdition(preferredEditionId)
        )
          return false;
        const destination = getReadarrSettings(
          serviceType,
          requestedBookFormat !== 'both' || serviceType === 'ebook'
        );
        return !existingOperations.some(
          (operation) =>
            operation.format === serviceType &&
            operation.serviceId === destination?.id &&
            entity.serviceTargets?.some(
              (target) =>
                target.serviceType === 'readarr' &&
                target.format === serviceType &&
                target.serverId === operation.serviceId
            ) &&
            (!isProviderBookEdition(preferredEditionId) ||
              sameEditionId(operation.providerEditionId, preferredEditionId)) &&
            operation.state !== 'failed' &&
            operation.state !== 'unavailable'
        );
      });
      const selectedTargets = formatsToDispatch.map((serviceType) => ({
        serviceType,
        server: getReadarrSettings(
          serviceType,
          requestedBookFormat !== 'both' || serviceType === 'ebook'
        ),
      }));
      const sharedBindery =
        formatsToDispatch.length === 2 &&
        selectedTargets[0].server?.backend === 'bindery' &&
        selectedTargets[1].server?.backend === 'bindery' &&
        selectedTargets[0].server.id === selectedTargets[1].server.id &&
        readarrServiceSupportsFormat(selectedTargets[0].server, 'ebook') &&
        readarrServiceSupportsFormat(selectedTargets[0].server, 'audiobook');

      if (sharedBindery) {
        lookupTerm = await dispatchBinderyFormats(
          selectedTargets[0].server!,
          formatsToDispatch
        );
      } else if (
        formatsToDispatch.length === 2 &&
        selectedTargets[0].server?.backend === 'bookorbit' &&
        selectedTargets[0].server.id === selectedTargets[1].server?.id
      ) {
        lookupTerm = await dispatchBookOrbitFormats(
          selectedTargets[0].server,
          formatsToDispatch
        );
      } else {
        for (const { serviceType } of selectedTargets) {
          lookupTerm = await dispatchFormat(
            serviceType,
            requestedBookFormat !== 'both' || serviceType === 'ebook'
          );
        }
      }

      const requestRepository = getRepository(MediaRequest);
      entity.media = await mediaRepository.findOneByOrFail({ id: media.id });
      entity.status = isBookRequestFileAvailable(entity.media, entity)
        ? MediaRequestStatus.COMPLETED
        : MediaRequestStatus.APPROVED;
      await requestRepository.save(entity);

      logger.info('Sent request to Bookshelf', {
        label: 'Media Request',
        requestId: entity.id,
        mediaId: entity.media.id,
        lookupTerm,
        bookFormat: requestedBookFormat,
      });
    } catch (e) {
      // A lookup that ran out of time is a slow provider, not a bad request:
      // keep it approved and retry on the normal short backoff, without a
      // failure notification.
      if (isTransientExternalError(e) || isBookLookupTimeout(e)) {
        return this.getReadarrDispatchRetryDelay(entity, e);
      }

      const wasAlreadyFailed = entity.status === MediaRequestStatus.FAILED;
      const requestRepository = getRepository(MediaRequest);
      const mediaRepository = getRepository(Media);
      const media = await mediaRepository.findOne({
        where: { id: entity.media.id },
      });

      if (!wasAlreadyFailed) {
        entity.status = MediaRequestStatus.FAILED;
        await requestRepository.save(entity);
      }

      logger.warn(
        'Something went wrong sending book request to Bookshelf; retaining the failed request in the durable dispatch queue.',
        {
          label: 'Media Request',
          requestId: entity.id,
          mediaId: entity.media.id,
          retryAfterMs: READARR_FAILED_RETRY_DELAY_MS,
          ...getHttpErrorDetails(e),
          ...(e instanceof QueryFailedError &&
          typeof e.driverError?.code === 'string'
            ? { errorCode: e.driverError.code }
            : {}),
        }
      );

      if (media && !wasAlreadyFailed) {
        await MediaRequest.sendNotification(
          entity,
          media,
          Notification.MEDIA_FAILED
        );
      }

      return READARR_FAILED_RETRY_DELAY_MS;
    }
  }

  public async sendToComicBackend(
    entity: MediaRequest
  ): Promise<number | undefined> {
    if (entity.type !== MediaType.COMIC) {
      return;
    }

    if (
      entity.status !== MediaRequestStatus.APPROVED &&
      entity.status !== MediaRequestStatus.FAILED
    ) {
      return;
    }

    const activeDispatch = activeComicDispatches.get(entity.id);
    if (activeDispatch) {
      return activeDispatch;
    }

    const dispatch = this.dispatchComicRequest(entity);
    const trackedDispatch = dispatch.finally(() => {
      if (activeComicDispatches.get(entity.id) === trackedDispatch) {
        activeComicDispatches.delete(entity.id);
      }
    });
    activeComicDispatches.set(entity.id, trackedDispatch);

    return trackedDispatch;
  }

  private async dispatchComicRequest(
    entity: MediaRequest
  ): Promise<number | undefined> {
    try {
      const mediaRepository = getRepository(Media);
      const settings = getExternalRuntimeConfig();

      const media = await mediaRepository.findOne({
        where: { id: entity.media.id },
        relations: { identifiers: true },
      });

      if (!media) {
        throw new Error('Comic media data not found');
      }

      const selection = getRequestDispatchServiceSelection(entity);
      const backendId = selection.serviceIds[0];
      const destinationTargets = entity.serviceTargets?.filter(
        (target) =>
          target.serviceType === selection.serviceType &&
          target.serverId === backendId
      );
      const destinationRequest = {
        serverId: backendId ?? null,
        serviceTargets: destinationTargets?.length
          ? destinationTargets
          : backendId === undefined
            ? []
            : [
                {
                  serviceType: selection.serviceType,
                  format: 'comic' as const,
                  serverId: backendId,
                  status: MediaStatus.PENDING,
                },
              ],
      };
      if (isComicRequestAvailable(media, destinationRequest)) {
        logger.warn('Comic already exists, marking request as COMPLETED', {
          label: 'Media Request',
          requestId: entity.id,
          mediaId: entity.media.id,
        });

        const requestRepository = getRepository(MediaRequest);
        entity.status = MediaRequestStatus.COMPLETED;
        await requestRepository.save(entity);
        return;
      }

      if (
        entity.status === MediaRequestStatus.APPROVED &&
        destinationTargets?.some(hasDeliveredComicTarget)
      ) {
        return;
      }
      if (
        entity.status === MediaRequestStatus.APPROVED &&
        backendId !== undefined &&
        media.serviceId === backendId &&
        (media.comicServiceType ?? 'mylar') === selection.serviceType &&
        Number.isSafeInteger(media.externalServiceId) &&
        Number(media.externalServiceId) > 0
      ) {
        await saveRequestServiceTarget(entity, {
          serviceType: selection.serviceType,
          format: 'comic',
          serverId: backendId,
          externalServiceId: media.externalServiceId,
          externalServiceSlug: media.externalServiceSlug,
          status: media.status,
        });
        return;
      }

      const comicVineId = media.identifiers?.find(
        (identifier) =>
          identifier.provider === MediaIdentifierProvider.COMICVINE
      )?.value;
      if (!comicVineId) {
        throw new Error('Comic request is missing a ComicVine identifier');
      }

      if (backendId === undefined) {
        const backendName =
          selection.serviceType === 'kapowarr'
            ? 'Kapowarr'
            : selection.serviceType === 'backissue'
              ? 'BackIssue'
              : 'Mylar';
        throw new Error(
          `No default ${backendName} server is configured for comic requests`
        );
      }

      let externalServiceId: number;
      let externalServiceSlug: string;

      if (selection.serviceType === 'kapowarr') {
        const kapowarrSettings = settings.kapowarr.find(
          ({ id }) => id === backendId
        );
        if (!kapowarrSettings) {
          throw new Error('Selected Kapowarr server no longer exists');
        }
        const rootFolderPath = entity.rootFolder ?? kapowarrSettings.rootFolder;
        if (!rootFolderPath) {
          throw new Error(
            'Selected Kapowarr server has no root folder configured'
          );
        }

        const kapowarr = new KapowarrAPI({
          url: KapowarrAPI.buildUrl(kapowarrSettings),
          apiKey: kapowarrSettings.apiKey,
        });
        const rootFolderId = await kapowarr.resolveRootFolderId(rootFolderPath);
        const volume = await kapowarr.addVolume({
          comicVineId: Number(comicVineId),
          rootFolderId,
        });
        externalServiceId = volume.id;
        externalServiceSlug = String(volume.id);
      } else if (selection.serviceType === 'mylar') {
        const mylarSettings = settings.mylar.find(({ id }) => id === backendId);
        if (!mylarSettings) {
          throw new Error('Selected Mylar server no longer exists');
        }

        const mylar = new MylarAPI({
          url: MylarAPI.buildUrl(mylarSettings),
          apiKey: mylarSettings.apiKey,
        });
        await mylar.addComic(comicVineId);
        externalServiceId = Number(comicVineId);
        externalServiceSlug = comicVineId;
      } else {
        const backissueSettings = settings.backissue.find(
          ({ id }) => id === backendId
        );
        if (!backissueSettings) {
          throw new Error('Selected BackIssue server no longer exists');
        }
        const backissue = new BackIssueAPI({
          url: BackIssueAPI.buildUrl(backissueSettings),
          apiKey: backissueSettings.apiKey,
        });
        const result = await backissue.addVolume(Number(comicVineId), {
          manga: await isMangaComicVineVolume(Number(comicVineId)),
        });
        externalServiceId = result.seriesId;
        externalServiceSlug = String(result.seriesId);
      }

      media.serviceId = backendId;
      media.externalServiceId = externalServiceId;
      media.externalServiceSlug = externalServiceSlug;
      media.comicServiceType = selection.serviceType as
        'mylar' | 'kapowarr' | 'backissue';
      media.status = MediaStatus.PROCESSING;
      await mediaRepository.save(media);
      await saveRequestServiceTarget(entity, {
        serviceType: selection.serviceType,
        format: 'comic',
        serverId: backendId,
        externalServiceId,
        externalServiceSlug,
        status: media.status,
      });

      const requestRepository = getRepository(MediaRequest);
      entity.status = MediaRequestStatus.APPROVED;
      await requestRepository.save(entity);

      logger.info('Sent request to comics service', {
        label: 'Media Request',
        requestId: entity.id,
        mediaId: entity.media.id,
        serviceType: selection.serviceType,
        comicVineId,
      });
    } catch (e) {
      if (isRetryableRequestDispatchError(e)) {
        const providerRetryDelay = getRetryAfterMs(e);
        const retryAfterMs =
          providerRetryDelay === undefined
            ? undefined
            : clampReadarrProviderRetryDelay(providerRetryDelay);

        logger.warn(
          'Comic request hit a transient error; leaving request in the durable dispatch queue.',
          {
            label: 'Media Request',
            requestId: entity.id,
            mediaId: entity.media.id,
            retryAfterMs,
            errorMessage: e instanceof Error ? e.message : String(e),
          }
        );

        return retryAfterMs;
      }

      const wasAlreadyFailed = entity.status === MediaRequestStatus.FAILED;
      const requestRepository = getRepository(MediaRequest);
      const mediaRepository = getRepository(Media);
      const media = await mediaRepository.findOne({
        where: { id: entity.media.id },
      });

      if (!wasAlreadyFailed) {
        entity.status = MediaRequestStatus.FAILED;
        await requestRepository.save(entity);
      }

      logger.warn(
        'Something went wrong sending comic request to its service; retaining the failed request in the durable dispatch queue.',
        {
          label: 'Media Request',
          requestId: entity.id,
          mediaId: entity.media.id,
          retryAfterMs: READARR_FAILED_RETRY_DELAY_MS,
          errorMessage: e instanceof Error ? e.message : String(e),
        }
      );

      if (media && !wasAlreadyFailed) {
        await MediaRequest.sendNotification(
          entity,
          media,
          Notification.MEDIA_FAILED
        );
      }

      return READARR_FAILED_RETRY_DELAY_MS;
    }
  }

  public async sendToWhisparr(entity: MediaRequest): Promise<boolean> {
    if (
      entity.type !== MediaType.ADULT ||
      (entity.status !== MediaRequestStatus.APPROVED &&
        entity.status !== MediaRequestStatus.FAILED)
    ) {
      return true;
    }

    const mediaRepository = getRepository(Media);
    const requestRepository = getRepository(MediaRequest);
    const media = await mediaRepository.findOne({
      where: { id: entity.media.id },
      relations: { identifiers: true },
    });
    if (!media) return false;

    try {
      const settings = getExternalRuntimeConfig();
      const selectedServer =
        entity.serverId !== null && entity.serverId >= 0
          ? settings.whisparr.find(({ id }) => id === entity.serverId)
          : settings.whisparr.find(({ isDefault }) => isDefault);
      if (!selectedServer) {
        throw new Error(
          entity.serverId !== null && entity.serverId >= 0
            ? 'The selected Whisparr server no longer exists.'
            : 'No default Whisparr server is configured.'
        );
      }

      const stashDbId = media.identifiers?.find(
        (identifier) => identifier.provider === MediaIdentifierProvider.STASHDB
      )?.value;
      if (!stashDbId) {
        throw new Error('Adult request is missing its StashDB scene ID.');
      }
      const api = new WhisparrAPI({
        apiKey: selectedServer.apiKey,
        url: WhisparrAPI.buildUrl(selectedServer, '/api/v3'),
      });
      const scene = await api.getSceneByStashDbId(stashDbId);
      if (!scene) {
        throw new Error(
          'Whisparr could not resolve the requested StashDB scene.'
        );
      }

      const qualityProfileId =
        entity.profileId ?? selectedServer.activeProfileId;
      const rootFolderPath =
        entity.rootFolder ?? selectedServer.activeDirectory;
      const tags = [...new Set(entity.tags ?? selectedServer.tags ?? [])];
      const addedScene = await api.addScene({
        foreignId: stashDbId,
        title: scene.title,
        year: scene.year,
        qualityProfileId,
        rootFolderPath,
        tags,
        monitored: true,
        searchNow: !selectedServer.preventSearch,
      });

      const freshMedia = await mediaRepository.findOne({
        where: { id: entity.media.id },
      });
      if (!freshMedia) throw new Error('Media data not found.');
      const serviceStatus = addedScene.hasFile
        ? MediaStatus.AVAILABLE
        : MediaStatus.PROCESSING;
      const preferredServerId =
        settings.whisparr.find(({ isDefault }) => isDefault)?.id ??
        settings.whisparr[0]?.id;
      if (selectedServer.id === preferredServerId) {
        freshMedia.mediaType = MediaType.ADULT;
        freshMedia.externalServiceId = addedScene.id;
        freshMedia.externalServiceSlug = addedScene.title;
        freshMedia.serviceId = selectedServer.id;
        freshMedia.status = serviceStatus;
        await mediaRepository.save(freshMedia);
      }
      await upsertMediaServiceStatus(getRepository(MediaServiceStatus), {
        mediaId: freshMedia.id,
        serviceType: 'whisparr',
        serverId: selectedServer.id,
        format: 'adult',
        status: serviceStatus,
        externalServiceId: addedScene.id,
        externalServiceSlug: addedScene.title,
      });
      await saveRequestServiceTarget(entity, {
        serviceType: 'whisparr',
        format: 'adult',
        serverId: selectedServer.id,
        profileId: qualityProfileId,
        rootFolder: rootFolderPath,
        tags,
        externalServiceId: addedScene.id,
        externalServiceSlug: addedScene.title,
        status: serviceStatus,
      });

      entity.failureReason = null;
      if (addedScene.hasFile) {
        entity.status = MediaRequestStatus.COMPLETED;
        await requestRepository.save(entity);
      }
      logger.info('Sent adult scene request to Whisparr', {
        label: 'Media Request',
        requestId: entity.id,
        mediaId: entity.media.id,
        serviceId: selectedServer.id,
      });
      return true;
    } catch (error) {
      entity.status = MediaRequestStatus.FAILED;
      entity.failureReason = MediaRequestFailureReason.DISPATCH_FAILED;
      await requestRepository.save(entity);
      logger.warn('Failed to send adult scene request to Whisparr', {
        label: 'Media Request',
        requestId: entity.id,
        mediaId: entity.media.id,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      await MediaRequest.sendNotification(
        entity,
        media,
        Notification.MEDIA_FAILED
      );
      return true;
    }
  }

  public async sendToMagazineBackend(
    entity: MediaRequest
  ): Promise<number | undefined> {
    if (entity.type !== MediaType.MAGAZINE) {
      return;
    }
    if (
      entity.status !== MediaRequestStatus.APPROVED &&
      entity.status !== MediaRequestStatus.FAILED
    ) {
      return;
    }

    const activeDispatch = activeMagazineDispatches.get(entity.id);
    if (activeDispatch) {
      return activeDispatch;
    }
    const dispatch = this.dispatchMagazineRequest(entity);
    const trackedDispatch = dispatch.finally(() => {
      if (activeMagazineDispatches.get(entity.id) === trackedDispatch) {
        activeMagazineDispatches.delete(entity.id);
      }
    });
    activeMagazineDispatches.set(entity.id, trackedDispatch);
    return trackedDispatch;
  }

  private async dispatchMagazineRequest(
    entity: MediaRequest
  ): Promise<number | undefined> {
    try {
      const mediaRepository = getRepository(Media);
      const requestRepository = getRepository(MediaRequest);
      const settings = getExternalRuntimeConfig();
      const media = await mediaRepository.findOne({
        where: { id: entity.media.id },
        relations: { identifiers: true },
      });
      if (!media) {
        throw new Error('Magazine media data not found.');
      }
      const titleValue =
        media.externalServiceSlug ??
        media.identifiers?.find(
          (identifier) =>
            identifier.provider === MediaIdentifierProvider.LAZYLIBRARIAN
        )?.value;
      const title = titleValue ? cleanMagazineTitle(titleValue) : '';
      if (!title) {
        throw new Error('Magazine request is missing its LazyLibrarian title.');
      }

      const selection = getRequestDispatchServiceSelection(entity);
      const serviceId = selection.serviceIds[0];
      const service = settings.lazylibrarian.find(
        (candidate) => candidate.id === serviceId
      );
      if (!service) {
        throw new Error(
          'No default LazyLibrarian server is configured for magazine requests.'
        );
      }

      const lazyLibrarian = new LazyLibrarianAPI({
        url: LazyLibrarianAPI.buildUrl(service),
        apiKey: service.apiKey,
      });
      const normalizedTitle = normalizeMagazineTitle(title);
      const trackedMagazines = await lazyLibrarian.getMagazines();
      const alreadyTracked = trackedMagazines.some(
        (magazine) => normalizeMagazineTitle(magazine.title) === normalizedTitle
      );
      if (!alreadyTracked) {
        await lazyLibrarian.addMagazine(title);
      }
      if (!service.preventSearch) {
        await lazyLibrarian.searchMagazine(title);
      }

      media.serviceId = service.id;
      media.externalServiceId = 0;
      media.externalServiceSlug = title;
      media.mediaType = MediaType.MAGAZINE;
      media.status = MediaStatus.PROCESSING;
      await mediaRepository.save(media);
      await saveRequestServiceTarget(entity, {
        serviceType: 'lazylibrarian',
        format: 'magazine',
        serverId: service.id,
        externalServiceId: 0,
        externalServiceSlug: title,
        rootFolder: null,
        status: MediaStatus.PROCESSING,
      });

      entity.status = MediaRequestStatus.COMPLETED;
      await requestRepository.save(entity);
      logger.info('Sent magazine request to LazyLibrarian', {
        label: 'Media Request',
        requestId: entity.id,
        mediaId: entity.media.id,
        serviceId: service.id,
      });
    } catch (error) {
      if (isTransientExternalError(error)) {
        const providerRetryDelay = getRetryAfterMs(error);
        return providerRetryDelay === undefined
          ? undefined
          : clampReadarrProviderRetryDelay(providerRetryDelay);
      }

      const wasAlreadyFailed = entity.status === MediaRequestStatus.FAILED;
      const requestRepository = getRepository(MediaRequest);
      const mediaRepository = getRepository(Media);
      const media = await mediaRepository.findOne({
        where: { id: entity.media.id },
      });
      if (!wasAlreadyFailed) {
        entity.status = MediaRequestStatus.FAILED;
        await requestRepository.save(entity);
      }
      logger.warn(
        'Something went wrong sending magazine request to LazyLibrarian; retaining the failed request in the durable dispatch queue.',
        {
          label: 'Media Request',
          requestId: entity.id,
          mediaId: entity.media.id,
          retryAfterMs: READARR_FAILED_RETRY_DELAY_MS,
          errorMessage: error instanceof Error ? error.message : String(error),
        }
      );
      if (media && !wasAlreadyFailed) {
        await MediaRequest.sendNotification(
          entity,
          media,
          Notification.MEDIA_FAILED
        );
      }
      return READARR_FAILED_RETRY_DELAY_MS;
    }
  }

  public async sendToSportarr(
    entity: MediaRequest
  ): Promise<number | undefined> {
    if (entity.type !== MediaType.SPORTS) return;
    if (
      entity.status !== MediaRequestStatus.APPROVED &&
      entity.status !== MediaRequestStatus.FAILED
    ) {
      return;
    }

    const activeDispatch = activeSportarrDispatches.get(entity.id);
    if (activeDispatch) return activeDispatch;

    const dispatch = this.dispatchSportarrRequest(entity);
    const trackedDispatch = dispatch.finally(() => {
      if (activeSportarrDispatches.get(entity.id) === trackedDispatch) {
        activeSportarrDispatches.delete(entity.id);
      }
    });
    activeSportarrDispatches.set(entity.id, trackedDispatch);
    return trackedDispatch;
  }

  private async dispatchSportarrRequest(
    entity: MediaRequest
  ): Promise<number | undefined> {
    try {
      const settings = getExternalRuntimeConfig();
      const selection = getRequestDispatchServiceSelection(entity);
      const service = settings.sportarr.find(
        ({ id }) => id === selection.serviceIds[0]
      );
      if (!service) {
        throw new Error('No default Sportarr server is configured.');
      }

      const mediaRepository = getRepository(Media);
      const requestRepository = getRepository(MediaRequest);
      const media = await mediaRepository.findOne({
        where: { id: entity.media.id },
        relations: { identifiers: true },
      });
      if (!media) throw new Error('Sports league media data not found.');

      const externalId = media.identifiers?.find(
        ({ provider }) => provider === MediaIdentifierProvider.SPORTARR
      )?.value;
      if (!externalId || !isSportarrLeagueExternalId(externalId)) {
        throw new Error('Sports request is missing its Sportarr league ID.');
      }
      if (
        !Number.isSafeInteger(service.activeProfileId) ||
        service.activeProfileId <= 0
      ) {
        throw new Error('Select an active Sportarr quality profile first.');
      }

      const api = new SportarrAPI({
        url: SportarrAPI.buildUrl(service, '/api'),
        apiKey: service.apiKey,
      });
      let league = await api.getLeagueByExternalId(externalId);
      if (league?.id && !league.monitored) {
        throw new Error(
          'This league exists in Sportarr but is not monitored. Enable it in Sportarr before retrying.'
        );
      }

      if (!league?.id) {
        const metadata = await getRepository(MediaSearchMetadata).findOne({
          where: { mediaId: media.id },
        });
        const title = metadata?.title?.trim();
        if (!title) {
          throw new Error('Sports request is missing its league title.');
        }
        try {
          league = await api.addLeague(
            {
              externalId,
              title,
              sport: league?.sport ?? metadata?.genres ?? undefined,
              country: league?.country,
              overview: league?.overview ?? metadata?.overview ?? undefined,
            },
            service.activeProfileId
          );
        } catch (addError) {
          // A competing request or a lost POST response can leave the library
          // write committed while the caller sees an error. Read the canonical
          // library before deciding whether the dispatch failed.
          const readBack = (await api.getLibraryLeagues()).find(
            (entry) => entry.externalId === externalId
          );
          if (!readBack?.monitored) throw addError;
          league = readBack;
        }
        if (!league?.id || !league.monitored) {
          // A successful POST can race a response loss. Re-read before we
          // report failure so retrying never creates a second league.
          league = await api.getLeagueByExternalId(externalId);
        }
      }

      if (!league?.id || !league.monitored) {
        throw new Error('Sportarr did not confirm that the league was added.');
      }

      media.serviceId = service.id;
      media.externalServiceId = league.id;
      media.externalServiceSlug = externalId;
      media.mediaType = MediaType.SPORTS;
      media.status = MediaStatus.PROCESSING;
      await mediaRepository.save(media);
      await saveRequestServiceTarget(entity, {
        serviceType: 'sportarr',
        format: 'sports',
        serverId: service.id,
        profileId: service.activeProfileId,
        externalServiceId: league.id,
        externalServiceSlug: externalId,
        rootFolder: null,
        status: MediaStatus.PROCESSING,
      });

      entity.status = MediaRequestStatus.COMPLETED;
      await requestRepository.save(entity);
      logger.info('Added sports league to Sportarr', {
        label: 'Media Request',
        requestId: entity.id,
        mediaId: entity.media.id,
        serviceId: service.id,
        externalId,
      });
      return;
    } catch (error) {
      if (isTransientExternalError(error)) {
        const providerRetryDelay = getRetryAfterMs(error);
        return providerRetryDelay === undefined
          ? READARR_MIN_PROVIDER_RETRY_DELAY_MS
          : clampReadarrProviderRetryDelay(providerRetryDelay);
      }

      const wasAlreadyFailed = entity.status === MediaRequestStatus.FAILED;
      const requestRepository = getRepository(MediaRequest);
      const mediaRepository = getRepository(Media);
      const media = await mediaRepository.findOne({
        where: { id: entity.media.id },
      });
      if (!wasAlreadyFailed) {
        entity.status = MediaRequestStatus.FAILED;
        await requestRepository.save(entity);
      }
      logger.warn('Failed to send sports request to Sportarr', {
        label: 'Media Request',
        requestId: entity.id,
        mediaId: entity.media.id,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      if (media && !wasAlreadyFailed) {
        await MediaRequest.sendNotification(
          entity,
          media,
          Notification.MEDIA_FAILED
        );
      }
      return READARR_FAILED_RETRY_DELAY_MS;
    }
  }

  public async updateParentStatus(
    manager: EntityManager,
    entity: MediaRequest
  ): Promise<void> {
    const mediaRepository = manager.getRepository(Media);
    const media = await mediaRepository.findOne({
      where: { id: entity.media.id },
    });
    if (!media) {
      logger.error('Media data not found', {
        label: 'Media Request',
        requestId: entity.id,
        mediaId: entity.media.id,
      });
      return;
    }

    const statusKey = entity.is4k ? 'status4k' : 'status';
    const seasonRequestRepository = manager.getRepository(SeasonRequest);
    const requestRepository = manager.getRepository(MediaRequest);

    if (
      entity.status === MediaRequestStatus.APPROVED &&
      // Do not update the status if the item is already partially available or available
      media[statusKey] !== MediaStatus.AVAILABLE &&
      media[statusKey] !== MediaStatus.PARTIALLY_AVAILABLE &&
      media[statusKey] !== MediaStatus.PROCESSING
    ) {
      media[statusKey] = MediaStatus.PROCESSING;
      await mediaRepository.save(media);
    }

    if (
      media.mediaType !== MediaType.TV &&
      entity.status === MediaRequestStatus.DECLINED &&
      media[statusKey] !== MediaStatus.AVAILABLE &&
      media[statusKey] !== MediaStatus.DELETED
    ) {
      const hasOtherActiveRequest = await requestRepository.exists({
        where: {
          media: { id: media.id },
          status: Not(
            In([
              MediaRequestStatus.DECLINED,
              MediaRequestStatus.FAILED,
              MediaRequestStatus.COMPLETED,
            ])
          ),
          is4k: entity.is4k,
          id: Not(entity.id),
        },
      });

      if (!hasOtherActiveRequest) {
        media[statusKey] =
          media.mediaType === MediaType.BOOK
            ? this.getBookStatusAfterLastRequest(media)
            : MediaStatus.UNKNOWN;
        await mediaRepository.save(media);
      }
    }

    /**
     * If the media type is TV, and we are declining a request,
     * we must check if its the only pending request and that
     * there the current media status is just pending (meaning no
     * other requests have yet to be approved)
     */
    if (
      media.mediaType === MediaType.TV &&
      entity.status === MediaRequestStatus.DECLINED &&
      media[statusKey] === MediaStatus.PENDING
    ) {
      const pendingCount = await requestRepository.count({
        where: {
          media: { id: media.id },
          status: MediaRequestStatus.PENDING,
          is4k: entity.is4k,
          id: Not(entity.id),
        },
      });

      if (pendingCount === 0) {
        // Re-fetch media without requests to avoid cascade issues
        const freshMedia = await mediaRepository.findOne({
          where: { id: media.id },
        });
        if (freshMedia) {
          freshMedia[statusKey] = MediaStatus.UNKNOWN;
          await mediaRepository.save(freshMedia);
        }
      }
    }

    // Reset season statuses when a TV request is declined
    if (
      media.mediaType === MediaType.TV &&
      entity.status === MediaRequestStatus.DECLINED
    ) {
      const seasonRepository = manager.getRepository(Season);
      const actualSeasons = await seasonRepository.find({
        where: { media: { id: media.id } },
      });

      for (const seasonRequest of entity.seasons) {
        if (seasonRequest.status !== MediaRequestStatus.COMPLETED) {
          seasonRequest.status = MediaRequestStatus.DECLINED;
          await seasonRequestRepository.save(seasonRequest);
        }

        const season = actualSeasons.find(
          (s) => s.seasonNumber === seasonRequest.seasonNumber
        );

        if (season && season[statusKey] === MediaStatus.PENDING) {
          const otherActiveRequests = await requestRepository
            .createQueryBuilder('request')
            .leftJoinAndSelect('request.seasons', 'season')
            .where('request.mediaId = :mediaId', { mediaId: media.id })
            .andWhere('request.id != :requestId', { requestId: entity.id })
            .andWhere('request.is4k = :is4k', { is4k: entity.is4k })
            .andWhere('request.status NOT IN (:...statuses)', {
              statuses: [
                MediaRequestStatus.DECLINED,
                MediaRequestStatus.FAILED,
                MediaRequestStatus.COMPLETED,
              ],
            })
            .andWhere('season.seasonNumber = :seasonNumber', {
              seasonNumber: season.seasonNumber,
            })
            .getCount();

          if (otherActiveRequests === 0) {
            season[statusKey] = MediaStatus.UNKNOWN;
            await seasonRepository.save(season);
          }
        }
      }
    }

    // Approve child seasons if parent is approved
    if (
      media.mediaType === MediaType.TV &&
      entity.status === MediaRequestStatus.APPROVED
    ) {
      for (const season of entity.seasons.filter(isOutstandingSeasonRequest)) {
        season.status = MediaRequestStatus.APPROVED;
        await seasonRequestRepository.save(season);
      }
    }
  }

  public async handleRemoveParentUpdate(
    manager: EntityManager,
    entity: MediaRequest
  ): Promise<void> {
    const fullMedia = await manager.findOneOrFail(Media, {
      where: { id: entity.media.id },
      relations: { requests: { seasons: true }, seasons: true },
    });
    const media = await manager.findOneOrFail(Media, {
      where: { id: entity.media.id },
    });
    const activeRequestWhere = {
      media: { id: media.id },
      status: Not(
        In([
          MediaRequestStatus.DECLINED,
          MediaRequestStatus.FAILED,
          MediaRequestStatus.COMPLETED,
        ])
      ),
    };
    const requestRepository = manager.getRepository(MediaRequest);

    if (
      media.mediaType === MediaType.MUSIC ||
      media.mediaType === MediaType.BOOK
    ) {
      const hasActiveRequests = await requestRepository.exists({
        where: activeRequestWhere,
      });

      if (
        !hasActiveRequests &&
        media.status !== MediaStatus.AVAILABLE &&
        media.status !== MediaStatus.DELETED
      ) {
        media.status =
          media.mediaType === MediaType.BOOK
            ? this.getBookStatusAfterLastRequest(media)
            : MediaStatus.UNKNOWN;

        await manager.save(media);
      }

      return;
    }

    const [
      hasActiveStandardRequests,
      hasActive4kRequests,
      hadCompletedStandardRequest,
      hadCompleted4kRequest,
    ] = await Promise.all([
      requestRepository.exists({
        where: { ...activeRequestWhere, is4k: false },
      }),
      requestRepository.exists({
        where: { ...activeRequestWhere, is4k: true },
      }),
      requestRepository.exists({
        where: {
          media: { id: media.id },
          is4k: false,
          status: MediaRequestStatus.COMPLETED,
        },
      }),
      requestRepository.exists({
        where: {
          media: { id: media.id },
          is4k: true,
          status: MediaRequestStatus.COMPLETED,
        },
      }),
    ]);
    const needsStatusUpdate =
      !hasActiveStandardRequests &&
      media.status !== MediaStatus.AVAILABLE &&
      media.status !== MediaStatus.PARTIALLY_AVAILABLE;
    const needs4kStatusUpdate =
      !hasActive4kRequests &&
      media.status4k !== MediaStatus.AVAILABLE &&
      media.status4k !== MediaStatus.PARTIALLY_AVAILABLE;

    if (needsStatusUpdate || needs4kStatusUpdate) {
      if (needsStatusUpdate) {
        // A previously COMPLETED request implies the media was actually
        // delivered; if nothing active remains, treat this as the delivered
        // file having been removed rather than the media never existing.
        // If there's no such evidence and the removed request was not
        // itself the completion record, leave an already-DELETED status
        // alone rather than resurrecting it to UNKNOWN.
        media.status = hadCompletedStandardRequest
          ? MediaStatus.DELETED
          : media.status === MediaStatus.DELETED &&
              !(!entity.is4k && entity.status === MediaRequestStatus.COMPLETED)
            ? MediaStatus.DELETED
            : MediaStatus.UNKNOWN;
      }
      if (needs4kStatusUpdate) {
        media.status4k = hadCompleted4kRequest
          ? MediaStatus.DELETED
          : media.status4k === MediaStatus.DELETED &&
              !(entity.is4k && entity.status === MediaRequestStatus.COMPLETED)
            ? MediaStatus.DELETED
            : MediaStatus.UNKNOWN;
      }

      await manager.save(media);
    }

    // Reset stale seasons or re-requests fail ("No seasons available to request")
    if (fullMedia.mediaType === MediaType.TV) {
      const statusKey = entity.is4k ? 'status4k' : 'status';
      const removedSeasonNumbers = new Set(
        entity.seasons.filter(isActiveSeasonRequest).map((s) => s.seasonNumber)
      );
      const activeSeasonNumbers = new Set(
        fullMedia.requests
          .filter(
            (request) =>
              request.is4k === entity.is4k &&
              request.status !== MediaRequestStatus.COMPLETED &&
              request.status !== MediaRequestStatus.DECLINED
          )
          .flatMap((request) =>
            request.seasons
              .filter(isActiveSeasonRequest)
              .map((s) => s.seasonNumber)
          )
      );

      const changedSeasons: Season[] = [];
      for (const season of fullMedia.seasons) {
        if (
          (season[statusKey] === MediaStatus.PENDING ||
            season[statusKey] === MediaStatus.PROCESSING) &&
          removedSeasonNumbers.has(season.seasonNumber) &&
          !activeSeasonNumbers.has(season.seasonNumber)
        ) {
          season[statusKey] = MediaStatus.UNKNOWN;
          changedSeasons.push(season);
        }
      }
      if (changedSeasons.length) {
        await manager.save(changedSeasons);
      }
    }
  }

  public async afterUpdate(event: UpdateEvent<MediaRequest>): Promise<void> {
    if (!event.entity) {
      return;
    }

    await this.enqueueUpdatedRequestNotification(
      event.entity as MediaRequest,
      event
    );
    const updatedRequest = event.entity as MediaRequest;
    if (
      updatedRequest.media?.id &&
      (updatedRequest.status === MediaRequestStatus.DECLINED ||
        updatedRequest.status === MediaRequestStatus.FAILED)
    ) {
      await this.removeIneligibleAvailabilitySubscriptions(
        event.manager as EntityManager,
        updatedRequest.media.id
      );
    }
    if (
      this.isBookkeepingUpdateOfDeliveredMusicRequest(
        event.entity as MediaRequest,
        event
      )
    ) {
      return;
    }
    await this.enqueueRequestDispatch(event.entity as MediaRequest, event);

    if (
      !Number.isSafeInteger((event.entity as MediaRequest).id) ||
      !(event.entity as MediaRequest).media
    ) {
      return;
    }

    await withNestedTransaction(event.manager as EntityManager, (manager) =>
      this.updateParentStatus(manager, event.entity as MediaRequest)
    );
    await recordRequestStatus((event.entity as MediaRequest).id, {
      manager: event.manager as EntityManager,
      resetTerminalOverride:
        event.databaseEntity?.status === MediaRequestStatus.FAILED &&
        (event.entity as MediaRequest).status === MediaRequestStatus.APPROVED,
    });
  }

  public async afterInsert(event: InsertEvent<MediaRequest>): Promise<void> {
    if (!event.entity) {
      return;
    }

    await this.enqueueInsertedRequestNotifications(
      event.entity as MediaRequest,
      event
    );
    await this.enqueueRequestDispatch(event.entity as MediaRequest, event);

    await withNestedTransaction(event.manager as EntityManager, (manager) =>
      this.updateParentStatus(manager, event.entity as MediaRequest)
    );
    await recordRequestStatus((event.entity as MediaRequest).id, {
      manager: event.manager as EntityManager,
    });
  }

  public async afterRemove(event: RemoveEvent<MediaRequest>): Promise<void> {
    if (!event.entity) {
      return;
    }

    await this.handleRemoveParentUpdate(
      event.manager as EntityManager,
      event.entity as MediaRequest
    );
    const removedRequest = event.entity as MediaRequest;
    if (removedRequest.media?.id) {
      await this.removeIneligibleAvailabilitySubscriptions(
        event.manager as EntityManager,
        removedRequest.media.id
      );
    }
    const requestId = Number.isSafeInteger(event.entityId)
      ? event.entityId
      : (event.entity as MediaRequest).id;
    if (!Number.isSafeInteger(requestId) || requestId <= 0) {
      logger.warn('Unable to persist request cancellation without request ID', {
        label: 'Request Status',
      });
      return;
    }
    await recordRequestCancellation(
      {
        ...(event.entity as MediaRequest),
        id: requestId,
      },
      {
        manager: event.manager as EntityManager,
      }
    );
  }

  public afterTransactionCommit(event: TransactionCommitEvent): void {
    notificationManager.commitDeferredNotifications(event.queryRunner);
    requestDispatchManager.commit(event.queryRunner);
  }

  public afterTransactionRollback(event: TransactionRollbackEvent): void {
    notificationManager.rollbackDeferredNotifications(event.queryRunner);
    requestDispatchManager.rollback(event.queryRunner);
  }

  public listenTo(): typeof MediaRequest {
    return MediaRequest;
  }
}
