import { MediaServerType } from '@server/constants/server';
import blocklistedTagsProcessor from '@server/job/blocklistedTagsProcessor';
import availabilitySync from '@server/lib/availabilitySync';
import bookRequestSearchManager from '@server/lib/bookRequestSearch';
import { syncManagedCollections } from '@server/lib/collectionSync';
import downloadRecovery from '@server/lib/downloadRecovery';
import downloadTracker from '@server/lib/downloadtracker';
import episodeWatchAhead from '@server/lib/episodeWatchAhead';
import { syncAllExternalRequestLists } from '@server/lib/externalRequestLists';
import { syncFollows } from '@server/lib/follow';
import ImageProxy from '@server/lib/imageproxy';
import { guideIndex } from '@server/lib/liveTv/guideIndex';
import {
  isTunerrConfigured,
  syncRecordings,
} from '@server/lib/liveTv/recordings';
import { syncSportsFollows } from '@server/lib/liveTv/sports';
import movieCollectionQueues from '@server/lib/movieCollectionQueue';
import plexPlaybackAnalysis from '@server/lib/plexPlaybackAnalysis';
import { runPodcastCleanup } from '@server/lib/podcastCleanup';
import { runPodcastFollowerSweep } from '@server/lib/podcastFollowerSweep';
import { syncBookOrbitKoboCollections } from '@server/lib/readerDeliveryKobo';
import refreshToken from '@server/lib/refreshToken';
import { captureReleaseCalendarHistory } from '@server/lib/releaseCalendar/history';
import requestAdmissionCoordinator from '@server/lib/requestAdmission';
import { reconcileActiveRequests } from '@server/lib/requestStatus';
import { audiobookshelfScanner } from '@server/lib/scanners/audiobookshelf';
import { aurralScanner } from '@server/lib/scanners/aurral';
import { backissueScanner } from '@server/lib/scanners/comics/backissue';
import { kapowarrScanner } from '@server/lib/scanners/comics/kapowarr';
import { mylarScanner } from '@server/lib/scanners/comics/mylar';
import { droppedneedleScanner } from '@server/lib/scanners/droppedneedle';
import {
  jellyfinFullScanner,
  jellyfinRecentScanner,
} from '@server/lib/scanners/jellyfin';
import { lidarrScanner } from '@server/lib/scanners/lidarr';
import { lazyLibrarianScanner } from '@server/lib/scanners/magazines/lazylibrarian';
import { navidromeScanner } from '@server/lib/scanners/navidrome';
import { plexFullScanner, plexRecentScanner } from '@server/lib/scanners/plex';
import { radarrScanner } from '@server/lib/scanners/radarr';
import { readarrScanner } from '@server/lib/scanners/readarr';
import { sonarrScanner } from '@server/lib/scanners/sonarr';
import { whisparrScanner } from '@server/lib/scanners/whisparr';
import type { JobId } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import { refreshTrackedSoftwareRequests } from '@server/lib/softwareRequests';
import {
  isTrackRequestsConfigured,
  syncTrackRequests,
} from '@server/lib/soulseek/trackRequests';
import { isWatchAheadMediaServer } from '@server/lib/watchAheadEligibility';
import watchlistSync from '@server/lib/watchlistsync';
import logger from '@server/logger';
import { MediaRequestSubscriber } from '@server/subscriber/MediaRequestSubscriber';
import schedule from 'node-schedule';
import scheduledJobLeaseManager from './jobLease';

export interface ScheduledJob {
  id: JobId;
  job: schedule.Job;
  name: string;
  type: 'process' | 'command';
  interval: 'seconds' | 'minutes' | 'hours' | 'days' | 'fixed';
  cronSchedule: string;
  scope?: 'cluster' | 'instance';
  running?: () => boolean;
  cancelFn?: () => void;
}

export const scheduledJobs: ScheduledJob[] = [];
const activeJobRuns = new Set<Promise<void>>();
const activeJobRunsByName = new Map<string, Promise<void>>();

export const getScheduledJobLeaseName = (name: string): string =>
  `scheduled-job:${name}`;

export const runTrackedJob = (
  name: string,
  task: () => void | Promise<void>,
  options: {
    scope?: 'cluster' | 'instance';
    logCompletion?: boolean;
  } = {}
): Promise<void> => {
  const activeRun = activeJobRunsByName.get(name);
  if (activeRun) {
    logger.warn(`Scheduled job is already running: ${name}`, {
      label: 'Jobs',
    });
    return activeRun;
  }

  const startedAt = Date.now();
  let taskCompleted = false;
  const executeTask = (): Promise<void> =>
    requestAdmissionCoordinator.runOutsideContext(async () => {
      // A manual scan can outlive the HTTP mutation that requested it. Its
      // admissions must own their connections rather than reuse that route's
      // transaction after the response has released it.
      await task();
      taskCompleted = true;
    });
  const run = Promise.resolve()
    .then(async () => {
      if (options.scope === 'instance') {
        await executeTask();
      } else {
        const result = await scheduledJobLeaseManager.run(
          getScheduledJobLeaseName(name),
          executeTask
        );
        if (!result.acquired) {
          logger.debug(
            `Scheduled job is running on another instance: ${name}`,
            {
              label: 'Jobs',
            }
          );
        }
      }

      if (options.logCompletion && taskCompleted) {
        logger.info(`Scheduled job completed: ${name}`, {
          label: 'Jobs',
          durationMs: Date.now() - startedAt,
        });
      }
    })
    .catch((error) => {
      logger.error(`Scheduled job failed: ${name}`, {
        label: 'Jobs',
        errorMessage:
          error instanceof Error
            ? error.message
            : 'Unknown scheduled job error',
        durationMs: Date.now() - startedAt,
      });
    })
    .finally(() => {
      activeJobRuns.delete(run);
      if (activeJobRunsByName.get(name) === run) {
        activeJobRunsByName.delete(name);
      }
    });
  activeJobRuns.add(run);
  activeJobRunsByName.set(name, run);
  return run;
};

export const waitForActiveJobs = async (): Promise<void> => {
  while (activeJobRuns.size > 0) {
    await Promise.all([...activeJobRuns]);
  }
};

export const isTrackedJobRunning = (name: string): boolean =>
  activeJobRunsByName.has(name);

let stopJobsPromise: Promise<void> | undefined;

export const stopJobs = (): Promise<void> => {
  if (stopJobsPromise) {
    return stopJobsPromise;
  }

  stopJobsPromise = (async () => {
    for (const scheduledJob of scheduledJobs) {
      scheduledJob.cancelFn?.();
      scheduledJob.job.cancel();
    }
    scheduledJobs.length = 0;
    await waitForActiveJobs();
  })().finally(() => {
    stopJobsPromise = undefined;
  });

  return stopJobsPromise;
};

export const startJobs = (): void => {
  if (process.env.E2E_TESTS === 'true') {
    logger.info('Skipping scheduled jobs in E2E test mode', {
      label: 'Jobs',
    });
    return;
  }

  if (stopJobsPromise) {
    logger.warn('Scheduled jobs are stopping; skipping job start.', {
      label: 'Jobs',
    });
    return;
  }

  if (scheduledJobs.length > 0) {
    logger.warn(
      'Scheduled jobs are already loaded; skipping duplicate start.',
      {
        label: 'Jobs',
      }
    );
    return;
  }

  const jobs = getSettings().jobs;
  const mediaServerType = getSettings().main.mediaServerType;

  scheduledJobs.push({
    id: 'external-request-list-sync',
    name: 'External Request List Sync',
    type: 'process',
    interval: 'days',
    cronSchedule: jobs['external-request-list-sync'].schedule,
    job: schedule.scheduleJob(
      jobs['external-request-list-sync'].schedule,
      () => {
        logger.info('Starting scheduled job: External Request List Sync', {
          label: 'Jobs',
        });
        return runTrackedJob(
          'External Request List Sync',
          syncAllExternalRequestLists,
          { logCompletion: true }
        );
      }
    ),
  });

  scheduledJobs.push({
    id: 'follow-sync',
    name: 'Followed Interests Sync',
    type: 'process',
    interval: 'minutes',
    cronSchedule: jobs['follow-sync'].schedule,
    job: schedule.scheduleJob(jobs['follow-sync'].schedule, () => {
      logger.info('Starting scheduled job: Followed Interests Sync', {
        label: 'Jobs',
      });
      return runTrackedJob('Followed Interests Sync', syncFollows, {
        logCompletion: true,
      });
    }),
  });

  scheduledJobs.push({
    id: 'podcast-cleanup',
    name: 'Podcast Played Episode Cleanup',
    type: 'process',
    interval: 'hours',
    cronSchedule: jobs['podcast-cleanup'].schedule,
    job: schedule.scheduleJob(jobs['podcast-cleanup'].schedule, () => {
      logger.info('Starting scheduled job: Podcast Played Episode Cleanup', {
        label: 'Jobs',
      });
      return runTrackedJob(
        'Podcast Played Episode Cleanup',
        () =>
          runPodcastCleanup()
            .then(() => runPodcastFollowerSweep())
            .then(() => undefined),
        { logCompletion: true }
      );
    }),
  });

  scheduledJobs.push({
    id: 'reader-delivery-kobo-sync',
    name: 'BookOrbit Kobo Collection Sync',
    type: 'process',
    interval: 'minutes',
    cronSchedule: jobs['reader-delivery-kobo-sync'].schedule,
    job: schedule.scheduleJob(
      jobs['reader-delivery-kobo-sync'].schedule,
      () => {
        logger.info('Starting scheduled job: BookOrbit Kobo Collection Sync', {
          label: 'Jobs',
        });
        return runTrackedJob(
          'BookOrbit Kobo Collection Sync',
          syncBookOrbitKoboCollections,
          { logCompletion: true }
        );
      }
    ),
  });

  if (mediaServerType === MediaServerType.PLEX) {
    // Run recently added plex scan every 5 minutes
    scheduledJobs.push({
      id: 'plex-recently-added-scan',
      name: 'Plex Recently Added Scan',
      type: 'process',
      interval: 'minutes',
      cronSchedule: jobs['plex-recently-added-scan'].schedule,
      job: schedule.scheduleJob(
        jobs['plex-recently-added-scan'].schedule,
        () => {
          logger.info('Starting scheduled job: Plex Recently Added Scan', {
            label: 'Jobs',
          });
          return runTrackedJob('Plex Recently Added Scan', async () => {
            await plexRecentScanner.run();
            await syncManagedCollections();
          });
        }
      ),
      running: () => plexRecentScanner.status().running,
      cancelFn: () => plexRecentScanner.cancel(),
    });

    // Run full plex scan every 24 hours
    scheduledJobs.push({
      id: 'plex-full-scan',
      name: 'Plex Full Library Scan',
      type: 'process',
      interval: 'hours',
      cronSchedule: jobs['plex-full-scan'].schedule,
      job: schedule.scheduleJob(jobs['plex-full-scan'].schedule, () => {
        logger.info('Starting scheduled job: Plex Full Library Scan', {
          label: 'Jobs',
        });
        return runTrackedJob('Plex Full Library Scan', async () => {
          await plexFullScanner.run();
          await syncManagedCollections();
        });
      }),
      running: () => plexFullScanner.status().running,
      cancelFn: () => plexFullScanner.cancel(),
    });

    scheduledJobs.push({
      id: 'plex-refresh-token',
      name: 'Plex Refresh Token',
      type: 'process',
      interval: 'fixed',
      cronSchedule: jobs['plex-refresh-token'].schedule,
      job: schedule.scheduleJob(jobs['plex-refresh-token'].schedule, () => {
        logger.info('Starting scheduled job: Plex Refresh Token', {
          label: 'Jobs',
        });
        return runTrackedJob('Plex Refresh Token', () => refreshToken.run());
      }),
    });

    // Watchlist Sync
    scheduledJobs.push({
      id: 'plex-watchlist-sync',
      name: 'Plex Watchlist Sync',
      type: 'process',
      interval: 'minutes',
      cronSchedule: jobs['plex-watchlist-sync'].schedule,
      job: schedule.scheduleJob(jobs['plex-watchlist-sync'].schedule, () => {
        logger.info('Starting scheduled job: Plex Watchlist Sync', {
          label: 'Jobs',
        });
        return runTrackedJob(
          'Plex Watchlist Sync',
          () => watchlistSync.syncWatchlist(),
          { logCompletion: true }
        );
      }),
    });
  } else if (
    mediaServerType === MediaServerType.JELLYFIN ||
    mediaServerType === MediaServerType.EMBY
  ) {
    // Run recently added jellyfin sync every 5 minutes
    scheduledJobs.push({
      id: 'jellyfin-recently-added-scan',
      name: 'Jellyfin Recently Added Scan',
      type: 'process',
      interval: 'minutes',
      cronSchedule: jobs['jellyfin-recently-added-scan'].schedule,
      job: schedule.scheduleJob(
        jobs['jellyfin-recently-added-scan'].schedule,
        () => {
          logger.info('Starting scheduled job: Jellyfin Recently Added Scan', {
            label: 'Jobs',
          });
          return runTrackedJob('Jellyfin Recently Added Scan', async () => {
            await jellyfinRecentScanner.run();
            await syncManagedCollections();
          });
        }
      ),
      running: () => jellyfinRecentScanner.status().running,
      cancelFn: () => jellyfinRecentScanner.cancel(),
    });

    // Run full jellyfin sync every 24 hours
    scheduledJobs.push({
      id: 'jellyfin-full-scan',
      name: 'Jellyfin Full Library Scan',
      type: 'process',
      interval: 'hours',
      cronSchedule: jobs['jellyfin-full-scan'].schedule,
      job: schedule.scheduleJob(jobs['jellyfin-full-scan'].schedule, () => {
        logger.info('Starting scheduled job: Jellyfin Full Scan', {
          label: 'Jobs',
        });
        return runTrackedJob('Jellyfin Full Library Scan', async () => {
          await jellyfinFullScanner.run();
          await syncManagedCollections();
        });
      }),
      running: () => jellyfinFullScanner.status().running,
      cancelFn: () => jellyfinFullScanner.cancel(),
    });
  }

  if (mediaServerType === MediaServerType.PLEX) {
    scheduledJobs.push({
      id: 'plex-playback-analysis',
      name: 'Plex Playback Analysis',
      type: 'process',
      interval: 'minutes',
      cronSchedule: jobs['plex-playback-analysis'].schedule,
      job: schedule.scheduleJob(jobs['plex-playback-analysis'].schedule, () =>
        runTrackedJob('Plex Playback Analysis', () =>
          plexPlaybackAnalysis.run()
        )
      ),
    });
  }

  if (isWatchAheadMediaServer(mediaServerType)) {
    scheduledJobs.push({
      id: 'movie-collection-queue',
      name: 'Movie Collection Queue',
      type: 'process',
      interval: 'minutes',
      cronSchedule: jobs['movie-collection-queue'].schedule,
      job: schedule.scheduleJob(jobs['movie-collection-queue'].schedule, () =>
        runTrackedJob('Movie Collection Queue', () =>
          movieCollectionQueues.run()
        )
      ),
    });
  }

  // The persisted job key retains its original name for configuration
  // compatibility, but the queue now follows Plex, Jellyfin, or Emby playback.
  if (isWatchAheadMediaServer(mediaServerType)) {
    scheduledJobs.push({
      id: 'jellyfin-watch-ahead',
      name: 'Requested Episode Queue',
      type: 'process',
      interval: 'seconds',
      cronSchedule: jobs['jellyfin-watch-ahead'].schedule,
      job: schedule.scheduleJob(jobs['jellyfin-watch-ahead'].schedule, () =>
        runTrackedJob('Requested Episode Queue', () => episodeWatchAhead.run())
      ),
    });
  }

  // Run full radarr scan every 24 hours
  scheduledJobs.push({
    id: 'radarr-scan',
    name: 'Radarr Scan',
    type: 'process',
    interval: 'hours',
    cronSchedule: jobs['radarr-scan'].schedule,
    job: schedule.scheduleJob(jobs['radarr-scan'].schedule, () => {
      logger.info('Starting scheduled job: Radarr Scan', { label: 'Jobs' });
      return runTrackedJob('Radarr Scan', () => radarrScanner.run());
    }),
    running: () => radarrScanner.status().running,
    cancelFn: () => radarrScanner.cancel(),
  });

  // Run full sonarr scan every 24 hours
  scheduledJobs.push({
    id: 'sonarr-scan',
    name: 'Sonarr Scan',
    type: 'process',
    interval: 'hours',
    cronSchedule: jobs['sonarr-scan'].schedule,
    job: schedule.scheduleJob(jobs['sonarr-scan'].schedule, () => {
      logger.info('Starting scheduled job: Sonarr Scan', { label: 'Jobs' });
      return runTrackedJob('Sonarr Scan', () => sonarrScanner.run());
    }),
    running: () => sonarrScanner.status().running,
    cancelFn: () => sonarrScanner.cancel(),
  });

  scheduledJobs.push({
    id: 'lidarr-scan',
    name: 'Lidarr Scan',
    type: 'process',
    interval: 'hours',
    cronSchedule: jobs['lidarr-scan'].schedule,
    job: schedule.scheduleJob(jobs['lidarr-scan'].schedule, () => {
      logger.info('Starting scheduled job: Lidarr Scan', { label: 'Jobs' });
      return runTrackedJob('Lidarr Scan', () => lidarrScanner.run());
    }),
    running: () => lidarrScanner.status().running,
    cancelFn: () => lidarrScanner.cancel(),
  });

  scheduledJobs.push({
    id: 'readarr-scan',
    name: 'Bookshelf Scan',
    type: 'process',
    interval: 'hours',
    cronSchedule: jobs['readarr-scan'].schedule,
    job: schedule.scheduleJob(jobs['readarr-scan'].schedule, () => {
      logger.info('Starting scheduled job: Bookshelf Scan', { label: 'Jobs' });
      return runTrackedJob('Bookshelf Scan', async () => {
        await readarrScanner.run();
        await audiobookshelfScanner.run();
      });
    }),
    running: () =>
      readarrScanner.status().running || audiobookshelfScanner.status().running,
    cancelFn: () => {
      readarrScanner.cancel();
      audiobookshelfScanner.cancel();
    },
  });

  scheduledJobs.push({
    id: 'navidrome-scan',
    name: 'Navidrome Scan',
    type: 'process',
    interval: 'hours',
    cronSchedule: jobs['navidrome-scan'].schedule,
    job: schedule.scheduleJob(jobs['navidrome-scan'].schedule, () => {
      logger.info('Starting scheduled job: Navidrome Scan', { label: 'Jobs' });
      return runTrackedJob('Navidrome Scan', async () => {
        await navidromeScanner.run();
      });
    }),
    running: () => navidromeScanner.status().running,
    cancelFn: () => {
      navidromeScanner.cancel();
    },
  });

  scheduledJobs.push({
    id: 'readarr-request-retry',
    name: 'Bookshelf Request Retry',
    type: 'process',
    interval: 'minutes',
    cronSchedule: jobs['readarr-request-retry'].schedule,
    job: schedule.scheduleJob(jobs['readarr-request-retry'].schedule, () => {
      logger.info('Starting scheduled job: Bookshelf Request Retry', {
        label: 'Jobs',
      });
      return runTrackedJob(
        'Bookshelf Request Retry',
        () => new MediaRequestSubscriber().retryApprovedReadarrRequests(),
        { logCompletion: true }
      );
    }),
  });

  scheduledJobs.push({
    id: 'mylar-scan',
    name: 'Mylar Comics Scan',
    type: 'process',
    interval: 'hours',
    cronSchedule: jobs['mylar-scan'].schedule,
    job: schedule.scheduleJob(jobs['mylar-scan'].schedule, () => {
      logger.info('Starting scheduled job: Mylar Comics Scan', {
        label: 'Jobs',
      });
      return runTrackedJob('Mylar Comics Scan', () => mylarScanner.run());
    }),
    running: () => mylarScanner.status().running,
    cancelFn: () => mylarScanner.cancel(),
  });

  scheduledJobs.push({
    id: 'kapowarr-scan',
    name: 'Kapowarr Comics Scan',
    type: 'process',
    interval: 'hours',
    cronSchedule: jobs['kapowarr-scan'].schedule,
    job: schedule.scheduleJob(jobs['kapowarr-scan'].schedule, () => {
      logger.info('Starting scheduled job: Kapowarr Comics Scan', {
        label: 'Jobs',
      });
      return runTrackedJob('Kapowarr Comics Scan', () => kapowarrScanner.run());
    }),
    running: () => kapowarrScanner.status().running,
    cancelFn: () => kapowarrScanner.cancel(),
  });

  scheduledJobs.push({
    id: 'backissue-scan',
    name: 'BackIssue Comics Scan',
    type: 'process',
    interval: 'hours',
    cronSchedule: jobs['backissue-scan'].schedule,
    job: schedule.scheduleJob(jobs['backissue-scan'].schedule, () => {
      logger.info('Starting scheduled job: BackIssue Comics Scan', {
        label: 'Jobs',
      });
      return runTrackedJob('BackIssue Comics Scan', () =>
        backissueScanner.run()
      );
    }),
    running: () => backissueScanner.status().running,
    cancelFn: () => backissueScanner.cancel(),
  });

  scheduledJobs.push({
    id: 'magazine-scan',
    name: 'LazyLibrarian Magazine Scan',
    type: 'process',
    interval: 'hours',
    cronSchedule: jobs['magazine-scan'].schedule,
    job: schedule.scheduleJob(jobs['magazine-scan'].schedule, () => {
      logger.info('Starting scheduled job: LazyLibrarian Magazine Scan', {
        label: 'Jobs',
      });
      return runTrackedJob('LazyLibrarian Magazine Scan', () =>
        lazyLibrarianScanner.run()
      );
    }),
    running: () => lazyLibrarianScanner.status().running,
    cancelFn: () => lazyLibrarianScanner.cancel(),
  });

  scheduledJobs.push({
    id: 'adult-scan',
    name: 'Whisparr Adult Scene Scan',
    type: 'process',
    interval: 'hours',
    cronSchedule: jobs['adult-scan'].schedule,
    job: schedule.scheduleJob(jobs['adult-scan'].schedule, () => {
      logger.info('Starting scheduled job: Whisparr Adult Scene Scan', {
        label: 'Jobs',
      });
      return runTrackedJob('Whisparr Adult Scene Scan', () =>
        whisparrScanner.run()
      );
    }),
    running: () => whisparrScanner.status().running,
    cancelFn: () => whisparrScanner.cancel(),
  });

  // Checks if media is still available in plex/sonarr/radarr libs
  scheduledJobs.push({
    id: 'availability-sync',
    name: 'Media Availability Sync',
    type: 'process',
    interval: 'hours',
    cronSchedule: jobs['availability-sync'].schedule,
    job: schedule.scheduleJob(jobs['availability-sync'].schedule, () => {
      logger.info('Starting scheduled job: Media Availability Sync', {
        label: 'Jobs',
      });
      return runTrackedJob('Media Availability Sync', () =>
        availabilitySync.run()
      );
    }),
    running: () => availabilitySync.running,
    cancelFn: () => availabilitySync.cancel(),
  });

  // Run download sync every minute
  scheduledJobs.push({
    id: 'download-sync',
    name: 'Download Sync',
    type: 'command',
    interval: 'seconds',
    cronSchedule: jobs['download-sync'].schedule,
    scope: 'instance',
    job: schedule.scheduleJob(jobs['download-sync'].schedule, () => {
      logger.debug('Starting scheduled job: Download Sync', {
        label: 'Jobs',
      });
      return runTrackedJob(
        'Download Sync',
        async () => {
          await downloadTracker.updateDownloads();
          await bookRequestSearchManager.run();
          await reconcileActiveRequests();
        },
        { scope: 'instance' }
      );
    }),
  });

  scheduledJobs.push({
    id: 'software-request-reconciliation',
    name: 'Software Request Reconciliation',
    type: 'process',
    interval: 'minutes',
    cronSchedule: jobs['software-request-reconciliation'].schedule,
    job: schedule.scheduleJob(
      jobs['software-request-reconciliation'].schedule,
      () => {
        logger.debug(
          'Starting scheduled job: Software Request Reconciliation',
          {
            label: 'Jobs',
          }
        );
        return runTrackedJob(
          'Software Request Reconciliation',
          refreshTrackedSoftwareRequests,
          { logCompletion: true }
        );
      }
    ),
  });

  scheduledJobs.push({
    id: 'live-tv-sync',
    name: 'Live TV Sync',
    type: 'process',
    interval: 'minutes',
    cronSchedule: jobs['live-tv-sync'].schedule,
    job: schedule.scheduleJob(jobs['live-tv-sync'].schedule, () => {
      if (!isTunerrConfigured()) {
        return;
      }
      logger.debug('Starting scheduled job: Live TV Sync', {
        label: 'Jobs',
      });
      return runTrackedJob('Live TV Sync', async () => {
        await guideIndex.get();
        await syncSportsFollows();
        await syncRecordings();
      });
    }),
  });

  scheduledJobs.push({
    id: 'aurral-scan',
    name: 'Aurral Scan',
    type: 'process',
    interval: 'hours',
    cronSchedule: jobs['aurral-scan'].schedule,
    job: schedule.scheduleJob(jobs['aurral-scan'].schedule, () => {
      logger.info('Starting scheduled job: Aurral Scan', {
        label: 'Jobs',
      });
      return runTrackedJob('Aurral Scan', () => aurralScanner.run());
    }),
    running: () => aurralScanner.status().running,
    cancelFn: () => {
      aurralScanner.cancel();
    },
  });

  scheduledJobs.push({
    id: 'droppedneedle-scan',
    name: 'DroppedNeedle Scan',
    type: 'process',
    interval: 'hours',
    cronSchedule: jobs['droppedneedle-scan'].schedule,
    job: schedule.scheduleJob(jobs['droppedneedle-scan'].schedule, () => {
      logger.info('Starting scheduled job: DroppedNeedle Scan', {
        label: 'Jobs',
      });
      return runTrackedJob('DroppedNeedle Scan', () =>
        droppedneedleScanner.run()
      );
    }),
    running: () => droppedneedleScanner.status().running,
    cancelFn: () => {
      droppedneedleScanner.cancel();
    },
  });

  scheduledJobs.push({
    id: 'soulseek-sync',
    name: 'Soulseek Sync',
    type: 'process',
    interval: 'minutes',
    cronSchedule: jobs['soulseek-sync'].schedule,
    job: schedule.scheduleJob(jobs['soulseek-sync'].schedule, () => {
      if (!isTrackRequestsConfigured()) {
        return;
      }
      return runTrackedJob('Soulseek Sync', syncTrackRequests);
    }),
  });

  scheduledJobs.push({
    id: 'download-recovery',
    name: 'Download Recovery',
    type: 'process',
    interval: 'minutes',
    cronSchedule: jobs['download-recovery'].schedule,
    job: schedule.scheduleJob(jobs['download-recovery'].schedule, () => {
      return runTrackedJob(
        'Download Recovery',
        async () => {
          logger.info('Starting scheduled job: Download Recovery', {
            label: 'Jobs',
          });
          await downloadRecovery.run();
        },
        { logCompletion: true }
      );
    }),
    running: () => downloadRecovery.status().running,
  });

  // Reset download sync everyday at 01:00 am
  scheduledJobs.push({
    id: 'download-sync-reset',
    name: 'Download Sync Reset',
    type: 'command',
    interval: 'hours',
    cronSchedule: jobs['download-sync-reset'].schedule,
    scope: 'instance',
    job: schedule.scheduleJob(jobs['download-sync-reset'].schedule, () => {
      logger.info('Starting scheduled job: Download Sync Reset', {
        label: 'Jobs',
      });
      return runTrackedJob(
        'Download Sync Reset',
        () => downloadTracker.resetDownloadTracker(),
        { scope: 'instance' }
      );
    }),
  });

  // Run image cache cleanup every 24 hours
  scheduledJobs.push({
    id: 'image-cache-cleanup',
    name: 'Image Cache Cleanup',
    type: 'process',
    interval: 'hours',
    cronSchedule: jobs['image-cache-cleanup'].schedule,
    scope: 'instance',
    job: schedule.scheduleJob(jobs['image-cache-cleanup'].schedule, () => {
      logger.info('Starting scheduled job: Image Cache Cleanup', {
        label: 'Jobs',
      });
      // Clean TMDB image cache
      return runTrackedJob(
        'Image Cache Cleanup',
        async () => {
          // RAM is process-local and must be cleared on every replica. The
          // disk tree is normally shared, so only one replica may prune it.
          ImageProxy.clearMemoryCache();
          const result = await scheduledJobLeaseManager.run(
            'scheduled-job:Image Cache Disk Cleanup',
            async () => {
              await ImageProxy.clearCache('tmdb');

              // Clean users avatar image cache
              await ImageProxy.clearCache('avatar');
            }
          );
          if (!result.acquired) {
            logger.debug(
              'Image cache disk cleanup is running on another instance.',
              { label: 'Jobs' }
            );
          }
        },
        { scope: 'instance' }
      );
    }),
  });

  scheduledJobs.push({
    id: 'release-calendar-history',
    name: 'Release Calendar History',
    type: 'process',
    interval: 'fixed',
    cronSchedule: jobs['release-calendar-history'].schedule,
    job: schedule.scheduleJob(jobs['release-calendar-history'].schedule, () => {
      logger.info('Starting scheduled job: Release Calendar History', {
        label: 'Jobs',
      });
      return runTrackedJob(
        'Release Calendar History',
        () => captureReleaseCalendarHistory(),
        { logCompletion: true }
      );
    }),
  });

  scheduledJobs.push({
    id: 'process-blocklisted-tags',
    name: 'Process Blocklist Rules',
    type: 'process',
    interval: 'days',
    cronSchedule: jobs['process-blocklisted-tags'].schedule,
    job: schedule.scheduleJob(jobs['process-blocklisted-tags'].schedule, () => {
      logger.info('Starting scheduled job: Process Blocklist Rules', {
        label: 'Jobs',
      });
      return runTrackedJob('Process Blocklist Rules', () =>
        blocklistedTagsProcessor.run()
      );
    }),
    running: () => blocklistedTagsProcessor.status().running,
    cancelFn: () => blocklistedTagsProcessor.cancel(),
  });

  scheduledJobs.forEach((scheduledJob) => {
    if (jobs[scheduledJob.id]?.enabled === false) {
      scheduledJob.job.cancel();
    }
  });

  // Seed and repair durable request timelines at startup. Download Sync keeps
  // live queue progress current afterwards, while this initial pass makes the
  // status page useful immediately after an upgrade or restart.
  void runTrackedJob('Request Status Reconciliation', () =>
    reconcileActiveRequests()
  );

  if (jobs['software-request-reconciliation'].enabled !== false) {
    void runTrackedJob(
      'Software Request Reconciliation',
      refreshTrackedSoftwareRequests,
      { logCompletion: true }
    );
  }

  // Discover the existing music catalogue immediately after startup instead
  // of leaving ownership badges stale until the overnight Lidarr scan.
  if (
    jobs['lidarr-scan'].enabled !== false &&
    getSettings().lidarr.some((server) => server.syncEnabled)
  ) {
    void runTrackedJob('Lidarr Scan', () => lidarrScanner.run());
  }

  if (
    jobs['aurral-scan'].enabled !== false &&
    getSettings().aurral.some((server) => server.syncEnabled)
  ) {
    void runTrackedJob('Aurral Scan', () => aurralScanner.run());
  }

  if (
    jobs['droppedneedle-scan'].enabled !== false &&
    getSettings().droppedneedle.some((server) => server.syncEnabled)
  ) {
    void runTrackedJob('DroppedNeedle Scan', () => droppedneedleScanner.run());
  }

  logger.info('Scheduled jobs loaded', { label: 'Jobs' });
};
