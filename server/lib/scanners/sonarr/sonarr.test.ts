import type { SonarrSeries } from '@server/api/servarr/sonarr';
import SonarrAPI from '@server/api/servarr/sonarr';
import TheMovieDb from '@server/api/themoviedb';
import type {
  TmdbTvDetails,
  TmdbTvSeasonResult,
} from '@server/api/themoviedb/interfaces';
import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { getRepository } from '@server/datasource';
import EpisodeAvailability from '@server/entity/EpisodeAvailability';
import Media from '@server/entity/Media';
import MediaIdentifier, {
  MediaIdentifierProvider,
} from '@server/entity/MediaIdentifier';
import MediaIdentifierSeasonMapping from '@server/entity/MediaIdentifierSeasonMapping';
import MediaRequest from '@server/entity/MediaRequest';
import MediaServiceStatus from '@server/entity/MediaServiceStatus';
import Season from '@server/entity/Season';
import SeasonRequest from '@server/entity/SeasonRequest';
import { User } from '@server/entity/User';
import { syncSonarrEpisodeAvailability } from '@server/lib/episodeAvailability';
import notificationManager, { Notification } from '@server/lib/notifications';
import requestDispatchManager from '@server/lib/requestDispatch';
import { sonarrScanner } from '@server/lib/scanners/sonarr';
import type { SonarrSettings } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import { setupTestDb } from '@server/test/db';
import { runWithMockTimers } from '@server/test/runWithMockTimers';
import assert from 'node:assert/strict';
import { beforeEach, describe, it, mock } from 'node:test';

let getSeriesImpl: () => Promise<SonarrSeries[]> = async () => [];
Object.defineProperty(SonarrAPI.prototype, 'getSeries', {
  set() {},
  get() {
    return async () => getSeriesImpl();
  },
  configurable: true,
});

type TestSonarrEpisode = {
  id: number;
  seriesId: number;
  seasonNumber: number;
  episodeNumber: number;
  episodeFileId: number;
  hasFile: boolean;
  fileResolution?: string;
};
let getEpisodesImpl: (
  seriesId: number,
  includeEpisodeFile?: boolean
) => Promise<TestSonarrEpisode[]> = async (seriesId) => {
  const series = (await getSeriesImpl()).find((item) => item.id === seriesId);
  return (series?.seasons ?? []).flatMap((season) => {
    const fileCount = season.statistics?.episodeFileCount ?? 0;
    return Array.from({ length: fileCount }, (_, index) => ({
      id: index + 1,
      seriesId,
      seasonNumber: season.seasonNumber,
      episodeNumber: index + 1,
      episodeFileId: index + 1,
      hasFile: true,
      fileResolution: '1920x1080',
    }));
  });
};
Object.defineProperty(SonarrAPI.prototype, 'getEpisodes', {
  set() {},
  get() {
    return async (seriesId: number, includeEpisodeFile?: boolean) =>
      getEpisodesImpl(seriesId, includeEpisodeFile);
  },
  configurable: true,
});

let getLibrarySeriesByTvdbIdImpl: (
  tvdbId: number
) => Promise<SonarrSeries[]> = async () => [];
Object.defineProperty(SonarrAPI.prototype, 'getLibrarySeriesByTvdbId', {
  set() {},
  get() {
    return async (tvdbId: number) => getLibrarySeriesByTvdbIdImpl(tvdbId);
  },
  configurable: true,
});

function fakeTmdbShow(
  tmdbId: number,
  seasons: TmdbTvSeasonResult[] = [
    {
      id: 1,
      air_date: '2024-01-01',
      episode_count: 10,
      name: 'Season 1',
      overview: '',
      season_number: 1,
    },
  ]
): TmdbTvDetails {
  return {
    id: tmdbId,
    content_ratings: { results: [] },
    created_by: [],
    episode_run_time: [],
    first_air_date: '2024-01-01',
    genres: [],
    homepage: '',
    in_production: false,
    languages: ['en'],
    last_air_date: '2024-01-01',
    name: 'Test Show',
    networks: [],
    number_of_episodes: 10,
    number_of_seasons: 1,
    origin_country: ['US'],
    original_language: 'en',
    original_name: 'Test Show',
    overview: '',
    popularity: 0,
    production_companies: [],
    production_countries: [],
    spoken_languages: [],
    seasons,
    status: 'Ended',
    type: 'Scripted',
    vote_average: 0,
    vote_count: 0,
    aggregate_credits: { cast: [] },
    credits: { crew: [] },
    external_ids: {},
    keywords: { results: [] },
    videos: { results: [] },
  };
}

let getShowByTvdbIdImpl: (args: {
  tvdbId: number;
  language?: string;
}) => Promise<TmdbTvDetails> = async () => fakeTmdbShow(1);

TheMovieDb.prototype.getShowByTvdbId = async function (args) {
  return getShowByTvdbIdImpl(args);
};

TheMovieDb.prototype.getShowByTvdbIdForScan = async function (args) {
  return getShowByTvdbIdImpl(args);
};

let getTvShowImpl: (args: {
  tvId: number;
  language?: string;
}) => Promise<TmdbTvDetails> = async () => fakeTmdbShow(1);

Object.defineProperty(TheMovieDb.prototype, 'getTvShow', {
  set() {},
  get() {
    return async (args: { tvId: number; language?: string }) =>
      getTvShowImpl(args);
  },
  configurable: true,
});

Object.defineProperty(TheMovieDb.prototype, 'getTvShowForScan', {
  set() {},
  get() {
    return async (args: { tvId: number; language?: string }) =>
      getTvShowImpl(args);
  },
  configurable: true,
});

// both are assigned in the constructor, so the prototype stubs miss the instance
// sonarrScanner built when it was first imported
for (const method of ['getTvShow', 'getTvShowForScan'] as const) {
  Object.defineProperty(sonarrScanner.tmdb, method, {
    value: async (args: { tvId: number; language?: string }) =>
      getTvShowImpl(args),
    configurable: true,
  });
}

mock.method(MediaRequest, 'sendNotification', async () => undefined);
// Requests created directly via the repository in these tests should not
// trigger the real, durably-retried request dispatch pipeline; that
// pipeline has its own dedicated test suite.
mock.method(requestDispatchManager, 'enqueue', async () => undefined);

setupTestDb();

function fakeSonarrSeries(overrides: Partial<SonarrSeries> = {}): SonarrSeries {
  return {
    tvdbId: 100,
    id: 1,
    title: 'Test Show',
    titleSlug: 'test-show',
    monitored: true,
    seasons: [
      {
        seasonNumber: 1,
        monitored: true,
        statistics: {
          episodeFileCount: 10,
          totalEpisodeCount: 10,
          episodeCount: 10,
          percentOfEpisodes: 100,
          sizeOnDisk: 0,
          previousAiring: undefined,
        },
      },
    ],
    ...overrides,
  } as SonarrSeries;
}

function configureSonarr(overrides: Partial<SonarrSettings>[] = [{}]): void {
  const settings = getSettings();
  settings.sonarr = overrides.map((o, i) => ({
    id: i,
    name: `Sonarr ${i}`,
    hostname: 'localhost',
    port: 8989,
    apiKey: 'test-key',
    baseUrl: '',
    useSsl: false,
    activeProfileId: 1,
    activeDirectory: '/tv',
    activeLanguageProfileId: 1,
    activeAnimeProfileId: undefined,
    activeAnimeDirectory: '',
    activeAnimeLanguageProfileId: undefined,
    animeTags: [],
    is4k: false,
    enableSeasonFolders: true,
    tags: [],
    isDefault: i === 0,
    syncEnabled: true,
    preventSearch: false,
    externalUrl: '',
    ...o,
  })) as SonarrSettings[];
  settings.radarr = [];
}

describe('Sonarr Scanner', () => {
  it('clears the scanned episode source when a series becomes explicitly tag-excluded', async () => {
    configureSonarr([{ id: 0, syncExcludedTags: [11] }]);
    getSettings().main.trackEpisodeAvailability = true;
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: 890999,
        tvdbId: 100,
        mediaType: MediaType.TV,
        status: MediaStatus.AVAILABLE,
      })
    );
    const season = await getRepository(Season).save(
      new Season({
        media: Promise.resolve(media),
        seasonNumber: 1,
        status: MediaStatus.AVAILABLE,
      })
    );
    await syncSonarrEpisodeAvailability(0, 1, [
      { seasonId: season.id, episodes: [{ episodeNumber: 1, is4k: false }] },
    ]);
    assert.equal(await getRepository(EpisodeAvailability).count(), 1);
    getSeriesImpl = async () => [fakeSonarrSeries({ tags: [11] })];
    try {
      await runWithMockTimers(() => sonarrScanner.run());
    } finally {
      getSettings().main.trackEpisodeAvailability = false;
    }
    assert.equal(await getRepository(EpisodeAvailability).count(), 0);
    assert.ok(await getRepository(Media).findOneBy({ id: media.id }));
  });

  beforeEach(() => {
    getSeriesImpl = async () => [];
    getEpisodesImpl = async (seriesId) => {
      const series = (await getSeriesImpl()).find(
        (item) => item.id === seriesId
      );
      return (series?.seasons ?? []).flatMap((season) => {
        const fileCount = season.statistics?.episodeFileCount ?? 0;
        return Array.from({ length: fileCount }, (_, index) => ({
          id: index + 1,
          seriesId,
          seasonNumber: season.seasonNumber,
          episodeNumber: index + 1,
          episodeFileId: index + 1,
          hasFile: true,
          fileResolution: '1920x1080',
        }));
      });
    };
    getLibrarySeriesByTvdbIdImpl = async () => [];
    getShowByTvdbIdImpl = async () => fakeTmdbShow(1);
    getTvShowImpl = async () => fakeTmdbShow(1);
  });

  it('scans an enabled endpoint even when its first alias has sync disabled', async () => {
    configureSonarr([{ syncEnabled: false }, { syncEnabled: true }]);
    let reads = 0;
    getSeriesImpl = async () => {
      reads++;
      return [];
    };
    await runWithMockTimers(() => sonarrScanner.run());
    assert.equal(reads, 1);
  });

  it('detects mixed HD and 4K episode files in a single Sonarr library', async () => {
    const tmdbId = 890201;
    const seriesId = 890202;
    configureSonarr([{ syncEnabled: true }]);
    getShowByTvdbIdImpl = async () =>
      fakeTmdbShow(tmdbId, [
        {
          id: 1,
          air_date: '2024-01-01',
          episode_count: 2,
          name: 'Season 1',
          overview: '',
          season_number: 1,
        },
      ]);
    getSeriesImpl = async () => [
      fakeSonarrSeries({
        id: seriesId,
        tvdbId: 890203,
        seasons: [
          {
            seasonNumber: 1,
            monitored: true,
            statistics: {
              episodeFileCount: 2,
              totalEpisodeCount: 2,
              episodeCount: 2,
              percentOfEpisodes: 100,
              sizeOnDisk: 0,
            },
          },
        ],
      }),
    ];
    getEpisodesImpl = async (requestedSeriesId, includeEpisodeFile) => {
      assert.strictEqual(requestedSeriesId, seriesId);
      assert.strictEqual(includeEpisodeFile, true);
      return [
        {
          id: 1,
          seriesId,
          seasonNumber: 1,
          episodeNumber: 1,
          episodeFileId: 1,
          hasFile: true,
          fileResolution: '1920x1080',
        },
        {
          id: 2,
          seriesId,
          seasonNumber: 1,
          episodeNumber: 2,
          episodeFileId: 2,
          hasFile: true,
          fileResolution: '3840x2160',
        },
      ];
    };

    await runWithMockTimers(() => sonarrScanner.run());

    const media = await getRepository(Media).findOneByOrFail({
      tmdbId,
      mediaType: MediaType.TV,
    });
    const season = await getRepository(Season).findOneByOrFail({
      media: { id: media.id },
      seasonNumber: 1,
    });
    assert.strictEqual(media.status, MediaStatus.PARTIALLY_AVAILABLE);
    assert.strictEqual(media.status4k, MediaStatus.PARTIALLY_AVAILABLE);
    assert.strictEqual(season.status, MediaStatus.PARTIALLY_AVAILABLE);
    assert.strictEqual(season.status4k, MediaStatus.PARTIALLY_AVAILABLE);
  });

  describe('per-instance availability', () => {
    it('persists anime identifiers from Sonarr on the matched TV media', async () => {
      const tvdbId = 1053;
      configureSonarr([{ syncEnabled: true, id: 42 }]);
      getShowByTvdbIdImpl = async () => fakeTmdbShow(tvdbId);
      getSeriesImpl = async () => [
        fakeSonarrSeries({
          tvdbId,
          seriesType: 'anime',
          malIds: [1234],
          aniListIds: [4321],
        }),
      ];

      await runWithMockTimers(() => sonarrScanner.run());

      const media = await getRepository(Media).findOneByOrFail({
        tmdbId: tvdbId,
        mediaType: MediaType.TV,
      });
      const identifiers = await getRepository(MediaIdentifier).find({
        where: [
          { media: { id: media.id }, provider: MediaIdentifierProvider.MAL },
          {
            media: { id: media.id },
            provider: MediaIdentifierProvider.ANILIST,
          },
        ],
      });

      assert.deepStrictEqual(
        identifiers
          .map(({ provider, value }) => [provider, value])
          .sort(([left], [right]) => String(left).localeCompare(String(right))),
        [
          [MediaIdentifierProvider.ANILIST, '4321'],
          [MediaIdentifierProvider.MAL, '1234'],
        ]
      );
    });

    it('records partial and per-season availability for the exact Sonarr instance', async () => {
      const firstSeason = fakeTmdbShow(1052).seasons[0];
      getShowByTvdbIdImpl = async () =>
        fakeTmdbShow(1052, [
          firstSeason,
          {
            ...firstSeason,
            id: 2,
            name: 'Season 2',
            season_number: 2,
            episode_count: 8,
          },
        ]);
      getSeriesImpl = async () => [fakeSonarrSeries()];
      configureSonarr([{ id: 42, name: 'Sonarr Archive', isDefault: false }]);

      await runWithMockTimers(() => sonarrScanner.run());

      const media = await getRepository(Media).findOneByOrFail({
        tmdbId: 1052,
        mediaType: MediaType.TV,
      });
      const status = await getRepository(MediaServiceStatus).findOneByOrFail({
        mediaId: media.id,
        serviceType: 'sonarr',
        serverId: 42,
        format: 'standard',
      });

      assert.strictEqual(status.status, MediaStatus.PARTIALLY_AVAILABLE);
      assert.deepStrictEqual(status.seasonStatuses, {
        1: MediaStatus.AVAILABLE,
        2: MediaStatus.UNKNOWN,
      });
    });
  });

  it('uses the mapped TVDB alias for the right Media row while retaining canonical seasons', async () => {
    const mediaRepository = getRepository(Media);
    const mappedMedia = await mediaRepository.save(
      new Media({
        tmdbId: 3001,
        tvdbId: 550,
        mediaType: MediaType.TV,
        status: MediaStatus.PROCESSING,
        status4k: MediaStatus.UNKNOWN,
        seasons: [
          new Season({
            seasonNumber: 1,
            status: MediaStatus.PROCESSING,
            status4k: MediaStatus.UNKNOWN,
          }),
        ],
      })
    );
    const canonicalMedia = await mediaRepository.save(
      new Media({
        tmdbId: 3002,
        tvdbId: 999,
        mediaType: MediaType.TV,
        status: MediaStatus.PROCESSING,
        status4k: MediaStatus.UNKNOWN,
        seasons: [
          new Season({
            seasonNumber: 1,
            status: MediaStatus.PROCESSING,
            status4k: MediaStatus.UNKNOWN,
          }),
        ],
      })
    );
    const identifier = await getRepository(MediaIdentifier).save(
      new MediaIdentifier({
        media: mappedMedia,
        provider: MediaIdentifierProvider.TVDB,
        value: '999',
        canonical: false,
      })
    );
    await getRepository(MediaIdentifierSeasonMapping).save([
      new MediaIdentifierSeasonMapping({
        mediaIdentifier: identifier,
        sonarrServerId: 1,
        is4k: false,
        seasonNumber: 1,
        externalSeasonNumber: 3,
      }),
      new MediaIdentifierSeasonMapping({
        mediaIdentifier: identifier,
        sonarrServerId: 0,
        is4k: true,
        seasonNumber: 1,
        externalSeasonNumber: 4,
      }),
      new MediaIdentifierSeasonMapping({
        mediaIdentifier: identifier,
        sonarrServerId: 0,
        is4k: false,
        seasonNumber: 1,
        externalSeasonNumber: 2,
      }),
    ]);

    configureSonarr([{ syncEnabled: true, id: 0 }]);
    getSeriesImpl = async () => [
      fakeSonarrSeries({
        tvdbId: 999,
        seasons: [
          {
            seasonNumber: 2,
            monitored: true,
            statistics: {
              episodeFileCount: 10,
              totalEpisodeCount: 10,
              episodeCount: 10,
              percentOfEpisodes: 100,
              sizeOnDisk: 1,
              previousAiring: undefined,
            },
          },
        ],
      }),
    ];
    getTvShowImpl = async ({ tvId }) =>
      fakeTmdbShow(tvId, [
        {
          id: 1,
          air_date: '2024-01-01',
          episode_count: 10,
          name: 'Season 1',
          overview: '',
          season_number: 1,
        },
      ]);

    await runWithMockTimers(() => sonarrScanner.run());

    const updatedMapped = await mediaRepository.findOneOrFail({
      where: { id: mappedMedia.id },
      relations: { seasons: true },
    });
    const updatedCanonical = await mediaRepository.findOneOrFail({
      where: { id: canonicalMedia.id },
      relations: { seasons: true },
    });
    assert.strictEqual(updatedMapped.seasons[0].status, MediaStatus.AVAILABLE);
    assert.strictEqual(updatedCanonical.seasons[0].status, MediaStatus.UNKNOWN);
  });

  describe('deferred season status reconciliation', () => {
    it('keeps a season processing when another same-quality server still monitors it', async () => {
      const mediaRepository = getRepository(Media);
      await mediaRepository.save(
        new Media({
          tmdbId: 1100,
          tvdbId: 600,
          mediaType: MediaType.TV,
          status: MediaStatus.PROCESSING,
          serviceId: 0,
          externalServiceId: 100,
          seasons: [
            new Season({
              seasonNumber: 1,
              status: MediaStatus.PROCESSING,
              status4k: MediaStatus.UNKNOWN,
            }),
          ],
        })
      );

      configureSonarr([
        { syncEnabled: true, id: 0, hostname: 'server-a' },
        { syncEnabled: true, id: 1, hostname: 'server-b' },
      ]);
      let serverIndex = 0;
      getSeriesImpl = async () => {
        const currentServerIndex = serverIndex++;
        return [
          fakeSonarrSeries({
            tvdbId: 600,
            id: 100 + currentServerIndex,
            seasons: [
              {
                seasonNumber: 1,
                monitored: currentServerIndex === 0,
                statistics: {
                  episodeFileCount: 0,
                  totalEpisodeCount: 10,
                  episodeCount: 10,
                  percentOfEpisodes: 0,
                  sizeOnDisk: 0,
                  previousAiring: undefined,
                },
              },
            ],
          }),
        ];
      };

      await runWithMockTimers(() => sonarrScanner.run());

      const updated = await mediaRepository.findOneOrFail({
        where: { tmdbId: 1100 },
        relations: { seasons: true },
      });
      assert.strictEqual(updated.status, MediaStatus.PROCESSING);
      assert.strictEqual(updated.seasons[0].status, MediaStatus.PROCESSING);
      assert.strictEqual(updated.serviceId, 0);
      assert.strictEqual(updated.externalServiceId, 100);
    });

    it('declines an abandoned season selection while preserving delivered and active seasons', async () => {
      const mediaRepository = getRepository(Media);
      const requestRepository = getRepository(MediaRequest);
      const userRepository = getRepository(User);
      const requestedBy = await userRepository.findOneOrFail({
        where: { id: 1 },
      });
      const media = await mediaRepository.save(
        new Media({
          tmdbId: 1101,
          tvdbId: 601,
          mediaType: MediaType.TV,
          status: MediaStatus.PARTIALLY_AVAILABLE,
          seasons: [
            new Season({
              seasonNumber: 1,
              status: MediaStatus.AVAILABLE,
              status4k: MediaStatus.UNKNOWN,
            }),
            new Season({
              seasonNumber: 2,
              status: MediaStatus.PROCESSING,
              status4k: MediaStatus.UNKNOWN,
            }),
            new Season({
              seasonNumber: 3,
              status: MediaStatus.PROCESSING,
              status4k: MediaStatus.UNKNOWN,
            }),
          ],
        })
      );
      const request = await requestRepository.save(
        new MediaRequest({
          type: MediaType.TV,
          status: MediaRequestStatus.APPROVED,
          media,
          requestedBy,
          is4k: false,
          seasons: [
            new SeasonRequest({
              seasonNumber: 1,
              status: MediaRequestStatus.COMPLETED,
            }),
            new SeasonRequest({
              seasonNumber: 2,
              status: MediaRequestStatus.APPROVED,
            }),
            new SeasonRequest({
              seasonNumber: 3,
              status: MediaRequestStatus.APPROVED,
            }),
          ],
        })
      );

      configureSonarr([{ syncEnabled: true, id: 0 }]);
      getShowByTvdbIdImpl = async () =>
        fakeTmdbShow(
          1101,
          [1, 2, 3].map((seasonNumber) => ({
            id: seasonNumber,
            air_date: '2024-01-01',
            episode_count: 10,
            name: `Season ${seasonNumber}`,
            overview: '',
            season_number: seasonNumber,
          }))
        );
      getTvShowImpl = async () =>
        fakeTmdbShow(
          1101,
          [1, 2, 3].map((seasonNumber) => ({
            id: seasonNumber,
            air_date: '2024-01-01',
            episode_count: 10,
            name: `Season ${seasonNumber}`,
            overview: '',
            season_number: seasonNumber,
          }))
        );
      getSeriesImpl = async () => [
        fakeSonarrSeries({
          tvdbId: 601,
          seasons: [
            {
              seasonNumber: 1,
              monitored: true,
              statistics: {
                episodeFileCount: 10,
                totalEpisodeCount: 10,
                episodeCount: 10,
                percentOfEpisodes: 100,
                sizeOnDisk: 0,
                previousAiring: undefined,
              },
            },
            {
              seasonNumber: 2,
              monitored: false,
              statistics: {
                episodeFileCount: 0,
                totalEpisodeCount: 10,
                episodeCount: 10,
                percentOfEpisodes: 0,
                sizeOnDisk: 0,
                previousAiring: undefined,
              },
            },
            {
              seasonNumber: 3,
              monitored: true,
              statistics: {
                episodeFileCount: 0,
                totalEpisodeCount: 10,
                episodeCount: 10,
                percentOfEpisodes: 0,
                sizeOnDisk: 0,
                previousAiring: undefined,
              },
            },
          ],
        }),
      ];

      await runWithMockTimers(() => sonarrScanner.run());

      const updatedMedia = await mediaRepository.findOneOrFail({
        where: { tmdbId: 1101 },
        relations: { seasons: true },
      });
      const updatedRequest = await requestRepository.findOneOrFail({
        where: { id: request.id },
        relations: { seasons: true },
      });
      const requestSeasons = new Map(
        updatedRequest.seasons.map((season) => [season.seasonNumber, season])
      );

      assert.strictEqual(updatedMedia.status, MediaStatus.PARTIALLY_AVAILABLE);
      assert.strictEqual(
        updatedMedia.seasons.find((season) => season.seasonNumber === 2)
          ?.status,
        MediaStatus.UNKNOWN
      );
      assert.strictEqual(
        requestSeasons.get(1)?.status,
        MediaRequestStatus.COMPLETED
      );
      assert.strictEqual(
        requestSeasons.get(2)?.status,
        MediaRequestStatus.DECLINED
      );
      assert.strictEqual(
        requestSeasons.get(3)?.status,
        MediaRequestStatus.APPROVED
      );
      assert.strictEqual(updatedRequest.status, MediaRequestStatus.APPROVED);
    });

    it('releases an approved season request when an unmonitored season is already UNKNOWN', async () => {
      const mediaRepository = getRepository(Media);
      const requestRepository = getRepository(MediaRequest);
      const userRepository = getRepository(User);
      const requestedBy = await userRepository.findOneOrFail({
        where: { id: 1 },
      });
      const media = await mediaRepository.save(
        new Media({
          tmdbId: 1104,
          tvdbId: 603,
          mediaType: MediaType.TV,
          status: MediaStatus.UNKNOWN,
          seasons: [
            new Season({
              seasonNumber: 1,
              status: MediaStatus.UNKNOWN,
              status4k: MediaStatus.UNKNOWN,
            }),
          ],
        })
      );
      const request = await requestRepository.save(
        new MediaRequest({
          type: MediaType.TV,
          status: MediaRequestStatus.APPROVED,
          media,
          requestedBy,
          is4k: false,
          seasons: [
            new SeasonRequest({
              seasonNumber: 1,
              status: MediaRequestStatus.APPROVED,
            }),
          ],
        })
      );

      configureSonarr([{ syncEnabled: true, id: 0 }]);
      getTvShowImpl = async () =>
        fakeTmdbShow(1104, [
          {
            id: 1,
            air_date: '2024-01-01',
            episode_count: 10,
            name: 'Season 1',
            overview: '',
            season_number: 1,
          },
        ]);
      getSeriesImpl = async () => [
        fakeSonarrSeries({
          tvdbId: 603,
          seasons: [
            {
              seasonNumber: 1,
              monitored: false,
              statistics: {
                episodeFileCount: 0,
                totalEpisodeCount: 10,
                episodeCount: 10,
                percentOfEpisodes: 0,
                sizeOnDisk: 0,
                previousAiring: undefined,
              },
            },
          ],
        }),
      ];

      await runWithMockTimers(() => sonarrScanner.run());

      const updatedMedia = await mediaRepository.findOneOrFail({
        where: { tmdbId: 1104 },
        relations: { seasons: true },
      });
      const updatedRequest = await requestRepository.findOneOrFail({
        where: { id: request.id },
        relations: { seasons: true },
      });
      assert.strictEqual(updatedMedia.status, MediaStatus.UNKNOWN);
      assert.strictEqual(updatedMedia.seasons[0].status, MediaStatus.UNKNOWN);
      assert.strictEqual(
        updatedRequest.seasons[0].status,
        MediaRequestStatus.DECLINED
      );
      assert.strictEqual(updatedRequest.status, MediaRequestStatus.DECLINED);
    });

    it('does not settle a season after another same-quality server fails to process it', async () => {
      const mediaRepository = getRepository(Media);
      await mediaRepository.save(
        new Media({
          tmdbId: 1102,
          tvdbId: 602,
          mediaType: MediaType.TV,
          status: MediaStatus.PROCESSING,
          seasons: [
            new Season({
              seasonNumber: 1,
              status: MediaStatus.PROCESSING,
              status4k: MediaStatus.UNKNOWN,
            }),
          ],
        })
      );

      configureSonarr([
        { syncEnabled: true, id: 0, hostname: 'server-a' },
        { syncEnabled: true, id: 1, hostname: 'server-b' },
      ]);
      let serverIndex = 0;
      getSeriesImpl = async () => {
        serverIndex++;
        return [
          fakeSonarrSeries({
            tvdbId: 602,
            seasons: [
              {
                seasonNumber: 1,
                monitored: false,
                statistics: {
                  episodeFileCount: 0,
                  totalEpisodeCount: 10,
                  episodeCount: 10,
                  percentOfEpisodes: 0,
                  sizeOnDisk: 0,
                  previousAiring: undefined,
                },
              },
            ],
          }),
        ];
      };
      getTvShowImpl = async () => {
        if (serverIndex > 1) throw new Error('metadata unavailable');
        return fakeTmdbShow(1102);
      };

      await runWithMockTimers(() => sonarrScanner.run());

      const updated = await mediaRepository.findOneOrFail({
        where: { tmdbId: 1102 },
        relations: { seasons: true },
      });
      assert.strictEqual(updated.status, MediaStatus.PROCESSING);
      assert.strictEqual(updated.seasons[0].status, MediaStatus.PROCESSING);
    });
  });

  describe('orphaned show cleanup', () => {
    it('settles abandoned requests without sending stale status notifications', async (t) => {
      const mediaRepository = getRepository(Media);
      const requestRepository = getRepository(MediaRequest);
      const userRepository = getRepository(User);
      const requestedBy = await userRepository.findOneOrFail({
        where: { id: 1 },
      });
      const media = await mediaRepository.save(
        new Media({
          tmdbId: 1201,
          tvdbId: 701,
          mediaType: MediaType.TV,
          status: MediaStatus.PARTIALLY_AVAILABLE,
          seasons: [
            new Season({
              seasonNumber: 1,
              status: MediaStatus.AVAILABLE,
              status4k: MediaStatus.UNKNOWN,
            }),
            new Season({
              seasonNumber: 2,
              status: MediaStatus.UNKNOWN,
              status4k: MediaStatus.UNKNOWN,
            }),
          ],
        })
      );
      const request = await requestRepository.save(
        new MediaRequest({
          type: MediaType.TV,
          status: MediaRequestStatus.APPROVED,
          media,
          requestedBy,
          is4k: false,
          seasons: [
            new SeasonRequest({
              seasonNumber: 1,
              status: MediaRequestStatus.COMPLETED,
            }),
            new SeasonRequest({
              seasonNumber: 2,
              status: MediaRequestStatus.APPROVED,
            }),
          ],
        })
      );

      configureSonarr([{ syncEnabled: true, id: 0 }]);
      getSeriesImpl = async () => [fakeSonarrSeries({ tvdbId: 900 })];
      getShowByTvdbIdImpl = async () => fakeTmdbShow(9900);
      getTvShowImpl = async ({ tvId }) =>
        tvId === 1201
          ? fakeTmdbShow(
              1201,
              [1, 2].map((seasonNumber) => ({
                id: seasonNumber,
                air_date: '2024-01-01',
                episode_count: 10,
                name: `Season ${seasonNumber}`,
                overview: '',
                season_number: seasonNumber,
              }))
            )
          : fakeTmdbShow(tvId);

      const notifications: Notification[] = [];
      const notificationMock = mock.method(
        notificationManager,
        'sendNotificationIntent',
        async (type: Notification) => {
          notifications.push(type);
        }
      );
      t.after(() => notificationMock.mock.restore());

      await runWithMockTimers(() => sonarrScanner.run());

      const updatedMedia = await mediaRepository.findOneOrFail({
        where: { id: media.id },
        relations: { seasons: true },
      });
      const updatedRequest = await requestRepository.findOneOrFail({
        where: { id: request.id },
        relations: { seasons: true },
      });

      assert.strictEqual(updatedMedia.status, MediaStatus.PARTIALLY_AVAILABLE);
      assert.strictEqual(
        updatedMedia.seasons.find((season) => season.seasonNumber === 2)
          ?.status,
        MediaStatus.UNKNOWN
      );
      assert.strictEqual(
        updatedRequest.seasons.find((season) => season.seasonNumber === 1)
          ?.status,
        MediaRequestStatus.COMPLETED
      );
      assert.strictEqual(
        updatedRequest.seasons.find((season) => season.seasonNumber === 2)
          ?.status,
        MediaRequestStatus.DECLINED
      );
      assert.strictEqual(updatedRequest.status, MediaRequestStatus.COMPLETED);
      assert.ok(
        !notifications.some(
          (type) =>
            type === Notification.MEDIA_AVAILABLE ||
            type === Notification.MEDIA_DECLINED
        )
      );
    });

    it('settles deleted standard and 4K requests independently', async () => {
      const mediaRepository = getRepository(Media);
      const requestRepository = getRepository(MediaRequest);
      const userRepository = getRepository(User);
      const requestedBy = await userRepository.findOneOrFail({
        where: { id: 1 },
      });
      const media = await mediaRepository.save(
        new Media({
          tmdbId: 1202,
          tvdbId: 702,
          mediaType: MediaType.TV,
          status: MediaStatus.DELETED,
          status4k: MediaStatus.DELETED,
          seasons: [
            new Season({
              seasonNumber: 1,
              status: MediaStatus.PROCESSING,
              status4k: MediaStatus.PROCESSING,
            }),
          ],
        })
      );
      const standardRequest = await requestRepository.save(
        new MediaRequest({
          type: MediaType.TV,
          status: MediaRequestStatus.APPROVED,
          media,
          requestedBy,
          is4k: false,
          seasons: [
            new SeasonRequest({
              seasonNumber: 1,
              status: MediaRequestStatus.APPROVED,
            }),
          ],
        })
      );
      const fourKRequest = await requestRepository.save(
        new MediaRequest({
          type: MediaType.TV,
          status: MediaRequestStatus.APPROVED,
          media,
          requestedBy,
          is4k: true,
          seasons: [
            new SeasonRequest({
              seasonNumber: 1,
              status: MediaRequestStatus.APPROVED,
            }),
          ],
        })
      );
      await mediaRepository.update(media.id, {
        status: MediaStatus.DELETED,
        status4k: MediaStatus.DELETED,
      });
      const beforeScan = await mediaRepository.findOneOrFail({
        where: { id: media.id },
      });
      assert.strictEqual(beforeScan.status, MediaStatus.DELETED);
      assert.strictEqual(beforeScan.status4k, MediaStatus.DELETED);

      configureSonarr([
        {
          syncEnabled: true,
          id: 0,
          is4k: false,
          hostname: 'server-standard',
        },
        { syncEnabled: true, id: 1, is4k: true, hostname: 'server-4k' },
      ]);
      getSeriesImpl = async () => [fakeSonarrSeries({ tvdbId: 900 })];
      getShowByTvdbIdImpl = async () => fakeTmdbShow(9900);
      getTvShowImpl = async ({ tvId }) => fakeTmdbShow(tvId);

      await runWithMockTimers(() => sonarrScanner.run());

      const updatedMedia = await mediaRepository.findOneOrFail({
        where: { id: media.id },
        relations: { seasons: true },
      });
      const updatedStandardRequest = await requestRepository.findOneOrFail({
        where: { id: standardRequest.id },
        relations: { seasons: true },
      });
      const updated4kRequest = await requestRepository.findOneOrFail({
        where: { id: fourKRequest.id },
        relations: { seasons: true },
      });

      assert.strictEqual(updatedMedia.status, MediaStatus.DELETED);
      assert.strictEqual(updatedMedia.status4k, MediaStatus.DELETED);
      assert.strictEqual(updatedMedia.seasons[0].status, MediaStatus.UNKNOWN);
      assert.strictEqual(updatedMedia.seasons[0].status4k, MediaStatus.UNKNOWN);
      assert.strictEqual(
        updatedStandardRequest.seasons[0].status,
        MediaRequestStatus.DECLINED
      );
      assert.strictEqual(
        updated4kRequest.seasons[0].status,
        MediaRequestStatus.DECLINED
      );
      assert.strictEqual(
        updatedStandardRequest.status,
        MediaRequestStatus.DECLINED
      );
      assert.strictEqual(updated4kRequest.status, MediaRequestStatus.DECLINED);
    });

    it('leaves orphaned state unchanged when season metadata cannot be loaded', async () => {
      const mediaRepository = getRepository(Media);
      const requestRepository = getRepository(MediaRequest);
      const userRepository = getRepository(User);
      const requestedBy = await userRepository.findOneOrFail({
        where: { id: 1 },
      });
      const media = await mediaRepository.save(
        new Media({
          tmdbId: 1203,
          tvdbId: 703,
          mediaType: MediaType.TV,
          status: MediaStatus.PARTIALLY_AVAILABLE,
          seasons: [
            new Season({
              seasonNumber: 1,
              status: MediaStatus.UNKNOWN,
              status4k: MediaStatus.UNKNOWN,
            }),
          ],
        })
      );
      const request = await requestRepository.save(
        new MediaRequest({
          type: MediaType.TV,
          status: MediaRequestStatus.APPROVED,
          media,
          requestedBy,
          is4k: false,
          seasons: [
            new SeasonRequest({
              seasonNumber: 1,
              status: MediaRequestStatus.APPROVED,
            }),
          ],
        })
      );

      configureSonarr([{ syncEnabled: true, id: 0 }]);
      getSeriesImpl = async () => [fakeSonarrSeries({ tvdbId: 900 })];
      getShowByTvdbIdImpl = async () => fakeTmdbShow(9900);
      getTvShowImpl = async ({ tvId }) => {
        if (tvId === 1203) throw new Error('metadata unavailable');
        return fakeTmdbShow(tvId);
      };

      await runWithMockTimers(() => sonarrScanner.run());

      const updatedMedia = await mediaRepository.findOneOrFail({
        where: { id: media.id },
        relations: { seasons: true },
      });
      const updatedRequest = await requestRepository.findOneOrFail({
        where: { id: request.id },
        relations: { seasons: true },
      });

      assert.strictEqual(updatedMedia.status, MediaStatus.PARTIALLY_AVAILABLE);
      assert.strictEqual(updatedMedia.seasons[0].status, MediaStatus.UNKNOWN);
      assert.strictEqual(
        updatedRequest.seasons[0].status,
        MediaRequestStatus.APPROVED
      );
      assert.strictEqual(updatedRequest.status, MediaRequestStatus.APPROVED);
    });

    it('skips orphan cleanup after a series lookup fails for the profile', async () => {
      const mediaRepository = getRepository(Media);
      const media = await mediaRepository.save(
        new Media({
          tmdbId: 1204,
          tvdbId: 704,
          mediaType: MediaType.TV,
          status: MediaStatus.PROCESSING,
          seasons: [
            new Season({
              seasonNumber: 1,
              status: MediaStatus.PROCESSING,
              status4k: MediaStatus.UNKNOWN,
            }),
          ],
        })
      );

      configureSonarr([{ syncEnabled: true, id: 0 }]);
      getSeriesImpl = async () => [fakeSonarrSeries({ tvdbId: 900 })];
      getShowByTvdbIdImpl = async () => {
        throw new Error('metadata unavailable');
      };

      await runWithMockTimers(() => sonarrScanner.run());

      const updated = await mediaRepository.findOneOrFail({
        where: { id: media.id },
        relations: { seasons: true },
      });
      assert.strictEqual(updated.status, MediaStatus.PROCESSING);
      assert.strictEqual(updated.seasons[0].status, MediaStatus.PROCESSING);
    });

    it('skips cleanup when a standard server has sync disabled', async () => {
      const mediaRepository = getRepository(Media);

      const media = new Media();
      media.tmdbId = 1050;
      media.tvdbId = 550;
      media.mediaType = MediaType.TV;
      media.status = MediaStatus.PROCESSING;
      media.seasons = [
        new Season({
          seasonNumber: 1,
          status: MediaStatus.PROCESSING,
          status4k: MediaStatus.UNKNOWN,
        }),
      ];
      await mediaRepository.save(media);

      configureSonarr([
        { syncEnabled: true, id: 0, hostname: 'server-a' },
        { syncEnabled: false, id: 1, hostname: 'server-b' },
      ]);

      getSeriesImpl = async () => [];

      await runWithMockTimers(() => sonarrScanner.run());

      const updated = await mediaRepository.findOneOrFail({
        where: { tmdbId: 1050 },
        relations: { seasons: true },
      });
      assert.strictEqual(updated.status, MediaStatus.PROCESSING);
      assert.strictEqual(updated.seasons[0].status, MediaStatus.PROCESSING);
    });

    it('resets PROCESSING to UNKNOWN when show is not in any Sonarr server', async () => {
      const mediaRepository = getRepository(Media);

      const media = new Media();
      media.tmdbId = 1000;
      media.tvdbId = 500;
      media.mediaType = MediaType.TV;
      media.status = MediaStatus.PROCESSING;
      media.seasons = [
        new Season({
          seasonNumber: 1,
          status: MediaStatus.PROCESSING,
          status4k: MediaStatus.UNKNOWN,
        }),
      ];
      await mediaRepository.save(media);

      configureSonarr([{ syncEnabled: true }]);
      getSeriesImpl = async () => [fakeSonarrSeries({ tvdbId: 999 })];

      await runWithMockTimers(() => sonarrScanner.run());

      const updated = await mediaRepository.findOneOrFail({
        where: { tmdbId: 1000 },
        relations: { seasons: true },
      });
      assert.strictEqual(updated.status, MediaStatus.UNKNOWN);
      assert.strictEqual(updated.seasons[0].status, MediaStatus.UNKNOWN);
    });

    it('does not reset AVAILABLE show when missing from Sonarr', async () => {
      const mediaRepository = getRepository(Media);

      const media = new Media();
      media.tmdbId = 1001;
      media.tvdbId = 501;
      media.mediaType = MediaType.TV;
      media.status = MediaStatus.AVAILABLE;
      media.seasons = [
        new Season({
          seasonNumber: 1,
          status: MediaStatus.AVAILABLE,
          status4k: MediaStatus.UNKNOWN,
        }),
      ];
      await mediaRepository.save(media);

      configureSonarr([{ syncEnabled: true }]);
      getSeriesImpl = async () => [];

      await runWithMockTimers(() => sonarrScanner.run());

      const updated = await mediaRepository.findOneOrFail({
        where: { tmdbId: 1001 },
        relations: { seasons: true },
      });
      assert.strictEqual(updated.status, MediaStatus.AVAILABLE);
    });

    it('does not reset PROCESSING show that still exists in Sonarr', async () => {
      const mediaRepository = getRepository(Media);

      const media = new Media();
      media.tmdbId = 1;
      media.tvdbId = 200;
      media.mediaType = MediaType.TV;
      media.status = MediaStatus.PROCESSING;
      media.seasons = [
        new Season({
          seasonNumber: 1,
          status: MediaStatus.PROCESSING,
          status4k: MediaStatus.UNKNOWN,
        }),
      ];
      await mediaRepository.save(media);

      configureSonarr([{ syncEnabled: true }]);
      getSeriesImpl = async () => [
        fakeSonarrSeries({
          tvdbId: 200,
          seasons: [
            {
              seasonNumber: 1,
              monitored: true,
              statistics: {
                episodeFileCount: 0,
                totalEpisodeCount: 10,
                episodeCount: 10,
                percentOfEpisodes: 0,
                sizeOnDisk: 0,
                previousAiring: undefined,
              },
            },
          ],
        }),
      ];

      getShowByTvdbIdImpl = async () => fakeTmdbShow(1);
      getTvShowImpl = async () => fakeTmdbShow(1);

      await runWithMockTimers(() => sonarrScanner.run());

      const updated = await mediaRepository.findOneOrFail({
        where: { tmdbId: 1 },
        relations: { seasons: true },
      });
      assert.strictEqual(updated.status, MediaStatus.PROCESSING);
    });

    it('resets orphaned processing seasons and rolls up retained availability', async () => {
      const mediaRepository = getRepository(Media);

      const media = new Media();
      media.tmdbId = 1003;
      media.tvdbId = 503;
      media.mediaType = MediaType.TV;
      media.status = MediaStatus.PROCESSING;
      media.seasons = [
        new Season({
          seasonNumber: 1,
          status: MediaStatus.AVAILABLE,
          status4k: MediaStatus.UNKNOWN,
        }),
        new Season({
          seasonNumber: 2,
          status: MediaStatus.PROCESSING,
          status4k: MediaStatus.UNKNOWN,
        }),
      ];
      await mediaRepository.save(media);

      configureSonarr([{ syncEnabled: true }]);
      getSeriesImpl = async () => [fakeSonarrSeries({ tvdbId: 999 })];

      await runWithMockTimers(() => sonarrScanner.run());

      const updated = await mediaRepository.findOneOrFail({
        where: { tmdbId: 1003 },
        relations: { seasons: true },
      });
      assert.strictEqual(updated.status, MediaStatus.PARTIALLY_AVAILABLE);

      const s1 = updated.seasons.find((s) => s.seasonNumber === 1);
      const s2 = updated.seasons.find((s) => s.seasonNumber === 2);
      assert.strictEqual(s1?.status, MediaStatus.AVAILABLE);
      assert.strictEqual(s2?.status, MediaStatus.UNKNOWN);
    });

    it('does not reset movie media that is missing from Sonarr', async () => {
      const mediaRepository = getRepository(Media);

      const media = new Media();
      media.tmdbId = 1004;
      media.mediaType = MediaType.MOVIE;
      media.status = MediaStatus.PROCESSING;
      await mediaRepository.save(media);

      configureSonarr([{ syncEnabled: true }]);
      getSeriesImpl = async () => [];

      await runWithMockTimers(() => sonarrScanner.run());

      const updated = await mediaRepository.findOneOrFail({
        where: { tmdbId: 1004 },
      });
      assert.strictEqual(updated.status, MediaStatus.PROCESSING);
    });

    it('only resets orphaned shows not found across all servers', async () => {
      const mediaRepository = getRepository(Media);

      const orphan = new Media();
      orphan.tmdbId = 1010;
      orphan.tvdbId = 510;
      orphan.mediaType = MediaType.TV;
      orphan.status = MediaStatus.PROCESSING;
      orphan.seasons = [
        new Season({
          seasonNumber: 1,
          status: MediaStatus.PROCESSING,
          status4k: MediaStatus.UNKNOWN,
        }),
      ];
      await mediaRepository.save(orphan);

      const existing = new Media();
      existing.tmdbId = 2;
      existing.tvdbId = 511;
      existing.mediaType = MediaType.TV;
      existing.status = MediaStatus.PROCESSING;
      existing.seasons = [
        new Season({
          seasonNumber: 1,
          status: MediaStatus.PROCESSING,
          status4k: MediaStatus.UNKNOWN,
        }),
      ];
      await mediaRepository.save(existing);

      configureSonarr([
        { syncEnabled: true, id: 0, hostname: 'server-a' },
        { syncEnabled: true, id: 1, hostname: 'server-b' },
      ]);

      getSeriesImpl = async () => [fakeSonarrSeries({ tvdbId: 511 })];

      getShowByTvdbIdImpl = async () => fakeTmdbShow(2);
      getTvShowImpl = async () => fakeTmdbShow(2);

      await runWithMockTimers(() => sonarrScanner.run());

      const updatedOrphan = await mediaRepository.findOneOrFail({
        where: { tmdbId: 1010 },
        relations: { seasons: true },
      });
      assert.strictEqual(updatedOrphan.status, MediaStatus.UNKNOWN);

      const updatedExisting = await mediaRepository.findOneOrFail({
        where: { tmdbId: 2 },
        relations: { seasons: true },
      });
      assert.notStrictEqual(updatedExisting.status, MediaStatus.UNKNOWN);
    });

    it('does not reset a show added to Sonarr after the scan started', async () => {
      const mediaRepository = getRepository(Media);

      const media = new Media();
      media.tmdbId = 1020;
      media.tvdbId = 620;
      media.mediaType = MediaType.TV;
      media.status = MediaStatus.PROCESSING;
      await mediaRepository.save(media);

      configureSonarr([{ syncEnabled: true }]);
      getSeriesImpl = async () => [fakeSonarrSeries({ tvdbId: 111 })];
      getLibrarySeriesByTvdbIdImpl = async (tvdbId) => [
        fakeSonarrSeries({ tvdbId }),
      ];

      await sonarrScanner.run();

      const updated = await mediaRepository.findOneOrFail({
        where: { tmdbId: 1020 },
      });
      assert.strictEqual(updated.status, MediaStatus.PROCESSING);
    });

    it('does not reset a show when the server cannot be reached', async () => {
      const mediaRepository = getRepository(Media);

      const media = new Media();
      media.tmdbId = 1021;
      media.tvdbId = 621;
      media.mediaType = MediaType.TV;
      media.status = MediaStatus.PROCESSING;
      await mediaRepository.save(media);

      configureSonarr([{ syncEnabled: true }]);
      getSeriesImpl = async () => [fakeSonarrSeries({ tvdbId: 111 })];
      getLibrarySeriesByTvdbIdImpl = async () => {
        throw new Error('connect ECONNREFUSED');
      };

      await sonarrScanner.run();

      const updated = await mediaRepository.findOneOrFail({
        where: { tmdbId: 1021 },
      });
      assert.strictEqual(updated.status, MediaStatus.PROCESSING);
    });

    it('resets a show when the server returns no row matching its id', async () => {
      const mediaRepository = getRepository(Media);

      const media = new Media();
      media.tmdbId = 1022;
      media.tvdbId = 622;
      media.mediaType = MediaType.TV;
      media.status = MediaStatus.PROCESSING;
      await mediaRepository.save(media);

      configureSonarr([{ syncEnabled: true }]);
      getSeriesImpl = async () => [fakeSonarrSeries({ tvdbId: 111 })];
      getLibrarySeriesByTvdbIdImpl = async () => [
        fakeSonarrSeries({ tvdbId: 111 }),
        fakeSonarrSeries({ tvdbId: 222 }),
      ];

      await sonarrScanner.run();

      const updated = await mediaRepository.findOneOrFail({
        where: { tmdbId: 1022 },
      });
      assert.strictEqual(updated.status, MediaStatus.UNKNOWN);
    });

    it('skips shows without a tvdbId during cleanup', async () => {
      const mediaRepository = getRepository(Media);

      const media = new Media();
      media.tmdbId = 1020;
      media.mediaType = MediaType.TV;
      media.status = MediaStatus.PROCESSING;
      media.seasons = [];
      await mediaRepository.save(media);

      configureSonarr([{ syncEnabled: true }]);
      getSeriesImpl = async () => [fakeSonarrSeries({ tvdbId: 999 })];

      await runWithMockTimers(() => sonarrScanner.run());

      const updated = await mediaRepository.findOneOrFail({
        where: { tmdbId: 1020 },
      });
      assert.strictEqual(updated.status, MediaStatus.PROCESSING);
    });
  });

  describe('4k orphaned show cleanup', () => {
    it('resets 4k PROCESSING to UNKNOWN when show is not in any Sonarr server', async () => {
      const mediaRepository = getRepository(Media);

      const media = new Media();
      media.tmdbId = 1030;
      media.tvdbId = 530;
      media.mediaType = MediaType.TV;
      media.status = MediaStatus.UNKNOWN;
      media.status4k = MediaStatus.PROCESSING;
      media.seasons = [
        new Season({
          seasonNumber: 1,
          status: MediaStatus.UNKNOWN,
          status4k: MediaStatus.PROCESSING,
        }),
      ];
      await mediaRepository.save(media);

      configureSonarr([{ syncEnabled: true, is4k: true }]);
      getSeriesImpl = async () => [fakeSonarrSeries({ tvdbId: 999 })];

      await runWithMockTimers(() => sonarrScanner.run());

      const updated = await mediaRepository.findOneOrFail({
        where: { tmdbId: 1030 },
        relations: { seasons: true },
      });
      assert.strictEqual(updated.status4k, MediaStatus.UNKNOWN);
      assert.strictEqual(updated.seasons[0].status4k, MediaStatus.UNKNOWN);
    });

    it('does not reset 4k AVAILABLE season when show is orphaned', async () => {
      const mediaRepository = getRepository(Media);

      const media = new Media();
      media.tmdbId = 1031;
      media.tvdbId = 531;
      media.mediaType = MediaType.TV;
      media.status = MediaStatus.UNKNOWN;
      media.status4k = MediaStatus.PROCESSING;
      media.seasons = [
        new Season({
          seasonNumber: 1,
          status: MediaStatus.UNKNOWN,
          status4k: MediaStatus.AVAILABLE,
        }),
        new Season({
          seasonNumber: 2,
          status: MediaStatus.UNKNOWN,
          status4k: MediaStatus.PROCESSING,
        }),
      ];
      await mediaRepository.save(media);

      configureSonarr([{ syncEnabled: true, is4k: true }]);
      getSeriesImpl = async () => [fakeSonarrSeries({ tvdbId: 999 })];

      await runWithMockTimers(() => sonarrScanner.run());

      const updated = await mediaRepository.findOneOrFail({
        where: { tmdbId: 1031 },
        relations: { seasons: true },
      });
      const s1 = updated.seasons.find((s) => s.seasonNumber === 1);
      const s2 = updated.seasons.find((s) => s.seasonNumber === 2);
      assert.strictEqual(s1?.status4k, MediaStatus.AVAILABLE);
      assert.strictEqual(s2?.status4k, MediaStatus.UNKNOWN);
    });
  });

  describe('orphaned request handling', () => {
    it('declines the approved request and resets the show to UNKNOWN when orphaned', async () => {
      const mediaRepository = getRepository(Media);
      const requestRepository = getRepository(MediaRequest);
      const userRepository = getRepository(User);

      const requestedBy = await userRepository.findOneOrFail({
        where: { id: 1 },
      });

      const media = await mediaRepository.save(
        new Media({
          tmdbId: 2000,
          tvdbId: 555,
          mediaType: MediaType.TV,
          status: MediaStatus.PROCESSING,
          seasons: [
            new Season({
              seasonNumber: 1,
              status: MediaStatus.PROCESSING,
              status4k: MediaStatus.UNKNOWN,
            }),
          ],
        })
      );

      const settings = getSettings();
      settings.sonarr = [];
      settings.radarr = [];
      const request = await requestRepository.save(
        new MediaRequest({
          type: MediaType.TV,
          status: MediaRequestStatus.APPROVED,
          media,
          requestedBy,
          is4k: false,
          seasons: [],
        })
      );

      configureSonarr([{ syncEnabled: true }]);
      getSeriesImpl = async () => [fakeSonarrSeries({ tvdbId: 999 })];

      await runWithMockTimers(() => sonarrScanner.run());

      const updatedMedia = await mediaRepository.findOneOrFail({
        where: { tmdbId: 2000 },
      });
      const updatedRequest = await requestRepository.findOneOrFail({
        where: { id: request.id },
      });

      assert.strictEqual(updatedMedia.status, MediaStatus.UNKNOWN);
      assert.strictEqual(updatedRequest.status, MediaRequestStatus.DECLINED);
    });

    for (const is4k of [false, true]) {
      it(`keeps an approved ${is4k ? '4K' : 'standard'} request when Sonarr carries the show under another TVDB ID`, async () => {
        const mediaRepository = getRepository(Media);
        const requestRepository = getRepository(MediaRequest);
        const userRepository = getRepository(User);

        const requestedBy = await userRepository.findOneOrFail({
          where: { id: 1 },
        });
        const media = await mediaRepository.save(
          new Media({
            tmdbId: 2003,
            tvdbId: 610,
            mediaType: MediaType.TV,
            status: is4k ? MediaStatus.UNKNOWN : MediaStatus.PROCESSING,
            status4k: is4k ? MediaStatus.PROCESSING : MediaStatus.UNKNOWN,
            seasons: [
              new Season({
                seasonNumber: 1,
                status: is4k ? MediaStatus.UNKNOWN : MediaStatus.PROCESSING,
                status4k: is4k ? MediaStatus.PROCESSING : MediaStatus.UNKNOWN,
              }),
            ],
          })
        );
        const request = await requestRepository.save(
          new MediaRequest({
            type: MediaType.TV,
            status: MediaRequestStatus.APPROVED,
            media,
            requestedBy,
            is4k,
            seasons: [],
          })
        );

        configureSonarr([{ syncEnabled: true, is4k }]);
        getSeriesImpl = async () => [
          fakeSonarrSeries({
            tvdbId: 611,
            seasons: [
              {
                seasonNumber: 1,
                monitored: true,
                statistics: {
                  episodeFileCount: 0,
                  totalEpisodeCount: 10,
                  episodeCount: 10,
                  percentOfEpisodes: 0,
                  sizeOnDisk: 0,
                  previousAiring: undefined,
                },
              },
            ],
          }),
        ];
        getShowByTvdbIdImpl = async () => fakeTmdbShow(2003);

        await runWithMockTimers(() => sonarrScanner.run());

        const updatedMedia = await mediaRepository.findOneOrFail({
          where: { tmdbId: 2003 },
        });
        const updatedRequest = await requestRepository.findOneOrFail({
          where: { id: request.id },
        });

        assert.strictEqual(
          is4k ? updatedMedia.status4k : updatedMedia.status,
          MediaStatus.PROCESSING
        );
        assert.strictEqual(updatedRequest.status, MediaRequestStatus.APPROVED);
      });
    }

    it('does not decline the request when the show still exists in Sonarr', async () => {
      const mediaRepository = getRepository(Media);
      const requestRepository = getRepository(MediaRequest);
      const userRepository = getRepository(User);

      const requestedBy = await userRepository.findOneOrFail({
        where: { id: 1 },
      });

      const media = await mediaRepository.save(
        new Media({
          tmdbId: 2001,
          tvdbId: 600,
          mediaType: MediaType.TV,
          status: MediaStatus.PROCESSING,
          seasons: [
            new Season({
              seasonNumber: 1,
              status: MediaStatus.PROCESSING,
              status4k: MediaStatus.UNKNOWN,
            }),
          ],
        })
      );

      const settings = getSettings();
      settings.sonarr = [];
      settings.radarr = [];
      const request = await requestRepository.save(
        new MediaRequest({
          type: MediaType.TV,
          status: MediaRequestStatus.APPROVED,
          media,
          requestedBy,
          is4k: false,
          seasons: [],
        })
      );

      configureSonarr([{ syncEnabled: true }]);
      getSeriesImpl = async () => [
        fakeSonarrSeries({
          tvdbId: 600,
          seasons: [
            {
              seasonNumber: 1,
              monitored: true,
              statistics: {
                episodeFileCount: 0,
                totalEpisodeCount: 10,
                episodeCount: 10,
                percentOfEpisodes: 0,
                sizeOnDisk: 0,
                previousAiring: undefined,
              },
            },
          ],
        }),
      ];
      getShowByTvdbIdImpl = async () => fakeTmdbShow(2001);
      getTvShowImpl = async () => fakeTmdbShow(2001);

      await runWithMockTimers(() => sonarrScanner.run());

      const updatedRequest = await requestRepository.findOneOrFail({
        where: { id: request.id },
      });
      assert.strictEqual(updatedRequest.status, MediaRequestStatus.APPROVED);
    });

    it('skips cleanup and leaves the request approved when Sonarr returns an empty list', async () => {
      const mediaRepository = getRepository(Media);
      const requestRepository = getRepository(MediaRequest);
      const userRepository = getRepository(User);

      const requestedBy = await userRepository.findOneOrFail({
        where: { id: 1 },
      });

      const media = await mediaRepository.save(
        new Media({
          tmdbId: 2005,
          tvdbId: 605,
          mediaType: MediaType.TV,
          status: MediaStatus.PROCESSING,
          seasons: [
            new Season({
              seasonNumber: 1,
              status: MediaStatus.PROCESSING,
              status4k: MediaStatus.UNKNOWN,
            }),
          ],
        })
      );

      const settings = getSettings();
      settings.sonarr = [];
      settings.radarr = [];
      const request = await requestRepository.save(
        new MediaRequest({
          type: MediaType.TV,
          status: MediaRequestStatus.APPROVED,
          media,
          requestedBy,
          is4k: false,
          seasons: [],
        })
      );

      configureSonarr([{ syncEnabled: true }]);
      getSeriesImpl = async () => [];

      await runWithMockTimers(() => sonarrScanner.run());

      const updatedMedia = await mediaRepository.findOneOrFail({
        where: { tmdbId: 2005 },
      });
      const updatedRequest = await requestRepository.findOneOrFail({
        where: { id: request.id },
      });

      assert.strictEqual(updatedMedia.status, MediaStatus.PROCESSING);
      assert.strictEqual(updatedRequest.status, MediaRequestStatus.APPROVED);
    });

    it('declineOrphanedRequests throws when the requests relation is not loaded', async () => {
      const media = new Media();
      media.id = 1;
      media.tmdbId = 123;
      media.mediaType = MediaType.TV;

      await assert.rejects(
        () =>
          (
            sonarrScanner as unknown as {
              declineOrphanedRequests: (
                m: Media,
                is4k: boolean
              ) => Promise<void>;
            }
          ).declineOrphanedRequests(media, false),
        /without the 'requests' relation loaded/
      );
    });

    it('declines only the 4k request when the 4k dimension is orphaned but standard still exists', async () => {
      const mediaRepository = getRepository(Media);
      const requestRepository = getRepository(MediaRequest);
      const userRepository = getRepository(User);

      const requestedBy = await userRepository.findOneOrFail({
        where: { id: 1 },
      });

      const media = await mediaRepository.save(
        new Media({
          tmdbId: 2002,
          tvdbId: 666,
          mediaType: MediaType.TV,
          status: MediaStatus.PROCESSING,
          status4k: MediaStatus.PROCESSING,
          seasons: [
            new Season({
              seasonNumber: 1,
              status: MediaStatus.PROCESSING,
              status4k: MediaStatus.PROCESSING,
            }),
          ],
        })
      );

      const settings = getSettings();
      settings.sonarr = [];
      settings.radarr = [];
      const standardRequest = await requestRepository.save(
        new MediaRequest({
          type: MediaType.TV,
          status: MediaRequestStatus.APPROVED,
          media,
          requestedBy,
          is4k: false,
          seasons: [],
        })
      );
      const fourKRequest = await requestRepository.save(
        new MediaRequest({
          type: MediaType.TV,
          status: MediaRequestStatus.APPROVED,
          media,
          requestedBy,
          is4k: true,
          seasons: [],
        })
      );

      configureSonarr([
        { syncEnabled: true, id: 0, hostname: 'server-standard' },
        { syncEnabled: true, id: 1, hostname: 'server-4k', is4k: true },
      ]);

      let callCount = 0;
      getSeriesImpl = async () => {
        callCount++;
        if (callCount === 1) {
          // standard server still has the show (processing, no files)
          return [
            fakeSonarrSeries({
              tvdbId: 666,
              seasons: [
                {
                  seasonNumber: 1,
                  monitored: true,
                  statistics: {
                    episodeFileCount: 0,
                    totalEpisodeCount: 10,
                    episodeCount: 10,
                    percentOfEpisodes: 0,
                    sizeOnDisk: 0,
                    previousAiring: undefined,
                  },
                },
              ],
            }),
          ];
        }
        // 4k server: populated but the show is absent, so 4k dimension orphaned
        return [fakeSonarrSeries({ tvdbId: 997 })];
      };

      getShowByTvdbIdImpl = async ({ tvdbId }) =>
        tvdbId === 666 ? fakeTmdbShow(2002) : fakeTmdbShow(997);
      getTvShowImpl = async ({ tvId }) => fakeTmdbShow(tvId);

      await runWithMockTimers(() => sonarrScanner.run());

      const updatedMedia = await mediaRepository.findOneOrFail({
        where: { tmdbId: 2002 },
      });
      const updatedStandard = await requestRepository.findOneOrFail({
        where: { id: standardRequest.id },
      });
      const updated4k = await requestRepository.findOneOrFail({
        where: { id: fourKRequest.id },
      });

      assert.strictEqual(updatedMedia.status, MediaStatus.PROCESSING);
      assert.strictEqual(updatedMedia.status4k, MediaStatus.UNKNOWN);
      assert.strictEqual(updatedStandard.status, MediaRequestStatus.APPROVED);
      assert.strictEqual(updated4k.status, MediaRequestStatus.DECLINED);
    });
  });
});
