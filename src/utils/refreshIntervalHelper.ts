import { MediaStatus } from '@server/constants/media';
import type Media from '@server/entity/Media';
import type { DownloadingItem } from '@server/lib/downloadtracker';

export const getRequestDownloadStatus = (
  downloadStatus: DownloadingItem[] | undefined,
  seasonNumbers: number[]
): DownloadingItem[] => {
  const items = downloadStatus ?? [];

  if (!seasonNumbers.length) {
    return items;
  }

  return items.filter(
    (item) => item.episode && seasonNumbers.includes(item.episode.seasonNumber)
  );
};

export const refreshIntervalHelper = (
  downloadItem: {
    downloadStatus: DownloadingItem[] | undefined;
    downloadStatus4k: DownloadingItem[] | undefined;
    audiobookDownloadStatus?: DownloadingItem[] | undefined;
  },
  timer: number
) => {
  if (
    (downloadItem.downloadStatus ?? []).length > 0 ||
    (downloadItem.downloadStatus4k ?? []).length > 0 ||
    (downloadItem.audiobookDownloadStatus ?? []).length > 0
  ) {
    return timer;
  } else {
    return 0;
  }
};

export const mediaRefreshInterval = (
  media: Media | undefined,
  sawDownload: { current: boolean },
  timer: number
): number => mediaListRefreshInterval([media], sawDownload, timer);

export const mediaListRefreshInterval = (
  mediaItems: (Media | undefined)[],
  sawDownload: { current: boolean },
  timer: number
): number => {
  const items = mediaItems.filter((item): item is Media => Boolean(item));
  const hasDownload = items.some(
    (media) =>
      (media.downloadStatus ?? []).length > 0 ||
      (media.downloadStatus4k ?? []).length > 0 ||
      (media.audiobookDownloadStatus ?? []).length > 0
  );

  if (hasDownload) {
    sawDownload.current = true;
    return timer;
  }

  // A provider queue can empty before SeerrNG observes the downloaded media.
  const processing = items.some(
    (media) =>
      media.status === MediaStatus.PROCESSING ||
      media.status4k === MediaStatus.PROCESSING ||
      media.seasons?.some(
        (season) =>
          season.status === MediaStatus.PROCESSING ||
          season.status4k === MediaStatus.PROCESSING
      )
  );

  return sawDownload.current && processing ? timer : 0;
};
