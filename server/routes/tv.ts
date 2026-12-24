import MdblistAPI from '@server/api/mdblist';
import {
  getMetadataProvider,
  isTheMovieDbProvider,
} from '@server/api/metadata';
import RottenTomatoes from '@server/api/rating/rottentomatoes';
import {
  hasMdblistRatingScores,
  parseMdblistRatingBatchIds,
  type RatingResponse,
} from '@server/api/ratings';
import SonarrAPI from '@server/api/servarr/sonarr';
import TheMovieDb from '@server/api/themoviedb';
import { ANIME_KEYWORD_ID } from '@server/api/themoviedb/constants';
import type { TmdbKeyword } from '@server/api/themoviedb/interfaces';
import { MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import type { User } from '@server/entity/User';
import { Watchlist } from '@server/entity/Watchlist';
import { REQUEST_SEASON_BATCH_SIZE } from '@server/interfaces/api/seasonInterfaces';
import {
  getActiveEpisodeAvailabilitySources,
  getEpisodeAvailability,
} from '@server/lib/episodeAvailability';
import { getExternalRuntimeConfig } from '@server/lib/externalRuntimeConfig';
import { enqueueImageCacheWarm } from '@server/lib/imageCacheWarmer';
import { upsertMediaSearchMetadata } from '@server/lib/mediaSearchMetadata';
import {
  getPresentationMediaServerAccessContext,
  restrictEpisodeAvailabilityForUser,
} from '@server/lib/mediaServerAvailability';
import {
  getSettings,
  MetadataProviderType,
  type SonarrSettings,
} from '@server/lib/settings';
import { rankTmdbTvResults } from '@server/lib/tmdbRank';
import {
  filterVideoResultsByMaturityPolicy,
  getUserVideoMaturityPolicy,
  hasVideoMaturityLimit,
  isVideoAllowedByMaturityPolicy,
} from '@server/lib/videoMaturityPolicy';
import {
  getAggregatedTvMetadata,
  VideoMetadataNotFoundError,
} from '@server/lib/videoMetadataCatalog';
import logger from '@server/logger';
import { mapTvResult } from '@server/models/Search';
import { mapSeasonWithEpisodes, mapTvDetails } from '@server/models/Tv';
import { mapWithConcurrency } from '@server/utils/concurrency';
import { filterEntityResponse } from '@server/utils/entityResponse';
import { isHttpNotFoundError } from '@server/utils/httpError';
import {
  parseOptionalPositiveInt,
  parsePositiveInt,
} from '@server/utils/pagination';
import {
  parseNonNegativeRouteId,
  parsePositiveRouteId,
} from '@server/utils/routeId';
import { getRateLimitKey } from '@server/utils/security';
import {
  parseOptionalBoundedString,
  parseOptionalLanguage,
} from '@server/utils/validation';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import tvCollectionsRoutes from './tvCollections';
import tvSavedItemRoutes from './tvSavedItem';

const tvRoutes = Router();
tvRoutes.use(tvSavedItemRoutes);
tvRoutes.use(tvCollectionsRoutes);
const maxTmdbTvId = 1_000_000_000;
const maxTvSeasonNumber = 10_000;
const maxShuffleSeedLength = 128;

const mdblistRatingBatchRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 12,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) =>
    req.user?.id ? `user:${req.user.id}` : getRateLimitKey(req),
  skip: () =>
    process.env.NODE_ENV === 'test' || process.env.E2E_TESTS === 'true',
});

const parseTvRouteId = (id: unknown): number | undefined =>
  parsePositiveRouteId(id, maxTmdbTvId);

const parseSeasonRouteNumber = (seasonNumber: unknown): number | undefined =>
  parseNonNegativeRouteId(seasonNumber, maxTvSeasonNumber);

tvRoutes.post(
  '/ratings/mdblist/batch',
  mdblistRatingBatchRateLimit,
  async (req, res) => {
    const ids = parseMdblistRatingBatchIds(req.body?.ids);
    if (!ids) {
      return res.status(400).json({
        status: 400,
        message: 'Provide 1 to 200 valid TMDB series IDs.',
      });
    }

    try {
      const ratings = await MdblistAPI.getInstance().getBatchRatings(
        'tv',
        ids.map((tmdbId) => ({ tmdbId }))
      );
      return res
        .status(200)
        .json(
          Object.fromEntries(
            [...ratings].filter(([, rating]) => hasMdblistRatingScores(rating))
          )
        );
    } catch (e) {
      logger.debug(
        'Something went wrong retrieving MDBList series rating batch',
        {
          label: 'API',
          errorMessage: e instanceof Error ? e.message : String(e),
          itemCount: ids.length,
        }
      );
      return res.status(502).json({
        status: 502,
        message: 'MDBList ratings are temporarily unavailable.',
      });
    }
  }
);

const getSeriesCoverService = (
  media?: Media,
  is4k?: boolean
): { server: SonarrSettings; seriesId: number; is4k: boolean } | undefined => {
  if (!media) {
    return undefined;
  }

  const settings = getSettings();
  const candidates =
    is4k === true
      ? [
          {
            serviceId: media.serviceId4k,
            externalServiceId: media.externalServiceId4k,
            is4k: true,
          },
        ]
      : is4k === false
        ? [
            {
              serviceId: media.serviceId,
              externalServiceId: media.externalServiceId,
              is4k: false,
            },
          ]
        : [
            {
              serviceId: media.serviceId,
              externalServiceId: media.externalServiceId,
              is4k: false,
            },
            {
              serviceId: media.serviceId4k,
              externalServiceId: media.externalServiceId4k,
              is4k: true,
            },
          ];

  for (const candidate of candidates) {
    if (
      candidate.serviceId === null ||
      candidate.serviceId === undefined ||
      candidate.externalServiceId === null ||
      candidate.externalServiceId === undefined
    ) {
      continue;
    }

    const server = settings.sonarr.find(
      (sonarr) => sonarr.id === candidate.serviceId
    );

    if (server) {
      return {
        server,
        seriesId: candidate.externalServiceId,
        is4k: candidate.is4k,
      };
    }
  }

  return undefined;
};

tvRoutes.get('/:id', async (req, res, next) => {
  const tvId = parseTvRouteId(req.params.id);
  if (!tvId) {
    return next({ status: 404, message: 'Series not found.' });
  }
  const parsedLanguage = parseOptionalLanguage(req.query.language);
  if ('error' in parsedLanguage) {
    return res.status(400).json({ status: 400, message: parsedLanguage.error });
  }
  const language = parsedLanguage.value ?? req.metadataLocale;

  try {
    const { details: tmdbTv, provenance } = await getAggregatedTvMetadata(
      tvId,
      language,
      { deferWikidata: true }
    );
    if (
      req.user &&
      !isVideoAllowedByMaturityPolicy(
        tmdbTv,
        MediaType.TV,
        await getUserVideoMaturityPolicy(req.user.id)
      )
    ) {
      return next({ status: 404, message: 'Series not found.' });
    }
    const isAnime = tmdbTv.keywords.results.some(
      (keyword: TmdbKeyword) => keyword.id === ANIME_KEYWORD_ID
    );
    const metadataSettings = getSettings().metadataSettings;
    let tv = tmdbTv;
    if (
      (isAnime ? metadataSettings.anime : metadataSettings.tv) ===
      MetadataProviderType.TVDB
    ) {
      try {
        tv = await (
          await getMetadataProvider(isAnime ? 'anime' : 'tv')
        ).getTvShow({
          tvId,
          language,
        });
        tv = {
          ...tv,
          name: tv.name || tmdbTv.name,
          original_name: tv.original_name || tmdbTv.original_name,
          overview: tv.overview || tmdbTv.overview,
          first_air_date: tv.first_air_date || tmdbTv.first_air_date,
          episode_run_time:
            tv.episode_run_time?.length > 0
              ? tv.episode_run_time
              : tmdbTv.episode_run_time,
          genres: tv.genres?.length > 0 ? tv.genres : tmdbTv.genres,
          networks: tv.networks?.length > 0 ? tv.networks : tmdbTv.networks,
          production_companies:
            tv.production_companies?.length > 0
              ? tv.production_companies
              : tmdbTv.production_companies,
          credits: tv.credits?.crew?.length > 0 ? tv.credits : tmdbTv.credits,
          external_ids: {
            ...tmdbTv.external_ids,
            ...tv.external_ids,
          },
        };
      } catch (error) {
        logger.debug(
          'Configured TV metadata provider failed; using the cached aggregate',
          {
            label: 'Video Metadata',
            tvId,
            errorMessage:
              error instanceof Error ? error.message : String(error),
          }
        );
      }
    }
    const media = await Media.getMedia(tv.id, MediaType.TV, req.user);

    const onUserWatchlist = req.user
      ? await getRepository(Watchlist).exists({
          where: {
            tmdbId: tvId,
            mediaType: MediaType.TV,
            requestedBy: { id: req.user.id },
          },
        })
      : false;

    const data = mapTvDetails(tv, media, onUserWatchlist);

    await upsertMediaSearchMetadata(media?.id, {
      title: data.name,
      overview: data.overview,
      posterPath: data.posterPath,
      alternateTitle: data.originalName,
      releaseDate: data.firstAirDate,
      genres: data.genres.map((genre) => genre.name).join(', '),
      runtime: data.episodeRunTime[0]
        ? `${data.episodeRunTime[0]} minutes`
        : undefined,
      creator: data.createdBy.map((creator) => creator.name).join(', '),
      writer: data.credits.crew
        .filter((credit) =>
          ['Writer', 'Screenplay', 'Story', 'Teleplay'].includes(credit.job)
        )
        .map((credit) => credit.name)
        .join(', '),
      studio: data.productionCompanies
        .map((company) => company.name)
        .join(', '),
      network: data.networks.map((network) => network.name).join(', '),
      format: 'Series',
      provider: provenance.sources
        .map((source) => source.source.toUpperCase())
        .join(' '),
      videoMetadataExpiresAt: new Date(provenance.expiresAt),
      externalIds: [
        data.id,
        data.externalIds.imdbId,
        data.externalIds.tvdbId,
        tmdbTv.external_ids.wikidata_id,
      ]
        .filter(Boolean)
        .join(' '),
    });

    data.metadataSources = provenance.sources;
    data.metadataProvenance = provenance.fields;
    data.supplementalMetadata = provenance.supplemental;
    if (provenance.supplemental.posterUrl) {
      enqueueImageCacheWarm([provenance.supplemental.posterUrl]);
    }
    data.metadataExpiresAt = provenance.expiresAt;

    return res.status(200).json(filterEntityResponse(data, req.user));
  } catch (e) {
    if (e instanceof VideoMetadataNotFoundError) {
      return next({ status: 404, message: 'Series not found.', cause: e });
    }
    logger.debug('Something went wrong retrieving series', {
      label: 'API',
      errorMessage: e.message,
      tvId: req.params.id,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve series.',
      cause: e,
    });
  }
});

tvRoutes.get('/:id/cover', async (req, res) => {
  const tvId = parseTvRouteId(req.params.id);
  if (!tvId) {
    return res.status(404).send('Series cover not found');
  }

  const mediaId = parseOptionalPositiveInt(req.query.mediaId, 1_000_000_000);
  // The OpenAPI validator turns is4k into a boolean; accept the raw text too.
  const is4kQuery: unknown = req.query.is4k;
  const is4k =
    is4kQuery === true || is4kQuery === 'true'
      ? true
      : is4kQuery === false || is4kQuery === 'false'
        ? false
        : undefined;

  if (!mediaId) {
    return res.status(404).send('Series cover not found');
  }

  const media = await getRepository(Media).findOne({
    where: { id: mediaId, mediaType: MediaType.TV, tmdbId: tvId },
  });
  const coverService = getSeriesCoverService(media ?? undefined, is4k);

  if (!coverService) {
    return res.status(404).send('Series cover not found');
  }

  try {
    const sonarrApi = new SonarrAPI({
      apiKey: coverService.server.apiKey,
      url: SonarrAPI.buildUrl(coverService.server, '/api/v3'),
    });
    const cover = await sonarrApi.getSeriesCover(coverService.seriesId);

    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Content-Type', cover.contentType);
    res.setHeader('Content-Length', cover.imageBuffer.length);
    return res.status(200).send(cover.imageBuffer);
  } catch (e) {
    logger.warn('Failed to retrieve Sonarr cover fallback', {
      label: 'TV',
      tvId,
      mediaId,
      is4k: coverService.is4k,
      errorMessage: e instanceof Error ? e.message : 'Unknown error',
    });
    return res.status(404).send('Series cover not found');
  }
});

const getSeasonMetadataProvider = async (tvId: number, user?: User) => {
  let tmdbTv: Awaited<ReturnType<TheMovieDb['getTvShow']>>;
  try {
    tmdbTv = await new TheMovieDb().getTvShow({ tvId });
  } catch (error) {
    // Anime detection normally selects a separate metadata provider. If the
    // show lookup is temporarily unavailable, a normal TV request can still
    // load seasons from the configured TV provider. Do not take that fallback
    // when a per-user maturity cap needs the show rating to be checked.
    if (
      user &&
      hasVideoMaturityLimit(
        await getUserVideoMaturityPolicy(user.id),
        MediaType.TV
      )
    ) {
      throw error;
    }
    logger.warn(
      'Unable to classify series metadata provider; using TV provider',
      {
        label: 'TV',
        tvId,
        errorMessage: error instanceof Error ? error.message : String(error),
      }
    );
    return {
      isAnime: false,
      provider: await getMetadataProvider('tv'),
    };
  }
  if (
    user &&
    !isVideoAllowedByMaturityPolicy(
      tmdbTv,
      MediaType.TV,
      await getUserVideoMaturityPolicy(user.id)
    )
  ) {
    return undefined;
  }

  const isAnime = tmdbTv.keywords.results.some(
    (keyword: TmdbKeyword) => keyword.id === ANIME_KEYWORD_ID
  );
  return {
    isAnime,
    provider: await getMetadataProvider(isAnime ? 'anime' : 'tv'),
  };
};

const requestSeasonBatchRateLimit = rateLimit({
  windowMs: 60_000,
  // Small client batches avoid proxy timeouts on long-running series.
  limit: 24,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) =>
    req.user?.id ? `user:${req.user.id}` : getRateLimitKey(req),
  skip: () =>
    process.env.NODE_ENV === 'test' || process.env.E2E_TESTS === 'true',
});

const getRequestSeason = async (
  provider: Awaited<ReturnType<typeof getMetadataProvider>>,
  tvId: number,
  seasonNumber: number,
  language?: string
) => {
  let emptySeason: Awaited<ReturnType<typeof provider.getTvSeason>> | undefined;
  try {
    const season = await provider.getTvSeason({ tvId, seasonNumber, language });
    if (
      season.season_number === seasonNumber &&
      season.id > 0 &&
      Array.isArray(season.episodes)
    ) {
      if (season.episodes.length > 0 || isTheMovieDbProvider(provider)) {
        return season;
      }
      // Some configured providers return a structurally valid season without
      // episodes for long-running shows. Check TMDB before treating that as a
      // genuinely empty season; retain the configured response if TMDB has no
      // usable replacement.
      emptySeason = season;
    }
  } catch (error) {
    logger.debug('Configured provider failed to retrieve request season', {
      label: 'TV',
      tvId,
      seasonNumber,
      errorMessage: error instanceof Error ? error.message : String(error),
    });
  }

  if (isTheMovieDbProvider(provider)) return emptySeason;

  try {
    const season = await new TheMovieDb().getTvSeason({
      tvId,
      seasonNumber,
      language,
    });
    return season.season_number === seasonNumber &&
      season.id > 0 &&
      Array.isArray(season.episodes) &&
      season.episodes.length > 0
      ? season
      : emptySeason;
  } catch (error) {
    logger.debug('TMDB fallback failed to retrieve request season', {
      label: 'TV',
      tvId,
      seasonNumber,
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
};

tvRoutes.get(
  '/:id/seasons',
  requestSeasonBatchRateLimit,
  async (req, res, next) => {
    const tvId = parseTvRouteId(req.params.id);
    if (!tvId) {
      return next({ status: 404, message: 'Season not found.' });
    }

    const rawSeasonNumbers = req.query.seasonNumbers;
    const seasonNumbers =
      typeof rawSeasonNumbers === 'string' &&
      rawSeasonNumbers.length <= REQUEST_SEASON_BATCH_SIZE * 6 - 1
        ? rawSeasonNumbers.split(',').map(parseSeasonRouteNumber)
        : [];
    if (
      seasonNumbers.length === 0 ||
      seasonNumbers.length > REQUEST_SEASON_BATCH_SIZE ||
      seasonNumbers.some((seasonNumber) => seasonNumber === undefined)
    ) {
      return next({
        status: 400,
        message: 'Provide 1 to 20 valid season numbers.',
      });
    }

    const parsedLanguage = parseOptionalLanguage(req.query.language);
    if ('error' in parsedLanguage) {
      return res
        .status(400)
        .json({ status: 400, message: parsedLanguage.error });
    }
    const language = parsedLanguage.value ?? req.metadataLocale;

    try {
      const metadata = await getSeasonMetadataProvider(tvId, req.user);
      if (!metadata) {
        return next({ status: 404, message: 'Season not found.' });
      }

      // The request tree already has library availability from the series
      // response. Keep episode metadata independent of linked library lookups.
      const requestedSeasonNumbers = [
        ...new Set(seasonNumbers.filter((number) => number !== undefined)),
      ];
      const seasons = await mapWithConcurrency(
        requestedSeasonNumbers,
        3,
        async (seasonNumber) => {
          try {
            const season = await getRequestSeason(
              metadata.provider,
              tvId,
              seasonNumber,
              language
            );
            return season ? mapSeasonWithEpisodes(season) : undefined;
          } catch (error) {
            logger.debug('Something went wrong retrieving season', {
              label: 'API',
              tvId,
              seasonNumber,
              errorMessage:
                error instanceof Error ? error.message : String(error),
            });
            return undefined;
          }
        }
      );
      const loadedSeasonNumbers = new Set(
        seasons.flatMap((season) => (season ? [season.seasonNumber] : []))
      );
      const missingSeasonNumbers = requestedSeasonNumbers.filter(
        (seasonNumber) => !loadedSeasonNumbers.has(seasonNumber)
      );
      if (missingSeasonNumbers.length > 0) {
        // Retry only missing seasons serially. Some metadata providers reject
        // concurrent season lookups even when the individual requests succeed.
        const recoveredSeasons = await mapWithConcurrency(
          missingSeasonNumbers,
          1,
          async (seasonNumber) => {
            try {
              const season = await getRequestSeason(
                metadata.provider,
                tvId,
                seasonNumber,
                language
              );
              return season ? mapSeasonWithEpisodes(season) : undefined;
            } catch (error) {
              logger.debug('Serial season recovery failed', {
                label: 'API',
                tvId,
                seasonNumber,
                errorMessage:
                  error instanceof Error ? error.message : String(error),
              });
              return undefined;
            }
          }
        );
        seasons.push(...recoveredSeasons);
      }
      return res
        .status(200)
        .json(seasons.filter((season) => season !== undefined));
    } catch (error) {
      logger.debug('Something went wrong retrieving series for season batch', {
        label: 'API',
        tvId,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      return next({ status: 500, message: 'Unable to retrieve season.' });
    }
  }
);

tvRoutes.get('/:id/season/:seasonNumber', async (req, res, next) => {
  const tvId = parseTvRouteId(req.params.id);
  const seasonNumber = parseSeasonRouteNumber(req.params.seasonNumber);
  if (!tvId || seasonNumber === undefined) {
    return next({ status: 404, message: 'Season not found.' });
  }
  const parsedLanguage = parseOptionalLanguage(req.query.language);
  if ('error' in parsedLanguage) {
    return res.status(400).json({ status: 400, message: parsedLanguage.error });
  }
  const language = parsedLanguage.value ?? req.metadataLocale;

  try {
    const metadata = await getSeasonMetadataProvider(tvId, req.user);
    if (!metadata) {
      return next({ status: 404, message: 'Season not found.' });
    }
    const { isAnime, provider: metadataProvider } = metadata;

    const season = await metadataProvider.getTvSeason({
      tvId,
      seasonNumber,
      language,
    });

    const mappedSeason = mapSeasonWithEpisodes(season);
    const settings = getSettings();
    const metadataSource = isAnime
      ? settings.metadataSettings.anime
      : settings.metadataSettings.tv;
    if (settings.main.trackEpisodeAvailability) {
      const availabilitySources = getActiveEpisodeAvailabilitySources(
        metadataSource,
        {
          sonarr: getExternalRuntimeConfig().sonarr,
          plex: settings.plex,
          jellyfin: settings.jellyfin,
          mediaServerType: settings.main.mediaServerType,
        },
        settings.main.enable4k
      );
      const availability = await getEpisodeAvailability(
        tvId,
        seasonNumber,
        metadataSource,
        availabilitySources,
        settings.main.enable4k
      );
      await restrictEpisodeAvailabilityForUser(
        availability,
        await getRepository(Media).findOneBy({
          tmdbId: tvId,
          mediaType: MediaType.TV,
        }),
        await getPresentationMediaServerAccessContext(req.user),
        seasonNumber
      );
      mappedSeason.episodes = mappedSeason.episodes.map((episode) => {
        const episodeAvailability = availability.get(episode.episodeNumber);
        if (!episodeAvailability) return episode;
        return {
          ...episode,
          ...(episodeAvailability.sonarrAvailability
            ? { sonarrAvailability: episodeAvailability.sonarrAvailability }
            : {}),
          ...(episodeAvailability.sources.length > 0
            ? { availabilitySources: episodeAvailability.sources }
            : {}),
        };
      });
    }

    return res.status(200).json(mappedSeason);
  } catch (e) {
    if (isHttpNotFoundError(e)) {
      return next({ status: 404, message: 'Season not found.' });
    }
    logger.debug('Something went wrong retrieving season', {
      label: 'API',
      errorMessage: e.message,
      tvId: req.params.id,
      seasonNumber: req.params.seasonNumber,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve season.',
    });
  }
});

tvRoutes.get('/:id/recommendations', async (req, res, next) => {
  const tmdb = new TheMovieDb();
  const tvId = parseTvRouteId(req.params.id);
  if (!tvId) {
    return next({ status: 404, message: 'Series not found.' });
  }
  const parsedLanguage = parseOptionalLanguage(req.query.language);
  if ('error' in parsedLanguage) {
    return res.status(400).json({ status: 400, message: parsedLanguage.error });
  }
  const parsedShuffleSeed = parseOptionalBoundedString(req.query.shuffleSeed, {
    fieldName: 'Shuffle seed',
    maxLength: maxShuffleSeedLength,
  });
  if ('error' in parsedShuffleSeed) {
    return res
      .status(400)
      .json({ status: 400, message: parsedShuffleSeed.error });
  }
  const language = parsedLanguage.value ?? req.metadataLocale;

  try {
    const results = await tmdb.getTvRecommendations({
      tvId,
      page: parsePositiveInt(req.query.page, 1, 500),
      language,
    });
    const maturityPolicy = req.user
      ? await getUserVideoMaturityPolicy(req.user.id)
      : { movie: null, tv: null };
    const maturityFilteredResults = await filterVideoResultsByMaturityPolicy(
      tmdb,
      maturityPolicy,
      MediaType.TV,
      results.results,
      language
    );
    const rankedResults = rankTmdbTvResults(
      maturityFilteredResults,
      parsedShuffleSeed.value
    );

    const media = await Media.getRelatedMedia(
      req.user,
      rankedResults.map((result) => ({
        tmdbId: result.id,
        mediaType: MediaType.TV,
      })),
      { includeActiveRequest: true }
    );

    return res.status(200).json({
      page: results.page,
      totalPages: results.total_pages,
      totalResults: results.total_results,
      results: rankedResults.map((result) =>
        mapTvResult(
          result,
          media.find(
            (req) => req.tmdbId === result.id && req.mediaType === MediaType.TV
          )
        )
      ),
    });
  } catch (e) {
    if (isHttpNotFoundError(e)) {
      return next({ status: 404, message: 'Series not found.' });
    }
    logger.debug('Something went wrong retrieving series recommendations', {
      label: 'API',
      errorMessage: e.message,
      tvId: req.params.id,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve series recommendations.',
    });
  }
});

tvRoutes.get('/:id/similar', async (req, res, next) => {
  const tmdb = new TheMovieDb();
  const tvId = parseTvRouteId(req.params.id);
  if (!tvId) {
    return next({ status: 404, message: 'Series not found.' });
  }
  const parsedLanguage = parseOptionalLanguage(req.query.language);
  if ('error' in parsedLanguage) {
    return res.status(400).json({ status: 400, message: parsedLanguage.error });
  }
  const parsedShuffleSeed = parseOptionalBoundedString(req.query.shuffleSeed, {
    fieldName: 'Shuffle seed',
    maxLength: maxShuffleSeedLength,
  });
  if ('error' in parsedShuffleSeed) {
    return res
      .status(400)
      .json({ status: 400, message: parsedShuffleSeed.error });
  }
  const language = parsedLanguage.value ?? req.metadataLocale;

  try {
    const results = await tmdb.getTvSimilar({
      tvId,
      page: parsePositiveInt(req.query.page, 1, 500),
      language,
    });
    const maturityPolicy = req.user
      ? await getUserVideoMaturityPolicy(req.user.id)
      : { movie: null, tv: null };
    const maturityFilteredResults = await filterVideoResultsByMaturityPolicy(
      tmdb,
      maturityPolicy,
      MediaType.TV,
      results.results,
      language
    );
    const rankedResults = rankTmdbTvResults(
      maturityFilteredResults,
      parsedShuffleSeed.value
    );

    const media = await Media.getRelatedMedia(
      req.user,
      rankedResults.map((result) => ({
        tmdbId: result.id,
        mediaType: MediaType.TV,
      })),
      { includeActiveRequest: true }
    );

    return res.status(200).json({
      page: results.page,
      totalPages: results.total_pages,
      totalResults: results.total_results,
      results: rankedResults.map((result) =>
        mapTvResult(
          result,
          media.find(
            (req) => req.tmdbId === result.id && req.mediaType === MediaType.TV
          )
        )
      ),
    });
  } catch (e) {
    if (isHttpNotFoundError(e)) {
      return next({ status: 404, message: 'Series not found.' });
    }
    logger.debug('Something went wrong retrieving similar series', {
      label: 'API',
      errorMessage: e.message,
      tvId: req.params.id,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve similar series.',
    });
  }
});

tvRoutes.get('/:id/ratings', async (req, res, next) => {
  const tmdb = new TheMovieDb();
  const rtapi = new RottenTomatoes();
  const tvId = parseTvRouteId(req.params.id);
  if (!tvId) {
    return next({ status: 404, message: 'Series not found.' });
  }

  try {
    const tv = await tmdb.getTvShow({
      tvId,
    });
    if (
      req.user &&
      !isVideoAllowedByMaturityPolicy(
        tv,
        MediaType.TV,
        await getUserVideoMaturityPolicy(req.user.id)
      )
    ) {
      return next({ status: 404, message: 'Series not found.' });
    }

    const rtratings = await rtapi.getTVRatings(
      tv.name,
      tv.first_air_date ? Number(tv.first_air_date.slice(0, 4)) : undefined
    );

    if (!rtratings) {
      return next({
        status: 404,
        message: 'Rotten Tomatoes ratings not found.',
      });
    }

    return res.status(200).json(rtratings);
  } catch (e) {
    logger.debug('Something went wrong retrieving series ratings', {
      label: 'API',
      errorMessage: e.message,
      tvId: req.params.id,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve series ratings.',
    });
  }
});

tvRoutes.get('/:id/ratingscombined', async (req, res, next) => {
  const tmdb = new TheMovieDb();
  const rtapi = new RottenTomatoes();
  const mdblistApi = MdblistAPI.getInstance();
  const tvId = parseTvRouteId(req.params.id);
  if (!tvId) {
    return next({ status: 404, message: 'Series not found.' });
  }

  try {
    const tv = await tmdb.getTvShow({ tvId });
    if (
      req.user &&
      !isVideoAllowedByMaturityPolicy(
        tv,
        MediaType.TV,
        await getUserVideoMaturityPolicy(req.user.id)
      )
    ) {
      return next({ status: 404, message: 'Series not found.' });
    }
    const [rtResult, mdblistResult] = await Promise.allSettled([
      rtapi.getTVRatings(
        tv.name,
        tv.first_air_date ? Number(tv.first_air_date.slice(0, 4)) : undefined
      ),
      mdblistApi.getRatings('tv', tvId),
    ]);
    const rtratings = rtResult.status === 'fulfilled' ? rtResult.value : null;
    const mdblistRatings =
      mdblistResult.status === 'fulfilled' &&
      hasMdblistRatingScores(mdblistResult.value)
        ? mdblistResult.value
        : undefined;

    if (!rtratings && !mdblistRatings) {
      const providerFailed = [rtResult, mdblistResult].some(
        (result) => result.status === 'rejected'
      );
      return next({
        status: providerFailed ? 502 : 404,
        message: providerFailed
          ? 'Rating providers are temporarily unavailable.'
          : 'No ratings found.',
      });
    }

    const ratings: RatingResponse = {
      ...(rtratings ? { rt: rtratings } : {}),
      ...(mdblistRatings ? { mdblist: mdblistRatings } : {}),
    };
    return res.status(200).json(ratings);
  } catch (e) {
    logger.debug('Something went wrong retrieving combined series ratings', {
      label: 'API',
      errorMessage: e instanceof Error ? e.message : String(e),
      tvId: req.params.id,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve series ratings.',
    });
  }
});

export default tvRoutes;
