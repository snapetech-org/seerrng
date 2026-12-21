import type { QueueItem } from '@server/api/servarr/base';
import LidarrAPI from '@server/api/servarr/lidarr';
import RadarrAPI from '@server/api/servarr/radarr';
import ReadarrAPI from '@server/api/servarr/readarr';
import SonarrAPI from '@server/api/servarr/sonarr';
import { getRepository } from '@server/datasource';
import DownloadRecoveryState, {
  type DownloadRecoveryServiceType,
} from '@server/entity/DownloadRecoveryState';
import { observeInterventionQueue } from '@server/lib/queueInterventions';
import {
  getSettings,
  type DVRSettings,
  type ReadarrSettings,
} from '@server/lib/settings';
import logger from '@server/logger';
import { mapWithConcurrency } from '@server/utils/concurrency';
import { isReadarrBackend } from '@server/utils/readarrService';
import { uniqWith } from 'lodash';
import { LessThan, MoreThan } from 'typeorm';
import { isMatchingReadarrDownloadServer } from './downloadtracker';

type RecoveryQueueItem = QueueItem & {
  movieId?: number;
  seriesId?: number;
  albumId?: number;
  bookId?: number;
  book?: {
    id?: number;
  };
};

type RecoveryApi = {
  getQueue: () => Promise<RecoveryQueueItem[]>;
  recoverQueueItem?: SonarrAPI['recoverQueueItem'];
  deleteQueueItem: (
    queueId: number,
    options?: {
      removeFromClient?: boolean;
      blocklist?: boolean;
      skipRedownload?: boolean;
      changeCategory?: boolean;
    }
  ) => Promise<void>;
  refreshMonitoredDownloads: () => Promise<void>;
};

type RecoveryService = {
  serviceType: DownloadRecoveryServiceType;
  label: string;
  server: DVRSettings;
  api: RecoveryApi;
  getExternalId: (item: RecoveryQueueItem) => number | undefined;
  search: (externalId: number) => Promise<void>;
};

type RecoveryDecision =
  | { action: 'retry'; reason: string }
  | { action: 'track'; reason?: string }
  | { action: 'ignore'; reason: string };

const MAX_RETRIES_PER_DOWNLOAD = 3;
const MAX_RETRIES_PER_MEDIA = 3;
const STALLED_AFTER_MS = 2 * 60 * 60 * 1000;
const STALE_STATE_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
export const DOWNLOAD_RECOVERY_MEDIA_CONCURRENCY = 5;

const retryableFailurePattern =
  /\b(encrypted|password|unpack|crc|parity|failed|error|missing|blacklist|rejected|not close enough|couldn't find similar|unable to parse|wrong)\b/i;
// ChaptarrNG blocks the import of a completed, correct download when it cannot
// verify the edition or title/author identity. The release is not defective, so
// it must stay in the client (seeding) for manual import, not be blocklisted.
const bookIdentityImportBlockPattern =
  /(could not verify the expected edition|but import matched|matched same-work sibling|title\/author mismatch|\bno match in local library\b|\bno_match\b)/i;
const nonRetryableImportPattern =
  /\b(permission|access denied|unauthorized|remote path|path does not exist|no files found|disk full|free space|not enough space|folder is not writable)\b/i;

const normalize = (value: unknown): string =>
  typeof value === 'string' ? value.toLowerCase() : '';

const getQueueMessageText = (item: RecoveryQueueItem): string =>
  [
    item.errorMessage,
    ...(item.statusMessages ?? []).flatMap((statusMessage) => [
      statusMessage.title,
      ...(statusMessage.messages ?? []),
    ]),
  ]
    .filter((message): message is string => !!message)
    .join(' ');

// Download clients report a torrent with no seeds as stalled, e.g. qBittorrent's
// "The download is stalled with no connections". Slow downloads are left alone.
const seedlessStallPattern = /\bno (?:connections?|seeds?)\b/i;

export const isSeedlessStall = (item: RecoveryQueueItem): boolean =>
  normalize(item.protocol) === 'torrent' &&
  seedlessStallPattern.test(getQueueMessageText(item));

const getQueueFingerprint = (item: RecoveryQueueItem): string =>
  [
    item.status,
    item.trackedDownloadStatus,
    item.trackedDownloadState,
    item.downloadClient,
    item.indexer,
    getQueueMessageText(item),
  ]
    .filter(Boolean)
    .join(' ');

export const deduplicateRecoveryQueue = <T extends { downloadId?: string }>(
  queueItems: T[]
): T[] =>
  uniqWith(
    queueItems,
    (a, b) => !!a.downloadId && a.downloadId === b.downloadId
  );

export const processRecoveryQueueByMedia = async <T>(
  queueItems: readonly T[],
  getExternalServiceId: (item: T) => number | undefined,
  processItem: (item: T) => Promise<void>,
  concurrency = DOWNLOAD_RECOVERY_MEDIA_CONCURRENCY
): Promise<void> => {
  const itemsByMedia = new Map<number, T[]>();

  for (const item of queueItems) {
    const externalServiceId = getExternalServiceId(item);
    if (
      !Number.isSafeInteger(externalServiceId) ||
      externalServiceId === undefined ||
      externalServiceId <= 0
    ) {
      continue;
    }

    const mediaItems = itemsByMedia.get(externalServiceId) ?? [];
    mediaItems.push(item);
    itemsByMedia.set(externalServiceId, mediaItems);
  }

  await mapWithConcurrency(
    [...itemsByMedia.values()],
    concurrency,
    async (mediaItems) => {
      for (const item of mediaItems) {
        await processItem(item);
      }
    }
  );
};

// Legacy rows only recorded a lifetime count and the last observation.
// Freeze that conservative estimate before another poll changes updatedAt.
const retryTimesFor = (
  state: Pick<DownloadRecoveryState, 'retryTimes' | 'retryCount' | 'updatedAt'>
): number[] =>
  state.retryTimes ??
  Array.from(
    { length: Math.min(MAX_RETRIES_PER_DOWNLOAD, state.retryCount) },
    () => state.updatedAt.getTime()
  );

const isProgressState = (item: RecoveryQueueItem): boolean => {
  const status = normalize(item.status);
  const trackedState = normalize(item.trackedDownloadState);

  return ['downloading', 'queued', 'stalled'].some(
    (value) => status === value || trackedState === value
  );
};

const isPausedDownload = (item: RecoveryQueueItem): boolean =>
  normalize(item.status) === 'paused' ||
  normalize(item.trackedDownloadState) === 'paused';

class DownloadRecovery {
  private running = false;

  public status(): { running: boolean } {
    return { running: this.running };
  }

  public async run(): Promise<void> {
    if (this.running) {
      logger.debug('Download recovery already running. Skipping run.', {
        label: 'Download Recovery',
      });
      return;
    }

    this.running = true;

    try {
      const services = this.getServices();
      await Promise.all(
        services.map((service) => this.processService(service))
      );
    } finally {
      this.running = false;
    }
  }

  private getServices(): RecoveryService[] {
    const settings = getSettings();
    const services: RecoveryService[] = [];

    const radarrServers = uniqWith(settings.radarr, (a, b) =>
      this.isSameDvrServer(a, b)
    );
    for (const server of radarrServers) {
      if (!server.syncEnabled) {
        continue;
      }
      const radarr = new RadarrAPI({
        apiKey: server.apiKey,
        url: RadarrAPI.buildUrl(server, '/api/v3'),
      });
      services.push({
        serviceType: 'radarr',
        label: 'Radarr',
        server,
        api: radarr,
        getExternalId: (item) => item.movieId,
        search: (externalId) => radarr.searchMovie(externalId),
      });
    }

    const sonarrServers = uniqWith(settings.sonarr, (a, b) =>
      this.isSameDvrServer(a, b)
    );
    for (const server of sonarrServers) {
      if (!server.syncEnabled) {
        continue;
      }
      const sonarr = new SonarrAPI({
        apiKey: server.apiKey,
        url: SonarrAPI.buildUrl(server, '/api/v3'),
      });
      services.push({
        serviceType: 'sonarr',
        label: 'Sonarr',
        server,
        api: sonarr,
        getExternalId: (item) => item.seriesId,
        search: (externalId) => sonarr.searchSeriesOrThrow(externalId),
      });
    }

    const lidarrServers = uniqWith(settings.lidarr, (a, b) =>
      this.isSameDvrServer(a, b)
    );
    for (const server of lidarrServers) {
      if (!server.syncEnabled) {
        continue;
      }
      const lidarr = new LidarrAPI({
        apiKey: server.apiKey,
        url: LidarrAPI.buildUrl(server, '/api/v1'),
      });
      services.push({
        serviceType: 'lidarr',
        label: 'Lidarr',
        server,
        api: lidarr,
        getExternalId: (item) => item.albumId,
        search: (externalId) => lidarr.searchExistingAlbum(externalId),
      });
    }

    const readarrServers = uniqWith(
      settings.readarr.filter((server) => isReadarrBackend(server)),
      (a, b) => isMatchingReadarrDownloadServer(a, b)
    );
    for (const server of readarrServers) {
      if (!server.syncEnabled) {
        continue;
      }
      const readarr = new ReadarrAPI({
        apiKey: server.apiKey,
        url: ReadarrAPI.buildUrl(server, '/api/v1'),
        mediaType: server.serviceType === 'audiobook' ? 'audiobook' : 'ebook',
      });
      services.push({
        serviceType: 'readarr',
        label:
          (server as ReadarrSettings).serviceType === 'audiobook'
            ? 'Audiobookshelf/Readarr'
            : 'Bookshelf/Readarr',
        server,
        api: readarr,
        getExternalId: (item) => item.bookId ?? item.book?.id,
        search: (externalId) => readarr.searchBook(externalId),
      });
    }

    return services;
  }

  private isSameDvrServer(a: DVRSettings, b: DVRSettings): boolean {
    return (
      a.hostname === b.hostname && a.port === b.port && a.baseUrl === b.baseUrl
    );
  }

  private async processService(service: RecoveryService): Promise<void> {
    const stateRepository = getRepository(DownloadRecoveryState);

    try {
      await service.api.refreshMonitoredDownloads();
    } catch (e) {
      logger.debug('Unable to refresh monitored downloads before recovery.', {
        label: 'Download Recovery',
        service: service.label,
        server: service.server.name,
        errorMessage: e instanceof Error ? e.message : String(e),
      });
      return;
    }

    try {
      const queueItems = await service.api.getQueue();
      const uniqueQueueItems = deduplicateRecoveryQueue(queueItems);
      const activeDownloadIds = uniqueQueueItems.map((item) => item.downloadId);
      await observeInterventionQueue(
        service.serviceType,
        service.server,
        uniqueQueueItems
      ).catch(() => {
        logger.debug('Unable to update download intervention inbox.', {
          label: 'Download Recovery',
        });
      });

      await processRecoveryQueueByMedia(
        uniqueQueueItems,
        service.getExternalId,
        async (item) => {
          try {
            await this.processQueueItem(service, item);
          } catch (error) {
            logger.warn('Download recovery failed to process queue item.', {
              label: 'Download Recovery',
              service: service.label,
              server: service.server.name,
              queueId: item.id,
              errorMessage:
                error instanceof Error ? error.message : 'Unknown error',
            });
          }
        }
      );

      await stateRepository.delete({
        serviceType: service.serviceType,
        serviceId: service.server.id,
        updatedAt: LessThan(new Date(Date.now() - STALE_STATE_AFTER_MS)),
      });

      logger.debug('Download recovery checked service queue.', {
        label: 'Download Recovery',
        service: service.label,
        server: service.server.name,
        queueItems: uniqueQueueItems.length,
        activeDownloadIds: activeDownloadIds.length,
      });
    } catch (e) {
      logger.warn('Download recovery failed to process service queue.', {
        label: 'Download Recovery',
        service: service.label,
        server: service.server.name,
        errorMessage: e instanceof Error ? e.message : String(e),
      });
    }
  }

  private async processQueueItem(
    service: RecoveryService,
    item: RecoveryQueueItem
  ): Promise<void> {
    const stateRepository = getRepository(DownloadRecoveryState);
    const externalServiceId = service.getExternalId(item);
    const sizeLeft = String(item.sizeleft ?? 0);
    const currentSizeLeft = Number(item.sizeleft ?? 0);
    const now = new Date();

    if (!item.downloadId || !externalServiceId) {
      return;
    }

    let state = await stateRepository.findOne({
      where: {
        serviceType: service.serviceType,
        serviceId: service.server.id,
        downloadId: item.downloadId,
      },
    });

    if (!state) {
      state = stateRepository.create({
        serviceType: service.serviceType,
        serviceId: service.server.id,
        externalServiceId,
        queueId: item.id,
        retryTimes: [],
        downloadId: item.downloadId,
        releaseTitle: item.title,
        lastSizeLeft: sizeLeft,
        lastProgressAt: now,
      });
      await stateRepository.save(state);
    } else {
      state.retryTimes = retryTimesFor(state);
      const previousSizeLeft = Number(state.lastSizeLeft);
      const sizeChanged =
        Number.isFinite(previousSizeLeft) &&
        previousSizeLeft !== currentSizeLeft;

      state.externalServiceId = externalServiceId;
      state.queueId = item.id;
      state.releaseTitle = item.title;
      state.lastSizeLeft = sizeLeft;

      // Time deliberately spent paused must not consume the stall window.
      if (sizeChanged || isPausedDownload(item)) {
        state.lastProgressAt = now;
      }

      await stateRepository.save(state);
    }

    const decision = this.decide(item, state, now, service.serviceType);

    if (decision.action === 'track') {
      return;
    }

    if (decision.action === 'ignore') {
      state.lastAction = 'ignored';
      state.lastReason = decision.reason;
      await stateRepository.save(state);
      return;
    }

    if (state.retryCount >= MAX_RETRIES_PER_DOWNLOAD) {
      const enteringLimit = state.lastAction !== 'retry-limit';
      state.lastAction = 'retry-limit';
      state.lastReason = decision.reason;
      await stateRepository.save(state);
      if (!enteringLimit) return;
      logger.warn('Download recovery retry limit reached.', {
        label: 'Download Recovery',
        service: service.label,
        server: service.server.name,
        title: item.title,
        downloadId: item.downloadId,
        reason: decision.reason,
      });
      return;
    }

    const cutoff = now.getTime() - STALE_STATE_AFTER_MS;
    const attempts = await stateRepository.find({
      select: { retryTimes: true, retryCount: true, updatedAt: true },
      where: {
        serviceType: service.serviceType,
        serviceId: service.server.id,
        externalServiceId,
        retryCount: MoreThan(0),
        updatedAt: MoreThan(new Date(cutoff)),
      },
    });
    const recentRetryCount = attempts.reduce(
      (count, row) =>
        count + retryTimesFor(row).filter((time) => time > cutoff).length,
      0
    );

    if (recentRetryCount >= MAX_RETRIES_PER_MEDIA) {
      const enteringLimit = state.lastAction !== 'media-retry-limit';
      state.lastAction = 'media-retry-limit';
      state.lastReason = decision.reason;
      await stateRepository.save(state);
      if (!enteringLimit) return;
      logger.warn('Download recovery media retry limit reached.', {
        label: 'Download Recovery',
        service: service.label,
        server: service.server.name,
        title: item.title,
        downloadId: item.downloadId,
        externalServiceId,
        reason: decision.reason,
      });
      return;
    }

    if (service.api.recoverQueueItem) {
      // Sonarr v5 blocklistAndSearch already requests a replacement.
      const result = await service.api.recoverQueueItem(item.id);
      if (result === 'removed') await service.search(externalServiceId);
    } else {
      await service.api.deleteQueueItem(item.id, {
        removeFromClient: true,
        blocklist: true,
        skipRedownload: false,
      });
      await service.search(externalServiceId);
    }

    state.retryTimes = [...retryTimesFor(state), Date.now()];
    state.retryCount += 1;
    state.lastAction = 'retried';
    state.lastReason = decision.reason;
    await stateRepository.save(state);

    logger.info('Download recovery retried queue item.', {
      label: 'Download Recovery',
      service: service.label,
      server: service.server.name,
      title: item.title,
      downloadId: item.downloadId,
      externalServiceId,
      reason: decision.reason,
      retryCount: state.retryCount,
    });
  }

  private decide(
    item: RecoveryQueueItem,
    state: DownloadRecoveryState,
    now: Date,
    serviceType?: DownloadRecoveryServiceType
  ): RecoveryDecision {
    // Clients can retain a stale seedless/failure warning while paused.
    // An explicit pause takes priority over every automatic retry reason.
    if (isPausedDownload(item)) return { action: 'track' };

    const fingerprint = getQueueFingerprint(item);
    const trackedState = normalize(item.trackedDownloadState);
    const trackedStatus = normalize(item.trackedDownloadStatus);
    const status = normalize(item.status);

    if (
      serviceType === 'readarr' &&
      ['importblocked', 'importpending', 'importfailed'].includes(
        trackedState
      ) &&
      bookIdentityImportBlockPattern.test(getQueueMessageText(item))
    ) {
      return {
        action: 'ignore',
        reason:
          'completed download is blocked at import by an edition or title identity check; left for manual import',
      };
    }

    if (trackedState === 'importfailed') {
      if (nonRetryableImportPattern.test(fingerprint)) {
        return {
          action: 'ignore',
          reason: 'import failed with a path, permission, or storage error',
        };
      }

      if (retryableFailurePattern.test(fingerprint)) {
        return {
          action: 'retry',
          reason: 'import failed with retryable error',
        };
      }

      return { action: 'track', reason: 'import failure is not classified' };
    }

    if (
      status === 'failed' ||
      trackedStatus === 'error' ||
      retryableFailurePattern.test(fingerprint)
    ) {
      return { action: 'retry', reason: 'download failed or was rejected' };
    }

    if (
      trackedStatus === 'warning' &&
      retryableFailurePattern.test(fingerprint)
    ) {
      return { action: 'retry', reason: 'download warning is retryable' };
    }

    const lastProgressAt = new Date(state.lastProgressAt).getTime();
    const stalledForMs = now.getTime() - lastProgressAt;

    if (
      isProgressState(item) &&
      isSeedlessStall(item) &&
      stalledForMs >= STALLED_AFTER_MS
    ) {
      return {
        action: 'retry',
        reason: 'download had no seeds for 2 hours',
      };
    }

    return { action: 'track' };
  }
}

const downloadRecovery = new DownloadRecovery();

export default downloadRecovery;
