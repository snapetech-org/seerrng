import { MediaRequestStatus, MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import type Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import type { User } from '@server/entity/User';
import logger from '@server/logger';

/**
 * The viewer's own failed book requests. Media summaries list only active
 * requests, so without this a book page offered Request again after a failure
 * and a re-tap created a duplicate that failed the same way. Clients offer
 * Retry (POST /request/:id/retry) for these instead.
 */
export interface ViewerFailedBookRequest {
  id: number;
  bookFormat: 'ebook' | 'audiobook' | 'both';
  preferredEditionId?: string;
  failureReason?: string;
}

export const attachViewerFailedBookRequests = async (
  mediaItems: Media[],
  user?: User
): Promise<Media[]> => {
  if (!user) return mediaItems;
  const mediaIds = [
    ...new Set(
      mediaItems
        .filter((media) => media.mediaType === MediaType.BOOK)
        .map((media) => media.id)
        .filter((id) => Number.isSafeInteger(id) && id > 0)
    ),
  ];
  if (!mediaIds.length) return mediaItems;

  try {
    const rows = await getRepository(MediaRequest)
      .createQueryBuilder('request')
      .innerJoin('request.media', 'requestMedia')
      .innerJoin('request.requestedBy', 'requester')
      .select('requestMedia.id', 'mediaId')
      .addSelect('request.id', 'id')
      .addSelect('request.bookFormat', 'bookFormat')
      .addSelect('request.preferredEditionId', 'preferredEditionId')
      .addSelect('request.failureReason', 'failureReason')
      .where('requestMedia.id IN (:...mediaIds)', { mediaIds })
      .andWhere('requester.id = :userId', { userId: user.id })
      .andWhere('request.status = :failed', {
        failed: MediaRequestStatus.FAILED,
      })
      .orderBy('request.updatedAt', 'DESC')
      .getRawMany<{
        mediaId: number | string;
        id: number | string;
        bookFormat: string | null;
        preferredEditionId: string | null;
        failureReason: string | null;
      }>();
    const byMediaId = new Map<number, ViewerFailedBookRequest[]>();
    for (const row of rows) {
      const mediaId = Number(row.mediaId);
      const list = byMediaId.get(mediaId) ?? [];
      list.push({
        id: Number(row.id),
        bookFormat:
          row.bookFormat === 'audiobook' || row.bookFormat === 'both'
            ? row.bookFormat
            : 'ebook',
        ...(row.preferredEditionId
          ? { preferredEditionId: row.preferredEditionId }
          : {}),
        ...(row.failureReason ? { failureReason: row.failureReason } : {}),
      });
      byMediaId.set(mediaId, list);
    }
    for (const media of mediaItems) {
      const failed = byMediaId.get(media.id);
      if (failed?.length) media.viewerFailedRequests = failed;
    }
  } catch (error) {
    logger.warn('Failed to load the viewer’s failed book requests.', {
      label: 'Media',
      errorMessage: error instanceof Error ? error.message : 'Unknown error',
    });
  }
  return mediaItems;
};
