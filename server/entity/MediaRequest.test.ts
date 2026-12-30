import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import ExternalAPI from '@server/api/externalapi';
import PlexAPI, { type PlexMetadata } from '@server/api/plexapi';
import ReadarrAPI from '@server/api/servarr/readarr';
import SportarrAPI from '@server/api/servarr/sportarr';
import type { TmdbTvSeasonResult } from '@server/api/themoviedb/interfaces';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { MediaServerType } from '@server/constants/server';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import MediaIdentifier, {
  MediaIdentifierProvider,
} from '@server/entity/MediaIdentifier';
import {
  DuplicateMediaRequestError,
  MediaRequest,
  QuotaExceptionAlreadyPendingError,
  QuotaRestrictedError,
  RequestPermissionError,
} from '@server/entity/MediaRequest';
import { MediaSearchMetadata } from '@server/entity/MediaSearchMetadata';
import Season from '@server/entity/Season';
import SeasonRequest from '@server/entity/SeasonRequest';
import { User } from '@server/entity/User';
import { UserSettings } from '@server/entity/UserSettings';
import { makeTemplateFeatures } from '@server/lib/lumenExperience';
import { Permission } from '@server/lib/permissions';
import { getSettings } from '@server/lib/settings';
import { TvSeasonWatchGateError } from '@server/lib/tvSeasonWatchGate';
import { setupTestDb } from '@server/test/db';
import {
  makeBookshelfBookId,
  mapBookshelfBook,
} from '@server/utils/bookshelfCatalog';

// get is a prototype method unlike getMovie, and replaces the cache lookup too
const externalApiGetMock = mock.method(
  ExternalAPI.prototype as unknown as {
    get: (endpoint: string) => Promise<unknown>;
  },
  'get',
  async (endpoint: string) => {
    const tmdbId = Number(endpoint.replace(/^\/(movie|tv)\//, ''));

    if (!tmdbId) {
      throw new Error(`Unstubbed external endpoint: ${endpoint}`);
    }

    return {
      id: tmdbId,
      external_ids: {},
      seasons: [1, 2, 3].map((season_number) => ({
        season_number,
        episode_count: 2,
      })),
      // Skips getMovie's localized fallback call
      videos: { results: [{ type: 'Trailer', key: 'trailer' }] },
    };
  }
).mock;

mock.method(MediaRequest, 'sendNotification', async () => undefined);

setupTestDb();

const sportarrLookupRestores: (() => void)[] = [];

afterEach(() => {
  sportarrLookupRestores.splice(0).forEach((restore) => restore());
  getSettings().sportarr = [];
});

beforeEach(() => {
  externalApiGetMock.resetCalls();
  getSettings().sportarr = [];
});

describe('MediaRequest.filterSeasonsWithEpisodes', () => {
  it('keeps requested seasons only when the selected provider has episodes', () => {
    const providerSeasons: TmdbTvSeasonResult[] = [
      {
        id: 1,
        air_date: '',
        episode_count: 8,
        name: 'Season 1',
        overview: '',
        season_number: 1,
      },
      {
        id: 2,
        air_date: '',
        episode_count: 0,
        name: 'Season 2',
        overview: '',
        season_number: 2,
      },
      {
        id: 3,
        air_date: '',
        episode_count: 4,
        name: 'Season 3',
        overview: '',
        season_number: 3,
      },
    ];

    assert.deepEqual(
      MediaRequest.filterSeasonsWithEpisodes([1, 2, 3, 4], providerSeasons),
      [1, 3]
    );
  });
});

async function seedRequester(movieQuotaLimit: number): Promise<User> {
  const userRepository = getRepository(User);

  const requester = await userRepository.findOneOrFail({
    where: { email: 'demo@seerr.dev' },
  });
  requester.movieQuotaLimit = movieQuotaLimit;

  return userRepository.save(requester);
}

async function createRequester(
  email: string,
  permissions = Permission.REQUEST
): Promise<User> {
  return getRepository(User).save(new User({ email, permissions, avatar: '' }));
}

function requestMovies(mediaIds: number[], requester: User) {
  return Promise.allSettled(
    mediaIds.map((mediaId) =>
      MediaRequest.request(
        { mediaId, mediaType: MediaType.MOVIE, is4k: false },
        requester
      )
    )
  );
}

function rejections(results: PromiseSettledResult<MediaRequest>[]) {
  return results.filter(
    (result): result is PromiseRejectedResult => result.status === 'rejected'
  );
}

describe('MediaRequest.request', () => {
  it('rejects 4K movie and TV requests when globally disabled', async () => {
    const settings = getSettings();
    const previousEnable4k = settings.main.enable4k;
    settings.main.enable4k = false;

    try {
      const requester = await createRequester('4k-disabled@seerr.dev');
      for (const mediaType of [MediaType.MOVIE, MediaType.TV]) {
        await assert.rejects(
          MediaRequest.request(
            { mediaId: 88001, mediaType, is4k: true },
            requester
          ),
          (error: unknown) =>
            error instanceof RequestPermissionError &&
            /4K movie and TV requests are disabled/.test(error.message)
        );
      }
    } finally {
      settings.main.enable4k = previousEnable4k;
    }
  });

  it('creates canonical sports requests for a user with sports permission', async () => {
    const settings = getSettings();
    settings.sportarr = [
      {
        id: 44,
        name: 'Sportarr',
        hostname: 'sportarr.test',
        port: 1867,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 5,
        activeProfileName: 'HD',
        isDefault: true,
      },
    ];
    const lookup = mock.method(
      SportarrAPI.prototype,
      'getLeagueByExternalId',
      async () => ({
        externalId: 'lg-000042',
        title: 'Premier League',
        overview: 'Top division football league.',
        sport: 'Football',
        country: 'England',
        year: 1888,
        monitored: false,
        images: [],
      })
    );
    sportarrLookupRestores.push(() => lookup.mock.restore());

    const requester = await createRequester(
      'sports-requester@seerr.dev',
      Permission.REQUEST_SPORTS
    );
    const created = await MediaRequest.request(
      {
        mediaId: 'lg-000042',
        mediaType: MediaType.SPORTS,
        is4k: false,
      },
      requester
    );

    assert.equal(created.type, MediaType.SPORTS);
    assert.equal(created.status, MediaRequestStatus.PENDING);
    assert.deepEqual(created.serviceTargets, [
      {
        serviceType: 'sportarr',
        format: 'sports',
        serverId: 44,
        profileId: 5,
        rootFolder: null,
        status: MediaStatus.PENDING,
      },
    ]);
    const savedMedia = await getRepository(Media).findOneOrFail({
      where: { id: created.media.id },
      relations: { identifiers: true },
    });
    assert.equal(
      savedMedia.identifiers.find(
        (identifier) => identifier.provider === 'sportarr'
      )?.value,
      'lg-000042'
    );
    const metadata = await getRepository(MediaSearchMetadata).findOneByOrFail({
      mediaId: created.media.id,
    });
    assert.equal(metadata.title, 'Premier League');
    assert.equal(metadata.provider, 'sportarr');
  });

  it('counts sports requests against the same TV quota', async () => {
    const settings = getSettings();
    settings.sportarr = [
      {
        id: 45,
        name: 'Sportarr',
        hostname: 'sportarr.test',
        port: 1867,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 5,
        activeProfileName: 'HD',
        isDefault: true,
      },
    ];
    const lookup = mock.method(
      SportarrAPI.prototype,
      'getLeagueByExternalId',
      async () => ({
        externalId: 'lg-000043',
        title: 'National Hockey League',
        overview: '',
        sport: 'Ice Hockey',
        monitored: false,
        images: [],
      })
    );
    sportarrLookupRestores.push(() => lookup.mock.restore());

    const requester = await createRequester(
      'sports-quota@seerr.dev',
      Permission.REQUEST
    );
    requester.tvQuotaLimit = 1;
    await getRepository(User).save(requester);
    await MediaRequest.request(
      {
        mediaId: 'lg-000043',
        mediaType: MediaType.SPORTS,
        is4k: false,
      },
      requester
    );

    await assert.rejects(
      () =>
        MediaRequest.request(
          { mediaId: 98765, mediaType: MediaType.TV, is4k: false },
          requester
        ),
      QuotaRestrictedError
    );
  });

  it('rejects the second of two concurrent requests at the movie quota', async () => {
    const requestRepository = getRepository(MediaRequest);
    const requester = await seedRequester(1);

    const results = await requestMovies([11111, 22222], requester);
    const rejected = rejections(results);

    assert.strictEqual(rejected.length, 1);
    assert.ok(rejected[0].reason instanceof QuotaRestrictedError);
    assert.strictEqual(await requestRepository.count(), 1);
    assert.strictEqual(externalApiGetMock.callCount(), 1);
  });

  it('serializes concurrent quota exception submissions to one pending request', async () => {
    const requestRepository = getRepository(MediaRequest);
    const requester = await seedRequester(1);
    await MediaRequest.request(
      { mediaId: 22220, mediaType: MediaType.MOVIE, is4k: false },
      requester
    );

    const results = await Promise.allSettled(
      [22221, 22222].map((mediaId) =>
        MediaRequest.request(
          { mediaId, mediaType: MediaType.MOVIE, is4k: false },
          requester,
          { requestQuotaApproval: true }
        )
      )
    );

    const fulfilled = results.filter(
      (result): result is PromiseFulfilledResult<MediaRequest> =>
        result.status === 'fulfilled'
    );
    const rejected = rejections(results);
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.ok(rejected[0].reason instanceof QuotaExceptionAlreadyPendingError);
    assert.equal(
      await requestRepository.count({
        where: {
          requestedBy: { id: requester.id },
          status: MediaRequestStatus.PENDING,
          quotaException: true,
        },
      }),
      1
    );
  });

  it('keeps an auto-approved user over quota pending for administrator review', async () => {
    const requester = await seedRequester(1);
    requester.permissions = Permission.REQUEST | Permission.AUTO_APPROVE_MOVIE;
    await getRepository(User).save(requester);

    const firstRequest = await MediaRequest.request(
      { mediaId: 22300, mediaType: MediaType.MOVIE, is4k: false },
      requester
    );
    assert.equal(firstRequest.status, MediaRequestStatus.APPROVED);

    const exceptionRequest = await MediaRequest.request(
      { mediaId: 22301, mediaType: MediaType.MOVIE, is4k: false },
      requester,
      { requestQuotaApproval: true }
    );

    assert.equal(exceptionRequest.status, MediaRequestStatus.PENDING);
    assert.equal(exceptionRequest.quotaException, true);
    assert.equal(exceptionRequest.ignoreQuota, false);

    await assert.rejects(
      () =>
        MediaRequest.request(
          { mediaId: 22301, mediaType: MediaType.MOVIE, is4k: false },
          requester,
          { requestQuotaApproval: true }
        ),
      QuotaExceptionAlreadyPendingError
    );
    assert.equal(exceptionRequest.status, MediaRequestStatus.PENDING);
  });

  it('rejects a concurrent duplicate request for the same movie', async () => {
    const requestRepository = getRepository(MediaRequest);
    const requester = await seedRequester(5);

    const results = await requestMovies([33333, 33333], requester);
    const rejected = rejections(results);

    assert.strictEqual(rejected.length, 1);
    assert.ok(rejected[0].reason instanceof DuplicateMediaRequestError);
    assert.strictEqual(await requestRepository.count(), 1);
    assert.strictEqual(externalApiGetMock.callCount(), 2);
  });

  it('rejects a duplicate request that omits is4k', async () => {
    const requestRepository = getRepository(MediaRequest);
    const requester = await seedRequester(5);
    const body = { mediaId: 66666, mediaType: MediaType.MOVIE };

    await MediaRequest.request(body, requester);

    await assert.rejects(
      () => MediaRequest.request(body, requester),
      DuplicateMediaRequestError
    );
    assert.strictEqual(await requestRepository.count(), 1);
  });

  it('rejects a concurrent duplicate request from a different user', async () => {
    const requestRepository = getRepository(MediaRequest);
    const requester = await seedRequester(5);
    const otherRequester = await createRequester('second@seerr.dev');

    const results = await Promise.allSettled(
      [requester, otherRequester].map((user) =>
        MediaRequest.request(
          { mediaId: 44444, mediaType: MediaType.MOVIE, is4k: false },
          user
        )
      )
    );
    const rejected = rejections(results);

    assert.strictEqual(rejected.length, 1);
    assert.ok(rejected[0].reason instanceof DuplicateMediaRequestError);
    assert.strictEqual(await requestRepository.count(), 1);
  });

  it('gives an overlapping season to only one of two concurrent users', async () => {
    const seasonRequestRepository = getRepository(SeasonRequest);
    const requester = await seedRequester(5);
    const otherRequester = await createRequester('second@seerr.dev');

    const results = await Promise.allSettled(
      [
        [requester, [1, 2]],
        [otherRequester, [2, 3]],
      ].map(([user, seasons]) =>
        MediaRequest.request(
          {
            mediaId: 55555,
            mediaType: MediaType.TV,
            seasons: seasons as number[],
            is4k: false,
          },
          user as User
        )
      )
    );

    assert.strictEqual(rejections(results).length, 0);
    assert.strictEqual(
      await seasonRequestRepository.count({ where: { seasonNumber: 2 } }),
      1
    );
    assert.strictEqual(await seasonRequestRepository.count(), 3);
  });

  it('allows a season to be requested again after its prior selection was declined', async () => {
    const mediaRepository = getRepository(Media);
    const requestRepository = getRepository(MediaRequest);
    const requester = await seedRequester(5);
    const media = await mediaRepository.save(
      new Media({
        tmdbId: 88777,
        mediaType: MediaType.TV,
        status: MediaStatus.UNKNOWN,
        status4k: MediaStatus.UNKNOWN,
        seasons: [
          new Season({
            seasonNumber: 1,
            status: MediaStatus.UNKNOWN,
            status4k: MediaStatus.UNKNOWN,
          }),
        ],
      })
    );
    const previousRequest = await requestRepository.save(
      new MediaRequest({
        type: MediaType.TV,
        status: MediaRequestStatus.APPROVED,
        media,
        requestedBy: requester,
        is4k: false,
        seasons: [
          new SeasonRequest({
            seasonNumber: 1,
            status: MediaRequestStatus.DECLINED,
          }),
        ],
      })
    );

    const retry = await MediaRequest.request(
      {
        mediaId: 88777,
        mediaType: MediaType.TV,
        seasons: [1],
        is4k: false,
      },
      requester
    );

    assert.notStrictEqual(retry.id, previousRequest.id);
    assert.deepStrictEqual(
      retry.seasons.map((season) => season.seasonNumber),
      [1]
    );
  });
  it('requires every episode of the preceding season before admitting a later season', async () => {
    const settings = getSettings();
    const previousGateSetting = settings.main.tvSeasonWatchGateEnabled;
    const previousMediaServerType = settings.main.mediaServerType;
    settings.main.tvSeasonWatchGateEnabled = true;
    settings.main.mediaServerType = MediaServerType.PLEX;

    const requester = await createRequester('season-gate-unwatched@seerr.dev');
    requester.plexId = 12345;
    requester.plexToken = 'test-plex-token';
    await getRepository(User).save(requester);
    await getRepository(Media).save(
      new Media({
        mediaType: MediaType.TV,
        tmdbId: 77701,
        status: MediaStatus.UNKNOWN,
        status4k: MediaStatus.UNKNOWN,
        ratingKey: 'series-root',
      })
    );
    const watchStatus = mock.method(
      PlexAPI.prototype,
      'getAllLeavesMetadata',
      async () =>
        [
          { parentIndex: 1, index: 1, viewCount: 1 },
          { parentIndex: 1, index: 2, viewCount: 0 },
        ] as unknown as PlexMetadata[]
    );

    try {
      await assert.rejects(
        () =>
          MediaRequest.request(
            {
              mediaId: 77701,
              mediaType: MediaType.TV,
              seasons: [2],
              is4k: false,
            },
            requester
          ),
        (error: unknown) =>
          error instanceof TvSeasonWatchGateError &&
          error.status === 403 &&
          /watch every episode of Season 1 before requesting Season 2/i.test(
            error.message
          )
      );
      assert.strictEqual(await getRepository(MediaRequest).count(), 0);
    } finally {
      watchStatus.mock.restore();
      settings.main.tvSeasonWatchGateEnabled = previousGateSetting;
      settings.main.mediaServerType = previousMediaServerType;
    }
  });

  it('admits a later season once every preceding-season episode is watched', async () => {
    const settings = getSettings();
    const previousGateSetting = settings.main.tvSeasonWatchGateEnabled;
    const previousMediaServerType = settings.main.mediaServerType;
    settings.main.tvSeasonWatchGateEnabled = true;
    settings.main.mediaServerType = MediaServerType.PLEX;

    const requester = await createRequester('season-gate-watched@seerr.dev');
    requester.plexId = 12346;
    requester.plexToken = 'test-plex-token';
    await getRepository(User).save(requester);
    await getRepository(Media).save(
      new Media({
        mediaType: MediaType.TV,
        tmdbId: 77702,
        status: MediaStatus.UNKNOWN,
        status4k: MediaStatus.UNKNOWN,
        ratingKey: 'series-root',
      })
    );
    const watchStatus = mock.method(
      PlexAPI.prototype,
      'getAllLeavesMetadata',
      async () =>
        [
          { parentIndex: 1, index: 1, viewCount: 1 },
          { parentIndex: 1, index: 2, viewCount: 1 },
        ] as unknown as PlexMetadata[]
    );

    try {
      const created = await MediaRequest.request(
        {
          mediaId: 77702,
          mediaType: MediaType.TV,
          seasons: [2],
          is4k: false,
        },
        requester
      );

      assert.deepStrictEqual(
        created.seasons.map(({ seasonNumber }) => seasonNumber),
        [2]
      );
    } finally {
      watchStatus.mock.restore();
      settings.main.tvSeasonWatchGateEnabled = previousGateSetting;
      settings.main.mediaServerType = previousMediaServerType;
    }
  });

  it('keeps the user default on interactive requests while the media account is unlinked and excludes auto-requests', async () => {
    const settings = getSettings();
    const previousSonarr = settings.sonarr;
    settings.sonarr = [
      {
        id: 32,
        name: 'Episode Queue Sonarr',
        hostname: 'sonarr.local',
        port: 8989,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 6,
        activeProfileName: 'HD',
        activeLanguageProfileId: 1,
        activeDirectory: '/tv',
        tags: [],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        seriesType: 'standard',
        animeSeriesType: 'anime',
        enableSeasonFolders: true,
        monitorNewItems: 'all',
        overrideRule: [],
      },
    ];

    try {
      const requester = await createRequester(
        'episode-queue-default@seerr.dev',
        Permission.REQUEST | Permission.REQUEST_TV
      );
      requester.settings = new UserSettings({ user: requester });
      requester.settings.episodeQueueDefaultEpisodeCount = 3;
      requester.episodeQueueAccessStatus = 'approved';
      await getRepository(User).save(requester);

      const interactiveRequest = await MediaRequest.request(
        {
          mediaId: 77801,
          tvdbId: 177801,
          mediaType: MediaType.TV,
          is4k: false,
          seasons: [1],
          seasonRequests: [{ seasonNumber: 1, episodeNumbers: [1] }],
        },
        requester
      );
      assert.equal(interactiveRequest.watchAheadEpisodeCount, 3);
      assert.equal(interactiveRequest.watchAheadUsesUserDefault, true);

      const automaticRequest = await MediaRequest.request(
        {
          mediaId: 77802,
          tvdbId: 177802,
          mediaType: MediaType.TV,
          is4k: false,
          seasons: 'all',
        },
        requester,
        { isAutoRequest: true }
      );
      assert.equal(automaticRequest.isAutoRequest, true);
      assert.equal(automaticRequest.watchAheadEpisodeCount, 0);
      assert.equal(automaticRequest.watchAheadUsesUserDefault, true);
    } finally {
      settings.sonarr = previousSonarr;
    }
  });

  it('stages a full-series request to eligible seasons when partial requests are disabled', async () => {
    const settings = getSettings();
    const previousGateSetting = settings.main.tvSeasonWatchGateEnabled;
    const previousMediaServerType = settings.main.mediaServerType;
    const previousPartialRequestsSetting = settings.main.partialRequestsEnabled;
    settings.main.tvSeasonWatchGateEnabled = true;
    settings.main.mediaServerType = MediaServerType.PLEX;
    settings.main.partialRequestsEnabled = false;

    const requester = await createRequester('season-gate-staging@seerr.dev');
    requester.plexId = 12347;
    requester.plexToken = 'test-plex-token';
    await getRepository(User).save(requester);
    await getRepository(Media).save(
      new Media({
        mediaType: MediaType.TV,
        tmdbId: 77703,
        status: MediaStatus.UNKNOWN,
        status4k: MediaStatus.UNKNOWN,
        ratingKey: 'series-root',
      })
    );
    const watchStatus = mock.method(
      PlexAPI.prototype,
      'getAllLeavesMetadata',
      async () =>
        [
          { parentIndex: 1, index: 1, viewCount: 1 },
        ] as unknown as PlexMetadata[]
    );

    try {
      const created = await MediaRequest.request(
        {
          mediaId: 77703,
          mediaType: MediaType.TV,
          seasons: 'all',
          is4k: false,
        },
        requester
      );

      assert.deepStrictEqual(
        created.seasons.map(({ seasonNumber }) => seasonNumber),
        [1]
      );
    } finally {
      watchStatus.mock.restore();
      settings.main.tvSeasonWatchGateEnabled = previousGateSetting;
      settings.main.mediaServerType = previousMediaServerType;
      settings.main.partialRequestsEnabled = previousPartialRequestsSetting;
    }
  });

  it('keeps client-selected partial seasons disabled when watch-gate staging is enabled', async () => {
    const settings = getSettings();
    const previousGateSetting = settings.main.tvSeasonWatchGateEnabled;
    const previousPartialRequestsSetting = settings.main.partialRequestsEnabled;
    settings.main.tvSeasonWatchGateEnabled = true;
    settings.main.partialRequestsEnabled = false;

    try {
      const requester = await createRequester(
        'season-gate-partial-bypass@seerr.dev'
      );

      await assert.rejects(
        () =>
          MediaRequest.request(
            {
              mediaId: 77704,
              mediaType: MediaType.TV,
              seasons: [1],
              is4k: false,
            },
            requester
          ),
        RequestPermissionError
      );
      assert.strictEqual(await getRepository(MediaRequest).count(), 0);
    } finally {
      settings.main.tvSeasonWatchGateEnabled = previousGateSetting;
      settings.main.partialRequestsEnabled = previousPartialRequestsSetting;
    }
  });

  it('creates one media row for concurrent 4k and non-4k requests', async () => {
    const mediaRepository = getRepository(Media);
    const requestRepository = getRepository(MediaRequest);
    const requester = await seedRequester(5);
    const otherRequester = await createRequester(
      'second@seerr.dev',
      Permission.REQUEST_4K
    );

    const results = await Promise.allSettled(
      [
        [requester, false],
        [otherRequester, true],
      ].map(([user, is4k]) =>
        MediaRequest.request(
          { mediaId: 88888, mediaType: MediaType.MOVIE, is4k: is4k as boolean },
          user as User
        )
      )
    );

    assert.strictEqual(rejections(results).length, 1);
    assert.strictEqual(await requestRepository.count(), 1);
    assert.strictEqual(
      await mediaRepository.count({
        where: { tmdbId: 88888, mediaType: MediaType.MOVIE },
      }),
      1
    );
  });
});

describe('ChaptarrNG catalog book requests', () => {
  let originalReadarr: ReturnType<typeof getSettings>['readarr'];
  let restoreDialect = () => undefined as void;

  beforeEach(() => {
    const settings = getSettings();
    originalReadarr = settings.readarr;
    settings.readarr = [
      {
        id: 61,
        name: 'ChaptarrNG',
        overrideRule: [],
        tags: [],
        is4k: false,
        syncEnabled: false,
        preventSearch: false,
        tagRequests: false,
        externalUrl: '',
        hostname: 'chaptarr.test',
        port: 8789,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 1,
        activeProfileName: 'Any',
        activeDirectory: '/audiobooks',
        isDefault: true,
        serviceType: 'audiobook',
      },
    ];
    // The service's library ids were read through its Hardcover facade.
    const dialect = mock.method(
      ReadarrAPI,
      'getKnownLibraryIdDialect',
      () => 'hc' as const
    );
    restoreDialect = () => dialect.mock.restore();
  });

  afterEach(() => {
    restoreDialect();
    getSettings().readarr = originalReadarr;
  });

  it('persists the selected Chaptarr search title and author before approval', async () => {
    const service = getSettings().readarr[0];
    const selected = mapBookshelfBook(
      {
        foreignBookId: 'gr:185863',
        title: "Solve Your Child's Sleep Problems",
        author: {
          foreignAuthorId: 'gr:author-1',
          authorName: 'Richard Ferber',
        },
      },
      service.id,
      service
    );
    const requester = await createRequester(
      'catalog-fallback@seerr.dev',
      Permission.REQUEST_BOOK
    );
    const created = await MediaRequest.request(
      { mediaId: selected.id, mediaType: MediaType.BOOK, format: 'audiobook' },
      requester
    );
    const metadata = await getRepository(MediaSearchMetadata).findOneBy({
      mediaId: created.media.id,
    });
    assert.equal(metadata?.title, selected.title);
    assert.equal(metadata?.author, selected.author);
  });

  it('reuses the media row stored under the old bare catalog id', async () => {
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: 0,
        mediaType: MediaType.BOOK,
        status: MediaStatus.UNKNOWN,
      })
    );
    await getRepository(MediaIdentifier).save(
      new MediaIdentifier({
        media,
        provider: MediaIdentifierProvider.BOOKSHELF,
        value: makeBookshelfBookId(61, '459744'),
        canonical: true,
      })
    );
    const requester = await createRequester(
      'chaptarr-book-requester@seerr.dev',
      Permission.REQUEST_BOOK
    );

    const created = await MediaRequest.request(
      {
        mediaId: makeBookshelfBookId(61, 'hc:459744'),
        mediaType: MediaType.BOOK,
        format: 'audiobook',
      },
      requester
    );

    assert.equal(created.media.id, media.id);
    assert.equal(
      await getRepository(Media).count({
        where: { mediaType: MediaType.BOOK },
      }),
      1
    );
    const identifiers = await getRepository(MediaIdentifier).find({
      where: { media: { id: media.id } },
    });
    assert.deepEqual(
      identifiers
        .filter(
          (identifier) =>
            identifier.provider === MediaIdentifierProvider.BOOKSHELF
        )
        .map((identifier) => identifier.value)
        .sort(),
      [
        makeBookshelfBookId(61, '459744'),
        makeBookshelfBookId(61, 'hc:459744'),
      ].sort()
    );
  });

  it('keeps a Goodreads number from another dialect on its own row', async () => {
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: 0,
        mediaType: MediaType.BOOK,
        status: MediaStatus.UNKNOWN,
      })
    );
    await getRepository(MediaIdentifier).save(
      new MediaIdentifier({
        media,
        provider: MediaIdentifierProvider.BOOKSHELF,
        value: makeBookshelfBookId(61, '459744'),
        canonical: true,
      })
    );
    const requester = await createRequester(
      'chaptarr-gr-requester@seerr.dev',
      Permission.REQUEST_BOOK
    );

    const created = await MediaRequest.request(
      {
        mediaId: makeBookshelfBookId(61, 'gr:459744'),
        mediaType: MediaType.BOOK,
        format: 'audiobook',
      },
      requester
    );

    assert.notEqual(created.media.id, media.id);
  });
});

describe('experience profile request limits', () => {
  let previousExperience: ReturnType<typeof getSettings>['lumenExperience'];

  const useProfile = (
    configure: (features: ReturnType<typeof makeTemplateFeatures>) => void
  ) => {
    const features = makeTemplateFeatures('standard');
    configure(features);
    getSettings().lumenExperience = {
      profiles: [
        {
          id: 'limited',
          name: 'Limited',
          basedOn: 'standard',
          features,
          settings: { hidden: [], defaults: {} },
        },
      ],
      defaultProfileId: 'limited',
      assignments: {},
    };
  };

  const ratedMovie = (certification: string) =>
    mock.method(
      ExternalAPI.prototype as unknown as {
        get: (endpoint: string) => Promise<unknown>;
      },
      'get',
      async (endpoint: string) => ({
        id: Number(endpoint.replace(/^\/movie\//, '')),
        external_ids: {},
        videos: { results: [{ type: 'Trailer', key: 'trailer' }] },
        release_dates: {
          results: [
            {
              iso_3166_1: 'US',
              release_dates: [{ certification }],
            },
          ],
        },
      })
    );

  beforeEach(() => {
    previousExperience = getSettings().lumenExperience;
  });

  afterEach(() => {
    getSettings().lumenExperience = previousExperience;
  });

  it('refuses a blocked request type, accepts an allowed one, and never limits an admin', async () => {
    useProfile((features) => {
      features.requestTypes.tv = false;
    });
    const member = await createRequester('profile-types@seerr.dev');
    const admin = await createRequester(
      'profile-types-admin@seerr.dev',
      Permission.ADMIN
    );

    await assert.rejects(
      MediaRequest.request(
        { mediaId: 91001, mediaType: MediaType.TV, seasons: [1] },
        member
      ),
      (error: unknown) =>
        error instanceof RequestPermissionError &&
        /does not allow requesting TV shows/.test(error.message)
    );

    const movie = await MediaRequest.request(
      { mediaId: 91002, mediaType: MediaType.MOVIE, is4k: false },
      member
    );
    assert.equal(movie.media.tmdbId, 91002);

    const adminTv = await MediaRequest.request(
      { mediaId: 91003, mediaType: MediaType.TV, seasons: [1] },
      admin
    );
    assert.equal(adminTv.media.tmdbId, 91003);
  });

  it('refuses a title above the profile age rating for members only', async () => {
    useProfile((features) => {
      features.contentRating = { maxMovie: 'PG', maxTv: 'TV-PG' };
    });
    const member = await createRequester('profile-rating@seerr.dev');
    const admin = await createRequester(
      'profile-rating-admin@seerr.dev',
      Permission.ADMIN
    );

    const rRated = ratedMovie('R');
    try {
      await assert.rejects(
        MediaRequest.request(
          { mediaId: 91004, mediaType: MediaType.MOVIE, is4k: false },
          member
        ),
        RequestPermissionError
      );
      const adminMovie = await MediaRequest.request(
        { mediaId: 91005, mediaType: MediaType.MOVIE, is4k: false },
        admin
      );
      assert.equal(adminMovie.media.tmdbId, 91005);
    } finally {
      rRated.mock.restore();
    }

    const pgRated = ratedMovie('PG');
    try {
      const allowed = await MediaRequest.request(
        { mediaId: 91006, mediaType: MediaType.MOVIE, is4k: false },
        member
      );
      assert.equal(allowed.media.tmdbId, 91006);
    } finally {
      pgRated.mock.restore();
    }
  });
});
