import GithubAPI from '@server/api/github';
import PushoverAPI from '@server/api/pushover';
import TheMovieDb from '@server/api/themoviedb';
import type {
  TmdbMovieResult,
  TmdbTvResult,
} from '@server/api/themoviedb/interfaces';
import { MediaType } from '@server/constants/media';
import type { MediaCategoryKey } from '@server/constants/mediaCategories';
import dataSource, { getRepository } from '@server/datasource';
import DiscoverSlider from '@server/entity/DiscoverSlider';
import { User } from '@server/entity/User';
import type { StatusResponse } from '@server/interfaces/api/settingsInterfaces';
import { isContentRestricted } from '@server/lib/contentRestriction';
import { Permission } from '@server/lib/permissions';
import { getSettings } from '@server/lib/settings';
import { isUserMediaCategoryEnabled } from '@server/lib/userMediaCategories';
import {
  UserMutationActorUnauthorizedError,
  runUserSecurityReadWithActor,
} from '@server/lib/userSecurityMutation';
import { filterVideoItemsForUser } from '@server/lib/videoMaturityPolicy';
import logger from '@server/logger';
import { apiResponseCache } from '@server/middleware/apiResponseCache';
import { checkUser, isAuthenticated } from '@server/middleware/auth';
import { authorizedRouteAccess } from '@server/middleware/authorizedMutation';
import { contentRestrictionMiddleware } from '@server/middleware/contentRestriction';
import deprecatedRoute from '@server/middleware/deprecation';
import { mapProductionCompany } from '@server/models/Movie';
import { mapNetwork } from '@server/models/Tv';
import { mapWatchProviderDetails } from '@server/models/common';
import overrideRuleRoutes from '@server/routes/overrideRule';
import settingsRoutes, { parseTlsSettingsBody } from '@server/routes/settings';
import watchlistRoutes from '@server/routes/watchlist';
import {
  appDataPath,
  appDataPermissions,
  appDataStatus,
  appDataWritable,
  misplacedConfigMount,
} from '@server/utils/appDataVolume';
import { getAppVersion, getCommitTag } from '@server/utils/appVersion';
import restartFlag from '@server/utils/restartFlag';
import { parsePositiveRouteId } from '@server/utils/routeId';
import { getRateLimitKey } from '@server/utils/security';
import {
  getTlsCaCertificate,
  getTlsConfigurationStatus,
  getTlsRuntimeInfo,
} from '@server/utils/tls';
import {
  parseBoundedString,
  parseOptionalBoundedString,
  parseOptionalLanguage,
  parseOptionalQueryBoolean,
} from '@server/utils/validation';
import { Router, type Request, type RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import semver from 'semver';
import adultRoutes from './adult';
import artistRoutes from './artist';
import associationRoutes from './association';
import authRoutes from './auth';
import authorRoutes from './author';
import blocklistRoutes from './blocklist';
import bookRoutes from './book';
import bookRecommendationRoutes from './bookRecommendations';
import bookSeriesRoutes from './bookSeries';
import calendarRoutes from './calendar';
import clientApiKeyRoutes from './clientApiKeys';
import collectionRoutes from './collection';
import collectionCatalogRoutes from './collectionCatalog';
import collectorRoutes from './collectors';
import comicRoutes from './comic';
import continuationRoutes from './continuation';
import desktopRoutes from './desktop';
import discoverRoutes, { createTmdbWithRegionLanguage } from './discover';
import discoveryIntegrationRoutes from './discoveryIntegrations';
import editionRoutes from './editions';
import externalRequestListRoutes from './externalRequestLists';
import followRoutes from './follow';
import franchiseRoutes from './franchise';
import gameContentRoutes from './gameContent';
import gameLibraryRoutes from './gameLibrary';
import { imageCacheWarmRateLimit, warmImageCache } from './imageproxy';
import indexerSearchRoutes from './indexerSearch';
import interfaceThemeRoutes from './interfaceThemes';
import issueRoutes from './issue';
import issueCommentRoutes from './issueComment';
import librarySourcesRoutes from './librarySources';
import liveRoutes from './live';
import liveTvRoutes from './liveTv';
import lumenRoutes from './lumen';
import magazineRoutes from './magazine';
import mediaRoutes from './media';
import movieRoutes from './movie';
import musicRoutes from './music';
import myBooksRoutes from './myBooks';
import patchRoutes from './patches';
import personRoutes from './person';
import playbackRoutes from './playback';
import playlistRoutes from './playlist';
import podcastRoutes from './podcast';
import podcastProxyRoutes from './podcastProxy';
import queueInterventionRoutes from './queueInterventions';
import readMeABookRoutes from './readmeabook';
import requestRoutes from './request';
import resolveRoutes from './resolve';
import searchRoutes from './search';
import seriesRoutes from './series';
import serviceRoutes from './service';
import slackActionRoutes from './slackActions';
import softwareRoutes from './software';
import soulseekRoutes, { trackRequestRoutes } from './soulseek';
import sportarrRoutes from './sportarr';
import swipeRoutes from './swipe';
import togetherRoutes from './together';
import tvRoutes from './tv';
import user from './user';
import watchSessionRoutes from './watchSessions';

const router = Router();
const maxTmdbId = 1_000_000_000;
const MAX_PUSHOVER_TOKEN_LENGTH = 256;
const MAX_WATCH_REGION_LENGTH = 16;

const categoryAvailabilityGuard =
  (
    categories: readonly MediaCategoryKey[],
    mode: 'all' | 'any' = 'all'
  ): RequestHandler =>
  (req, res, next) => {
    const available =
      mode === 'all'
        ? categories.every((category) =>
            isUserMediaCategoryEnabled(req.user, category)
          )
        : categories.some((category) =>
            isUserMediaCategoryEnabled(req.user, category)
          );
    if (!available) {
      return res.status(404).json({ status: 404, message: 'Not found.' });
    }
    return next();
  };

const adultContentPermissionGuard: RequestHandler = (req, res, next) => {
  if (isContentRestricted(req.user)) {
    return res.status(404).json({ status: 404, message: 'Not found.' });
  }
  if (
    !req.user?.hasPermission(
      [Permission.ADMIN, Permission.MANAGE_REQUESTS, Permission.REQUEST_ADULT],
      { type: 'or' }
    )
  ) {
    return res.status(403).json({
      status: 403,
      message: 'You do not have permission to access adult media.',
    });
  }
  return next();
};

const parseTmdbRouteId = (id: unknown): number | undefined =>
  parsePositiveRouteId(id, maxTmdbId);

const publicStatusRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () =>
    process.env.NODE_ENV === 'test' || process.env.E2E_TESTS === 'true',
});
export const PUBLIC_BACKDROPS_RATE_LIMIT = {
  windowMs: 60 * 1000,
  limit: 30,
} as const;
export const EXTERNAL_METADATA_RATE_LIMIT = {
  windowMs: 60 * 1000,
  limit: 60,
} as const;
const publicBackdropsRateLimit = rateLimit({
  ...PUBLIC_BACKDROPS_RATE_LIMIT,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
  keyGenerator: getRateLimitKey,
});
const externalMetadataRateLimit = rateLimit({
  ...EXTERNAL_METADATA_RATE_LIMIT,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () =>
    process.env.NODE_ENV === 'test' || process.env.E2E_TESTS === 'true',
  keyGenerator: (req) => `user:${req.user!.id}`,
});
const MUSIC_METADATA_RATE_LIMIT_EXEMPT_PATTERNS = [
  /^\/library-art\/[^/]+\/[^/]+\/?$/,
  /^\/artist-image\/[^/]+\/?$/,
  /^\/album-art\/[^/]+\/?$/,
  /^\/song-art\/?$/,
  /^\/preview\/?$/,
  /^\/activity\/?$/,
  /^\/library-overview\/?$/,
  /^\/search\/?$/,
];
const isMusicExternalMetadataExempt = (req: Request): boolean =>
  (req.method === 'GET' || req.method === 'HEAD') &&
  MUSIC_METADATA_RATE_LIMIT_EXEMPT_PATTERNS.some((pattern) =>
    pattern.test(req.path)
  );
const musicExternalMetadataRateLimit: RequestHandler = (req, res, next) => {
  if (isMusicExternalMetadataExempt(req)) {
    return next();
  }
  return externalMetadataRateLimit(req, res, next);
};

const parsePushoverToken = (value: unknown) =>
  parseBoundedString(value, {
    fieldName: 'Pushover application token',
    maxLength: MAX_PUSHOVER_TOKEN_LENGTH,
  });

const parseWatchRegion = (value: unknown) =>
  parseOptionalBoundedString(value, {
    fieldName: 'Watch region',
    maxLength: MAX_WATCH_REGION_LENGTH,
  });

export const getCommitUpdateStatus = (
  commits: { sha: string; commit: { message: string } }[],
  commitTag: string
): { updateAvailable: boolean; commitsBehind: number } | null => {
  const relevantCommits = commits.filter(
    (commit) => !commit.commit.message.includes('[skip ci]')
  );

  if (relevantCommits.length === 0) {
    return null;
  }

  if (relevantCommits[0].sha === commitTag) {
    return { updateAvailable: false, commitsBehind: 0 };
  }

  const commitIndex = relevantCommits.findIndex(
    (commit) => commit.sha === commitTag
  );

  return {
    updateAvailable: true,
    // If the current commit is older than the fetched window, the exact count
    // is unknown but it is at least the number of relevant commits returned.
    commitsBehind: commitIndex >= 0 ? commitIndex : relevantCommits.length,
  };
};

export const getReleaseUpdateStatus = (
  releases: {
    tag_name: string;
    prerelease: boolean;
    draft: boolean;
  }[],
  currentVersion: string
): boolean | null => {
  const installedVersion = semver.valid(currentVersion);
  if (!installedVersion) {
    return null;
  }

  const stableVersions = releases
    .filter((release) => !release.prerelease && !release.draft)
    .map((release) => semver.valid(release.tag_name))
    .filter((version): version is string => version !== null);

  if (stableVersions.length === 0) {
    return null;
  }

  return stableVersions.some((version) => semver.gt(version, installedVersion));
};

// Public CSS-only themes load on sign-in/setup routes before session checks.
router.use('/interface-themes', interfaceThemeRoutes);
router.use(checkUser);
router.use('/lumen', lumenRoutes);
router.use('/library-sources', librarySourcesRoutes);
router.use('/my-books', myBooksRoutes);
router.use(contentRestrictionMiddleware);
router.use(apiResponseCache);

router.get('/status/ready', publicStatusRateLimit, async (_req, res) => {
  try {
    await dataSource.query('SELECT 1');
    return res.status(204).send();
  } catch {
    return res.status(503).send();
  }
});

router.get('/status/tls', publicStatusRateLimit, (_req, res) => {
  const settings = getSettings();
  const configured = getTlsConfigurationStatus(settings.network.tls);
  return res
    .set('Cache-Control', 'no-store')
    .status(200)
    .json({
      ...getTlsRuntimeInfo(),
      configuredMode: configured.mode,
      configuredHttpsPort: configured.httpsPort,
      configuredHttpAuthAllowed: configured.httpAuthAllowed,
      configuredRedirectsHttpToHttps: configured.redirectsHttpToHttps,
      showProvidedCertificateNotice:
        settings.network.tls.showProvidedCertificateNotice !== false,
      showLoginTransportWarning:
        settings.network.tls.showLoginTransportWarning !== false,
      environmentOverrides: configured.environmentOverrides,
      pendingRestart: restartFlag.isSet(),
      setupRequired: !settings.public.initialized,
    });
});

router.post(
  '/status/tls/bootstrap',
  publicStatusRateLimit,
  async (req, res) => {
    const settings = getSettings();
    const hasUsers = (await getRepository(User).count()) > 0;
    if (
      settings.public.initialized ||
      (hasUsers && !req.user?.hasPermission(Permission.ADMIN))
    ) {
      return res.status(403).json({
        message:
          'Transport bootstrap is only available before setup is complete or to an authenticated administrator.',
      });
    }
    const configured = getTlsConfigurationStatus(settings.network.tls);
    if (configured.environmentOverrides.length > 0) {
      return res.status(409).json({
        message: `Transport is controlled by environment variables: ${configured.environmentOverrides.join(', ')}.`,
      });
    }
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res
        .status(400)
        .json({ message: 'Request body must be an object.' });
    }

    const parsed = parseTlsSettingsBody(
      { tls: req.body },
      settings.network.tls
    );
    if ('error' in parsed) {
      return res.status(400).json({ message: parsed.error });
    }

    const tls = {
      ...settings.network.tls,
      ...(parsed.value.tls as Partial<typeof settings.network.tls>),
    };
    const network = await settings.persistSection('network', (current) => ({
      ...current,
      tls,
    }));

    return res.status(200).json({
      mode: network.tls.mode,
      pendingRestart: restartFlag.isSet(),
    });
  }
);

router.get('/status/tls/ca', publicStatusRateLimit, (_req, res) => {
  const caCertificate = getTlsCaCertificate();
  if (!caCertificate) {
    return res.status(404).send();
  }

  res.set({
    'Cache-Control': 'no-store',
    'Content-Disposition': 'attachment; filename="seerrng-local-ca.crt"',
    'Content-Type': 'application/x-pem-file',
  });
  return res.status(200).send(caCertificate);
});

router.get<Record<string, never>, StatusResponse>(
  '/status',
  publicStatusRateLimit,
  async (req, res, next) => {
    const settings = getSettings();
    const currentVersion = getAppVersion();
    const commitTag = getCommitTag();
    const parsedCheckUpdate = parseOptionalQueryBoolean(
      req.query.checkUpdateAvailable,
      'checkUpdateAvailable'
    );
    if ('error' in parsedCheckUpdate) {
      return next({ status: 400, message: parsedCheckUpdate.error });
    }
    const checkUpdate =
      parsedCheckUpdate.value ?? settings.fullPublicSettings.versionCheck;
    let updateAvailable = false;
    let commitsBehind = 0;
    let updateCheckSucceeded = false;

    if (checkUpdate) {
      const githubApi = new GithubAPI();
      const branchMatch = currentVersion.match(/^(main)-/);

      if (branchMatch && commitTag !== 'local') {
        const commits = await githubApi.getSeerrCommits({
          branch: branchMatch[1],
        });

        const updateStatus = getCommitUpdateStatus(commits, commitTag);
        if (updateStatus) {
          updateCheckSucceeded = true;
          ({ updateAvailable, commitsBehind } = updateStatus);
        }
      } else if (commitTag !== 'local') {
        const releases = await githubApi.getSeerrReleases();
        const updateStatus = getReleaseUpdateStatus(releases, currentVersion);
        if (updateStatus !== null) {
          updateCheckSucceeded = true;
          updateAvailable = updateStatus;
        }
      }
    }

    return res.status(200).json({
      version: getAppVersion(),
      commitTag: getCommitTag(),
      ...(checkUpdate && {
        updateAvailable,
        ...(commitTag !== 'local' && { updateCheckSucceeded }),
        commitsBehind,
      }),
      restartRequired: restartFlag.isSet(),
    });
  }
);

router.get(
  '/status/appdata',
  isAuthenticated(Permission.ADMIN),
  authorizedRouteAccess(Permission.ADMIN),
  (_req, res) => {
    return res.status(200).json({
      appData: appDataStatus(),
      appDataPath: appDataPath(),
      appDataPermissions: appDataPermissions(),
      appDataWritable: appDataWritable(),
      misplacedConfigMount: misplacedConfigMount() ?? null,
    });
  }
);

router.use('/user', isAuthenticated(), user);
router.use('/live', isAuthenticated(), liveRoutes);
router.use('/live-tv', isAuthenticated(), liveTvRoutes);
router.use('/soulseek', isAuthenticated(), soulseekRoutes);
router.use('/swipe', isAuthenticated(), swipeRoutes);
router.use(
  '/together',
  isAuthenticated(),
  categoryAvailabilityGuard(['tv']),
  externalMetadataRateLimit,
  togetherRoutes
);
router.use('/watch-sessions', isAuthenticated(), watchSessionRoutes);
router.use('/resolve', isAuthenticated(), resolveRoutes);
router.use(
  '/continuation',
  isAuthenticated(),
  categoryAvailabilityGuard(['tv'], 'any'),
  continuationRoutes
);
router.use(
  '/editions',
  isAuthenticated(),
  categoryAvailabilityGuard(['ebook', 'audiobook'], 'any'),
  editionRoutes
);
router.use('/follow', isAuthenticated(), followRoutes);
router.use(
  '/franchise',
  isAuthenticated(),
  categoryAvailabilityGuard(['tv'], 'any'),
  franchiseRoutes
);
router.use(
  '/game-content',
  isAuthenticated(),
  categoryAvailabilityGuard(['game']),
  gameContentRoutes
);
router.use(
  '/patches',
  isAuthenticated(),
  categoryAvailabilityGuard(['retro', 'modern'], 'any'),
  patchRoutes
);
router.use(
  '/book-recommendations',
  isAuthenticated(),
  categoryAvailabilityGuard(['ebook', 'audiobook'], 'any'),
  bookRecommendationRoutes
);
router.use(
  '/collectors',
  isAuthenticated(),
  categoryAvailabilityGuard(['music'], 'any'),
  collectorRoutes
);
router.use(
  '/readmeabook',
  isAuthenticated(),
  categoryAvailabilityGuard(['ebook', 'audiobook'], 'any'),
  readMeABookRoutes
);
router.get('/settings/public', async (req, res) => {
  const settings = getSettings();

  if (!(req.user?.settings?.notificationTypes.webpush ?? true)) {
    return res
      .status(200)
      .json({ ...settings.fullPublicSettings, enablePushRegistration: false });
  } else {
    return res.status(200).json(settings.fullPublicSettings);
  }
});
router.get('/settings/discover', isAuthenticated(), async (_req, res) => {
  const sliderRepository = getRepository(DiscoverSlider);

  const sliders = await sliderRepository.find({ order: { order: 'ASC' } });

  return res.json(sliders);
});
router.get(
  '/settings/notifications/pushover/sounds',
  isAuthenticated(),
  async (req, res, next) => {
    try {
      const requestedUserId =
        req.query.userId === undefined
          ? undefined
          : parsePositiveRouteId(req.query.userId);
      if (req.query.userId !== undefined && !requestedUserId) {
        return next({ status: 400, message: 'Invalid user ID.' });
      }
      const actorId = req.user!.id;
      return await runUserSecurityReadWithActor(
        actorId,
        requestedUserId ?? actorId,
        Permission.ADMIN,
        async (actor) => {
          let rawToken: unknown;
          if (requestedUserId !== undefined) {
            const user = await getRepository(User).findOne({
              where: { id: requestedUserId },
            });
            if (!user) {
              return next({ status: 404, message: 'User not found.' });
            }
            rawToken = user.settings?.pushoverApplicationToken;
          } else {
            if (!actor.hasPermission(Permission.ADMIN)) {
              throw new UserMutationActorUnauthorizedError();
            }
            rawToken =
              getSettings().notifications.agents.pushover.options.accessToken;
          }

          const token = parsePushoverToken(rawToken);
          if ('error' in token) {
            return next({ status: 400, message: token.error });
          }

          const sounds = await new PushoverAPI().getSounds(token.value);
          return res.status(200).json(sounds);
        }
      );
    } catch (e) {
      if (e instanceof UserMutationActorUnauthorizedError) {
        return next({ status: 403, message: 'Access denied.' });
      }
      logger.debug('Something went wrong retrieving Pushover sounds', {
        label: 'API',
        errorMessage: e.message,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve Pushover sounds.',
      });
    }
  }
);
router.use('/settings', isAuthenticated(Permission.ADMIN), settingsRoutes);
router.use(
  '/indexer-search',
  isAuthenticated(Permission.MANAGE_REQUESTS),
  indexerSearchRoutes
);
router.use('/search', isAuthenticated(), searchRoutes);
router.use('/discover', isAuthenticated(), discoverRoutes);
router.use('/request/lists', externalRequestListRoutes);
router.use(
  '/game-library',
  isAuthenticated(),
  categoryAvailabilityGuard(['game', 'retro', 'modern'], 'any'),
  gameLibraryRoutes
);
router.use('/notifications', slackActionRoutes);
router.use('/request', isAuthenticated(), requestRoutes);
router.use('/request/software', softwareRoutes);
router.use('/calendar', isAuthenticated(), calendarRoutes);
router.use(
  '/downloads/interventions',
  isAuthenticated(),
  queueInterventionRoutes
);
router.use('/integrations/discovery', discoveryIntegrationRoutes);
router.use('/playlist', isAuthenticated(), playlistRoutes);
router.use('/playback', isAuthenticated(), playbackRoutes);
router.use('/desktop', desktopRoutes);
router.use('/watchlist', isAuthenticated(), watchlistRoutes);
router.use('/blocklist', isAuthenticated(), blocklistRoutes);
router.use(
  '/blacklist',
  isAuthenticated(),
  deprecatedRoute({
    oldPath: '/api/v1/blacklist',
    newPath: '/api/v1/blocklist',
    sunsetDate: '2026-06-01',
  }),
  blocklistRoutes
);
router.use(
  '/movie',
  isAuthenticated(),
  categoryAvailabilityGuard(['movie']),
  externalMetadataRateLimit,
  movieRoutes
);
router.use(
  '/tv',
  isAuthenticated(),
  categoryAvailabilityGuard(['tv']),
  externalMetadataRateLimit,
  tvRoutes
);
router.use(
  '/music/track-requests',
  isAuthenticated(),
  categoryAvailabilityGuard(['music']),
  trackRequestRoutes
);
router.use(
  '/music',
  isAuthenticated(),
  categoryAvailabilityGuard(['music']),
  musicExternalMetadataRateLimit,
  musicRoutes
);
// Audiobookshelf reads podcast feeds and files here; signed URLs, no session
router.use('/podcast/proxy', podcastProxyRoutes);
router.use('/podcast', isAuthenticated(), podcastRoutes);
router.use(
  '/book',
  isAuthenticated(),
  categoryAvailabilityGuard(['ebook', 'audiobook'], 'any'),
  bookRoutes
);
router.use(
  '/book-series',
  isAuthenticated(),
  categoryAvailabilityGuard(['ebook', 'audiobook'], 'any'),
  bookSeriesRoutes
);
router.use(
  '/comic',
  isAuthenticated(),
  categoryAvailabilityGuard(['comic']),
  externalMetadataRateLimit,
  comicRoutes
);
router.use(
  '/adult',
  isAuthenticated(),
  categoryAvailabilityGuard(['adult']),
  adultContentPermissionGuard,
  externalMetadataRateLimit,
  adultRoutes
);
router.use(
  '/magazine',
  isAuthenticated(),
  categoryAvailabilityGuard(['magazine']),
  externalMetadataRateLimit,
  magazineRoutes
);
router.use(
  '/sportarr',
  isAuthenticated(),
  categoryAvailabilityGuard(['sports']),
  sportarrRoutes
);
router.use(
  '/artist',
  isAuthenticated(),
  categoryAvailabilityGuard(['music']),
  externalMetadataRateLimit,
  artistRoutes
);
router.use('/association', isAuthenticated(), associationRoutes);
router.use(
  '/author',
  isAuthenticated(),
  categoryAvailabilityGuard(['ebook', 'audiobook'], 'any'),
  authorRoutes
);
router.use(
  '/series',
  isAuthenticated(),
  categoryAvailabilityGuard(['tv']),
  seriesRoutes
);
router.use('/media', isAuthenticated(), mediaRoutes);
router.use(
  '/person',
  isAuthenticated(),
  categoryAvailabilityGuard(['movie', 'tv'], 'any'),
  externalMetadataRateLimit,
  personRoutes
);
router.use(
  '/collection',
  isAuthenticated(),
  externalMetadataRateLimit,
  collectionRoutes
);
router.use('/service', isAuthenticated(), serviceRoutes);
router.use(
  '/collection-catalog',
  isAuthenticated(),
  externalMetadataRateLimit,
  collectionCatalogRoutes
);
router.use('/issue', isAuthenticated(), issueRoutes);
router.use('/issueComment', isAuthenticated(), issueCommentRoutes);
router.post(
  '/imageproxy/warm',
  isAuthenticated(),
  imageCacheWarmRateLimit,
  warmImageCache
);
router.use('/auth/client-tokens', isAuthenticated(), clientApiKeyRoutes);
router.use('/auth', authRoutes);
router.use('/overrideRule', isAuthenticated(), overrideRuleRoutes);

router.get('/regions', isAuthenticated(), async (req, res, next) => {
  const tmdb = new TheMovieDb();

  try {
    const regions = await tmdb.getRegions();

    return res.status(200).json(regions);
  } catch (e) {
    logger.debug('Something went wrong retrieving regions', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve regions.',
      cause: e,
    });
  }
});

router.get('/languages', isAuthenticated(), async (req, res, next) => {
  const tmdb = new TheMovieDb();

  try {
    const languages = await tmdb.getLanguages();

    return res.status(200).json(languages);
  } catch (e) {
    logger.debug('Something went wrong retrieving languages', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve languages.',
    });
  }
});

router.get<{ id: string }>(
  '/studio/:id',
  isAuthenticated(),
  async (req, res, next) => {
    const tmdb = new TheMovieDb();
    const studioId = parseTmdbRouteId(req.params.id);
    if (!studioId) {
      return next({ status: 404, message: 'Studio not found.' });
    }

    try {
      const studio = await tmdb.getStudio(studioId);

      return res.status(200).json(mapProductionCompany(studio));
    } catch (e) {
      logger.debug('Something went wrong retrieving studio', {
        label: 'API',
        errorMessage: e.message,
        studioId,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve studio.',
      });
    }
  }
);

router.get<{ id: string }>(
  '/network/:id',
  isAuthenticated(),
  async (req, res, next) => {
    const tmdb = new TheMovieDb();
    const networkId = parseTmdbRouteId(req.params.id);
    if (!networkId) {
      return next({ status: 404, message: 'Network not found.' });
    }

    try {
      const network = await tmdb.getNetwork(networkId);

      return res.status(200).json(mapNetwork(network));
    } catch (e) {
      logger.debug('Something went wrong retrieving network', {
        label: 'API',
        errorMessage: e.message,
        networkId,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve network.',
      });
    }
  }
);

router.get('/genres/movie', isAuthenticated(), async (req, res, next) => {
  const tmdb = new TheMovieDb();
  const parsedLanguage = parseOptionalLanguage(req.query.language);
  if ('error' in parsedLanguage) {
    return res.status(400).json({ status: 400, message: parsedLanguage.error });
  }
  const language = parsedLanguage.value ?? req.metadataLocale;

  try {
    const genres = await tmdb.getMovieGenres({
      language,
    });

    return res.status(200).json(genres);
  } catch (e) {
    logger.debug('Something went wrong retrieving movie genres', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve movie genres.',
    });
  }
});

router.get('/genres/tv', isAuthenticated(), async (req, res, next) => {
  const tmdb = new TheMovieDb();
  const parsedLanguage = parseOptionalLanguage(req.query.language);
  if ('error' in parsedLanguage) {
    return res.status(400).json({ status: 400, message: parsedLanguage.error });
  }
  const language = parsedLanguage.value ?? req.metadataLocale;

  try {
    const genres = await tmdb.getTvGenres({
      language,
    });

    return res.status(200).json(genres);
  } catch (e) {
    logger.debug('Something went wrong retrieving series genres', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve series genres.',
    });
  }
});

router.get('/backdrops', publicBackdropsRateLimit, async (req, res, next) => {
  const tmdb = createTmdbWithRegionLanguage();

  try {
    const data = (
      await tmdb.getAllTrending({
        page: 1,
        timeWindow: 'week',
      })
    ).results.filter(
      (result) => result.media_type === 'movie' || result.media_type === 'tv'
    ) as (TmdbMovieResult | TmdbTvResult)[];

    const allowedItems = req.user
      ? await filterVideoItemsForUser(
          new TheMovieDb(),
          req.user.id,
          data.map((result) => ({
            id: result.id,
            mediaType:
              result.media_type === 'movie' ? MediaType.MOVIE : MediaType.TV,
          }))
        )
      : data.map((result) => ({
          id: result.id,
          mediaType:
            result.media_type === 'movie' ? MediaType.MOVIE : MediaType.TV,
        }));
    const allowedKeys = new Set(
      allowedItems.map((item) => `${item.mediaType}:${item.id}`)
    );

    return res.status(200).json(
      data
        .filter((result) =>
          allowedKeys.has(
            `${result.media_type === 'movie' ? MediaType.MOVIE : MediaType.TV}:${result.id}`
          )
        )
        .filter((result) => !!result.backdrop_path)
        .slice(0, 8)
        .map((result) => ({
          path: result.backdrop_path!,
          title: result.media_type === 'movie' ? result.title : result.name,
          mediaType: result.media_type,
          year:
            (result.media_type === 'movie'
              ? result.release_date
              : result.first_air_date
            )?.slice(0, 4) || undefined,
        }))
    );
  } catch (e) {
    logger.debug('Something went wrong retrieving backdrops', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve backdrops.',
      cause: e,
    });
  }
});

router.get('/keyword/:keywordId', isAuthenticated(), async (req, res, next) => {
  const tmdb = createTmdbWithRegionLanguage();
  const keywordId = parsePositiveRouteId(req.params.keywordId);
  if (!keywordId) {
    return next({ status: 404, message: 'Keyword not found.' });
  }

  try {
    const result = await tmdb.getKeywordDetails({
      keywordId,
    });

    return res.status(200).json(result);
  } catch (e) {
    logger.debug('Something went wrong retrieving keyword data', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve keyword data.',
    });
  }
});

router.get(
  '/watchproviders/regions',
  isAuthenticated(),
  async (req, res, next) => {
    const tmdb = createTmdbWithRegionLanguage();

    try {
      const result = await tmdb.getAvailableWatchProviderRegions({});
      return res.status(200).json(result);
    } catch (e) {
      logger.debug('Something went wrong retrieving watch provider regions', {
        label: 'API',
        errorMessage: e.message,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve watch provider regions.',
      });
    }
  }
);

router.get(
  '/watchproviders/movies',
  isAuthenticated(),
  async (req, res, next) => {
    const tmdb = createTmdbWithRegionLanguage();
    const watchRegion = parseWatchRegion(req.query.watchRegion);
    if ('error' in watchRegion) {
      return next({ status: 400, message: watchRegion.error });
    }

    try {
      const result = await tmdb.getMovieWatchProviders({
        watchRegion: watchRegion.value ?? '',
      });

      return res.status(200).json(mapWatchProviderDetails(result));
    } catch (e) {
      logger.debug('Something went wrong retrieving movie watch providers', {
        label: 'API',
        errorMessage: e.message,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve movie watch providers.',
      });
    }
  }
);

router.get('/watchproviders/tv', isAuthenticated(), async (req, res, next) => {
  const tmdb = createTmdbWithRegionLanguage();
  const watchRegion = parseWatchRegion(req.query.watchRegion);
  if ('error' in watchRegion) {
    return next({ status: 400, message: watchRegion.error });
  }

  try {
    const result = await tmdb.getTvWatchProviders({
      watchRegion: watchRegion.value ?? '',
    });

    return res.status(200).json(mapWatchProviderDetails(result));
  } catch (e) {
    logger.debug('Something went wrong retrieving tv watch providers', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve tv watch providers.',
    });
  }
});

router.get(
  '/certifications/movie',
  isAuthenticated(),
  async (req, res, next) => {
    const tmdb = new TheMovieDb();

    try {
      const certifications = await tmdb.getMovieCertifications();

      return res.status(200).json(certifications);
    } catch (e) {
      logger.error('Something went wrong retrieving movie certifications', {
        label: 'API',
        errorMessage: e.message,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve movie certifications.',
      });
    }
  }
);

router.get('/certifications/tv', isAuthenticated(), async (req, res, next) => {
  const tmdb = new TheMovieDb();

  try {
    const certifications = await tmdb.getTvCertifications();

    return res.status(200).json(certifications);
  } catch (e) {
    logger.debug('Something went wrong retrieving TV certifications', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve TV certifications.',
    });
  }
});

router.get('/', (_req, res) => {
  return res.status(200).json({
    api: 'Seerr API',
    version: '1.0',
  });
});

export default router;
