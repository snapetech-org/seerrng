import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import MediaAvailabilitySubscription from '@server/entity/MediaAvailabilitySubscription';
import type { MediaRequest } from '@server/entity/MediaRequest';
import MediaServiceStatus from '@server/entity/MediaServiceStatus';
import type { QuotaStatus } from '@server/interfaces/api/userInterfaces';
import type { EntityManager } from 'typeorm';

export type MovieTrade = { id: number; tmdbId: number; updatedAt: string };
export const validTrade = (value: unknown): value is MovieTrade => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const t = value as MovieTrade;
  return (
    Object.keys(value).length === 3 &&
    Number.isSafeInteger(t.id) &&
    t.id > 0 &&
    Number.isSafeInteger(t.tmdbId) &&
    t.tmdbId > 0 &&
    typeof t.updatedAt === 'string' &&
    t.updatedAt.length < 40 &&
    Number.isFinite(Date.parse(t.updatedAt))
  );
};

export function chargedMovie(
  item: MediaRequest,
  actor: number,
  quota: QuotaStatus,
  now = new Date()
) {
  const cutoff = new Date(now);
  if (quota.days) cutoff.setDate(cutoff.getDate() - quota.days);
  const waiting = (value: MediaStatus | null | undefined) =>
    value === MediaStatus.PENDING || value === MediaStatus.UNKNOWN;
  return (
    quota.restricted &&
    quota.used === quota.limit &&
    item.type === MediaType.MOVIE &&
    item.status === MediaRequestStatus.PENDING &&
    item.requestedBy?.id === actor &&
    !!item.media?.tmdbId &&
    item.media.mediaType === MediaType.MOVIE &&
    !item.ignoreQuota &&
    !item.quotaException &&
    !item.isAutoRequest &&
    !item.modifiedBy &&
    !item.failureReason &&
    (!quota.days || item.createdAt > cutoff) &&
    waiting(item.media.status) &&
    waiting(item.media.status4k) &&
    item.media.externalServiceId == null &&
    item.media.externalServiceId4k == null &&
    (item.serviceTargets ?? []).every(
      (t) =>
        !t.requesterTagOnly && t.externalServiceId == null && waiting(t.status)
    )
  );
}

export async function isolatedMovie(
  manager: EntityManager,
  entity: typeof MediaRequest,
  item: MediaRequest
) {
  const media = { id: item.media.id };
  const { RequestDispatchOutbox } =
    await import('@server/entity/RequestDispatchOutbox');
  if (
    await manager
      .getRepository(RequestDispatchOutbox)
      .count({ where: { requestId: item.id } })
  )
    return false;
  if ((await manager.getRepository(entity).count({ where: { media } })) !== 1)
    return false;
  if (
    await manager
      .getRepository(MediaAvailabilitySubscription)
      .count({ where: { media } })
  )
    return false;
  const rows = await manager
    .getRepository(MediaServiceStatus)
    .find({ where: { mediaId: media.id } });
  return rows.every(
    (row) =>
      row.externalServiceId == null &&
      (row.status === MediaStatus.PENDING || row.status === MediaStatus.UNKNOWN)
  );
}
