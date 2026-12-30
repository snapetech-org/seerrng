import KapowarrAPI from '@server/api/comics/kapowarr';
import ListenBrainzAPI from '@server/api/listenbrainz';
import { getProviderSeasons } from '@server/api/metadata';
import MusicBrainz from '@server/api/musicbrainz';
import OpenLibraryAPI from '@server/api/openlibrary';
import RadarrAPI from '@server/api/servarr/radarr';
import SonarrAPI, { type LanguageProfile } from '@server/api/servarr/sonarr';
import SportarrAPI from '@server/api/servarr/sportarr';
import WhisparrAPI from '@server/api/servarr/whisparr';
import TheMovieDb from '@server/api/themoviedb';
import { ANIME_KEYWORD_ID } from '@server/api/themoviedb/constants';
import type {
  TmdbKeyword,
  TmdbTvSeasonResult,
} from '@server/api/themoviedb/interfaces';
import type { MediaRequestFailureReason } from '@server/constants/media';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import dataSource, { getRepository } from '@server/datasource';
import { Blocklist } from '@server/entity/Blocklist';
import MediaIdentifier, {
  MediaIdentifierProvider,
} from '@server/entity/MediaIdentifier';
import MediaServiceStatus from '@server/entity/MediaServiceStatus';
import OverrideRule from '@server/entity/OverrideRule';
import type { MediaRequestBody } from '@server/interfaces/api/requestInterfaces';
import type { SeasonEpisodeSelection } from '@server/interfaces/api/seasonInterfaces';
import { projectBookFileObservations } from '@server/lib/bookFileObservations';
import {
  allowedBookLanguages,
  bookLanguageAllowed,
} from '@server/lib/bookLanguagePolicy';
import { isBookDestinationFileAvailable } from '@server/lib/bookRequestDestination';
import { expandBookshelfBookIds } from '@server/lib/bookshelfIdentity';
import { compareBookEditions } from '@server/lib/editionCompare';
import { requestTypeBlockedReason } from '@server/lib/experienceRequestGate';
import {
  normalizeMusicBrainzId,
  normalizeOpenLibraryAuthorId,
  normalizeOpenLibraryEditionId,
  normalizeOpenLibraryWorkId,
} from '@server/lib/externalIds';
import { getExternalRuntimeConfig } from '@server/lib/externalRuntimeConfig';
import { normalizeValidIsbn } from '@server/lib/isbn';
import {
  isExperienceUserAdmin,
  mediaTypeToExperienceRequestType,
} from '@server/lib/lumenExperience';
import {
  cleanMagazineTitle,
  normalizeMagazineTitle,
} from '@server/lib/magazineIdentity';
import { getVerifiedMangaVolumeIdentity } from '@server/lib/mangaVolume';
import {
  upsertMediaSearchMetadata,
  upsertMissingBookMetadata,
} from '@server/lib/mediaSearchMetadata';
import {
  MediaServerUserAuthorityChangedError,
  assertMediaServerUserAuthorityCurrent,
  type MediaServerUserAuthoritySnapshot,
} from '@server/lib/mediaServerUserAuthority';
import {
  chargedMovie,
  isolatedMovie,
  validTrade,
} from '@server/lib/movieTrade';
import type { Notification } from '@server/lib/notifications';
import notificationManager from '@server/lib/notifications';
import {
  evaluateOverrideRules,
  getOverrideRuleProfileId,
  getOverrideRuleTagIds,
  overrideRuleMatchesUser,
  selectMostSpecificOverrideRule,
} from '@server/lib/overrideRules';
import { Permission, hasAutoApprovePermission } from '@server/lib/permissions';
import requestAdmissionCoordinator from '@server/lib/requestAdmission';
import {
  hasTrackedAvailableDestination,
  isDestinationAvailableInTargets,
  isDestinationCoveredByActiveRequest,
  type RequestDestination,
} from '@server/lib/requestDestination';
import { isConfiguredRequestDestinationDefault } from '@server/lib/requestDestinationPreferences';
import {
  canRequestFromService,
  type RequestServiceType,
} from '@server/lib/requestServices';
import {
  runWithServarrServiceAdmission,
  runWithServarrServiceSnapshot,
  type ServarrServiceType,
} from '@server/lib/serviceAdmission';
import {
  getSettings,
  type BackIssueSettings,
  type KapowarrSettings,
  type MylarSettings,
  type RadarrSettings,
  type ReadarrSettings,
  type SonarrSettings,
} from '@server/lib/settings';
import { isSportarrLeagueExternalId } from '@server/lib/sportarrIdentity';
import { normalizeStashDbId } from '@server/lib/stashdbIdentity';
import {
  StreamingRequestPolicyRejection,
  evaluateStreamingRequestPolicy,
  formatStreamingRequestRejectionMessage,
  normalizeStreamingRequestPolicy,
} from '@server/lib/streamingRequestPolicy';
import {
  enforceTvSeasonWatchGate,
  filterTvSeasonSelectionsByWatchGate,
  isTvSeasonWatchGateEnabledForUser,
} from '@server/lib/tvSeasonWatchGate';
import {
  isUserCredentialVersionCurrent,
  runUserSecurityMutation,
} from '@server/lib/userSecurityMutation';
import {
  getUserVideoMaturityPolicy,
  isVideoAllowedByMaturityPolicy,
} from '@server/lib/videoMaturityPolicy';
import { hasValidEpisodeQueueStartingSelection } from '@server/lib/watchAheadEligibility';
import logger from '@server/logger';
import AsyncLock from '@server/utils/asyncLock';
import {
  isProviderBookEdition,
  sameEditionId,
} from '@server/utils/bookEdition';
import {
  cachedBookshelfSelection,
  parseBookshelfBookId,
} from '@server/utils/bookshelfCatalog';
import { DbAwareColumn, resolveDbType } from '@server/utils/DbColumnHelper';
import {
  getPreferredLanguage,
  languageNameMatchesCode,
} from '@server/utils/preferredLanguage';
import {
  defaultBookDestination,
  readarrServiceSupportsFormat,
} from '@server/utils/readarrService';
import {
  AfterLoad,
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  RelationId,
  UpdateDateColumn,
  VirtualColumn,
  type EntityManager,
  type QueryRunner,
} from 'typeorm';
import Media from './Media';
import SeasonRequest, { isOutstandingSeasonRequest } from './SeasonRequest';
import { User } from './User';

export class RequestPermissionError extends Error {}
export const REQUEST_CREDENTIALS_CHANGED_MESSAGE =
  'Request credentials changed before admission.';
export class QuotaRestrictedError extends Error {}
export class QuotaExceptionAlreadyPendingError extends Error {}
export class DuplicateMediaRequestError extends Error {}
/**
 * The requester already asked for this exact book destination and that
 * request failed. Clients offer Retry for requestId instead of a duplicate.
 */
export class FailedRequestRetryError extends DuplicateMediaRequestError {
  constructor(
    public readonly requestId: number,
    message = 'Your earlier request for this book did not go through. Retry it instead.'
  ) {
    super(message);
  }
}
export class NoSeasonsAvailableError extends Error {}
export class BlocklistedMediaError extends Error {}
export class ServiceConfigurationError extends Error {}
/** The requested media id does not exist at its metadata source. */
export class MediaNotFoundError extends Error {}

// The metadata API says the id does not exist: HTTP 404, or 400 (MusicBrainz
// answers 400 for some well-formed ids it rejects). Looks through wrapped
// errors (our API clients keep the axios error as the cause).
const isUnknownIdError = (error: unknown, depth = 0): boolean => {
  if (
    depth < 3 &&
    error instanceof Error &&
    error.cause &&
    isUnknownIdError(error.cause, depth + 1)
  ) {
    return true;
  }
  const status = (error as { response?: { status?: unknown } } | null)?.response
    ?.status;
  return (
    status === 404 ||
    status === 400 ||
    (error instanceof Error && /status code 40[04]\b/.test(error.message))
  );
};

export type MediaRequestServiceTarget = {
  serviceType: ServarrServiceType;
  format:
    | 'standard'
    | '4k'
    | 'music'
    | 'ebook'
    | 'audiobook'
    | 'comic'
    | 'magazine'
    | 'sports'
    | 'adult';
  serverId: number;
  profileId?: number | null;
  metadataProfileId?: number | null;
  languageProfileId?: number | null;
  rootFolder?: string | null;
  tags?: number[] | null;
  externalServiceId?: number | null;
  externalServiceSlug?: string | null;
  status?: MediaStatus | null;
  requesterTagOnly?: boolean;
};

const isPositiveSafeServiceId = (value: unknown): value is number =>
  Number.isSafeInteger(value) && typeof value === 'number' && value > 0;

type MediaRequestOptions = {
  expectedCredentialVersion?: number;
  expectedMediaServerUserAuthority?: MediaServerUserAuthoritySnapshot;
  isAutoRequest?: boolean;
  requestQuotaApproval?: boolean;
};

type BookIdentifierCandidate = {
  provider: MediaIdentifierProvider;
  value: string;
  canonical: boolean;
};

type ResolvedBookRequest = {
  openLibraryId: string;
  identifierCandidates: BookIdentifierCandidate[];
};

type InternalMediaRequestOptions = MediaRequestOptions & {
  idempotencyKey?: string;
  idempotencyFingerprint?: string;
  resolvedMusicMbId?: string;
  resolvedBook?: ResolvedBookRequest;
  serviceAdmissionGranted?: boolean;
};
export const MAX_BOOK_REQUEST_IDENTIFIER_CANDIDATES = 200;

const requestAdmissionLock = new AsyncLock();

const runWithLocalRequestLocks = <T>(
  keys: string[],
  callback: () => Promise<T>
): Promise<T> => {
  const uniqueKeys = [...new Set(keys)].sort();
  const dispatch = (index: number): Promise<T> =>
    index === uniqueKeys.length
      ? callback()
      : requestAdmissionLock.dispatch(uniqueKeys[index], () =>
          dispatch(index + 1)
        );

  return dispatch(0);
};

export const runWithRequestAdmission = <T>(
  keys: string[],
  callback: () => Promise<T>
): Promise<T> =>
  requestAdmissionCoordinator.run(keys, () =>
    runWithLocalRequestLocks(keys, callback)
  );

export const getRequestMutationAdmissionKey = (requestId: number): string => {
  if (!Number.isSafeInteger(requestId) || requestId <= 0) {
    throw new Error('A valid request ID is required for request admission.');
  }
  return `request-edit:${requestId}`;
};

const getRequestMediaLockKey = (requestBody: MediaRequestBody): string =>
  [
    'request-media',
    requestBody.mediaType,
    requestBody.mediaType === MediaType.MAGAZINE
      ? normalizeMagazineTitle(String(requestBody.mediaId))
      : String(requestBody.mediaId).trim().toLowerCase(),
  ].join(':');

const equalRequestTags = (
  left: number[] | null | undefined,
  right: number[] | null | undefined
): boolean => {
  const leftTags = [...new Set(left ?? [])].sort((a, b) => a - b);
  const rightTags = [...new Set(right ?? [])].sort((a, b) => a - b);

  return (
    leftTags.length === rightTags.length &&
    leftTags.every((tag, index) => tag === rightTags[index])
  );
};

const canUseAdvancedRequestOptions = (user: User): boolean =>
  user.hasPermission(
    [Permission.REQUEST_ADVANCED, Permission.MANAGE_REQUESTS],
    {
      type: 'or',
    }
  );

export const hasMediaRequestPermission = (
  user: User,
  mediaType: MediaType,
  is4k = false
): boolean => {
  switch (mediaType) {
    case MediaType.MOVIE:
      return user.hasPermission(
        is4k
          ? [Permission.REQUEST_4K, Permission.REQUEST_4K_MOVIE]
          : [Permission.REQUEST, Permission.REQUEST_MOVIE],
        { type: 'or' }
      );
    case MediaType.TV:
      return user.hasPermission(
        is4k
          ? [Permission.REQUEST_4K, Permission.REQUEST_4K_TV]
          : [Permission.REQUEST, Permission.REQUEST_TV],
        { type: 'or' }
      );
    case MediaType.MUSIC:
      return user.hasPermission(
        [Permission.REQUEST, Permission.REQUEST_MUSIC],
        { type: 'or' }
      );
    case MediaType.BOOK:
      return user.hasPermission([Permission.REQUEST, Permission.REQUEST_BOOK], {
        type: 'or',
      });
    case MediaType.COMIC:
      return user.hasPermission(
        [Permission.REQUEST, Permission.REQUEST_COMIC],
        { type: 'or' }
      );
    case MediaType.MAGAZINE:
      return user.hasPermission(
        [Permission.REQUEST, Permission.REQUEST_MAGAZINE],
        { type: 'or' }
      );
    case MediaType.SPORTS:
      return user.hasPermission(
        [Permission.REQUEST, Permission.REQUEST_SPORTS],
        { type: 'or' }
      );
    case MediaType.ADULT:
      return user.hasPermission(Permission.REQUEST_ADULT);
  }
};

const isTvdbConstraintError = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : String(error);

  return message.includes('media.tvdbId');
};

// request.save() triggers MediaRequestSubscriber's afterInsert/afterUpdate
// hooks, which (for an approved request) bump the *separately fetched*
// parent Media row to PROCESSING. The `request` object passed into save()
// still references the pre-update Media snapshot, so returning it directly
// would report a stale status (e.g. PENDING) to the caller even though the
// database — and the subscriber's own write, made through this same
// transaction manager — already reflects PROCESSING. Re-fetching after save
// picks up whatever the subscriber just committed.
const saveRequestWithFreshMedia = async (
  manager: EntityManager,
  request: MediaRequest
): Promise<MediaRequest> => {
  const savedRequest = await manager.getRepository(MediaRequest).save(request);
  return manager
    .getRepository(MediaRequest)
    .findOneOrFail({ where: { id: savedRequest.id } });
};

const findPromotablePendingRequest = (
  requests: MediaRequest[],
  destinations: RequestDestination[],
  actor: User,
  mediaType: MediaType,
  is4k = false
): MediaRequest | undefined => {
  if (destinations.length === 0) {
    return undefined;
  }

  return requests.find((request) => {
    if (
      request.status !== MediaRequestStatus.PENDING ||
      (request.quotaException &&
        !actor.hasPermission(Permission.MANAGE_REQUESTS)) ||
      !destinations.every((destination) =>
        isDestinationCoveredByActiveRequest([request], destination)
      )
    ) {
      return false;
    }

    return (
      actor.hasPermission(Permission.MANAGE_REQUESTS) ||
      hasAutoApprovePermission(actor.permissions, mediaType, is4k)
    );
  });
};

const promotePendingRequest = async (
  pendingRequest: MediaRequest,
  actor: User
): Promise<MediaRequest> =>
  dataSource.transaction(async (manager) => {
    const requestRepository = manager.getRepository(MediaRequest);
    const currentRequest = await requestRepository.findOneOrFail({
      where: { id: pendingRequest.id },
    });

    if (currentRequest.status !== MediaRequestStatus.PENDING) {
      throw new DuplicateMediaRequestError(
        'The matching request is no longer pending approval.'
      );
    }

    if (!hasValidEpisodeQueueStartingSelection(currentRequest)) {
      throw new RequestPermissionError(
        'Choose one starting episode in Edit Request before approving an Episode Queue request. Queue length is a playback buffer, not a total download limit.'
      );
    }
    currentRequest.status = MediaRequestStatus.APPROVED;
    if (currentRequest.quotaException) {
      currentRequest.ignoreQuota = true;
    }
    currentRequest.modifiedBy = actor;
    return saveRequestWithFreshMedia(manager, currentRequest);
  });

const resolveMusicReleaseGroupId = async (
  mediaId: string,
  listenbrainz: ListenBrainzAPI,
  musicbrainz: MusicBrainz
): Promise<string> => {
  let listenBrainzError: unknown;

  try {
    const album = await listenbrainz.getAlbum(normalizeMusicBrainzId(mediaId));

    if (album.release_group_mbid) {
      return album.release_group_mbid;
    }
  } catch (error) {
    listenBrainzError = error;
    logger.warn('ListenBrainz album lookup failed during music request', {
      label: 'Media Request',
      mediaId,
      errorMessage: error instanceof Error ? error.message : 'Unknown error',
      errorStack: error instanceof Error ? error.stack : undefined,
    });
  }

  try {
    const album = await musicbrainz.getReleaseGroupDetails({
      releaseGroupId: normalizeMusicBrainzId(mediaId),
    });

    return normalizeMusicBrainzId(album.id);
  } catch (releaseGroupError) {
    logger.warn(
      'MusicBrainz release group lookup failed during music request',
      {
        label: 'Media Request',
        mediaId,
        errorMessage:
          releaseGroupError instanceof Error
            ? releaseGroupError.message
            : 'Unknown error',
        errorStack:
          releaseGroupError instanceof Error
            ? releaseGroupError.stack
            : undefined,
      }
    );
  }

  const resolvedReleaseGroupId = await musicbrainz
    .getReleaseGroup({
      releaseId: normalizeMusicBrainzId(mediaId),
    })
    .catch((error) => {
      // neither a release group nor a release (and ListenBrainz did not know
      // it either): the id does not exist
      if (
        isUnknownIdError(error) &&
        (!listenBrainzError || isUnknownIdError(listenBrainzError))
      ) {
        throw new MediaNotFoundError(
          'That album was not found on MusicBrainz.'
        );
      }
      if (listenBrainzError) {
        throw listenBrainzError;
      }

      throw error;
    });

  if (!resolvedReleaseGroupId) {
    throw new Error('MusicBrainz ID did not resolve to a release group.');
  }

  return normalizeMusicBrainzId(resolvedReleaseGroupId);
};

@Entity()
export class MediaRequest {
  /** Internal one-save marker for status changes caused by silent reconciliation. */
  public suppressStatusNotifications?: boolean;

  public static filterSeasonsWithEpisodes(
    seasonNumbers: number[],
    providerSeasons: TmdbTvSeasonResult[]
  ): number[] {
    return seasonNumbers.filter((seasonNumber) =>
      providerSeasons.some(
        (season) =>
          season.season_number === seasonNumber && season.episode_count > 0
      )
    );
  }

  public static request(
    requestBody: MediaRequestBody,
    user: User,
    options: InternalMediaRequestOptions = {}
  ): Promise<MediaRequest> {
    requestBody = { ...requestBody, is4k: requestBody.is4k ?? false };
    if (
      requestBody.is4k &&
      (requestBody.mediaType === MediaType.MOVIE ||
        requestBody.mediaType === MediaType.TV) &&
      getSettings().main.enable4k === false
    ) {
      return Promise.reject(
        new RequestPermissionError(
          '4K movie and TV requests are disabled by the administrator.'
        )
      );
    }
    if (requestBody.mediaType === MediaType.ADULT) {
      const stashDbId = normalizeStashDbId(String(requestBody.mediaId ?? ''));
      if (!stashDbId) {
        return Promise.reject(
          new RequestPermissionError('A valid StashDB scene ID is required.')
        );
      }
      requestBody.mediaId = stashDbId;
    }

    // Lock the requested target even when the actor's loaded permission snapshot
    // says they cannot select it. Permissions are reloaded under the security
    // lock below, so a concurrent grant or revocation cannot change which quota
    // and user rows are protected.
    const requestUserId = requestBody.userId ?? user.id;
    const expectedMediaServerUserAuthority =
      options.expectedMediaServerUserAuthority;

    if (
      expectedMediaServerUserAuthority &&
      expectedMediaServerUserAuthority.userId !== user.id
    ) {
      return Promise.reject(
        new RequestPermissionError(
          'Media server authority does not belong to the request user.'
        )
      );
    }

    const userLockKey = `request-user:${requestUserId}`;
    const mediaLockKey = getRequestMediaLockKey(requestBody);

    return runUserSecurityMutation([user.id, requestUserId], async () => {
      if (expectedMediaServerUserAuthority) {
        try {
          await assertMediaServerUserAuthorityCurrent(
            expectedMediaServerUserAuthority
          );
        } catch (error) {
          if (error instanceof MediaServerUserAuthorityChangedError) {
            throw new RequestPermissionError(
              'Media server authority changed before request admission.'
            );
          }
          throw error;
        }
      }

      const locks = [userLockKey, mediaLockKey];
      const trade = requestBody.tradeMovie;
      if (trade !== undefined) {
        if (
          !validTrade(trade) ||
          requestBody.mediaType !== MediaType.MOVIE ||
          requestBody.userId !== undefined ||
          options.isAutoRequest ||
          requestBody.ignoreQuota ||
          requestBody.requesterTagOnly ||
          options.requestQuotaApproval ||
          trade.tmdbId === Number(requestBody.mediaId)
        ) {
          throw new RequestPermissionError('Invalid movie exchange.');
        }
        locks.push(
          getRequestMutationAdmissionKey(trade.id),
          getRequestMediaLockKey({
            mediaType: MediaType.MOVIE,
            mediaId: trade.tmdbId,
          })
        );
      }
      return runWithRequestAdmission(locks, async () => {
        if (options.idempotencyKey && options.idempotencyFingerprint) {
          const existing = await getRepository(MediaRequest)
            .createQueryBuilder('request')
            .leftJoinAndSelect('request.requestedBy', 'requester')
            .addSelect('request.idempotencyKey')
            .addSelect('request.idempotencyFingerprint')
            .where('request.idempotencyKey = :key', {
              key: options.idempotencyKey,
            })
            .getOne();
          if (existing) {
            if (
              existing.requestedBy.id !== user.id ||
              existing.idempotencyFingerprint !== options.idempotencyFingerprint
            ) {
              throw new RequestPermissionError(
                'This request key was used for a different request.'
              );
            }
            if (
              existing.status !== MediaRequestStatus.DECLINED &&
              existing.status !== MediaRequestStatus.FAILED
            ) {
              return getRepository(MediaRequest).findOneOrFail({
                where: { id: existing.id },
              });
            }
            // A settled failure can be retried with the same key. Release its
            // unique claim before admission creates a fresh request.
            existing.idempotencyKey = null;
            existing.idempotencyFingerprint = null;
            await getRepository(MediaRequest).save(existing);
          }
        }
        return this.requestUnlocked(requestBody, user, options);
      });
    });
  }

  private static async requestUnlocked(
    requestBody: MediaRequestBody,
    user: User,
    options: InternalMediaRequestOptions
  ): Promise<MediaRequest> {
    const tmdb = new TheMovieDb();
    const listenbrainz = new ListenBrainzAPI();
    const musicbrainz = new MusicBrainz();
    const openLibrary = new OpenLibraryAPI();
    const mediaRepository = getRepository(Media);
    const mediaIdentifierRepository = getRepository(MediaIdentifier);
    const requestRepository = getRepository(MediaRequest);
    const userRepository = getRepository(User);
    const settings = getExternalRuntimeConfig();

    const currentUser = await userRepository.findOne({
      where: { id: user.id },
    });
    if (!currentUser) {
      throw new RequestPermissionError('Request user no longer exists.');
    }
    if (
      !isUserCredentialVersionCurrent(
        currentUser,
        options.expectedCredentialVersion
      )
    ) {
      throw new RequestPermissionError(REQUEST_CREDENTIALS_CHANGED_MESSAGE);
    }
    user = currentUser;
    let requestUser = user;
    const canSelectRequestUser = user.hasPermission([
      Permission.MANAGE_USERS,
      Permission.MANAGE_REQUESTS,
    ]);

    if (requestBody.userId && !canSelectRequestUser) {
      throw new RequestPermissionError(
        'You do not have permission to modify the request user.'
      );
    } else if (requestBody.userId) {
      requestUser = await userRepository.findOneOrFail({
        where: { id: requestBody.userId },
      });
    }

    if (!requestUser) {
      throw new Error('User missing from request context.');
    }

    const requestDestinationDefaults =
      requestUser.settings?.requestDestinationDefaults;
    const requestDestinationDefaultKey =
      requestBody.mediaType === MediaType.MOVIE
        ? requestBody.is4k
          ? 'movie4k'
          : 'movie'
        : requestBody.mediaType === MediaType.TV
          ? requestBody.is4k
            ? 'tv4k'
            : 'tv'
          : requestBody.mediaType === MediaType.MUSIC
            ? 'music'
            : requestBody.mediaType === MediaType.COMIC
              ? 'comic'
              : requestBody.mediaType === MediaType.MAGAZINE
                ? 'magazine'
                : requestBody.mediaType === MediaType.ADULT
                  ? 'adult'
                  : requestBody.mediaType === MediaType.SPORTS
                    ? 'sports'
                    : requestBody.format === 'audiobook'
                      ? 'audiobook'
                      : 'ebook';
    const storedRequestDestinationPreference =
      requestUser.settings?.requestDestinationDefaults?.[
        requestDestinationDefaultKey
      ];
    const requestDestinationPreference =
      canUseAdvancedRequestOptions(requestUser) &&
      isConfiguredRequestDestinationDefault(
        settings,
        storedRequestDestinationPreference,
        {
          is4k: requestBody.is4k,
          bookFormat: requestBody.format,
        }
      )
        ? storedRequestDestinationPreference
        : undefined;
    const requestDestinationPreferenceServiceType =
      requestBody.serverId == null ||
      requestBody.serverId === requestDestinationPreference?.serverId
        ? requestDestinationPreference?.serviceType
        : undefined;
    if (
      requestBody.serverId == null &&
      requestDestinationPreference &&
      !(
        requestBody.mediaType === MediaType.BOOK &&
        requestBody.format === 'both'
      )
    ) {
      requestBody.serverId = requestDestinationPreference.serverId;
    }
    const defaultBookServiceFor = (
      format: 'ebook' | 'audiobook',
      catalogServiceId?: number
    ) => {
      const preference = requestDestinationDefaults?.[format];
      const preferredService =
        canUseAdvancedRequestOptions(requestUser) &&
        preference?.serviceType === 'readarr'
          ? settings.readarr.find(
              (service) =>
                service.id === preference.serverId &&
                readarrServiceSupportsFormat(service, format)
            )
          : undefined;
      return (
        preferredService ??
        defaultBookDestination(settings.readarr, catalogServiceId, format)
      );
    };

    const requesterTagOnly = requestBody.requesterTagOnly === true;
    if (requesterTagOnly) {
      if (
        (requestBody.mediaType !== MediaType.MOVIE &&
          requestBody.mediaType !== MediaType.TV) ||
        options.isAutoRequest
      ) {
        throw new RequestPermissionError(
          'Requester tag-only mode is only available for direct movie or TV requests.'
        );
      }
      if (
        requestBody.mediaType === MediaType.TV &&
        (requestBody.seasons !== 'all' ||
          (requestBody.seasonRequests?.length ?? 0) > 0)
      ) {
        throw new RequestPermissionError(
          'Requester tag-only mode requires a full-series selection.'
        );
      }
    }

    const useSeasonRequestFirstEpisodeDefault =
      requestBody.mediaType === MediaType.TV &&
      !options.isAutoRequest &&
      !requesterTagOnly &&
      requestUser.settings?.seasonRequestFirstEpisodeOnly === true;
    const fullSeasonSelectionUsesFirstEpisodeDefault =
      useSeasonRequestFirstEpisodeDefault &&
      (!requestBody.seasonRequests?.length ||
        requestBody.seasonRequests.every(
          (selection) => selection.episodeNumbers === undefined
        ));

    const canRequestQuotaApproval =
      options.requestQuotaApproval === true &&
      (requestBody.mediaType === MediaType.MOVIE ||
        requestBody.mediaType === MediaType.TV) &&
      requestBody.userId === undefined &&
      requestUser.id === user.id &&
      !requestUser.hasPermission(Permission.MANAGE_REQUESTS) &&
      !options.isAutoRequest;
    if (options.requestQuotaApproval && !canRequestQuotaApproval) {
      throw new RequestPermissionError(
        'Quota approval can only be requested for your own movie or TV request.'
      );
    }
    if (
      isTvSeasonWatchGateEnabledForUser(requestUser) &&
      requestBody.mediaType === MediaType.TV &&
      !user.hasPermission([Permission.MANAGE_REQUESTS, Permission.ADMIN], {
        type: 'or',
      })
    ) {
      // Playback credentials are excluded from normal User reads. This request
      // already holds the actor and target security locks, so load only the
      // linked account fields needed for the server-side watch check.
      const requestUserWithPlaybackCredentials = await userRepository
        .createQueryBuilder('user')
        .leftJoin('user.settings', 'userSettings')
        .addSelect([
          'user.plexToken',
          'user.jellyfinAuthToken',
          'user.jellyfinDeviceId',
          'userSettings.id',
          'userSettings.episodeQueueDefaultEpisodeCount',
          'userSettings.seasonRequestFirstEpisodeOnly',
        ])
        .where('user.id = :requestUserId', { requestUserId: requestUser.id })
        .getOne();

      if (!requestUserWithPlaybackCredentials) {
        throw new RequestPermissionError('Request user no longer exists.');
      }
      requestUser = requestUserWithPlaybackCredentials;
    }

    const hasExplicitEpisodeQueueOverride =
      requestBody.watchAheadEpisodeCount !== undefined;
    if (
      hasExplicitEpisodeQueueOverride &&
      (!user.hasPermission(Permission.MANAGE_USERS) ||
        requestBody.mediaType !== MediaType.TV ||
        options.isAutoRequest)
    ) {
      throw new RequestPermissionError(
        'Only user managers can set an Episode Queue override for an interactive TV request.'
      );
    }
    let watchAheadUsesUserDefault = !hasExplicitEpisodeQueueOverride;
    let watchAheadEpisodeCount =
      requestBody.mediaType === MediaType.TV && !options.isAutoRequest
        ? hasExplicitEpisodeQueueOverride
          ? requestBody.watchAheadEpisodeCount!
          : (requestUser.settings?.episodeQueueDefaultEpisodeCount ?? 0)
        : 0;
    if (requesterTagOnly) {
      // This action changes only the requester's Servarr tag. The normal TV
      // watch-ahead selector describes acquisition scope and does not apply.
      watchAheadEpisodeCount = 0;
      watchAheadUsesUserDefault = true;
    }
    if (
      !Number.isSafeInteger(watchAheadEpisodeCount) ||
      watchAheadEpisodeCount < 0 ||
      watchAheadEpisodeCount > 5
    ) {
      throw new RequestPermissionError(
        'The requested episode queue must be between 0 and 5 episodes.'
      );
    }
    if (
      hasExplicitEpisodeQueueOverride &&
      watchAheadEpisodeCount > 0 &&
      !hasMediaRequestPermission(requestUser, MediaType.TV, requestBody.is4k)
    ) {
      throw new RequestPermissionError(
        'The request owner must have permission for the selected TV quality to use Episode Queue.'
      );
    }
    const isManagedRequestForAnotherUser =
      canSelectRequestUser && requestUser.id !== user.id;

    // Experience profiles can block request types (server-enforced, never a
    // grant). The request owner's profile applies; an admin acting for someone
    // is never limited, and an admin owner is exempt inside the helper.
    const experienceRequestType = mediaTypeToExperienceRequestType(
      requestBody.mediaType
    );
    const experienceBlocked =
      experienceRequestType && !isExperienceUserAdmin(user)
        ? requestTypeBlockedReason(requestUser, experienceRequestType)
        : undefined;
    if (experienceBlocked) {
      throw new RequestPermissionError(experienceBlocked);
    }

    if (
      requestBody.mediaType === MediaType.MOVIE &&
      !isManagedRequestForAnotherUser &&
      !hasMediaRequestPermission(
        requestUser,
        requestBody.mediaType,
        requestBody.is4k
      )
    ) {
      throw new RequestPermissionError(
        `You do not have permission to make ${
          requestBody.is4k ? '4K ' : ''
        }movie requests.`
      );
    } else if (
      requestBody.mediaType === MediaType.TV &&
      !isManagedRequestForAnotherUser &&
      !hasMediaRequestPermission(
        requestUser,
        requestBody.mediaType,
        requestBody.is4k
      )
    ) {
      throw new RequestPermissionError(
        `You do not have permission to make ${
          requestBody.is4k ? '4K ' : ''
        }series requests.`
      );
    } else if (
      requestBody.mediaType === MediaType.MUSIC &&
      !isManagedRequestForAnotherUser &&
      !hasMediaRequestPermission(requestUser, requestBody.mediaType)
    ) {
      throw new RequestPermissionError(
        'You do not have permission to make music requests.'
      );
    } else if (
      requestBody.mediaType === MediaType.BOOK &&
      !isManagedRequestForAnotherUser &&
      !hasMediaRequestPermission(requestUser, requestBody.mediaType)
    ) {
      throw new RequestPermissionError(
        'You do not have permission to make book requests.'
      );
    } else if (
      requestBody.mediaType === MediaType.COMIC &&
      !isManagedRequestForAnotherUser &&
      !hasMediaRequestPermission(requestUser, requestBody.mediaType)
    ) {
      throw new RequestPermissionError(
        'You do not have permission to make comic requests.'
      );
    } else if (
      requestBody.mediaType === MediaType.MAGAZINE &&
      !isManagedRequestForAnotherUser &&
      !hasMediaRequestPermission(requestUser, requestBody.mediaType)
    ) {
      throw new RequestPermissionError(
        'You do not have permission to make magazine requests.'
      );
    } else if (
      requestBody.mediaType === MediaType.SPORTS &&
      !isManagedRequestForAnotherUser &&
      !hasMediaRequestPermission(requestUser, requestBody.mediaType)
    ) {
      throw new RequestPermissionError(
        'You do not have permission to make sports requests.'
      );
    } else if (
      requestBody.mediaType === MediaType.ADULT &&
      !isManagedRequestForAnotherUser &&
      !hasMediaRequestPermission(requestUser, requestBody.mediaType)
    ) {
      throw new RequestPermissionError(
        'You do not have permission to make adult media requests.'
      );
    }

    if (requestBody.mediaType === MediaType.MAGAZINE) {
      const title = cleanMagazineTitle(String(requestBody.mediaId ?? ''));
      if (!title) {
        throw new Error('Magazine title must contain 1 to 256 characters.');
      }
      requestBody.mediaId = title;
    }

    if (
      canUseAdvancedRequestOptions(user) &&
      requestBody.serverId != null &&
      requestBody.mediaType !== MediaType.COMIC &&
      requestBody.mediaType !== MediaType.MAGAZINE &&
      requestBody.mediaType !== MediaType.SPORTS &&
      requestBody.mediaType !== MediaType.ADULT
    ) {
      const serviceName =
        requestBody.mediaType === MediaType.MOVIE
          ? 'Radarr'
          : requestBody.mediaType === MediaType.TV
            ? 'Sonarr'
            : requestBody.mediaType === MediaType.MUSIC
              ? settings.aurral.length > 0 || settings.droppedneedle.length > 0
                ? 'Music'
                : 'Lidarr'
              : 'Bookshelf';
      const selectedService =
        requestBody.mediaType === MediaType.MOVIE
          ? settings.radarr.find(({ id }) => id === requestBody.serverId)
          : requestBody.mediaType === MediaType.TV
            ? settings.sonarr.find(({ id }) => id === requestBody.serverId)
            : requestBody.mediaType === MediaType.MUSIC
              ? (settings.lidarr.find(
                  ({ id }) => id === requestBody.serverId
                ) ??
                settings.aurral.find(({ id }) => id === requestBody.serverId) ??
                settings.droppedneedle.find(
                  ({ id }) => id === requestBody.serverId
                ))
              : settings.readarr.find(({ id }) => id === requestBody.serverId);
      if (!selectedService) {
        throw new ServiceConfigurationError(
          `Selected ${serviceName} server does not exist.`
        );
      }
      if (
        (requestBody.mediaType === MediaType.MOVIE ||
          requestBody.mediaType === MediaType.TV) &&
        Boolean('is4k' in selectedService && selectedService.is4k) !==
          Boolean(requestBody.is4k)
      ) {
        throw new ServiceConfigurationError(
          `Selected ${serviceName} server does not match the requested quality tier.`
        );
      }
      if (
        requestBody.mediaType === MediaType.BOOK &&
        !readarrServiceSupportsFormat(
          selectedService as ReadarrSettings,
          requestBody.format === 'audiobook' ? 'audiobook' : 'ebook'
        )
      ) {
        throw new ServiceConfigurationError(
          `Selected Bookshelf server is not configured for ${
            requestBody.format === 'audiobook' ? 'audiobook' : 'ebook'
          }.`
        );
      }
    }

    if (
      requestBody.mediaType === MediaType.ADULT &&
      canUseAdvancedRequestOptions(user) &&
      requestBody.serverId != null &&
      !settings.whisparr.some(({ id }) => id === requestBody.serverId)
    ) {
      throw new ServiceConfigurationError(
        'Selected Whisparr server does not exist.'
      );
    }

    const quotas = await requestUser.getQuota();
    const exchange = requestBody.tradeMovie;
    if (
      exchange &&
      (!quotas.movie.restricted ||
        quotas.movie.limit !== quotas.movie.used ||
        requestUser.id !== user.id)
    ) {
      throw new QuotaRestrictedError(
        'Your quota changed. Review the request again.'
      );
    }
    let quotaException = false;

    const ensureNoPendingQuotaException = async (
      mediaType: MediaType.MOVIE | MediaType.TV
    ): Promise<void> => {
      if (!quotaException) {
        return;
      }

      const pendingException = await requestRepository
        .createQueryBuilder('request')
        .innerJoin('request.requestedBy', 'requestedBy')
        .select('request.id')
        .where('requestedBy.id = :userId', {
          userId: requestUser.id,
        })
        .andWhere('request.type = :mediaType', { mediaType })
        .andWhere('request.status = :status', {
          status: MediaRequestStatus.PENDING,
        })
        .andWhere('request.quotaException = :quotaException', {
          quotaException: true,
        })
        .getOne();

      if (pendingException) {
        throw new QuotaExceptionAlreadyPendingError(
          `A ${mediaType === MediaType.MOVIE ? 'movie' : 'TV'} quota exception is already awaiting approval.`
        );
      }
    };

    const canBypassQuota = requestUser.hasPermission(
      Permission.MANAGE_REQUESTS
    );
    const quotaForMediaType = (mediaType: MediaType) => {
      switch (mediaType) {
        case MediaType.MOVIE:
          return quotas.movie;
        case MediaType.TV:
          return quotas.tv;
        case MediaType.MUSIC:
          return quotas.music;
        case MediaType.BOOK:
          return quotas.book;
        case MediaType.COMIC:
          return quotas.comic;
        case MediaType.MAGAZINE:
          return quotas.magazine;
        case MediaType.ADULT:
          return quotas.adult;
        case MediaType.SPORTS:
          return quotas.tv;
        default:
          return undefined;
      }
    };
    const ignoreQuota =
      requestBody.ignoreQuota === true &&
      canBypassQuota &&
      (quotaForMediaType(requestBody.mediaType)?.limit ?? 0) > 0;

    if (!ignoreQuota) {
      if (requestBody.ignoreQuota && !canBypassQuota) {
        throw new RequestPermissionError(
          'You do not have permission to bypass user quota limits.'
        );
      } else if (
        requestBody.mediaType === MediaType.MOVIE &&
        quotas.movie.restricted
      ) {
        if (!canRequestQuotaApproval && !exchange) {
          throw new QuotaRestrictedError('Movie Quota exceeded.');
        }
        quotaException = !exchange;
      } else if (
        requestBody.mediaType === MediaType.TV &&
        quotas.tv.restricted
      ) {
        if (!canRequestQuotaApproval) {
          throw new QuotaRestrictedError('Series Quota exceeded.');
        }
        quotaException = true;
      } else if (
        requestBody.mediaType === MediaType.MUSIC &&
        quotas.music.restricted
      ) {
        throw new QuotaRestrictedError('Music Quota exceeded.');
      } else if (
        requestBody.mediaType === MediaType.BOOK &&
        quotas.book.restricted
      ) {
        throw new QuotaRestrictedError('Book Quota exceeded.');
      } else if (
        requestBody.mediaType === MediaType.COMIC &&
        quotas.comic.restricted
      ) {
        throw new QuotaRestrictedError('Comic Quota exceeded.');
      } else if (
        requestBody.mediaType === MediaType.MAGAZINE &&
        quotas.magazine.restricted
      ) {
        throw new QuotaRestrictedError('Magazine Quota exceeded.');
      } else if (
        requestBody.mediaType === MediaType.ADULT &&
        quotas.adult.restricted
      ) {
        throw new QuotaRestrictedError('Adult media request quota exceeded.');
      } else if (
        requestBody.mediaType === MediaType.SPORTS &&
        quotas.tv.restricted
      ) {
        throw new QuotaRestrictedError('TV and sports request quota exceeded.');
      }
    }

    if (requestBody.mediaType === MediaType.MOVIE) {
      await ensureNoPendingQuotaException(MediaType.MOVIE);
    }

    // Canonical media admission must precede Servarr admission. Media mutation
    // paths use that order too; reversing it here can deadlock two PostgreSQL
    // instances when a request races a service-backed media mutation.
    if (
      requestBody.mediaType === MediaType.MUSIC &&
      !options.resolvedMusicMbId
    ) {
      const musicMbId = normalizeMusicBrainzId(
        await resolveMusicReleaseGroupId(
          requestBody.mediaId.toString(),
          listenbrainz,
          musicbrainz
        )
      );

      return runWithRequestAdmission(
        [`request-canonical:music:${musicMbId}`],
        () =>
          this.requestUnlocked(requestBody, user, {
            ...options,
            resolvedMusicMbId: musicMbId,
          })
      );
    }

    if (requestBody.mediaType === MediaType.BOOK && !options.resolvedBook) {
      const submittedBookId = requestBody.mediaId.toString();
      const bookshelfBook = parseBookshelfBookId(submittedBookId);
      const openLibraryId = bookshelfBook
        ? submittedBookId
        : normalizeOpenLibraryWorkId(submittedBookId);
      const editions = bookshelfBook
        ? { size: 0, entries: [] }
        : await openLibrary.getWorkEditions(openLibraryId).catch(() => ({
            size: 0,
            entries: [],
          }));
      if (!bookshelfBook) await openLibrary.getWork(openLibraryId);
      const openLibraryEditionId =
        requestBody.editionId && !bookshelfBook
          ? normalizeOpenLibraryEditionId(requestBody.editionId.toString())
          : undefined;
      // A ChaptarrNG work keeps the bare catalog id it was first stored under
      // (bookshelf:1:459744) next to the qualified one (bookshelf:1:hc:459744);
      // either spelling must reuse the same media row.
      const bookshelfAliases = bookshelfBook
        ? (
            (
              await expandBookshelfBookIds(
                [submittedBookId],
                settings.readarr,
                {
                  detect: true,
                }
              ).catch(() => new Map<string, string[]>())
            ).get(submittedBookId) ?? []
          ).filter((alias) => alias !== submittedBookId)
        : [];
      const maxIsbnCandidates =
        MAX_BOOK_REQUEST_IDENTIFIER_CANDIDATES -
        1 -
        bookshelfAliases.length -
        (openLibraryEditionId ? 1 : 0);
      const normalizedIsbns = new Set<string>();
      const addIsbn = (value?: string) => {
        if (normalizedIsbns.size >= maxIsbnCandidates) {
          return;
        }
        const normalized = normalizeValidIsbn(value);
        if (normalized) {
          normalizedIsbns.add(normalized);
        }
      };
      addIsbn(requestBody.isbn13);
      for (const edition of editions.entries.slice(0, 100)) {
        for (const isbn of edition.isbn_13 ?? []) {
          addIsbn(isbn);
        }
        for (const isbn of edition.isbn_10 ?? []) {
          addIsbn(isbn);
        }
        if (normalizedIsbns.size >= maxIsbnCandidates) {
          break;
        }
      }

      const resolvedBook: ResolvedBookRequest = {
        openLibraryId,
        identifierCandidates: [
          {
            provider: bookshelfBook
              ? MediaIdentifierProvider.BOOKSHELF
              : MediaIdentifierProvider.OPENLIBRARY,
            value: openLibraryId,
            canonical: true,
          },
          ...bookshelfAliases.map((value) => ({
            provider: MediaIdentifierProvider.BOOKSHELF,
            value,
            canonical: false,
          })),
          ...[...normalizedIsbns].map((isbn) => ({
            provider: MediaIdentifierProvider.ISBN,
            value: isbn,
            canonical: false,
          })),
          ...(openLibraryEditionId
            ? [
                {
                  provider: MediaIdentifierProvider.OPENLIBRARY_EDITION,
                  value: openLibraryEditionId,
                  canonical: false,
                },
              ]
            : []),
        ],
      };

      return runWithRequestAdmission(
        resolvedBook.identifierCandidates.map(
          (identifier) =>
            `request-canonical:book:${identifier.provider}:${identifier.value}`
        ),
        () =>
          this.requestUnlocked(requestBody, user, {
            ...options,
            resolvedBook,
          })
      );
    }

    if (!options.serviceAdmissionGranted) {
      const useAdvancedOptions = canUseAdvancedRequestOptions(user);
      const bookshelfCatalogServiceId = parseBookshelfBookId(
        requestBody.mediaId?.toString() ?? ''
      )?.serviceId;
      const selectedBookshelf =
        useAdvancedOptions && requestBody.serverId != null
          ? settings.readarr.find(
              (service) => service.id === requestBody.serverId
            )
          : undefined;
      const defaultBookshelfFor = (serviceType: 'ebook' | 'audiobook') =>
        defaultBookServiceFor(serviceType, bookshelfCatalogServiceId);
      const services: {
        serviceType: ServarrServiceType;
        serviceId: number;
      }[] = [];
      const addService = (
        serviceType: ServarrServiceType,
        serviceId: number | null | undefined
      ) => {
        if (
          serviceId != null &&
          !services.some(
            (service) =>
              service.serviceType === serviceType &&
              service.serviceId === serviceId
          )
        ) {
          services.push({ serviceType, serviceId });
        }
      };

      if (requestBody.mediaType === MediaType.MOVIE) {
        addService(
          'radarr',
          useAdvancedOptions && requestBody.serverId != null
            ? requestBody.serverId
            : (settings.radarr.find(
                ({ is4k, isDefault }) =>
                  isDefault && Boolean(is4k) === Boolean(requestBody.is4k)
              )?.id ??
                settings.radarr.find(
                  ({ is4k }) => Boolean(is4k) === Boolean(requestBody.is4k)
                )?.id)
        );
      } else if (requestBody.mediaType === MediaType.TV) {
        addService(
          'sonarr',
          useAdvancedOptions && requestBody.serverId != null
            ? requestBody.serverId
            : (settings.sonarr.find(
                ({ is4k, isDefault }) =>
                  isDefault && Boolean(is4k) === Boolean(requestBody.is4k)
              )?.id ??
                settings.sonarr.find(
                  ({ is4k }) => Boolean(is4k) === Boolean(requestBody.is4k)
                )?.id)
        );
      } else if (requestBody.mediaType === MediaType.SPORTS) {
        addService(
          'sportarr',
          useAdvancedOptions && requestBody.serverId != null
            ? requestBody.serverId
            : (
                settings.sportarr.find(({ isDefault }) => isDefault) ??
                settings.sportarr[0]
              )?.id
        );
      } else if (requestBody.mediaType === MediaType.MUSIC) {
        const requestedServerId =
          useAdvancedOptions && requestBody.serverId != null
            ? requestBody.serverId
            : undefined;
        const requestedLidarr =
          requestedServerId != null &&
          (!requestDestinationPreferenceServiceType ||
            requestDestinationPreferenceServiceType === 'lidarr')
            ? settings.lidarr.find(({ id }) => id === requestedServerId)
            : undefined;
        const requestedAurral =
          requestedServerId != null &&
          !requestedLidarr &&
          (!requestDestinationPreferenceServiceType ||
            requestDestinationPreferenceServiceType === 'aurral')
            ? settings.aurral.find(({ id }) => id === requestedServerId)
            : undefined;
        const requestedDroppedNeedle =
          requestedServerId != null &&
          !requestedLidarr &&
          !requestedAurral &&
          (!requestDestinationPreferenceServiceType ||
            requestDestinationPreferenceServiceType === 'droppedneedle')
            ? settings.droppedneedle.find(({ id }) => id === requestedServerId)
            : undefined;
        if (requestedLidarr) {
          addService('lidarr', requestedLidarr.id);
        } else if (requestedAurral) {
          addService('aurral', requestedAurral.id);
        } else if (requestedDroppedNeedle) {
          addService('droppedneedle', requestedDroppedNeedle.id);
        } else if (requestedServerId == null) {
          const defaultAurral = settings.aurral.find((a) => a.isDefault);
          const defaultDroppedNeedle = settings.droppedneedle.find(
            (d) => d.isDefault
          );
          const defaultLidarr = settings.lidarr.find((l) => l.isDefault);
          if (defaultAurral) {
            addService('aurral', defaultAurral.id);
          } else if (defaultDroppedNeedle) {
            addService('droppedneedle', defaultDroppedNeedle.id);
          } else if (defaultLidarr) {
            addService('lidarr', defaultLidarr.id);
          } else if (
            settings.aurral.length > 0 &&
            settings.lidarr.length === 0
          ) {
            addService('aurral', settings.aurral[0].id);
          } else if (
            settings.droppedneedle.length > 0 &&
            settings.lidarr.length === 0
          ) {
            addService('droppedneedle', settings.droppedneedle[0].id);
          } else {
            const firstMusicService =
              settings.lidarr[0] ??
              settings.aurral[0] ??
              settings.droppedneedle[0];
            if (firstMusicService) {
              addService(
                settings.lidarr.includes(firstMusicService as never)
                  ? 'lidarr'
                  : settings.aurral.includes(firstMusicService as never)
                    ? 'aurral'
                    : 'droppedneedle',
                firstMusicService.id
              );
            }
          }
        }
      } else if (requestBody.mediaType === MediaType.ADULT) {
        addService(
          'whisparr',
          useAdvancedOptions && requestBody.serverId != null
            ? requestBody.serverId
            : (
                settings.whisparr.find(({ isDefault }) => isDefault) ??
                settings.whisparr[0]
              )?.id
        );
      } else if (requestBody.mediaType === MediaType.COMIC) {
        const requestedServerId =
          useAdvancedOptions && requestBody.serverId != null
            ? requestBody.serverId
            : undefined;
        const requestedMylar =
          requestedServerId != null &&
          (!requestDestinationPreferenceServiceType ||
            requestDestinationPreferenceServiceType === 'mylar')
            ? settings.mylar.find(({ id }) => id === requestedServerId)
            : undefined;
        const requestedKapowarr =
          requestedServerId != null &&
          !requestedMylar &&
          (!requestDestinationPreferenceServiceType ||
            requestDestinationPreferenceServiceType === 'kapowarr')
            ? settings.kapowarr.find(({ id }) => id === requestedServerId)
            : undefined;
        const requestedBackIssue =
          requestedServerId != null &&
          !requestedMylar &&
          !requestedKapowarr &&
          (!requestDestinationPreferenceServiceType ||
            requestDestinationPreferenceServiceType === 'backissue')
            ? settings.backissue.find(({ id }) => id === requestedServerId)
            : undefined;

        if (requestedMylar) {
          addService('mylar', requestedMylar.id);
        } else if (requestedKapowarr) {
          addService('kapowarr', requestedKapowarr.id);
        } else if (requestedBackIssue) {
          addService('backissue', requestedBackIssue.id);
        } else if (requestedServerId == null) {
          const defaultMylar = settings.mylar.find((m) => m.isDefault);
          const defaultKapowarr = settings.kapowarr.find((k) => k.isDefault);
          const defaultBackIssue = settings.backissue.find((b) => b.isDefault);
          if (defaultMylar) {
            addService('mylar', defaultMylar.id);
          } else if (defaultKapowarr) {
            addService('kapowarr', defaultKapowarr.id);
          } else if (defaultBackIssue) {
            addService('backissue', defaultBackIssue.id);
          } else if (settings.mylar[0]) {
            addService('mylar', settings.mylar[0].id);
          } else if (settings.kapowarr[0]) {
            addService('kapowarr', settings.kapowarr[0].id);
          } else if (settings.backissue[0]) {
            addService('backissue', settings.backissue[0].id);
          }
        }
        // A requested serverId matching neither array locks nothing here;
        // the creation block below raises the real ServiceConfigurationError.
      } else {
        const format = requestBody.format ?? 'ebook';
        if (format === 'both') {
          addService(
            'readarr',
            (selectedBookshelf &&
            readarrServiceSupportsFormat(selectedBookshelf, 'ebook')
              ? selectedBookshelf
              : defaultBookshelfFor('ebook')
            )?.id
          );
          addService(
            'readarr',
            (selectedBookshelf &&
            readarrServiceSupportsFormat(selectedBookshelf, 'audiobook')
              ? selectedBookshelf
              : defaultBookshelfFor('audiobook')
            )?.id
          );
        } else {
          addService(
            'readarr',
            (selectedBookshelf &&
            readarrServiceSupportsFormat(
              selectedBookshelf,
              format === 'audiobook' ? 'audiobook' : 'ebook'
            )
              ? selectedBookshelf
              : defaultBookshelfFor(
                  format === 'audiobook' ? 'audiobook' : 'ebook'
                )
            )?.id
          );
        }
      }

      if (services.length > 0) {
        return runWithServarrServiceAdmission(services, () =>
          this.requestUnlocked(requestBody, user, {
            ...options,
            serviceAdmissionGranted: true,
          })
        );
      }
    }

    if (requestBody.mediaType === MediaType.MUSIC) {
      const musicMbId = options.resolvedMusicMbId!;

      const blocklistedAlbum = await getRepository(Blocklist).findOne({
        where: {
          externalId: musicMbId,
          mediaType: MediaType.MUSIC,
        },
      });

      if (blocklistedAlbum) {
        logger.warn('Request for music blocked due to being blocklisted', {
          mbId: musicMbId,
          label: 'Media Request',
        });

        throw new BlocklistedMediaError('This album is blocklisted.');
      }

      let media = await mediaRepository.findOne({
        where: { mbId: musicMbId, mediaType: MediaType.MUSIC },
      });

      if (!media) {
        media = new Media({
          tmdbId: 0,
          mbId: musicMbId,
          status: MediaStatus.PENDING,
          status4k: MediaStatus.UNKNOWN,
          mediaType: MediaType.MUSIC,
        });
      } else if (media.status === MediaStatus.BLOCKLISTED) {
        logger.warn('Request for music blocked due to being blocklisted', {
          mbId: musicMbId,
          label: 'Media Request',
        });

        throw new BlocklistedMediaError('This album is blocklisted.');
      } else if (media.status === MediaStatus.UNKNOWN) {
        media.status = MediaStatus.PENDING;
      }

      const useAdvancedOptions = canUseAdvancedRequestOptions(user);
      const useOverrides = !useAdvancedOptions;

      const defaultLidarr = settings.lidarr.find((lidarr) => lidarr.isDefault);
      const defaultAurral = settings.aurral.find((aurral) => aurral.isDefault);
      const defaultDroppedNeedle = settings.droppedneedle.find(
        (dn) => dn.isDefault
      );
      const requestedServerId = useAdvancedOptions
        ? requestBody.serverId
        : undefined;
      const requestedLidarr =
        requestedServerId !== undefined &&
        requestedServerId !== null &&
        (!requestDestinationPreferenceServiceType ||
          requestDestinationPreferenceServiceType === 'lidarr')
          ? settings.lidarr.find((lidarr) => lidarr.id === requestedServerId)
          : undefined;
      const requestedAurral =
        requestedServerId !== undefined &&
        requestedServerId !== null &&
        !requestedLidarr &&
        (!requestDestinationPreferenceServiceType ||
          requestDestinationPreferenceServiceType === 'aurral')
          ? settings.aurral.find((aurral) => aurral.id === requestedServerId)
          : undefined;
      const requestedDroppedNeedle =
        requestedServerId !== undefined &&
        requestedServerId !== null &&
        !requestedLidarr &&
        !requestedAurral &&
        (!requestDestinationPreferenceServiceType ||
          requestDestinationPreferenceServiceType === 'droppedneedle')
          ? settings.droppedneedle.find((dn) => dn.id === requestedServerId)
          : undefined;

      if (
        requestedServerId !== undefined &&
        requestedServerId !== null &&
        !requestedLidarr &&
        !requestedAurral &&
        !requestedDroppedNeedle
      ) {
        throw new ServiceConfigurationError(
          settings.aurral.length > 0 || settings.droppedneedle.length > 0
            ? 'Selected music server does not exist.'
            : 'Selected Lidarr server does not exist.'
        );
      }

      const fallbackMusicService =
        !defaultAurral && !defaultDroppedNeedle && !defaultLidarr
          ? settings.lidarr[0]
            ? { serviceType: 'lidarr' as const, server: settings.lidarr[0] }
            : settings.aurral[0]
              ? { serviceType: 'aurral' as const, server: settings.aurral[0] }
              : settings.droppedneedle[0]
                ? {
                    serviceType: 'droppedneedle' as const,
                    server: settings.droppedneedle[0],
                  }
                : undefined
          : undefined;

      if (
        !defaultLidarr &&
        !defaultAurral &&
        !defaultDroppedNeedle &&
        !fallbackMusicService &&
        requestedServerId == null
      ) {
        throw new ServiceConfigurationError('No music server is configured.');
      }

      const selectedMusicService:
        | { serviceType: 'lidarr'; server: (typeof settings.lidarr)[number] }
        | { serviceType: 'aurral'; server: (typeof settings.aurral)[number] }
        | {
            serviceType: 'droppedneedle';
            server: (typeof settings.droppedneedle)[number];
          } = requestedLidarr
        ? { serviceType: 'lidarr', server: requestedLidarr }
        : requestedAurral
          ? { serviceType: 'aurral', server: requestedAurral }
          : requestedDroppedNeedle
            ? { serviceType: 'droppedneedle', server: requestedDroppedNeedle }
            : defaultAurral
              ? { serviceType: 'aurral', server: defaultAurral }
              : defaultDroppedNeedle
                ? { serviceType: 'droppedneedle', server: defaultDroppedNeedle }
                : defaultLidarr
                  ? { serviceType: 'lidarr', server: defaultLidarr }
                  : fallbackMusicService!;

      const serverId = selectedMusicService.server.id;
      const isAurral =
        selectedMusicService.serviceType === 'aurral' ||
        selectedMusicService.serviceType === 'droppedneedle';
      const selectedLidarr =
        selectedMusicService.serviceType === 'lidarr'
          ? selectedMusicService.server
          : undefined;
      let rootFolder = isAurral
        ? undefined
        : useAdvancedOptions
          ? (requestBody.rootFolder ?? selectedLidarr?.activeDirectory)
          : selectedLidarr?.activeDirectory;
      let profileId = isAurral
        ? undefined
        : useAdvancedOptions
          ? (requestBody.profileId ?? selectedLidarr?.activeProfileId)
          : selectedLidarr?.activeProfileId;
      const metadataProfileId = isAurral
        ? undefined
        : useAdvancedOptions && requestBody.metadataProfileId !== undefined
          ? requestBody.metadataProfileId
          : selectedLidarr?.activeMetadataProfileId;
      let tags = isAurral
        ? undefined
        : useAdvancedOptions
          ? (requestBody.tags ?? selectedLidarr?.tags)
          : selectedLidarr?.tags;

      if (useOverrides && !isAurral) {
        const overrideRules = await getRepository(OverrideRule).find({
          where: { lidarrServiceId: serverId },
        });
        const prioritizedRule = selectMostSpecificOverrideRule(
          overrideRules.filter((rule) =>
            overrideRuleMatchesUser(rule, requestUser.id)
          ),
          ['users']
        );

        if (prioritizedRule?.rootFolder) {
          rootFolder = prioritizedRule.rootFolder;
        }
        const overrideProfileId = prioritizedRule
          ? getOverrideRuleProfileId(prioritizedRule)
          : undefined;
        if (overrideProfileId !== undefined) {
          profileId = overrideProfileId;
        }
        const overrideTags = prioritizedRule
          ? getOverrideRuleTagIds(prioritizedRule)
          : [];
        if (overrideTags.length > 0) {
          tags = [...new Set([...(tags || []), ...overrideTags])];
        }
      }

      const selectedDestination: RequestDestination | undefined =
        serverId === undefined
          ? undefined
          : {
              serviceType: selectedMusicService.serviceType,
              format: 'music',
              serverId,
              profileId: profileId ?? null,
              metadataProfileId: metadataProfileId ?? null,
              rootFolder: rootFolder ?? null,
            };
      const destinationRequests = media.id
        ? await requestRepository
            .createQueryBuilder('request')
            .leftJoinAndSelect('request.requestedBy', 'requestedBy')
            .select([
              'request.id',
              'request.status',
              'request.type',
              'request.serverId',
              'request.profileId',
              'request.metadataProfileId',
              'request.rootFolder',
              'request.serviceTargets',
              'requestedBy.id',
            ])
            .innerJoin('request.media', 'requestMedia')
            .where('requestMedia.id = :mediaId', { mediaId: media.id })
            .getMany()
        : [];
      const selectedDestinationAlreadyAvailable =
        !!selectedDestination &&
        isDestinationAvailableInTargets(
          destinationRequests,
          selectedDestination
        );

      if (
        ((!selectedDestination ||
          !hasTrackedAvailableDestination(
            destinationRequests,
            selectedDestination
          )) &&
          media.status === MediaStatus.AVAILABLE &&
          (media.serviceId == null || media.serviceId === serverId)) ||
        selectedDestinationAlreadyAvailable
      ) {
        throw new DuplicateMediaRequestError(
          'This album is already available on the selected service.'
        );
      }

      const promotablePendingRequest = selectedDestination
        ? findPromotablePendingRequest(
            destinationRequests,
            [selectedDestination],
            user,
            MediaType.MUSIC
          )
        : undefined;
      if (promotablePendingRequest) {
        return promotePendingRequest(promotablePendingRequest, user);
      }

      const hasActiveRequestForTarget =
        !!selectedDestination &&
        isDestinationCoveredByActiveRequest(
          destinationRequests,
          selectedDestination
        );

      if (hasActiveRequestForTarget) {
        throw new DuplicateMediaRequestError(
          'Request for this album already exists for the selected service.'
        );
      }

      const autoApproved = hasAutoApprovePermission(
        requestUser.permissions,
        'music'
      );

      const request = new MediaRequest({
        type: MediaType.MUSIC,
        media,
        // The MusicBrainz release the person chose (standard, deluxe, ...).
        variantKey: requestBody.variantKey,
        requestedBy: requestUser,
        status: autoApproved
          ? MediaRequestStatus.APPROVED
          : MediaRequestStatus.PENDING,
        modifiedBy: autoApproved ? user : undefined,
        is4k: false,
        serverId,
        profileId,
        metadataProfileId,
        rootFolder,
        tags,
        serviceTargets:
          serverId === undefined
            ? []
            : [
                {
                  serviceType: selectedMusicService.serviceType,
                  format: 'music',
                  serverId,
                  profileId: profileId ?? null,
                  metadataProfileId: metadataProfileId ?? null,
                  rootFolder: rootFolder ?? null,
                  tags: tags ?? null,
                  status: MediaStatus.PENDING,
                },
              ],
        isAutoRequest: options.isAutoRequest ?? false,
        ignoreQuota,
      });

      return dataSource.transaction(async (manager) => {
        const savedMedia = await manager.getRepository(Media).save(media!);
        request.media = savedMedia;
        return saveRequestWithFreshMedia(manager, request);
      });
    }

    if (requestBody.mediaType === MediaType.BOOK) {
      const resolvedBook = options.resolvedBook!;

      const { openLibraryId, identifierCandidates } = resolvedBook;
      const blocklistedBook = await getRepository(Blocklist).findOne({
        where: identifierCandidates.map((identifier) => ({
          externalId: identifier.value,
          mediaType: MediaType.BOOK,
        })),
      });

      if (blocklistedBook) {
        logger.warn('Request for book blocked due to being blocklisted', {
          openLibraryId,
          label: 'Media Request',
        });

        throw new BlocklistedMediaError('This book is blocklisted.');
      }

      const existingIdentifiers = await mediaIdentifierRepository.find({
        where: identifierCandidates.map((identifier) => ({
          provider: identifier.provider,
          value: identifier.value,
        })),
        relations: { media: true },
        relationLoadStrategy: 'query',
        order: { id: 'ASC' },
      });
      const existingIdentifier = identifierCandidates
        .map((candidate) =>
          existingIdentifiers.find(
            (identifier) =>
              identifier.provider === candidate.provider &&
              identifier.value === candidate.value &&
              identifier.media.mediaType === MediaType.BOOK
          )
        )
        .find((identifier) => identifier !== undefined);

      let media = existingIdentifier?.media;
      const requestedBookFormat = requestBody.format ?? 'ebook';

      if (!media) {
        media = new Media({
          tmdbId: 0,
          status: MediaStatus.PENDING,
          status4k: MediaStatus.UNKNOWN,
          mediaType: MediaType.BOOK,
        });
      } else if (media.status === MediaStatus.BLOCKLISTED) {
        logger.warn('Request for book blocked due to being blocklisted', {
          openLibraryId,
          label: 'Media Request',
        });

        throw new BlocklistedMediaError('This book is blocklisted.');
      } else if (media.status === MediaStatus.UNKNOWN) {
        media.status = MediaStatus.PENDING;
      }

      const requestedServiceType =
        requestedBookFormat === 'audiobook' ? 'audiobook' : 'ebook';
      const useAdvancedOptions = canUseAdvancedRequestOptions(user);
      const requestedServerId = useAdvancedOptions
        ? requestBody.serverId
        : undefined;
      const requestedServer = settings.readarr.find(
        (readarr) => readarr.id === requestedServerId
      );

      if (
        requestedServerId !== undefined &&
        requestedServerId !== null &&
        !requestedServer
      ) {
        throw new ServiceConfigurationError(
          'Selected Bookshelf server does not exist.'
        );
      }

      if (
        requestedServerId !== undefined &&
        requestedServerId !== null &&
        requestedServer &&
        !readarrServiceSupportsFormat(requestedServer, requestedServiceType)
      ) {
        throw new ServiceConfigurationError(
          `Selected Bookshelf server is not configured for ${requestedServiceType}.`
        );
      }

      const bookshelfCatalogServiceId = parseBookshelfBookId(
        requestBody.mediaId?.toString() ?? ''
      )?.serviceId;
      const findBookshelfService = (serviceType: 'ebook' | 'audiobook') =>
        defaultBookServiceFor(serviceType, bookshelfCatalogServiceId);
      const defaultReadarr = findBookshelfService(requestedServiceType);
      const defaultEbookReadarr = findBookshelfService('ebook');
      const defaultAudiobookReadarr = findBookshelfService('audiobook');

      if (requestedBookFormat === 'both') {
        if (
          !(requestedServer ?? defaultEbookReadarr) ||
          (!(
            requestedServer &&
            readarrServiceSupportsFormat(requestedServer, 'audiobook')
          ) &&
            !defaultAudiobookReadarr)
        ) {
          throw new ServiceConfigurationError(
            'Both book formats require default ebook and audiobook Bookshelf servers.'
          );
        }
      } else if (!defaultReadarr && requestedServerId == null) {
        throw new ServiceConfigurationError(
          `No default Bookshelf server configured for ${requestedServiceType}.`
        );
      }

      const selectedReadarr =
        requestedServer &&
        readarrServiceSupportsFormat(requestedServer, requestedServiceType)
          ? requestedServer
          : defaultReadarr;

      const createBookTarget = (
        service: ReadarrSettings,
        format: 'ebook' | 'audiobook',
        allowOverrides: boolean
      ): MediaRequestServiceTarget => ({
        serviceType: 'readarr',
        format,
        serverId: service.id,
        profileId:
          allowOverrides && useAdvancedOptions
            ? (requestBody.profileId ?? service.activeProfileId)
            : service.activeProfileId,
        metadataProfileId:
          allowOverrides &&
          useAdvancedOptions &&
          requestBody.metadataProfileId !== undefined
            ? requestBody.metadataProfileId
            : (service.activeMetadataProfileId ?? null),
        rootFolder:
          allowOverrides && useAdvancedOptions
            ? (requestBody.rootFolder ?? service.activeDirectory)
            : service.activeDirectory,
        tags:
          allowOverrides && useAdvancedOptions
            ? (requestBody.tags ?? service.tags ?? null)
            : (service.tags ?? null),
        status: MediaStatus.PENDING,
      });
      const bookTargets: MediaRequestServiceTarget[] = [];
      if (requestedBookFormat === 'both') {
        const ebookService =
          (requestedServer &&
          readarrServiceSupportsFormat(requestedServer, 'ebook')
            ? requestedServer
            : undefined) ?? defaultEbookReadarr;
        if (ebookService) {
          bookTargets.push(createBookTarget(ebookService, 'ebook', true));
        }
        const audiobookService =
          (requestedServer &&
          readarrServiceSupportsFormat(requestedServer, 'audiobook')
            ? requestedServer
            : undefined) ?? defaultAudiobookReadarr;
        if (audiobookService) {
          bookTargets.push(
            createBookTarget(
              audiobookService,
              'audiobook',
              audiobookService.id === requestedServer?.id
            )
          );
        }
      } else if (selectedReadarr) {
        bookTargets.push(
          createBookTarget(
            selectedReadarr,
            requestedBookFormat === 'audiobook' ? 'audiobook' : 'ebook',
            true
          )
        );
      }

      const destinationRequests = media.id
        ? await requestRepository
            .createQueryBuilder('request')
            .leftJoinAndSelect('request.requestedBy', 'requestedBy')
            .select([
              'request.id',
              'request.status',
              'request.type',
              'request.serverId',
              'request.profileId',
              'request.metadataProfileId',
              'request.rootFolder',
              'request.bookFormat',
              'request.preferredEditionId',
              'request.serviceTargets',
              'requestedBy.id',
            ])
            .where('request.media = :mediaId', { mediaId: media.id })
            .getMany()
        : [];
      // Verify the exact performance at the resolved destination before bypassing
      // work-level availability. Client edition IDs are never authority.
      let preferredEditionId = requestBody.preferredEditionId;
      let verifiedBookLanguage: string | undefined;
      const languageRestricted = allowedBookLanguages().length > 0;
      if (languageRestricted && requestedBookFormat === 'both') {
        throw new RequestPermissionError(
          'Choose one book format so its edition language can be verified.'
        );
      }

      if (
        isProviderBookEdition(preferredEditionId) &&
        requestedBookFormat === 'both'
      ) {
        throw new ServiceConfigurationError(
          'A specific edition requires a single book format.'
        );
      }
      let hasEditionChoice = isProviderBookEdition(preferredEditionId);
      if (requestBody.editionPolicy === 'alongside' && !hasEditionChoice) {
        throw new ServiceConfigurationError(
          'Choose one book format and a specific edition to add alongside.'
        );
      }
      if (hasEditionChoice || languageRestricted) {
        const expectedWork = parseBookshelfBookId(
          requestBody.mediaId.toString()
        )
          ? undefined
          : await openLibrary.getWork(openLibraryId);
        const expectedTitle = expectedWork?.title;
        const authorKey = expectedWork?.authors?.[0]?.author?.key;
        const expectedAuthor = authorKey
          ? (
              await openLibrary.getAuthor(
                normalizeOpenLibraryAuthorId(authorKey)
              )
            )?.name
          : undefined;
        const comparison = await compareBookEditions({
          title: expectedTitle,
          author: expectedAuthor,
          mediaId: media.id,
          bookId: requestBody.mediaId.toString(),
          serverId: selectedReadarr?.id,
          format: requestedServiceType,
          term:
            requestBody.preferredIsbn13 ||
            requestBody.isbn13 ||
            parseBookshelfBookId(requestBody.mediaId.toString())
              ?.foreignBookId ||
            expectedTitle ||
            requestBody.mediaId.toString(),
        });
        const selectedEdition = hasEditionChoice
          ? comparison.editions.find((edition) =>
              // hc:33078575, 33078575 and hc:edition:33078575-audiobook all
              // name one edition; strict equality rejected valid picks.
              sameEditionId(edition.id, preferredEditionId)
            )
          : comparison.editions.find(
              (edition) =>
                edition.requestable !== false &&
                !edition.owned &&
                bookLanguageAllowed([edition.language])
            );
        if (
          languageRestricted &&
          (!selectedEdition || !bookLanguageAllowed([selectedEdition.language]))
        ) {
          throw new RequestPermissionError(
            'This edition is not in an allowed book language, or its language could not be verified. Choose an allowed edition.'
          );
        }
        verifiedBookLanguage = selectedEdition?.language;
        if (languageRestricted && selectedEdition) {
          preferredEditionId = selectedEdition.id;
          requestBody.preferredEditionId = preferredEditionId;
          hasEditionChoice = true;
        }
        if (!selectedEdition || selectedEdition.requestable === false)
          throw new ServiceConfigurationError(
            'The selected edition could not be verified for this book and destination.'
          );
        if (selectedEdition.owned)
          throw new DuplicateMediaRequestError(
            'This exact edition is already available.'
          );
        if (
          requestBody.editionPolicy === 'alongside' &&
          !comparison.supportsAlongside
        ) {
          throw new ServiceConfigurationError(
            'This destination cannot keep another edition alongside the existing one.'
          );
        }
      }
      const editionRequests = hasEditionChoice
        ? destinationRequests.filter((request) =>
            sameEditionId(request.preferredEditionId, preferredEditionId)
          )
        : destinationRequests;
      const blockingRequests = hasEditionChoice
        ? destinationRequests.filter(
            (request) =>
              !isProviderBookEdition(request.preferredEditionId) ||
              sameEditionId(request.preferredEditionId, preferredEditionId)
          )
        : destinationRequests;
      const observedBookMedia =
        (await projectBookFileObservations([media])).get(media.id) ?? media;
      const isLegacyBookTargetAvailable = (
        target: MediaRequestServiceTarget
      ): boolean =>
        !hasEditionChoice &&
        isBookDestinationFileAvailable(
          observedBookMedia,
          target,
          destinationRequests
        );
      const uncoveredBookTargets = bookTargets.filter(
        (target) =>
          !isLegacyBookTargetAvailable(target) &&
          !isDestinationCoveredByActiveRequest(blockingRequests, target)
      );

      const unavailableBookTargets = bookTargets.filter(
        (target) => !isLegacyBookTargetAvailable(target)
      );
      const promotablePendingRequest = findPromotablePendingRequest(
        editionRequests,
        unavailableBookTargets,
        user,
        MediaType.BOOK
      );
      if (promotablePendingRequest) {
        return promotePendingRequest(promotablePendingRequest, user);
      }

      if (
        bookTargets.some((target) =>
          isDestinationCoveredByActiveRequest(blockingRequests, target)
        )
      ) {
        throw new DuplicateMediaRequestError(
          'Request for this book already exists.'
        );
      }

      if (uncoveredBookTargets.length === 0) {
        throw new DuplicateMediaRequestError(
          'Every selected book destination is already available or requested.'
        );
      }

      // A re-tap after a failure must not create a second request that fails
      // the same way: the requester retries the failed one instead. Another
      // explicitly chosen edition is a different request.
      const failedRequest = destinationRequests.find((request) => {
        if (
          request.status !== MediaRequestStatus.FAILED ||
          request.requestedBy?.id !== requestUser.id
        )
          return false;
        const storedFormat = request.bookFormat ?? 'ebook';
        const storedTargets = request.serviceTargets ?? [];
        const sameDestination = storedTargets.length
          ? bookTargets.length === storedTargets.length &&
            bookTargets.every((target) =>
              storedTargets.some(
                (stored) =>
                  stored.serviceType === target.serviceType &&
                  stored.serverId === target.serverId &&
                  stored.format === target.format
              )
            )
          : request.serverId != null
            ? request.serverId === selectedReadarr?.id
            : requestBody.serverId == null;
        return (
          storedFormat === requestedBookFormat &&
          sameDestination &&
          (hasEditionChoice
            ? sameEditionId(request.preferredEditionId, preferredEditionId)
            : !isProviderBookEdition(request.preferredEditionId))
        );
      });
      if (failedRequest) {
        throw new FailedRequestRetryError(failedRequest.id);
      }

      const autoApproved = hasAutoApprovePermission(
        requestUser.permissions,
        'book'
      );

      const request = new MediaRequest({
        type: MediaType.BOOK,
        media,
        requestedBy: requestUser,
        status: autoApproved
          ? MediaRequestStatus.APPROVED
          : MediaRequestStatus.PENDING,
        modifiedBy: autoApproved ? user : undefined,
        is4k: false,
        serverId: selectedReadarr?.id,
        profileId: useAdvancedOptions
          ? (requestBody.profileId ?? selectedReadarr?.activeProfileId)
          : selectedReadarr?.activeProfileId,
        metadataProfileId:
          useAdvancedOptions && requestBody.metadataProfileId !== undefined
            ? requestBody.metadataProfileId
            : selectedReadarr?.activeMetadataProfileId,
        rootFolder: useAdvancedOptions
          ? (requestBody.rootFolder ?? selectedReadarr?.activeDirectory)
          : selectedReadarr?.activeDirectory,
        tags: useAdvancedOptions
          ? (requestBody.tags ?? selectedReadarr?.tags)
          : selectedReadarr?.tags,
        serviceTargets: uncoveredBookTargets,
        bookFormat: requestedBookFormat,
        preferredEditionId: requestBody.preferredEditionId,
        preferredIsbn13: normalizeValidIsbn(requestBody.preferredIsbn13),
        editionPolicy: requestBody.editionPolicy,
        variantKey: requestBody.variantKey,
        isAutoRequest: options.isAutoRequest ?? false,
        ignoreQuota,
      });

      return dataSource.transaction(async (manager) => {
        // Recheck after asynchronous catalog/admission work, including policy changes.
        if (!bookLanguageAllowed([verifiedBookLanguage])) {
          throw new RequestPermissionError(
            'The book language policy changed. Choose an allowed edition and try again.'
          );
        }
        const transactionalMediaRepository = manager.getRepository(Media);
        const transactionalIdentifierRepository =
          manager.getRepository(MediaIdentifier);
        const savedMedia = await transactionalMediaRepository.save(media);

        for (const identifier of identifierCandidates) {
          const hasIdentifier = existingIdentifiers.some(
            (existing) =>
              existing.provider === identifier.provider &&
              existing.value === identifier.value &&
              existing.media.id === savedMedia.id
          );
          const isOwnedByOtherMedia = existingIdentifiers.some(
            (existing) =>
              existing.provider === identifier.provider &&
              existing.value === identifier.value &&
              existing.media.id !== savedMedia.id
          );

          if (!hasIdentifier && !isOwnedByOtherMedia) {
            await transactionalIdentifierRepository.save(
              new MediaIdentifier({
                media: savedMedia,
                provider: identifier.provider,
                value: identifier.value,
                canonical: identifier.canonical,
              })
            );
          }
        }

        // Keep the original search terms across approval delays and restarts.
        const selection = cachedBookshelfSelection(
          openLibraryId,
          settings.readarr
        );
        if (selection)
          await upsertMissingBookMetadata(savedMedia.id, selection, manager);

        request.media = savedMedia;
        return saveRequestWithFreshMedia(manager, request);
      });
    }

    if (requestBody.mediaType === MediaType.COMIC) {
      const comicVineId = Number(requestBody.mediaId);
      if (!Number.isSafeInteger(comicVineId) || comicVineId <= 0) {
        throw new Error('Comic mediaId must be a valid ComicVine volume ID.');
      }
      const comicVineIdValue = String(comicVineId);

      const blocklistedComic = await getRepository(Blocklist).findOne({
        where: { externalId: comicVineIdValue, mediaType: MediaType.COMIC },
      });
      if (blocklistedComic) {
        logger.warn('Request for comic blocked due to being blocklisted', {
          comicVineId: comicVineIdValue,
          label: 'Media Request',
        });
        throw new BlocklistedMediaError('This comic is blocklisted.');
      }

      let verifiedAnilistId: number | undefined;
      if (requestBody.anilistId !== undefined) {
        const mangaIdentity = await getVerifiedMangaVolumeIdentity(
          comicVineId,
          requestBody.anilistId
        );
        if (!mangaIdentity) {
          throw new ServiceConfigurationError(
            'The selected AniList manga does not match this ComicVine edition.'
          );
        }
        verifiedAnilistId = mangaIdentity.anilistId;
      }

      const existingIdentifier = await mediaIdentifierRepository.findOne({
        where: {
          provider: MediaIdentifierProvider.COMICVINE,
          value: comicVineIdValue,
        },
        relations: { media: true },
        relationLoadStrategy: 'query',
      });

      let media = existingIdentifier?.media;

      if (!media) {
        media = new Media({
          tmdbId: 0,
          status: MediaStatus.PENDING,
          status4k: MediaStatus.UNKNOWN,
          mediaType: MediaType.COMIC,
        });
      } else if (media.status === MediaStatus.BLOCKLISTED) {
        logger.warn('Request for comic blocked due to being blocklisted', {
          comicVineId: comicVineIdValue,
          label: 'Media Request',
        });
        throw new BlocklistedMediaError('This comic is blocklisted.');
      } else if (
        media.status === MediaStatus.UNKNOWN ||
        media.status === MediaStatus.DELETED
      ) {
        media.status = MediaStatus.PENDING;
      }

      const useAdvancedOptions = canUseAdvancedRequestOptions(user);
      const requestedServerId = useAdvancedOptions
        ? requestBody.serverId
        : undefined;

      let comicBackendType: 'mylar' | 'kapowarr' | 'backissue' | undefined;
      let selectedServer:
        MylarSettings | KapowarrSettings | BackIssueSettings | undefined;

      if (requestedServerId != null) {
        const requestedMylar =
          requestDestinationPreferenceServiceType === undefined ||
          requestDestinationPreferenceServiceType === 'mylar'
            ? settings.mylar.find(({ id }) => id === requestedServerId)
            : undefined;
        const requestedKapowarr =
          !requestedMylar &&
          (requestDestinationPreferenceServiceType === undefined ||
            requestDestinationPreferenceServiceType === 'kapowarr')
            ? settings.kapowarr.find(({ id }) => id === requestedServerId)
            : undefined;
        const requestedBackIssue =
          !requestedMylar &&
          !requestedKapowarr &&
          (requestDestinationPreferenceServiceType === undefined ||
            requestDestinationPreferenceServiceType === 'backissue')
            ? settings.backissue.find(({ id }) => id === requestedServerId)
            : undefined;
        if (!requestedMylar && !requestedKapowarr && !requestedBackIssue) {
          throw new ServiceConfigurationError(
            'Selected comics server does not exist.'
          );
        }
        comicBackendType = requestedMylar
          ? 'mylar'
          : requestedKapowarr
            ? 'kapowarr'
            : 'backissue';
        selectedServer =
          requestedMylar ?? requestedKapowarr ?? requestedBackIssue;
      } else {
        const defaultMylar = settings.mylar.find((m) => m.isDefault);
        const defaultKapowarr = settings.kapowarr.find((k) => k.isDefault);
        const defaultBackIssue = settings.backissue.find((b) => b.isDefault);
        if (defaultMylar) {
          comicBackendType = 'mylar';
          selectedServer = defaultMylar;
        } else if (defaultKapowarr) {
          comicBackendType = 'kapowarr';
          selectedServer = defaultKapowarr;
        } else if (defaultBackIssue) {
          comicBackendType = 'backissue';
          selectedServer = defaultBackIssue;
        } else if (settings.mylar[0]) {
          comicBackendType = 'mylar';
          selectedServer = settings.mylar[0];
        } else if (settings.kapowarr[0]) {
          comicBackendType = 'kapowarr';
          selectedServer = settings.kapowarr[0];
        } else if (settings.backissue[0]) {
          comicBackendType = 'backissue';
          selectedServer = settings.backissue[0];
        }
      }

      const serverId = selectedServer?.id;
      let selectedRootFolder =
        selectedServer && 'rootFolder' in selectedServer
          ? selectedServer.rootFolder
          : undefined;
      if (useAdvancedOptions && requestBody.rootFolder) {
        if (comicBackendType !== 'kapowarr' || !selectedServer) {
          throw new ServiceConfigurationError(
            'Per-request comic folders are only supported by Kapowarr.'
          );
        }
        const kapowarrSettings = selectedServer as KapowarrSettings;
        const kapowarr = new KapowarrAPI({
          url: KapowarrAPI.buildUrl(kapowarrSettings),
          apiKey: kapowarrSettings.apiKey,
        });
        const rootFolders = await kapowarr.getRootFolders();
        if (
          !rootFolders.some(({ folder }) => folder === requestBody.rootFolder)
        ) {
          throw new ServiceConfigurationError(
            'Selected Kapowarr root folder is no longer available.'
          );
        }
        selectedRootFolder = requestBody.rootFolder;
      }
      const selectedDestination: RequestDestination | undefined =
        serverId === undefined || comicBackendType === undefined
          ? undefined
          : {
              serviceType: comicBackendType,
              format: 'comic',
              serverId,
              rootFolder: selectedRootFolder ?? null,
            };

      const destinationRequests = media.id
        ? await requestRepository
            .createQueryBuilder('request')
            .leftJoinAndSelect('request.requestedBy', 'requestedBy')
            .where('request.media = :mediaId', { mediaId: media.id })
            .getMany()
        : [];

      if (selectedDestination) {
        const isLegacyDestinationAvailable =
          !hasTrackedAvailableDestination(
            destinationRequests,
            selectedDestination
          ) &&
          media.status === MediaStatus.AVAILABLE &&
          (media.serviceId == null || media.serviceId === serverId);

        if (
          isLegacyDestinationAvailable ||
          isDestinationAvailableInTargets(
            destinationRequests,
            selectedDestination
          )
        ) {
          throw new DuplicateMediaRequestError(
            'This comic is already available at the selected destination.'
          );
        }

        if (
          isDestinationCoveredByActiveRequest(
            destinationRequests,
            selectedDestination
          )
        ) {
          const promotablePendingRequest = findPromotablePendingRequest(
            destinationRequests,
            [selectedDestination],
            user,
            MediaType.COMIC
          );
          if (promotablePendingRequest) {
            return promotePendingRequest(promotablePendingRequest, user);
          }

          throw new DuplicateMediaRequestError(
            'Request for this comic already exists at the selected destination.'
          );
        }
      } else if (
        destinationRequests.some(
          (request) =>
            request.status === MediaRequestStatus.PENDING ||
            request.status === MediaRequestStatus.APPROVED
        )
      ) {
        throw new DuplicateMediaRequestError(
          'Request for this comic already exists.'
        );
      }

      const autoApproved = hasAutoApprovePermission(
        requestUser.permissions,
        'comic'
      );

      const request = new MediaRequest({
        type: MediaType.COMIC,
        media,
        requestedBy: requestUser,
        status: autoApproved
          ? MediaRequestStatus.APPROVED
          : MediaRequestStatus.PENDING,
        modifiedBy: autoApproved ? user : undefined,
        is4k: false,
        serverId,
        rootFolder: selectedRootFolder,
        serviceTargets:
          serverId === undefined || comicBackendType === undefined
            ? []
            : [
                {
                  serviceType: comicBackendType,
                  format: 'comic',
                  serverId,
                  rootFolder: selectedRootFolder ?? null,
                  status: MediaStatus.PENDING,
                },
              ],
        isAutoRequest: options.isAutoRequest ?? false,
        ignoreQuota,
      });

      return dataSource.transaction(async (manager) => {
        const savedMedia = await manager.getRepository(Media).save(media!);
        const transactionalIdentifierRepository =
          manager.getRepository(MediaIdentifier);
        if (!existingIdentifier) {
          await transactionalIdentifierRepository.save(
            new MediaIdentifier({
              media: savedMedia,
              provider: MediaIdentifierProvider.COMICVINE,
              value: comicVineIdValue,
              canonical: true,
            })
          );
        }
        if (verifiedAnilistId !== undefined) {
          const existingMangaIdentifier =
            await transactionalIdentifierRepository.findOne({
              where: {
                provider: MediaIdentifierProvider.ANILIST,
                media: { id: savedMedia.id },
              },
            });
          if (
            existingMangaIdentifier &&
            existingMangaIdentifier.value !== String(verifiedAnilistId)
          ) {
            throw new ServiceConfigurationError(
              'This ComicVine edition is already linked to a different AniList manga.'
            );
          }
          if (!existingMangaIdentifier) {
            await transactionalIdentifierRepository.save(
              new MediaIdentifier({
                media: savedMedia,
                provider: MediaIdentifierProvider.ANILIST,
                value: String(verifiedAnilistId),
                canonical: false,
              })
            );
          }
        }
        request.media = savedMedia;
        return saveRequestWithFreshMedia(manager, request);
      });
    }

    if (requestBody.mediaType === MediaType.MAGAZINE) {
      const title = cleanMagazineTitle(String(requestBody.mediaId));
      const normalizedTitle = normalizeMagazineTitle(title);
      const blocklistedMagazine = await getRepository(Blocklist).findOne({
        where: { externalId: normalizedTitle, mediaType: MediaType.MAGAZINE },
      });
      if (blocklistedMagazine) {
        throw new BlocklistedMediaError('This magazine is blocklisted.');
      }

      const existingIdentifier = await mediaIdentifierRepository.findOne({
        where: {
          provider: MediaIdentifierProvider.LAZYLIBRARIAN,
          value: normalizedTitle,
        },
        relations: { media: true },
        relationLoadStrategy: 'query',
      });
      let media = existingIdentifier?.media;
      if (!media) {
        media = new Media({
          tmdbId: 0,
          status: MediaStatus.PENDING,
          status4k: MediaStatus.UNKNOWN,
          mediaType: MediaType.MAGAZINE,
          externalServiceSlug: title,
        });
      } else if (media.status === MediaStatus.BLOCKLISTED) {
        throw new BlocklistedMediaError('This magazine is blocklisted.');
      } else if (
        media.status === MediaStatus.UNKNOWN ||
        media.status === MediaStatus.DELETED
      ) {
        media.status = MediaStatus.PENDING;
      }

      const useAdvancedOptions = canUseAdvancedRequestOptions(user);
      const requestedServerId = useAdvancedOptions
        ? requestBody.serverId
        : undefined;
      const selectedServer =
        requestedServerId == null
          ? (settings.lazylibrarian.find((service) => service.isDefault) ??
            settings.lazylibrarian[0])
          : settings.lazylibrarian.find(
              (service) => service.id === requestedServerId
            );
      if (!selectedServer) {
        throw new ServiceConfigurationError(
          'No default LazyLibrarian server is configured for magazine requests.'
        );
      }

      const selectedDestination: RequestDestination = {
        serviceType: 'lazylibrarian',
        format: 'magazine',
        serverId: selectedServer.id,
        rootFolder: null,
      };
      const destinationRequests = media.id
        ? await requestRepository
            .createQueryBuilder('request')
            .leftJoinAndSelect('request.requestedBy', 'requestedBy')
            .where('request.media = :mediaId', { mediaId: media.id })
            .getMany()
        : [];

      const isLegacyDestinationAvailable =
        !hasTrackedAvailableDestination(
          destinationRequests,
          selectedDestination
        ) &&
        media.status === MediaStatus.AVAILABLE &&
        media.serviceId === selectedServer.id;
      const isLegacyDestinationProcessing =
        media.status === MediaStatus.PROCESSING &&
        media.serviceId === selectedServer.id;
      const isDestinationProcessing = destinationRequests.some((request) =>
        (request.serviceTargets ?? []).some(
          (target) =>
            target.serviceType === 'lazylibrarian' &&
            target.format === 'magazine' &&
            target.serverId === selectedServer.id &&
            target.status === MediaStatus.PROCESSING
        )
      );
      if (
        isLegacyDestinationAvailable ||
        isLegacyDestinationProcessing ||
        isDestinationProcessing ||
        isDestinationAvailableInTargets(
          destinationRequests,
          selectedDestination
        )
      ) {
        throw new DuplicateMediaRequestError(
          'This magazine is already available or being processed at the selected destination.'
        );
      }
      if (
        isDestinationCoveredByActiveRequest(
          destinationRequests,
          selectedDestination
        )
      ) {
        const promotablePendingRequest = findPromotablePendingRequest(
          destinationRequests,
          [selectedDestination],
          user,
          MediaType.MAGAZINE
        );
        if (promotablePendingRequest) {
          return promotePendingRequest(promotablePendingRequest, user);
        }
        throw new DuplicateMediaRequestError(
          'A request for this magazine already exists.'
        );
      }

      const autoApproved = hasAutoApprovePermission(
        requestUser.permissions,
        'magazine'
      );
      const request = new MediaRequest({
        type: MediaType.MAGAZINE,
        media,
        requestedBy: requestUser,
        status: autoApproved
          ? MediaRequestStatus.APPROVED
          : MediaRequestStatus.PENDING,
        modifiedBy: autoApproved ? user : undefined,
        is4k: false,
        serverId: selectedServer.id,
        serviceTargets: [
          {
            ...selectedDestination,
            serverId: selectedServer.id,
            status: MediaStatus.PENDING,
          },
        ],
        isAutoRequest: options.isAutoRequest ?? false,
        ignoreQuota,
      });

      return dataSource.transaction(async (manager) => {
        const savedMedia = await manager.getRepository(Media).save(media!);
        if (!existingIdentifier) {
          await manager.getRepository(MediaIdentifier).save(
            new MediaIdentifier({
              media: savedMedia,
              provider: MediaIdentifierProvider.LAZYLIBRARIAN,
              value: normalizedTitle,
              canonical: true,
            })
          );
        }
        request.media = savedMedia;
        return saveRequestWithFreshMedia(manager, request);
      });
    }

    if (requestBody.mediaType === MediaType.ADULT) {
      const stashDbId = normalizeStashDbId(String(requestBody.mediaId ?? ''));
      if (!stashDbId) {
        throw new RequestPermissionError(
          'A valid StashDB scene ID is required.'
        );
      }
      const blocked = await getRepository(Blocklist).findOne({
        where: { externalId: stashDbId, mediaType: MediaType.ADULT },
      });
      if (blocked) {
        throw new BlocklistedMediaError('This adult scene is blocklisted.');
      }

      const useAdvancedOptions = canUseAdvancedRequestOptions(user);
      const requestedServerId = useAdvancedOptions
        ? requestBody.serverId
        : undefined;
      const selectedServer =
        requestedServerId == null
          ? (settings.whisparr.find(({ isDefault }) => isDefault) ??
            settings.whisparr[0])
          : settings.whisparr.find(({ id }) => id === requestedServerId);
      if (!selectedServer) {
        throw new ServiceConfigurationError(
          requestedServerId == null
            ? 'No default Whisparr server is configured for adult requests.'
            : 'Selected Whisparr server does not exist.'
        );
      }

      const { scene, requestServer } = await runWithServarrServiceSnapshot(
        'whisparr',
        selectedServer,
        async (currentServer) => {
          const whisparr = new WhisparrAPI({
            apiKey: currentServer.apiKey,
            url: WhisparrAPI.buildUrl(currentServer, '/api/v3'),
          });
          return {
            scene: await whisparr.getSceneByStashDbId(stashDbId),
            requestServer: currentServer,
          };
        }
      );
      if (!scene) {
        throw new ServiceConfigurationError(
          'Whisparr could not resolve this StashDB scene. Try searching again.'
        );
      }

      const existingIdentifier = await mediaIdentifierRepository.findOne({
        where: {
          provider: MediaIdentifierProvider.STASHDB,
          value: stashDbId,
        },
        relations: { media: true },
        relationLoadStrategy: 'query',
      });
      let media = existingIdentifier?.media;
      if (!media) {
        media = new Media({
          tmdbId: 0,
          status: MediaStatus.PENDING,
          status4k: MediaStatus.UNKNOWN,
          mediaType: MediaType.ADULT,
          externalServiceSlug: scene.title,
        });
      } else if (media.status === MediaStatus.BLOCKLISTED) {
        throw new BlocklistedMediaError('This adult scene is blocklisted.');
      } else if (
        media.status === MediaStatus.UNKNOWN ||
        media.status === MediaStatus.DELETED
      ) {
        media.status = MediaStatus.PENDING;
      }

      const selectedDestination: RequestDestination = {
        serviceType: 'whisparr',
        format: 'adult',
        serverId: requestServer.id,
        profileId: requestServer.activeProfileId,
        rootFolder: requestServer.activeDirectory,
      };
      const destinationRequests = media.id
        ? await requestRepository
            .createQueryBuilder('request')
            .leftJoinAndSelect('request.requestedBy', 'requestedBy')
            .where('request.media = :mediaId', { mediaId: media.id })
            .getMany()
        : [];
      const destinationLibraryStatus = media.id
        ? await getRepository(MediaServiceStatus).findOne({
            where: {
              mediaId: media.id,
              serviceType: 'whisparr',
              serverId: requestServer.id,
              format: 'adult',
            },
          })
        : undefined;
      const isLegacyDestinationAvailable =
        !hasTrackedAvailableDestination(
          destinationRequests,
          selectedDestination
        ) &&
        !destinationLibraryStatus &&
        media.status === MediaStatus.AVAILABLE &&
        media.serviceId === requestServer.id;
      const isLegacyDestinationProcessing =
        !destinationLibraryStatus &&
        media.status === MediaStatus.PROCESSING &&
        media.serviceId === requestServer.id;
      const isDestinationLibraryAvailable =
        destinationLibraryStatus?.status === MediaStatus.AVAILABLE;
      const isDestinationLibraryProcessing =
        destinationLibraryStatus?.status === MediaStatus.PROCESSING;
      const isDestinationProcessing = destinationRequests.some((request) =>
        (request.serviceTargets ?? []).some(
          (target) =>
            target.serviceType === 'whisparr' &&
            target.format === 'adult' &&
            target.serverId === requestServer.id &&
            target.status === MediaStatus.PROCESSING
        )
      );
      if (
        isLegacyDestinationAvailable ||
        isLegacyDestinationProcessing ||
        isDestinationLibraryAvailable ||
        isDestinationLibraryProcessing ||
        isDestinationProcessing ||
        isDestinationAvailableInTargets(
          destinationRequests,
          selectedDestination
        )
      ) {
        throw new DuplicateMediaRequestError(
          'This adult scene is already available or being processed on the selected Whisparr server.'
        );
      }
      if (
        isDestinationCoveredByActiveRequest(
          destinationRequests,
          selectedDestination
        )
      ) {
        const promotable = findPromotablePendingRequest(
          destinationRequests,
          [selectedDestination],
          user,
          MediaType.ADULT
        );
        if (promotable) return promotePendingRequest(promotable, user);
        throw new DuplicateMediaRequestError(
          'A request for this adult scene already exists on the selected Whisparr server.'
        );
      }

      media.externalServiceSlug = scene.title;
      const autoApproved = hasAutoApprovePermission(
        requestUser.permissions,
        'adult'
      );
      const request = new MediaRequest({
        type: MediaType.ADULT,
        media,
        requestedBy: requestUser,
        status: autoApproved
          ? MediaRequestStatus.APPROVED
          : MediaRequestStatus.PENDING,
        modifiedBy: autoApproved ? user : undefined,
        is4k: false,
        serverId: requestServer.id,
        rootFolder: requestServer.activeDirectory,
        profileId: requestServer.activeProfileId,
        serviceTargets: [
          {
            ...selectedDestination,
            serverId: requestServer.id,
            status: MediaStatus.PENDING,
          },
        ],
        isAutoRequest: options.isAutoRequest ?? false,
        ignoreQuota,
      });

      return dataSource.transaction(async (manager) => {
        const savedMedia = await manager.getRepository(Media).save(media!);
        if (!existingIdentifier) {
          await manager.getRepository(MediaIdentifier).save(
            new MediaIdentifier({
              media: savedMedia,
              provider: MediaIdentifierProvider.STASHDB,
              value: stashDbId,
              canonical: true,
            })
          );
        }
        request.media = savedMedia;
        return saveRequestWithFreshMedia(manager, request);
      });
    }

    if (requestBody.mediaType === MediaType.SPORTS) {
      const externalId = String(requestBody.mediaId ?? '').trim();
      if (!isSportarrLeagueExternalId(externalId)) {
        throw new ServiceConfigurationError(
          'A valid Sportarr league identity is required.'
        );
      }

      const blocked = await getRepository(Blocklist).findOne({
        where: { externalId, mediaType: MediaType.SPORTS },
      });
      if (blocked) {
        throw new BlocklistedMediaError('This sports league is blocklisted.');
      }

      const useAdvancedOptions = canUseAdvancedRequestOptions(user);
      const requestedServer =
        useAdvancedOptions && requestBody.serverId != null
          ? settings.sportarr.find(({ id }) => id === requestBody.serverId)
          : undefined;
      if (
        useAdvancedOptions &&
        requestBody.serverId != null &&
        !requestedServer
      ) {
        throw new ServiceConfigurationError(
          'Selected Sportarr server does not exist.'
        );
      }
      const selectedServer =
        requestedServer ??
        settings.sportarr.find(({ isDefault }) => isDefault) ??
        settings.sportarr[0];
      if (!selectedServer) {
        throw new ServiceConfigurationError(
          'No default Sportarr server is configured for sports requests.'
        );
      }

      const api = new SportarrAPI({
        url: SportarrAPI.buildUrl(selectedServer, '/api'),
        apiKey: selectedServer.apiKey,
      });
      const league = await api.getLeagueByExternalId(externalId);
      if (!league) {
        throw new ServiceConfigurationError(
          'This league is no longer in the Sportarr catalog. Search again and retry.'
        );
      }
      if (league.id && league.monitored) {
        throw new DuplicateMediaRequestError(
          'This league is already monitored in Sportarr.'
        );
      }
      if (league.id && !league.monitored) {
        throw new ServiceConfigurationError(
          'This league exists in Sportarr but is not monitored. Enable it in Sportarr before requesting it here.'
        );
      }

      const existingIdentifier = await mediaIdentifierRepository.findOne({
        where: {
          provider: MediaIdentifierProvider.SPORTARR,
          value: externalId,
        },
        relations: { media: true },
        relationLoadStrategy: 'query',
      });
      let media = existingIdentifier?.media;
      if (media && media.mediaType !== MediaType.SPORTS) {
        throw new ServiceConfigurationError(
          'The stored Sportarr league identity is linked to a different media type.'
        );
      }
      if (!media) {
        media = new Media({
          tmdbId: 0,
          mediaType: MediaType.SPORTS,
          status: MediaStatus.PENDING,
          status4k: MediaStatus.UNKNOWN,
        });
      } else if (media.status === MediaStatus.BLOCKLISTED) {
        throw new BlocklistedMediaError('This sports league is blocklisted.');
      } else if (
        media.status === MediaStatus.UNKNOWN ||
        media.status === MediaStatus.DELETED
      ) {
        media.status = MediaStatus.PENDING;
      }

      const selectedDestination = {
        serviceType: 'sportarr',
        format: 'sports',
        serverId: selectedServer.id,
        profileId: selectedServer.activeProfileId,
        rootFolder: null,
      } satisfies RequestDestination;
      const destinationRequests = media.id
        ? await requestRepository
            .createQueryBuilder('request')
            .leftJoinAndSelect('request.requestedBy', 'requestedBy')
            .leftJoinAndSelect('request.media', 'media')
            .where('request.media = :mediaId', { mediaId: media.id })
            .getMany()
        : [];

      if (
        isDestinationAvailableInTargets(
          destinationRequests,
          selectedDestination
        )
      ) {
        throw new DuplicateMediaRequestError(
          'This league is already linked to the selected Sportarr server.'
        );
      }
      if (
        isDestinationCoveredByActiveRequest(
          destinationRequests,
          selectedDestination
        )
      ) {
        const promotablePendingRequest = findPromotablePendingRequest(
          destinationRequests,
          [selectedDestination],
          user,
          MediaType.SPORTS
        );
        if (promotablePendingRequest) {
          return promotePendingRequest(promotablePendingRequest, user);
        }
        throw new DuplicateMediaRequestError(
          'A request for this league already exists.'
        );
      }

      const autoApproved = hasAutoApprovePermission(
        requestUser.permissions,
        'sports'
      );
      const request = new MediaRequest({
        type: MediaType.SPORTS,
        media,
        requestedBy: requestUser,
        status: autoApproved
          ? MediaRequestStatus.APPROVED
          : MediaRequestStatus.PENDING,
        modifiedBy: autoApproved ? user : undefined,
        is4k: false,
        serverId: selectedServer.id,
        profileId: selectedServer.activeProfileId,
        serviceTargets: [
          {
            ...selectedDestination,
            status: MediaStatus.PENDING,
          },
        ],
        isAutoRequest: options.isAutoRequest ?? false,
        ignoreQuota,
      });

      const savedRequest = await dataSource.transaction(async (manager) => {
        const savedMedia = await manager.getRepository(Media).save(media!);
        if (!existingIdentifier) {
          await manager.getRepository(MediaIdentifier).save(
            new MediaIdentifier({
              media: savedMedia,
              provider: MediaIdentifierProvider.SPORTARR,
              value: externalId,
              canonical: true,
            })
          );
        }
        request.media = savedMedia;
        return saveRequestWithFreshMedia(manager, request);
      });

      await upsertMediaSearchMetadata(savedRequest.media?.id, {
        title: league.title,
        overview: league.overview,
        releaseDate: league.year ? String(league.year) : undefined,
        genres: league.sport,
        network: 'Sportarr',
        provider: 'sportarr',
        externalIds: JSON.stringify({ sportarr: externalId }),
      });
      return savedRequest;
    }

    const tmdbMedia =
      requestBody.mediaType === MediaType.MOVIE
        ? await tmdb.getMovie({ movieId: requestBody.mediaId as number })
        : await tmdb.getTvShow({ tvId: requestBody.mediaId as number });

    if (
      requestBody.mediaType === MediaType.MOVIE ||
      requestBody.mediaType === MediaType.TV
    ) {
      const maturityPolicy = await getUserVideoMaturityPolicy(requestUser.id, {
        ignoreProfile: isExperienceUserAdmin(user),
      });
      if (
        !isVideoAllowedByMaturityPolicy(
          tmdbMedia,
          requestBody.mediaType,
          maturityPolicy
        )
      ) {
        throw new RequestPermissionError(
          'This title exceeds the selected user’s maturity limit or has no recognized US rating.'
        );
      }
    }

    const streamingRequestPolicy = normalizeStreamingRequestPolicy(
      settings.main.streamingRequestPolicy
    );
    const streamingRequestPolicyMatch = evaluateStreamingRequestPolicy({
      policy: streamingRequestPolicy,
      providerIds: requestUser.settings?.streamingSubscriptionProviderIds,
      userRegion: requestUser.settings?.streamingRegion,
      defaultRegion: settings.main.streamingRegion,
      media: tmdbMedia,
    });
    const canOverrideStreamingRequestPolicy =
      streamingRequestPolicy.enabled &&
      streamingRequestPolicy.action === 'reject' &&
      streamingRequestPolicy.allowUserOverride &&
      requestBody.userId === undefined &&
      requestUser.id === user.id &&
      !options.isAutoRequest;
    if (
      requestBody.bypassStreamingRequestPolicy &&
      !canOverrideStreamingRequestPolicy
    ) {
      throw new RequestPermissionError(
        'The streaming availability rule cannot be overridden for this request.'
      );
    }
    const effectiveStreamingRequestPolicyAction =
      requestBody.bypassStreamingRequestPolicy &&
      streamingRequestPolicyMatch?.action === 'reject'
        ? undefined
        : streamingRequestPolicyMatch?.action;
    const rejectStreamingRequest = (): void => {
      if (
        effectiveStreamingRequestPolicyAction !== 'reject' ||
        !streamingRequestPolicyMatch
      ) {
        return;
      }

      const title = 'title' in tmdbMedia ? tmdbMedia.title : tmdbMedia.name;
      throw new StreamingRequestPolicyRejection(
        formatStreamingRequestRejectionMessage({
          policy: streamingRequestPolicy,
          match: streamingRequestPolicyMatch,
          title,
        }),
        canOverrideStreamingRequestPolicy
      );
    };

    const serviceRequestServerId = requestBody.requestServiceServerId;
    if (serviceRequestServerId !== undefined) {
      if (
        requestBody.mediaType !== MediaType.MOVIE &&
        requestBody.mediaType !== MediaType.TV
      ) {
        throw new ServiceConfigurationError(
          'A request destination can only be selected for a movie or series.'
        );
      }

      const serviceType: RequestServiceType =
        requestBody.mediaType === MediaType.MOVIE ? 'radarr' : 'sonarr';
      const selectedService =
        serviceType === 'radarr'
          ? settings.radarr.find(({ id }) => id === serviceRequestServerId)
          : settings.sonarr.find(({ id }) => id === serviceRequestServerId);
      if (!selectedService || !selectedService.requestButtonLabel?.trim()) {
        throw new ServiceConfigurationError(
          'The selected request destination is no longer available.'
        );
      }
      if (!canRequestFromService(user, serviceType, serviceRequestServerId)) {
        throw new RequestPermissionError(
          'You do not have access to the selected request destination.'
        );
      }
      if (Boolean(selectedService.is4k) !== Boolean(requestBody.is4k)) {
        throw new ServiceConfigurationError(
          'The selected request destination does not match the requested quality.'
        );
      }
    }

    const tvdbId =
      requestBody.mediaType === MediaType.TV
        ? (requestBody.tvdbId ?? tmdbMedia.external_ids.tvdb_id)
        : undefined;
    let media = await mediaRepository.findOne({
      where: {
        tmdbId: requestBody.mediaId as number,
        mediaType: requestBody.mediaType,
      },
    });

    if (!media && requestBody.mediaType === MediaType.TV && tvdbId) {
      media = await mediaRepository.findOne({
        where: {
          tvdbId,
          mediaType: MediaType.TV,
        },
      });

      if (media && media.tmdbId !== tmdbMedia.id) {
        logger.info('Matched existing TV media by TVDB ID', {
          label: 'Media Request',
          mediaId: media.id,
          oldTmdbId: media.tmdbId,
          newTmdbId: tmdbMedia.id,
          tvdbId,
        });
        media.tmdbId = tmdbMedia.id;
      }
    }

    if (!media) {
      media = new Media({
        tmdbId: tmdbMedia.id,
        tvdbId,
        status: !requestBody.is4k ? MediaStatus.PENDING : MediaStatus.UNKNOWN,
        status4k: requestBody.is4k ? MediaStatus.PENDING : MediaStatus.UNKNOWN,
        mediaType: requestBody.mediaType,
      });
    } else {
      if (requestBody.mediaType === MediaType.TV && tvdbId && !media.tvdbId) {
        media.tvdbId = tvdbId;
      }

      if (media.status === MediaStatus.BLOCKLISTED) {
        logger.warn('Request for media blocked due to being blocklisted', {
          tmdbId: tmdbMedia.id,
          mediaType: requestBody.mediaType,
          label: 'Media Request',
        });

        throw new BlocklistedMediaError('This media is blocklisted.');
      }

      if (
        !requesterTagOnly &&
        (media.status === MediaStatus.UNKNOWN ||
          media.status === MediaStatus.DELETED) &&
        !requestBody.is4k
      ) {
        media.status = MediaStatus.PENDING;
      }

      if (
        !requesterTagOnly &&
        (media.status4k === MediaStatus.UNKNOWN ||
          media.status4k === MediaStatus.DELETED) &&
        requestBody.is4k
      ) {
        media.status4k = MediaStatus.PENDING;
      }
    }

    const resolvedTvdbId = media.tvdbId ?? tvdbId;
    const futureSeasonsRestricted =
      watchAheadEpisodeCount > 0 ||
      isTvSeasonWatchGateEnabledForUser(requestUser);
    if (
      requestBody.mediaType === MediaType.TV &&
      requestBody.monitorFutureSeasons === true &&
      futureSeasonsRestricted
    ) {
      throw new RequestPermissionError(
        'Future seasons are managed by Episode Queue or the season watch gate.'
      );
    }

    if (watchAheadEpisodeCount > 0) {
      if (
        !Number.isSafeInteger(Number(resolvedTvdbId)) ||
        Number(resolvedTvdbId) <= 0
      ) {
        if (hasExplicitEpisodeQueueOverride) {
          throw new RequestPermissionError(
            'Episode Queue needs a TVDB identity for this series.'
          );
        }
        watchAheadEpisodeCount = 0;
      } else if (
        !fullSeasonSelectionUsesFirstEpisodeDefault &&
        (requestBody.seasonRequests?.length !== 1 ||
          requestBody.seasonRequests[0].episodeNumbers?.length !== 1)
      ) {
        throw new RequestPermissionError(
          'Episode Queue requests must specify exactly one starting episode.'
        );
      }
    }

    const useAdvancedOptions =
      !requesterTagOnly && canUseAdvancedRequestOptions(user);
    const defaultRadarr = requestBody.is4k
      ? (settings.radarr.find((r) => r.is4k && r.isDefault) ??
        settings.radarr.find((r) => r.is4k))
      : (settings.radarr.find((r) => !r.is4k && r.isDefault) ??
        settings.radarr.find((r) => !r.is4k));
    const defaultSonarr = requestBody.is4k
      ? (settings.sonarr.find((s) => s.is4k && s.isDefault) ??
        settings.sonarr.find((s) => s.is4k))
      : (settings.sonarr.find((s) => !s.is4k && s.isDefault) ??
        settings.sonarr.find((s) => !s.is4k));
    const defaultServer =
      requestBody.mediaType === MediaType.MOVIE ? defaultRadarr : defaultSonarr;
    const requestedServerId =
      requestBody.requestServiceServerId ??
      (useAdvancedOptions ? requestBody.serverId : undefined);
    const requestedServer =
      requestedServerId == null
        ? undefined
        : requestBody.mediaType === MediaType.MOVIE
          ? settings.radarr.find(({ id }) => id === requestedServerId)
          : settings.sonarr.find(({ id }) => id === requestedServerId);
    if (requestedServerId != null && !requestedServer) {
      throw new ServiceConfigurationError(
        `Selected ${
          requestBody.mediaType === MediaType.MOVIE ? 'Radarr' : 'Sonarr'
        } server does not exist.`
      );
    }
    if (
      requestedServer &&
      Boolean(requestedServer.is4k) !== Boolean(requestBody.is4k)
    ) {
      throw new ServiceConfigurationError(
        `Selected ${
          requestBody.mediaType === MediaType.MOVIE ? 'Radarr' : 'Sonarr'
        } server does not match the requested quality tier.`
      );
    }
    const selectedServer = requestedServer ?? defaultServer;
    const tmdbKeywords = tmdbMedia.keywords ?? {};
    const isAnimeTitle =
      'results' in tmdbKeywords
        ? tmdbKeywords.results.some(
            (keyword: TmdbKeyword) => keyword.id === ANIME_KEYWORD_ID
          )
        : 'keywords' in tmdbKeywords
          ? tmdbKeywords.keywords.some(
              (keyword: TmdbKeyword) => keyword.id === ANIME_KEYWORD_ID
            )
          : false;
    const isAnimeRequest =
      requestBody.mediaType === MediaType.TV && isAnimeTitle;
    if (requesterTagOnly) {
      if (!selectedServer?.tagRequests) {
        throw new ServiceConfigurationError(
          'Requester tags are not enabled for the selected service.'
        );
      }
      const serviceType =
        requestBody.mediaType === MediaType.MOVIE ? 'radarr' : 'sonarr';
      if (
        !selectedServer.isDefault &&
        !canRequestFromService(requestUser, serviceType, selectedServer.id)
      ) {
        throw new RequestPermissionError(
          'You do not have access to the selected requester-tag destination.'
        );
      }
    }
    if (
      (requestBody.mediaType === MediaType.MOVIE ||
        requestBody.mediaType === MediaType.TV) &&
      selectedServer?.requestButtonAnimeOnly
    ) {
      if (!isAnimeTitle) {
        throw new RequestPermissionError(
          'The selected request destination is limited to anime titles.'
        );
      }
    }
    const serverId = selectedServer?.id;
    const selectedServiceType =
      requestBody.mediaType === MediaType.MOVIE ? 'radarr' : 'sonarr';
    const requestRootFolder = selectedServer
      ? requestUser.settings?.requestRootFolders?.[
          `${selectedServiceType}:${selectedServer.id}`
        ]
      : undefined;
    const selectedSonarr =
      requestBody.mediaType === MediaType.TV
        ? (selectedServer as SonarrSettings)
        : undefined;
    const serviceDefaultRootFolder =
      isAnimeRequest && selectedSonarr?.activeAnimeDirectory
        ? selectedSonarr.activeAnimeDirectory
        : selectedServer?.activeDirectory;
    const serviceDefaultProfileId = isAnimeRequest
      ? (selectedSonarr?.activeAnimeProfileId ??
        selectedServer?.activeProfileId)
      : selectedServer?.activeProfileId;
    const serviceDefaultTags = selectedSonarr
      ? isAnimeRequest
        ? (selectedSonarr.animeTags ?? [])
        : (selectedSonarr.tags ?? [])
      : (selectedServer?.tags ?? []);
    const serviceDefaultLanguageProfileId = isAnimeRequest
      ? (selectedSonarr?.activeAnimeLanguageProfileId ??
        selectedSonarr?.activeLanguageProfileId)
      : selectedSonarr?.activeLanguageProfileId;

    let rootFolder = requestRootFolder ?? serviceDefaultRootFolder;
    let profileId = serviceDefaultProfileId;
    let tags = [...serviceDefaultTags];
    let languageProfileId =
      requestBody.mediaType === MediaType.TV
        ? serviceDefaultLanguageProfileId
        : undefined;
    let sonarrLanguageProfiles: LanguageProfile[] | undefined;
    const metadataLanguageId =
      !requesterTagOnly &&
      requestBody.mediaType === MediaType.TV &&
      useAdvancedOptions
        ? requestBody.metadataLanguageId
        : undefined;
    const sonarrSeasonType =
      !requesterTagOnly &&
      requestBody.mediaType === MediaType.TV &&
      useAdvancedOptions
        ? requestBody.sonarrSeasonType
        : undefined;

    const mediaLanguagePreference = requesterTagOnly
      ? undefined
      : getPreferredLanguage(
          requestUser.settings?.preferredLanguages,
          requestBody.mediaType === MediaType.MOVIE ? 'movie' : 'tv'
        );
    if (mediaLanguagePreference) {
      if (requestBody.mediaType === MediaType.MOVIE && selectedServer) {
        const radarrServer = selectedServer as RadarrSettings | undefined;
        if (radarrServer) {
          try {
            const profiles = await new RadarrAPI({
              apiKey: radarrServer.apiKey,
              url: RadarrAPI.buildUrl(radarrServer, '/api/v3'),
            }).getProfiles();
            const preferredProfile = profiles.find((profile) =>
              languageNameMatchesCode(profile.language, mediaLanguagePreference)
            );
            if (preferredProfile) profileId = preferredProfile.id;
          } catch (error) {
            logger.debug(
              'Could not match the preferred movie language profile.',
              {
                label: 'Media Request',
                errorMessage:
                  error instanceof Error ? error.message : String(error),
              }
            );
          }
        }
      } else if (requestBody.mediaType === MediaType.TV && selectedSonarr) {
        try {
          const sonarr = new SonarrAPI({
            apiKey: selectedSonarr.apiKey,
            url: SonarrAPI.buildUrl(selectedSonarr, '/api/v3'),
          });
          const languageProfiles = await sonarr
            .getLanguageProfiles()
            .catch(() => []);
          sonarrLanguageProfiles = languageProfiles;
          const preferredLanguageProfile = languageProfiles.find(
            (profile) =>
              (profile.languages ?? []).some((language) =>
                languageNameMatchesCode(language, mediaLanguagePreference)
              ) ||
              languageNameMatchesCode(profile.name, mediaLanguagePreference)
          );
          if (preferredLanguageProfile) {
            languageProfileId = preferredLanguageProfile.id;
          }

          const qualityProfiles = await sonarr.getProfiles();
          const preferredQualityProfile = qualityProfiles.find((profile) =>
            languageNameMatchesCode(profile.language, mediaLanguagePreference)
          );
          if (preferredQualityProfile) {
            profileId = preferredQualityProfile.id;
          }
        } catch (error) {
          logger.debug(
            'Could not match the preferred series language profile.',
            {
              label: 'Media Request',
              errorMessage:
                error instanceof Error ? error.message : String(error),
            }
          );
        }
      }
    }

    const requestDefaultRootFolder = rootFolder;
    const requestDefaultProfileId = profileId;
    const requestDefaultTags = tags;
    const requestDefaultLanguageProfileId = languageProfileId;
    // Older API clients supplied explicit values without provenance flags.
    const legacyExplicitOptions =
      requestBody.requesterSelectedOptions === undefined;
    const requesterSelectedRootFolder =
      useAdvancedOptions &&
      (requestBody.requesterSelectedOptions?.rootFolder === true ||
        (requestBody.rootFolder != null &&
          (legacyExplicitOptions ||
            requestBody.rootFolder !== requestDefaultRootFolder)));
    const requesterSelectedProfile =
      useAdvancedOptions &&
      (requestBody.requesterSelectedOptions?.profile === true ||
        (requestBody.profileId != null &&
          (legacyExplicitOptions ||
            requestBody.profileId !== requestDefaultProfileId)));
    const requesterSelectedTags =
      useAdvancedOptions &&
      (requestBody.requesterSelectedOptions?.tags === true ||
        (requestBody.tags != null &&
          (legacyExplicitOptions ||
            !equalRequestTags(requestBody.tags, requestDefaultTags))));
    const requesterSelectedLanguageProfile =
      requestBody.mediaType === MediaType.TV &&
      useAdvancedOptions &&
      (requestBody.requesterSelectedOptions?.languageProfile === true ||
        (requestBody.languageProfileId != null &&
          (legacyExplicitOptions ||
            requestBody.languageProfileId !==
              requestDefaultLanguageProfileId)));

    if (requesterSelectedRootFolder) {
      rootFolder = requestBody.rootFolder ?? undefined;
    }
    if (requesterSelectedProfile) {
      profileId = requestBody.profileId ?? undefined;
    }
    if (requesterSelectedTags) {
      tags = requestBody.tags ?? [];
    }
    if (requesterSelectedLanguageProfile) {
      languageProfileId = requestBody.languageProfileId ?? undefined;
    }

    const overrideResult =
      selectedServer && !requesterTagOnly
        ? await evaluateOverrideRules({
            mediaType: requestBody.mediaType,
            is4k: Boolean(requestBody.is4k),
            tmdbMedia,
            requestUser,
            tags,
            serviceId: selectedServer.id,
          })
        : undefined;

    if (overrideResult) {
      const addedRuleTags =
        overrideResult.tags?.filter((tag) => !tags?.includes(tag)) ?? [];
      let appliedRuleLanguageProfile = false;

      if (overrideResult.rootFolder && !requesterSelectedRootFolder) {
        rootFolder = overrideResult.rootFolder;
      }
      if (overrideResult.profileId !== null && !requesterSelectedProfile) {
        profileId = overrideResult.profileId;
      }
      if (
        overrideResult.languageProfileId !== null &&
        !requesterSelectedLanguageProfile &&
        selectedSonarr
      ) {
        const languageProfiles =
          sonarrLanguageProfiles ??
          (await new SonarrAPI({
            apiKey: selectedSonarr.apiKey,
            url: SonarrAPI.buildUrl(selectedSonarr, '/api/v3'),
          })
            .getLanguageProfiles()
            .catch(() => []));
        if (
          languageProfiles.some(
            (languageProfile) =>
              languageProfile.id === overrideResult.languageProfileId
          )
        ) {
          languageProfileId = overrideResult.languageProfileId;
          appliedRuleLanguageProfile = true;
        }
      }
      if (!requesterSelectedTags && overrideResult.tags !== null) {
        tags = overrideResult.tags;
      }

      if (
        (overrideResult.rootFolder && !requesterSelectedRootFolder) ||
        (overrideResult.profileId !== null && !requesterSelectedProfile) ||
        appliedRuleLanguageProfile ||
        (addedRuleTags.length > 0 && !requesterSelectedTags)
      ) {
        logger.debug('Override rule applied.', {
          label: 'Override Rules',
          overrides: {
            rootFolder: requesterSelectedRootFolder
              ? null
              : overrideResult.rootFolder,
            profileId: requesterSelectedProfile
              ? null
              : overrideResult.profileId,
            languageProfileId: appliedRuleLanguageProfile
              ? overrideResult.languageProfileId
              : null,
            tags: requesterSelectedTags ? null : addedRuleTags,
          },
        });
      }
    }

    const storedProfileId =
      !requesterSelectedProfile && profileId === serviceDefaultProfileId
        ? null
        : (profileId ?? null);
    const storedRootFolder =
      !requesterSelectedRootFolder && rootFolder === serviceDefaultRootFolder
        ? null
        : (rootFolder ?? null);
    const storedLanguageProfileId =
      !requesterSelectedLanguageProfile &&
      languageProfileId === serviceDefaultLanguageProfileId
        ? null
        : (languageProfileId ?? null);
    const storedTags =
      !requesterSelectedTags && equalRequestTags(tags, serviceDefaultTags)
        ? null
        : (tags ?? null);

    const selectedDestination: RequestDestination | undefined =
      serverId === undefined
        ? undefined
        : {
            serviceType:
              requestBody.mediaType === MediaType.MOVIE ? 'radarr' : 'sonarr',
            format: requestBody.is4k ? '4k' : 'standard',
            serverId,
            profileId: requesterTagOnly ? null : (profileId ?? null),
            languageProfileId: requesterTagOnly
              ? null
              : (languageProfileId ?? null),
            rootFolder: requesterTagOnly ? null : (rootFolder ?? null),
            requesterTagOnly: requesterTagOnly || undefined,
          };
    let requesterTagOnlyServiceStatus: MediaServiceStatus | undefined;
    if (requesterTagOnly) {
      if (!selectedDestination || !isPositiveSafeServiceId(media.id)) {
        throw new ServiceConfigurationError(
          'A selected, existing service destination is required for a requester tag.'
        );
      }

      const serviceType =
        requestBody.mediaType === MediaType.MOVIE ? 'radarr' : 'sonarr';
      const format = requestBody.is4k ? '4k' : 'standard';
      const serviceStatus = await getRepository(MediaServiceStatus).findOne({
        where: {
          mediaId: media.id,
          serviceType,
          serverId: selectedDestination.serverId!,
          format,
        },
      });
      if (
        !serviceStatus ||
        serviceStatus.status !== MediaStatus.AVAILABLE ||
        !isPositiveSafeServiceId(serviceStatus.externalServiceId)
      ) {
        throw new DuplicateMediaRequestError(
          'The selected service does not have a confirmed available item for this media.'
        );
      }
      requesterTagOnlyServiceStatus = serviceStatus;
    }
    const loadDestinationRequests = async (
      requestMedia: Media
    ): Promise<MediaRequest[]> =>
      requestMedia.id
        ? requestRepository
            .createQueryBuilder('request')
            .leftJoinAndSelect('request.requestedBy', 'requestedBy')
            .leftJoinAndSelect('request.seasons', 'seasons')
            .where('request.media = :mediaId', { mediaId: requestMedia.id })
            .getMany()
        : [];
    const destinationRequests = await loadDestinationRequests(media);
    const destinationLibraryStatus =
      selectedDestination &&
      selectedDestination.serverId !== null &&
      selectedDestination.serverId !== undefined &&
      media.id &&
      (requestBody.mediaType === MediaType.MOVIE ||
        requestBody.mediaType === MediaType.TV)
        ? await getRepository(MediaServiceStatus).findOne({
            where: {
              mediaId: media.id,
              serviceType:
                requestBody.mediaType === MediaType.MOVIE ? 'radarr' : 'sonarr',
              serverId: selectedDestination.serverId,
              format: requestBody.is4k ? '4k' : 'standard',
            },
          })
        : undefined;

    if (
      requestBody.mediaType === MediaType.MOVIE ||
      requestBody.mediaType === MediaType.TV
    ) {
      const unresolvedOtherQualityRequest = destinationRequests.find(
        (request) =>
          request.type === requestBody.mediaType &&
          request.is4k !== requestBody.is4k &&
          request.status !== MediaRequestStatus.DECLINED &&
          request.status !== MediaRequestStatus.COMPLETED
      );

      if (unresolvedOtherQualityRequest) {
        throw new DuplicateMediaRequestError(
          `An unresolved ${
            unresolvedOtherQualityRequest.is4k ? '4K' : 'HD'
          } request already exists for this media.`
        );
      }
    }

    if (
      !selectedDestination &&
      requestBody.mediaType === MediaType.MOVIE &&
      destinationRequests.some(
        (request) =>
          (request.status === MediaRequestStatus.PENDING ||
            request.status === MediaRequestStatus.APPROVED) &&
          request.is4k === requestBody.is4k
      )
    ) {
      throw new DuplicateMediaRequestError(
        'Request for this media already exists.'
      );
    }

    if (requesterTagOnly && selectedDestination) {
      const hasOwnActiveRequestForService = destinationRequests.some(
        (request) => {
          if (
            request.requestedBy?.id !== requestUser.id ||
            request.type !== requestBody.mediaType ||
            request.is4k !== requestBody.is4k ||
            (request.status !== MediaRequestStatus.PENDING &&
              request.status !== MediaRequestStatus.APPROVED)
          ) {
            return false;
          }

          const targets = request.serviceTargets ?? [];
          return targets.length > 0
            ? targets.some(
                (target) =>
                  target.serviceType === selectedDestination.serviceType &&
                  target.format === selectedDestination.format &&
                  target.serverId === selectedDestination.serverId
              )
            : request.serverId === selectedDestination.serverId;
        }
      );
      if (hasOwnActiveRequestForService) {
        throw new DuplicateMediaRequestError(
          'You already have an active request for this media on the selected service.'
        );
      }
    }

    if (selectedDestination && !requesterTagOnly) {
      const hasTrackedAvailability = hasTrackedAvailableDestination(
        destinationRequests,
        selectedDestination
      );
      const isLegacyDestinationAvailable =
        !hasTrackedAvailability &&
        media[requestBody.is4k ? 'status4k' : 'status'] ===
          MediaStatus.AVAILABLE &&
        (media[requestBody.is4k ? 'serviceId4k' : 'serviceId'] == null ||
          media[requestBody.is4k ? 'serviceId4k' : 'serviceId'] === serverId);
      const selectedTvSeasonNumbers =
        requestBody.mediaType === MediaType.TV
          ? (requestBody.seasonRequests?.map(
              (selection) => selection.seasonNumber
            ) ??
            (Array.isArray(requestBody.seasons) ? requestBody.seasons : []))
          : [];
      const isDestinationLibraryAvailable =
        destinationLibraryStatus?.status === MediaStatus.AVAILABLE ||
        (requestBody.mediaType === MediaType.TV &&
          selectedTvSeasonNumbers.length > 0 &&
          selectedTvSeasonNumbers.every(
            (seasonNumber) =>
              destinationLibraryStatus?.seasonStatuses?.[seasonNumber] ===
              MediaStatus.AVAILABLE
          ));
      if (
        isLegacyDestinationAvailable ||
        isDestinationLibraryAvailable ||
        isDestinationAvailableInTargets(
          destinationRequests,
          selectedDestination
        )
      ) {
        throw new DuplicateMediaRequestError(
          `This ${
            requestBody.mediaType === MediaType.MOVIE ? 'movie' : 'series'
          } is already available at the selected destination.`
        );
      }

      if (
        requestBody.mediaType === MediaType.MOVIE &&
        isDestinationCoveredByActiveRequest(
          destinationRequests,
          selectedDestination
        )
      ) {
        const promotablePendingRequest = findPromotablePendingRequest(
          destinationRequests,
          [selectedDestination],
          user,
          MediaType.MOVIE,
          requestBody.is4k
        );
        if (promotablePendingRequest) {
          return promotePendingRequest(promotablePendingRequest, user);
        }

        throw new DuplicateMediaRequestError(
          'Request for this media already exists at the selected destination.'
        );
      }

      const hasExistingAutoRequest = destinationRequests.some(
        (request) =>
          request.isAutoRequest &&
          request.requestedBy?.id === requestUser.id &&
          isDestinationCoveredByActiveRequest([request], selectedDestination)
      );
      if (hasExistingAutoRequest) {
        throw new DuplicateMediaRequestError(
          'Auto-request for this media, user, and destination already exists.'
        );
      }
    }

    if (requestBody.mediaType === MediaType.MOVIE) {
      rejectStreamingRequest();
      const autoApproved =
        !quotaException &&
        (effectiveStreamingRequestPolicyAction === 'approve' ||
          (effectiveStreamingRequestPolicyAction !== 'pending' &&
            hasAutoApprovePermission(
              requestUser.permissions,
              'movie',
              requestBody.is4k
            )));
      const requestTarget: MediaRequestServiceTarget | undefined =
        serverId === undefined
          ? undefined
          : requesterTagOnly
            ? {
                serviceType: 'radarr',
                format: requestBody.is4k ? '4k' : 'standard',
                serverId,
                externalServiceId:
                  requesterTagOnlyServiceStatus!.externalServiceId,
                externalServiceSlug:
                  requesterTagOnlyServiceStatus!.externalServiceSlug,
                status: MediaStatus.AVAILABLE,
                requesterTagOnly: true,
              }
            : {
                serviceType: 'radarr',
                format: requestBody.is4k ? '4k' : 'standard',
                serverId,
                profileId: profileId ?? null,
                rootFolder: rootFolder ?? null,
                tags: tags ?? null,
                status: MediaStatus.PENDING,
              };
      const request = new MediaRequest({
        type: MediaType.MOVIE,
        idempotencyKey: options.idempotencyKey,
        idempotencyFingerprint: options.idempotencyFingerprint,
        media,
        requestedBy: requestUser,
        // Approval follows the request owner, including when an administrator
        // submits on another user's behalf.
        status: autoApproved
          ? MediaRequestStatus.APPROVED
          : MediaRequestStatus.PENDING,
        modifiedBy: autoApproved ? user : undefined,
        is4k: requestBody.is4k,
        serverId,
        profileId: requesterTagOnly ? undefined : storedProfileId,
        rootFolder: requesterTagOnly ? undefined : storedRootFolder,
        tags: requesterTagOnly ? undefined : storedTags,
        serviceTargets: requestTarget ? [requestTarget] : [],
        isAutoRequest: options.isAutoRequest ?? false,
        ignoreQuota,
        quotaException,
      });

      return dataSource.transaction(async (manager) => {
        if (exchange) {
          const repo = manager.getRepository(MediaRequest);
          const old = await repo.findOne({
            where: { id: exchange.id },
            relations: { requestedBy: true, modifiedBy: true, media: true },
          });
          if (
            !old ||
            old.updatedAt.toISOString() !== exchange.updatedAt ||
            old.media?.tmdbId !== exchange.tmdbId ||
            old.media.tmdbId === media?.tmdbId ||
            !chargedMovie(old, user.id, quotas.movie) ||
            !(await isolatedMovie(manager, MediaRequest, old))
          ) {
            throw new QuotaRestrictedError(
              'That movie can no longer be exchanged. Refresh and try again.'
            );
          }
          await repo.remove(old);
        }
        const savedMedia = await manager.getRepository(Media).save(media!);
        request.media = savedMedia;
        return saveRequestWithFreshMedia(manager, request);
      });
    } else {
      const tmdbMediaShow = tmdbMedia as Awaited<
        ReturnType<typeof tmdb.getTvShow>
      >;
      const providerSeasons = await getProviderSeasons(tmdbMediaShow);
      const providerSeasonNumbers = new Set(
        providerSeasons
          .filter((season) => season.episode_count > 0)
          .map((season) => season.season_number)
      );
      const requestedSeasons =
        requestBody.seasons === 'all'
          ? providerSeasons
              .filter(
                (season) =>
                  season.season_number !== 0 && season.episode_count > 0
              )
              .map((season) => season.season_number)
          : MediaRequest.filterSeasonsWithEpisodes(
              requestBody.seasons as number[],
              providerSeasons
            );
      let requestedSeasonSelections: SeasonEpisodeSelection[] = requestBody
        .seasonRequests?.length
        ? requestBody.seasonRequests
        : requestedSeasons.map((seasonNumber) => ({ seasonNumber }));
      requestedSeasonSelections = requestedSeasonSelections.filter(
        (selection) => providerSeasonNumbers.has(selection.seasonNumber)
      );
      if (useSeasonRequestFirstEpisodeDefault) {
        requestedSeasonSelections = requestedSeasonSelections.map(
          (selection) =>
            selection.episodeNumbers === undefined
              ? { seasonNumber: selection.seasonNumber, episodeNumbers: [1] }
              : selection
        );
      }
      const isServerStagedFullSeriesRequest =
        !settings.main.partialRequestsEnabled &&
        isTvSeasonWatchGateEnabledForUser(requestUser) &&
        requestBody.seasons === 'all' &&
        !requestBody.seasonRequests?.length &&
        watchAheadEpisodeCount === 0;
      if (!settings.main.enableSpecialEpisodes) {
        requestedSeasonSelections = requestedSeasonSelections.filter(
          (selection) => selection.seasonNumber > 0
        );
      }
      if (
        requesterTagOnly &&
        requestedSeasonSelections.some(
          (selection) =>
            requesterTagOnlyServiceStatus?.seasonStatuses?.[
              selection.seasonNumber
            ] !== MediaStatus.AVAILABLE
        )
      ) {
        throw new DuplicateMediaRequestError(
          'Every selected season must be available on the selected Sonarr service before adding a requester tag.'
        );
      }

      const selectionIsCoveredByRequest = (
        request: MediaRequest,
        selection: SeasonEpisodeSelection
      ): boolean => {
        const matchingRows = (request.seasons ?? []).filter(
          (season) =>
            isOutstandingSeasonRequest(season) &&
            season.seasonNumber === selection.seasonNumber
        );
        if (!selection.episodeNumbers) {
          return matchingRows.some((season) => season.episodeNumbers == null);
        }

        const coveredEpisodes = new Set<number>();
        for (const season of matchingRows) {
          if (season.episodeNumbers == null) {
            return true;
          }
          season.episodeNumbers.forEach((episode) =>
            coveredEpisodes.add(episode)
          );
        }
        return selection.episodeNumbers.every((episode) =>
          coveredEpisodes.has(episode)
        );
      };
      const promotablePendingRequest =
        selectedDestination && !requesterTagOnly
          ? findPromotablePendingRequest(
              destinationRequests.filter((request) =>
                requestedSeasonSelections.every((selection) =>
                  selectionIsCoveredByRequest(request, selection)
                )
              ),
              [selectedDestination],
              user,
              MediaType.TV,
              requestBody.is4k
            )
          : undefined;
      if (promotablePendingRequest) {
        if (isTvSeasonWatchGateEnabledForUser(requestUser)) {
          await enforceTvSeasonWatchGate(
            user,
            requestUser,
            media,
            providerSeasons.map((season) => ({
              seasonNumber: season.season_number,
              episodeCount: season.episode_count,
            })),
            requestedSeasonSelections
          );
        }
        return promotePendingRequest(promotablePendingRequest, user);
      }

      const getFinalSeasons = async (
        requestMedia: Media,
        selections: SeasonEpisodeSelection[] = requestedSeasonSelections
      ): Promise<SeasonEpisodeSelection[]> => {
        const activeRequestedSeasonRows: SeasonRequest[] = (
          await loadDestinationRequests(requestMedia)
        )
          .filter((request) =>
            selectedDestination
              ? isDestinationCoveredByActiveRequest(
                  [request],
                  selectedDestination
                )
              : request.type === MediaType.TV &&
                request.is4k === requestBody.is4k &&
                (request.status === MediaRequestStatus.PENDING ||
                  request.status === MediaRequestStatus.APPROVED)
          )
          .flatMap((request) =>
            (request.seasons ?? []).filter(isOutstandingSeasonRequest)
          );
        const fullyRequestedSeasons = new Set(
          activeRequestedSeasonRows
            .filter((season) => season.episodeNumbers == null)
            .map((season) => season.seasonNumber)
        );
        const requestedEpisodes = new Map<number, Set<number>>();
        activeRequestedSeasonRows
          .filter((season) => season.episodeNumbers != null)
          .forEach((season) => {
            const episodes =
              requestedEpisodes.get(season.seasonNumber) ?? new Set<number>();
            season.episodeNumbers?.forEach((episode) => episodes.add(episode));
            requestedEpisodes.set(season.seasonNumber, episodes);
          });

        // Fully available seasons do not need another request. Partially
        // available seasons remain eligible for exact episode requests.
        if (requestMedia.seasons) {
          requestMedia.seasons
            .filter(
              (season) =>
                season[requestBody.is4k ? 'status4k' : 'status'] ===
                MediaStatus.AVAILABLE
            )
            .forEach((season) =>
              fullyRequestedSeasons.add(season.seasonNumber)
            );
        }

        return selections.flatMap((selection) => {
          if (fullyRequestedSeasons.has(selection.seasonNumber)) {
            return [];
          }
          if (!selection.episodeNumbers) {
            return [selection];
          }
          const existingEpisodes =
            requestedEpisodes.get(selection.seasonNumber) ?? new Set<number>();
          const episodeNumbers = selection.episodeNumbers.filter(
            (episode) => !existingEpisodes.has(episode)
          );
          return episodeNumbers.length > 0
            ? [{ ...selection, episodeNumbers }]
            : [];
        });
      };

      let finalSeasonSelections = requesterTagOnly
        ? requestedSeasonSelections
        : await getFinalSeasons(media);

      if (finalSeasonSelections.length === 0) {
        throw new NoSeasonsAvailableError('No seasons available to request');
      }

      if (isTvSeasonWatchGateEnabledForUser(requestUser)) {
        const watchGateCatalog = providerSeasons.map((season) => ({
          seasonNumber: season.season_number,
          episodeCount: season.episode_count,
        }));
        if (isServerStagedFullSeriesRequest) {
          finalSeasonSelections = await filterTvSeasonSelectionsByWatchGate(
            user,
            requestUser,
            media,
            watchGateCatalog,
            finalSeasonSelections
          );
        } else {
          await enforceTvSeasonWatchGate(
            user,
            requestUser,
            media,
            watchGateCatalog,
            finalSeasonSelections
          );
        }
      }

      if (
        requesterTagOnly &&
        requestedSeasonSelections.some(
          (selection) =>
            !finalSeasonSelections.some(
              (finalSelection) =>
                finalSelection.seasonNumber === selection.seasonNumber
            )
        )
      ) {
        throw new RequestPermissionError(
          'All seasons must satisfy your TV watch policy before adding a requester tag.'
        );
      }

      if (!settings.main.partialRequestsEnabled && !requesterTagOnly) {
        const isMultiSeasonFirstEpisodeQueue =
          fullSeasonSelectionUsesFirstEpisodeDefault &&
          finalSeasonSelections.length > 1 &&
          finalSeasonSelections.every(
            (selection) =>
              selection.episodeNumbers?.length === 1 &&
              selection.episodeNumbers[0] === 1
          );
        const hasSingleQueuedEpisode =
          watchAheadEpisodeCount > 0 &&
          ((finalSeasonSelections.length === 1 &&
            finalSeasonSelections[0].episodeNumbers?.length === 1) ||
            isMultiSeasonFirstEpisodeQueue);
        if (
          finalSeasonSelections.some(
            (selection) => selection.episodeNumbers !== undefined
          ) &&
          !hasSingleQueuedEpisode
        ) {
          throw new RequestPermissionError(
            'Partial series requests are disabled by the administrator.'
          );
        }

        if (!hasSingleQueuedEpisode && !isServerStagedFullSeriesRequest) {
          const allEligibleSeasonSelections = providerSeasons
            .filter(
              (season) =>
                season.episode_count > 0 &&
                (settings.main.enableSpecialEpisodes ||
                  season.season_number > 0)
            )
            .map(({ season_number }) => ({ seasonNumber: season_number }));
          const allUnavailableSelections = await getFinalSeasons(
            media,
            allEligibleSeasonSelections
          );
          const requestedSeasonNumbers = new Set(
            finalSeasonSelections.map(({ seasonNumber }) => seasonNumber)
          );
          const allUnavailableSeasonNumbers = new Set(
            allUnavailableSelections.map(({ seasonNumber }) => seasonNumber)
          );
          if (
            requestedSeasonNumbers.size !== allUnavailableSeasonNumbers.size ||
            [...allUnavailableSeasonNumbers].some(
              (seasonNumber) => !requestedSeasonNumbers.has(seasonNumber)
            )
          ) {
            throw new RequestPermissionError(
              'Partial series requests are disabled by the administrator.'
            );
          }
        }
      }

      if (
        !ignoreQuota &&
        quotas.tv.limit &&
        finalSeasonSelections.length > (quotas.tv.remaining ?? 0)
      ) {
        if (!canRequestQuotaApproval) {
          throw new QuotaRestrictedError('Series Quota exceeded.');
        }
        quotaException = true;
      }

      await ensureNoPendingQuotaException(MediaType.TV);

      const persistTvRequest = (
        requestMedia: Media,
        selections: SeasonEpisodeSelection[]
      ): Promise<MediaRequest> => {
        rejectStreamingRequest();
        const autoApproved =
          !quotaException &&
          (effectiveStreamingRequestPolicyAction === 'approve' ||
            (effectiveStreamingRequestPolicyAction !== 'pending' &&
              hasAutoApprovePermission(
                requestUser.permissions,
                'tv',
                requestBody.is4k
              )));
        const requestTarget: MediaRequestServiceTarget | undefined =
          serverId === undefined
            ? undefined
            : requesterTagOnly
              ? {
                  serviceType: 'sonarr',
                  format: requestBody.is4k ? '4k' : 'standard',
                  serverId,
                  externalServiceId:
                    requesterTagOnlyServiceStatus!.externalServiceId,
                  externalServiceSlug:
                    requesterTagOnlyServiceStatus!.externalServiceSlug,
                  status: MediaStatus.AVAILABLE,
                  requesterTagOnly: true,
                }
              : {
                  serviceType: 'sonarr',
                  format: requestBody.is4k ? '4k' : 'standard',
                  serverId,
                  profileId: profileId ?? null,
                  languageProfileId: languageProfileId ?? null,
                  rootFolder: rootFolder ?? null,
                  tags: tags ?? null,
                  status: MediaStatus.PENDING,
                };
        const request = new MediaRequest({
          type: MediaType.TV,
          idempotencyKey: options.idempotencyKey,
          idempotencyFingerprint: options.idempotencyFingerprint,
          media: requestMedia,
          requestedBy: requestUser,
          status: autoApproved
            ? MediaRequestStatus.APPROVED
            : MediaRequestStatus.PENDING,
          modifiedBy: autoApproved ? user : undefined,
          is4k: requestBody.is4k,
          watchAheadEpisodeCount,
          monitorFutureSeasons: futureSeasonsRestricted
            ? false
            : requestBody.monitorFutureSeasons,
          watchAheadUsesUserDefault,
          serverId,
          profileId: requesterTagOnly ? undefined : storedProfileId,
          rootFolder: requesterTagOnly ? undefined : storedRootFolder,
          languageProfileId: requesterTagOnly
            ? undefined
            : storedLanguageProfileId,
          metadataLanguageId: requesterTagOnly ? null : metadataLanguageId,
          sonarrSeasonType: requesterTagOnly ? null : sonarrSeasonType,
          tags: requesterTagOnly ? undefined : storedTags,
          serviceTargets: requestTarget ? [requestTarget] : [],
          seasons: selections.map(
            (selection) =>
              new SeasonRequest({
                seasonNumber: selection.seasonNumber,
                episodeNumbers: selection.episodeNumbers,
                status: autoApproved
                  ? MediaRequestStatus.APPROVED
                  : MediaRequestStatus.PENDING,
              })
          ),
          isAutoRequest: options.isAutoRequest ?? false,
          ignoreQuota,
          quotaException,
        });

        return dataSource.transaction(async (manager) => {
          const savedMedia = await manager
            .getRepository(Media)
            .save(requestMedia);
          request.media = savedMedia;
          return saveRequestWithFreshMedia(manager, request);
        });
      };

      try {
        return await persistTvRequest(media, finalSeasonSelections);
      } catch (e) {
        if (!tvdbId || !isTvdbConstraintError(e)) {
          throw e;
        }

        const existingMedia = await mediaRepository.findOne({
          where: {
            tvdbId,
            mediaType: MediaType.TV,
          },
        });

        if (!existingMedia) {
          throw e;
        }

        logger.warn('Recovered from duplicate TVDB media insert', {
          label: 'Media Request',
          tmdbId: tmdbMedia.id,
          tvdbId,
          mediaId: existingMedia.id,
        });

        media = existingMedia;

        if (media.tmdbId !== tmdbMedia.id) {
          media.tmdbId = tmdbMedia.id;
        }

        if (media.status === MediaStatus.UNKNOWN && !requestBody.is4k) {
          media.status = MediaStatus.PENDING;
        }

        if (media.status4k === MediaStatus.UNKNOWN && requestBody.is4k) {
          media.status4k = MediaStatus.PENDING;
        }

        finalSeasonSelections = await getFinalSeasons(media);

        if (finalSeasonSelections.length === 0) {
          throw new NoSeasonsAvailableError('No seasons available to request');
        }

        return persistTvRequest(media, finalSeasonSelections);
      }
    }
  }

  @PrimaryGeneratedColumn()
  public id: number;

  /** Only written by the authenticated request route. Excluded from public
   * entity loads so a response never includes either private hash. */
  @Column({ type: 'varchar', length: 64, nullable: true, select: false })
  @Index('UQ_media_request_idempotency_key', { unique: true })
  public idempotencyKey?: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true, select: false })
  public idempotencyFingerprint?: string | null;

  @Column({ type: 'integer' })
  @Index()
  public status: MediaRequestStatus;

  /** Last classified movie/TV dispatch failure; cleared when work resumes. */
  @Column({ type: 'varchar', nullable: true })
  public failureReason?: MediaRequestFailureReason | null;

  @Column({ type: 'integer', nullable: true })
  public overrideTvdbId?: number | null;

  @ManyToOne(() => Media, (media) => media.requests, {
    eager: true,
    onDelete: 'CASCADE',
  })
  @Index()
  public media: Media;

  @ManyToOne(() => User, (user) => user.requests, {
    eager: true,
    onDelete: 'CASCADE',
  })
  @Index()
  public requestedBy: User;

  @ManyToOne(() => User, {
    nullable: true,
    eager: true,
    onDelete: 'SET NULL',
  })
  @Index()
  public modifiedBy?: User;

  @DbAwareColumn({ type: 'datetime', default: () => 'CURRENT_TIMESTAMP' })
  public createdAt: Date;

  @UpdateDateColumn({
    type: resolveDbType('datetime'),
    default: () => 'CURRENT_TIMESTAMP',
  })
  public updatedAt: Date;

  @Column({ type: 'varchar' })
  public type: MediaType;

  @VirtualColumn({
    type: 'integer',
    query: (alias) =>
      `SELECT COUNT(*) FROM "season_request" WHERE "requestId" = ${alias}."id"`,
  })
  public seasonCount: number;

  @OneToMany(() => SeasonRequest, (season) => season.request, {
    eager: true,
    cascade: true,
  })
  public seasons: SeasonRequest[];

  @Column({ default: false })
  public is4k: boolean;

  /** Null preserves the service default for existing requests. */
  @Column({ type: 'boolean', nullable: true })
  public monitorFutureSeasons?: boolean | null;

  /** Number of upcoming unwatched episodes to keep requested automatically. */
  @Column({ type: 'integer', default: 0 })
  public watchAheadEpisodeCount = 0;

  /** Whether the episode count follows the request owner's saved preference. */
  @Column({ type: 'boolean', default: true })
  public watchAheadUsesUserDefault = true;

  /** Highest episode whose watched state has been handled by watch-ahead. */
  @Column({ type: 'integer', nullable: true })
  public watchAheadLastSeason?: number | null;

  @Column({ type: 'integer', nullable: true })
  public watchAheadLastEpisode?: number | null;

  /** Last time the worker reconciled this enrollment against Sonarr. */
  @Column({ type: 'integer', nullable: true })
  public watchAheadLastReconciledAt?: number | null;

  @ManyToOne(() => MediaRequest, (request) => request.watchAheadRequests, {
    nullable: true,
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'watchAheadParentRequestId' })
  public watchAheadParent?: MediaRequest | null;

  @RelationId((request: MediaRequest) => request.watchAheadParent)
  public watchAheadParentRequestId?: number | null;

  @OneToMany(() => MediaRequest, (request) => request.watchAheadParent)
  public watchAheadRequests?: MediaRequest[];

  @Column({ nullable: true })
  public serverId: number;

  @Column({ type: 'integer', nullable: true })
  public profileId: number | null;

  @Column({ type: 'varchar', nullable: true })
  public rootFolder: string | null;

  @Column({ type: 'integer', nullable: true })
  public languageProfileId: number | null;

  @Column({ type: 'integer', nullable: true })
  public metadataLanguageId?: number | null;

  @Column({ type: 'varchar', nullable: true })
  public sonarrSeasonType?: string | null;

  @Column({ nullable: true })
  public metadataProfileId: number;

  @Column({
    type: 'text',
    nullable: true,
    transformer: {
      from: (value: string | null): MediaRequestServiceTarget[] => {
        if (!value) {
          return [];
        }
        try {
          const parsed = JSON.parse(value);
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      },
      to: (value: MediaRequestServiceTarget[] | null): string | null =>
        value?.length ? JSON.stringify(value) : null,
    },
  })
  public serviceTargets?: MediaRequestServiceTarget[];

  @Column({ nullable: true, type: 'varchar' })
  public bookFormat?: 'ebook' | 'audiobook' | 'both' | null;

  @Column({ nullable: true, type: 'varchar' })
  public preferredEditionId?: string | null;

  @Column({ nullable: true, type: 'varchar' })
  public preferredIsbn13?: string | null;

  /**
   * How a chosen edition relates to what the library already holds:
   * `only` replaces the selection, `either` accepts any listed edition,
   * `alongside` tracks it as an additional variant (e.g. a second narration).
   */
  @Column({ nullable: true, type: 'varchar' })
  public editionPolicy?: 'only' | 'either' | 'alongside' | null;

  /** Narration or edition variant key, e.g. a narrator name or edition id. */
  @Column({ nullable: true, type: 'varchar' })
  public variantKey?: string | null;

  @Column({
    type: 'text',
    nullable: true,
    transformer: {
      from: (value: string | null): number[] | null => {
        if (value) {
          if (value === 'none') {
            return [];
          }
          return value.split(',').map((v) => Number(v));
        }
        return null;
      },
      to: (value: number[] | null): string | null => {
        if (value) {
          const finalValue = value.join(',');

          // We want to keep the actual state of an "empty array" so we use
          // the keyword "none" to track this.
          if (!finalValue) {
            return 'none';
          }

          return finalValue;
        }
        return null;
      },
    },
  })
  public tags?: number[] | null;

  @Column({ default: false })
  public isAutoRequest: boolean;

  @Column({ default: false })
  public ignoreQuota: boolean;

  @Column({ default: false })
  public quotaException: boolean;

  constructor(init?: Partial<MediaRequest>) {
    Object.assign(this, init);
  }

  @AfterLoad()
  private sortSeasons() {
    if (Array.isArray(this.seasons)) {
      this.seasons.sort((a, b) => a.id - b.id);
    }
  }

  static async sendNotification(
    entity: MediaRequest,
    media: Media,
    type: Notification,
    queryRunner?: QueryRunner
  ) {
    try {
      if (Number.isSafeInteger(entity.id) && entity.id > 0) {
        await notificationManager.sendNotificationIntent(
          type,
          {
            kind: 'media-request',
            requestId: entity.id,
          },
          queryRunner
        );
        return;
      }
      const { buildMediaRequestNotificationPayload } =
        await import('@server/lib/notifications/intents');
      const payload = await buildMediaRequestNotificationPayload(
        entity,
        media,
        type
      );
      await notificationManager.sendNotification(type, payload, queryRunner);
    } catch (e) {
      logger.error('Something went wrong sending media notification(s)', {
        label: 'Notifications',
        errorMessage: e.message,
        requestId: entity.id,
        mediaId: entity.media.id,
      });
      if (queryRunner) {
        throw e;
      }
    }
  }
}

export default MediaRequest;
