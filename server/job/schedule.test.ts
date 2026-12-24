import { MediaServerType } from '@server/constants/server';
import downloadRecovery from '@server/lib/downloadRecovery';
import episodeWatchAhead from '@server/lib/episodeWatchAhead';
import movieCollectionQueues from '@server/lib/movieCollectionQueue';
import plexPlaybackAnalysis from '@server/lib/plexPlaybackAnalysis';
import requestAdmissionCoordinator, {
  RequestAdmissionCoordinator,
} from '@server/lib/requestAdmission';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';
import { setupTestDb } from '@server/test/db';
import { FakeAdvisoryDatabase } from '@server/test/fakeAdvisoryDatabase';
import schedule from 'node-schedule';
import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import { vi } from 'vitest';
import { runTrackedJob, scheduledJobs, startJobs, stopJobs } from './schedule';

setupTestDb();

const waitFor = async (predicate: () => boolean): Promise<void> => {
  for (let attempt = 0; attempt < 100 && !predicate(); attempt += 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
  }
};

afterEach(async () => {
  await stopJobs();
  mock.restoreAll();
});

describe('scheduled job lifecycle', () => {
  it('replans cron jobs, respects their end date, and runs dates once', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-24T12:00:00Z'));
    const recurring = mock.fn();
    const bounded = mock.fn();
    const oneTime = mock.fn();
    const cron = schedule.scheduleJob('* * * * * *', recurring);
    const limited = schedule.scheduleJob(
      { rule: '* * * * * *', end: new Date('2026-12-24T12:00:02Z') },
      bounded
    );
    const date = schedule.scheduleJob(
      new Date('2026-12-24T12:00:01Z'),
      oneTime
    );

    try {
      vi.advanceTimersByTime(3_000);
      assert.equal(recurring.mock.callCount(), 3);
      assert.ok(cron.nextInvocation());
      assert.equal(bounded.mock.callCount(), 2);
      assert.equal(limited.nextInvocation(), null);
      assert.equal(oneTime.mock.callCount(), 1);
      assert.equal(date.nextInvocation(), null);
    } finally {
      cron.cancel();
      limited.cancel();
      date.cancel();
      vi.useRealTimers();
    }
  });

  it('rejects oversized cron fields without creating a job', () => {
    const expression = `${'*,'.repeat(1_000)}* * * * * *`;

    assert.equal(
      schedule.scheduleJob(expression, () => undefined),
      null
    );
  });

  it('keeps manually started tracked jobs independent of the caller transaction', async () => {
    for (const scope of ['instance', 'cluster'] as const) {
      const database = new FakeAdvisoryDatabase();
      const coordinator = new RequestAdmissionCoordinator(
        database.createDataSource(),
        true,
        1
      );
      const outside = mock.method(
        requestAdmissionCoordinator,
        'runOutsideContext',
        coordinator.runOutsideContext.bind(coordinator)
      );
      let resume!: () => void;
      const paused = new Promise<void>((resolve) => {
        resume = resolve;
      });
      let jobRun: Promise<void> | undefined;
      let completed = false;

      try {
        await coordinator.run(['manual-route'], async () => {
          jobRun = runTrackedJob(
            `Detached ${scope} scan`,
            async () => {
              await paused;
              await coordinator.run(['scan-item'], async () => {
                completed = true;
              });
            },
            { scope }
          );
        });
        resume();
        await jobRun;

        assert.equal(completed, true);
        assert.equal(database.connections, 2);
      } finally {
        resume();
        outside.mock.restore();
      }
    }
  });

  it('does not start scheduled jobs in E2E test mode', () => {
    const previousE2eFlag = process.env.E2E_TESTS;
    process.env.E2E_TESTS = 'true';

    try {
      startJobs();
      assert.strictEqual(scheduledJobs.length, 0);
    } finally {
      if (previousE2eFlag === undefined) {
        delete process.env.E2E_TESTS;
      } else {
        process.env.E2E_TESTS = previousE2eFlag;
      }
    }
  });

  it('schedules the requested episode queue for every supported media server', async () => {
    const settings = getSettings();
    mock.method(episodeWatchAhead, 'run', async () => undefined);
    mock.method(movieCollectionQueues, 'run', async () => undefined);
    mock.method(plexPlaybackAnalysis, 'run', async () => undefined);
    const previousMediaServerType = settings.main.mediaServerType;
    const previousWatchAheadSchedule =
      settings.jobs['jellyfin-watch-ahead'].schedule;

    try {
      settings.jobs['jellyfin-watch-ahead'].schedule = '*/30 * * * * *';
      settings.main.mediaServerType = MediaServerType.NOT_CONFIGURED;
      startJobs();
      assert.equal(
        scheduledJobs.some((job) => job.id === 'jellyfin-watch-ahead'),
        false
      );

      for (const mediaServerType of [
        MediaServerType.PLEX,
        MediaServerType.JELLYFIN,
        MediaServerType.EMBY,
      ]) {
        await stopJobs();
        settings.main.mediaServerType = mediaServerType;
        startJobs();
        assert.equal(
          scheduledJobs.some((job) => job.id === 'plex-playback-analysis'),
          mediaServerType === MediaServerType.PLEX
        );
        assert.equal(
          scheduledJobs.some((job) => job.id === 'movie-collection-queue'),
          true
        );
        const watchAheadJob = scheduledJobs.find(
          (job) => job.id === 'jellyfin-watch-ahead'
        );
        assert.ok(watchAheadJob);
        assert.equal(watchAheadJob.name, 'Requested Episode Queue');
        assert.equal(watchAheadJob.interval, 'seconds');
        assert.equal(watchAheadJob.cronSchedule, '*/30 * * * * *');
      }
    } finally {
      settings.main.mediaServerType = previousMediaServerType;
      settings.jobs['jellyfin-watch-ahead'].schedule =
        previousWatchAheadSchedule;
    }
  });

  it('exposes the Plex watchlist sync as a minute-based schedule', () => {
    const settings = getSettings();
    const previousMediaServerType = settings.main.mediaServerType;

    try {
      settings.main.mediaServerType = MediaServerType.PLEX;
      startJobs();
      const watchlistJob = scheduledJobs.find(
        (job) => job.id === 'plex-watchlist-sync'
      );

      assert.ok(watchlistJob);
      assert.equal(watchlistJob.interval, 'minutes');
      assert.match(watchlistJob.cronSchedule, /^0 \*\/\d+ \* \* \* \*$/);
    } finally {
      settings.main.mediaServerType = previousMediaServerType;
    }
  });

  it('does not register duplicate jobs when startup runs twice', () => {
    const job = schedule.scheduleJob(
      new Date(Date.now() + 60_000),
      () => undefined
    );
    assert.ok(job);
    scheduledJobs.push({
      id: 'download-sync',
      job,
      name: 'Existing Job',
      type: 'command',
      interval: 'minutes',
      cronSchedule: '* * * * *',
    });

    startJobs();

    assert.strictEqual(scheduledJobs.length, 1);
    assert.strictEqual(scheduledJobs[0].job, job);
  });

  it('registers the BackIssue collection sync as a scheduled process task', () => {
    startJobs();

    const backissueJob = scheduledJobs.find(
      (job) => job.id === 'backissue-scan'
    );

    assert.ok(backissueJob);
    assert.equal(backissueJob.name, 'BackIssue Comics Scan');
    assert.equal(backissueJob.type, 'process');
    assert.equal(backissueJob.interval, 'hours');
    assert.equal(backissueJob.cronSchedule, '0 30 5 * * *');
    assert.equal(typeof backissueJob.cancelFn, 'function');
  });

  it('registers BookOrbit Kobo Collection reconciliation with the operator schedule', () => {
    const settings = getSettings();
    const previousSchedule =
      settings.jobs['reader-delivery-kobo-sync'].schedule;

    try {
      settings.jobs['reader-delivery-kobo-sync'].schedule = '0 */30 * * * *';
      startJobs();
      const koboSyncJob = scheduledJobs.find(
        (job) => job.id === 'reader-delivery-kobo-sync'
      );

      assert.ok(koboSyncJob);
      assert.equal(koboSyncJob.name, 'BookOrbit Kobo Collection Sync');
      assert.equal(koboSyncJob.type, 'process');
      assert.equal(koboSyncJob.interval, 'minutes');
      assert.equal(koboSyncJob.cronSchedule, '0 */30 * * * *');
    } finally {
      settings.jobs['reader-delivery-kobo-sync'].schedule = previousSchedule;
    }
  });

  it('cancels future invocations and waits for active work', async () => {
    let cancelCalled = false;
    let release: (() => void) | undefined;
    const job = schedule.scheduleJob(
      new Date(Date.now() + 60_000),
      () => undefined
    );
    assert.ok(job);
    scheduledJobs.push({
      id: 'download-sync',
      job,
      name: 'Pending Job',
      type: 'command',
      interval: 'minutes',
      cronSchedule: '* * * * *',
      cancelFn: () => {
        cancelCalled = true;
      },
    });
    void runTrackedJob(
      'Held Job',
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );

    const stopping = stopJobs();
    let stopped = false;
    void stopping.then(() => {
      stopped = true;
    });
    await waitFor(() => Boolean(release));

    assert.strictEqual(cancelCalled, true);
    assert.strictEqual(job.nextInvocation(), null);
    assert.strictEqual(stopped, false);
    assert.ok(release);

    release();
    await stopping;
    assert.strictEqual(stopped, true);
    assert.strictEqual(scheduledJobs.length, 0);
  });

  it('captures scheduled task failures without rejecting the drain', async () => {
    const errorMock = mock.method(logger, 'error', () => logger).mock;

    await runTrackedJob('Broken Job', async () => {
      throw new Error('job secret failure');
    });

    assert.strictEqual(errorMock.callCount(), 1);
    const logged = JSON.stringify(errorMock.calls[0].arguments);
    assert.match(logged, /Broken Job/);
    assert.match(logged, /job secret failure/);
    const [, metadata] = errorMock.calls[0].arguments as unknown as [
      string,
      { durationMs: number },
    ];
    assert.equal(typeof metadata.durationMs, 'number');
    assert.ok(metadata.durationMs >= 0);
  });

  it('awaits Download Recovery and records completion after its work finishes', async () => {
    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    mock.method(downloadRecovery, 'run', async () => {
      started.resolve();
      await release.promise;
    });
    const info = mock.method(logger, 'info', () => logger).mock;
    const completed = () =>
      info.calls.some(
        (call) =>
          String(call.arguments[0]) ===
          'Scheduled job completed: Download Recovery'
      );
    startJobs();
    const recovery = scheduledJobs.find(
      (job) => job.id === 'download-recovery'
    );
    assert.ok(recovery);
    const run = recovery.job.invoke();
    try {
      await started.promise;
      assert.equal(completed(), false);
    } finally {
      release.resolve();
      await run;
    }
    assert.equal(completed(), true);
  });

  it('logs completion and duration only when requested', async () => {
    const infoMock = mock.method(logger, 'info', () => logger).mock;

    await runTrackedJob('Quiet Job', async () => undefined);
    await runTrackedJob('Observed Job', async () => undefined, {
      logCompletion: true,
    });

    assert.strictEqual(infoMock.callCount(), 1);
    const [message, metadata] = infoMock.calls[0].arguments as unknown as [
      string,
      { durationMs: number; label: string },
    ];
    assert.match(message, /Observed Job/);
    assert.equal(metadata.label, 'Jobs');
    assert.equal(typeof metadata.durationMs, 'number');
    assert.ok(metadata.durationMs >= 0);
  });

  it('coalesces overlapping invocations of the same job', async () => {
    let calls = 0;
    let release: (() => void) | undefined;
    const first = runTrackedJob('Single Flight Job', () => {
      calls += 1;
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    });
    const overlapping = runTrackedJob('Single Flight Job', () => {
      calls += 1;
    });
    await waitFor(() => Boolean(release));

    assert.strictEqual(overlapping, first);
    assert.strictEqual(calls, 1);
    assert.ok(release);

    release();
    await first;
  });
});
