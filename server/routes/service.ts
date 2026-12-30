import KapowarrAPI from '@server/api/comics/kapowarr';
import LidarrAPI from '@server/api/servarr/lidarr';
import RadarrAPI from '@server/api/servarr/radarr';
import ReadarrAPI from '@server/api/servarr/readarr';
import type { SonarrSeries } from '@server/api/servarr/sonarr';
import SonarrAPI from '@server/api/servarr/sonarr';
import TheMovieDb from '@server/api/themoviedb';
import Tvdb from '@server/api/tvdb';
import { getRepository } from '@server/datasource';
import { User } from '@server/entity/User';
import type {
  ComicServiceOption,
  MagazineServiceOption,
  MusicServiceOption,
  RequestDestinationServiceOption,
  ServiceCommonServer,
  ServiceCommonServerWithDetails,
  WhisparrServiceOption,
} from '@server/interfaces/api/serviceInterfaces';
import { getExternalRuntimeConfig } from '@server/lib/externalRuntimeConfig';
import { getMusicQualityFromLabels } from '@server/lib/musicQuality';
import { Permission } from '@server/lib/permissions';
import {
  applyUserRequestDestinationDefaults,
  getDefaultReadarrServiceId,
} from '@server/lib/requestDestinationPreferences';
import { runWithCurrentServarrService } from '@server/lib/serviceAdmission';
import {
  defaultReaderDeliverySettings,
  getSettings,
} from '@server/lib/settings';
import {
  UserMutationActorUnauthorizedError,
  isUserSessionCredentialVersionCurrent,
  runUserSecurityMutation,
} from '@server/lib/userSecurityMutation';
import logger from '@server/logger';
import { isAuthenticated } from '@server/middleware/auth';
import { authorizedMutation } from '@server/middleware/authorizedMutation';
import {
  classifyBookshelfProvider,
  getBookshelfProviderNotice,
} from '@server/utils/bookshelfProvider';
import { getReadarrServiceFormats } from '@server/utils/readarrService';
import {
  parseNonNegativeRouteId,
  parsePositiveRouteId,
} from '@server/utils/routeId';
import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';

const serviceRoutes = Router();
const maxServiceRouteId = 1_000_000_000;
export const SONARR_LOOKUP_RATE_LIMIT = {
  windowMs: 60 * 1000,
  limit: 30,
} as const;
const sonarrLookupRateLimit = rateLimit({
  ...SONARR_LOOKUP_RATE_LIMIT,
  skip: () =>
    process.env.NODE_ENV === 'test' || process.env.E2E_TESTS === 'true',
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `user:${req.user?.id ?? 'anonymous'}`,
});
const tvdbSeasonRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  skip: () =>
    process.env.NODE_ENV === 'test' || process.env.E2E_TESTS === 'true',
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `user:${req.user?.id ?? 'anonymous'}`,
});

const SERVICE_DETAILS_PERMISSIONS = [
  Permission.REQUEST_ADVANCED,
  Permission.MANAGE_REQUESTS,
];

const canViewOperationalServiceDetails = (req: Request) =>
  req.user?.hasPermission(SERVICE_DETAILS_PERMISSIONS, { type: 'or' }) ?? false;

const runServiceSummaryRead = <Result>(
  req: Request,
  callback: (
    includeOperationalDetails: boolean,
    actor: User
  ) => Result | Promise<Result>
): Promise<Result> => {
  const actorId = req.user?.id;
  if (!actorId) {
    throw new UserMutationActorUnauthorizedError('Service actor is missing.');
  }
  const middlewareGrantedDetails = canViewOperationalServiceDetails(req);

  return runUserSecurityMutation(actorId, async () => {
    const actor = await getRepository(User).findOne({
      where: { id: actorId },
      relations: { settings: true },
    });
    if (!actor) {
      throw new UserMutationActorUnauthorizedError(
        'Service actor no longer exists.'
      );
    }

    if (
      req.session?.userId === actor.id &&
      !isUserSessionCredentialVersionCurrent(
        actor,
        req.session.credentialVersion
      )
    ) {
      throw new UserMutationActorUnauthorizedError(
        'Service credentials changed before admission.'
      );
    }

    return callback(
      middlewareGrantedDetails &&
        actor.hasPermission(SERVICE_DETAILS_PERMISSIONS, { type: 'or' }),
      actor
    );
  });
};

const reportServiceSummaryReadError = (
  error: unknown,
  next: (error?: unknown) => void
) =>
  error instanceof UserMutationActorUnauthorizedError
    ? next({ status: 403, message: 'Access denied.' })
    : next(error);

const parseServiceRouteId = (id: unknown): number | undefined =>
  parseNonNegativeRouteId(id, maxServiceRouteId);

const parsePositiveServiceRouteId = (id: unknown): number | undefined =>
  parsePositiveRouteId(id, maxServiceRouteId);

export const filterSonarrLookupResults = (results: SonarrSeries[]) =>
  results.map(
    ({
      id,
      tvdbId,
      title,
      year,
      overview,
      remotePoster,
      seasonType,
      seasonTypes,
      language,
      originalLanguage,
      originalCountry,
      originalTitle,
      alternateTitles,
      seriesType,
      malIds,
      aniListIds,
      statistics,
    }) => ({
      ...(id !== undefined ? { id } : {}),
      tvdbId,
      title,
      year,
      overview,
      remotePoster,
      ...(seasonType ? { seasonType } : {}),
      ...(seasonTypes?.length ? { seasonTypes } : {}),
      ...(language ? { language } : {}),
      ...(originalLanguage ? { originalLanguage } : {}),
      ...(originalCountry ? { originalCountry } : {}),
      ...(originalTitle ? { originalTitle } : {}),
      ...(alternateTitles?.length ? { alternateTitles } : {}),
      ...(seriesType ? { seriesType } : {}),
      ...(malIds?.length ? { malIds } : {}),
      ...(aniListIds?.length ? { aniListIds } : {}),
      ...(statistics ? { statistics } : {}),
    })
  );

const filterServiceServer = (
  server: ServiceCommonServer,
  includeOperationalDetails: boolean
): ServiceCommonServer => {
  if (includeOperationalDetails) {
    return server;
  }

  return {
    id: server.id,
    name: server.name,
    musicQuality: server.musicQuality,
    is4k: server.is4k,
    isAlt: server.isAlt,
    isDefault: server.isDefault,
    serviceType: server.serviceType,
    tagRequests: server.tagRequests,
    requestButtonLabel: server.requestButtonLabel,
    requestButtonAnimeOnly: server.requestButtonAnimeOnly,
  };
};

serviceRoutes.get('/radarr', async (req, res, next) => {
  try {
    return await runServiceSummaryRead(
      req,
      (includeOperationalDetails, actor) => {
        const settings = getExternalRuntimeConfig();
        const filteredRadarrServers: ServiceCommonServer[] =
          settings.radarr.map((radarr) =>
            filterServiceServer(
              {
                id: radarr.id,
                name: radarr.name,
                is4k: radarr.is4k,
                isAlt: radarr.is4k,
                isDefault: radarr.isDefault,
                activeDirectory: radarr.activeDirectory,
                activeProfileId: radarr.activeProfileId,
                activeTags: radarr.tags ?? [],
                tagRequests: radarr.tagRequests,
                requestButtonLabel: radarr.requestButtonLabel,
                requestButtonAnimeOnly: radarr.requestButtonAnimeOnly ?? false,
              },
              includeOperationalDetails
            )
          );
        const preferredRadarrServers = applyUserRequestDestinationDefaults(
          filteredRadarrServers,
          actor.settings?.requestDestinationDefaults,
          (server) => (server.is4k ? 'movie4k' : 'movie'),
          () => 'radarr'
        );

        return res.status(200).json(preferredRadarrServers);
      }
    );
  } catch (error) {
    return reportServiceSummaryReadError(error, next);
  }
});

serviceRoutes.get<{ radarrId: string }>(
  '/radarr/:radarrId',
  isAuthenticated(SERVICE_DETAILS_PERMISSIONS, { type: 'or' }),
  authorizedMutation<{ radarrId: string }>(
    SERVICE_DETAILS_PERMISSIONS,
    async (req, res, next) => {
      const radarrId = parseServiceRouteId(req.params.radarrId);
      if (radarrId === undefined) {
        return next({
          status: 404,
          message: 'Radarr server with provided ID  does not exist.',
        });
      }
      const details = await runWithCurrentServarrService(
        'radarr',
        radarrId,
        async (radarrSettings) => {
          const radarr = new RadarrAPI({
            apiKey: radarrSettings.apiKey,
            url: RadarrAPI.buildUrl(radarrSettings, '/api/v3'),
          });
          const [profiles, rootFolders, tags] = await Promise.all([
            radarr.getProfiles(),
            radarr.getRootFolders(),
            radarr.getTags(),
          ]);
          return {
            server: {
              id: radarrSettings.id,
              name: radarrSettings.name,
              is4k: radarrSettings.is4k,
              isAlt: radarrSettings.is4k,
              isDefault: radarrSettings.isDefault,
              activeDirectory: radarrSettings.activeDirectory,
              activeProfileId: radarrSettings.activeProfileId,
              activeTags: radarrSettings.tags,
            },
            profiles: profiles.map((profile) => ({
              id: profile.id,
              name: profile.name,
            })),
            rootFolders: rootFolders.map((folder) => ({
              id: folder.id,
              freeSpace: folder.freeSpace,
              path: folder.path,
              totalSpace: folder.totalSpace,
            })),
            tags,
          } as ServiceCommonServerWithDetails;
        }
      );
      return details
        ? res.status(200).json(details)
        : next({
            status: 404,
            message: 'Radarr server with provided ID does not exist.',
          });
    }
  )
);

serviceRoutes.get('/sonarr', async (req, res, next) => {
  try {
    return await runServiceSummaryRead(
      req,
      (includeOperationalDetails, actor) => {
        const settings = getExternalRuntimeConfig();
        const filteredSonarrServers: ServiceCommonServer[] =
          settings.sonarr.map((sonarr) =>
            filterServiceServer(
              {
                id: sonarr.id,
                name: sonarr.name,
                is4k: sonarr.is4k,
                isAlt: sonarr.is4k,
                isDefault: sonarr.isDefault,
                activeDirectory: sonarr.activeDirectory,
                activeProfileId: sonarr.activeProfileId,
                activeAnimeProfileId: sonarr.activeAnimeProfileId,
                activeAnimeDirectory: sonarr.activeAnimeDirectory,
                activeLanguageProfileId: sonarr.activeLanguageProfileId,
                activeAnimeLanguageProfileId:
                  sonarr.activeAnimeLanguageProfileId,
                activeTags: [],
                tagRequests: sonarr.tagRequests,
                requestButtonLabel: sonarr.requestButtonLabel,
                requestButtonAnimeOnly: sonarr.requestButtonAnimeOnly ?? false,
              },
              includeOperationalDetails
            )
          );
        const preferredSonarrServers = applyUserRequestDestinationDefaults(
          filteredSonarrServers,
          actor.settings?.requestDestinationDefaults,
          (server) => (server.is4k ? 'tv4k' : 'tv'),
          () => 'sonarr'
        );

        return res.status(200).json(preferredSonarrServers);
      }
    );
  } catch (error) {
    return reportServiceSummaryReadError(error, next);
  }
});

serviceRoutes.get<{ sonarrId: string }>(
  '/sonarr/:sonarrId',
  isAuthenticated(SERVICE_DETAILS_PERMISSIONS, { type: 'or' }),
  authorizedMutation<{ sonarrId: string }>(
    SERVICE_DETAILS_PERMISSIONS,
    async (req, res, next) => {
      const sonarrId = parseServiceRouteId(req.params.sonarrId);
      if (sonarrId === undefined) {
        return next({
          status: 404,
          message: 'Sonarr server with provided ID does not exist.',
        });
      }

      try {
        const details = await runWithCurrentServarrService(
          'sonarr',
          sonarrId,
          async (sonarrSettings) => {
            const sonarr = new SonarrAPI({
              apiKey: sonarrSettings.apiKey,
              url: SonarrAPI.buildUrl(sonarrSettings, '/api/v3'),
            });
            const systemStatus = await sonarr.getSystemStatus();
            const sonarrMajorVersion = Number(
              systemStatus.version.split('.')[0]
            );
            const [
              profiles,
              rootFolders,
              languageProfiles,
              metadataLanguages,
              tags,
            ] = await Promise.all([
              sonarr.getProfiles(),
              sonarr.getRootFolders(),
              sonarrMajorVersion <= 3
                ? sonarr.getLanguageProfiles()
                : Promise.resolve(null),
              sonarrMajorVersion >= 5
                ? sonarr.getMetadataLanguages()
                : Promise.resolve([]),
              sonarr.getTags(),
            ]);
            return {
              server: {
                id: sonarrSettings.id,
                name: sonarrSettings.name,
                is4k: sonarrSettings.is4k,
                isAlt: sonarrSettings.is4k,
                isDefault: sonarrSettings.isDefault,
                activeDirectory: sonarrSettings.activeDirectory,
                activeProfileId: sonarrSettings.activeProfileId,
                activeAnimeProfileId: sonarrSettings.activeAnimeProfileId,
                activeAnimeDirectory: sonarrSettings.activeAnimeDirectory,
                activeLanguageProfileId: sonarrSettings.activeLanguageProfileId,
                activeAnimeLanguageProfileId:
                  sonarrSettings.activeAnimeLanguageProfileId,
                activeTags: sonarrSettings.tags,
                activeAnimeTags: sonarrSettings.animeTags,
              },
              profiles: profiles.map((profile) => ({
                id: profile.id,
                name: profile.name,
              })),
              rootFolders: rootFolders.map((folder) => ({
                id: folder.id,
                freeSpace: folder.freeSpace,
                path: folder.path,
                totalSpace: folder.totalSpace,
              })),
              languageProfiles,
              metadataLanguages,
              tags,
            } as ServiceCommonServerWithDetails;
          }
        );
        return details
          ? res.status(200).json(details)
          : next({
              status: 404,
              message: 'Sonarr server with provided ID does not exist.',
            });
      } catch (e) {
        return next({ status: 500, message: e.message });
      }
    }
  )
);

serviceRoutes.get('/lidarr', async (req, res, next) => {
  try {
    return await runServiceSummaryRead(
      req,
      (includeOperationalDetails, actor) => {
        const settings = getExternalRuntimeConfig();
        const filteredLidarrServers: ServiceCommonServer[] =
          settings.lidarr.map((lidarr) =>
            filterServiceServer(
              {
                id: lidarr.id,
                name: lidarr.name,
                musicQuality: getMusicQualityFromLabels(
                  lidarr.activeProfileName,
                  lidarr.name
                ),
                is4k: lidarr.is4k,
                isDefault: lidarr.isDefault,
                activeDirectory: lidarr.activeDirectory,
                activeProfileId: lidarr.activeProfileId,
                activeMetadataProfileId: lidarr.activeMetadataProfileId,
                activeTags: lidarr.tags ?? [],
              },
              includeOperationalDetails
            )
          );
        const preferredLidarrServers = applyUserRequestDestinationDefaults(
          filteredLidarrServers,
          actor.settings?.requestDestinationDefaults,
          () => 'music',
          () => 'lidarr'
        );

        return res.status(200).json(preferredLidarrServers);
      }
    );
  } catch (error) {
    return reportServiceSummaryReadError(error, next);
  }
});

const publicHttpUrl = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    if (url.username || url.password) return undefined;
    url.search = '';
    url.hash = '';
    return url.href.replace(/\/+$/, '');
  } catch {
    return undefined;
  }
};

serviceRoutes.get('/music', async (req, res, next) => {
  try {
    return await runServiceSummaryRead(
      req,
      (_includeOperationalDetails, actor) => {
        const settings = getExternalRuntimeConfig();
        const musicServices: MusicServiceOption[] = [
          ...settings.lidarr.map((lidarr): MusicServiceOption => {
            const musicQuality = getMusicQualityFromLabels(
              lidarr.activeProfileName,
              lidarr.name
            );
            return {
              id: lidarr.id,
              name: lidarr.name,
              isDefault: lidarr.isDefault,
              backendType: 'lidarr',
              ...(musicQuality ? { musicQuality } : {}),
            };
          }),
          ...settings.aurral.map((aurral): MusicServiceOption => {
            const musicQuality = getMusicQualityFromLabels(aurral.name);
            const externalUrl = publicHttpUrl(aurral.externalUrl);
            return {
              id: aurral.id,
              name: aurral.name,
              isDefault: aurral.isDefault,
              backendType: 'aurral',
              ...(musicQuality ? { musicQuality } : {}),
              // Only the public address people open in a browser; never the
              // internal host, port or key.
              ...(externalUrl ? { externalUrl } : {}),
            };
          }),
          ...settings.droppedneedle.map((dn): MusicServiceOption => {
            const musicQuality = getMusicQualityFromLabels(dn.name);
            const externalUrl = publicHttpUrl(dn.externalUrl);
            return {
              id: dn.id,
              name: dn.name,
              isDefault: dn.isDefault,
              backendType: 'droppedneedle',
              ...(musicQuality ? { musicQuality } : {}),
              ...(externalUrl ? { externalUrl } : {}),
            };
          }),
        ];

        return res.status(200).json(
          applyUserRequestDestinationDefaults(
            musicServices,
            actor.settings?.requestDestinationDefaults,
            () => 'music',
            (service) => service.backendType
          )
        );
      }
    );
  } catch (error) {
    return reportServiceSummaryReadError(error, next);
  }
});

serviceRoutes.get('/comic', async (req, res, next) => {
  try {
    return await runServiceSummaryRead(
      req,
      (_includeOperationalDetails, actor) => {
        const settings = getExternalRuntimeConfig();
        const comicServices: ComicServiceOption[] = [
          ...settings.mylar.map((mylar): ComicServiceOption => ({
            id: mylar.id,
            name: mylar.name,
            isDefault: mylar.isDefault,
            backendType: 'mylar',
          })),
          ...settings.kapowarr.map((kapowarr): ComicServiceOption => ({
            id: kapowarr.id,
            name: kapowarr.name,
            isDefault: kapowarr.isDefault,
            backendType: 'kapowarr',
          })),
          ...settings.backissue.map((backissue): ComicServiceOption => ({
            id: backissue.id,
            name: backissue.name,
            isDefault: backissue.isDefault,
            backendType: 'backissue',
          })),
        ];

        return res.status(200).json(
          applyUserRequestDestinationDefaults(
            comicServices,
            actor.settings?.requestDestinationDefaults,
            () => 'comic',
            (service) => service.backendType
          )
        );
      }
    );
  } catch (error) {
    return reportServiceSummaryReadError(error, next);
  }
});

serviceRoutes.get(
  '/comic/:id/rootfolders',
  isAuthenticated(SERVICE_DETAILS_PERMISSIONS, { type: 'or' }),
  async (req, res) => {
    const id = parseNonNegativeRouteId(req.params.id);
    if (id === undefined) {
      return res.status(404).json({ message: 'Comic service not found.' });
    }

    const server = getExternalRuntimeConfig().kapowarr.find(
      (instance) => instance.id === id
    );
    if (!server) {
      return res.status(404).json({ message: 'Kapowarr service not found.' });
    }

    try {
      const kapowarr = new KapowarrAPI({
        url: KapowarrAPI.buildUrl(server),
        apiKey: server.apiKey,
      });
      const rootFolders = await kapowarr.getRootFolders();
      return res.status(200).json({
        defaultRootFolder: server.rootFolder ?? null,
        rootFolders: rootFolders.map(({ id: folderId, folder }) => ({
          id: folderId,
          path: folder,
        })),
      });
    } catch (error) {
      logger.warn('Could not load Kapowarr root folders for comic request', {
        serviceId: id,
        error: error instanceof Error ? error.message : String(error),
      });
      return res
        .status(502)
        .json({ message: 'Kapowarr root folders could not be loaded.' });
    }
  }
);

serviceRoutes.get('/magazine', async (req, res, next) => {
  try {
    return await runServiceSummaryRead(
      req,
      (_includeOperationalDetails, actor) => {
        const magazineServices: MagazineServiceOption[] =
          getExternalRuntimeConfig().lazylibrarian.map((service) => ({
            id: service.id,
            name: service.name,
            isDefault: service.isDefault,
          }));

        return res.status(200).json(
          applyUserRequestDestinationDefaults(
            magazineServices,
            actor.settings?.requestDestinationDefaults,
            () => 'magazine',
            () => 'lazylibrarian'
          )
        );
      }
    );
  } catch (error) {
    return reportServiceSummaryReadError(error, next);
  }
});

serviceRoutes.get('/sportarr', async (req, res, next) => {
  try {
    return await runServiceSummaryRead(
      req,
      (_includeOperationalDetails, actor) => {
        const sportarrServices = getExternalRuntimeConfig().sportarr.map(
          (service) => ({
            id: service.id,
            name: service.name,
            isDefault: service.isDefault,
            profileName: service.activeProfileName,
          })
        );

        return res.status(200).json(
          applyUserRequestDestinationDefaults(
            sportarrServices,
            actor.settings?.requestDestinationDefaults,
            () => 'sports',
            () => 'sportarr'
          )
        );
      }
    );
  } catch (error) {
    return reportServiceSummaryReadError(error, next);
  }
});

serviceRoutes.get('/whisparr', async (req, res, next) => {
  try {
    return await runServiceSummaryRead(
      req,
      (_includeOperationalDetails, actor) => {
        const whisparrServices: WhisparrServiceOption[] =
          getExternalRuntimeConfig().whisparr.map((service) => ({
            id: service.id,
            name: service.name,
            isDefault: service.isDefault,
          }));

        return res.status(200).json(
          applyUserRequestDestinationDefaults(
            whisparrServices,
            actor.settings?.requestDestinationDefaults,
            () => 'adult',
            () => 'whisparr'
          )
        );
      }
    );
  } catch (error) {
    return reportServiceSummaryReadError(error, next);
  }
});

serviceRoutes.get('/readarr', async (req, res, next) => {
  try {
    return await runServiceSummaryRead(
      req,
      (includeOperationalDetails, actor) => {
        const settings = getExternalRuntimeConfig();
        const filteredReadarrServers: ServiceCommonServer[] =
          settings.readarr.map((readarr) =>
            filterServiceServer(
              {
                id: readarr.id,
                name: readarr.name,
                is4k: readarr.is4k,
                isDefault: readarr.isDefault,
                activeDirectory: readarr.activeDirectory,
                activeProfileId: readarr.activeProfileId,
                activeMetadataProfileId: readarr.activeMetadataProfileId,
                activeTags: readarr.tags ?? [],
                tagRequests: includeOperationalDetails
                  ? readarr.tagRequests
                  : undefined,
                backend: readarr.backend ?? 'readarr',
                serviceType: readarr.serviceType ?? 'ebook',
              },
              includeOperationalDetails
            )
          );

        const defaultEbookServiceId = getDefaultReadarrServiceId(
          filteredReadarrServers,
          actor.settings?.requestDestinationDefaults,
          'ebook'
        );
        const defaultAudiobookServiceId = getDefaultReadarrServiceId(
          filteredReadarrServers,
          actor.settings?.requestDestinationDefaults,
          'audiobook'
        );
        return res.status(200).json(
          filteredReadarrServers.map((server) => ({
            ...server,
            requestDefaultFormats: [
              ...(server.id === defaultEbookServiceId
                ? ['ebook' as const]
                : []),
              ...(server.id === defaultAudiobookServiceId
                ? ['audiobook' as const]
                : []),
            ],
          }))
        );
      }
    );
  } catch (error) {
    return reportServiceSummaryReadError(error, next);
  }
});

serviceRoutes.get('/request-destinations', async (req, res, next) => {
  try {
    return await runServiceSummaryRead(
      req,
      (_includeOperationalDetails, actor) => {
        const settings = getExternalRuntimeConfig();
        const option = (
          key: RequestDestinationServiceOption['key'],
          serviceType: RequestDestinationServiceOption['serviceType'],
          serverId: number,
          name: string,
          isDefault: boolean
        ): RequestDestinationServiceOption => ({
          key,
          serviceType,
          serverId,
          name,
          isDefault,
        });

        const destinations: RequestDestinationServiceOption[] = [
          ...settings.radarr.map((service) =>
            option(
              service.is4k ? 'movie4k' : 'movie',
              'radarr',
              service.id,
              service.name,
              service.isDefault
            )
          ),
          ...settings.sonarr.map((service) =>
            option(
              service.is4k ? 'tv4k' : 'tv',
              'sonarr',
              service.id,
              service.name,
              service.isDefault
            )
          ),
          ...settings.lidarr.map((service) =>
            option(
              'music',
              'lidarr',
              service.id,
              service.name,
              service.isDefault
            )
          ),
          ...settings.aurral.map((service) =>
            option(
              'music',
              'aurral',
              service.id,
              service.name,
              service.isDefault
            )
          ),
          ...settings.droppedneedle.map((service) =>
            option(
              'music',
              'droppedneedle',
              service.id,
              service.name,
              service.isDefault
            )
          ),
          ...settings.readarr.flatMap((service) =>
            getReadarrServiceFormats(service).map((format) =>
              option(
                format,
                'readarr',
                service.id,
                service.name,
                service.isDefault
              )
            )
          ),
          ...settings.mylar.map((service) =>
            option(
              'comic',
              'mylar',
              service.id,
              service.name,
              service.isDefault
            )
          ),
          ...settings.kapowarr.map((service) =>
            option(
              'comic',
              'kapowarr',
              service.id,
              service.name,
              service.isDefault
            )
          ),
          ...settings.backissue.map((service) =>
            option(
              'comic',
              'backissue',
              service.id,
              service.name,
              service.isDefault
            )
          ),
          ...settings.lazylibrarian.map((service) =>
            option(
              'magazine',
              'lazylibrarian',
              service.id,
              service.name,
              service.isDefault
            )
          ),
          ...settings.sportarr.map((service) =>
            option(
              'sports',
              'sportarr',
              service.id,
              service.name,
              service.isDefault
            )
          ),
          ...settings.whisparr.map((service) =>
            option(
              'adult',
              'whisparr',
              service.id,
              service.name,
              service.isDefault
            )
          ),
        ];

        return res.status(200).json(
          applyUserRequestDestinationDefaults(
            destinations.map((destination) => ({
              ...destination,
              id: destination.serverId,
            })),
            actor.settings?.requestDestinationDefaults,
            (destination) => destination.key,
            (destination) => destination.serviceType
          ).map(({ id: _id, ...destination }) => destination)
        );
      }
    );
  } catch (error) {
    return reportServiceSummaryReadError(error, next);
  }
});

serviceRoutes.get('/reader-delivery', (_req, res) => {
  const readerDelivery =
    getSettings().readerDelivery ?? defaultReaderDeliverySettings();
  const preferredProvider = readerDelivery.preferredProvider;
  const preferredServiceUrl =
    preferredProvider === 'grimmory'
      ? readerDelivery.grimmoryUrl
      : readerDelivery.bookorbitUrl;
  const fallbackProvider =
    preferredProvider === 'grimmory' ? 'bookorbit' : 'grimmory';
  const fallbackServiceUrl =
    fallbackProvider === 'grimmory'
      ? readerDelivery.grimmoryUrl
      : readerDelivery.bookorbitUrl;
  let provider = preferredProvider;
  let serviceUrl = preferredServiceUrl;
  if (!serviceUrl && fallbackServiceUrl) {
    provider = fallbackProvider;
    serviceUrl = fallbackServiceUrl;
  }

  return res.status(200).json({
    preferredProvider,
    provider,
    serviceName: provider === 'grimmory' ? 'Grimmory' : 'BookOrbit',
    serviceUrl: serviceUrl || null,
    grimmoryUrl: readerDelivery.grimmoryUrl || null,
  });
});

serviceRoutes.get<{ readarrId: string }>(
  '/readarr/:readarrId',
  isAuthenticated(SERVICE_DETAILS_PERMISSIONS, { type: 'or' }),
  authorizedMutation<{ readarrId: string }>(
    SERVICE_DETAILS_PERMISSIONS,
    async (req, res, next) => {
      const readarrId = parseServiceRouteId(req.params.readarrId);
      if (readarrId === undefined) {
        return next({
          status: 404,
          message: 'Bookshelf server with provided ID does not exist.',
        });
      }

      try {
        const details = await runWithCurrentServarrService(
          'readarr',
          readarrId,
          async (readarrSettings) => {
            if (
              readarrSettings.backend === 'bindery' ||
              readarrSettings.backend === 'bookorbit' ||
              readarrSettings.backend === 'lazylibrarian'
            ) {
              return {
                server: {
                  id: readarrSettings.id,
                  name: readarrSettings.name,
                  is4k: false,
                  isDefault: readarrSettings.isDefault,
                  activeDirectory: '/',
                  activeProfileId: 0,
                  activeMetadataProfileId: 0,
                  activeTags: [],
                  backend: readarrSettings.backend,
                  serviceType: readarrSettings.serviceType ?? 'both',
                },
                profiles: [],
                metadataProfiles: [],
                rootFolders: [],
                tags: [],
              } as ServiceCommonServerWithDetails;
            }
            const readarr = new ReadarrAPI({
              apiKey: readarrSettings.apiKey,
              url: ReadarrAPI.buildUrl(readarrSettings, '/api/v1'),
              mediaType:
                readarrSettings.serviceType === 'audiobook'
                  ? 'audiobook'
                  : 'ebook',
            });
            const [profiles, metadataProfiles, rootFolders, tags, development] =
              await Promise.all([
                readarr.getProfiles(),
                readarr.getMetadataProfiles(),
                readarr.getRootFolders(),
                readarr.getTags(),
                readarr.getDevelopmentConfig().catch(() => undefined),
              ]);
            const provider = classifyBookshelfProvider(
              development?.metadataSource
            );
            return {
              server: {
                id: readarrSettings.id,
                name: readarrSettings.name,
                is4k: readarrSettings.is4k,
                isDefault: readarrSettings.isDefault,
                activeDirectory: readarrSettings.activeDirectory,
                activeProfileId: readarrSettings.activeProfileId,
                activeMetadataProfileId:
                  readarrSettings.activeMetadataProfileId,
                activeTags: readarrSettings.tags,
                backend: readarrSettings.backend ?? 'readarr',
                serviceType: readarrSettings.serviceType ?? 'ebook',
                provider,
                providerNotice: getBookshelfProviderNotice(provider),
                legacyWarning: getBookshelfProviderNotice(provider),
                metadataSource: development?.metadataSource,
              },
              profiles: profiles.map((profile) => ({
                id: profile.id,
                name: profile.name,
              })),
              metadataProfiles: metadataProfiles.map((profile) => ({
                id: profile.id,
                name: profile.name,
              })),
              rootFolders: rootFolders.map((folder) => ({
                id: folder.id,
                freeSpace: folder.freeSpace,
                path: folder.path,
                totalSpace: folder.totalSpace,
              })),
              tags,
            } as ServiceCommonServerWithDetails;
          }
        );
        return details
          ? res.status(200).json(details)
          : next({
              status: 404,
              message: 'Bookshelf server with provided ID does not exist.',
            });
      } catch (e) {
        return next({ status: 500, message: e.message });
      }
    }
  )
);

serviceRoutes.get<{ lidarrId: string }>(
  '/lidarr/:lidarrId',
  isAuthenticated(SERVICE_DETAILS_PERMISSIONS, { type: 'or' }),
  authorizedMutation<{ lidarrId: string }>(
    SERVICE_DETAILS_PERMISSIONS,
    async (req, res, next) => {
      const lidarrId = parseServiceRouteId(req.params.lidarrId);
      if (lidarrId === undefined) {
        return next({
          status: 404,
          message: 'Lidarr server with provided ID does not exist.',
        });
      }

      try {
        const details = await runWithCurrentServarrService(
          'lidarr',
          lidarrId,
          async (lidarrSettings) => {
            const lidarr = new LidarrAPI({
              apiKey: lidarrSettings.apiKey,
              url: LidarrAPI.buildUrl(lidarrSettings, '/api/v1'),
            });
            const [profiles, metadataProfiles, rootFolders, tags] =
              await Promise.all([
                lidarr.getProfiles(),
                lidarr.getMetadataProfiles(),
                lidarr.getRootFolders(),
                lidarr.getTags(),
              ]);
            return {
              server: {
                id: lidarrSettings.id,
                name: lidarrSettings.name,
                is4k: lidarrSettings.is4k,
                isDefault: lidarrSettings.isDefault,
                activeDirectory: lidarrSettings.activeDirectory,
                activeProfileId: lidarrSettings.activeProfileId,
                activeMetadataProfileId: lidarrSettings.activeMetadataProfileId,
                activeTags: lidarrSettings.tags,
              },
              profiles: profiles.map((profile) => ({
                id: profile.id,
                name: profile.name,
              })),
              metadataProfiles: metadataProfiles.map((profile) => ({
                id: profile.id,
                name: profile.name,
              })),
              rootFolders: rootFolders.map((folder) => ({
                id: folder.id,
                freeSpace: folder.freeSpace,
                path: folder.path,
                totalSpace: folder.totalSpace,
              })),
              tags,
            } as ServiceCommonServerWithDetails;
          }
        );
        return details
          ? res.status(200).json(details)
          : next({
              status: 404,
              message: 'Lidarr server with provided ID does not exist.',
            });
      } catch (e) {
        return next({ status: 500, message: e.message });
      }
    }
  )
);

serviceRoutes.get<{ tmdbId: string }>(
  '/sonarr/lookup/:tmdbId',
  sonarrLookupRateLimit,
  async (req, res, next) => {
    const tmdbId = parsePositiveServiceRouteId(req.params.tmdbId);
    if (!tmdbId) {
      return next({ status: 404, message: 'Series not found.' });
    }

    const is4kQuery: unknown = req.query.is4k;
    if (
      is4kQuery !== undefined &&
      is4kQuery !== true &&
      is4kQuery !== false &&
      is4kQuery !== 'true' &&
      is4kQuery !== 'false'
    ) {
      return next({ status: 400, message: 'is4k must be true or false.' });
    }
    const is4k = is4kQuery === true || is4kQuery === 'true';
    const requestedServerId =
      req.query.serverId === undefined
        ? undefined
        : parseNonNegativeRouteId(req.query.serverId, maxServiceRouteId);
    if (req.query.serverId !== undefined && requestedServerId === undefined) {
      return next({ status: 400, message: 'serverId must be a valid ID.' });
    }
    const languageId =
      req.query.language === undefined
        ? undefined
        : parseNonNegativeRouteId(req.query.language, maxServiceRouteId);
    if (req.query.language !== undefined && languageId === undefined) {
      return next({ status: 400, message: 'language must be a valid ID.' });
    }

    try {
      return await runUserSecurityMutation(req.user!.id, async () => {
        const actor = await getRepository(User).findOneBy({ id: req.user!.id });
        if (
          !actor ||
          (req.session?.userId === actor.id &&
            !isUserSessionCredentialVersionCurrent(
              actor,
              req.session.credentialVersion
            ))
        ) {
          throw new UserMutationActorUnauthorizedError();
        }

        const tv = await new TheMovieDb().getTvShow({
          tvId: tmdbId,
          language: 'en',
        });
        const sonarrServers = getExternalRuntimeConfig().sonarr.filter(
          (server) =>
            server.is4k === is4k &&
            (requestedServerId === undefined || server.id === requestedServerId)
        );
        const sonarrServer =
          requestedServerId === undefined
            ? sonarrServers.find((server) => server.isDefault)
            : sonarrServers[0];
        if (!sonarrServer) {
          logger.error('No sonarr server has been setup', {
            label: 'Media Request',
            is4k,
            requestedServerId,
          });
          return next({
            status: 404,
            message: 'No sonarr server has been setup',
          });
        }
        const response = await runWithCurrentServarrService(
          'sonarr',
          sonarrServer.id,
          async (currentSettings) => {
            const sonarr = new SonarrAPI({
              apiKey: currentSettings.apiKey,
              url: SonarrAPI.buildUrl(currentSettings, '/api/v3'),
            });
            const lookupResults = await sonarr.getSeriesByTitle(
              tv.name,
              languageId
            );
            const tvdbId = tv.external_ids?.tvdb_id;
            if (!Number.isSafeInteger(tvdbId) || !tvdbId || tvdbId < 1) {
              return lookupResults;
            }
            const installedSeries = await sonarr
              .getLibrarySeriesByTvdbId(tvdbId)
              .catch(() => []);
            const installed = installedSeries.find(
              (item) => item.id && item.tvdbId === tvdbId
            );
            if (!installed) return lookupResults;

            return lookupResults.map((item) =>
              item.tvdbId === tvdbId
                ? {
                    ...item,
                    id: installed.id,
                    seasonType: installed.seasonType,
                    seasonTypes: installed.seasonTypes,
                    language: installed.language,
                    originalLanguage: installed.originalLanguage,
                    originalCountry: installed.originalCountry,
                    originalTitle: installed.originalTitle,
                    alternateTitles: installed.alternateTitles,
                    seriesType: installed.seriesType,
                    malIds: installed.malIds,
                    aniListIds: installed.aniListIds,
                    statistics: installed.statistics,
                  }
                : item
            );
          }
        );
        if (!response) {
          return next({
            status: 404,
            message: 'No sonarr server has been setup',
          });
        }

        return res.status(200).json(
          filterSonarrLookupResults(response).map((series) => ({
            ...series,
            sonarrServerId: sonarrServer.id,
          }))
        );
      });
    } catch (e) {
      if (e instanceof UserMutationActorUnauthorizedError) {
        return next({ status: 403, message: 'Access denied.' });
      }
      logger.error('Failed to fetch tvdb search results', {
        label: 'Media Request',
        message: e.message,
      });

      return next({
        status: 500,
        message: 'Something went wrong trying to fetch series information',
      });
    }
  }
);

serviceRoutes.get<{ sonarrId: string; tvdbId: string }>(
  '/sonarr/:sonarrId/series/by-tvdb/:tvdbId/history',
  isAuthenticated(SERVICE_DETAILS_PERMISSIONS, { type: 'or' }),
  authorizedMutation<{ sonarrId: string; tvdbId: string }>(
    SERVICE_DETAILS_PERMISSIONS,
    async (req, res, next) => {
      const sonarrId = parseServiceRouteId(req.params.sonarrId);
      const tvdbId = parsePositiveServiceRouteId(req.params.tvdbId);
      if (sonarrId === undefined || tvdbId === undefined) {
        return next({ status: 404, message: 'Sonarr series was not found.' });
      }

      try {
        const details = await runWithCurrentServarrService(
          'sonarr',
          sonarrId,
          async (sonarrSettings) => {
            const sonarr = new SonarrAPI({
              apiKey: sonarrSettings.apiKey,
              url: SonarrAPI.buildUrl(sonarrSettings, '/api/v3'),
            });
            const installedSeries =
              await sonarr.getLibrarySeriesByTvdbId(tvdbId);
            const series = installedSeries.find(
              (candidate) => candidate.tvdbId === tvdbId && candidate.id
            );
            if (!series?.id) return null;
            const history = await sonarr.getSeriesHistory(series.id, 20);
            return {
              seriesId: series.id,
              statistics: series.statistics,
              seriesType: series.seriesType,
              seasonType: series.seasonType,
              language: series.language,
              originalLanguage: series.originalLanguage,
              originalCountry: series.originalCountry,
              malIds: series.malIds ?? [],
              aniListIds: series.aniListIds ?? [],
              ...(history !== undefined ? { history } : {}),
            };
          }
        );
        return details
          ? res.status(200).json(details)
          : next({ status: 404, message: 'Sonarr series was not found.' });
      } catch {
        return next({
          status: 502,
          message: 'Unable to load Sonarr series details.',
        });
      }
    }
  )
);

serviceRoutes.get<{ tvdbId: string }>(
  '/tvdb/seasons/:tvdbId',
  tvdbSeasonRateLimit,
  async (req, res, next) => {
    const tvdbId = parsePositiveServiceRouteId(req.params.tvdbId);
    if (!tvdbId) {
      return next({ status: 404, message: 'Series not found.' });
    }

    try {
      const seasons = await (
        await Tvdb.getInstance()
      ).getOfficialSeasons(tvdbId);
      if (!seasons) {
        return next({
          status: 502,
          message: 'Unable to verify official TVDB season data.',
        });
      }

      return res.status(200).json(seasons);
    } catch (e) {
      logger.warn('Failed to fetch official TVDB season data', {
        label: 'Media Request',
        tvdbId,
        errorMessage: e instanceof Error ? e.message : String(e),
      });
      return next({
        status: 502,
        message: 'Unable to verify official TVDB season data.',
      });
    }
  }
);

export default serviceRoutes;
