import type { AxiosInstance } from 'axios';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import BackIssueAPI from '@server/api/comics/backissue';
import KapowarrAPI from '@server/api/comics/kapowarr';
import RadarrAPI from '@server/api/servarr/radarr';
import { MediaType } from '@server/constants/media';
import {
  DOWNLOAD_TRACKER_SERVER_CONCURRENCY,
  DownloadTracker,
  hasSameServarrDownloadAuthority,
  isMatchingReadarrDownloadServer,
} from '@server/lib/downloadtracker';
import { backissueScanner } from '@server/lib/scanners/comics/backissue';
import { getSettings } from '@server/lib/settings';

it('bounds queue hydration per service family', () => {
  assert.strictEqual(DOWNLOAD_TRACKER_SERVER_CONCURRENCY, 5);
});

describe('DownloadTracker Bookshelf queues', () => {
  it('does not treat ebook and audiobook Bookshelf configs as duplicate queue sources', () => {
    const baseServer = {
      hostname: 'bookshelf.local',
      port: 8787,
      baseUrl: '',
    };

    assert.strictEqual(
      isMatchingReadarrDownloadServer(
        { ...baseServer, serviceType: 'ebook' },
        { ...baseServer, serviceType: 'ebook' }
      ),
      true
    );
    assert.strictEqual(
      isMatchingReadarrDownloadServer(
        { ...baseServer, serviceType: 'ebook' },
        { ...baseServer, serviceType: 'audiobook' }
      ),
      false
    );
    assert.strictEqual(
      isMatchingReadarrDownloadServer(
        { ...baseServer },
        { ...baseServer, serviceType: 'ebook' }
      ),
      true
    );
  });
});

describe('DownloadTracker Kapowarr queues', () => {
  it('maps Kapowarr queue items into comic download progress', async (t) => {
    const settings = getSettings();
    const originalKapowarr = settings.kapowarr;
    settings.kapowarr = [
      {
        id: 40,
        name: 'Kapowarr',
        hostname: 'kapowarr.local',
        port: 5656,
        apiKey: 'kapowarr-key',
        useSsl: false,
        baseUrl: '',
        tags: [],
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
      },
    ];

    t.mock.method(KapowarrAPI.prototype, 'getQueue', async () => [
      {
        id: 9,
        volumeId: 1,
        title: 'Downloading Comic',
        size: 1000,
        status: 'downloading',
        progress: 25,
        speed: 100,
      },
      {
        id: 10,
        volumeId: 2,
        title: 'Queued Comic',
        size: 500,
        status: 'queued',
        progress: 0,
        speed: 0,
      },
    ]);

    const tracker = new DownloadTracker();
    try {
      await tracker.updateDownloads();

      const downloading = tracker.getComicProgress(40, 1, 'kapowarr');
      assert.strictEqual(downloading.length, 1);
      assert.strictEqual(downloading[0].mediaType, MediaType.COMIC);
      assert.strictEqual(downloading[0].size, 1000);
      assert.strictEqual(downloading[0].sizeLeft, 750);
      assert.strictEqual(downloading[0].status, 'downloading');
      assert.strictEqual(downloading[0].downloadId, '9');
      assert.ok(
        !Number.isNaN(downloading[0].estimatedCompletionTime.getTime())
      );

      const queued = tracker.getComicProgress(40, 2, 'kapowarr');
      assert.strictEqual(queued.length, 1);
      assert.strictEqual(queued[0].sizeLeft, 500);
      // A stalled/queued item with no measured speed yet has no usable ETA.
      assert.ok(Number.isNaN(queued[0].estimatedCompletionTime.getTime()));

      assert.deepStrictEqual(tracker.getComicProgress(40, 999, 'kapowarr'), []);
      assert.deepStrictEqual(tracker.getComicProgress(41, 1, 'kapowarr'), []);
    } finally {
      settings.kapowarr = originalKapowarr;
    }
  });
});

describe('DownloadTracker BackIssue queues', () => {
  it('polls active BackIssue entries with their own credentials and transport', async (t) => {
    const settings = getSettings();
    const original = settings.backissue;
    const base = {
      name: 'BackIssue',
      hostname: 'backissue.local',
      port: 8787,
      apiKey: 'active-key',
      useSsl: false,
      baseUrl: '',
      externalUrl: '',
      tags: [],
      isDefault: false,
      syncEnabled: true,
      preventSearch: false,
    };
    settings.backissue = [
      { ...base, id: 1, syncEnabled: false, apiKey: 'disabled-key' },
      { ...base, id: 2, apiKey: 'expired-key' },
      { ...base, id: 3 },
      { ...base, id: 4 },
      { ...base, id: 5, useSsl: true },
    ];
    const seen: string[] = [];
    t.mock.method(
      BackIssueAPI.prototype,
      'getQueue',
      async function (this: BackIssueAPI) {
        const internals = this as unknown as {
          axios: AxiosInstance;
          baseUrl: string;
        };
        const key = String(internals.axios.defaults.headers['X-Api-Key']);
        seen.push(`${internals.baseUrl}:${key}`);
        if (key === 'expired-key') throw new Error('HTTP 401');
        return [
          { id: 10, seriesId: 42, title: 'Comic', status: 'downloading' },
        ];
      }
    );
    const tracker = new DownloadTracker();
    try {
      await (
        tracker as unknown as {
          updateBackIssueDownloads: () => Promise<void>;
        }
      ).updateBackIssueDownloads();
      assert.equal(seen.length, 3);
      assert.ok(seen.every((value) => !value.includes('disabled-key')));
      assert.ok(seen.some((value) => value.startsWith('https:')));
      assert.deepEqual(tracker.getComicProgress(1, 42, 'backissue'), []);
      assert.deepEqual(tracker.getComicProgress(2, 42, 'backissue'), []);
      for (const id of [3, 4, 5]) {
        assert.equal(tracker.getComicProgress(id, 42, 'backissue').length, 1);
      }
    } finally {
      settings.backissue = original;
    }
  });

  it('counts a pack grab as the series download and rescans once it leaves the queue', async (t) => {
    const settings = getSettings();
    const original = settings.backissue;
    settings.backissue = [
      {
        id: 7,
        name: 'BackIssue',
        hostname: 'backissue.local',
        port: 8787,
        apiKey: 'backissue-key',
        useSsl: false,
        baseUrl: '',
        externalUrl: '',
        tags: [],
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
      },
    ];
    let queue = [
      {
        id: 77,
        seriesId: 31,
        title: '[Oshi No Ko]',
        status: 'downloading',
        progress: 62.5,
        pack: true,
      },
    ];
    t.mock.method(BackIssueAPI.prototype, 'getQueue', async () => queue);
    const rescans = t.mock.method(
      backissueScanner,
      'scheduleRescan',
      () => undefined
    );
    const tracker = new DownloadTracker();
    try {
      await tracker.updateDownloads();
      const progress = tracker.getComicProgress(7, 31, 'backissue');
      assert.strictEqual(progress.length, 1);
      assert.strictEqual(progress[0].percent, 62.5);
      assert.strictEqual(progress[0].downloadId, 'pack:77');
      assert.strictEqual(rescans.mock.callCount(), 0);

      queue = [];
      await tracker.updateDownloads();
      assert.deepStrictEqual(tracker.getComicProgress(7, 31, 'backissue'), []);
      assert.strictEqual(rescans.mock.callCount(), 1);
    } finally {
      settings.backissue = original;
    }
  });
});

describe('DownloadTracker Lidarr history', () => {
  it('finds the newest request-scoped album event after a queue item disappears', () => {
    const tracker = new DownloadTracker();
    Object.assign(tracker as unknown as Record<string, unknown>, {
      lidarrHistory: {
        2: [
          {
            id: 3,
            albumId: 11,
            eventType: 'downloadFailed',
            date: '2026-09-10T09:44:00Z',
            downloadId: 'failed-download',
          },
          {
            id: 2,
            albumId: 11,
            eventType: 'grabbed',
            date: '2026-09-10T09:43:00Z',
            downloadId: 'grabbed-download',
          },
          {
            id: 1,
            albumId: 11,
            eventType: 'grabbed',
            date: '2026-09-10T08:00:00Z',
            downloadId: 'old-download',
          },
        ],
      },
    });

    assert.deepStrictEqual(
      tracker.getMusicHistoryEvidence(2, 11, new Date('2026-09-10T09:42:00Z')),
      {
        stage: 'failed',
        observedAt: new Date('2026-09-10T09:44:00Z'),
        downloadId: 'failed-download',
      }
    );
    assert.equal(
      tracker.getMusicHistoryEvidence(2, 11, new Date('2026-09-10T09:45:00Z')),
      undefined
    );
  });
});

describe('DownloadTracker credential snapshots', () => {
  const server = {
    id: 7,
    name: 'Radarr',
    hostname: 'radarr.local',
    port: 7878,
    apiKey: 'first-key',
    useSsl: false,
    baseUrl: '',
    activeProfileId: 1,
    activeProfileName: 'HD',
    activeDirectory: '/movies',
    tags: [],
    is4k: false,
    isDefault: true,
    syncEnabled: true,
    preventSearch: false,
    tagRequests: false,
    overrideRule: [],
  };

  it('rejects snapshots after credentials, destinations, or sync authority change', () => {
    assert.strictEqual(hasSameServarrDownloadAuthority(server, server), true);
    assert.strictEqual(
      hasSameServarrDownloadAuthority(
        { ...server, apiKey: 'rotated-key' },
        server
      ),
      false
    );
    assert.strictEqual(
      hasSameServarrDownloadAuthority(
        { ...server, hostname: 'replacement.local' },
        server
      ),
      false
    );
    assert.strictEqual(
      hasSameServarrDownloadAuthority(
        { ...server, syncEnabled: false },
        server
      ),
      false
    );
  });

  it('treats omitted Bookshelf type as ebook but separates audiobooks', () => {
    assert.strictEqual(
      hasSameServarrDownloadAuthority(
        { ...server, serviceType: 'ebook' },
        server
      ),
      true
    );
    assert.strictEqual(
      hasSameServarrDownloadAuthority(
        { ...server, serviceType: 'audiobook' },
        server
      ),
      false
    );
  });
});

describe('DownloadTracker update lifecycle', () => {
  it('continues polling remaining configured instances when one fails', async (t) => {
    const settings = getSettings();
    const originalRadarr = settings.radarr;
    const originalSonarr = settings.sonarr;
    const originalLidarr = settings.lidarr;
    const originalReadarr = settings.readarr;
    const originalKapowarr = settings.kapowarr;
    const baseRadarr = {
      id: 1,
      name: 'Failing Radarr',
      hostname: 'radarr-one.local',
      port: 7878,
      apiKey: 'first-key',
      useSsl: false,
      baseUrl: '',
      activeProfileId: 1,
      activeProfileName: 'HD',
      activeDirectory: '/movies',
      minimumAvailability: 'released',
      tags: [],
      is4k: false,
      isDefault: true,
      syncEnabled: true,
      preventSearch: false,
      tagRequests: false,
      overrideRule: [],
    };
    settings.radarr = [
      baseRadarr,
      {
        ...baseRadarr,
        id: 2,
        name: 'Healthy Radarr',
        hostname: 'radarr-two.local',
        apiKey: 'second-key',
        isDefault: false,
      },
    ];
    settings.sonarr = [];
    settings.lidarr = [];
    settings.readarr = [];
    settings.kapowarr = [];

    let queueCalls = 0;
    t.mock.method(
      RadarrAPI.prototype,
      'refreshMonitoredDownloads',
      async () => undefined
    );
    t.mock.method(RadarrAPI.prototype, 'getHistory', async () => []);
    t.mock.method(RadarrAPI.prototype, 'getQueue', async () => {
      queueCalls += 1;
      if (queueCalls === 1) {
        throw new Error('First Radarr unavailable');
      }
      return [
        {
          movieId: 202,
          size: 100,
          title: 'Healthy download',
          sizeleft: 50,
          timeleft: '5 minutes',
          estimatedCompletionTime: '2026-09-12T12:00:00Z',
          status: 'downloading',
          trackedDownloadStatus: 'ok',
          trackedDownloadState: 'downloading',
          downloadId: 'healthy-download',
          protocol: 'usenet',
          downloadClient: 'SABnzbd',
          indexer: 'test',
          id: 202,
        },
      ];
    });

    const tracker = new DownloadTracker();
    try {
      await tracker.updateDownloads();
      assert.strictEqual(queueCalls, 2);
      assert.deepStrictEqual(tracker.getMovieProgress(1, 202), []);
      assert.strictEqual(tracker.getMovieProgress(2, 202).length, 1);
    } finally {
      settings.radarr = originalRadarr;
      settings.sonarr = originalSonarr;
      settings.lidarr = originalLidarr;
      settings.readarr = originalReadarr;
      settings.kapowarr = originalKapowarr;
    }
  });

  it('coalesces overlapping queue refreshes', async () => {
    const tracker = new DownloadTracker();
    let calls = 0;
    let release: (() => void) | undefined;
    const heldUpdate = () => {
      calls += 1;
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    };
    const immediateUpdate = async () => {
      calls += 1;
    };
    Object.assign(tracker as unknown as Record<string, unknown>, {
      updateRadarrDownloads: heldUpdate,
      updateSonarrDownloads: immediateUpdate,
      updateLidarrDownloads: immediateUpdate,
      updateReadarrDownloads: immediateUpdate,
      updateKapowarrDownloads: immediateUpdate,
    });

    const first = tracker.updateDownloads();
    const overlapping = tracker.updateDownloads();

    assert.strictEqual(overlapping, first);
    assert.strictEqual(calls, 5);
    assert.ok(release);

    release();
    await first;
    assert.strictEqual(calls, 5);
  });

  it('does not let an older queue update repopulate a completed reset', async () => {
    const tracker = new DownloadTracker();
    let release: (() => void) | undefined;
    const heldUpdate = async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      Object.assign(tracker as unknown as Record<string, unknown>, {
        radarrServers: {
          1: [
            {
              mediaType: 'movie',
              externalId: 99,
              size: 1,
              sizeLeft: 1,
              status: 'downloading',
              timeLeft: '1 minute',
              estimatedCompletionTime: new Date(),
              title: 'Held item',
              downloadId: 'held',
            },
          ],
        },
      });
    };
    Object.assign(tracker as unknown as Record<string, unknown>, {
      updateRadarrDownloads: heldUpdate,
      updateSonarrDownloads: async () => undefined,
      updateLidarrDownloads: async () => undefined,
      updateReadarrDownloads: async () => undefined,
      updateKapowarrDownloads: async () => undefined,
    });

    const update = tracker.updateDownloads();
    const reset = tracker.resetDownloadTracker();
    let resetFinished = false;
    void reset.then(() => {
      resetFinished = true;
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.strictEqual(resetFinished, false);
    assert.ok(release);

    release();
    await Promise.all([update, reset]);
    assert.deepStrictEqual(tracker.getMovieProgress(1, 99), []);
  });
});

it('keeps Kapowarr and BackIssue queues separate when their numeric IDs coincide', () => {
  const tracker = new DownloadTracker();
  const buffers = tracker as unknown as {
    kapowarrServers: Record<number, { externalId: number; title: string }[]>;
    backissueServers: Record<number, { externalId: number; title: string }[]>;
  };
  buffers.kapowarrServers[40] = [{ externalId: 557, title: 'Kapowarr comic' }];
  buffers.backissueServers[40] = [
    { externalId: 557, title: 'BackIssue comic' },
  ];
  assert.deepEqual(
    tracker.getComicProgress(40, 557, 'kapowarr').map((item) => item.title),
    ['Kapowarr comic']
  );
  assert.deepEqual(
    tracker.getComicProgress(40, 557, 'backissue').map((item) => item.title),
    ['BackIssue comic']
  );
});
