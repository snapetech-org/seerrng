import type {
  RequestDestinationDefaultKey,
  UserRequestDestinationDefault,
  UserRequestDestinationDefaults,
} from '@server/interfaces/api/userSettingsInterfaces';
import type { ExternalRuntimeConfig } from '@server/lib/externalRuntimeConfig';
import type { BookServiceFormat } from '@server/utils/readarrService';
import { readarrServiceSupportsFormat } from '@server/utils/readarrService';

export interface DefaultableRequestService {
  id: number;
  isDefault: boolean;
}

export const applyUserRequestDestinationDefaults = <
  Service extends DefaultableRequestService,
>(
  services: readonly Service[],
  preferences: UserRequestDestinationDefaults | null | undefined,
  getKey: (service: Service) => RequestDestinationDefaultKey,
  getServiceType: (
    service: Service
  ) => UserRequestDestinationDefault['serviceType']
): Service[] => {
  const selectedByKey = new Map<
    RequestDestinationDefaultKey,
    { id: number; serviceType: UserRequestDestinationDefault['serviceType'] }
  >();
  const servicesByKey = new Map<RequestDestinationDefaultKey, Service[]>();

  for (const service of services) {
    const key = getKey(service);
    const group = servicesByKey.get(key) ?? [];
    group.push(service);
    servicesByKey.set(key, group);
  }

  for (const [key, group] of servicesByKey) {
    const preference = preferences?.[key];
    const preferred = preference
      ? group.find(
          (service) =>
            service.id === preference.serverId &&
            getServiceType(service) === preference.serviceType
        )
      : undefined;
    const selected =
      preferred ?? group.find((service) => service.isDefault) ?? group[0];
    selectedByKey.set(key, {
      id: selected.id,
      serviceType: getServiceType(selected),
    });
  }

  return services.map((service) => ({
    ...service,
    isDefault:
      service.id === selectedByKey.get(getKey(service))?.id &&
      getServiceType(service) ===
        selectedByKey.get(getKey(service))?.serviceType,
  }));
};

export const getDefaultReadarrServiceId = <
  Service extends DefaultableRequestService & {
    backend?: 'readarr' | 'bindery' | 'bookorbit' | 'lazylibrarian';
    serviceType?: 'ebook' | 'audiobook' | 'both';
  },
>(
  services: readonly Service[],
  preferences: UserRequestDestinationDefaults | null | undefined,
  format: BookServiceFormat
): number | undefined => {
  const supported = services.filter((service) =>
    readarrServiceSupportsFormat(service, format)
  );
  if (!supported.length) return undefined;

  const preference = preferences?.[format];
  const preferred =
    preference?.serviceType === 'readarr'
      ? supported.find((service) => service.id === preference.serverId)
      : undefined;
  return (
    preferred?.id ??
    supported.find((service) => service.isDefault)?.id ??
    supported[0].id
  );
};

export const isConfiguredRequestDestinationDefault = (
  settings: ExternalRuntimeConfig,
  preference: UserRequestDestinationDefault | undefined,
  options: {
    is4k?: boolean;
    bookFormat?: 'ebook' | 'audiobook' | 'both';
  } = {}
): boolean => {
  if (!preference) return false;

  switch (preference.serviceType) {
    case 'radarr':
      return settings.radarr.some(
        (service) =>
          service.id === preference.serverId &&
          service.is4k === Boolean(options.is4k)
      );
    case 'sonarr':
      return settings.sonarr.some(
        (service) =>
          service.id === preference.serverId &&
          service.is4k === Boolean(options.is4k)
      );
    case 'lidarr':
      return settings.lidarr.some(
        (service) => service.id === preference.serverId
      );
    case 'aurral':
      return settings.aurral.some(
        (service) => service.id === preference.serverId
      );
    case 'droppedneedle':
      return settings.droppedneedle.some(
        (service) => service.id === preference.serverId
      );
    case 'readarr':
      return settings.readarr.some(
        (service) =>
          service.id === preference.serverId &&
          (options.bookFormat === undefined ||
            options.bookFormat === 'both' ||
            readarrServiceSupportsFormat(service, options.bookFormat))
      );
    case 'mylar':
      return settings.mylar.some(
        (service) => service.id === preference.serverId
      );
    case 'kapowarr':
      return settings.kapowarr.some(
        (service) => service.id === preference.serverId
      );
    case 'backissue':
      return settings.backissue.some(
        (service) => service.id === preference.serverId
      );
    case 'lazylibrarian':
      return settings.lazylibrarian.some(
        (service) => service.id === preference.serverId
      );
    case 'sportarr':
      return settings.sportarr.some(
        (service) => service.id === preference.serverId
      );
    case 'whisparr':
      return settings.whisparr.some(
        (service) => service.id === preference.serverId
      );
  }
};
