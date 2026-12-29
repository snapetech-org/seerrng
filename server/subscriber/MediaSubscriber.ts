import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import MediaServiceStatus from '@server/entity/MediaServiceStatus';
import Season from '@server/entity/Season';
import SeasonRequest, {
  isActiveSeasonRequest,
  isOutstandingSeasonRequest,
} from '@server/entity/SeasonRequest';
import { isBookRequestFileAvailable } from '@server/lib/bookAvailability';
import { isComicRequestAvailable } from '@server/lib/comicAvailability';
import { getExternalRuntimeConfig } from '@server/lib/externalRuntimeConfig';
import {
  getMagazineRequestTarget,
  isMagazineRequestFileAvailable,
} from '@server/lib/magazineAvailability';
import notificationManager, { Notification } from '@server/lib/notifications';
import logger from '@server/logger';
import type {
  EntityManager,
  EntitySubscriberInterface,
  FindOptionsWhere,
  UpdateEvent,
} from 'typeorm';
import { And, EventSubscriber, In, LessThanOrEqual, MoreThan } from 'typeorm';

export const MEDIA_SUBSCRIBER_REQUEST_BATCH_SIZE = 250;

@EventSubscriber()
export class MediaSubscriber implements EntitySubscriberInterface<Media> {
  private async forEachRequestBatch(
    manager: EntityManager,
    where: FindOptionsWhere<MediaRequest>,
    callback: (requests: MediaRequest[]) => Promise<void>
  ): Promise<void> {
    const requestRepository = manager.getRepository(MediaRequest);
    const newestRequest = await requestRepository.findOne({
      where,
      select: { id: true },
      order: { id: 'DESC' },
      relationLoadStrategy: 'query',
    });
    const maxId = newestRequest?.id;
    if (!Number.isSafeInteger(maxId) || !maxId || maxId <= 0) {
      return;
    }

    let afterId = 0;
    while (afterId < maxId) {
      const requests = (
        await requestRepository.find({
          where: {
            ...where,
            id: And(MoreThan(afterId), LessThanOrEqual(maxId)),
          },
          order: { id: 'ASC' },
          take: MEDIA_SUBSCRIBER_REQUEST_BATCH_SIZE,
          relationLoadStrategy: 'query',
        })
      )
        .filter(
          (request) =>
            Number.isSafeInteger(request.id) &&
            request.id > afterId &&
            request.id <= maxId
        )
        .sort((left, right) => left.id - right.id)
        .slice(0, MEDIA_SUBSCRIBER_REQUEST_BATCH_SIZE);
      if (!requests.length) {
        return;
      }

      await callback(requests);
      afterId = requests[requests.length - 1].id;

      if (requests.length < MEDIA_SUBSCRIBER_REQUEST_BATCH_SIZE) {
        return;
      }
    }
  }

  private isBookRequestSatisfied(media: Media, request: MediaRequest): boolean {
    if (media.status === MediaStatus.DELETED) {
      return true;
    }

    return isBookRequestFileAvailable(media, request);
  }

  private async isMovieRequestAvailableAtDestination(
    manager: EntityManager,
    media: Media,
    request: MediaRequest
  ): Promise<boolean> {
    const format = request.is4k ? '4k' : 'standard';
    const target = request.serviceTargets?.find(
      (item) => item.serviceType === 'radarr' && item.format === format
    );
    const serverId =
      request.serverId ??
      target?.serverId ??
      getExternalRuntimeConfig().radarr.find(
        (server) => server.isDefault && server.is4k === request.is4k
      )?.id;
    if (serverId == null) return false;

    const observed = await manager.getRepository(MediaServiceStatus).findOneBy({
      mediaId: media.id,
      serviceType: 'radarr',
      serverId,
      format,
    });
    return (
      observed?.status === MediaStatus.AVAILABLE ||
      observed?.status === MediaStatus.DELETED
    );
  }

  private async isPendingTvRequestAvailable(
    manager: EntityManager,
    media: Media,
    request: MediaRequest
  ): Promise<boolean> {
    const seasons = request.seasons.filter(isOutstandingSeasonRequest);
    if (seasons.length === 0) return false;
    const format = request.is4k ? '4k' : 'standard';
    const target = request.serviceTargets?.find(
      (item) => item.serviceType === 'sonarr' && item.format === format
    );
    const serverId =
      request.serverId ??
      target?.serverId ??
      getExternalRuntimeConfig().sonarr.find(
        (server) => server.isDefault && server.is4k === request.is4k
      )?.id;
    const statusKey = request.is4k ? 'status4k' : 'status';
    if (serverId != null) {
      const observed = await manager
        .getRepository(MediaServiceStatus)
        .findOneBy({
          mediaId: media.id,
          serviceType: 'sonarr',
          serverId,
          format,
        });
      if (observed) {
        return (
          observed.status === MediaStatus.AVAILABLE ||
          seasons.every(
            (season) =>
              observed.seasonStatuses?.[season.seasonNumber] ===
              MediaStatus.AVAILABLE
          )
        );
      }
      // An available copy on a different destination cannot satisfy this request.
      if (media[request.is4k ? 'serviceId4k' : 'serviceId'] !== serverId)
        return false;
    }
    return (
      media[statusKey] === MediaStatus.AVAILABLE ||
      seasons.every((season) =>
        media.seasons.some(
          (owned) =>
            owned.seasonNumber === season.seasonNumber &&
            owned[statusKey] === MediaStatus.AVAILABLE
        )
      )
    );
  }

  private async updateChildRequestStatus(
    manager: EntityManager,
    event: Media,
    is4k: boolean
  ) {
    const requestRepository = manager.getRepository(MediaRequest);

    await this.forEachRequestBatch(
      manager,
      {
        media: { id: event.id },
        status: MediaRequestStatus.PENDING,
        is4k,
      },
      async (requests) => {
        for (const request of requests) {
          if (
            request.serviceTargets?.some((target) => target.requesterTagOnly)
          ) {
            continue;
          }
          if (
            event.mediaType === MediaType.TV &&
            !(await this.isPendingTvRequestAvailable(manager, event, request))
          )
            continue;
          if (
            event.mediaType === MediaType.MOVIE &&
            !(await this.isMovieRequestAvailableAtDestination(
              manager,
              event,
              request
            ))
          )
            continue;
          if (
            event.mediaType === MediaType.MAGAZINE
              ? isMagazineRequestFileAvailable(event, request)
              : event.mediaType === MediaType.COMIC
                ? isComicRequestAvailable(event, request)
                : event.mediaType !== MediaType.BOOK ||
                  this.isBookRequestSatisfied(event, request)
          ) {
            // Mark the request complete before its subscriber can dispatch it
            // to an acquisition service. The media is already available.
            request.status = MediaRequestStatus.COMPLETED;
            request.seasons.forEach((season) => {
              if (isActiveSeasonRequest(season)) {
                season.status = MediaRequestStatus.COMPLETED;
              }
            });
            await requestRepository.save(request);
          }
        }
      }
    );
  }

  private async updateRelatedMediaRequest(
    manager: EntityManager,
    event: Media,
    databaseEvent: Media,
    is4k: boolean
  ) {
    const requestRepository = manager.getRepository(MediaRequest);
    const seasonRequestRepository = manager.getRepository(SeasonRequest);

    await this.forEachRequestBatch(
      manager,
      {
        media: { id: event.id },
        status: In([
          MediaRequestStatus.APPROVED,
          MediaRequestStatus.FAILED,
          ...(event.mediaType === MediaType.TV ||
          event.mediaType === MediaType.MOVIE
            ? [MediaRequestStatus.PENDING]
            : []),
        ]),
        is4k,
      },
      async (relatedRequests) => {
        // Check the media entity status and if available
        // or deleted, set the related request to completed
        const completedRequests: MediaRequest[] = [];

        for (const request of relatedRequests) {
          if (
            request.serviceTargets?.some((target) => target.requesterTagOnly)
          ) {
            continue;
          }
          if (
            request.status === MediaRequestStatus.PENDING &&
            event.mediaType === MediaType.TV
          ) {
            if (
              !(await this.isPendingTvRequestAvailable(manager, event, request))
            )
              continue;
            request.status = MediaRequestStatus.COMPLETED;
            request.failureReason = null;
            request.seasons.filter(isActiveSeasonRequest).forEach((season) => {
              season.status = MediaRequestStatus.COMPLETED;
            });
            completedRequests.push(request);
            continue;
          }
          let shouldComplete = false;

          if (event.mediaType === MediaType.MOVIE) {
            shouldComplete = await this.isMovieRequestAvailableAtDestination(
              manager,
              event,
              request
            );
          } else if (
            (event[request.is4k ? 'status4k' : 'status'] ===
              MediaStatus.AVAILABLE ||
              event[request.is4k ? 'status4k' : 'status'] ===
                MediaStatus.DELETED) &&
            event.mediaType === MediaType.MUSIC
          ) {
            shouldComplete = true;
          } else if (event.mediaType === MediaType.COMIC) {
            shouldComplete = isComicRequestAvailable(event, request);
          } else if (event.mediaType === MediaType.MAGAZINE) {
            shouldComplete = isMagazineRequestFileAvailable(event, request);
          } else if (event.mediaType === MediaType.BOOK) {
            shouldComplete = this.isBookRequestSatisfied(event, request);
          } else if (event.mediaType === 'tv') {
            const seasonsToComplete: SeasonRequest[] = [];
            const activeSeasonRequests = request.seasons.filter(
              isOutstandingSeasonRequest
            );
            const allSeasonResults = activeSeasonRequests.map(
              (requestSeason) => {
                const matchingSeason = event.seasons.find(
                  (mediaSeason) =>
                    mediaSeason.seasonNumber === requestSeason.seasonNumber
                );
                const matchingOldSeason = databaseEvent.seasons.find(
                  (oldSeason) =>
                    oldSeason.seasonNumber === requestSeason.seasonNumber
                );

                if (!matchingSeason) {
                  return false;
                }

                const currentSeasonStatus =
                  matchingSeason[request.is4k ? 'status4k' : 'status'];
                const previousSeasonStatus =
                  matchingOldSeason?.[request.is4k ? 'status4k' : 'status'];

                const hasStatusChanged =
                  currentSeasonStatus !== previousSeasonStatus;

                const shouldUpdate =
                  (hasStatusChanged ||
                    requestSeason.status === MediaRequestStatus.COMPLETED) &&
                  (currentSeasonStatus === MediaStatus.AVAILABLE ||
                    currentSeasonStatus === MediaStatus.DELETED);

                if (shouldUpdate) {
                  requestSeason.status = MediaRequestStatus.COMPLETED;
                  seasonsToComplete.push(requestSeason);

                  return true;
                }

                return false;
              }
            );

            if (seasonsToComplete.length > 0) {
              await seasonRequestRepository.save(seasonsToComplete);
            }

            const allSeasonsReady =
              request.seasons.length === 0 ||
              (activeSeasonRequests.length > 0 &&
                allSeasonResults.every((result) => result));
            shouldComplete = allSeasonsReady;
          }

          if (shouldComplete) {
            request.status = MediaRequestStatus.COMPLETED;
            request.failureReason = null;
            completedRequests.push(request);
          }
        }

        // A batched save would run each afterUpdate concurrently on this
        // connection and collide on savepoints; save one request at a time.
        for (const request of completedRequests) {
          await requestRepository.save(request);
        }
      }
    );
  }

  public async reconcileMovieRequestsAfterServiceStatus(
    mediaId: number,
    is4k: boolean
  ): Promise<void> {
    const mediaRepository = getRepository(Media);
    const media = await mediaRepository.findOne({
      where: { id: mediaId },
      relations: { seasons: true },
    });
    if (!media || media.mediaType !== MediaType.MOVIE) return;

    await this.updateRelatedMediaRequest(
      mediaRepository.manager,
      media,
      media,
      is4k
    );
  }

  public async beforeUpdate(event: UpdateEvent<Media>): Promise<void> {
    if (!event.entity || !event.databaseEntity) {
      return;
    }

    // Manually load related seasons into databaseEntity
    // for seasonStatusCheck in afterUpdate
    const seasons = await event.manager
      .getRepository(Season)
      .createQueryBuilder('season')
      .leftJoin('season.media', 'media')
      .where('media.id = :id', { id: event.databaseEntity.id })
      .getMany();

    event.databaseEntity.seasons = seasons;
  }

  private async recordMagazineFileObservation(
    event: UpdateEvent<Media>
  ): Promise<void> {
    const media = event.entity as Media;
    if (
      media.mediaType !== MediaType.MAGAZINE ||
      ![
        MediaStatus.AVAILABLE,
        MediaStatus.PROCESSING,
        MediaStatus.UNKNOWN,
        MediaStatus.DELETED,
      ].includes(media.status)
    )
      return;
    const observedStatus =
      media.status === MediaStatus.AVAILABLE
        ? MediaStatus.AVAILABLE
        : media.status === MediaStatus.PROCESSING
          ? MediaStatus.PROCESSING
          : MediaStatus.UNKNOWN;
    await this.forEachRequestBatch(
      event.manager,
      {
        media: { id: media.id },
        type: MediaType.MAGAZINE,
        status: In([
          MediaRequestStatus.PENDING,
          MediaRequestStatus.APPROVED,
          MediaRequestStatus.FAILED,
          MediaRequestStatus.COMPLETED,
        ]),
      },
      async (requests) => {
        for (const request of requests) {
          if (request.serviceTargets?.some((target) => target.requesterTagOnly))
            continue;
          const target = getMagazineRequestTarget(media, request);
          if (!target) continue;
          const targets = [...(request.serviceTargets ?? [])];
          const index = targets.indexOf(target);
          if (index >= 0 && target.status === observedStatus) continue;
          const previouslyAvailable =
            index >= 0 && target.status === MediaStatus.AVAILABLE;
          const next = { ...target, status: observedStatus };
          if (index >= 0) targets[index] = next;
          else targets.push(next);
          // Only the observed destination changes; alternating scans cannot erase
          // another library's file observation or repeatedly announce the same file.
          await event.manager
            .getRepository(MediaRequest)
            .update(request.id, { serviceTargets: targets });
          if (
            request.status === MediaRequestStatus.COMPLETED &&
            observedStatus === MediaStatus.AVAILABLE &&
            !previouslyAvailable
          ) {
            await notificationManager.sendNotificationIntent(
              Notification.MEDIA_AVAILABLE,
              { kind: 'media-request', requestId: request.id },
              event.queryRunner
            );
          }
        }
      }
    );
  }

  public async afterUpdate(event: UpdateEvent<Media>): Promise<void> {
    if (!event.entity || !event.databaseEntity) {
      return;
    }

    // Completed magazine requests mean tracking was accepted. File observation
    // creates its availability intent once, in the same transaction as the scan.
    await this.recordMagazineFileObservation(event);

    const validStatuses = [
      MediaStatus.PARTIALLY_AVAILABLE,
      MediaStatus.AVAILABLE,
      MediaStatus.DELETED,
    ];

    if (
      event.entity.status === MediaStatus.AVAILABLE &&
      event.databaseEntity.status === MediaStatus.PENDING
    ) {
      await this.updateChildRequestStatus(
        event.manager,
        event.entity as Media,
        false
      );
    }

    if (
      event.entity.status4k === MediaStatus.AVAILABLE &&
      event.databaseEntity.status4k === MediaStatus.PENDING
    ) {
      await this.updateChildRequestStatus(
        event.manager,
        event.entity as Media,
        true
      );
    }

    const seasonStatusCheck = (is4k: boolean) => {
      const previousSeasons = new Map(
        event.databaseEntity.seasons.map((season) => [
          season.seasonNumber,
          season,
        ])
      );

      return event.entity?.seasons?.some((season: Season) => {
        const previousSeason = previousSeasons.get(season.seasonNumber);

        return (
          season[is4k ? 'status4k' : 'status'] !==
          previousSeason?.[is4k ? 'status4k' : 'status']
        );
      });
    };

    try {
      if (
        (event.entity.status !== event.databaseEntity?.status ||
          (event.entity.mediaType === MediaType.TV &&
            seasonStatusCheck(false))) &&
        validStatuses.includes(event.entity.status)
      ) {
        await this.updateRelatedMediaRequest(
          event.manager,
          event.entity as Media,
          event.databaseEntity as Media,
          false
        );
      }
    } catch (e) {
      logger.error(
        'Error while updating related requests in afterUpdate subscriber',
        {
          label: 'Media',
          mediaId: event.entity.id,
          is4k: false,
          errorMessage: e instanceof Error ? e.message : String(e),
        }
      );
    }

    try {
      if (
        (event.entity.status4k !== event.databaseEntity?.status4k ||
          (event.entity.mediaType === MediaType.TV &&
            seasonStatusCheck(true))) &&
        validStatuses.includes(event.entity.status4k)
      ) {
        await this.updateRelatedMediaRequest(
          event.manager,
          event.entity as Media,
          event.databaseEntity as Media,
          true
        );
      }
    } catch (e) {
      logger.error(
        'Error while updating related requests in afterUpdate subscriber',
        {
          label: 'Media',
          mediaId: event.entity.id,
          is4k: true,
          errorMessage: e instanceof Error ? e.message : String(e),
        }
      );
    }
  }

  public listenTo(): typeof Media {
    return Media;
  }
}
