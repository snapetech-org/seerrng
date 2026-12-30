import LazyLibrarianAPI from '@server/api/lazylibrarian';
import logger from '@server/logger';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { afterEach, before, beforeEach, describe, it, mock } from 'node:test';

import BinderyAPI, {
  type BinderyAddBookOptions,
  type BinderyBook,
} from '@server/api/bindery';
import BookOrbitAPI from '@server/api/bookorbit';
import ExternalAPI from '@server/api/externalapi';
import OpenLibraryAPI from '@server/api/openlibrary';
import type { LidarrAlbumOptions } from '@server/api/servarr/lidarr';
import LidarrAPI from '@server/api/servarr/lidarr';
import type RadarrAPI from '@server/api/servarr/radarr';
import type {
  ReadarrBookLookupResult,
  ReadarrBookOptions,
} from '@server/api/servarr/readarr';
import ReadarrAPI from '@server/api/servarr/readarr';
import type {
  AddSeriesOptions,
  SonarrSeries,
} from '@server/api/servarr/sonarr';
import SonarrAPI, {
  SonarrEpisodeSelectionPendingError,
  SonarrMissingSeasonsError,
} from '@server/api/servarr/sonarr';
import type { SportarrLeague } from '@server/api/servarr/sportarr';
import SportarrAPI from '@server/api/servarr/sportarr';
import { ANIME_KEYWORD_ID } from '@server/api/themoviedb/constants';
import Tvdb from '@server/api/tvdb';
import WikidataAPI from '@server/api/wikidata';
import {
  MediaRequestFailureReason,
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import dataSource, { getRepository } from '@server/datasource';
import { BookRequestSearch } from '@server/entity/BookRequestSearch';
import Media from '@server/entity/Media';
import MediaAvailabilitySubscription from '@server/entity/MediaAvailabilitySubscription';
import MediaIdentifier, {
  MediaIdentifierProvider,
} from '@server/entity/MediaIdentifier';
import {
  MediaRequest,
  getRequestMutationAdmissionKey,
  runWithRequestAdmission,
} from '@server/entity/MediaRequest';
import { MediaRequestStatusEvent } from '@server/entity/MediaRequestStatusEvent';
import { MediaSearchMetadata } from '@server/entity/MediaSearchMetadata';
import MediaServiceStatus from '@server/entity/MediaServiceStatus';
import { RequestDispatchOutbox } from '@server/entity/RequestDispatchOutbox';
import Season from '@server/entity/Season';
import SeasonRequest from '@server/entity/SeasonRequest';
import { User } from '@server/entity/User';
import { BookLookupTimeoutError } from '@server/lib/bookLookupBudget';
import { getExternalRuntimeConfig } from '@server/lib/externalRuntimeConfig';
import { runMediaEntityMutation } from '@server/lib/mediaMutation';
import notificationManager, { Notification } from '@server/lib/notifications';
import requestDispatchManager, {
  RequestDispatchManager,
} from '@server/lib/requestDispatch';
import {
  RequestStatusStage,
  recordRequestRetry,
} from '@server/lib/requestStatus';
import { runWithServarrServiceMutationAdmission } from '@server/lib/serviceAdmission';
import { getSettings, type SonarrSettings } from '@server/lib/settings';
import {
  MediaRequestSubscriber,
  READARR_FAILED_RETRY_DELAY_MS,
  READARR_LOOKUP_HYDRATION_CONCURRENCY,
  READARR_MAX_LOOKUP_RESULTS,
  clampReadarrProviderRetryDelay,
} from '@server/subscriber/MediaRequestSubscriber';
import { waitForBackgroundTasks } from '@server/utils/backgroundTasks';
import { makeBookshelfBookId } from '@server/utils/bookshelfCatalog';
import { resetTestDb, seedTestDb } from '@server/utils/seedTestDb';
import axios from 'axios';

type LocalBookTitleOptions = Parameters<ReadarrAPI['findLocalBookByTitle']>[0];
type LocalBookTitleResult = Awaited<
  ReturnType<ReadarrAPI['findLocalBookByTitle']>
>;
let localBookTitleResolver: (
  options: LocalBookTitleOptions
) => Promise<LocalBookTitleResult> = async () => undefined;

async function getRequester() {
  return getRepository(User).findOneOrFail({
    where: { email: 'friend@seerr.dev' },
  });
}

async function createApprovedRequest(media: Media, requestedBy: User) {
  mock.method(MediaRequest, 'sendNotification', async () => undefined);

  const request = await getRepository(MediaRequest).save(
    new MediaRequest({
      type: media.mediaType,
      status: MediaRequestStatus.PENDING,
      media,
      requestedBy,
      is4k: false,
    })
  );

  request.status = MediaRequestStatus.APPROVED;
  request.media = media;
  request.requestedBy = requestedBy;

  return request;
}

const waitForAsyncDispatch = async (predicate: () => boolean) => {
  for (let attempt = 0; attempt < 20; attempt++) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

const waitForSavedMedia = async (
  mediaId: number,
  predicate: (media: Media) => boolean
) => {
  for (let attempt = 0; attempt < 20; attempt++) {
    const media = await getRepository(Media).findOneByOrFail({ id: mediaId });
    if (predicate(media)) {
      return media;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  return getRepository(Media).findOneByOrFail({ id: mediaId });
};

function configureFallbackSonarr() {
  getSettings().sonarr = [
    {
      id: 31,
      name: 'Sonarr',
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
}

function mockAnimeTvShow(tmdbId: number, tvdbId: number) {
  (
    mock.method as (
      object: object,
      methodName: string,
      implementation: (endpoint: string) => Promise<unknown>
    ) => unknown
  )(ExternalAPI.prototype, 'get', async () => ({
    id: tmdbId,
    name: `Anime ${tmdbId}`,
    external_ids: { tvdb_id: tvdbId },
    keywords: { results: [{ id: ANIME_KEYWORD_ID }] },
  }));
}

function makeSonarrSettings(
  id: number,
  hostname: string,
  activeProfileId: number,
  activeAnimeProfileId: number,
  isDefault: boolean
): SonarrSettings {
  return {
    id,
    name: `Sonarr ${id}`,
    hostname,
    port: 8989,
    apiKey: `test-key-${id}`,
    useSsl: false,
    activeProfileId,
    activeProfileName: `Profile ${activeProfileId}`,
    activeAnimeProfileId,
    activeAnimeProfileName: `Anime Profile ${activeAnimeProfileId}`,
    activeLanguageProfileId: 1,
    activeDirectory: '/tv',
    tags: [],
    is4k: false,
    isDefault,
    syncEnabled: true,
    preventSearch: false,
    tagRequests: false,
    seriesType: 'standard',
    animeSeriesType: 'anime',
    enableSeasonFolders: true,
    monitorNewItems: 'all',
    overrideRule: [],
  };
}

async function createApprovedTvRequest(
  tmdbId: number,
  seasonNumbers: number[],
  tvdbId?: number,
  options: { profileId?: number; serverId?: number } = {}
) {
  const requestedBy = await getRequester();
  const media = await getRepository(Media).save(
    new Media({
      mediaType: MediaType.TV,
      tmdbId,
      tvdbId,
      status: MediaStatus.PENDING,
      status4k: MediaStatus.UNKNOWN,
    })
  );
  const request = new MediaRequest({
    type: MediaType.TV,
    status: MediaRequestStatus.APPROVED,
    media,
    requestedBy,
    is4k: false,
    seasons: seasonNumbers.map(
      (seasonNumber) =>
        new SeasonRequest({
          seasonNumber,
          status: MediaRequestStatus.APPROVED,
        })
    ),
  });
  if (options.profileId !== undefined) {
    request.profileId = options.profileId;
  }
  if (options.serverId !== undefined) {
    request.serverId = options.serverId;
  }
  const savedRequest = await getRepository(MediaRequest).save(request);

  return { media, request: savedRequest };
}

function stubTvdbShow(
  tmdbId: number,
  seasons: { season_number: number; air_date: string }[],
  tvdbId?: number
) {
  (
    mock.method as (
      object: object,
      methodName: string,
      implementation: () => Promise<unknown>
    ) => unknown
  )(ExternalAPI.prototype, 'get', async () => ({
    id: tmdbId,
    name: 'Test Show',
    external_ids: tvdbId ? { tvdb_id: tvdbId } : {},
    keywords: { results: [] },
    seasons,
  }));
}

function stubSonarrAddSeries() {
  return mock.method(
    SonarrAPI.prototype,
    'addSeries',
    async () =>
      ({
        id: 88,
        title: 'Test Show',
        titleSlug: 'test-show',
      }) as SonarrSeries
  );
}

let startedBookSearches = 0;

describe('MediaRequestSubscriber service dispatch', () => {
  let enqueuedRequestIds: number[];

  before(async () => {
    await seedTestDb();
  });

  beforeEach(async () => {
    await resetTestDb();
    enqueuedRequestIds = [];
    mock.method(SonarrAPI.prototype, 'getProfiles', async () => []);
    startedBookSearches = 0;
    localBookTitleResolver = async () => undefined;
    mock.method(
      ReadarrAPI.prototype,
      'findLocalBookByTitle',
      async (options: LocalBookTitleOptions) => localBookTitleResolver(options)
    );
    mock.method(ReadarrAPI.prototype, 'startBookSearch', async () => {
      startedBookSearches += 1;
      return { id: 901, name: 'BookSearch', status: 'queued' };
    });
    mock.method(
      requestDispatchManager,
      'enqueue',
      async (requestId: number) => {
        enqueuedRequestIds.push(requestId);
      }
    );
  });

  afterEach(() => {
    mock.restoreAll();
    const settings = getSettings();
    settings.radarr = [];
    settings.sonarr = [];
    settings.lidarr = [];
    settings.readarr = [];
    settings.sportarr = [];
  });

  it('bounds provider-directed Bookshelf retry delays', () => {
    assert.strictEqual(clampReadarrProviderRetryDelay(0), 1_000);
    assert.strictEqual(clampReadarrProviderRetryDelay(2_000), 2_000);
    assert.strictEqual(
      clampReadarrProviderRetryDelay(Number.MAX_SAFE_INTEGER),
      3_600_000
    );
  });

  for (const service of ['radarr', 'sonarr'] as const) {
    for (const transient of [true, false]) {
      it(`${service} ${transient ? 'keeps transient failures queued' : 'terminates cyclic non-transient errors'}`, async () => {
        const settings = getSettings();
        settings[service] = [
          {
            id: 30,
            name: service,
            hostname: `${service}.test`,
            port: 7878,
            apiKey: 'fixture-only',
            useSsl: false,
            activeProfileId: 5,
            activeProfileName: 'HD',
            activeDirectory: '/media',
            is4k: false,
            isDefault: true,
            syncEnabled: true,
            preventSearch: false,
            tagRequests: false,
            overrideRule: [],
            tags: [],
            minimumAvailability: 'released',
            seriesType: 'standard',
            animeSeriesType: 'standard',
            enableSeasonFolders: true,
            monitorNewItems: 'all',
          },
        ];
        const error = new Error(
          transient ? 'ECONNREFUSED' : 'Invalid provider configuration'
        );
        if (!transient) error.cause = error;
        (
          mock.method as (
            object: object,
            methodName: string,
            implementation: () => Promise<unknown>
          ) => unknown
        )(ExternalAPI.prototype, 'get', async () => {
          throw error;
        });
        const requestedBy = await getRequester();
        const media = await getRepository(Media).save(
          new Media({
            mediaType: service === 'radarr' ? MediaType.MOVIE : MediaType.TV,
            tmdbId: 99170,
            seasons: [],
            status: MediaStatus.PENDING,
            status4k: MediaStatus.UNKNOWN,
          })
        );
        const request = await createApprovedRequest(media, requestedBy);
        if (service === 'sonarr')
          request.seasons = [
            new SeasonRequest({
              seasonNumber: 1,
              status: MediaRequestStatus.APPROVED,
            }),
          ];
        await getRepository(MediaRequest).save(request);
        const subscriber = new MediaRequestSubscriber();
        const outcome =
          service === 'radarr'
            ? await subscriber.sendToRadarr(request)
            : await subscriber.sendToSonarr(request);
        const saved = await getRepository(MediaRequest).findOneByOrFail({
          id: request.id,
        });
        if (transient) {
          assert.deepEqual(outcome, { delivered: false });
          assert.equal(saved.status, MediaRequestStatus.APPROVED);
        } else {
          assert.equal(outcome, true);
          assert.equal(saved.status, MediaRequestStatus.FAILED);
        }
      });
    }
  }

  it('continues Radarr dispatch when requester tag lookup fails', async () => {
    const settings = getSettings();
    settings.radarr = [
      {
        id: 30,
        name: 'Radarr',
        hostname: 'radarr.local',
        port: 7878,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 5,
        activeProfileName: 'HD',
        activeDirectory: '/movies',
        minimumAvailability: 'released',
        tags: [12],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: true,
        overrideRule: [],
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 550,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    (
      mock.method as (
        object: object,
        methodName: string,
        implementation: () => Promise<unknown>
      ) => unknown
    )(ExternalAPI.prototype, 'get', async () => ({
      id: 550,
      title: 'Fight Club',
      release_date: '1999-10-15',
    }));
    let movieOptions: Parameters<RadarrAPI['addMovie']>[0] | undefined;
    const originalCreate = axios.create;
    mock.method(
      axios,
      'create',
      (config: { params?: { api_key?: string } }) => {
        if (config?.params?.api_key) {
          return originalCreate.call(axios, config);
        }

        return {
          interceptors: { request: { use: () => undefined } },
          get: async (endpoint: string) => {
            if (endpoint.endsWith('/tag')) {
              throw new Error('Temporary tag service outage');
            }
            if (endpoint.endsWith('/movie/lookup')) {
              return {
                data: [
                  {
                    title: 'Fight Club',
                    tmdbId: 550,
                    year: 1999,
                    hasFile: false,
                    monitored: false,
                    tags: [],
                  },
                ],
              };
            }

            throw new Error(`Unexpected GET ${endpoint}`);
          },
          post: async (
            endpoint: string,
            payload: Parameters<RadarrAPI['addMovie']>[0]
          ) => {
            assert.ok(endpoint.endsWith('/movie'));
            movieOptions = payload;
            return {
              data: {
                id: 77,
                title: 'Fight Club',
                titleSlug: 'fight-club-1999',
              },
            };
          },
        };
      }
    );

    const request = await createApprovedRequest(media, requestedBy);
    await getRepository(MediaRequest).save(request);

    const delivered = await new MediaRequestSubscriber().sendToRadarr(request);

    assert.equal(delivered, true);
    assert.deepEqual(movieOptions?.tags, [12]);
    const savedMedia = await getRepository(Media).findOneByOrFail({
      id: media.id,
    });
    assert.equal(savedMedia.externalServiceId, 77);
    assert.equal(savedMedia.serviceId, 30);
  });

  it('queues one private availability intent per follower and consumes subscriptions', async () => {
    const requester = await getRequester();
    const follower = await getRepository(User).findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 891236,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    const subscriptionRepository = getRepository(MediaAvailabilitySubscription);
    await subscriptionRepository.save([
      new MediaAvailabilitySubscription({ user: requester, media }),
      new MediaAvailabilitySubscription({ user: follower, media }),
    ]);

    const queued: {
      type: Notification;
      intent: Parameters<typeof notificationManager.sendNotificationIntent>[1];
    }[] = [];
    mock.method(
      notificationManager,
      'sendNotificationIntent',
      async (
        type: Notification,
        intent: Parameters<typeof notificationManager.sendNotificationIntent>[1]
      ) => {
        queued.push({ type, intent });
      }
    );

    const request = await getRepository(MediaRequest).save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.APPROVED,
        media,
        requestedBy: requester,
        serverId: 31,
        is4k: false,
      })
    );
    await getRepository(MediaServiceStatus).save(
      new MediaServiceStatus({
        mediaId: media.id,
        media,
        serviceType: 'radarr',
        serverId: 31,
        format: 'standard',
        status: MediaStatus.AVAILABLE,
      })
    );
    const firstAvailable = await getRepository(Media).findOneByOrFail({
      id: media.id,
    });
    firstAvailable.status = MediaStatus.AVAILABLE;
    await getRepository(Media).save(firstAvailable);

    const availableIntents = queued.filter(
      ({ type }) => type === Notification.MEDIA_AVAILABLE
    );
    assert.deepStrictEqual(
      availableIntents.map(({ intent }) => intent),
      [
        { kind: 'media-request', requestId: request.id },
        {
          kind: 'media-availability-subscription',
          mediaId: media.id,
          userId: follower.id,
        },
      ]
    );
    assert.strictEqual(
      await subscriptionRepository.countBy({ media: { id: media.id } }),
      0
    );
  });

  it('keeps follows while another request is active and removes them when all requests end', async () => {
    const requester = await getRequester();
    const otherRequester = await getRepository(User).findOneOrFail({
      where: { email: 'demo@seerr.dev' },
    });
    const follower = await getRepository(User).findOneOrFail({
      where: { email: 'admin@seerr.dev' },
    });
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.TV,
        tmdbId: 891237,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    const requestRepository = getRepository(MediaRequest);
    const firstRequest = await requestRepository.save(
      new MediaRequest({
        type: MediaType.TV,
        status: MediaRequestStatus.PENDING,
        media,
        requestedBy: requester,
        is4k: false,
        seasons: [],
      })
    );
    const secondRequest = await requestRepository.save(
      new MediaRequest({
        type: MediaType.TV,
        status: MediaRequestStatus.PENDING,
        media,
        requestedBy: otherRequester,
        is4k: false,
        seasons: [],
      })
    );
    const subscriptionRepository = getRepository(MediaAvailabilitySubscription);
    await subscriptionRepository.save(
      new MediaAvailabilitySubscription({ user: follower, media })
    );

    firstRequest.status = MediaRequestStatus.DECLINED;
    await requestRepository.save(firstRequest);
    assert.strictEqual(
      await subscriptionRepository.countBy({ media: { id: media.id } }),
      1
    );

    secondRequest.status = MediaRequestStatus.DECLINED;
    await requestRepository.save(secondRequest);
    assert.strictEqual(
      await subscriptionRepository.countBy({ media: { id: media.id } }),
      0
    );
  });

  it('recovers a committed Sportarr add when its POST response is lost', async () => {
    const settings = getSettings();
    settings.sportarr = [
      {
        id: 44,
        name: 'Sportarr',
        hostname: 'sportarr.local',
        port: 1867,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 5,
        activeProfileName: 'HD',
        isDefault: true,
      },
    ];
    assert.equal(getExternalRuntimeConfig().sportarr[0]?.id, 44);

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.SPORTS,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    await getRepository(MediaIdentifier).save(
      new MediaIdentifier({
        media,
        provider: MediaIdentifierProvider.SPORTARR,
        value: 'lg-000042',
        canonical: true,
      })
    );
    assert.equal(
      (
        await getRepository(MediaIdentifier).find({
          where: { media: { id: media.id } },
        })
      )[0]?.provider,
      MediaIdentifierProvider.SPORTARR
    );
    const persistedMedia = await getRepository(Media).findOneOrFail({
      where: { id: media.id },
      relations: { identifiers: true },
    });
    assert.deepEqual(
      persistedMedia.identifiers.map(({ provider, value }) => ({
        provider,
        value,
      })),
      [{ provider: MediaIdentifierProvider.SPORTARR, value: 'lg-000042' }]
    );
    await getRepository(MediaSearchMetadata).save(
      Object.assign(new MediaSearchMetadata(), {
        mediaId: media.id,
        title: 'Premier League',
        overview: 'Top division football league.',
        genres: 'Football',
        provider: 'sportarr',
        searchText: 'premier league football',
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    await getRepository(MediaRequest).save(request);

    const monitoredLeague: SportarrLeague = {
      id: 51,
      externalId: 'lg-000042',
      title: 'Premier League',
      overview: 'Top division football league.',
      sport: 'Football',
      monitored: true,
      images: [],
    };
    const lookupLeague = mock.method(
      SportarrAPI.prototype,
      'getLeagueByExternalId',
      async () => undefined
    );
    const addLeague = mock.method(
      SportarrAPI.prototype,
      'addLeague',
      async () => {
        throw new Error('Connection reset after Sportarr committed the add');
      }
    );
    const getLibraryLeagues = mock.method(
      SportarrAPI.prototype,
      'getLibraryLeagues',
      async () => [monitoredLeague]
    );

    const outcome = await new MediaRequestSubscriber().dispatchRequestById(
      request.id
    );

    assert.equal(lookupLeague.mock.callCount(), 1);
    assert.equal(addLeague.mock.callCount(), 1);
    assert.equal(getLibraryLeagues.mock.callCount(), 1);
    assert.deepEqual(outcome, { delivered: true });
    const savedMedia = await getRepository(Media).findOneByOrFail({
      id: media.id,
    });
    assert.equal(savedMedia.status, MediaStatus.PROCESSING);
    assert.equal(savedMedia.serviceId, 44);
    assert.equal(savedMedia.externalServiceId, 51);
    assert.equal(savedMedia.externalServiceSlug, 'lg-000042');
    const savedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(savedRequest.status, MediaRequestStatus.COMPLETED);
    assert.deepEqual(savedRequest.serviceTargets, [
      {
        serviceType: 'sportarr',
        format: 'sports',
        serverId: 44,
        profileId: 5,
        externalServiceId: 51,
        externalServiceSlug: 'lg-000042',
        rootFolder: null,
        status: MediaStatus.PROCESSING,
      },
    ]);
  });

  it('does not reactivate an existing unmonitored Sportarr league', async () => {
    const settings = getSettings();
    settings.sportarr = [
      {
        id: 44,
        name: 'Sportarr',
        hostname: 'sportarr.local',
        port: 1867,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 5,
        activeProfileName: 'HD',
        isDefault: true,
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.SPORTS,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    await getRepository(MediaIdentifier).save(
      new MediaIdentifier({
        media,
        provider: MediaIdentifierProvider.SPORTARR,
        value: 'lg-000043',
        canonical: true,
      })
    );
    await getRepository(MediaSearchMetadata).save(
      Object.assign(new MediaSearchMetadata(), {
        mediaId: media.id,
        title: 'National Hockey League',
        genres: 'Ice Hockey',
        provider: 'sportarr',
        searchText: 'national hockey league',
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    await getRepository(MediaRequest).save(request);

    const unmonitoredLeague: SportarrLeague = {
      id: 52,
      externalId: 'lg-000043',
      title: 'National Hockey League',
      overview: '',
      sport: 'Ice Hockey',
      monitored: false,
      images: [],
    };
    mock.method(
      SportarrAPI.prototype,
      'getLeagueByExternalId',
      async () => unmonitoredLeague
    );
    const addLeague = mock.method(
      SportarrAPI.prototype,
      'addLeague',
      async () => unmonitoredLeague
    );

    const outcome = await new MediaRequestSubscriber().dispatchRequestById(
      request.id
    );

    assert.deepEqual(outcome, {
      delivered: false,
      retryAfterMs: READARR_FAILED_RETRY_DELAY_MS,
    });
    assert.equal(addLeague.mock.callCount(), 0);
    const savedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(savedRequest.status, MediaRequestStatus.FAILED);
  });

  it('holds request, media, and service authority while dispatching to Radarr', async () => {
    const settings = getSettings();
    settings.radarr = [
      {
        id: 30,
        name: 'Radarr',
        hostname: 'radarr.local',
        port: 7878,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 5,
        activeProfileName: 'HD',
        activeDirectory: '/movies',
        minimumAvailability: 'released',
        tags: [12],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 550,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    (
      mock.method as (
        object: object,
        methodName: string,
        implementation: () => Promise<unknown>
      ) => unknown
    )(ExternalAPI.prototype, 'get', async () => ({
      id: 550,
      title: 'Fight Club',
      release_date: '1999-10-15',
    }));

    const originalCreate = axios.create;
    let addPayload: Record<string, unknown> | undefined;
    let releaseAdd: (() => void) | undefined;
    const heldAdd = new Promise<void>((resolve) => {
      releaseAdd = resolve;
    });
    mock.method(
      axios,
      'create',
      (config: { params?: { api_key?: string } }) => {
        // ExternalAPI no longer passes baseURL into the axios.create config
        // (absolute URLs are built per-request instead), so the TMDB client
        // is identified by its distinctive auth param instead.
        if (config?.params?.api_key) {
          return originalCreate.call(axios, config);
        }

        return {
          interceptors: { request: { use: () => undefined } },
          get: async (endpoint: string) => {
            if (endpoint.endsWith('/movie/lookup')) {
              return {
                data: [
                  {
                    title: 'Fight Club',
                    tmdbId: 550,
                    year: 1999,
                    hasFile: false,
                    monitored: false,
                    tags: [],
                  },
                ],
              };
            }

            throw new Error(`Unexpected GET ${endpoint}`);
          },
          post: async (endpoint: string, payload: Record<string, unknown>) => {
            assert.ok(endpoint.endsWith('/movie'));
            addPayload = payload;
            await heldAdd;

            return {
              data: {
                id: 77,
                title: 'Fight Club',
                titleSlug: 'fight-club-1999',
              },
            };
          },
        };
      }
    );

    const request = await createApprovedRequest(media, requestedBy);
    await getRepository(MediaRequest).save(request);

    let settled = false;
    const dispatch = new MediaRequestSubscriber()
      .dispatchRequestById(request.id)
      .then(() => {
        settled = true;
      });
    await waitForAsyncDispatch(() => !!addPayload);

    let requestMutationAdmitted = false;
    const requestMutation = runWithRequestAdmission(
      [getRequestMutationAdmissionKey(request.id)],
      async () => {
        requestMutationAdmitted = true;
      }
    );
    let mediaMutationAdmitted = false;
    const mediaMutation = runMediaEntityMutation(media, async () => {
      mediaMutationAdmitted = true;
    });
    let serviceMutationAdmitted = false;
    const serviceMutation = runWithServarrServiceMutationAdmission(
      [{ serviceType: 'radarr', serviceId: 30 }],
      async () => {
        serviceMutationAdmitted = true;
        settings.radarr[0].apiKey = 'rotated-key';
      }
    );
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.strictEqual(settled, false);
    assert.strictEqual(requestMutationAdmitted, false);
    assert.strictEqual(mediaMutationAdmitted, false);
    assert.strictEqual(serviceMutationAdmitted, false);

    assert.equal(addPayload?.tmdbId, 550);
    assert.equal(addPayload?.qualityProfileId, 5);
    assert.equal(addPayload?.profileId, 5);
    assert.equal(addPayload?.rootFolderPath, '/movies');
    assert.equal(addPayload?.minimumAvailability, 'released');
    assert.deepStrictEqual(addPayload?.addOptions, {
      searchForMovie: true,
    });
    assert.deepStrictEqual(addPayload?.tags, [12]);

    releaseAdd?.();
    await dispatch;
    await Promise.all([requestMutation, mediaMutation, serviceMutation]);
    assert.strictEqual(requestMutationAdmitted, true);
    assert.strictEqual(mediaMutationAdmitted, true);
    assert.strictEqual(serviceMutationAdmitted, true);

    const savedMedia = await waitForSavedMedia(
      media.id,
      (media) => media.externalServiceId === 77
    );
    assert.equal(savedMedia.externalServiceId, 77);
    assert.equal(savedMedia.externalServiceSlug, 'fight-club-1999');
    assert.equal(savedMedia.serviceId, 30);
  });

  it('sends approved series requests to Sonarr with seasons and service routing', async () => {
    const settings = getSettings();
    settings.sonarr = [
      {
        id: 31,
        name: 'Sonarr',
        hostname: 'sonarr.local',
        port: 8989,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 6,
        activeProfileName: 'HD',
        activeLanguageProfileId: 1,
        activeDirectory: '/tv',
        tags: [14],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        seriesType: 'daily',
        animeSeriesType: 'anime',
        enableSeasonFolders: true,
        monitorNewItems: 'all',
        overrideRule: [],
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.TV,
        tmdbId: 1399,
        tvdbId: 121361,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    (
      mock.method as (
        object: object,
        methodName: string,
        implementation: () => Promise<unknown>
      ) => unknown
    )(ExternalAPI.prototype, 'get', async () => ({
      id: 1399,
      name: 'Game of Thrones',
      external_ids: { tvdb_id: 121361 },
      keywords: { results: [] },
    }));

    const originalCreate = axios.create;
    let addPayload: Record<string, unknown> | undefined;
    mock.method(
      axios,
      'create',
      (config: { params?: { api_key?: string } }) => {
        // ExternalAPI no longer passes baseURL into the axios.create config
        // (absolute URLs are built per-request instead), so the TMDB client
        // is identified by its distinctive auth param instead.
        if (config?.params?.api_key) {
          return originalCreate.call(axios, config);
        }

        return {
          interceptors: { request: { use: () => undefined } },
          get: async (endpoint: string) => {
            if (endpoint.endsWith('/series/lookup')) {
              return {
                data: [
                  {
                    title: 'Game of Thrones',
                    tvdbId: 121361,
                    seasons: [
                      { seasonNumber: 1, monitored: false },
                      { seasonNumber: 2, monitored: false },
                    ],
                    tags: [],
                  },
                ],
              };
            }

            throw new Error(`Unexpected GET ${endpoint}`);
          },
          post: async (endpoint: string, payload: Record<string, unknown>) => {
            assert.ok(endpoint.endsWith('/series'));
            addPayload = payload;

            return {
              data: {
                id: 88,
                title: 'Game of Thrones',
                titleSlug: 'game-of-thrones',
              },
            };
          },
        };
      }
    );

    mock.method(MediaRequest, 'sendNotification', async () => undefined);
    const request = await getRepository(MediaRequest).save(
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
          new SeasonRequest({
            seasonNumber: 2,
            status: MediaRequestStatus.APPROVED,
          }),
        ],
      })
    );

    await new MediaRequestSubscriber().sendToSonarr(request);
    await waitForAsyncDispatch(() => !!addPayload);

    assert.equal(addPayload?.tvdbId, 121361);
    assert.equal(addPayload?.qualityProfileId, 6);
    assert.equal(addPayload?.languageProfileId, 1);
    assert.equal(addPayload?.rootFolderPath, '/tv');
    assert.equal(addPayload?.seasonFolder, true);
    assert.equal(addPayload?.seriesType, 'daily');
    assert.equal(addPayload?.monitorNewItems, 'all');
    assert.deepStrictEqual(addPayload?.addOptions, {
      ignoreEpisodesWithFiles: true,
      searchForMissingEpisodes: true,
    });
    assert.deepStrictEqual(addPayload?.seasons, [
      { seasonNumber: 1, monitored: true },
      { seasonNumber: 2, monitored: true },
    ]);
    assert.deepStrictEqual(addPayload?.tags, [14]);

    const savedMedia = await waitForSavedMedia(
      media.id,
      (media) => media.externalServiceId === 88
    );
    assert.equal(savedMedia.externalServiceId, 88);
    assert.equal(savedMedia.externalServiceSlug, 'game-of-thrones');
    assert.equal(savedMedia.serviceId, 31);
  });

  it('fails a partial Sonarr season request and retains the returned series link', async () => {
    configureFallbackSonarr();
    stubTvdbShow(87018, [
      { season_number: 1, air_date: '2024-09-24' },
      { season_number: 2, air_date: '2025-09-24' },
    ]);
    const tvdb = {
      resolveTvdbId: async () => 184880,
      getOfficialSeasons: async () => [
        { seasonNumber: 1, year: 2024 },
        { seasonNumber: 2, year: 2025 },
      ],
    };
    mock.method(Tvdb, 'getInstance', async () => tvdb as unknown as Tvdb);
    const partialSeries = {
      id: 88,
      title: 'Test Show',
      titleSlug: 'test-show',
    } as SonarrSeries;
    const addSeries = mock.method(
      SonarrAPI.prototype,
      'addSeries',
      async () => {
        throw new SonarrMissingSeasonsError([2], 'Test Show', partialSeries);
      }
    );
    const notification = mock.method(
      MediaRequest,
      'sendNotification',
      async () => undefined
    );
    const { media, request } = await createApprovedTvRequest(
      87018,
      [1, 2],
      184880
    );

    await new MediaRequestSubscriber().sendToSonarr(request);

    const savedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    const savedMedia = await waitForSavedMedia(
      media.id,
      (candidate) => candidate.externalServiceId === partialSeries.id
    );
    assert.equal(savedRequest.status, MediaRequestStatus.FAILED);
    assert.equal(
      savedRequest.failureReason,
      MediaRequestFailureReason.DISPATCH_FAILED
    );
    assert.deepEqual(savedRequest.serviceTargets, [
      {
        serviceType: 'sonarr',
        format: 'standard',
        serverId: 31,
        externalServiceId: partialSeries.id,
        externalServiceSlug: partialSeries.titleSlug,
        status: MediaStatus.PROCESSING,
      },
    ]);
    assert.equal(savedMedia.externalServiceId, partialSeries.id);
    assert.equal(savedMedia.externalServiceSlug, partialSeries.titleSlug);
    assert.equal(savedMedia.serviceId, 31);
    assert.equal(addSeries.mock.callCount(), 1);
    assert.equal(notification.mock.callCount(), 1);
  });

  it('resolves missing TVDB IDs and ignores specials during season verification', async () => {
    configureFallbackSonarr();
    stubTvdbShow(87012, [
      { season_number: 0, air_date: '2020-12-25' },
      { season_number: 1, air_date: '2024-09-24' },
    ]);
    const tvdb = {
      resolveTvdbId: async () => 184871,
      getOfficialSeasons: async () => [{ seasonNumber: 1, year: 2024 }],
    };
    mock.method(Tvdb, 'getInstance', async () => tvdb as unknown as Tvdb);
    const addSeries = stubSonarrAddSeries();
    const { request } = await createApprovedTvRequest(87012, [0, 1]);

    await new MediaRequestSubscriber().sendToSonarr(request);

    assert.equal(addSeries.mock.callCount(), 1);
    const sentOptions = addSeries.mock.calls[0]?.arguments[0];
    assert.ok(sentOptions);
    assert.equal(sentOptions.tvdbid, 184871);
    assert.deepEqual(sentOptions.seasons, [0, 1]);
  });

  it('falls back to the selected Sonarr server TMDB lookup', async () => {
    configureFallbackSonarr();
    stubTvdbShow(87013, [{ season_number: 1, air_date: '2024-09-24' }]);
    const tvdb = {
      resolveTvdbId: async () => undefined,
      getOfficialSeasons: async () => [{ seasonNumber: 1, year: 2024 }],
    };
    mock.method(Tvdb, 'getInstance', async () => tvdb as unknown as Tvdb);
    const lookup = mock.method(
      SonarrAPI.prototype,
      'getSeriesByTmdbId',
      async () => ({ tvdbId: 184872 }) as SonarrSeries
    );
    const addSeries = stubSonarrAddSeries();
    const { request } = await createApprovedTvRequest(87013, [1]);

    await new MediaRequestSubscriber().sendToSonarr(request);

    assert.equal(lookup.mock.callCount(), 1);
    assert.equal(lookup.mock.calls[0].arguments[0], 87013);
    const sentOptions = addSeries.mock.calls[0]?.arguments[0];
    assert.ok(sentOptions);
    assert.equal(sentOptions.tvdbid, 184872);
  });

  it('keeps unresolved TV requests and media available for retry', async () => {
    configureFallbackSonarr();
    stubTvdbShow(87014, [{ season_number: 1, air_date: '2024-09-24' }]);
    const tvdb = {
      resolveTvdbId: async () => undefined,
      getOfficialSeasons: async () => null,
    };
    mock.method(Tvdb, 'getInstance', async () => tvdb as unknown as Tvdb);
    mock.method(SonarrAPI.prototype, 'getSeriesByTmdbId', async () => null);
    const addSeries = stubSonarrAddSeries();
    const notification = mock.method(
      MediaRequest,
      'sendNotification',
      async () => undefined
    );
    const { media, request } = await createApprovedTvRequest(87014, [1]);

    await new MediaRequestSubscriber().sendToSonarr(request);

    const savedMedia = await getRepository(Media).findOneBy({ id: media.id });
    const savedRequest = await getRepository(MediaRequest).findOne({
      where: { id: request.id },
      relations: { seasons: true },
    });
    assert.ok(savedMedia);
    assert.equal(savedRequest?.status, MediaRequestStatus.FAILED);
    assert.equal(
      savedRequest?.failureReason,
      MediaRequestFailureReason.TVDB_ID_UNRESOLVED
    );
    assert.equal(savedRequest?.seasons.length, 1);
    assert.equal(addSeries.mock.callCount(), 0);
    assert.equal(notification.mock.callCount(), 1);
  });

  it('fails safely when fallback identity has a different season numbering', async () => {
    configureFallbackSonarr();
    stubTvdbShow(87015, [{ season_number: 8, air_date: '2024-09-24' }]);
    const tvdb = {
      resolveTvdbId: async () => 184873,
      getOfficialSeasons: async () => [{ seasonNumber: 15, year: 2024 }],
    };
    mock.method(Tvdb, 'getInstance', async () => tvdb as unknown as Tvdb);
    const addSeries = stubSonarrAddSeries();
    const notification = mock.method(
      MediaRequest,
      'sendNotification',
      async () => undefined
    );
    const { media, request } = await createApprovedTvRequest(87015, [8]);

    await new MediaRequestSubscriber().sendToSonarr(request);

    const savedMedia = await getRepository(Media).findOneBy({ id: media.id });
    const savedRequest = await getRepository(MediaRequest).findOne({
      where: { id: request.id },
      relations: { seasons: true },
    });
    assert.ok(savedMedia);
    assert.equal(savedRequest?.status, MediaRequestStatus.FAILED);
    assert.equal(
      savedRequest?.failureReason,
      MediaRequestFailureReason.TVDB_SEASON_MISMATCH
    );
    assert.equal(savedRequest?.seasons.length, 1);
    assert.equal(addSeries.mock.callCount(), 0);
    assert.equal(notification.mock.callCount(), 1);
  });

  it('classifies unavailable official TVDB season data without dispatching', async () => {
    configureFallbackSonarr();
    stubTvdbShow(87016, [{ season_number: 1, air_date: '2024-09-24' }]);
    const tvdb = {
      resolveTvdbId: async () => 184874,
      getOfficialSeasons: async () => null,
    };
    mock.method(Tvdb, 'getInstance', async () => tvdb as unknown as Tvdb);
    const addSeries = stubSonarrAddSeries();
    const { request } = await createApprovedTvRequest(87016, [1]);

    await new MediaRequestSubscriber().sendToSonarr(request);

    const savedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(savedRequest.status, MediaRequestStatus.FAILED);
    assert.equal(
      savedRequest.failureReason,
      MediaRequestFailureReason.TVDB_SEASON_DATA_UNVERIFIED
    );
    assert.equal(addSeries.mock.callCount(), 0);
  });

  it('stores a bounded dispatch category instead of provider error text', async () => {
    configureFallbackSonarr();
    stubTvdbShow(87017, [{ season_number: 1, air_date: '2024-09-24' }]);
    const tvdb = {
      resolveTvdbId: async () => undefined,
      getOfficialSeasons: async () => null,
    };
    mock.method(Tvdb, 'getInstance', async () => tvdb as unknown as Tvdb);
    mock.method(SonarrAPI.prototype, 'getSeriesByTmdbId', async () => {
      throw new Error('provider said an internal detail');
    });
    const { request } = await createApprovedTvRequest(87017, [1]);

    await new MediaRequestSubscriber().sendToSonarr(request);

    const savedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(savedRequest.status, MediaRequestStatus.FAILED);
    assert.equal(
      savedRequest.failureReason,
      MediaRequestFailureReason.DISPATCH_FAILED
    );
    assert.notEqual(
      savedRequest.failureReason,
      'provider said an internal detail'
    );
  });

  it('falls back to the selected Sonarr service default for a missing anime profile', async () => {
    const settings = getSettings();
    settings.sonarr = [
      makeSonarrSettings(31, 'primary-sonarr.local', 4, 5, true),
      makeSonarrSettings(32, 'anime-sonarr.local', 7, 8, false),
    ];
    mockAnimeTvShow(7001, 17001);

    let profileLookupUrl: string | undefined;
    let addSeriesUrl: string | undefined;
    let receivedOptions: AddSeriesOptions | undefined;
    mock.method(
      SonarrAPI.prototype,
      'getProfiles',
      async function (this: SonarrAPI, options?: { forceRefresh?: boolean }) {
        profileLookupUrl = Reflect.get(this, 'baseUrl') as string;
        assert.strictEqual(options?.forceRefresh, true);
        return [{ id: 7, name: 'Anime Sonarr Default' }];
      }
    );
    mock.method(
      SonarrAPI.prototype,
      'addSeries',
      async function (this: SonarrAPI, options: AddSeriesOptions) {
        addSeriesUrl = Reflect.get(this, 'baseUrl') as string;
        receivedOptions = options;
        return {
          id: 88,
          title: 'Anime 7001',
          titleSlug: 'anime-7001',
        } as Awaited<ReturnType<SonarrAPI['addSeries']>>;
      }
    );
    mock.method(MediaRequest, 'sendNotification', async () => undefined);

    const { request } = await createApprovedTvRequest(7001, [1], 17001, {
      profileId: 8,
      serverId: 32,
    });
    await new MediaRequestSubscriber().sendToSonarr(request);

    assert.strictEqual(receivedOptions?.profileId, 7);
    assert.match(profileLookupUrl ?? '', /anime-sonarr\.local/);
    assert.strictEqual(addSeriesUrl, profileLookupUrl);
    const savedMedia = await getRepository(Media).findOneByOrFail({
      id: request.media.id,
    });
    assert.strictEqual(savedMedia.serviceId, 32);
  });

  it('falls back to the standard profile when Sonarr profile verification is unavailable', async () => {
    const settings = getSettings();
    settings.sonarr = [makeSonarrSettings(33, 'sonarr.local', 7, 8, true)];
    mockAnimeTvShow(7002, 17002);

    let receivedOptions: AddSeriesOptions | undefined;
    mock.method(SonarrAPI.prototype, 'getProfiles', async () => {
      throw new Error('Sonarr is temporarily unavailable');
    });
    mock.method(
      SonarrAPI.prototype,
      'addSeries',
      async (options: AddSeriesOptions) => {
        receivedOptions = options;
        return {
          id: 89,
          title: 'Anime 7002',
          titleSlug: 'anime-7002',
        } as Awaited<ReturnType<SonarrAPI['addSeries']>>;
      }
    );
    mock.method(MediaRequest, 'sendNotification', async () => undefined);

    const { request } = await createApprovedTvRequest(7002, [1], 17002, {
      profileId: 8,
    });
    await new MediaRequestSubscriber().sendToSonarr(request);

    assert.strictEqual(receivedOptions?.profileId, 7);
  });

  it('keeps a valid anime profile for approved series requests', async () => {
    const settings = getSettings();
    settings.sonarr = [makeSonarrSettings(34, 'sonarr.local', 7, 8, true)];
    mockAnimeTvShow(7003, 17003);

    let receivedOptions: AddSeriesOptions | undefined;
    mock.method(SonarrAPI.prototype, 'getProfiles', async () => [
      { id: 7, name: 'Default' },
      { id: 8, name: 'Anime' },
    ]);
    mock.method(
      SonarrAPI.prototype,
      'addSeries',
      async (options: AddSeriesOptions) => {
        receivedOptions = options;
        return {
          id: 90,
          title: 'Anime 7003',
          titleSlug: 'anime-7003',
        } as Awaited<ReturnType<SonarrAPI['addSeries']>>;
      }
    );
    mock.method(MediaRequest, 'sendNotification', async () => undefined);

    const { request } = await createApprovedTvRequest(7003, [1], 17003, {
      profileId: 8,
    });
    await new MediaRequestSubscriber().sendToSonarr(request);

    assert.strictEqual(receivedOptions?.profileId, 8);
  });

  for (const [requestedFolder, expectedFolder] of [
    [undefined, '/anime'],
    ['/tv', '/anime'],
    ['/custom', '/custom'],
  ] as const) {
    it(`routes anime with requested folder ${requestedFolder} to ${expectedFolder}`, async () => {
      const settings = getSettings();
      settings.sonarr = [
        {
          ...makeSonarrSettings(34, 'sonarr.local', 7, 8, true),
          activeAnimeDirectory: '/anime',
        },
      ];
      mockAnimeTvShow(7004, 17004);
      mock.method(SonarrAPI.prototype, 'getProfiles', async () => [
        { id: 8, name: 'Anime' },
      ]);
      let receivedOptions: AddSeriesOptions | undefined;
      mock.method(
        SonarrAPI.prototype,
        'addSeries',
        async (options: AddSeriesOptions) => {
          receivedOptions = options;
          return {
            id: 91,
            title: 'Anime 7004',
            titleSlug: 'anime-7004',
          } as Awaited<ReturnType<SonarrAPI['addSeries']>>;
        }
      );
      mock.method(MediaRequest, 'sendNotification', async () => undefined);
      const { request } = await createApprovedTvRequest(7004, [1], 17004, {
        profileId: 8,
      });
      if (requestedFolder !== undefined) request.rootFolder = requestedFolder;
      await new MediaRequestSubscriber().sendToSonarr(request);
      assert.equal(receivedOptions?.rootFolderPath, expectedFolder);
    });
  }

  it('passes exact multi-season episode selections to Sonarr', async () => {
    const settings = getSettings();
    settings.sonarr = [
      {
        id: 31,
        name: 'Sonarr',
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
        preventSearch: true,
        tagRequests: false,
        seriesType: 'standard',
        animeSeriesType: 'anime',
        enableSeasonFolders: true,
        monitorNewItems: 'latest',
        overrideRule: [],
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.TV,
        tmdbId: 1400,
        tvdbId: 121362,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    (
      mock.method as (
        object: object,
        methodName: string,
        implementation: () => Promise<unknown>
      ) => unknown
    )(ExternalAPI.prototype, 'get', async () => ({
      id: 1400,
      name: 'Episode Selection Test',
      external_ids: { tvdb_id: 121362 },
      keywords: { results: [] },
      seasons: [0, 1, 3, 4, 5].map((season_number) => ({ season_number })),
    }));

    let receivedOptions: AddSeriesOptions | undefined;
    mock.method(
      SonarrAPI.prototype,
      'addSeries',
      async (options: AddSeriesOptions) => {
        receivedOptions = options;
        return {
          id: 89,
          title: 'Episode Selection Test',
          titleSlug: 'episode-selection-test',
        } as Awaited<ReturnType<SonarrAPI['addSeries']>>;
      }
    );
    mock.method(MediaRequest, 'sendNotification', async () => undefined);

    const request = await getRepository(MediaRequest).save(
      new MediaRequest({
        type: MediaType.TV,
        status: MediaRequestStatus.APPROVED,
        media,
        requestedBy,
        is4k: false,
        seasons: [
          new SeasonRequest({
            seasonNumber: 1,
            episodeNumbers: [2, 4],
            status: MediaRequestStatus.APPROVED,
          }),
          new SeasonRequest({
            seasonNumber: 3,
            status: MediaRequestStatus.APPROVED,
          }),
          new SeasonRequest({
            seasonNumber: 5,
            episodeNumbers: [7, 8],
            status: MediaRequestStatus.APPROVED,
          }),
        ],
      })
    );

    await new MediaRequestSubscriber().sendToSonarr(request);

    assert.deepStrictEqual(receivedOptions?.seasons, [1, 3, 5]);
    assert.deepStrictEqual(receivedOptions?.episodeSelections, [
      { seasonNumber: 1, episodeNumbers: [2, 4] },
      { seasonNumber: 3 },
      { seasonNumber: 5, episodeNumbers: [7, 8] },
    ]);
    assert.strictEqual(receivedOptions?.monitorNewItems, 'none');
    assert.strictEqual(receivedOptions?.enableFutureSeasons, false);
    assert.strictEqual(receivedOptions?.searchNow, false);

    settings.sonarr[0].preventSearch = false;
    const fiveEpisodes = await getRepository(MediaRequest).save(
      new MediaRequest({
        type: MediaType.TV,
        status: MediaRequestStatus.APPROVED,
        media,
        requestedBy,
        is4k: false,
        monitorFutureSeasons: true,
        seasons: [
          new SeasonRequest({
            seasonNumber: 5,
            episodeNumbers: [1, 2, 3, 4, 5],
            status: MediaRequestStatus.APPROVED,
          }),
        ],
      })
    );
    await new MediaRequestSubscriber().sendToSonarr(fiveEpisodes);
    assert.deepStrictEqual(receivedOptions?.episodeSelections, [
      { seasonNumber: 5, episodeNumbers: [1, 2, 3, 4, 5] },
    ]);
    assert.strictEqual(receivedOptions?.monitorNewItems, 'none');
    assert.strictEqual(receivedOptions?.enableFutureSeasons, false);
    assert.strictEqual(receivedOptions?.searchNow, true);
  });

  it('keeps a new Sonarr episode selection in the durable dispatch queue during import', async () => {
    getSettings().sonarr = [makeSonarrSettings(34, 'sonarr.local', 7, 8, true)];
    mockAnimeTvShow(7004, 17004);
    mock.method(SonarrAPI.prototype, 'addSeries', async () => {
      throw new SonarrEpisodeSelectionPendingError(42);
    });
    const { request, media } = await createApprovedTvRequest(7004, [1], 17004);
    request.seasons[0].episodeNumbers = [1];
    request.watchAheadEpisodeCount = 5;

    const outcome = await new MediaRequestSubscriber().sendToSonarr(request);

    assert.deepEqual(outcome, {
      delivered: false,
      retryAfterMs: 5_000,
      retryMode: 'poll',
    });
    const saved = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(saved.status, MediaRequestStatus.APPROVED);
    const savedMedia = await getRepository(Media).findOneByOrFail({
      id: media.id,
    });
    assert.ok(!savedMedia.externalServiceId);
  });

  it('fails a movie request whose explicit Radarr server was removed', async () => {
    const settings = getSettings();
    settings.radarr = [];
    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 1701,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    const request = await getRepository(MediaRequest).save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.APPROVED,
        media,
        requestedBy,
        is4k: false,
        serverId: 404,
      })
    );
    let notificationType: Notification | undefined;
    mock.method(
      MediaRequest,
      'sendNotification',
      async (_request: MediaRequest, _media: Media, type: Notification) => {
        notificationType = type;
      }
    );

    const delivered = await new MediaRequestSubscriber().sendToRadarr(request);

    const saved = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(delivered, true);
    assert.equal(saved.status, MediaRequestStatus.FAILED);
    assert.equal(
      saved.failureReason,
      MediaRequestFailureReason.SERVICE_UNAVAILABLE
    );
    assert.equal(notificationType, Notification.MEDIA_FAILED);
  });

  it('fails an unassigned movie request promptly when no Radarr default exists', async () => {
    const settings = getSettings();
    settings.radarr = [];
    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 1702,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    const request = await getRepository(MediaRequest).save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.APPROVED,
        media,
        requestedBy,
        is4k: false,
      })
    );

    const delivered = await new MediaRequestSubscriber().sendToRadarr(request);

    const saved = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(delivered, true);
    assert.equal(saved.status, MediaRequestStatus.FAILED);
  });

  it('completes a movie request when its selected quality is available', async () => {
    const settings = getSettings();
    settings.radarr = [];
    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 1703,
        serviceId: 404,
        status: MediaStatus.AVAILABLE,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    const request = await getRepository(MediaRequest).save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.APPROVED,
        media,
        requestedBy,
        is4k: false,
        serverId: 404,
      })
    );

    const delivered = await new MediaRequestSubscriber().sendToRadarr(request);

    const saved = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(delivered, true);
    assert.equal(saved.status, MediaRequestStatus.COMPLETED);
  });

  it('does not complete a movie from another destination’s available copy', async () => {
    getSettings().radarr = [];
    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 1708,
        status: MediaStatus.AVAILABLE,
        status4k: MediaStatus.UNKNOWN,
        serviceId: 405,
      })
    );
    const request = await getRepository(MediaRequest).save(
      new MediaRequest({
        type: MediaType.MOVIE,
        status: MediaRequestStatus.APPROVED,
        media,
        requestedBy,
        is4k: false,
        serverId: 404,
      })
    );
    await new MediaRequestSubscriber().sendToRadarr(request);
    const saved = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(saved.status, MediaRequestStatus.FAILED);
    assert.equal(
      saved.failureReason,
      MediaRequestFailureReason.SERVICE_UNAVAILABLE
    );
  });

  it('completes a TV request when every requested season is available', async () => {
    const settings = getSettings();
    settings.sonarr = [];
    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.TV,
        tmdbId: 1704,
        serviceId: 404,
        status: MediaStatus.PARTIALLY_AVAILABLE,
        status4k: MediaStatus.UNKNOWN,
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
        ],
      })
    );
    const request = await getRepository(MediaRequest).save(
      new MediaRequest({
        type: MediaType.TV,
        status: MediaRequestStatus.APPROVED,
        media,
        requestedBy,
        is4k: false,
        serverId: 404,
        seasons: [
          new SeasonRequest({
            seasonNumber: 1,
            status: MediaRequestStatus.APPROVED,
          }),
        ],
      })
    );

    const delivered = await new MediaRequestSubscriber().sendToSonarr(request);

    const saved = await getRepository(MediaRequest).findOneOrFail({
      where: { id: request.id },
      relations: { seasons: true },
    });
    assert.equal(delivered, true);
    assert.equal(saved.status, MediaRequestStatus.COMPLETED);
    assert.equal(saved.seasons[0].status, MediaRequestStatus.COMPLETED);
  });

  it('keeps a fully completed TV request from dispatching its seasons again', async () => {
    getSettings().sonarr = [];
    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.TV,
        tmdbId: 1709,
        status: MediaStatus.PARTIALLY_AVAILABLE,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    const request = await getRepository(MediaRequest).save(
      new MediaRequest({
        type: MediaType.TV,
        status: MediaRequestStatus.FAILED,
        failureReason: MediaRequestFailureReason.SERVICE_UNAVAILABLE,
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
            status: MediaRequestStatus.COMPLETED,
          }),
        ],
      })
    );

    const delivered = await new MediaRequestSubscriber().sendToSonarr(request);
    const saved = await getRepository(MediaRequest).findOneOrFail({
      where: { id: request.id },
      relations: { seasons: true },
    });

    assert.equal(delivered, true);
    assert.equal(saved.status, MediaRequestStatus.COMPLETED);
    assert.equal(saved.failureReason, null);
    assert.deepEqual(
      saved.seasons.map((season) => season.status),
      [MediaRequestStatus.COMPLETED, MediaRequestStatus.COMPLETED]
    );
  });

  it('fails a TV request whose explicit Sonarr server was removed', async () => {
    const settings = getSettings();
    settings.sonarr = [];
    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.TV,
        tmdbId: 1705,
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
    const request = await getRepository(MediaRequest).save(
      new MediaRequest({
        type: MediaType.TV,
        status: MediaRequestStatus.APPROVED,
        media,
        requestedBy,
        is4k: false,
        serverId: 404,
        seasons: [
          new SeasonRequest({
            seasonNumber: 1,
            status: MediaRequestStatus.APPROVED,
          }),
        ],
      })
    );
    let notificationType: Notification | undefined;
    mock.method(
      MediaRequest,
      'sendNotification',
      async (_request: MediaRequest, _media: Media, type: Notification) => {
        notificationType = type;
      }
    );

    const delivered = await new MediaRequestSubscriber().sendToSonarr(request);

    const saved = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(delivered, true);
    assert.equal(saved.status, MediaRequestStatus.FAILED);
    assert.equal(notificationType, Notification.MEDIA_FAILED);
  });

  it('fails an unassigned TV request promptly when no Sonarr default exists', async () => {
    const settings = getSettings();
    settings.sonarr = [];
    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.TV,
        tmdbId: 1706,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    const request = await getRepository(MediaRequest).save(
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

    const delivered = await new MediaRequestSubscriber().sendToSonarr(request);

    const saved = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(delivered, true);
    assert.equal(saved.status, MediaRequestStatus.FAILED);
  });

  it('sends approved music requests to Lidarr and keeps them active until files are confirmed', async () => {
    const settings = getSettings();
    settings.lidarr = [
      {
        id: 10,
        name: 'Lidarr',
        hostname: 'lidarr.local',
        port: 8686,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 7,
        activeProfileName: 'Lossless',
        activeMetadataProfileId: 8,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/music',
        tags: [3],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MUSIC,
        tmdbId: 0,
        mbId: 'release-group-id',
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    await getRepository(MediaRequest).save(request);

    const searchMock = mock.method(
      LidarrAPI.prototype,
      'searchAlbumByMusicBrainzId',
      async () =>
        [
          {
            id: 1,
            mbId: 'release-group-id',
            media_type: 'music',
            album: {
              title: 'Kind of Blue',
              disambiguation: '',
              overview: 'Album overview',
              artistId: 2,
              foreignAlbumId: 'release-group-id',
              duration: 2700,
              albumType: 'Album',
              mediumCount: 1,
              ratings: { votes: 1, value: 10 },
              releaseDate: '1959-08-17',
              genres: ['Jazz'],
              images: [],
              links: [],
              artist: {
                id: 2,
                status: 'continuing',
                ended: false,
                artistName: 'Miles Davis',
                foreignArtistId: 'artist-id',
                tadbId: 0,
                discogsId: 0,
                overview: 'Artist overview',
                artistType: 'Person',
                disambiguation: '',
                links: [],
                images: [],
                genres: ['Jazz'],
                cleanName: 'milesdavis',
                sortName: 'davis miles',
                tags: [],
                added: '2026-01-01T00:00:00Z',
                ratings: { votes: 1, value: 10 },
              },
            },
          },
        ] as unknown as Awaited<
          ReturnType<LidarrAPI['searchAlbumByMusicBrainzId']>
        >
    );
    let addPayload: LidarrAlbumOptions | undefined;
    mock.method(
      LidarrAPI.prototype,
      'addAlbum',
      async (payload: LidarrAlbumOptions) => {
        addPayload = payload;

        return {
          id: 44,
          titleSlug: 'kind-of-blue',
        } as Awaited<ReturnType<LidarrAPI['addAlbum']>>;
      }
    );

    await new MediaRequestSubscriber().sendToLidarr(request);

    assert.strictEqual(
      searchMock.mock.calls[0].arguments[0],
      'release-group-id'
    );
    assert.equal(addPayload?.profileId, 7);
    assert.equal(addPayload?.artist.metadataProfileId, 8);
    assert.equal(addPayload?.artist.rootFolderPath, '/music');
    assert.deepStrictEqual(addPayload?.artist.tags, [3]);

    const savedMedia = await getRepository(Media).findOneByOrFail({
      id: media.id,
    });
    assert.equal(savedMedia.externalServiceId, 44);
    assert.equal(savedMedia.externalServiceSlug, 'kind-of-blue');
    assert.equal(savedMedia.serviceId, 10);
    assert.equal(savedMedia.status, MediaStatus.PROCESSING);

    const savedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(savedRequest.status, MediaRequestStatus.APPROVED);
  });

  it('preserves zero-valued Lidarr profile overrides during dispatch', async () => {
    const settings = getSettings();
    settings.lidarr = [
      {
        id: 0,
        name: 'Lidarr',
        hostname: 'lidarr.local',
        port: 8686,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 7,
        activeProfileName: 'Lossless',
        activeMetadataProfileId: 8,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/music',
        tags: [],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MUSIC,
        tmdbId: 0,
        mbId: 'zero-profile-release-group',
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    request.serverId = 0;
    request.profileId = 0;
    request.metadataProfileId = 0;

    mock.method(LidarrAPI.prototype, 'searchAlbumByMusicBrainzId', async () => [
      {
        album: {
          title: 'Zero Profile Album',
          disambiguation: '',
          overview: 'Album overview',
          artistId: 2,
          foreignAlbumId: 'zero-profile-release-group',
          duration: 2700,
          albumType: 'Album',
          mediumCount: 1,
          ratings: { votes: 1, value: 10 },
          releaseDate: '2026-01-01',
          genres: ['Rock'],
          images: [],
          links: [],
          artist: {
            id: 2,
            status: 'continuing',
            ended: false,
            artistName: 'Zero Profile Artist',
            foreignArtistId: 'artist-id',
            tadbId: 0,
            discogsId: 0,
            overview: 'Artist overview',
            artistType: 'Group',
            disambiguation: '',
            links: [],
            images: [],
            genres: ['Rock'],
            cleanName: 'zeroprofileartist',
            sortName: 'zero profile artist',
            tags: [],
            added: '2026-01-01T00:00:00Z',
            ratings: { votes: 1, value: 10 },
          },
        },
      },
    ]);

    let addPayload: LidarrAlbumOptions | undefined;
    mock.method(
      LidarrAPI.prototype,
      'addAlbum',
      async (payload: LidarrAlbumOptions) => {
        addPayload = payload;

        return {
          id: 45,
          titleSlug: 'zero-profile-album',
        } as Awaited<ReturnType<LidarrAPI['addAlbum']>>;
      }
    );

    await new MediaRequestSubscriber().sendToLidarr(request);

    assert.equal(addPayload?.profileId, 0);
    assert.equal(addPayload?.artist.metadataProfileId, 0);
  });

  it('resolves approved book requests through ISBN before title and stores Readarr identifiers', async () => {
    const settings = getSettings();
    settings.readarr = [
      {
        id: 20,
        name: 'Bookshelf',
        hostname: 'bookshelf.local',
        port: 8787,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Books',
        activeMetadataProfileId: 12,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/books',
        tags: [4],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.OPENLIBRARY,
            value: 'OL45804W',
            canonical: true,
          }),
          new MediaIdentifier({
            provider: MediaIdentifierProvider.ISBN,
            value: '9780441478125',
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    request.serverId = 20;
    request.profileId = 0;
    request.metadataProfileId = 0;

    mock.method(OpenLibraryAPI.prototype, 'getWork', async () => ({
      key: '/works/OL45804W',
      title: 'The Left Hand of Darkness',
    }));

    const lookupTerms: string[] = [];
    const localBookLookups: LocalBookTitleOptions[] = [];
    localBookTitleResolver = async (options) => {
      localBookLookups.push(options);
      return undefined;
    };
    mock.method(ReadarrAPI.prototype, 'lookupBook', async (term: string) => {
      lookupTerms.push(term);

      if (term === '9780441478125') {
        return [];
      }

      return [
        {
          title: 'The Left Hand of Darkness',
          foreignBookId: 'readarr-work-id',
          titleSlug: 'left-hand-darkness',
          author: {
            foreignAuthorId: 'le-guin-author-id',
            authorName: 'Ursula K. Le Guin',
          },
          editions: [
            {
              foreignEditionId: 'edition-id',
              title: 'The Left Hand of Darkness',
              isbn13: '9780441478125',
              monitored: true,
            },
          ],
        },
      ] as ReadarrBookLookupResult[];
    });
    let addPayload: ReadarrBookOptions | undefined;
    mock.method(
      ReadarrAPI.prototype,
      'addBook',
      async (payload: ReadarrBookOptions) => {
        addPayload = payload;

        // Opening the book details can populate search metadata while the
        // request is waiting for the provider to accept the book.
        await getRepository(MediaSearchMetadata).insert({
          mediaId: media.id,
          title: 'The Left Hand of Darkness',
          provider: 'Open Library',
        });

        return {
          ...payload,
          id: 55,
          titleSlug: 'left-hand-darkness',
        };
      }
    );
    mock.method(notificationManager, 'sendNotification', () => undefined);

    const warnings = mock.method(logger, 'warn', () => undefined);
    const dispatch = await new MediaRequestSubscriber().sendToReadarr(request);
    assert.equal(
      dispatch,
      undefined,
      JSON.stringify(warnings.mock.calls.map(({ arguments: args }) => args))
    );
    await new MediaRequestSubscriber().sendToReadarr(request);

    assert.deepStrictEqual(lookupTerms, [
      '9780441478125',
      'isbn:9780441478125',
    ]);
    assert.equal(localBookLookups.length, 1);
    assert.equal(localBookLookups[0].title, 'The Left Hand of Darkness');
    assert.equal(addPayload?.qualityProfileId, 0);
    assert.equal(addPayload?.foreignBookId, 'readarr-work-id');
    assert.equal(addPayload?.mediaType, 'ebook');
    assert.equal(addPayload?.metadataProfileId, 0);
    assert.equal(addPayload?.rootFolderPath, '/books');
    assert.deepStrictEqual(addPayload?.tags, [4]);
    assert.equal(addPayload?.addOptions?.searchForNewBook, true);
    assert.equal(addPayload?.author?.monitorNewItems, 'none');
    assert.deepStrictEqual(addPayload?.author?.addOptions?.booksToMonitor, [
      'readarr-work-id',
    ]);

    const savedMedia = await getRepository(Media).findOneByOrFail({
      id: media.id,
    });
    assert.equal(savedMedia.externalServiceId, 55);
    assert.equal(savedMedia.externalServiceSlug, 'left-hand-darkness');
    assert.equal(savedMedia.serviceId, 20);
    const metadata = await getRepository(MediaSearchMetadata).findOneByOrFail({
      mediaId: media.id,
    });
    assert.equal(metadata.provider, 'Open Library');
    assert.equal(metadata.author, 'Ursula K. Le Guin');
    const storedIdentifiers = await getRepository(MediaIdentifier).find({
      where: {
        provider: MediaIdentifierProvider.READARR,
        value: 'readarr-work-id',
      },
      relations: { media: true },
    });
    assert.equal(storedIdentifiers.length, 1);
    assert.equal(storedIdentifiers[0].media?.id, media.id);

    const savedSearch = await getRepository(BookRequestSearch).findOneByOrFail({
      requestId: request.id,
      format: 'ebook',
    });
    assert.equal(savedSearch.serviceId, 20);
    assert.equal(savedSearch.bookId, 55);
    assert.equal(savedSearch.commandId, null);
    assert.equal(savedSearch.state, 'monitoring');
    assert.equal(savedSearch.providerManagedSearch, true);
    assert.equal(startedBookSearches, 0);

    const savedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(savedRequest.status, MediaRequestStatus.APPROVED);
  });

  it('records a second identical book dispatch failure after a manual retry', async () => {
    const media = await getRepository(Media).save(
      new Media({ mediaType: MediaType.BOOK, tmdbId: 0 })
    );
    const request = await createApprovedRequest(media, await getRequester());
    const subscriber = new MediaRequestSubscriber();
    const repository = getRepository(MediaRequest);
    await getRepository(RequestDispatchOutbox).save(
      new RequestDispatchOutbox({
        requestId: request.id,
        attempts: 0,
        claimToken: 'claimed-book-dispatch',
      })
    );

    await repository.save(request);
    assert.equal(
      await subscriber.sendToReadarr(request),
      READARR_FAILED_RETRY_DELAY_MS
    );
    request.status = MediaRequestStatus.APPROVED;
    await repository.save(request);
    await recordRequestRetry(request.id);
    assert.equal(
      await subscriber.sendToReadarr(request),
      READARR_FAILED_RETRY_DELAY_MS
    );

    const events = await getRepository(MediaRequestStatusEvent).find({
      where: { requestId: request.id },
      order: { id: 'ASC' },
    });
    const failures = events.filter(
      (event) => event.stage === RequestStatusStage.FAILED
    );
    const retry = events.find((event) => event.messageKey === 'requestRetried');
    assert.ok(retry);
    assert.equal(failures.length, 2);
    assert.equal(failures[0].attempt + 1, retry.attempt);
    assert.equal(failures[1].attempt, retry.attempt);
    assert.equal(events.at(-1)?.id, failures[1].id);
  });

  it('reuses a local Chaptarr book by its stored metadata title before remote lookup', async () => {
    getSettings().readarr = [
      {
        id: 20,
        name: 'Chaptarr',
        hostname: 'chaptarr.local',
        port: 8787,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Books',
        activeMetadataProfileId: 12,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/books',
        tags: [],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.BOOKSHELF,
            value: makeBookshelfBookId(20, 'work-42'),
            canonical: true,
          }),
        ],
      })
    );
    await getRepository(MediaSearchMetadata).save(
      Object.assign(new MediaSearchMetadata(), {
        mediaId: media.id,
        title: 'Winteraustern',
        searchText: 'winteraustern',
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    request.serverId = 20;

    const localBookLookups: LocalBookTitleOptions[] = [];
    localBookTitleResolver = async (options) => {
      localBookLookups.push(options);
      return {
        id: 42,
        title: 'Winteraustern',
        titleSlug: 'winteraustern',
        foreignBookId: 'work-42',
        mediaType: 'ebook',
        editions: [
          {
            foreignEditionId: 'edition-42',
            title: 'Winteraustern',
            monitored: false,
          },
        ],
      };
    };
    mock.method(
      ReadarrAPI.prototype,
      'lookupBookByProviderIdentity',
      async () => []
    );
    const remoteLookup = mock.method(
      ReadarrAPI.prototype,
      'lookupBook',
      async () => {
        throw new Error('A local exact match should avoid remote lookup.');
      }
    );
    let addPayload: ReadarrBookOptions | undefined;
    mock.method(
      ReadarrAPI.prototype,
      'addBook',
      async (payload: ReadarrBookOptions) => {
        addPayload = payload;
        return { ...payload, id: 42, titleSlug: 'winteraustern' };
      }
    );

    await new MediaRequestSubscriber().sendToReadarr(request);

    assert.equal(localBookLookups.length, 1);
    assert.equal(localBookLookups[0].title, 'Winteraustern');
    assert.equal(remoteLookup.mock.callCount(), 0);
    assert.equal(addPayload?.id, 42);
    assert.equal(addPayload?.foreignBookId, 'work-42');
  });

  it('dispatches a both-format Bindery request once with explicit format intent', async () => {
    getSettings().readarr = [
      {
        id: 22,
        name: 'Bindery',
        hostname: 'bindery.local',
        port: 8787,
        apiKey: 'bindery-key',
        useSsl: false,
        baseUrl: '',
        externalUrl: '',
        activeProfileId: 0,
        activeProfileName: 'Bindery managed',
        activeMetadataProfileId: 0,
        activeMetadataProfileName: 'Bindery managed',
        activeDirectory: '/',
        tags: [],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: true,
        tagRequests: false,
        overrideRule: [],
        backend: 'bindery',
        serviceType: 'both',
      },
    ];
    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.OPENLIBRARY,
            value: 'OL45804W',
            canonical: true,
          }),
          new MediaIdentifier({
            provider: MediaIdentifierProvider.ISBN,
            value: '9780441478125',
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    request.bookFormat = 'both';
    request.serverId = 22;
    mock.method(OpenLibraryAPI.prototype, 'getWork', async () => ({
      key: '/works/OL45804W',
      title: 'The Left Hand of Darkness',
    }));
    mock.method(BinderyAPI.prototype, 'getSystemStatus', async () => ({}));
    mock.method(
      BinderyAPI.prototype,
      'getPrimaryMetadataProvider',
      async () => 'openlibrary'
    );
    const addCalls: BinderyAddBookOptions[] = [];
    mock.method(
      BinderyAPI.prototype,
      'addBook',
      async (options: BinderyAddBookOptions) => {
        addCalls.push(options);
        return {
          id: 42,
          foreignBookId: 'OL45804W',
          title: 'The Left Hand of Darkness',
          titleSlug: 'left-hand-darkness',
        } satisfies BinderyBook;
      }
    );

    await new MediaRequestSubscriber().sendToReadarr(request);

    assert.deepEqual(addCalls, [
      {
        foreignBookId: 'OL45804W',
        mediaType: 'both',
        searchOnAdd: true,
      },
    ]);
    const savedMedia = await getRepository(Media).findOneByOrFail({
      id: media.id,
    });
    assert.equal(savedMedia.serviceId, 22);
    assert.equal(savedMedia.externalServiceId, 42);
    assert.equal(savedMedia.audiobookServiceId, 22);
    assert.equal(savedMedia.audiobookExternalServiceId, 42);
    const operations = await getRepository(BookRequestSearch).findBy({
      requestId: request.id,
    });
    assert.deepEqual(
      operations
        .map(({ format, serviceId, state }) => ({
          format,
          serviceId,
          state,
        }))
        .sort((left, right) => left.format.localeCompare(right.format)),
      [
        { format: 'audiobook', serviceId: 22, state: 'monitoring' },
        { format: 'ebook', serviceId: 22, state: 'monitoring' },
      ]
    );
    const savedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(savedRequest.status, MediaRequestStatus.APPROVED);
    assert.deepEqual(
      savedRequest.serviceTargets
        ?.map(({ format, serverId }) => ({
          format,
          serverId,
        }))
        .sort((left, right) => left.format.localeCompare(right.format)),
      [
        { format: 'audiobook', serverId: 22 },
        { format: 'ebook', serverId: 22 },
      ]
    );
  });

  it('uses Bindery requester ownership only when status advertises the feature', async () => {
    getSettings().readarr = [
      {
        id: 23,
        name: 'Bindery',
        hostname: 'bindery.local',
        port: 8787,
        apiKey: 'bindery-key',
        useSsl: false,
        baseUrl: '',
        externalUrl: '',
        activeProfileId: 0,
        activeProfileName: 'Bindery managed',
        activeMetadataProfileId: 0,
        activeMetadataProfileName: 'Bindery managed',
        activeDirectory: '/',
        tags: [],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: true,
        tagRequests: false,
        overrideRule: [],
        backend: 'bindery',
        binderyUserMappings: { '2': 7 },
        serviceType: 'ebook',
      },
    ];
    const requestedBy = await getRequester();
    requestedBy.username = 'Victim';
    requestedBy.plexUsername = 'unrelated-user';
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.OPENLIBRARY,
            value: 'OL45804W',
            canonical: true,
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    mock.method(OpenLibraryAPI.prototype, 'getWork', async () => ({
      key: '/works/OL45804W',
      title: 'The Left Hand of Darkness',
    }));
    mock.method(BinderyAPI.prototype, 'getSystemStatus', async () => ({
      features: { requestsForUser: true },
    }));
    mock.method(
      BinderyAPI.prototype,
      'getPrimaryMetadataProvider',
      async () => 'openlibrary'
    );
    mock.method(BinderyAPI.prototype, 'getUsers', async () => [
      { id: 7, username: 'explicitly-mapped-reader' },
      { id: 8, username: 'victim' },
    ]);
    let requestPayload:
      { options: BinderyAddBookOptions; forUser: number } | undefined;
    mock.method(
      BinderyAPI.prototype,
      'createUserRequest',
      async (options: BinderyAddBookOptions, forUser: number) => {
        requestPayload = { options, forUser };
        return {
          id: 91,
          kind: 'book',
          foreignId: options.foreignBookId,
          mediaType: options.mediaType,
          status: 'pending',
        };
      }
    );
    mock.method(BinderyAPI.prototype, 'addBook', async () => {
      throw new Error('the direct owner fallback must not be used');
    });

    await new MediaRequestSubscriber().sendToReadarr(request);

    assert.deepEqual(requestPayload, {
      options: {
        foreignBookId: 'OL45804W',
        mediaType: 'ebook',
        searchOnAdd: true,
      },
      forUser: 7,
    });
    const operation = await getRepository(BookRequestSearch).findOneByOrFail({
      requestId: request.id,
      format: 'ebook',
    });
    assert.equal(operation.state, 'pending');
    assert.equal(operation.pendingId, null);
    assert.equal(operation.providerBookId, 'OL45804W');
    assert.equal(operation.binderyRequestId, 91);
  });

  it('dispatches a fresh Bindery request after its primary provider setting returns 404', async (context) => {
    getSettings().readarr = [
      {
        id: 23,
        name: 'Bindery',
        hostname: '127.0.0.1',
        port: 8787,
        apiKey: 'bindery-key',
        useSsl: false,
        baseUrl: '',
        externalUrl: '',
        activeProfileId: 0,
        activeProfileName: 'Bindery managed',
        activeMetadataProfileId: 0,
        activeMetadataProfileName: 'Bindery managed',
        activeDirectory: '/',
        tags: [],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: true,
        tagRequests: false,
        overrideRule: [],
        backend: 'bindery',
        binderyUserMappings: { '2': 7 },
        serviceType: 'ebook',
      },
    ];
    const requestedBy = await getRequester();
    requestedBy.username = 'Victim';
    requestedBy.plexUsername = 'unrelated-user';
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.OPENLIBRARY,
            value: 'OL45804W',
            canonical: true,
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    const notification = mock.method(
      notificationManager,
      'sendNotificationIntent',
      async () => undefined
    );
    mock.method(OpenLibraryAPI.prototype, 'getWork', async () => ({
      key: '/works/OL45804W',
      title: 'The Left Hand of Darkness',
    }));
    let requestPayload: unknown;
    const paths: string[] = [];
    const server = createServer(async (incoming, response) => {
      assert.equal(incoming.headers['x-api-key'], 'bindery-key');
      paths.push(incoming.url ?? '');
      response.setHeader('Content-Type', 'application/json');
      if (incoming.url === '/api/v1/setting/metadata.primary_provider') {
        response.statusCode = 404;
        response.end(JSON.stringify({ error: 'setting not found' }));
      } else if (incoming.url === '/api/v1/system/status') {
        response.end(JSON.stringify({ features: { requestsForUser: true } }));
      } else if (incoming.url === '/api/v1/auth/users') {
        response.end(
          JSON.stringify([
            { id: 7, username: 'explicitly-mapped-reader' },
            { id: 8, username: 'victim' },
          ])
        );
      } else if (
        incoming.url === '/api/v1/requests' &&
        incoming.method === 'POST'
      ) {
        const chunks: Buffer[] = [];
        for await (const chunk of incoming) chunks.push(Buffer.from(chunk));
        requestPayload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        response.statusCode = 201;
        response.end(
          JSON.stringify({
            id: 91,
            kind: 'book',
            foreignId: 'OL45804W',
            mediaType: 'ebook',
            status: 'pending',
          })
        );
      } else {
        response.statusCode = 500;
        response.end(JSON.stringify({ error: 'unexpected fixture call' }));
      }
    });
    server.listen(0, '127.0.0.1');
    context.after(async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve()))
      );
    });
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    getSettings().readarr[0].port = address.port;

    await new MediaRequestSubscriber().sendToReadarr(request);

    assert.deepEqual(requestPayload, {
      kind: 'book',
      foreignId: 'OL45804W',
      mediaType: 'ebook',
      forUser: 7,
    });
    assert.ok(paths.includes('/api/v1/setting/metadata.primary_provider'));
    assert.ok(!paths.some((path) => path.includes('/author/book')));
    const operation = await getRepository(BookRequestSearch).findOneByOrFail({
      requestId: request.id,
      format: 'ebook',
    });
    assert.equal(operation.state, 'pending');
    assert.equal(operation.pendingId, null);
    assert.equal(operation.providerBookId, 'OL45804W');
    assert.equal(operation.binderyRequestId, 91);
    assert.equal(
      (await getRepository(MediaRequest).findOneByOrFail({ id: request.id }))
        .status,
      MediaRequestStatus.APPROVED
    );
    assert.ok(
      !notification.mock.calls.some(
        (call) => call.arguments[0] === Notification.MEDIA_AVAILABLE
      )
    );
    const subscriber = new MediaRequestSubscriber();
    assert.deepEqual(await subscriber.dispatchRequestById(request.id), {
      delivered: true,
    });
    assert.equal(paths.filter((path) => path === '/api/v1/requests').length, 1);
    enqueuedRequestIds = [];
    await subscriber.retryApprovedReadarrRequests(1);
    assert.deepEqual(enqueuedRequestIds, []);
  });

  it('dispatches a both-format book request through LazyLibrarian with separate file evidence', async () => {
    getSettings().readarr = [
      {
        id: 23,
        name: 'LazyLibrarian',
        hostname: 'books.local',
        port: 3000,
        apiKey: 'secret',
        useSsl: false,
        activeProfileId: 0,
        activeProfileName: 'LazyLibrarian managed',
        activeDirectory: '/',
        tags: [],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: true,
        tagRequests: false,
        overrideRule: [],
        backend: 'lazylibrarian',
        serviceType: 'both',
      },
    ];
    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.OPENLIBRARY,
            value: 'OL45804W',
            canonical: true,
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    request.bookFormat = 'both';
    await getRepository(MediaRequest).save(request);
    mock.method(OpenLibraryAPI.prototype, 'getWork', async () => ({
      key: '/works/OL45804W',
      title: 'The Left Hand of Darkness',
    }));

    const submit = mock.method(
      LazyLibrarianAPI.prototype,
      'requestBook',
      async () => ({
        id: 'gb_23',
        title: 'The Left Hand of Darkness',
        ebook: 'open',
        audiobook: 'wanted',
      })
    );
    await new MediaRequestSubscriber().sendToReadarr(request);
    assert.deepEqual(
      submit.mock.calls.map((call) => call.arguments[1]).sort(),
      ['audiobook', 'ebook']
    );
    const operations = await getRepository(BookRequestSearch).find({
      where: { requestId: request.id },
      order: { format: 'ASC' },
    });
    assert.deepEqual(
      operations.map((row) => [row.format, row.providerBookId, row.state]),
      [
        ['audiobook', 'gb_23', 'monitoring'],
        ['ebook', 'gb_23', 'available'],
      ]
    );
    const saved = await getRepository(Media).findOneByOrFail({ id: media.id });
    assert.equal(saved.audiobookExternalServiceSlug, 'gb_23');
    assert.deepEqual(saved.availableEbookServiceIds, [23]);
    assert.equal(
      (await getRepository(MediaRequest).findOneByOrFail({ id: request.id }))
        .status,
      MediaRequestStatus.APPROVED
    );
  });

  it('dispatches a both-format book request through BookOrbit as one pair', async () => {
    getSettings().readarr = [
      {
        id: 23,
        name: 'BookOrbit',
        hostname: 'books.local',
        port: 3000,
        apiKey: 'secret',
        bookorbitUsername: 'requester',
        useSsl: false,
        activeProfileId: 0,
        activeProfileName: 'BookOrbit managed',
        activeDirectory: '/',
        tags: [],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: true,
        tagRequests: false,
        overrideRule: [],
        backend: 'bookorbit',
        serviceType: 'both',
      },
    ];
    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.OPENLIBRARY,
            value: 'OL45804W',
            canonical: true,
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    request.bookFormat = 'both';
    await getRepository(MediaRequest).save(request);
    mock.method(OpenLibraryAPI.prototype, 'getWork', async () => ({
      key: '/works/OL45804W',
      title: 'The Left Hand of Darkness',
    }));
    let payload: unknown;
    const submit = mock.method(
      BookOrbitAPI.prototype,
      'submitPair',
      async (input: Parameters<BookOrbitAPI['submitPair']>[0]) => {
        payload = input;
        return {
          ebook: {
            id: 91,
            userId: 4,
            mediaKind: 'ebook' as const,
            status: 'pending' as const,
            matchedBookId: 81,
          },
          audiobook: {
            id: 92,
            userId: 4,
            mediaKind: 'audiobook' as const,
            status: 'pending' as const,
            matchedBookId: 82,
          },
        };
      }
    );
    await new MediaRequestSubscriber().sendToReadarr(request);
    assert.equal(submit.mock.callCount(), 1);
    assert.deepEqual(payload, {
      title: 'The Left Hand of Darkness',
      authors: [],
      providerKey: 'openlibrary',
      providerId: 'OL45804W',
    });
    const operations = await getRepository(BookRequestSearch).find({
      where: { requestId: request.id },
      order: { format: 'ASC' },
    });
    assert.deepEqual(
      operations.map((item) => [
        item.format,
        item.bookorbitRequestId,
        item.state,
      ]),
      [
        ['audiobook', 92, 'pending'],
        ['ebook', 91, 'pending'],
      ]
    );
    const linkedMedia = await getRepository(Media).findOneByOrFail({
      id: media.id,
    });
    assert.equal(linkedMedia.serviceId, 23);
    assert.equal(linkedMedia.externalServiceId, 81);
    assert.equal(linkedMedia.audiobookServiceId, 23);
    assert.equal(linkedMedia.audiobookExternalServiceId, 82);
    assert.equal(
      (await getRepository(MediaRequest).findOneByOrFail({ id: request.id }))
        .status,
      MediaRequestStatus.APPROVED
    );
  });

  it('does not infer Bindery ownership from a requester-editable display name', async () => {
    getSettings().readarr = [
      {
        id: 23,
        name: 'Bindery',
        hostname: 'bindery.local',
        port: 8787,
        apiKey: 'bindery-key',
        useSsl: false,
        baseUrl: '',
        externalUrl: '',
        activeProfileId: 0,
        activeProfileName: 'Bindery managed',
        activeMetadataProfileId: 0,
        activeMetadataProfileName: 'Bindery managed',
        activeDirectory: '/',
        tags: [],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: true,
        tagRequests: false,
        overrideRule: [],
        backend: 'bindery',
        serviceType: 'ebook',
      },
    ];
    const requestedBy = await getRequester();
    requestedBy.username = 'Victim';
    requestedBy.plexUsername = 'unrelated-user';
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.OPENLIBRARY,
            value: 'OL45804W',
            canonical: true,
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    mock.method(OpenLibraryAPI.prototype, 'getWork', async () => ({
      key: '/works/OL45804W',
      title: 'The Left Hand of Darkness',
    }));
    mock.method(BinderyAPI.prototype, 'getSystemStatus', async () => ({
      features: { requestsForUser: true },
    }));
    mock.method(
      BinderyAPI.prototype,
      'getPrimaryMetadataProvider',
      async () => 'openlibrary'
    );
    mock.method(BinderyAPI.prototype, 'getUsers', async () => [
      { id: 7, username: 'victim' },
    ]);
    let requestPayload:
      { options: BinderyAddBookOptions; forUser: number } | undefined;
    mock.method(
      BinderyAPI.prototype,
      'createUserRequest',
      async (options: BinderyAddBookOptions, forUser: number) => {
        requestPayload = { options, forUser };
        return {
          id: 91,
          kind: 'book',
          foreignId: options.foreignBookId,
          mediaType: options.mediaType,
          status: 'pending',
        };
      }
    );
    mock.method(BinderyAPI.prototype, 'addBook', async () => {
      throw new Error('the direct owner fallback must not be used');
    });

    await new MediaRequestSubscriber().sendToReadarr(request);

    assert.equal(
      requestPayload,
      undefined,
      'display names must not authorize another Bindery account'
    );
  });

  it('does not create an admin-owned Bindery item when advertised user mapping fails', async () => {
    getSettings().readarr = [
      {
        id: 24,
        name: 'Bindery',
        hostname: 'bindery.local',
        port: 8787,
        apiKey: 'bindery-key',
        useSsl: false,
        activeProfileId: 0,
        activeProfileName: 'Bindery managed',
        activeMetadataProfileId: 0,
        activeMetadataProfileName: 'Bindery managed',
        activeDirectory: '/',
        tags: [],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: true,
        tagRequests: false,
        overrideRule: [],
        backend: 'bindery',
        serviceType: 'ebook',
      },
    ];
    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.OPENLIBRARY,
            value: 'OL45804W',
            canonical: true,
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    mock.method(OpenLibraryAPI.prototype, 'getWork', async () => ({
      key: '/works/OL45804W',
      title: 'The Left Hand of Darkness',
    }));
    mock.method(BinderyAPI.prototype, 'getSystemStatus', async () => ({
      features: { requestsForUser: true },
    }));
    mock.method(
      BinderyAPI.prototype,
      'getPrimaryMetadataProvider',
      async () => 'openlibrary'
    );
    mock.method(BinderyAPI.prototype, 'getUsers', async () => []);
    mock.method(BinderyAPI.prototype, 'addBook', async () => {
      throw new Error('must not fall back to an admin-owned item');
    });

    const retryDelay = await new MediaRequestSubscriber().sendToReadarr(
      request
    );

    assert.equal(retryDelay, READARR_FAILED_RETRY_DELAY_MS);
    assert.equal(await getRepository(BookRequestSearch).count(), 0);
    const savedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(savedRequest.status, MediaRequestStatus.FAILED);
  });

  it('blocks a previously approved edition if provider language is now disallowed', async (t) => {
    const settings = getSettings();
    const original = structuredClone(settings.metadataSettings);
    settings.metadataSettings = { ...original, allowedBookLanguages: ['eng'] };
    t.after(() => {
      settings.replaceSection('metadataSettings', original);
    });
    settings.readarr = [
      {
        id: 20,
        name: 'Bookshelf',
        hostname: 'bookshelf.local',
        port: 8787,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Books',
        activeMetadataProfileId: 12,
        activeDirectory: '/books',
        tags: [],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      },
    ];
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.BOOKSHELF,
            value: makeBookshelfBookId(20, 'work-1'),
            canonical: true,
          }),
        ],
      })
    );
    const req = await createApprovedRequest(media, await getRequester());
    req.bookFormat = 'ebook';
    req.preferredEditionId = 'selected';
    mock.method(ReadarrAPI.prototype, 'lookupBook', async () => [
      {
        foreignBookId: 'work-1',
        title: 'A Book',
        author: { foreignAuthorId: 'author-1', authorName: 'Author' },
        editions: [
          {
            foreignEditionId: 'selected',
            title: 'A Book',
            monitored: true,
            language: 'Spanish',
          },
        ],
      },
    ]);
    mock.method(
      ReadarrAPI.prototype,
      'lookupBookByProviderIdentity',
      async () => ({
        foreignBookId: 'work-1',
        title: 'A Book',
        author: { foreignAuthorId: 'author-1', authorName: 'Author' },
        editions: [
          {
            foreignEditionId: 'selected',
            title: 'A Book',
            monitored: true,
            language: 'Spanish',
          },
        ],
      })
    );
    const warnings = mock.method(logger, 'warn', () => undefined);
    const add = mock.method(ReadarrAPI.prototype, 'addBook', async () => {
      throw new Error('must not dispatch');
    });
    await new MediaRequestSubscriber().sendToReadarr(req);
    assert.equal(add.mock.callCount(), 0);
    const saved = await getRepository(MediaRequest).findOneOrFail({
      where: { id: req.id },
    });
    assert.equal(saved.status, MediaRequestStatus.FAILED);
    assert.match(
      JSON.stringify(warnings.mock.calls.map((call) => call.arguments)),
      /edition language is unknown or disallowed/i
    );
  });

  it('dispatches a bare Hardcover edition id against qualified lookup editions', async () => {
    // Narrator lists offer the library catalog's bare id (31923605) while the
    // Chaptarr provider lookup qualifies the same edition (hc:31923605).
    const settings = getSettings();
    settings.readarr = [
      {
        id: 20,
        name: 'Bookshelf',
        hostname: 'bookshelf.local',
        port: 8787,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Audiobooks',
        activeMetadataProfileId: 12,
        activeDirectory: '/audiobooks',
        tags: [],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'audiobook',
      },
    ];
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.BOOKSHELF,
            value: makeBookshelfBookId(20, 'hc:446681'),
            canonical: true,
          }),
        ],
      })
    );
    const req = await createApprovedRequest(media, await getRequester());
    req.bookFormat = 'audiobook';
    req.preferredEditionId = '31923605';
    req.editionPolicy = 'only';
    const lookupResult = {
      id: 2279,
      foreignBookId: 'hc:446681',
      title: 'Dungeon Crawler Carl',
      author: { foreignAuthorId: 'hc:author-1', authorName: 'Matt Dinniman' },
      editions: [
        {
          foreignEditionId: 'hc:31285035',
          title: 'Dungeon Crawler Carl (full cast)',
          monitored: true,
          language: 'English',
        },
        {
          foreignEditionId: 'hc:31923605',
          title: 'Dungeon Crawler Carl',
          monitored: false,
          language: 'English',
        },
      ],
    } as ReadarrBookLookupResult;
    mock.method(ReadarrAPI.prototype, 'lookupBook', async () => [lookupResult]);
    mock.method(
      ReadarrAPI.prototype,
      'lookupBookByProviderIdentity',
      async () => lookupResult
    );
    const add = mock.method(
      ReadarrAPI.prototype,
      'addBook',
      async (payload: ReadarrBookOptions) =>
        ({
          ...payload,
          id: 2279,
          titleSlug: '446681',
        }) as Awaited<ReturnType<ReadarrAPI['addBook']>>
    );
    mock.method(notificationManager, 'sendNotification', () => undefined);

    await new MediaRequestSubscriber().sendToReadarr(req);

    assert.equal(add.mock.callCount(), 1);
    const payload = add.mock.calls[0].arguments[0] as ReadarrBookOptions;
    assert.equal(payload.useRequestedEdition, true);
    assert.deepEqual(
      payload.editions?.map((edition) => [
        edition.foreignEditionId,
        edition.monitored,
      ]),
      [
        ['hc:31285035', false],
        ['hc:31923605', true],
      ]
    );
    const saved = await getRepository(MediaRequest).findOneOrFail({
      where: { id: req.id },
    });
    assert.notEqual(saved.status, MediaRequestStatus.FAILED);
  });

  it('expands Bookshelf lookup to OpenLibrary edition ISBNs when canonical lookup misses', async () => {
    const settings = getSettings();
    settings.readarr = [
      {
        id: 20,
        name: 'Bookshelf',
        hostname: 'bookshelf.local',
        port: 8787,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Books',
        activeMetadataProfileId: 12,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/books',
        tags: [4],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.OPENLIBRARY,
            value: 'OL27448W',
            canonical: true,
          }),
          new MediaIdentifier({
            provider: MediaIdentifierProvider.ISBN,
            value: '9780000000000',
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);

    mock.method(OpenLibraryAPI.prototype, 'getWork', async () => ({
      key: '/works/OL27448W',
      title: 'The Lord of the Rings',
      authors: [{ author: { key: '/authors/OL26320A' } }],
    }));
    mock.method(OpenLibraryAPI.prototype, 'getAuthor', async () => ({
      key: '/authors/OL26320A',
      name: 'J.R.R. Tolkien',
    }));
    mock.method(OpenLibraryAPI.prototype, 'getWorkEditions', async () => ({
      size: 1,
      entries: [
        {
          key: '/books/OL1M',
          title: 'The Lord of the Rings',
          isbn_13: ['9780007124015'],
        },
      ],
    }));
    mock.method(WikidataAPI.prototype, 'getCanonicalBookTerms', async () => []);

    const lookupTerms: string[] = [];
    mock.method(ReadarrAPI.prototype, 'lookupBook', async (term: string) => {
      lookupTerms.push(term);

      if (term !== 'isbn:9780007124015') {
        return [];
      }

      return [
        {
          title: 'The Lord of the Rings',
          foreignBookId: 'readarr-expanded-id',
          titleSlug: 'lord-of-the-rings',
          author: {
            foreignAuthorId: 'tolkien-author-id',
            authorName: 'J.R.R. Tolkien',
          },
          editions: [
            {
              foreignEditionId: 'expanded-edition-id',
              title: 'The Lord of the Rings',
              isbn13: '9780007124015',
              monitored: true,
            },
          ],
        },
      ] as ReadarrBookLookupResult[];
    });
    let addPayload: ReadarrBookOptions | undefined;
    mock.method(
      ReadarrAPI.prototype,
      'addBook',
      async (payload: ReadarrBookOptions) => {
        addPayload = payload;

        return {
          ...payload,
          id: 56,
          titleSlug: 'lord-of-the-rings',
        };
      }
    );

    await new MediaRequestSubscriber().sendToReadarr(request);

    assert.deepStrictEqual(lookupTerms, [
      '9780000000000',
      'isbn:9780000000000',
      'The Lord of the Rings',
      'The Lord of the Rings J.R.R. Tolkien',
      'J.R.R. Tolkien The Lord of the Rings',
      'isbn:9780007124015',
    ]);
    assert.equal(addPayload?.foreignBookId, 'readarr-expanded-id');

    const savedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(savedRequest.status, MediaRequestStatus.APPROVED);
  });

  it('rejects unrelated Bookshelf title results before dispatch', async () => {
    const settings = getSettings();
    settings.readarr = [
      {
        id: 20,
        name: 'Bookshelf',
        hostname: 'bookshelf.local',
        port: 8787,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Books',
        activeMetadataProfileId: 12,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/books',
        tags: [4],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      },
    ];

    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.OPENLIBRARY,
            value: 'OL27448W',
            canonical: true,
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, await getRequester());
    mock.method(OpenLibraryAPI.prototype, 'getWork', async () => ({
      key: '/works/OL27448W',
      title: 'Fram over Polhavet',
      authors: [{ author: { key: '/authors/OL123A' } }],
    }));
    mock.method(OpenLibraryAPI.prototype, 'getAuthor', async () => ({
      key: '/authors/OL123A',
      name: 'Fridtjof Nansen',
    }));
    mock.method(OpenLibraryAPI.prototype, 'getWorkEditions', async () => ({
      size: 0,
      entries: [],
    }));
    mock.method(WikidataAPI.prototype, 'getCanonicalBookTerms', async () => []);

    const lookupTerms: string[] = [];
    mock.method(ReadarrAPI.prototype, 'lookupBook', async (term: string) => {
      lookupTerms.push(term);
      return [
        {
          id: 375634,
          title: 'Sapiens: A Brief History of Humankind',
          foreignBookId: 'hc:375634',
          author: {
            foreignAuthorId: 'hc:author-375634',
            authorName: 'Yuval Noah Harari',
          },
          editions: [{ foreignEditionId: 'hc:edition-375634' }],
        },
      ];
    });
    const addBook = mock.method(ReadarrAPI.prototype, 'addBook', async () => {
      throw new Error('Unrelated Bookshelf candidates must not be added.');
    });

    await new MediaRequestSubscriber().sendToReadarr(request);

    assert.ok(
      lookupTerms.some(
        (term) =>
          term.includes('Fram over Polhavet') &&
          term.includes('Fridtjof Nansen')
      )
    );
    assert.equal(addBook.mock.callCount(), 0);
    const saved = await getRepository(MediaRequest).findOneOrFail({
      where: { id: request.id },
    });
    assert.equal(saved.status, MediaRequestStatus.FAILED);
  });

  for (const [format, scenario] of [
    ['ebook', 'title'],
    ['audiobook', 'title and author'],
    ['ebook', 'legacy request'],
    ['ebook', 'identity mismatch'],
  ] as const) {
    it(`checks a remapped plain Chaptarr Goodreads ID for ${format} (${scenario})`, async (context) => {
      const settings = getSettings();
      settings.readarr = [
        {
          id: 20,
          name: 'Chaptarr',
          hostname: 'chaptarr.local',
          port: 8787,
          apiKey: 'test-key',
          useSsl: false,
          activeProfileId: 11,
          activeProfileName: 'Books',
          activeMetadataProfileId: 12,
          activeMetadataProfileName: 'Standard',
          activeDirectory: '/books',
          tags: [],
          is4k: false,
          isDefault: true,
          syncEnabled: true,
          preventSearch: false,
          tagRequests: false,
          overrideRule: [],
          serviceType: format,
        },
      ];

      const requestedBy = await getRequester();
      const media = await getRepository(Media).save(
        new Media({
          mediaType: MediaType.BOOK,
          tmdbId: 0,
          status: MediaStatus.PENDING,
          status4k: MediaStatus.UNKNOWN,
          identifiers: [
            new MediaIdentifier({
              provider: MediaIdentifierProvider.BOOKSHELF,
              value: makeBookshelfBookId(20, 'gr:185863'),
              canonical: true,
            }),
          ],
        })
      );
      const title = "Solve Your Child's Sleep Problems";
      const author = 'Richard Ferber';
      if (scenario !== 'legacy request')
        await getRepository(MediaSearchMetadata).insert({
          mediaId: media.id,
          title,
          author,
          searchText: title,
        });
      const request = await createApprovedRequest(media, requestedBy);
      request.bookFormat = format;
      const terms: string[] = [];
      const book = {
        title,
        foreignBookId: 'gr:185863',
        goodreadsWorkId: 'gr:185863',
        goodreadsBookId: 'gr:192222',
        author: { foreignAuthorId: 'gr:author-1', authorName: author },
        editions: [{ foreignEditionId: 'gr:192222', title, monitored: true }],
      };
      const different = {
        ...book,
        foreignBookId: 'hc:673517',
        goodreadsWorkId: 'gr:147660415',
        goodreadsBookId: undefined,
        hardcoverBookId: 'hc:673517',
      };
      const server = createServer((incoming, response) => {
        const url = new URL(incoming.url ?? '/', 'http://127.0.0.1');
        response.setHeader('Content-Type', 'application/json');
        if (url.pathname.endsWith('/system/status'))
          return response.end(
            JSON.stringify({ appName: 'Chaptarr', version: '0.9.1002.0' })
          );
        if (url.pathname.endsWith('/book/lookup')) {
          const term = url.searchParams.get('term') ?? '';
          terms.push(term);
          const expected = format === 'ebook' ? title : title + ' ' + author;
          return response.end(
            JSON.stringify(
              term === expected && scenario !== 'identity mismatch'
                ? [different, book]
                : [different, different]
            )
          );
        }
        response.writeHead(404).end('{}');
      });
      server.listen(0, '127.0.0.1');
      context.after(async () => {
        server.closeAllConnections();
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve()))
        );
      });
      await once(server, 'listening');
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      settings.readarr[0].hostname = '127.0.0.1';
      settings.readarr[0].port = address.port;
      const add = mock.method(
        ReadarrAPI.prototype,
        'addBook',
        async (payload: ReadarrBookOptions) => ({ ...payload, id: 72 })
      );
      await new MediaRequestSubscriber().sendToReadarr(request);
      assert.deepEqual(terms, [
        'gr:185863',
        title,
        ...(format === 'audiobook' || scenario === 'identity mismatch'
          ? [title + ' ' + author]
          : []),
      ]);
      if (scenario === 'identity mismatch') {
        assert.equal(add.mock.callCount(), 0);
        return;
      }
      assert.equal(add.mock.callCount(), 1);
      assert.equal(
        (add.mock.calls[0].arguments[0] as ReadarrBookOptions).foreignBookId,
        'gr:185863'
      );
    });
  }

  it('requests a Bookshelf item by its raw provider ID before trying title or ISBN fallbacks', async () => {
    const settings = getSettings();
    settings.readarr = [
      {
        id: 20,
        name: 'Chaptarr',
        hostname: 'chaptarr.local',
        port: 8787,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Books',
        activeMetadataProfileId: 12,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/books',
        tags: [],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.BOOKSHELF,
            value: makeBookshelfBookId(20, '374541'),
            canonical: true,
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    let providerBookId: string | undefined;
    const lookupByIdentity = mock.method(
      ReadarrAPI.prototype,
      'lookupBookByProviderIdentity',
      async (bookId: string) => {
        providerBookId = bookId;
        return {
          title: 'The Return of the King',
          foreignBookId: 'hc:374541',
          titleSlug: 'return-of-the-king',
          author: {
            foreignAuthorId: 'hc:author-1',
            authorName: 'J. R. R. Tolkien',
          },
          editions: [
            {
              foreignEditionId: 'hc:edition-1',
              title: 'The Return of the King',
              monitored: true,
            },
          ],
        };
      }
    );
    const fallbackLookup = mock.method(
      ReadarrAPI.prototype,
      'lookupBook',
      async () => []
    );
    const addBook = mock.method(
      ReadarrAPI.prototype,
      'addBook',
      async (payload: ReadarrBookOptions) => ({
        ...payload,
        id: 72,
        titleSlug: 'return-of-the-king',
      })
    );

    await new MediaRequestSubscriber().sendToReadarr(request);

    assert.equal(providerBookId, '374541');
    assert.equal(lookupByIdentity.mock.callCount(), 1);
    assert.equal(fallbackLookup.mock.callCount(), 0);
    assert.equal(
      (addBook.mock.calls[0].arguments[0] as ReadarrBookOptions).foreignBookId,
      'hc:374541'
    );
    const savedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(savedRequest.status, MediaRequestStatus.APPROVED);
  });

  it('stores the Bookshelf book title and author for request notifications', async () => {
    const settings = getSettings();
    settings.readarr = [
      {
        id: 20,
        name: 'Chaptarr',
        hostname: 'chaptarr.local',
        port: 8787,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Books',
        activeMetadataProfileId: 12,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/books',
        tags: [],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.BOOKSHELF,
            value: makeBookshelfBookId(20, '374541'),
            canonical: true,
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    mock.method(
      ReadarrAPI.prototype,
      'lookupBookByProviderIdentity',
      async () => ({
        title: 'The Return of the King',
        foreignBookId: 'hc:374541',
        author: {
          foreignAuthorId: 'hc:author-1',
          authorName: 'J. R. R. Tolkien',
        },
        editions: [
          {
            foreignEditionId: 'hc:edition-1',
            title: 'The Return of the King',
            monitored: true,
          },
        ],
      })
    );
    mock.method(
      ReadarrAPI.prototype,
      'addBook',
      async (payload: ReadarrBookOptions) => ({
        ...payload,
        id: 72,
      })
    );

    await new MediaRequestSubscriber().sendToReadarr(request);

    const metadata = await getRepository(MediaSearchMetadata).findOneByOrFail({
      mediaId: media.id,
    });
    assert.equal(metadata.title, 'The Return of the King');
    assert.equal(metadata.author, 'J. R. R. Tolkien');
  });

  it('keeps an existing book title when Bookshelf adds the book', async () => {
    const settings = getSettings();
    settings.readarr = [
      {
        id: 20,
        name: 'Chaptarr',
        hostname: 'chaptarr.local',
        port: 8787,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Books',
        activeMetadataProfileId: 12,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/books',
        tags: [],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.BOOKSHELF,
            value: makeBookshelfBookId(20, '374541'),
            canonical: true,
          }),
        ],
      })
    );
    await getRepository(MediaSearchMetadata).save(
      getRepository(MediaSearchMetadata).create({
        mediaId: media.id,
        title: 'Open Library Title',
        searchText: 'open library title',
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    mock.method(
      ReadarrAPI.prototype,
      'lookupBookByProviderIdentity',
      async () => ({
        title: 'The Return of the King',
        foreignBookId: 'hc:374541',
        author: {
          foreignAuthorId: 'hc:author-1',
          authorName: 'J. R. R. Tolkien',
        },
        editions: [
          {
            foreignEditionId: 'hc:edition-1',
            title: 'The Return of the King',
            monitored: true,
          },
        ],
      })
    );
    mock.method(
      ReadarrAPI.prototype,
      'addBook',
      async (payload: ReadarrBookOptions) => ({
        ...payload,
        id: 72,
      })
    );

    await new MediaRequestSubscriber().sendToReadarr(request);

    const metadata = await getRepository(MediaSearchMetadata).findOneByOrFail({
      mediaId: media.id,
    });
    assert.equal(metadata.title, 'Open Library Title');
    assert.equal(metadata.author, 'J. R. R. Tolkien');
  });

  it('does not save Bookshelf identifiers already linked to another book media row', async () => {
    const settings = getSettings();
    settings.readarr = [
      {
        id: 20,
        name: 'Bookshelf',
        hostname: 'bookshelf.local',
        port: 8787,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Books',
        activeMetadataProfileId: 12,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/books',
        tags: [4],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.ISBN,
            value: '9780441478125',
            canonical: true,
          }),
        ],
      })
    );
    const otherMedia = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.UNKNOWN,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.READARR,
            value: 'readarr-work-id',
            canonical: true,
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    request.serverId = 20;

    mock.method(ReadarrAPI.prototype, 'lookupBook', async () => {
      return [
        {
          title: 'The Left Hand of Darkness',
          foreignBookId: 'readarr-work-id',
          titleSlug: 'left-hand-darkness',
          author: {
            foreignAuthorId: 'le-guin-author-id',
            authorName: 'Ursula K. Le Guin',
          },
          editions: [
            {
              foreignEditionId: 'edition-id',
              title: 'The Left Hand of Darkness',
              isbn13: '9780441478125',
              monitored: true,
            },
          ],
        },
      ] as ReadarrBookLookupResult[];
    });
    mock.method(
      ReadarrAPI.prototype,
      'addBook',
      async (payload: ReadarrBookOptions) =>
        ({
          ...payload,
          id: 55,
          titleSlug: 'left-hand-darkness',
        }) as Awaited<ReturnType<ReadarrAPI['addBook']>>
    );
    mock.method(notificationManager, 'sendNotification', () => undefined);

    await new MediaRequestSubscriber().sendToReadarr(request);

    const readarrIdentifiers = await getRepository(MediaIdentifier).find({
      where: {
        provider: MediaIdentifierProvider.READARR,
        value: 'readarr-work-id',
      },
      relations: { media: true },
    });

    assert.equal(readarrIdentifiers.length, 1);
    assert.equal(readarrIdentifiers[0].media.id, otherMedia.id);
  });

  it('does not synthesize Bookshelf ids from OpenLibrary metadata when lookup has no addable result', async () => {
    const settings = getSettings();
    settings.readarr = [
      {
        id: 20,
        name: 'Bookshelf',
        hostname: 'bookshelf.local',
        port: 8787,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Books',
        activeMetadataProfileId: 12,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/books',
        tags: [4],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      },
    ];
    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.OPENLIBRARY,
            value: 'OL46125W',
            canonical: true,
          }),
          new MediaIdentifier({
            provider: MediaIdentifierProvider.ISBN,
            value: '9780007115877',
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);

    mock.method(OpenLibraryAPI.prototype, 'getWork', async () => ({
      key: '/works/OL46125W',
      title: 'Foundation',
      authors: [{ author: { key: '/authors/OL34221A' } }],
    }));
    mock.method(OpenLibraryAPI.prototype, 'getAuthor', async () => ({
      key: '/authors/OL34221A',
      name: 'Isaac Asimov',
    }));
    mock.method(OpenLibraryAPI.prototype, 'getWorkEditions', async () => ({
      size: 1,
      entries: [
        {
          key: '/books/OL1M',
          title: 'Foundation',
          isbn_13: ['9780007115877'],
        },
      ],
    }));
    mock.method(WikidataAPI.prototype, 'getCanonicalBookTerms', async () => []);
    mock.method(ReadarrAPI.prototype, 'lookupBook', async () => [
      {
        title: 'Articles on Foundation Universe Books, Including',
        foreignBookId: '17897706',
        author: undefined,
        editions: undefined,
      },
    ]);
    const addBook = mock.method(
      ReadarrAPI.prototype,
      'addBook',
      async (payload: ReadarrBookOptions) => ({
        ...payload,
        id: 999,
      })
    );

    mock.method(notificationManager, 'sendNotification', () => undefined);

    const subscriber = new MediaRequestSubscriber();
    const retryAfterMs = await subscriber.sendToReadarr(request);

    assert.equal(addBook.mock.callCount(), 0);
    const savedRequest = await getRepository(MediaRequest).findOneOrFail({
      where: { id: request.id },
      relations: { media: true, requestedBy: true },
    });
    assert.equal(savedRequest.status, MediaRequestStatus.FAILED);
    assert.equal(retryAfterMs, READARR_FAILED_RETRY_DELAY_MS);

    const failedRetry = await subscriber.dispatchRequestById(savedRequest.id);
    assert.deepEqual(failedRetry, {
      delivered: false,
      retryAfterMs: READARR_FAILED_RETRY_DELAY_MS,
    });
    assert.equal(addBook.mock.callCount(), 0);
  });

  it('resolves no-ISBN translated OpenLibrary works through Wikidata canonical title terms', async () => {
    const settings = getSettings();
    settings.readarr = [
      {
        id: 20,
        name: 'Bookshelf',
        hostname: 'bookshelf.local',
        port: 8787,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Books',
        activeMetadataProfileId: 12,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/books',
        tags: [4],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.OPENLIBRARY,
            value: 'OL44696722W',
            canonical: true,
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);

    mock.method(OpenLibraryAPI.prototype, 'getWork', async () => ({
      key: '/works/OL44696722W',
      title: 'Deník malého poseroutky: psí život',
      authors: [{ author: { key: '/authors/OL27122A' } }],
    }));
    mock.method(OpenLibraryAPI.prototype, 'getAuthor', async () => ({
      key: '/authors/OL27122A',
      name: 'Jeff Kinney',
    }));
    mock.method(OpenLibraryAPI.prototype, 'getWorkEditions', async () => ({
      size: 1,
      entries: [
        {
          key: '/books/OL44696722M',
          title: 'Deník malého poseroutky: psí život',
        },
      ],
    }));
    mock.method(WikidataAPI.prototype, 'getCanonicalBookTerms', async () => [
      {
        title: 'Diary of a Wimpy Kid: Dog Days',
        authorName: 'Jeff Kinney',
      },
    ]);
    mock.method(ReadarrAPI.prototype, 'lookupBook', async (term: string) =>
      term === 'Diary of a Wimpy Kid: Dog Days'
        ? [
            {
              title: 'Diary of a Wimpy Kid: Dog Days',
              foreignBookId: '126573',
              author: {
                foreignAuthorId: '94723',
                authorName: 'Jeff Kinney',
              },
              editions: [
                {
                  foreignEditionId: '538151',
                  title: 'Diary of a Wimpy Kid: Dog Days',
                  monitored: true,
                },
              ],
            },
          ]
        : []
    );
    const addBook = mock.method(
      ReadarrAPI.prototype,
      'addBook',
      async (payload: ReadarrBookOptions) => ({
        ...payload,
        id: 999,
      })
    );

    mock.method(notificationManager, 'sendNotification', () => undefined);

    await new MediaRequestSubscriber().sendToReadarr(request);

    assert.equal(addBook.mock.callCount(), 1);
    const addPayload = addBook.mock.calls[0].arguments[0] as ReadarrBookOptions;
    assert.equal(addPayload.title, 'Diary of a Wimpy Kid: Dog Days');
    assert.equal(addPayload.foreignBookId, '126573');
    const savedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(savedRequest.status, MediaRequestStatus.APPROVED);
  });

  it('hydrates Bookshelf softcover lookup records through author lookup before adding', async () => {
    const settings = getSettings();
    settings.readarr = [
      {
        id: 20,
        name: 'Bookshelf',
        hostname: 'bookshelf.local',
        port: 8787,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Books',
        activeMetadataProfileId: 12,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/books',
        tags: [4],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.ISBN,
            value: '9780547928227',
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);

    mock.method(ReadarrAPI.prototype, 'lookupBook', async () =>
      Array.from({ length: 8 }, () => ({
        title: 'The Hobbit, or There and Back Again',
        foreignBookId: '1540236',
        foreignEditionId: '5907',
        authorTitle: 'tolkien, j.r.r. The Hobbit, or There and Back Again',
      }))
    );
    const lookupAuthor = mock.method(
      ReadarrAPI.prototype,
      'lookupAuthor',
      async (term: string) => [
        {
          foreignAuthorId: term.toLocaleLowerCase().includes('tolkien')
            ? '656983'
            : '',
          authorName: 'J.R.R. Tolkien',
        },
      ]
    );

    let addPayload: ReadarrBookOptions | undefined;
    mock.method(
      ReadarrAPI.prototype,
      'addBook',
      async (payload: ReadarrBookOptions) => {
        addPayload = payload;

        return {
          ...payload,
          id: 56,
          titleSlug: '1540236',
        };
      }
    );

    await new MediaRequestSubscriber().sendToReadarr(request);

    assert.equal(addPayload?.foreignBookId, '1540236');
    assert.equal(addPayload?.author?.foreignAuthorId, '656983');
    assert.equal(addPayload?.editions?.[0]?.foreignEditionId, '5907');
    assert.equal(addPayload?.editions?.[0]?.isbn13, '9780547928227');
    assert.equal(addPayload?.editions?.[0]?.monitored, true);
    assert.equal(lookupAuthor.mock.callCount(), 1);
    assert.equal(READARR_MAX_LOOKUP_RESULTS, 50);
    assert.equal(READARR_LOOKUP_HYDRATION_CONCURRENCY, 5);

    const savedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(savedRequest.status, MediaRequestStatus.APPROVED);
  });

  it('retries transient Bookshelf lookup failures before dispatching a book request', async () => {
    const settings = getSettings();
    settings.readarr = [
      {
        id: 20,
        name: 'Bookshelf',
        hostname: 'bookshelf.local',
        port: 8787,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Books',
        activeMetadataProfileId: 12,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/books',
        tags: [4],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.ISBN,
            value: '9780441478125',
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    await getRepository(MediaRequest).update(request.id, {
      status: MediaRequestStatus.APPROVED,
    });

    mock.method(OpenLibraryAPI.prototype, 'getWork', async () => undefined);

    let lookupAttempts = 0;
    mock.method(ReadarrAPI.prototype, 'lookupBook', async () => {
      lookupAttempts += 1;

      if (lookupAttempts < 3) {
        throw new Error(
          '[Readarr] Failed to lookup book: Request failed with status code 503'
        );
      }

      return [
        {
          title: 'The Left Hand of Darkness',
          foreignBookId: 'readarr-work-id',
          titleSlug: 'left-hand-darkness',
          author: {
            foreignAuthorId: 'le-guin-author-id',
            authorName: 'Ursula K. Le Guin',
          },
          editions: [
            {
              foreignEditionId: 'edition-id',
              title: 'The Left Hand of Darkness',
              isbn13: '9780441478125',
              monitored: true,
            },
          ],
        },
      ] as ReadarrBookLookupResult[];
    });

    let addPayload: ReadarrBookOptions | undefined;
    mock.method(
      ReadarrAPI.prototype,
      'addBook',
      async (payload: ReadarrBookOptions) => {
        addPayload = payload;

        return {
          ...payload,
          id: 55,
          titleSlug: 'left-hand-darkness',
        };
      }
    );
    mock.method(notificationManager, 'sendNotification', () => undefined);

    await new MediaRequestSubscriber().sendToReadarr(request);

    assert.equal(lookupAttempts, 3);
    assert.equal(addPayload?.foreignBookId, 'readarr-work-id');

    const savedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(savedRequest.status, MediaRequestStatus.APPROVED);
  });

  it('retries Hardcover-backed Bookshelf rate-limit failures surfaced as internal server errors', async () => {
    const settings = getSettings();
    settings.readarr = [
      {
        id: 20,
        name: 'Bookshelf',
        hostname: 'bookshelf.local',
        port: 8787,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Books',
        activeMetadataProfileId: 12,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/books',
        tags: [4],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.ISBN,
            value: '9788427249530',
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    await getRepository(MediaRequest).update(request.id, {
      status: MediaRequestStatus.APPROVED,
    });

    mock.method(OpenLibraryAPI.prototype, 'getWork', async () => undefined);

    let lookupAttempts = 0;
    mock.method(ReadarrAPI.prototype, 'lookupBook', async () => {
      lookupAttempts += 1;

      if (lookupAttempts < 3) {
        throw new Error(
          '[Readarr] Failed to lookup book: HTTP request failed: [500:InternalServerError] [GET] at [https://hardcover.bookinfo.pro/search?q=9788427249530] looking up: returned error 429'
        );
      }

      return [
        {
          title: 'Diary of a Wimpy Kid',
          foreignBookId: 'readarr-book-id',
          titleSlug: 'diary-of-a-wimpy-kid',
          author: {
            foreignAuthorId: 'jeff-kinney-author-id',
            authorName: 'Jeff Kinney',
          },
          editions: [
            {
              foreignEditionId: 'edition-id',
              title: 'Diary of a Wimpy Kid',
              isbn13: '9788427249530',
              monitored: true,
            },
          ],
        },
      ] as ReadarrBookLookupResult[];
    });

    mock.method(
      ReadarrAPI.prototype,
      'addBook',
      async (payload: ReadarrBookOptions) => ({
        ...payload,
        id: 57,
        titleSlug: 'diary-of-a-wimpy-kid',
      })
    );
    mock.method(notificationManager, 'sendNotification', () => undefined);

    await new MediaRequestSubscriber().sendToReadarr(request);

    assert.equal(lookupAttempts, 3);

    const savedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(savedRequest.status, MediaRequestStatus.APPROVED);
  });

  it('keeps Hardcover rate-limited book requests approved instead of failing hard', async () => {
    const settings = getSettings();
    settings.readarr = [
      {
        id: 20,
        name: 'Bookshelf',
        hostname: 'bookshelf.local',
        port: 8787,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Books',
        activeMetadataProfileId: 12,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/books',
        tags: [],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.ISBN,
            value: '9788427249530',
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    await getRepository(MediaRequest).update(request.id, {
      status: MediaRequestStatus.APPROVED,
    });

    mock.method(OpenLibraryAPI.prototype, 'getWork', async () => undefined);
    mock.method(ReadarrAPI.prototype, 'lookupBook', async () => {
      throw new Error(
        '[Readarr] Failed to lookup book: HTTP request failed: [500:InternalServerError] [GET] at [https://hardcover.bookinfo.pro/search?q=9788427249530] looking up: returned error 429'
      );
    });
    const sendNotification = mock.method(
      notificationManager,
      'sendNotification',
      () => undefined
    );

    await new MediaRequestSubscriber().sendToReadarr(request);

    const savedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(savedRequest.status, MediaRequestStatus.APPROVED);
    assert.equal(sendNotification.mock.callCount(), 0);
  });

  it('honors Retry-After headers for rate-limited book request dispatch retries', async () => {
    const settings = getSettings();
    settings.readarr = [
      {
        id: 20,
        name: 'Bookshelf',
        hostname: 'bookshelf.local',
        port: 8787,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Books',
        activeMetadataProfileId: 12,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/books',
        tags: [],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.ISBN,
            value: '9788427249530',
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    await getRepository(MediaRequest).update(request.id, {
      status: MediaRequestStatus.APPROVED,
    });

    mock.method(OpenLibraryAPI.prototype, 'getWork', async () => undefined);
    mock.method(ReadarrAPI.prototype, 'lookupBook', async () => {
      const axiosError = new Error(
        'Request failed with status code 429'
      ) as Error & {
        response: { headers: Record<string, string> };
      };
      axiosError.response = { headers: { 'retry-after': '2' } };

      throw new Error('[Readarr] Failed to lookup book: rate limited', {
        cause: axiosError,
      });
    });
    mock.method(notificationManager, 'sendNotification', () => undefined);

    const retryAfterMs = await new MediaRequestSubscriber().sendToReadarr(
      request
    );

    const savedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(savedRequest.status, MediaRequestStatus.APPROVED);
    assert.equal(retryAfterMs, 2_000);

    request.status = MediaRequestStatus.DECLINED;
    assert.equal(
      await new MediaRequestSubscriber().sendToReadarr(request),
      undefined
    );
  });

  it('keeps a book request approved and retries soon when the metadata lookup times out', async () => {
    const settings = getSettings();
    settings.readarr = [
      {
        id: 20,
        name: 'Bookshelf',
        hostname: 'bookshelf.local',
        port: 8787,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Books',
        activeMetadataProfileId: 12,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/books',
        tags: [],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.ISBN,
            value: '9788427249530',
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    await getRepository(MediaRequest).update(request.id, {
      status: MediaRequestStatus.APPROVED,
    });

    mock.method(OpenLibraryAPI.prototype, 'getWork', async () => undefined);
    const lookupBook = mock.method(
      ReadarrAPI.prototype,
      'lookupBook',
      async () => {
        throw new Error('Chaptarr native lookup fallback failed', {
          cause: new BookLookupTimeoutError(),
        });
      }
    );
    const sendNotification = mock.method(
      notificationManager,
      'sendNotification',
      () => undefined
    );

    const retryAfterMs = await new MediaRequestSubscriber().sendToReadarr(
      request
    );

    const savedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(savedRequest.status, MediaRequestStatus.APPROVED);
    // no provider delay: the dispatch queue's short backoff applies, not the 6 h failure delay
    assert.equal(retryAfterMs, 0);
    assert.notEqual(retryAfterMs, READARR_FAILED_RETRY_DELAY_MS);
    // a spent lookup budget is not retried inside the same dispatch attempt
    assert.equal(lookupBook.mock.callCount(), 1);
    assert.equal(sendNotification.mock.callCount(), 0);

    await getRepository(RequestDispatchOutbox).save(
      new RequestDispatchOutbox({ requestId: request.id, attempts: 0 })
    );
    await new RequestDispatchManager().resume();
    await waitForBackgroundTasks();
    const queued = await getRepository(RequestDispatchOutbox).findOneByOrFail({
      requestId: request.id,
    });
    assert.equal(queued.attempts, 1);
    assert.equal(queued.claimToken, null);
    assert.ok(
      queued.nextAttemptAt && queued.nextAttemptAt.getTime() > Date.now()
    );
    assert.equal(lookupBook.mock.callCount(), 2);
    assert.equal(sendNotification.mock.callCount(), 0);

    request.status = MediaRequestStatus.DECLINED;
    assert.equal(
      await new MediaRequestSubscriber().sendToReadarr(request),
      undefined
    );
  });

  it('reconciles approved book requests not already in the durable queue', async () => {
    const settings = getSettings();
    settings.readarr = [
      {
        id: 20,
        name: 'Bookshelf',
        hostname: 'bookshelf.local',
        port: 8787,
        apiKey: 'test-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Books',
        activeMetadataProfileId: 12,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/books',
        tags: [],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      },
    ];

    const requestedBy = await getRequester();
    const olderMedia = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.ISBN,
            value: '9788427249530',
          }),
        ],
      })
    );
    const laterMedia = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.ISBN,
            value: '9780140328721',
          }),
        ],
      })
    );
    const olderRequest = await createApprovedRequest(olderMedia, requestedBy);
    const laterRequest = await getRepository(MediaRequest).save(
      new MediaRequest({
        type: MediaType.BOOK,
        status: MediaRequestStatus.PENDING,
        media: laterMedia,
        requestedBy,
        is4k: false,
      })
    );
    laterRequest.status = MediaRequestStatus.APPROVED;
    laterRequest.media = laterMedia;
    laterRequest.requestedBy = requestedBy;
    await getRepository(MediaRequest).update(olderRequest.id, {
      status: MediaRequestStatus.APPROVED,
      updatedAt: new Date(Date.now() - 60_000),
    });
    await getRepository(MediaRequest).update(laterRequest.id, {
      status: MediaRequestStatus.APPROVED,
      updatedAt: new Date(),
    });

    mock.method(OpenLibraryAPI.prototype, 'getWork', async () => undefined);
    let olderLookupAttempts = 0;
    mock.method(ReadarrAPI.prototype, 'lookupBook', async (term: string) => {
      if (term.includes('9788427249530')) {
        olderLookupAttempts += 1;
        const error = new Error(
          'Request failed with status code 429'
        ) as Error & {
          response: { headers: Record<string, string> };
        };
        error.response = { headers: { 'retry-after': '60' } };
        throw error;
      }

      return [
        {
          title: 'Matilda',
          foreignBookId: 'readarr-matilda',
          titleSlug: 'matilda',
          author: {
            foreignAuthorId: 'roald-dahl',
            authorName: 'Roald Dahl',
          },
          editions: [
            {
              foreignEditionId: 'matilda-edition',
              title: 'Matilda',
              isbn13: '9780140328721',
              monitored: true,
            },
          ],
        },
      ] as ReadarrBookLookupResult[];
    });
    mock.method(
      ReadarrAPI.prototype,
      'addBook',
      async (payload: ReadarrBookOptions) => ({
        ...payload,
        id: 58,
        titleSlug: 'matilda',
      })
    );
    mock.method(notificationManager, 'sendNotification', () => undefined);

    const subscriber = new MediaRequestSubscriber();
    const retryDelays = await Promise.all([
      subscriber.sendToReadarr(olderRequest),
      subscriber.sendToReadarr(olderRequest),
    ]);
    assert.equal(olderLookupAttempts, 4);
    assert.deepEqual(retryDelays, [60_000, 60_000]);

    await getRepository(RequestDispatchOutbox).save(
      new RequestDispatchOutbox({
        requestId: olderRequest.id,
        attempts: 1,
        nextAttemptAt: new Date(Date.now() + 60_000),
      })
    );

    await subscriber.retryApprovedReadarrRequests(1);

    assert.deepEqual(enqueuedRequestIds, [laterRequest.id]);
  });

  it('sends audiobook requests to the default audiobook Bookshelf server', async () => {
    const settings = getSettings();
    settings.readarr = [
      {
        id: 20,
        name: 'Ebook Bookshelf',
        hostname: 'ebooks.local',
        port: 8787,
        apiKey: 'ebook-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Ebooks',
        activeMetadataProfileId: 12,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/ebooks',
        tags: [4],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      },
      {
        id: 21,
        name: 'Audio Bookshelf',
        hostname: 'audio.local',
        port: 8787,
        apiKey: 'audio-key',
        useSsl: false,
        activeProfileId: 31,
        activeProfileName: 'Audiobooks',
        activeMetadataProfileId: 32,
        activeMetadataProfileName: 'Audio Standard',
        activeDirectory: '/audiobooks',
        tags: [9],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'audiobook',
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.ISBN,
            value: '9780441478125',
            canonical: false,
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    request.bookFormat = 'audiobook';

    mock.method(OpenLibraryAPI.prototype, 'getWork', async () => ({
      key: '/works/OL45804W',
      title: 'The Left Hand of Darkness',
    }));
    mock.method(ReadarrAPI.prototype, 'lookupBook', async () => {
      return [
        {
          title: 'The Left Hand of Darkness',
          foreignBookId: 'readarr-audio-id',
          titleSlug: 'the-left-hand-of-darkness-audio',
          author: {
            foreignAuthorId: 'le-guin-author-id',
            authorName: 'Ursula K. Le Guin',
          },
          editions: [
            {
              foreignEditionId: 'audio-edition-id',
              title: 'The Left Hand of Darkness',
              isbn13: '9780441478125',
              monitored: false,
            },
          ],
        },
      ] as ReadarrBookLookupResult[];
    });

    let addPayload: ReadarrBookOptions | undefined;
    mock.method(
      ReadarrAPI.prototype,
      'addBook',
      async (payload: ReadarrBookOptions) => {
        addPayload = payload;
        return {
          ...payload,
          id: 41,
          titleSlug: 'the-left-hand-of-darkness-audio',
        } as Awaited<ReturnType<ReadarrAPI['addBook']>>;
      }
    );

    await new MediaRequestSubscriber().sendToReadarr(request);

    assert.equal(addPayload?.rootFolderPath, '/audiobooks');
    assert.equal(addPayload?.mediaType, 'audiobook');
    assert.equal(addPayload?.qualityProfileId, 31);
    assert.equal(addPayload?.metadataProfileId, 32);
    assert.deepEqual(addPayload?.tags, [9]);
    assert.equal(addPayload?.author?.monitorNewItems, 'none');
    assert.deepEqual(addPayload?.author?.addOptions?.booksToMonitor, [
      'readarr-audio-id',
    ]);

    const savedMedia = await getRepository(Media).findOneByOrFail({
      id: media.id,
    });
    assert.equal(savedMedia.audiobookServiceId, 21);
    assert.equal(savedMedia.audiobookExternalServiceId, 41);
    assert.equal(
      savedMedia.audiobookExternalServiceSlug,
      'the-left-hand-of-darkness-audio'
    );
  });

  it('fails audiobook dispatch when the selected Bookshelf server is ebook-only', async () => {
    const settings = getSettings();
    settings.readarr = [
      {
        id: 20,
        name: 'Ebook Bookshelf',
        hostname: 'ebooks.local',
        port: 8787,
        apiKey: 'ebook-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Ebooks',
        activeMetadataProfileId: 12,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/ebooks',
        tags: [4],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      },
      {
        id: 21,
        name: 'Audio Bookshelf',
        hostname: 'audio.local',
        port: 8787,
        apiKey: 'audio-key',
        useSsl: false,
        activeProfileId: 31,
        activeProfileName: 'Audiobooks',
        activeMetadataProfileId: 32,
        activeMetadataProfileName: 'Audio Standard',
        activeDirectory: '/audiobooks',
        tags: [9],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'audiobook',
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.ISBN,
            value: '9780441478125',
            canonical: false,
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    request.bookFormat = 'audiobook';
    request.serverId = 20;

    const lookupMock = mock.method(
      ReadarrAPI.prototype,
      'lookupBook',
      async () => [] as ReadarrBookLookupResult[]
    );

    await new MediaRequestSubscriber().sendToReadarr(request);

    assert.equal(lookupMock.mock.callCount(), 0);

    const savedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(savedRequest.status, MediaRequestStatus.FAILED);
  });

  it('does not treat ebook availability as audiobook availability', async () => {
    const settings = getSettings();
    settings.readarr = [
      {
        id: 21,
        name: 'Audio Bookshelf',
        hostname: 'audio.local',
        port: 8787,
        apiKey: 'audio-key',
        useSsl: false,
        activeProfileId: 31,
        activeProfileName: 'Audiobooks',
        activeMetadataProfileId: 32,
        activeMetadataProfileName: 'Audio Standard',
        activeDirectory: '/audiobooks',
        tags: [9],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'audiobook',
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.AVAILABLE,
        status4k: MediaStatus.UNKNOWN,
        serviceId: 20,
        externalServiceId: 40,
        externalServiceSlug: 'ebook-slug',
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.ISBN,
            value: '9780441478125',
            canonical: false,
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    request.bookFormat = 'audiobook';

    mock.method(ReadarrAPI.prototype, 'lookupBook', async () => {
      return [
        {
          title: 'The Left Hand of Darkness',
          foreignBookId: 'readarr-audio-id',
          titleSlug: 'left-hand-darkness-audio',
          author: {
            foreignAuthorId: 'le-guin-author-id',
            authorName: 'Ursula K. Le Guin',
          },
          editions: [
            {
              foreignEditionId: 'audio-edition-id',
              title: 'The Left Hand of Darkness',
              isbn13: '9780441478125',
              monitored: false,
            },
          ],
        },
      ] as ReadarrBookLookupResult[];
    });

    let addPayload: ReadarrBookOptions | undefined;
    mock.method(
      ReadarrAPI.prototype,
      'addBook',
      async (payload: ReadarrBookOptions) => {
        addPayload = payload;
        return {
          ...payload,
          id: 41,
          titleSlug: 'left-hand-darkness-audio',
        } as Awaited<ReturnType<ReadarrAPI['addBook']>>;
      }
    );

    await new MediaRequestSubscriber().sendToReadarr(request);

    assert.equal(addPayload?.rootFolderPath, '/audiobooks');

    const savedMedia = await getRepository(Media).findOneByOrFail({
      id: media.id,
    });
    assert.equal(savedMedia.serviceId, 20);
    assert.equal(savedMedia.externalServiceId, 40);
    assert.equal(savedMedia.audiobookServiceId, 21);
    assert.equal(savedMedia.audiobookExternalServiceId, 41);
  });

  it('sends both-format book requests to ebook and audiobook Bookshelf servers', async () => {
    const settings = getSettings();
    settings.readarr = [
      {
        id: 20,
        name: 'Ebook Bookshelf',
        hostname: 'ebooks.local',
        port: 8787,
        apiKey: 'ebook-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Ebooks',
        activeMetadataProfileId: 12,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/ebooks',
        tags: [4],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      },
      {
        id: 21,
        name: 'Audio Bookshelf',
        hostname: 'audio.local',
        port: 8787,
        apiKey: 'audio-key',
        useSsl: false,
        activeProfileId: 31,
        activeProfileName: 'Audiobooks',
        activeMetadataProfileId: 32,
        activeMetadataProfileName: 'Audio Standard',
        activeDirectory: '/audiobooks',
        tags: [9],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'audiobook',
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.ISBN,
            value: '9780441478125',
            canonical: false,
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    request.bookFormat = 'both';

    mock.method(ReadarrAPI.prototype, 'lookupBook', async () => {
      return [
        {
          title: 'The Left Hand of Darkness',
          foreignBookId: 'readarr-work-id',
          titleSlug: 'left-hand-darkness',
          author: {
            foreignAuthorId: 'le-guin-author-id',
            authorName: 'Ursula K. Le Guin',
          },
          editions: [
            {
              foreignEditionId: 'edition-id',
              title: 'The Left Hand of Darkness',
              isbn13: '9780441478125',
              monitored: false,
            },
          ],
        },
      ] as ReadarrBookLookupResult[];
    });

    const addPayloads: ReadarrBookOptions[] = [];
    mock.method(
      ReadarrAPI.prototype,
      'addBook',
      async (payload: ReadarrBookOptions) => {
        addPayloads.push(payload);
        const isAudio = payload.rootFolderPath === '/audiobooks';

        return {
          ...payload,
          id: isAudio ? 41 : 40,
          titleSlug: isAudio
            ? 'left-hand-darkness-audio'
            : 'left-hand-darkness-ebook',
        } as Awaited<ReturnType<ReadarrAPI['addBook']>>;
      }
    );

    await new MediaRequestSubscriber().sendToReadarr(request);

    assert.deepEqual(
      addPayloads.map((payload) => ({
        rootFolderPath: payload.rootFolderPath,
        qualityProfileId: payload.qualityProfileId,
        metadataProfileId: payload.metadataProfileId,
        tags: payload.tags,
      })),
      [
        {
          rootFolderPath: '/ebooks',
          qualityProfileId: 11,
          metadataProfileId: 12,
          tags: [4],
        },
        {
          rootFolderPath: '/audiobooks',
          qualityProfileId: 31,
          metadataProfileId: 32,
          tags: [9],
        },
      ]
    );

    const savedMedia = await getRepository(Media).findOneByOrFail({
      id: media.id,
    });
    assert.equal(savedMedia.serviceId, 20);
    assert.equal(savedMedia.externalServiceId, 40);
    assert.equal(savedMedia.externalServiceSlug, 'left-hand-darkness-ebook');
    assert.equal(savedMedia.audiobookServiceId, 21);
    assert.equal(savedMedia.audiobookExternalServiceId, 41);
    assert.equal(
      savedMedia.audiobookExternalServiceSlug,
      'left-hand-darkness-audio'
    );
  });

  it('keeps the ebook service link when the audiobook half of a both request fails', async () => {
    const settings = getSettings();
    settings.readarr = [
      {
        id: 20,
        name: 'Ebook Bookshelf',
        hostname: 'ebooks.local',
        port: 8787,
        apiKey: 'ebook-key',
        useSsl: false,
        activeProfileId: 11,
        activeProfileName: 'Ebooks',
        activeMetadataProfileId: 12,
        activeMetadataProfileName: 'Standard',
        activeDirectory: '/ebooks',
        tags: [4],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'ebook',
      },
      {
        id: 21,
        name: 'Audio Bookshelf',
        hostname: 'audio.local',
        port: 8787,
        apiKey: 'audio-key',
        useSsl: false,
        activeProfileId: 31,
        activeProfileName: 'Audiobooks',
        activeMetadataProfileId: 32,
        activeMetadataProfileName: 'Audio Standard',
        activeDirectory: '/audiobooks',
        tags: [9],
        is4k: false,
        isDefault: true,
        syncEnabled: true,
        preventSearch: false,
        tagRequests: false,
        overrideRule: [],
        serviceType: 'audiobook',
      },
    ];

    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.BOOK,
        tmdbId: 0,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
        identifiers: [
          new MediaIdentifier({
            provider: MediaIdentifierProvider.ISBN,
            value: '9780441478125',
            canonical: false,
          }),
        ],
      })
    );
    const request = await createApprovedRequest(media, requestedBy);
    request.bookFormat = 'both';

    mock.method(ReadarrAPI.prototype, 'lookupBook', async () => {
      return [
        {
          title: 'The Left Hand of Darkness',
          foreignBookId: 'readarr-work-id',
          titleSlug: 'left-hand-darkness',
          author: {
            foreignAuthorId: 'le-guin-author-id',
            authorName: 'Ursula K. Le Guin',
          },
          editions: [
            {
              foreignEditionId: 'edition-id',
              title: 'The Left Hand of Darkness',
              isbn13: '9780441478125',
              monitored: false,
            },
          ],
        },
      ] as ReadarrBookLookupResult[];
    });

    let addCount = 0;
    mock.method(
      ReadarrAPI.prototype,
      'addBook',
      async (payload: ReadarrBookOptions) => {
        addCount += 1;

        if (addCount === 2) {
          throw new Error('Audiobook backend unavailable');
        }

        return {
          ...payload,
          id: 40,
          titleSlug: 'left-hand-darkness-ebook',
        } as Awaited<ReturnType<ReadarrAPI['addBook']>>;
      }
    );

    await new MediaRequestSubscriber().sendToReadarr(request);

    const savedMedia = await getRepository(Media).findOneByOrFail({
      id: media.id,
    });
    assert.equal(savedMedia.serviceId, 20);
    assert.equal(savedMedia.externalServiceId, 40);
    assert.equal(savedMedia.externalServiceSlug, 'left-hand-darkness-ebook');
    assert.equal(savedMedia.audiobookServiceId, null);
    assert.equal(savedMedia.audiobookExternalServiceId, null);

    const savedRequest = await getRepository(MediaRequest).findOneByOrFail({
      id: request.id,
    });
    assert.equal(savedRequest.status, MediaRequestStatus.FAILED);
  });

  for (const imported of [false, true])
    it(`retries a partial both-format book request with imported ebook=${imported}`, async () => {
      const settings = getSettings();
      settings.readarr = [
        {
          id: 20,
          name: 'Ebook Bookshelf',
          hostname: 'ebooks.local',
          port: 8787,
          apiKey: 'ebook-key',
          useSsl: false,
          activeProfileId: 11,
          activeProfileName: 'Ebooks',
          activeMetadataProfileId: 12,
          activeMetadataProfileName: 'Standard',
          activeDirectory: '/ebooks',
          tags: [4],
          is4k: false,
          isDefault: true,
          syncEnabled: true,
          preventSearch: false,
          tagRequests: false,
          overrideRule: [],
          serviceType: 'ebook',
        },
        {
          id: 21,
          name: 'Audio Bookshelf',
          hostname: 'audio.local',
          port: 8787,
          apiKey: 'audio-key',
          useSsl: false,
          activeProfileId: 31,
          activeProfileName: 'Audiobooks',
          activeMetadataProfileId: 32,
          activeMetadataProfileName: 'Audio Standard',
          activeDirectory: '/audiobooks',
          tags: [9],
          is4k: false,
          isDefault: true,
          syncEnabled: true,
          preventSearch: false,
          tagRequests: false,
          overrideRule: [],
          serviceType: 'audiobook',
        },
      ];

      const requestedBy = await getRequester();
      const media = await getRepository(Media).save(
        new Media({
          mediaType: MediaType.BOOK,
          tmdbId: 0,
          status: imported ? MediaStatus.AVAILABLE : MediaStatus.PENDING,
          availableEbookServiceIds: imported ? [20] : [],
          status4k: MediaStatus.UNKNOWN,
          serviceId: 20,
          externalServiceId: 40,
          externalServiceSlug: 'left-hand-darkness-ebook',
          identifiers: [
            new MediaIdentifier({
              provider: MediaIdentifierProvider.ISBN,
              value: '9780441478125',
              canonical: false,
            }),
          ],
        })
      );
      const request = await createApprovedRequest(media, requestedBy);
      request.bookFormat = 'both';

      mock.method(ReadarrAPI.prototype, 'lookupBook', async () => {
        return [
          {
            title: 'The Left Hand of Darkness',
            foreignBookId: 'readarr-work-id',
            titleSlug: 'left-hand-darkness',
            author: {
              foreignAuthorId: 'le-guin-author-id',
              authorName: 'Ursula K. Le Guin',
            },
            editions: [
              {
                foreignEditionId: 'edition-id',
                title: 'The Left Hand of Darkness',
                isbn13: '9780441478125',
                monitored: false,
              },
            ],
          },
        ] as ReadarrBookLookupResult[];
      });

      const addPayloads: ReadarrBookOptions[] = [];
      mock.method(
        ReadarrAPI.prototype,
        'addBook',
        async (payload: ReadarrBookOptions) => {
          addPayloads.push(payload);
          return {
            ...payload,
            id: 41,
            titleSlug: 'left-hand-darkness-audio',
          } as Awaited<ReturnType<ReadarrAPI['addBook']>>;
        }
      );

      await new MediaRequestSubscriber().sendToReadarr(request);

      assert.deepEqual(
        addPayloads.map((payload) => payload.rootFolderPath),
        imported ? ['/audiobooks'] : ['/ebooks', '/audiobooks']
      );

      const savedMedia = await getRepository(Media).findOneByOrFail({
        id: media.id,
      });
      assert.equal(savedMedia.serviceId, 20);
      assert.equal(savedMedia.externalServiceId, imported ? 40 : 41);
      assert.equal(
        savedMedia.externalServiceSlug,
        imported ? 'left-hand-darkness-ebook' : 'left-hand-darkness-audio'
      );
      assert.equal(savedMedia.audiobookServiceId, 21);
      assert.equal(savedMedia.audiobookExternalServiceId, 41);

      const savedRequest = await getRepository(MediaRequest).findOneByOrFail({
        id: request.id,
      });
      assert.equal(savedRequest.status, MediaRequestStatus.APPROVED);
    });

  it('resets stale music processing status when the last request is declined', async () => {
    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MUSIC,
        tmdbId: 0,
        mbId: 'declined-release-group-id',
        status: MediaStatus.PROCESSING,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    const request = await getRepository(MediaRequest).save(
      new MediaRequest({
        type: MediaType.MUSIC,
        status: MediaRequestStatus.DECLINED,
        media,
        requestedBy,
        is4k: false,
      })
    );

    await new MediaRequestSubscriber().updateParentStatus(
      dataSource.manager,
      request
    );

    const updatedMedia = await getRepository(Media).findOneByOrFail({
      id: media.id,
    });
    assert.equal(updatedMedia.status, MediaStatus.UNKNOWN);
  });

  for (const action of ['decline', 'remove'] as const) {
    for (const scenario of [
      {
        name: 'queued ebook manager record',
        status: MediaStatus.PROCESSING,
        links: { serviceId: 0, externalServiceId: 40 },
        expected: MediaStatus.UNKNOWN,
      },
      {
        name: 'queued audiobook manager record',
        status: MediaStatus.PROCESSING,
        links: { audiobookServiceId: 0, audiobookExternalServiceId: 41 },
        expected: MediaStatus.UNKNOWN,
      },
      {
        name: 'queued records for both book formats',
        status: MediaStatus.PROCESSING,
        links: {
          serviceId: 0,
          externalServiceId: 40,
          audiobookServiceId: 1,
          audiobookExternalServiceId: 41,
        },
        expected: MediaStatus.UNKNOWN,
      },
      {
        name: 'already available book',
        status: MediaStatus.AVAILABLE,
        links: { serviceId: 0, externalServiceId: 40 },
        expected: MediaStatus.AVAILABLE,
      },
      {
        name: 'confirmed Audiobookshelf library item',
        status: MediaStatus.PROCESSING,
        links: {
          audiobookLibraryServiceId: 0,
          audiobookLibraryItemId: 'library-item-41',
        },
        expected: MediaStatus.AVAILABLE,
      },
      {
        name: 'confirmed Plex audiobook library item',
        status: MediaStatus.PROCESSING,
        links: { ratingKey: 'plex-audiobook-41' },
        expected: MediaStatus.AVAILABLE,
      },
      {
        name: 'incomplete Audiobookshelf library link',
        status: MediaStatus.PROCESSING,
        links: { audiobookLibraryServiceId: 0 },
        expected: MediaStatus.UNKNOWN,
      },
    ]) {
      it(`${action} last book request retains only observed availability: ${scenario.name}`, async () => {
        const requestedBy = await getRequester();
        const media = await getRepository(Media).save(
          new Media({
            mediaType: MediaType.BOOK,
            tmdbId: 0,
            status: scenario.status,
            status4k: MediaStatus.UNKNOWN,
            ...scenario.links,
          })
        );
        const request = await getRepository(MediaRequest).save(
          new MediaRequest({
            type: MediaType.BOOK,
            status: MediaRequestStatus.DECLINED,
            media,
            requestedBy,
            is4k: false,
            bookFormat: 'audiobook',
          })
        );
        const subscriber = new MediaRequestSubscriber();
        if (action === 'remove') {
          await getRepository(MediaRequest).delete(request.id);
          await subscriber.handleRemoveParentUpdate(
            dataSource.manager,
            request
          );
        } else {
          await subscriber.updateParentStatus(dataSource.manager, request);
        }
        const updatedMedia = await getRepository(Media).findOneByOrFail({
          id: media.id,
        });
        assert.equal(updatedMedia.status, scenario.expected);
        for (const [key, value] of Object.entries(scenario.links)) {
          assert.equal(updatedMedia[key as keyof Media], value);
        }
      });
    }
  }

  it('rolls back parent media status with a source request insertion', async () => {
    const requestedBy = await getRequester();
    const media = await getRepository(Media).save(
      new Media({
        mediaType: MediaType.MOVIE,
        tmdbId: 991_001,
        status: MediaStatus.PENDING,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    const queryRunner = dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();

    try {
      await queryRunner.manager.save(
        new MediaRequest({
          type: MediaType.MOVIE,
          status: MediaRequestStatus.APPROVED,
          media,
          requestedBy,
          is4k: false,
        })
      );
      assert.strictEqual(
        (await queryRunner.manager.findOneByOrFail(Media, { id: media.id }))
          .status,
        MediaStatus.PROCESSING
      );
      await queryRunner.rollbackTransaction();
    } finally {
      if (queryRunner.isTransactionActive) {
        await queryRunner.rollbackTransaction();
      }
      await queryRunner.release();
    }

    assert.strictEqual(
      (await getRepository(Media).findOneByOrFail({ id: media.id })).status,
      MediaStatus.PENDING
    );
    assert.strictEqual(
      await getRepository(MediaRequest).countBy({ media: { id: media.id } }),
      0
    );
  });
});
