import DroppedNeedleAPI, {
  type DroppedNeedleLibraryAlbumItem,
} from '@server/api/droppedneedle';
import { MediaStatus, MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { normalizeMusicBrainzId } from '@server/lib/externalIds';
import { getExternalRuntimeConfig } from '@server/lib/externalRuntimeConfig';
import { runMediaEntityMutation } from '@server/lib/mediaMutation';
import { upsertMediaSearchMetadata } from '@server/lib/mediaSearchMetadata';
import { isAurralPartialTrackCount } from '@server/lib/musicAvailability';
import type {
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
import type { DroppedNeedleSettings } from '@server/lib/settings';
import { getHttpErrorDetails } from '@server/utils/httpError';
import { uniqWith } from 'lodash';

type SyncStatus = StatusBase & {
  currentServer: DroppedNeedleSettings;
  servers: DroppedNeedleSettings[];
};

const PAGE_SIZE = 100;
const SCAN_START_MARGIN_MS = 1_000;

class DroppedNeedleScanner
  extends BaseScanner<DroppedNeedleLibraryAlbumItem>
  implements RunnableScanner<SyncStatus>
{
  private servers: DroppedNeedleSettings[] = [];
  private currentServer!: DroppedNeedleSettings;
  private scannedServiceMbIds: Set<string> = new Set();
  private scannedAvailableServiceMbIds: Set<string> = new Set();
  private processedAlbumCount = 0;
  private totalAlbumCount = 0;
  private didScan = false;
  private scanStartedAt = 0;

  constructor() {
    super('DroppedNeedle Scan', { bundleSize: 50 });
  }

  public status(): SyncStatus {
    return {
      running: this.running,
      progress: this.processedAlbumCount,
      total: this.totalAlbumCount,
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

    this.scannedServiceMbIds.clear();
    this.scannedAvailableServiceMbIds.clear();
    this.processedAlbumCount = 0;
    this.totalAlbumCount = 0;
    this.didScan = false;
    this.scanStartedAt = Date.now();

    try {
      this.servers = uniqWith(
        structuredClone(settings.droppedneedle),
        (left, right) =>
          left.hostname === right.hostname &&
          left.port === right.port &&
          left.baseUrl === right.baseUrl
      );

      for (const server of this.servers) {
        this.currentServer = server;
        if (!server.syncEnabled) {
          continue;
        }

        this.log(
          `Beginning to process DroppedNeedle server: ${server.name}`,
          'info'
        );

        let cursor: string | null = null;
        const seenCursors = new Set<string>();
        const seenAlbumIds = new Set<string>();
        let received = 0;
        let expected: number | undefined;
        let hasMore = true;

        while (hasMore) {
          if (!this.running || this.sessionId !== sessionId)
            throw new Error('Sync was aborted.');
          const albumPage = await runWithServarrServiceSnapshot(
            'droppedneedle',
            server,
            async (current) => {
              const client = new DroppedNeedleAPI({
                apiKey: current.apiKey,
                url: DroppedNeedleAPI.buildUrl(current),
              });
              return client.getLibraryAlbumsPage(cursor, PAGE_SIZE);
            }
          );

          if (expected === undefined) {
            expected = albumPage.total;
            this.totalAlbumCount += expected;
          }
          received += albumPage.items.length;
          // A partial page sequence must never trigger orphan cleanup.
          if (
            albumPage.total !== expected ||
            received > expected ||
            (albumPage.next !== null &&
              (seenCursors.has(albumPage.next) ||
                albumPage.items.length === 0 ||
                received >= expected ||
                seenCursors.size >= 10000)) ||
            (!albumPage.next && received !== expected)
          ) {
            throw new Error('Incomplete DroppedNeedle album inventory.');
          }
          if (albumPage.next) seenCursors.add(albumPage.next);
          for (const album of albumPage.items) {
            if (!this.running || this.sessionId !== sessionId) {
              throw new Error('Sync was aborted.');
            }
            // Overlapping pages can reach the expected count while omitting albums.
            if (!album.id || seenAlbumIds.has(album.id)) {
              throw new Error('Incomplete DroppedNeedle album inventory.');
            }
            seenAlbumIds.add(album.id);
            await this.processDroppedNeedleAlbum(album);
          }

          cursor = albumPage.next;
          hasMore = albumPage.hasMore && Boolean(cursor);
        }

        this.log(`Completed DroppedNeedle server scan: ${server.name}`, 'info');
      }

      if (!this.running || this.sessionId !== sessionId) return;
      this.didScan = this.servers.some((server) => server.syncEnabled);
      if (this.didScan) {
        await this.cleanupOrphanedAlbums();
      }
    } catch (e) {
      if (e instanceof ServarrServiceAuthorityChangedError) {
        this.log(
          'DroppedNeedle server configuration changed mid-scan; stopping safely.',
          'warn'
        );
      } else {
        const details = getHttpErrorDetails(e);
        this.log('DroppedNeedle scan aborted due to error', 'error', {
          errorMessage: e instanceof Error ? e.message : String(e),
          ...(details.status ? { httpStatus: details.status } : {}),
        });
      }
    } finally {
      this.endRun(sessionId);
    }
  }

  private async processDroppedNeedleAlbum(
    album: DroppedNeedleLibraryAlbumItem
  ): Promise<void> {
    try {
      // Release IDs identify editions, not album groups.
      const rawMbId = album.releaseGroupMbid;
      if (!rawMbId) {
        return;
      }

      const mbId = normalizeMusicBrainzId(rawMbId);
      const trackCount = album.trackCount ?? 0;
      const expectedCount = album.expectedTrackCount ?? trackCount;
      const held = album.place === 'yours' || album.place === 'on_server';
      const hasFile =
        held &&
        trackCount > 0 &&
        (expectedCount <= 0 || trackCount >= expectedCount);
      const hasSomeTracks =
        held &&
        expectedCount > 0 &&
        isAurralPartialTrackCount(trackCount, expectedCount);

      let partiallyAvailable = false;
      if (hasSomeTracks) {
        const tracked = await getRepository(Media).findOne({
          where: { mbId, mediaType: MediaType.MUSIC },
        });
        partiallyAvailable =
          tracked?.status === MediaStatus.PROCESSING ||
          tracked?.status === MediaStatus.PARTIALLY_AVAILABLE;
      }

      const processing =
        album.place === 'waiting' && !hasFile && !partiallyAvailable;

      this.scannedServiceMbIds.add(`${this.currentServer.id}:${mbId}`);

      if (hasFile && !processing) {
        this.scannedAvailableServiceMbIds.add(
          `${this.currentServer.id}:${mbId}`
        );
      }

      await this.processMusic(mbId, {
        serviceId: this.currentServer.id,
        musicServiceType: 'droppedneedle',
        externalServiceSlug: mbId,
        title: album.title || 'Unknown Album',
        processing,
        hasFile,
        partiallyAvailable,
        mutationGuard: (callback) =>
          runWithServarrServiceSnapshot(
            'droppedneedle',
            this.currentServer,
            callback
          ),
      });

      const media = await getRepository(Media).findOne({
        where: { mbId, mediaType: MediaType.MUSIC },
      });
      await upsertMediaSearchMetadata(media?.id, {
        title: album.title || undefined,
        artist: album.artistName || undefined,
        format: 'Music',
        provider: this.currentServer.name,
        externalIds: mbId,
      });
    } finally {
      this.processedAlbumCount += 1;
    }
  }

  private async cleanupOrphanedAlbums(): Promise<void> {
    const mediaRepository = getRepository(Media);

    const scannedServiceIds = new Set(
      this.servers
        .filter((server) => server.syncEnabled)
        .map((server) => server.id)
    );

    await forEachMediaCleanupBatch(
      { mediaType: MediaType.MUSIC },
      async (media) => {
        // Music providers share one ID space. A change of primary provider
        // must not leave stale availability from a scanned server behind.
        const mbId = media.mbId
          ? normalizeMusicBrainzId(media.mbId)
          : undefined;

        const currentAvailableServiceIds = media.availableMusicServiceIds ?? [];
        const nextAvailableServiceIds = currentAvailableServiceIds.filter(
          (serverId) =>
            !scannedServiceIds.has(serverId) ||
            (mbId !== undefined &&
              this.scannedAvailableServiceMbIds.has(`${serverId}:${mbId}`))
        );
        const availabilityChanged =
          nextAvailableServiceIds.length !==
            currentAvailableServiceIds.length ||
          nextAvailableServiceIds.some(
            (serverId, index) => serverId !== currentAvailableServiceIds[index]
          );
        const touchedDuringScan =
          media.updatedAt instanceof Date &&
          media.updatedAt.getTime() >=
            this.scanStartedAt - SCAN_START_MARGIN_MS;
        const shouldResetProcessing =
          media.musicServiceType === 'droppedneedle' &&
          media.serviceId != null &&
          scannedServiceIds.has(media.serviceId) &&
          media.status === MediaStatus.PROCESSING &&
          mbId &&
          !touchedDuringScan &&
          !this.scannedServiceMbIds.has(`${media.serviceId}:${mbId}`);

        if (availabilityChanged || shouldResetProcessing) {
          await runMediaEntityMutation(media, () =>
            runWithServarrServiceSnapshots(
              'droppedneedle',
              this.servers.filter((server) => server.syncEnabled),
              async () => {
                const current = await mediaRepository.findOneBy({
                  id: media.id,
                });
                if (
                  !current ||
                  current.musicServiceType !== media.musicServiceType ||
                  current.serviceId !== media.serviceId ||
                  current.mbId !== media.mbId ||
                  current.updatedAt?.getTime() !== media.updatedAt?.getTime()
                ) {
                  return false;
                }
                if (availabilityChanged) {
                  current.availableMusicServiceIds = nextAvailableServiceIds;
                }
                if (
                  shouldResetProcessing &&
                  current.status === MediaStatus.PROCESSING &&
                  !(
                    current.updatedAt instanceof Date &&
                    current.updatedAt.getTime() >=
                      this.scanStartedAt - SCAN_START_MARGIN_MS
                  )
                ) {
                  current.status = MediaStatus.UNKNOWN;
                }
                await mediaRepository.save(current);
                return true;
              },
              {
                requireExactAuthoritySet: true,
                includeCurrent: (server) => server.syncEnabled,
              }
            )
          );
        }
      }
    );
  }
}

export const droppedneedleScanner = new DroppedNeedleScanner();
