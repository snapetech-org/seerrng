import type {
  AurralSettings,
  BackIssueSettings,
  CollectorServiceSettings,
  DroppedNeedleSettings,
  DVRSettings,
  KapowarrSettings,
  LazyLibrarianSettings,
  LidarrSettings,
  MylarSettings,
  RadarrSettings,
  ReadarrSettings,
  SonarrSettings,
  SportarrSettings,
  WhisparrSettings,
} from '@server/lib/settings';
import {
  normalizeServiceHostname,
  normalizeUrlBase,
  parseBookOrbitServerAddress,
} from '@server/utils/serviceUrl';
import {
  parseBoundedString,
  parseOptionalBoundedString,
  parseOptionalNonNegativeInteger,
} from '@server/utils/validation';
import { parseBinderyUserMappings } from './binderyUserMappings';
import { REDACTED_SECRET, isValidHttpUrl } from './security';

const MAX_SERVICE_STRING_LENGTH = 512;
const MAX_SERVICE_PATH_LENGTH = 4096;
const MAX_SERVICE_TAGS = 100;
const MAX_SERVICE_PORT = 65535;
const MAX_SERVICE_ID = 1_000_000;
export const MAX_SERVARR_INSTANCES_PER_TYPE = 50;
export const DEFAULT_SERVARR_DOWNLOAD_QUEUE_SIZE = 1_000;
export const MIN_SERVARR_DOWNLOAD_QUEUE_SIZE = 10;
export const MAX_SERVARR_DOWNLOAD_QUEUE_SIZE = 10_000;

export const validateServarrDownloadQueueSize = (value: unknown): number => {
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < MIN_SERVARR_DOWNLOAD_QUEUE_SIZE ||
    value > MAX_SERVARR_DOWNLOAD_QUEUE_SIZE
  ) {
    throw new Error(
      `downloadQueueSize must be an integer between ${MIN_SERVARR_DOWNLOAD_QUEUE_SIZE} and ${MAX_SERVARR_DOWNLOAD_QUEUE_SIZE}.`
    );
  }

  return value;
};

export const assertServarrInstanceCapacity = (
  current: readonly unknown[]
): void => {
  if (current.length >= MAX_SERVARR_INSTANCES_PER_TYPE) {
    throw Object.assign(
      new Error(
        `A maximum of ${MAX_SERVARR_INSTANCES_PER_TYPE} instances can be configured for each service type.`
      ),
      { status: 409 }
    );
  }
};

export type ServarrConnectionSettings = Pick<
  DVRSettings,
  'hostname' | 'port' | 'apiKey' | 'useSsl' | 'baseUrl'
> & {
  id?: number;
  backend?: ReadarrSettings['backend'];
  serviceType?: ReadarrSettings['serviceType'];
  bookorbitUsername?: string;
};

export const preserveServarrApiKey = <T extends { apiKey: string }>(
  body: unknown,
  current?: T
): unknown => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return body;
  }

  const incoming = body as Record<string, unknown>;
  return current && incoming.apiKey === REDACTED_SECRET
    ? { ...incoming, apiKey: current.apiKey }
    : body;
};

export const preserveServarrConnectionSecret = <
  T extends { id: number; apiKey: string },
>(
  body: unknown,
  currentSettings: T[]
): unknown => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return body;
  }

  const incoming = body as Record<string, unknown>;
  const id = parseOptionalNonNegativeInteger(incoming.id, MAX_SERVICE_ID);
  if (id === undefined) {
    return body;
  }

  const current = currentSettings.find((settings) => settings.id === id);
  return preserveServarrApiKey(body, current);
};

const parseNumberArray = (
  value: unknown,
  fieldName: string
): { value: number[] } | { error: string } => {
  if (value === undefined || value === null) {
    return { value: [] };
  }

  if (!Array.isArray(value) || value.length > MAX_SERVICE_TAGS) {
    return { error: `${fieldName} is invalid.` };
  }

  const parsedValues = new Set<number>();

  for (const item of value) {
    const parsedValue =
      typeof item === 'number'
        ? item
        : typeof item === 'string' && item.trim() !== ''
          ? Number(item)
          : undefined;
    const parsed = parseOptionalNonNegativeInteger(parsedValue, MAX_SERVICE_ID);

    if (parsed === undefined) {
      return { error: `${fieldName} contains an invalid value.` };
    }

    parsedValues.add(parsed);
  }

  return { value: [...parsedValues] };
};

const parseRequiredServiceString = (
  value: unknown,
  fieldName: string,
  maxLength = MAX_SERVICE_STRING_LENGTH
): { value: string } | { error: string } =>
  parseBoundedString(value, { fieldName, maxLength });

const parseBookOrbitUsername = (username: unknown, credential: string) =>
  (username === undefined ||
    (typeof username === 'string' && !username.trim())) &&
  /^bok_[0-9A-Za-z]{49}$/.test(credential.trim())
    ? { value: '' }
    : parseRequiredServiceString(username, 'bookorbitUsername');

const parseServiceCredential = (
  value: unknown,
  backend?: ReadarrSettings['backend']
): { value: string } | { error: string } => {
  if (backend !== 'bookorbit')
    return parseRequiredServiceString(value, 'apiKey');
  if (typeof value !== 'string' || !value || value.length > 1024)
    return { error: 'Enter a BookOrbit password of up to 1024 characters.' };
  return { value };
};

const parseOptionalServiceString = (
  value: unknown,
  fieldName: string,
  maxLength = MAX_SERVICE_STRING_LENGTH
): { value: string | undefined } | { error: string } =>
  parseOptionalBoundedString(value, { fieldName, maxLength });

const parseOptionalExternalUrl = (
  value: unknown
): { value: string | undefined } | { error: string } => {
  const parsed = parseOptionalServiceString(value, 'externalUrl');

  if ('error' in parsed || parsed.value === undefined) {
    return parsed;
  }

  return isValidHttpUrl(parsed.value)
    ? parsed
    : { error: 'externalUrl must be a valid HTTP URL.' };
};

const parseOptionalUrlBase = (
  value: unknown
): { value: string | undefined } | { error: string } => {
  const parsed = parseOptionalServiceString(value, 'baseUrl');

  if ('error' in parsed || parsed.value === undefined) {
    return parsed;
  }

  const normalized = normalizeUrlBase(parsed.value);

  return normalized || !parsed.value.trim()
    ? { value: normalized || undefined }
    : { error: 'baseUrl must be a relative path.' };
};

const parseServiceBoolean = (
  value: unknown,
  fieldName: string
): { value: boolean } | { error: string } => {
  if (value === undefined || value === null) {
    return { value: false };
  }

  return typeof value === 'boolean'
    ? { value }
    : { error: `${fieldName} must be a boolean.` };
};

const parseOptionalServiceId = (
  value: unknown,
  fieldName: string
): { value: number | undefined } | { error: string } => {
  if (value === undefined || value === null || value === '') {
    return { value: undefined };
  }

  const parsed = parseOptionalNonNegativeInteger(value, MAX_SERVICE_ID);
  return parsed === undefined
    ? { error: `${fieldName} is invalid.` }
    : { value: parsed };
};

const normalizeBookOrbitConnection = (body: unknown): unknown => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
  const settings = body as Record<string, unknown>;
  if (
    settings.backend !== 'bookorbit' ||
    typeof settings.hostname !== 'string'
  ) {
    return settings;
  }

  const address = parseBookOrbitServerAddress(settings.hostname);
  return { ...settings, ...(address ?? { hostname: '' }) };
};

export const parseServarrConnectionSettings = (
  body: unknown
): { value: ServarrConnectionSettings } | { error: string } => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'settings must be an object.' };
  }

  const settings = normalizeBookOrbitConnection(
    body
  ) as Partial<DVRSettings> & {
    backend?: ReadarrSettings['backend'];
    serviceType?: ReadarrSettings['serviceType'];
    bookorbitUsername?: string;
  };
  const hostname = parseRequiredServiceString(settings.hostname, 'hostname');
  if ('error' in hostname) return hostname;
  const normalizedHostname = normalizeServiceHostname(hostname.value);
  if (!normalizedHostname) {
    return { error: 'hostname is invalid.' };
  }

  const apiKey = parseServiceCredential(settings.apiKey, settings.backend);
  if ('error' in apiKey) return apiKey;

  const port = parseOptionalNonNegativeInteger(settings.port, MAX_SERVICE_PORT);
  if (port === undefined || port < 1) {
    return { error: 'port is invalid.' };
  }

  const baseUrl = parseOptionalUrlBase(settings.baseUrl);
  if ('error' in baseUrl) return baseUrl;
  const useSsl = parseServiceBoolean(settings.useSsl, 'useSsl');
  if ('error' in useSsl) return useSsl;

  const backend =
    settings.backend === undefined || settings.backend === 'readarr'
      ? 'readarr'
      : settings.backend === 'bindery' ||
          settings.backend === 'bookorbit' ||
          settings.backend === 'lazylibrarian'
        ? settings.backend
        : undefined;
  if (!backend) return { error: 'backend is invalid.' };

  const serviceType =
    settings.serviceType === undefined ||
    settings.serviceType === 'ebook' ||
    settings.serviceType === 'audiobook' ||
    (backend !== 'readarr' && settings.serviceType === 'both')
      ? settings.serviceType
      : undefined;
  if (settings.serviceType !== undefined && serviceType === undefined) {
    return {
      error:
        backend !== 'readarr'
          ? 'serviceType must be ebook, audiobook, or both.'
          : 'serviceType must be ebook or audiobook.',
    };
  }
  const bookorbitUsername =
    backend === 'bookorbit'
      ? parseBookOrbitUsername(settings.bookorbitUsername, apiKey.value)
      : undefined;
  if (bookorbitUsername && 'error' in bookorbitUsername)
    return bookorbitUsername;

  return {
    value: {
      hostname: normalizedHostname,
      port,
      apiKey: apiKey.value,
      useSsl: useSsl.value,
      baseUrl: baseUrl.value,
      backend,
      serviceType,
      ...(bookorbitUsername && 'value' in bookorbitUsername
        ? { bookorbitUsername: bookorbitUsername.value }
        : {}),
    },
  };
};

const parseDvrSettings = (
  body: unknown,
  current?: DVRSettings,
  backend?: ReadarrSettings['backend']
): { value: DVRSettings } | { error: string } => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'settings must be an object.' };
  }

  const settings = body as Partial<DVRSettings>;
  const name = parseRequiredServiceString(settings.name, 'name');
  if ('error' in name) return name;

  const hostname = parseRequiredServiceString(settings.hostname, 'hostname');
  if ('error' in hostname) return hostname;
  const normalizedHostname = normalizeServiceHostname(hostname.value);
  if (!normalizedHostname) {
    return { error: 'hostname is invalid.' };
  }

  const apiKey = parseServiceCredential(settings.apiKey, backend);
  if ('error' in apiKey) return apiKey;

  const activeProfileName = parseRequiredServiceString(
    settings.activeProfileName,
    'activeProfileName'
  );
  if ('error' in activeProfileName) return activeProfileName;

  const activeDirectory = parseRequiredServiceString(
    settings.activeDirectory,
    'activeDirectory',
    MAX_SERVICE_PATH_LENGTH
  );
  if ('error' in activeDirectory) return activeDirectory;

  const baseUrl = parseOptionalUrlBase(settings.baseUrl);
  if ('error' in baseUrl) return baseUrl;

  const externalUrl = parseOptionalExternalUrl(settings.externalUrl);
  if ('error' in externalUrl) return externalUrl;

  const tags = parseNumberArray(settings.tags, 'tags');
  if ('error' in tags) return tags;

  const overrideRule = parseNumberArray(settings.overrideRule, 'overrideRule');
  if ('error' in overrideRule) return overrideRule;

  const useSsl = parseServiceBoolean(settings.useSsl, 'useSsl');
  if ('error' in useSsl) return useSsl;
  const is4k = parseServiceBoolean(settings.is4k, 'is4k');
  if ('error' in is4k) return is4k;
  const isDefault = parseServiceBoolean(settings.isDefault, 'isDefault');
  if ('error' in isDefault) return isDefault;
  const syncEnabled = parseServiceBoolean(settings.syncEnabled, 'syncEnabled');
  if ('error' in syncEnabled) return syncEnabled;
  const preventSearch = parseServiceBoolean(
    settings.preventSearch,
    'preventSearch'
  );
  if ('error' in preventSearch) return preventSearch;
  const tagRequests = parseServiceBoolean(settings.tagRequests, 'tagRequests');
  if ('error' in tagRequests) return tagRequests;
  let downloadQueueSize: number;
  try {
    downloadQueueSize = validateServarrDownloadQueueSize(
      settings.downloadQueueSize ??
        current?.downloadQueueSize ??
        DEFAULT_SERVARR_DOWNLOAD_QUEUE_SIZE
    );
  } catch (e) {
    return {
      error: e instanceof Error ? e.message : 'downloadQueueSize is invalid.',
    };
  }

  const port = parseOptionalNonNegativeInteger(settings.port, MAX_SERVICE_PORT);
  const activeProfileId = parseOptionalNonNegativeInteger(
    settings.activeProfileId,
    MAX_SERVICE_ID
  );

  if (port === undefined || port < 1) {
    return { error: 'port is invalid.' };
  }

  if (activeProfileId === undefined) {
    return { error: 'activeProfileId is invalid.' };
  }

  return {
    value: {
      id: current?.id ?? 0,
      name: name.value,
      hostname: normalizedHostname,
      port,
      apiKey: apiKey.value,
      useSsl: useSsl.value,
      baseUrl: baseUrl.value,
      activeProfileId,
      activeProfileName: activeProfileName.value,
      activeDirectory: activeDirectory.value,
      tags: tags.value,
      is4k: is4k.value,
      isDefault: isDefault.value,
      externalUrl: externalUrl.value,
      syncEnabled: syncEnabled.value,
      preventSearch: preventSearch.value,
      tagRequests: tagRequests.value,
      overrideRule: overrideRule.value,
      downloadQueueSize,
    },
  };
};

export const parseWhisparrSettings = (
  body: unknown,
  current?: WhisparrSettings
): { value: WhisparrSettings } | { error: string } => {
  if (
    body &&
    typeof body === 'object' &&
    !Array.isArray(body) &&
    (body as Partial<DVRSettings>).is4k === true
  ) {
    return { error: 'Whisparr does not support a 4K service type.' };
  }

  const parsed = parseDvrSettings(body, current);
  if ('error' in parsed) return parsed;
  return { value: { ...parsed.value, is4k: false } };
};

const parseServiceRequestButtonSettings = (
  body: unknown
):
  | {
      value: Pick<
        RadarrSettings | SonarrSettings,
        'requestButtonLabel' | 'requestButtonAnimeOnly'
      >;
    }
  | { error: string } => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'settings must be an object.' };
  }

  const settings = body as Partial<RadarrSettings | SonarrSettings>;
  const requestButtonLabel = parseOptionalServiceString(
    settings.requestButtonLabel,
    'requestButtonLabel',
    40
  );
  if ('error' in requestButtonLabel) return requestButtonLabel;

  const requestButtonAnimeOnly = parseServiceBoolean(
    settings.requestButtonAnimeOnly,
    'requestButtonAnimeOnly'
  );
  if ('error' in requestButtonAnimeOnly) return requestButtonAnimeOnly;

  return {
    value: {
      requestButtonLabel: requestButtonLabel.value?.trim() || undefined,
      requestButtonAnimeOnly: requestButtonAnimeOnly.value,
    },
  };
};

export const parseRadarrSettings = (
  body: unknown,
  current?: RadarrSettings
): { value: RadarrSettings } | { error: string } => {
  const parsed = parseDvrSettings(body, current);
  if ('error' in parsed) return parsed;
  const settings = body as Partial<RadarrSettings>;
  const requestButton = parseServiceRequestButtonSettings(body);
  if ('error' in requestButton) return requestButton;

  const minimumAvailability = parseRequiredServiceString(
    settings.minimumAvailability,
    'minimumAvailability'
  );
  if ('error' in minimumAvailability) return minimumAvailability;

  const syncExcludedTags = parseNumberArray(
    settings.syncExcludedTags === undefined
      ? (current?.syncExcludedTags ?? [])
      : settings.syncExcludedTags,
    'syncExcludedTags'
  );
  if ('error' in syncExcludedTags) return syncExcludedTags;

  return {
    value: {
      ...parsed.value,
      ...requestButton.value,
      minimumAvailability: minimumAvailability.value,
      syncExcludedTags: syncExcludedTags.value,
    },
  };
};

export const parseSonarrSettings = (
  body: unknown,
  current?: SonarrSettings
): { value: SonarrSettings } | { error: string } => {
  const parsed = parseDvrSettings(body, current);
  if ('error' in parsed) return parsed;
  const settings = body as Partial<SonarrSettings>;
  const requestButton = parseServiceRequestButtonSettings(body);
  if ('error' in requestButton) return requestButton;

  const seriesTypes = ['standard', 'daily', 'anime'] as const;
  const seriesType =
    typeof settings.seriesType === 'string' &&
    seriesTypes.includes(settings.seriesType)
      ? settings.seriesType
      : undefined;
  const animeSeriesType =
    typeof settings.animeSeriesType === 'string' &&
    seriesTypes.includes(settings.animeSeriesType)
      ? settings.animeSeriesType
      : undefined;

  if (!seriesType || !animeSeriesType) {
    return { error: 'seriesType is invalid.' };
  }

  const activeAnimeProfileName = parseOptionalServiceString(
    settings.activeAnimeProfileName,
    'activeAnimeProfileName'
  );
  if ('error' in activeAnimeProfileName) return activeAnimeProfileName;

  const activeAnimeDirectory = parseOptionalServiceString(
    settings.activeAnimeDirectory,
    'activeAnimeDirectory',
    MAX_SERVICE_PATH_LENGTH
  );
  if ('error' in activeAnimeDirectory) return activeAnimeDirectory;

  const animeTags = parseNumberArray(settings.animeTags, 'animeTags');
  if ('error' in animeTags) return animeTags;
  const syncExcludedTags = parseNumberArray(
    settings.syncExcludedTags === undefined
      ? (current?.syncExcludedTags ?? [])
      : settings.syncExcludedTags,
    'syncExcludedTags'
  );
  if ('error' in syncExcludedTags) return syncExcludedTags;
  const activeAnimeProfileId = parseOptionalServiceId(
    settings.activeAnimeProfileId,
    'activeAnimeProfileId'
  );
  if ('error' in activeAnimeProfileId) return activeAnimeProfileId;
  const activeAnimeLanguageProfileId = parseOptionalServiceId(
    settings.activeAnimeLanguageProfileId,
    'activeAnimeLanguageProfileId'
  );
  if ('error' in activeAnimeLanguageProfileId) {
    return activeAnimeLanguageProfileId;
  }
  const activeLanguageProfileId = parseOptionalServiceId(
    settings.activeLanguageProfileId,
    'activeLanguageProfileId'
  );
  if ('error' in activeLanguageProfileId) return activeLanguageProfileId;
  const defaultMetadataLanguageId = parseOptionalServiceId(
    settings.defaultMetadataLanguageId === undefined
      ? current?.defaultMetadataLanguageId
      : settings.defaultMetadataLanguageId,
    'defaultMetadataLanguageId'
  );
  if ('error' in defaultMetadataLanguageId) return defaultMetadataLanguageId;
  const defaultSeasonType =
    settings.defaultSeasonType ?? current?.defaultSeasonType ?? 'official';
  if (defaultSeasonType !== 'automatic' && defaultSeasonType !== 'official') {
    return { error: 'defaultSeasonType is invalid.' };
  }
  const enableSeasonFolders = parseServiceBoolean(
    settings.enableSeasonFolders,
    'enableSeasonFolders'
  );
  if ('error' in enableSeasonFolders) return enableSeasonFolders;

  const monitorNewItems =
    settings.monitorNewItems === 'all' ||
    settings.monitorNewItems === 'none' ||
    settings.monitorNewItems === 'latest'
      ? settings.monitorNewItems
      : undefined;

  if (!monitorNewItems) {
    return { error: 'monitorNewItems is invalid.' };
  }

  return {
    value: {
      ...parsed.value,
      ...requestButton.value,
      seriesType,
      animeSeriesType,
      activeAnimeProfileId: activeAnimeProfileId.value,
      activeAnimeProfileName: activeAnimeProfileName.value,
      activeAnimeDirectory: activeAnimeDirectory.value,
      activeAnimeLanguageProfileId: activeAnimeLanguageProfileId.value,
      activeLanguageProfileId: activeLanguageProfileId.value,
      defaultMetadataLanguageId: defaultMetadataLanguageId.value,
      defaultSeasonType,
      animeTags: animeTags.value,
      syncExcludedTags: syncExcludedTags.value,
      enableSeasonFolders: enableSeasonFolders.value,
      monitorNewItems,
    },
  };
};

export const resolveSonarrMonitorNewItems = (
  setting: SonarrSettings['monitorNewItems'],
  requestedSeasonNumbers: readonly number[],
  availableSeasonNumbers: readonly number[]
): 'all' | 'none' => {
  if (setting !== 'latest') {
    return setting;
  }

  const latestRegularSeasonNumber = availableSeasonNumbers.reduce(
    (latest, seasonNumber) =>
      Number.isSafeInteger(seasonNumber) && seasonNumber > latest
        ? seasonNumber
        : latest,
    0
  );

  return latestRegularSeasonNumber > 0 &&
    requestedSeasonNumbers.includes(latestRegularSeasonNumber)
    ? 'all'
    : 'none';
};

export const parseSportarrSettings = (
  body: unknown,
  current?: SportarrSettings
): { value: SportarrSettings } | { error: string } => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'settings must be an object.' };
  }

  const settings = body as Partial<SportarrSettings>;
  const connection = parseServarrConnectionSettings(body);
  if ('error' in connection) return connection;
  const sportarrConnection = { ...connection.value };
  delete sportarrConnection.backend;
  delete sportarrConnection.serviceType;

  const name = parseRequiredServiceString(settings.name, 'name');
  if ('error' in name) return name;
  const activeProfileId = parseOptionalNonNegativeInteger(
    settings.activeProfileId,
    MAX_SERVICE_ID
  );
  if (activeProfileId === undefined || activeProfileId < 1) {
    return { error: 'activeProfileId is invalid.' };
  }
  const activeProfileName = parseRequiredServiceString(
    settings.activeProfileName,
    'activeProfileName'
  );
  if ('error' in activeProfileName) return activeProfileName;
  const isDefault = parseServiceBoolean(settings.isDefault, 'isDefault');
  if ('error' in isDefault) return isDefault;
  const externalUrl = parseOptionalExternalUrl(settings.externalUrl);
  if ('error' in externalUrl) return externalUrl;

  return {
    value: {
      id: current?.id ?? 0,
      name: name.value,
      ...sportarrConnection,
      activeProfileId,
      activeProfileName: activeProfileName.value,
      isDefault: isDefault.value,
      externalUrl: externalUrl.value,
    },
  };
};

export const parseLidarrSettings = (
  body: unknown,
  current?: LidarrSettings,
  backend?: ReadarrSettings['backend']
): { value: LidarrSettings } | { error: string } => {
  const parsed = parseDvrSettings(body, current, backend);
  if ('error' in parsed) return parsed;
  const settings = body as Partial<LidarrSettings>;

  const activeMetadataProfileName = parseOptionalServiceString(
    settings.activeMetadataProfileName,
    'activeMetadataProfileName'
  );
  if ('error' in activeMetadataProfileName) return activeMetadataProfileName;
  const activeMetadataProfileId = parseOptionalServiceId(
    settings.activeMetadataProfileId,
    'activeMetadataProfileId'
  );
  if ('error' in activeMetadataProfileId) return activeMetadataProfileId;

  return {
    value: {
      ...parsed.value,
      activeMetadataProfileId: activeMetadataProfileId.value,
      activeMetadataProfileName: activeMetadataProfileName.value,
    },
  };
};

export const parseReadarrSettings = (
  body: unknown,
  current?: ReadarrSettings
): { value: ReadarrSettings } | { error: string } => {
  const settings = body as Partial<ReadarrSettings>;
  const parsed = parseLidarrSettings(
    normalizeBookOrbitConnection(body),
    current,
    settings?.backend
  );
  if ('error' in parsed) return parsed;

  const backend =
    settings.backend === undefined || settings.backend === 'readarr'
      ? 'readarr'
      : settings.backend === 'bindery' ||
          settings.backend === 'bookorbit' ||
          settings.backend === 'lazylibrarian'
        ? settings.backend
        : undefined;
  if (!backend) {
    return { error: 'backend is invalid.' };
  }

  const serviceType =
    settings.serviceType === 'ebook' ||
    settings.serviceType === 'audiobook' ||
    (backend !== 'readarr' && settings.serviceType === 'both')
      ? settings.serviceType
      : undefined;

  if (!serviceType) {
    return { error: 'serviceType is invalid.' };
  }

  const bookorbitUsername =
    backend === 'bookorbit'
      ? parseBookOrbitUsername(settings.bookorbitUsername, parsed.value.apiKey)
      : undefined;
  if (bookorbitUsername && 'error' in bookorbitUsername)
    return bookorbitUsername;

  const mappings = parseBinderyUserMappings(
    settings.binderyUserMappings === undefined
      ? (current?.binderyUserMappings ?? {})
      : settings.binderyUserMappings
  );
  if ('error' in mappings) return mappings;

  return {
    value: {
      ...parsed.value,
      backend,
      serviceType,
      ...(bookorbitUsername && 'value' in bookorbitUsername
        ? { bookorbitUsername: bookorbitUsername.value }
        : {}),
      ...(backend === 'bindery' ? { binderyUserMappings: mappings.value } : {}),
    },
  };
};

const parseCollectorSettings = (
  body: unknown,
  current?: CollectorServiceSettings
): { value: CollectorServiceSettings } | { error: string } => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'settings must be an object.' };
  }

  const settings = body as Partial<CollectorServiceSettings>;
  const name = parseRequiredServiceString(settings.name, 'name');
  if ('error' in name) return name;

  const hostname = parseRequiredServiceString(settings.hostname, 'hostname');
  if ('error' in hostname) return hostname;
  const normalizedHostname = normalizeServiceHostname(hostname.value);
  if (!normalizedHostname) {
    return { error: 'hostname is invalid.' };
  }

  const apiKey = parseRequiredServiceString(settings.apiKey, 'apiKey');
  if ('error' in apiKey) return apiKey;

  const baseUrl = parseOptionalUrlBase(settings.baseUrl);
  if ('error' in baseUrl) return baseUrl;

  const externalUrl = parseOptionalExternalUrl(settings.externalUrl);
  if ('error' in externalUrl) return externalUrl;

  const tags = parseNumberArray(settings.tags, 'tags');
  if ('error' in tags) return tags;

  const useSsl = parseServiceBoolean(settings.useSsl, 'useSsl');
  if ('error' in useSsl) return useSsl;
  const isDefault = parseServiceBoolean(settings.isDefault, 'isDefault');
  if ('error' in isDefault) return isDefault;
  const syncEnabled = parseServiceBoolean(settings.syncEnabled, 'syncEnabled');
  if ('error' in syncEnabled) return syncEnabled;
  const preventSearch = parseServiceBoolean(
    settings.preventSearch,
    'preventSearch'
  );
  if ('error' in preventSearch) return preventSearch;

  const port = parseOptionalNonNegativeInteger(settings.port, MAX_SERVICE_PORT);
  if (port === undefined || port < 1) {
    return { error: 'port is invalid.' };
  }

  return {
    value: {
      id: current?.id ?? 0,
      name: name.value,
      hostname: normalizedHostname,
      port,
      apiKey: apiKey.value,
      useSsl: useSsl.value,
      baseUrl: baseUrl.value,
      isDefault: isDefault.value,
      externalUrl: externalUrl.value,
      tags: tags.value,
      syncEnabled: syncEnabled.value,
      preventSearch: preventSearch.value,
    },
  };
};

export const parseMylarSettings = (
  body: unknown,
  current?: MylarSettings
): { value: MylarSettings } | { error: string } => {
  const parsed = parseCollectorSettings(body, current);
  if ('error' in parsed) return parsed;
  const settings = body as Partial<MylarSettings>;

  const rootFolder = parseOptionalServiceString(
    settings.rootFolder,
    'rootFolder',
    MAX_SERVICE_PATH_LENGTH
  );
  if ('error' in rootFolder) return rootFolder;

  return { value: { ...parsed.value, rootFolder: rootFolder.value } };
};

export const parseKapowarrSettings = (
  body: unknown,
  current?: KapowarrSettings
): { value: KapowarrSettings } | { error: string } => {
  const parsed = parseCollectorSettings(body, current);
  if ('error' in parsed) return parsed;
  const settings = body as Partial<KapowarrSettings>;

  // Required, unlike Mylar's - dispatchComicRequest has no fallback and
  // throws a clear error at dispatch time if this is missing, but failing
  // fast here at save time is a better admin experience.
  const rootFolder = parseRequiredServiceString(
    settings.rootFolder,
    'rootFolder',
    MAX_SERVICE_PATH_LENGTH
  );
  if ('error' in rootFolder) return rootFolder;

  return { value: { ...parsed.value, rootFolder: rootFolder.value } };
};

export const parseBackIssueSettings = (
  body: unknown,
  current?: BackIssueSettings
): { value: BackIssueSettings } | { error: string } => {
  const parsed = parseCollectorSettings(body, current);
  return 'error' in parsed ? parsed : { value: parsed.value };
};

export const parseLazyLibrarianSettings = (
  body: unknown,
  current?: LazyLibrarianSettings
): { value: LazyLibrarianSettings } | { error: string } => {
  const parsed = parseCollectorSettings(body, current);
  return 'error' in parsed ? parsed : { value: parsed.value };
};

export interface AurralConnectionSettings {
  hostname: string;
  port: number;
  apiKey: string;
  useSsl: boolean;
  baseUrl?: string;
}

export const parseAurralConnectionSettings = (
  body: unknown
): { value: AurralConnectionSettings } | { error: string } => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'settings must be an object.' };
  }

  const settings = body as Partial<AurralConnectionSettings>;
  const hostname = parseRequiredServiceString(settings.hostname, 'hostname');
  if ('error' in hostname) return hostname;
  const normalizedHostname = normalizeServiceHostname(hostname.value);
  if (!normalizedHostname) {
    return { error: 'hostname is invalid.' };
  }

  const apiKey = parseRequiredServiceString(settings.apiKey, 'apiKey');
  if ('error' in apiKey) return apiKey;

  const baseUrl = parseOptionalUrlBase(settings.baseUrl);
  if ('error' in baseUrl) return baseUrl;

  const useSsl = parseServiceBoolean(settings.useSsl, 'useSsl');
  if ('error' in useSsl) return useSsl;

  const port = parseOptionalNonNegativeInteger(settings.port, MAX_SERVICE_PORT);
  if (port === undefined || port < 1) {
    return { error: 'port is invalid.' };
  }

  return {
    value: {
      hostname: normalizedHostname,
      port,
      apiKey: apiKey.value,
      useSsl: useSsl.value,
      baseUrl: baseUrl.value,
    },
  };
};

export const parseAurralSettings = (
  body: unknown,
  current?: AurralSettings
): { value: AurralSettings } | { error: string } => {
  const connection = parseAurralConnectionSettings(body);
  if ('error' in connection) return connection;

  const settings = body as Partial<AurralSettings>;
  const name = parseRequiredServiceString(settings.name, 'name');
  if ('error' in name) return name;

  const externalUrl = parseOptionalExternalUrl(settings.externalUrl);
  if ('error' in externalUrl) return externalUrl;

  const isDefault = parseServiceBoolean(settings.isDefault, 'isDefault');
  if ('error' in isDefault) return isDefault;

  const syncEnabled = parseServiceBoolean(settings.syncEnabled, 'syncEnabled');
  if ('error' in syncEnabled) return syncEnabled;

  return {
    value: {
      id: current?.id ?? 0,
      name: name.value,
      hostname: connection.value.hostname,
      port: connection.value.port,
      useSsl: connection.value.useSsl,
      baseUrl: connection.value.baseUrl,
      externalUrl: externalUrl.value,
      apiKey: connection.value.apiKey,
      isDefault: isDefault.value,
      syncEnabled: syncEnabled.value,
    },
  };
};

export type DroppedNeedleConnectionSettings = AurralConnectionSettings;

export const parseDroppedNeedleConnectionSettings = (
  body: unknown
): { value: DroppedNeedleConnectionSettings } | { error: string } =>
  parseAurralConnectionSettings(body);

export const parseDroppedNeedleSettings = (
  body: unknown,
  current?: DroppedNeedleSettings
): { value: DroppedNeedleSettings } | { error: string } =>
  parseAurralSettings(body, current);
