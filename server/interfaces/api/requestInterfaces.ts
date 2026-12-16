import type { MediaType } from '@server/constants/media';
import type { MediaRequest } from '@server/entity/MediaRequest';
import type {
  RequestStatusHistoryItem,
  RequestStatusSnapshot,
} from '@server/lib/requestStatus';
import type {
  RequestStatusSortDirection,
  RequestStatusSortField,
} from '@server/lib/requestStatusSort';
import type { NonFunctionProperties, PaginatedResponse } from './common';
import type { SeasonEpisodeSelection } from './seasonInterfaces';

export interface RequestResultsResponse extends PaginatedResponse {
  results: (NonFunctionProperties<MediaRequest> & {
    currentStatus?: RequestStatusSnapshot;
    profileName?: string;
    canRemove?: boolean;
  })[];
  status?: number;
  message?: string;
  serviceErrors: {
    radarr: { id: number; name: string }[];
    sonarr: { id: number; name: string }[];
    lidarr: { id: number; name: string }[];
    readarr: { id: number; name: string }[];
    sportarr: { id: number; name: string }[];
  };
}

export type RequestTargetOptions = {
  profileId: number | null;
  rootFolder: string | null;
  languageProfileId?: number | null;
  tags: number[] | null;
};

export type RequesterSelectedOptions = {
  profile?: boolean;
  rootFolder?: boolean;
  languageProfile?: boolean;
  tags?: boolean;
};
export interface StreamingRequestPolicyRejectionResponse {
  status: number;
  code: 'STREAMING_REQUEST_POLICY_REJECTED';
  message: string;
  allowOverride: boolean;
}

export type MediaRequestBody = {
  mediaType: MediaType;
  mediaId: number | string;
  /** AniList work ID for a verified manga edition selected from discovery. */
  anilistId?: number;
  tvdbId?: number;
  seasons?: number[] | 'all';
  seasonRequests?: SeasonEpisodeSelection[];
  monitorFutureSeasons?: boolean;
  watchAheadEpisodeCount?: number;
  watchAheadUsesUserDefault?: boolean;
  is4k?: boolean;
  serverId?: number;
  requestServiceServerId?: number;
  profileId?: number | null;
  profileName?: string;
  rootFolder?: string | null;
  languageProfileId?: number | null;
  metadataLanguageId?: number | null;
  sonarrSeasonType?: string | null;
  metadataProfileId?: number;
  format?: 'ebook' | 'audiobook' | 'both';
  editionId?: string;
  isbn13?: string;
  preferredEditionId?: string;
  preferredIsbn13?: string;
  editionPolicy?: 'only' | 'either' | 'alongside';
  variantKey?: string;
  authorId?: string;
  userId?: number;
  tags?: number[] | null;
  requestTargetOptions?: RequestTargetOptions;
  requesterSelectedOptions?: RequesterSelectedOptions;
  requesterTagOnly?: boolean;
  ignoreQuota?: boolean;
  tradeMovie?: { id: number; tmdbId: number; updatedAt: string };
  requestQuotaApproval?: boolean;
  bypassStreamingRequestPolicy?: boolean;
  /** Music: request a release even when its songs will already come. */
  force?: boolean;
};

export type BulkMediaRequestItem = {
  mediaId: string;
  title?: string;
  isbn13?: string;
  editionId?: string;
  authorId?: string;
  /**
   * Books: set only when the person chose this edition (a narrator). Without
   * it, editionId and isbn13 identify the work and never pin an edition.
   */
  editionPolicy?: 'only' | 'either';
};

export type BulkMediaRequestBody = {
  mediaType: MediaType.MUSIC | MediaType.BOOK;
  items: BulkMediaRequestItem[];
  format?: 'ebook' | 'audiobook' | 'both';
  serverId?: number;
  profileId?: number;
  profileName?: string;
  rootFolder?: string;
  metadataProfileId?: number;
  userId?: number;
  tags?: number[];
};

export type BulkMediaRequestResult = {
  mediaId: string;
  title?: string;
  reason: string;
};

/** Stable per-item outcome codes clients can word for members. */
export type BulkMediaRequestOutcomeCode =
  | 'created'
  | 'in_library'
  | 'already_requested'
  | 'failed_request'
  | 'blocklisted'
  | 'edition_unavailable'
  | 'quota'
  | 'not_allowed'
  | 'unavailable';

export type BulkMediaRequestItemResult = {
  mediaId: string;
  title?: string;
  outcome: 'created' | 'skipped' | 'failed';
  code: BulkMediaRequestOutcomeCode;
  reason?: string;
  /** The created request, or the person's failed request to retry instead. */
  requestId?: number;
};

export type BulkMediaRequestResponse = {
  created: MediaRequest[];
  skipped: BulkMediaRequestResult[];
  failed: BulkMediaRequestResult[];
  /** Every item in submitted order, with a stable outcome code. */
  results?: BulkMediaRequestItemResult[];
};

export type PersonMovieBulkRequestBody = {
  movieIds: number[];
};

export type PersonMovieBulkRequestResult = {
  movieId: number;
  reason: string;
};

export type PersonMovieBulkRequestResponse = {
  created: number[];
  skipped: PersonMovieBulkRequestResult[];
  failed: PersonMovieBulkRequestResult[];
  stoppedReason?: string;
};

export interface RequestStatusResultsResponse extends PaginatedResponse {
  results: {
    request: NonFunctionProperties<MediaRequest>;
    status: RequestStatusSnapshot;
    canRemove?: boolean;
  }[];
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
  olderCount: number;
}

export interface RequestStatusUsersResponse extends PaginatedResponse {
  results: {
    id: number;
    displayName: string;
    avatar: string;
  }[];
}

export interface RequestDownloadAssetResponse {
  id: string;
  name: string;
  size?: number;
  format?: 'ebook' | 'audiobook';
}

export interface RequestDownloadAssetsResponse {
  results: RequestDownloadAssetResponse[];
  hadErrors: boolean;
  /**
   * false when this server can't hand out files for this kind of request at
   * all (no download path mapping it can see), as opposed to "none yet"
   */
  downloadsSupported?: boolean;
}

export type RequestStatusQuery = {
  requestId?: number;
  mediaId?: number;
  requestedBy?: number;
  mediaType?: MediaType | 'all';
  bookFormat?: 'ebook' | 'audiobook';
  timeFrame?: '7d' | '14d' | '30d' | '1m' | '6m' | 'all';
  search?: string;
  filter?: string;
  sort?: RequestStatusSortField;
  sortDirection?: RequestStatusSortDirection;
};

export type RequestStatusDetailHistoryItem = Omit<
  RequestStatusHistoryItem,
  'downloadId'
> & {
  downloadId?: string | null;
};

export interface RequestStatusDetailResponse {
  request: NonFunctionProperties<MediaRequest>;
  current: RequestStatusSnapshot;
  bookOrbitRequests?: { format: 'ebook' | 'audiobook'; url: string }[];
  history: {
    results: RequestStatusDetailHistoryItem[];
    total: number;
  };
}
