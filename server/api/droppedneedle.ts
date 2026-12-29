import ExternalAPI from '@server/api/externalapi';
import cacheManager from '@server/lib/cache';
import {
  isValidMusicBrainzResourceId,
  normalizeMusicBrainzId,
} from '@server/lib/externalIds';
import { buildServiceUrl } from '@server/utils/serviceUrl';

export interface DroppedNeedleVersionInfo {
  version: string;
  channel?: 'stable' | 'beta' | string;
  build_date?: string | null;
}

export interface DroppedNeedleLibraryStats {
  total_albums: number;
  total_artists: number;
  total_tracks: number;
  total_size_bytes: number;
  lossless_tracks?: number;
  last_scan_at?: number | null;
}

export interface DroppedNeedleHealthResponse {
  version: string;
  channel: string;
  totalAlbums: number;
  totalArtists: number;
  totalTracks: number;
}

export type DroppedNeedleLibraryPlace =
  'yours' | 'waiting' | 'on_server' | 'not_held';

export type DroppedNeedleRequestStatus =
  | 'pending'
  | 'queued'
  | 'downloading'
  | 'awaiting_approval'
  | 'cancelling'
  | 'cancelled'
  | 'failed'
  | 'imported'
  | 'incomplete'
  | 'rejected';

export interface DroppedNeedleRequestAlbumPayload {
  albumMbid: string;
  albumName?: string;
  artistMbid?: string;
  artistName?: string;
  releaseMbid?: string;
}

export interface DroppedNeedleRequestAlbumResult {
  success: boolean;
  message: string;
  musicbrainzId: string;
  status: DroppedNeedleRequestStatus | string;
  place?: DroppedNeedleLibraryPlace | null;
  taskId?: string | null;
  alreadyOwned: boolean;
}

export interface DroppedNeedleRequestTrackPayload {
  recordingMbid: string;
  artistName: string;
  trackTitle: string;
  albumTitle?: string;
  artistMbid?: string;
  releaseGroupMbid?: string;
  releaseMbid?: string;
  durationSeconds?: number;
}

export interface DroppedNeedleRequestTrackResult {
  success: boolean;
  status: DroppedNeedleRequestStatus | string;
  place?: DroppedNeedleLibraryPlace | null;
  taskId?: string | null;
  alreadyOwned: boolean;
}

export interface DroppedNeedleLibraryAlbumItem {
  id: string;
  title: string;
  artistId: string;
  artistName: string;
  artistMbid: string | null;
  releaseGroupMbid: string | null;
  releaseMbid: string | null;
  trackCount: number;
  expectedTrackCount: number | null;
  totalSizeBytes: number;
  place: DroppedNeedleLibraryPlace | string;
  dateAdded: number | null;
}

export interface DroppedNeedleLibraryAlbumsPage {
  items: DroppedNeedleLibraryAlbumItem[];
  total: number;
  next: string | null;
  hasMore: boolean;
}

export interface DroppedNeedleAlbumMatchResult {
  total: number;
  trackCount: number;
  verifiedTrackIds: string[];
  recordingMbids: string[];
}

export interface DroppedNeedleActiveRequestItem {
  musicbrainzId: string;
  albumTitle: string;
  artistName: string;
  artistMbid: string | null;
  releaseMbid: string | null;
  requestKind: string;
  progress: number | null;
  size: number | null;
  sizeRemaining: number | null;
  eta: number | null;
  inLibrary: boolean;
  errorMessage: string | null;
  requestedAt: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const asString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : undefined;

const asNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const asBoolean = (value: unknown): boolean | undefined =>
  typeof value === 'boolean' ? value : undefined;

const MAX_TRACK_HISTORY_PAGES = 1000;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const optionalMbid = (value: unknown): string | null => {
  const s = asString(value);
  return s ? normalizeMusicBrainzId(s) : null;
};

const isHttpConflict = (error: unknown): boolean => {
  if (!isRecord(error)) return false;
  const response = error.response;
  if (isRecord(response) && response.status === 409) return true;
  return error.status === 409;
};

const isHttpNotFound = (error: unknown): boolean => {
  if (!isRecord(error)) return false;
  const response = error.response;
  if (isRecord(response) && response.status === 404) return true;
  return error.status === 404;
};

class DroppedNeedleAPI extends ExternalAPI {
  public static buildUrl(
    settings: {
      hostname: string;
      port: number;
      useSsl?: boolean;
      baseUrl?: string;
    },
    path?: string
  ): string {
    return buildServiceUrl({
      useSsl: settings.useSsl,
      hostname: settings.hostname,
      port: settings.port,
      urlBase: settings.baseUrl,
      path,
    });
  }

  constructor({ url, apiKey }: { url: string; apiKey: string }) {
    super(
      url,
      {},
      {
        headers: {
          'X-Api-Key': apiKey,
        },
        allowPrivateAddresses: true,
        nodeCache: cacheManager.getCache('droppedneedle').data,
      }
    );
  }

  /**
   * Verify connectivity and API key authentication against DroppedNeedle v3.
   * Uses `/api/v3/version` for version metadata and `/api/v3/library/stats`
   * (authenticated) to confirm the API key is valid and active.
   */
  public async testConnection(): Promise<DroppedNeedleHealthResponse> {
    const [versionRaw, statsRaw] = await Promise.all([
      this.get<unknown>('/api/v3/version', {}, 0),
      this.get<unknown>('/api/v3/library/stats', {}, 0),
    ]);

    if (!isRecord(versionRaw) || !asString(versionRaw.version)) {
      throw new Error(
        'DroppedNeedle returned an unexpected /api/v3/version response'
      );
    }
    if (!isRecord(statsRaw)) {
      throw new Error(
        'DroppedNeedle returned an unexpected /api/v3/library/stats response'
      );
    }

    return {
      version: asString(versionRaw.version)!,
      channel: asString(versionRaw.channel) ?? 'stable',
      totalAlbums: asNumber(statsRaw.total_albums) ?? 0,
      totalArtists: asNumber(statsRaw.total_artists) ?? 0,
      totalTracks: asNumber(statsRaw.total_tracks) ?? 0,
    };
  }

  public async requestAlbum(
    payload: DroppedNeedleRequestAlbumPayload
  ): Promise<DroppedNeedleRequestAlbumResult> {
    const albumMbid = optionalMbid(payload.albumMbid);
    if (
      !albumMbid ||
      !UUID_REGEX.test(albumMbid) ||
      !isValidMusicBrainzResourceId(albumMbid)
    ) {
      throw new Error('Invalid album MusicBrainz ID for DroppedNeedle request');
    }
    const artistMbid = optionalMbid(payload.artistMbid) ?? undefined;
    const releaseMbid = optionalMbid(payload.releaseMbid) ?? undefined;

    const body: Record<string, unknown> = {
      musicbrainz_id: albumMbid,
      ...(payload.albumName ? { album: payload.albumName } : {}),
      ...(payload.artistName ? { artist: payload.artistName } : {}),
      ...(artistMbid && isValidMusicBrainzResourceId(artistMbid)
        ? { artist_mbid: artistMbid }
        : {}),
      ...(releaseMbid && isValidMusicBrainzResourceId(releaseMbid)
        ? { release_mbid: releaseMbid }
        : {}),
    };

    const response = await this.post<unknown>('/api/v3/requests/albums', body);
    if (!isRecord(response)) {
      throw new Error(
        'Unexpected response from DroppedNeedle /api/v3/requests/albums'
      );
    }
    const status = asString(response.status);
    if (
      !status ||
      response.success === false ||
      ['rejected', 'failed', 'cancelled'].includes(status)
    )
      throw new Error('DroppedNeedle did not accept the request.');
    const place = asString(response.place) as
      DroppedNeedleLibraryPlace | undefined;
    return {
      success: asBoolean(response.success) ?? true,
      message: asString(response.message) ?? '',
      musicbrainzId: asString(response.musicbrainz_id) ?? albumMbid,
      status,
      place: place ?? null,
      taskId: asString(response.task_id) ?? null,
      alreadyOwned: status === 'imported' || place === 'yours',
    };
  }

  public async requestTrack(
    payload: DroppedNeedleRequestTrackPayload
  ): Promise<DroppedNeedleRequestTrackResult> {
    const recordingMbid = optionalMbid(payload.recordingMbid);
    if (
      !recordingMbid ||
      !UUID_REGEX.test(recordingMbid) ||
      !isValidMusicBrainzResourceId(recordingMbid)
    ) {
      throw new Error(
        'Invalid recording MusicBrainz ID for DroppedNeedle track request'
      );
    }

    const artistMbid = optionalMbid(payload.artistMbid) ?? undefined;
    const releaseGroupMbid =
      optionalMbid(payload.releaseGroupMbid) ?? undefined;
    const releaseMbid = optionalMbid(payload.releaseMbid) ?? undefined;

    const body: Record<string, unknown> = {
      recording_mbid: recordingMbid,
      artist_name: payload.artistName,
      track_title: payload.trackTitle,
      ...(payload.albumTitle ? { album_title: payload.albumTitle } : {}),
      ...(artistMbid && isValidMusicBrainzResourceId(artistMbid)
        ? { artist_mbid: artistMbid }
        : {}),
      ...(releaseGroupMbid && isValidMusicBrainzResourceId(releaseGroupMbid)
        ? { release_group_mbid: releaseGroupMbid }
        : {}),
      ...(releaseMbid && isValidMusicBrainzResourceId(releaseMbid)
        ? { release_mbid: releaseMbid }
        : {}),
      ...(typeof payload.durationSeconds === 'number' &&
      Number.isFinite(payload.durationSeconds) &&
      payload.durationSeconds > 0
        ? { duration_seconds: Math.round(payload.durationSeconds) }
        : {}),
    };

    try {
      const response = await this.post<unknown>(
        '/api/v3/requests/tracks',
        body
      );
      if (!isRecord(response)) {
        throw new Error(
          'Unexpected response from DroppedNeedle /api/v3/requests/tracks'
        );
      }
      const status = asString(response.status);
      if (
        !status ||
        response.success === false ||
        ['rejected', 'failed', 'cancelled'].includes(status)
      )
        throw new Error('DroppedNeedle did not accept the request.');
      const place = asString(response.place) as
        DroppedNeedleLibraryPlace | undefined;
      return {
        success: true,
        status,
        place: place ?? null,
        taskId: asString(response.task_id) ?? null,
        alreadyOwned: status === 'imported' || place === 'yours',
      };
    } catch (error) {
      if (isHttpConflict(error)) {
        return {
          success: true,
          status: 'imported',
          place: 'yours',
          taskId: null,
          alreadyOwned: true,
        };
      }
      throw error;
    }
  }

  public async getLibraryAlbumsPage(
    after?: string | null,
    limit = 100
  ): Promise<DroppedNeedleLibraryAlbumsPage> {
    const params: Record<string, string | number> = {
      limit: Math.max(1, Math.min(200, Math.floor(limit))),
    };
    if (after) {
      params.after = after;
    }

    const response = await this.get<unknown>(
      '/api/v3/library/albums',
      { params },
      0
    );
    if (
      !isRecord(response) ||
      !Array.isArray(response.items) ||
      !Number.isSafeInteger(response.total) ||
      (response.total as number) < 0 ||
      (response.next != null && !asString(response.next))
    ) {
      throw new Error(
        'Unexpected response from DroppedNeedle /api/v3/library/albums'
      );
    }

    const items: DroppedNeedleLibraryAlbumItem[] = response.items
      .filter(isRecord)
      .map((raw) => ({
        id: asString(raw.id) ?? '',
        title: asString(raw.title) ?? '',
        artistId: asString(raw.artist_id) ?? '',
        artistName: asString(raw.artist_name) ?? '',
        artistMbid: optionalMbid(raw.artist_mbid),
        releaseGroupMbid: optionalMbid(raw.release_group_mbid),
        releaseMbid: optionalMbid(raw.release_mbid),
        trackCount: asNumber(raw.track_count) ?? 0,
        expectedTrackCount: asNumber(raw.expected_track_count) ?? null,
        totalSizeBytes: asNumber(raw.total_size_bytes) ?? 0,
        place: asString(raw.place) ?? 'yours',
        dateAdded: asNumber(raw.date_added) ?? null,
      }))
      .filter((item) => item.id.length > 0);

    if (items.length !== response.items.length)
      throw new Error('Incomplete DroppedNeedle album records.');
    const next = asString(response.next) ?? null;
    return {
      items,
      total: asNumber(response.total) ?? items.length,
      next,
      hasMore: Boolean(next && items.length > 0),
    };
  }

  public async getAlbumMatchByMbid(
    mbid: string
  ): Promise<DroppedNeedleAlbumMatchResult | null> {
    const normalized = normalizeMusicBrainzId(mbid);
    if (!normalized || !isValidMusicBrainzResourceId(normalized)) {
      return null;
    }

    try {
      const response = await this.get<unknown>(
        `/api/v3/library/albums/match/${encodeURIComponent(normalized)}`,
        { params: { limit: 200, offset: 0 } },
        60
      );
      if (!isRecord(response) || !Array.isArray(response.items)) {
        return null;
      }
      const recordingMbids = response.items
        .filter(isRecord)
        .map((item) => optionalMbid(item.recording_mbid))
        .filter((id): id is string => Boolean(id));
      const verifiedTrackIds = Array.isArray(response.verified_track_ids)
        ? response.verified_track_ids.filter(
            (id): id is string => typeof id === 'string' && id.length > 0
          )
        : [];
      const total = asNumber(response.total) ?? response.items.length;
      if (total <= 0) {
        return null;
      }
      return {
        total,
        trackCount: response.items.length,
        verifiedTrackIds,
        recordingMbids,
      };
    } catch (error) {
      if (isHttpNotFound(error)) {
        return null;
      }
      throw error;
    }
  }

  public async getTrackOutcomes() {
    const outcomes: {
      mbid?: string;
      taskId?: string;
      requestedAt: number;
      status?: string;
    }[] = [];
    let totalPages = 1;
    for (let page = 1; page <= totalPages; page += 1) {
      const response = await this.get<unknown>(
        '/api/v3/requests/history',
        {
          params: {
            kind: 'track',
            page,
            page_size: 100,
            sort: 'newest',
          },
        },
        0
      );
      if (!isRecord(response) || !Array.isArray(response.items))
        throw new Error('Invalid DroppedNeedle track history.');
      if (page === 1 && response.total_pages !== undefined) {
        const reportedTotalPages = response.total_pages;
        if (
          typeof reportedTotalPages !== 'number' ||
          !Number.isSafeInteger(reportedTotalPages) ||
          reportedTotalPages < 1
        )
          throw new Error('Invalid DroppedNeedle track history page count.');
        totalPages = Math.min(reportedTotalPages, MAX_TRACK_HISTORY_PAGES);
      }
      outcomes.push(
        ...response.items.filter(isRecord).map((item) => {
          const mbid = optionalMbid(item.musicbrainz_id);
          return {
            ...(mbid ? { mbid } : {}),
            taskId: asString(item.task_id),
            requestedAt: (asNumber(item.requested_at) ?? 0) * 1000,
            status: asString(item.status),
          };
        })
      );
    }
    return outcomes;
  }

  public async getActiveRequests(): Promise<DroppedNeedleActiveRequestItem[]> {
    const response = await this.get<unknown>('/api/v3/requests/active', {}, 0);
    if (!isRecord(response) || !Array.isArray(response.items)) {
      return [];
    }

    return response.items
      .filter(isRecord)
      .map((raw) => ({
        musicbrainzId:
          optionalMbid(raw.musicbrainz_id) ??
          asString(raw.musicbrainz_id) ??
          '',
        albumTitle: asString(raw.album_title) ?? '',
        artistName: asString(raw.artist_name) ?? '',
        artistMbid: optionalMbid(raw.artist_mbid),
        releaseMbid: optionalMbid(raw.release_mbid),
        requestKind: asString(raw.request_kind) ?? 'album',
        progress: asNumber(raw.progress) ?? null,
        size: asNumber(raw.size) ?? null,
        sizeRemaining: asNumber(raw.size_remaining) ?? null,
        eta: asNumber(raw.eta) ?? null,
        inLibrary: asBoolean(raw.in_library) ?? false,
        errorMessage: asString(raw.error_message) ?? null,
        requestedAt: asNumber(raw.requested_at) ?? 0,
      }))
      .filter((item) => item.musicbrainzId.length > 0);
  }

  public async cancelActiveRequest(musicbrainzId: string): Promise<void> {
    const normalized = normalizeMusicBrainzId(musicbrainzId);
    if (!normalized || !isValidMusicBrainzResourceId(normalized)) {
      return;
    }
    try {
      await this.axios.delete(
        `/api/v3/requests/active/${encodeURIComponent(normalized)}`
      );
    } catch (error) {
      if (!isHttpNotFound(error)) {
        throw error;
      }
    }
  }
}

export default DroppedNeedleAPI;
