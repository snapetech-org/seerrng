import type { LibrarySource } from '@server/api/librarySources';
import type { AgeGateSettings } from '@server/constants/ageGate';
import { DEFAULT_AGE_GATE_SETTINGS } from '@server/constants/ageGate';
import { OtherUserAvailabilityMode } from '@server/constants/availability';
import {
  DEFAULT_ENABLED_MEDIA_CATEGORIES,
  DEFAULT_USER_ENABLED_MEDIA_CATEGORIES,
  type EnabledMediaCategories,
  type MediaCategoryKey,
} from '@server/constants/mediaCategories';
import { MetadataProviderType } from '@server/constants/metadata';
import {
  defaultProwlarrCategoryMappings,
  type ProwlarrCategoryMappings,
} from '@server/constants/prowlarr';
import { MediaServerType } from '@server/constants/server';
import {
  DEFAULT_STREAMING_REQUEST_POLICY,
  type StreamingRequestPolicySettings,
} from '@server/constants/streamingRequestPolicy';
import {
  DEFAULT_LUMEN_EXPERIENCE_CONFIG,
  type LumenExperienceConfig,
} from '@server/lib/lumenExperience';
import { assertNoSymlinkDirectoryComponents } from '@server/lib/pathSecurity';
import { Permission } from '@server/lib/permissions';
import { runMigrations } from '@server/lib/settings/migrator';
import type { AvailableLocale } from '@server/types/languages';
import AsyncLock from '@server/utils/asyncLock';
import { readarrServiceSupportsFormat } from '@server/utils/readarrService';
import type { TlsSettings } from '@server/utils/tls';
import { randomBytes, randomUUID } from 'crypto';
import { mergeWith } from 'lodash';
import fs from 'node:fs';
import path from 'path';
import webpush from 'web-push';
import {
  MAX_SETTINGS_FILE_BYTES,
  assertSettingsFileSize,
  readPrivateSettingsFile,
  withSettingsFileLock,
  writePrivateSettingsFile,
} from './fileSecurity';
export { MetadataProviderType } from '@server/constants/metadata';

export { MAX_SETTINGS_FILE_BYTES, assertSettingsFileSize };

type DeepPartial<T> = {
  [P in keyof T]?: T[P] extends object ? DeepPartial<T[P]> : T[P];
};

// Prevents stale array entries when incoming data has fewer elements
const mergeSettings = <T>(current: T, incoming: DeepPartial<T>): T =>
  mergeWith({}, current, incoming, (_objValue, srcValue) =>
    Array.isArray(srcValue) ? srcValue : undefined
  ) as T;

export interface Library {
  id: string;
  name: string;
  enabled: boolean;
  type: 'show' | 'movie' | 'music' | 'book';
  episodeOrderProvider?: MetadataProviderType;
  lastScan?: number;
}

export interface Region {
  iso_3166_1: string;
  english_name: string;
  name?: string;
}

export interface Language {
  iso_639_1: string;
  english_name: string;
  name: string;
}

export interface PlexSettings {
  analyzeOnPlayback?: boolean;
  name: string;
  machineId?: string;
  ip: string;
  port: number;
  useSsl?: boolean;
  libraries: Library[];
  webAppUrl?: string;
}

export interface JellyfinSettings {
  name: string;
  ip: string;
  port: number;
  useSsl?: boolean;
  urlBase?: string;
  externalHostname?: string;
  jellyfinForgotPasswordUrl?: string;
  libraries: Library[];
  serverId: string;
  apiKey: string;
  bridgeLoginEnabled?: boolean;
  bridgeLoginGeneration?: number;
}

export type OidcProvider = {
  slug: string;
  name: string;
  issuerUrl: string;
  clientId: string;
  clientSecret: string;
  logo?: string;
  requiredClaims?: string;
  scopes?: string;
  newUserLogin?: boolean;
  allowedEmailDomains?: string[];
  groupClaim?: string;
  allowedGroups?: string[];
  roleClaim?: string;
  roleMappings?: { value: string; role: 'user' | 'admin' }[];
};

export type PublicOidcProvider = Pick<OidcProvider, 'slug' | 'name' | 'logo'>;

export interface OidcSettings {
  providers: OidcProvider[];
}

export interface TautulliSettings {
  hostname?: string;
  port?: number;
  useSsl?: boolean;
  urlBase?: string;
  apiKey?: string;
  externalUrl?: string;
}

export interface SoftwareProviderSettings {
  hostname: string;
  port: number;
  useSsl: boolean;
  baseUrl: string;
  apiKey: string;
}

export type EmulationSystemGroup = 'retro' | 'modern';

export interface SoftwareAcquisitionSettings {
  romarr: SoftwareProviderSettings;
  questarr: SoftwareProviderSettings;
  steamApiKey: string;
  emulationCatalogProvider: 'questarr' | 'romarr' | 'romarr-dat';
  emulationSystemGroups: Record<string, EmulationSystemGroup>;
  emulationPlatformMappings: Record<string, number>;
}

export type ReaderDeliveryProvider = 'grimmory' | 'bookorbit';

export interface ReaderDeliverySettings {
  grimmoryUrl: string;
  grimmoryUsername: string;
  grimmoryPassword: string;
  bookorbitUrl: string;
  bookorbitUsername: string;
  bookorbitPassword: string;
  bookorbitApiKey?: string;
  preferredProvider: ReaderDeliveryProvider;
}

export const defaultReaderDeliverySettings = (): ReaderDeliverySettings => ({
  grimmoryUrl: '',
  grimmoryUsername: '',
  grimmoryPassword: '',
  bookorbitUrl: '',
  bookorbitUsername: '',
  bookorbitPassword: '',
  bookorbitApiKey: '',
  preferredProvider: 'grimmory',
});

export interface ProwlarrSettings extends SoftwareProviderSettings {
  categoryMappings: ProwlarrCategoryMappings;
  indexerIdsByCategory?: Partial<Record<MediaCategoryKey, number[]>>;
  searchLimitPerUserPerMinute?: number;
  searchLimitByIndexer?: Record<number, number>;
  showIndexerDetails?: boolean;
}

export const DOWNLOAD_CLIENT_TYPES = [
  'qbittorrent',
  'transmission',
  'deluge',
  'torrentng',
  'rtorrent',
  'sabnzbd',
] as const;

export type DownloadClientType = (typeof DOWNLOAD_CLIENT_TYPES)[number];

/**
 * A torrent client SeerrNG reads for live download progress. SeerrNG never
 * adds, changes, or removes torrents through this connection.
 */
export interface DownloadClientSettings {
  id: number;
  name: string;
  type: DownloadClientType;
  enabled: boolean;
  hostname: string;
  port: number;
  useSsl: boolean;
  baseUrl: string;
  /** qBittorrent, Transmission, and rTorrent (HTTP basic auth) only. */
  username: string;
  /** Client password, Deluge Web UI password, rTorrent basic-auth password, TorrentNG API token, or SABnzbd API key. */
  password: string;
}

export interface LiveDownloadSettings {
  pollIntervalSeconds: number;
  clients: DownloadClientSettings[];
}

export const defaultLiveDownloadSettings = (): LiveDownloadSettings => ({
  pollIntervalSeconds: 3,
  clients: [],
});

/**
 * IPTV Tunerr connection for Live TV airings and recording requests. Rule
 * calls go through the authenticated Tunerr deck (`deckPort`, `/api/...`);
 * the guide is read from the tuner's public XMLTV endpoint.
 */
export interface TunerrSettings {
  enabled: boolean;
  hostname: string;
  useSsl: boolean;
  baseUrl: string;
  deckPort: number;
  tunerPort: number;
  /** Optional full XMLTV URL; defaults to the tuner's /guide.xml. */
  guideUrl: string;
  /** Optional tuner address as reachable from Sportarr for sports feed import. */
  sportarrBaseUrl: string;
  username: string;
  password: string;
  /** How far ahead to index the guide, in hours. */
  guideHours: number;
}

export const defaultTunerrSettings = (): TunerrSettings => ({
  enabled: false,
  hostname: '',
  useSsl: false,
  baseUrl: '',
  deckPort: 48879,
  tunerPort: 5004,
  guideUrl: '',
  sportarrBaseUrl: '',
  username: '',
  password: '',
  guideHours: 72,
});

/**
 * slskdN (or a compatible slskd/slskr) connection for Soulseek track
 * requests, library-health fixes, and SongID. Uses an API key with the
 * read-write role; SongID runs need the administrator role.
 */
export interface SlskdnSettings {
  enabled: boolean;
  hostname: string;
  port: number;
  useSsl: boolean;
  baseUrl: string;
  apiKey: string;
  /** Optional slskdN wishlist filter applied to track requests. */
  searchFilter: string;
}

export const defaultSlskdnSettings = (): SlskdnSettings => ({
  enabled: false,
  hostname: '',
  port: 5030,
  useSsl: false,
  baseUrl: '',
  apiKey: '',
  searchFilter: '',
});

/**
 * A Radarr kept apart from the movie servers that feeds a 3D-only library.
 * It stays out of availability sync and the 2D/4K request flow, so a 3D copy
 * never marks the 2D or 4K movie available. Members ask for a 3D copy of one
 * movie at a time and the request is sent at once.
 */
export interface Movies3dSettings {
  enabled: boolean;
  hostname: string;
  port: number;
  useSsl: boolean;
  baseUrl: string;
  apiKey: string;
  qualityProfileId: number;
  rootFolder: string;
  minimumAvailability: string;
  /** Open 3D requests (not yet downloaded) one member may have at a time. */
  maxOpenPerUser: number;
}

export const defaultMovies3dSettings = (): Movies3dSettings => ({
  enabled: false,
  hostname: '',
  port: 7878,
  useSsl: false,
  baseUrl: '',
  apiKey: '',
  qualityProfileId: 0,
  rootFolder: '',
  minimumAvailability: 'released',
  maxOpenPerUser: 10,
});

/** Token-authenticated audiobook request and acquisition service. */
export interface ReadMeABookSettings {
  enabled: boolean;
  hostname: string;
  port: number;
  useSsl: boolean;
  baseUrl: string;
  apiKey: string;
}

export const defaultReadMeABookSettings = (): ReadMeABookSettings => ({
  enabled: false,
  hostname: '',
  port: 3000,
  useSsl: false,
  baseUrl: '',
  apiKey: '',
});

export type SwipeAiProvider = 'none' | 'anthropic' | 'openai';
export type SwipeAiEffort = 'low' | 'medium' | 'high';

/**
 * Swipe discovery. Decks come from SeerrNG's own catalogs; an optional AI
 * provider only reorders them and explains each pick.
 */
export interface SwipeSettings {
  enabled: boolean;
  aiProvider: SwipeAiProvider;
  /** API key for the selected provider (optional for local servers). */
  aiApiKey: string;
  aiModel: string;
  /**
   * OpenAI-compatible base URL, used only when aiProvider is `openai`
   * (OpenAI, or a local server such as Ollama or LM Studio).
   */
  aiBaseUrl: string;
  aiEffort: SwipeAiEffort;
}

export const DEFAULT_SWIPE_AI_MODEL = 'claude-opus-5-5';
export const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';

export const defaultSwipeSettings = (): SwipeSettings => ({
  enabled: true,
  aiProvider: 'none',
  aiApiKey: '',
  aiModel: DEFAULT_SWIPE_AI_MODEL,
  aiBaseUrl: DEFAULT_OPENAI_BASE_URL,
  aiEffort: 'low',
});

export type RecognitionVisionProvider = 'none' | 'anthropic' | 'openai';

/**
 * Share-to-request recognition. Links, ISBNs, and pasted lists need no
 * configuration. Images use local OCR when installed; an external vision
 * provider is opt-in and requires explicit consent before any image leaves
 * this server. `openai` accepts local servers such as Ollama or LM Studio.
 */
export interface RecognitionSettings {
  enabled: boolean;
  localOcr: boolean;
  visionProvider: RecognitionVisionProvider;
  visionApiKey: string;
  visionModel: string;
  visionBaseUrl: string;
  /** The administrator accepts that uploaded images go to the provider. */
  externalConsent: boolean;
  maxImageBytes: number;
}

export const DEFAULT_RECOGNITION_MAX_IMAGE_BYTES = 6 * 1024 * 1024;

export const defaultRecognitionSettings = (): RecognitionSettings => ({
  enabled: true,
  localOcr: true,
  visionProvider: 'none',
  visionApiKey: '',
  visionModel: '',
  visionBaseUrl: DEFAULT_OPENAI_BASE_URL,
  externalConsent: false,
  maxImageBytes: DEFAULT_RECOGNITION_MAX_IMAGE_BYTES,
});

export interface DVRSettings {
  id: number;
  name: string;
  hostname: string;
  port: number;
  apiKey: string;
  useSsl: boolean;
  baseUrl?: string;
  activeProfileId: number;
  activeProfileName: string;
  activeDirectory: string;
  tags: number[];
  is4k: boolean;
  isDefault: boolean;
  externalUrl?: string;
  syncEnabled: boolean;
  preventSearch: boolean;
  tagRequests: boolean;
  overrideRule: number[];
  downloadQueueSize?: number;
}

export interface ServiceRequestButtonSettings {
  requestButtonLabel?: string;
  requestButtonAnimeOnly?: boolean;
}

export interface RadarrSettings
  extends DVRSettings, ServiceRequestButtonSettings {
  minimumAvailability: string;
  /** Tags that exclude matching library entries from synchronization. */
  syncExcludedTags?: number[];
}

/** Whisparr's scene-focused v3 API uses Radarr-shaped service settings. */
export type WhisparrSettings = DVRSettings;

export interface SonarrSettings
  extends DVRSettings, ServiceRequestButtonSettings {
  seriesType: 'standard' | 'daily' | 'anime';
  animeSeriesType: 'standard' | 'daily' | 'anime';
  activeAnimeProfileId?: number;
  activeAnimeProfileName?: string;
  activeAnimeDirectory?: string;
  activeAnimeLanguageProfileId?: number;
  activeLanguageProfileId?: number;
  defaultMetadataLanguageId?: number;
  defaultSeasonType?: 'automatic' | 'official';
  animeTags?: number[];
  enableSeasonFolders: boolean;
  monitorNewItems: 'all' | 'none' | 'latest';
  /** Tags that exclude matching library entries from synchronization. */
  syncExcludedTags?: number[];
}

export interface SportarrSettings {
  id: number;
  name: string;
  hostname: string;
  port: number;
  apiKey: string;
  useSsl: boolean;
  baseUrl?: string;
  activeProfileId: number;
  activeProfileName: string;
  isDefault: boolean;
  externalUrl?: string;
}

export interface LidarrSettings extends DVRSettings {
  activeMetadataProfileId?: number;
  activeMetadataProfileName?: string;
}

export interface AurralSettings {
  id: number;
  name: string;
  hostname: string;
  port: number;
  useSsl: boolean;
  baseUrl?: string;
  externalUrl?: string;
  apiKey: string;
  isDefault: boolean;
  syncEnabled: boolean;
}

export interface DroppedNeedleSettings {
  id: number;
  name: string;
  hostname: string;
  port: number;
  useSsl: boolean;
  baseUrl?: string;
  externalUrl?: string;
  apiKey: string;
  isDefault: boolean;
  syncEnabled: boolean;
}

export interface ReadarrSettings extends DVRSettings {
  /** Explicit administrator-owned SeerrNG user ID to Bindery user ID links. */
  binderyUserMappings?: Record<string, number>;
  activeMetadataProfileId?: number;
  activeMetadataProfileName?: string;
  /** Missing backend is the existing Readarr-compatible API. */
  backend?: 'readarr' | 'bindery' | 'bookorbit' | 'lazylibrarian';
  /** Login name for the dedicated BookOrbit requester account; apiKey stores its password. */
  bookorbitUsername?: string;
  serviceType?: 'ebook' | 'audiobook' | 'both';
}

/** A Jellystat statistics server used to show Jellyfin play counts. Read-only. */
export interface JellystatSettings {
  url: string;
  apiKey: string;
}

/** A Navidrome server used only to mark music as available. */
export interface NavidromeSettings {
  url: string;
  username: string;
  password: string;
  syncEnabled: boolean;
}

export interface PodcastFollowersSettings {
  links: Record<string, string>;
  pendingDeletes: string[];
}

export interface AudiobookshelfSettings {
  id: number;
  name: string;
  hostname: string;
  port: number;
  apiKey: string;
  useSsl: boolean;
  baseUrl?: string;
  externalUrl?: string;
  // how Audiobookshelf reaches SeerrNG's podcast proxy (default: the
  // application URL)
  proxyUrl?: string;
  libraryId: string;
  libraryName: string;
  syncEnabled: boolean;
}

/**
 * A Kavita reading server. Read-only: SeerrNG looks up which Kavita series
 * holds each comic or manga so "Read in Kavita" can open it.
 */
export interface KavitaSettings {
  hostname: string;
  port: number;
  apiKey: string;
  useSsl: boolean;
  baseUrl?: string;
  /** Address readers open (e.g. https://manga.example.com). */
  externalUrl?: string;
}

export interface CollectorServiceSettings {
  id: number;
  name: string;
  hostname: string;
  port: number;
  apiKey: string;
  useSsl: boolean;
  baseUrl?: string;
  isDefault: boolean;
  externalUrl?: string;
  tags: number[];
  syncEnabled: boolean;
  preventSearch: boolean;
}

export interface MylarSettings extends CollectorServiceSettings {
  rootFolder?: string;
}

export interface KapowarrSettings extends CollectorServiceSettings {
  rootFolder?: string;
}

export type BackIssueSettings = CollectorServiceSettings;

export type LazyLibrarianSettings = CollectorServiceSettings;

interface Quota {
  quotaLimit?: number;
  quotaDays?: number;
}

export interface MetadataSettings {
  /** Primary catalogue for book search and discovery. */
  bookCatalogProvider?: 'openlibrary' | 'hardcover';
  /** Empty or absent preserves unrestricted book requests. */
  allowedBookLanguages?: string[];
  /**
   * Author, series, and bulk-request lists without allowed languages: show
   * the viewer's interface language plus English ('interface', the default)
   * or every language ('all').
   */
  bookListingLanguageFallback?: 'interface' | 'all';
  /** Server-wide Hardcover API token used for trending book discovery. */
  hardcoverToken?: string;
  tv: MetadataProviderType;
  anime: MetadataProviderType;
}

export interface CoverArtArchiveSettings {
  maxConcurrentRequests: number;
  maxRequestsPerSecond: number;
}

export interface MusicMetadataSettings {
  coverArtArchive: CoverArtArchiveSettings;
}

export const MAX_COVER_ART_ARCHIVE_CONCURRENT_REQUESTS = 5;
export const MAX_COVER_ART_ARCHIVE_REQUESTS_PER_SECOND = 50;

export const DEFAULT_MUSIC_METADATA_SETTINGS: MusicMetadataSettings = {
  coverArtArchive: {
    maxConcurrentRequests: MAX_COVER_ART_ARCHIVE_CONCURRENT_REQUESTS,
    maxRequestsPerSecond: MAX_COVER_ART_ARCHIVE_REQUESTS_PER_SECOND,
  },
};

export type DownloadPathService =
  'radarr' | 'sonarr' | 'readarr' | 'lazylibrarian' | 'kapowarr' | 'backissue';

export interface DownloadPathMapping {
  serviceType: DownloadPathService;
  serviceId?: number;
  remoteRoot: string;
  localRoot: string;
}

export interface ProxySettings {
  enabled: boolean;
  hostname: string;
  port: number;
  useSsl: boolean;
  user: string;
  password: string;
  bypassFilter: string;
  bypassLocalAddresses: boolean;
}

export interface MainSettings {
  apiKey: string;
  /** Saved hostname/IP presets shared by service connection forms. */
  connectionHosts?: SavedConnectionHost[];
  downloadPathMappings: DownloadPathMapping[];
  applicationTitle: string;
  applicationUrl: string;
  defaultFrontend: 'native' | 'lumen' | 'external';
  defaultInterfaceTheme?: 'seerrOrig' | 'seerrNGJ' | 'persiusNG';
  enforceDefaultFrontend?: boolean;
  lockLumenForNonAdmins?: boolean;
  lumenPublicUrl: string;
  cacheImages: boolean;
  includeAdult: boolean;
  ageGate?: AgeGateSettings;
  defaultPermissions: number;
  defaultQuotas: {
    movie: Quota;
    tv: Quota;
    music: Quota;
    book: Quota;
    comic: Quota;
    magazine: Quota;
    adult: Quota;
    software: Quota;
  };
  enabledMediaCategories: EnabledMediaCategories;
  defaultEnabledMediaCategories: EnabledMediaCategories;
  hideAvailable: boolean;
  hideBlocklisted: boolean;
  hideRequested: boolean;
  otherUsersAvailability: OtherUserAvailabilityMode;
  enable4k: boolean;
  localLogin: boolean;
  mediaServerLogin: boolean;
  plexLoginWithOtherMediaServer: boolean;
  jellyfinQuickConnectOnly: boolean;
  oidcLogin: boolean;
  newPlexLogin: boolean;
  discoverRegion: string;
  streamingRegion: string;
  streamingRequestPolicy: StreamingRequestPolicySettings;
  originalLanguage: string;
  blocklistRegion: string;
  blocklistLanguage: string;
  blocklistedTags: string;
  blocklistedGenresMovie: string;
  blocklistedGenresTv: string;
  blocklistedTagsLimit: number;
  mediaServerType: number;
  partialRequestsEnabled: boolean;
  tvSeasonWatchGateEnabled: boolean;
  personMovieBulkRequestsEnabled: boolean;
  enableSpecialEpisodes: boolean;
  trackEpisodeAvailability: boolean;
  locale: string;
  youtubeUrl: string;
  versionCheck: boolean;
  spotifyClientId?: string;
  spotifyClientSecret?: string;
  youtubeApiKey?: string;
  comicVineApiKey?: string;
  /** Metron API token. Used only as a fallback when ComicVine search fails. */
  metronToken?: string;
  googleBooksApiKey?: string;
}

export interface SavedConnectionHost {
  name: string;
  hostname: string;
}

export interface ProxySettings {
  enabled: boolean;
  hostname: string;
  port: number;
  useSsl: boolean;
  user: string;
  password: string;
  bypassFilter: string;
  bypassLocalAddresses: boolean;
}

export interface DnsCacheSettings {
  enabled: boolean;
  forceMinTtl?: number;
  forceMaxTtl?: number;
}

export interface NetworkSettings {
  csrfProtection: boolean;
  forceIpv4First: boolean;
  trustProxy: boolean;
  restrictAdministratorSignInToNetworks: boolean;
  administratorSignInAllowedNetworks: string;
  tls: TlsSettings;
  proxy: ProxySettings;
  dnsCache: DnsCacheSettings;
  apiRequestTimeout: number;
}

interface PublicSettings {
  initialized: boolean;
}

const DOWNLOAD_PATH_SERVICE_MEDIA_TYPES: Record<DownloadPathService, string> = {
  radarr: 'movie',
  sonarr: 'tv',
  readarr: 'book',
  lazylibrarian: 'magazine',
  kapowarr: 'comic',
  backissue: 'comic',
};

/** Which request types can offer their files for download on this server. */
export const getRequestDownloadTypes = (
  data: Pick<AllSettings, 'main' | 'mylar'>
): string[] => {
  const types = new Set<string>();
  for (const mapping of data.main.downloadPathMappings ?? []) {
    const type = DOWNLOAD_PATH_SERVICE_MEDIA_TYPES[mapping.serviceType];
    if (!type || types.has(type) || !mapping.localRoot) continue;
    try {
      if (fs.statSync(mapping.localRoot).isDirectory()) types.add(type);
    } catch {
      // the folder isn't mounted in this container: nothing to hand out
    }
  }
  if ((data.mylar ?? []).length > 0) types.add('comic');
  return [...types].sort();
};

interface FullPublicSettings extends PublicSettings {
  applicationTitle: string;
  applicationUrl: string;
  defaultInterfaceTheme: 'seerrOrig' | 'seerrNGJ' | 'persiusNG';
  hideAvailable: boolean;
  lockLumenForNonAdmins: boolean;
  hideBlocklisted: boolean;
  hideRequested: boolean;
  otherUsersAvailability: OtherUserAvailabilityMode;
  enable4k: boolean;
  localLogin: boolean;
  mediaServerLogin: boolean;
  plexLoginWithOtherMediaServer: boolean;
  jellyfinQuickConnectOnly: boolean;
  movie4kEnabled: boolean;
  series4kEnabled: boolean;
  musicEnabled: boolean;
  trackRequestsEnabled: boolean;
  movie3dEnabled: boolean;
  booksEnabled: boolean;
  ebookServiceEnabled: boolean;
  audiobookServiceEnabled: boolean;
  readmeabookEnabled: boolean;
  comicsEnabled: boolean;
  magazinesEnabled: boolean;
  adultEnabled: boolean;
  sportsEnabled: boolean;
  softwareEnabled: boolean;
  romarrEnabled: boolean;
  swipeEnabled: boolean;
  /**
   * Request types whose finished files SeerrNG can hand out ("Download Files").
   * Copies come from disk through a download path mapping, so a type is only
   * listed when a mapping for its service points at a folder SeerrNG can see
   * (Mylar comics stream through Mylar instead).
   */
  requestDownloadTypes: string[];
  enabledMediaCategories: EnabledMediaCategories;
  defaultEnabledMediaCategories: EnabledMediaCategories;
  ageGate: AgeGateSettings;
  discoverRegion: string;
  streamingRegion: string;
  originalLanguage: string;
  mediaServerType: number;
  jellyfinExternalHost?: string;
  jellyfinForgotPasswordUrl?: string;
  jellyfinServerName?: string;
  partialRequestsEnabled: boolean;
  tvSeasonWatchGateEnabled: boolean;
  personMovieBulkRequestsEnabled: boolean;
  enableSpecialEpisodes: boolean;
  trackEpisodeAvailability: boolean;
  cacheImages: boolean;
  vapidPublic: string;
  enablePushRegistration: boolean;
  locale: string;
  emailEnabled: boolean;
  userEmailRequired: boolean;
  newPlexLogin: boolean;
  youtubeUrl: string;
  versionCheck: boolean;
  plexClientIdentifier: string;
  openIdProviders: PublicOidcProvider[];
}

export interface NotificationAgentConfig {
  enabled: boolean;
  embedPoster: boolean;
  types?: number;
  options: Record<string, unknown>;
}
export interface NotificationAgentDiscord extends NotificationAgentConfig {
  options: {
    botUsername?: string;
    botAvatarUrl?: string;
    webhookUrl: string;
    webhookRoleId?: string;
    webhookThreadId?: string;
    enableMentions: boolean;
    locale: AvailableLocale;
    useUserLocale: boolean;
  };
}

export interface NotificationAgentSlack extends NotificationAgentConfig {
  options: {
    webhookUrl: string;
    locale: AvailableLocale;
    requestActionsEnabled?: boolean;
    workspaceId?: string;
    signingSecret?: string;
    requestManagerMappings?: string;
  };
}

export interface NotificationAgentEmail extends NotificationAgentConfig {
  options: {
    userEmailRequired: boolean;
    emailFrom: string;
    smtpHost: string;
    smtpPort: number;
    secure: boolean;
    ignoreTls: boolean;
    requireTls: boolean;
    authUser?: string;
    authPass?: string;
    allowSelfSigned: boolean;
    senderName: string;
    usePublicLogo: boolean;
    pgpPrivateKey?: string;
    pgpPassword?: string;
  };
}

export interface NotificationAgentTelegram extends NotificationAgentConfig {
  options: {
    botUsername?: string;
    botAPI: string;
    chatId: string;
    messageThreadId: string;
    sendSilently: boolean;
  };
}

export interface NotificationAgentPushbullet extends NotificationAgentConfig {
  options: {
    accessToken: string;
    channelTag?: string;
  };
}

export interface NotificationAgentPushover extends NotificationAgentConfig {
  options: {
    accessToken: string;
    userToken: string;
    sound: string;
  };
}

export interface NotificationAgentWebhook extends NotificationAgentConfig {
  options: {
    webhookUrl: string;
    jsonPayload: string;
    authHeader?: string;
    customHeaders?: { key: string; value: string }[];
    supportVariables?: boolean;
  };
}

export interface NotificationAgentGotify extends NotificationAgentConfig {
  options: {
    url: string;
    token: string;
    priority: number;
    locale: AvailableLocale;
  };
}

/**
 * Apprise API (https://github.com/caronc/apprise-api). The destination URLs
 * stay in the Apprise configuration saved under `configKey`; SeerrNG only
 * stores the API base URL and that key.
 */
export interface NotificationAgentApprise extends NotificationAgentConfig {
  options: {
    url: string;
    configKey: string;
    tag?: string;
    authMethodUsernamePassword?: boolean;
    username?: string;
    password?: string;
    locale: AvailableLocale;
  };
}

export interface NotificationAgentNtfy extends NotificationAgentConfig {
  options: {
    url: string;
    topic: string;
    tags?: string;
    authMethodUsernamePassword?: boolean;
    username?: string;
    password?: string;
    authMethodToken?: boolean;
    token?: string;
    priority?: number;
    locale: AvailableLocale;
  };
}

export enum NotificationAgentKey {
  APPRISE = 'apprise',
  DISCORD = 'discord',
  EMAIL = 'email',
  GOTIFY = 'gotify',
  NTFY = 'ntfy',
  PUSHBULLET = 'pushbullet',
  PUSHOVER = 'pushover',
  SLACK = 'slack',
  TELEGRAM = 'telegram',
  WEBHOOK = 'webhook',
  WEBPUSH = 'webpush',
}

interface NotificationAgents {
  apprise: NotificationAgentApprise;
  discord: NotificationAgentDiscord;
  email: NotificationAgentEmail;
  gotify: NotificationAgentGotify;
  ntfy: NotificationAgentNtfy;
  pushbullet: NotificationAgentPushbullet;
  pushover: NotificationAgentPushover;
  slack: NotificationAgentSlack;
  telegram: NotificationAgentTelegram;
  webhook: NotificationAgentWebhook;
  webpush: NotificationAgentConfig;
}

interface NotificationSettings {
  agents: NotificationAgents;
}

interface JobSettings {
  schedule: string;
  enabled?: boolean;
}

export type JobId =
  | 'plex-recently-added-scan'
  | 'plex-full-scan'
  | 'plex-watchlist-sync'
  | 'plex-refresh-token'
  | 'radarr-scan'
  | 'sonarr-scan'
  | 'lidarr-scan'
  | 'aurral-scan'
  | 'droppedneedle-scan'
  | 'readarr-scan'
  | 'navidrome-scan'
  | 'readarr-request-retry'
  | 'mylar-scan'
  | 'kapowarr-scan'
  | 'backissue-scan'
  | 'magazine-scan'
  | 'adult-scan'
  | 'download-sync'
  | 'software-request-reconciliation'
  | 'live-tv-sync'
  | 'soulseek-sync'
  | 'download-recovery'
  | 'download-sync-reset'
  | 'jellyfin-recently-added-scan'
  | 'jellyfin-full-scan'
  | 'movie-collection-queue'
  | 'jellyfin-watch-ahead'
  | 'plex-playback-analysis'
  | 'image-cache-cleanup'
  | 'release-calendar-history'
  | 'availability-sync'
  | 'external-request-list-sync'
  | 'reader-delivery-kobo-sync'
  | 'follow-sync'
  | 'podcast-cleanup'
  | 'process-blocklisted-tags';

export interface DiscoveryIntegrationsSettings {
  trakt: { clientId: string };
  anilist: { clientId: string; clientSecret: string };
  simkl: { clientId: string };
  mdblist: { apiKey: string };
}

export const defaultDiscoveryIntegrations =
  (): DiscoveryIntegrationsSettings => ({
    trakt: { clientId: '' },
    anilist: { clientId: '', clientSecret: '' },
    simkl: { clientId: '' },
    mdblist: { apiKey: '' },
  });

export interface AllSettings {
  clientId: string;
  sessionSecret?: string;
  // signs podcast proxy URLs Audiobookshelf stores (generated once)
  podcastProxySecret?: string;
  vapidPublic: string;
  vapidPrivate: string;
  main: MainSettings;
  plex: PlexSettings;
  jellyfin: JellyfinSettings;
  oidc: OidcSettings;
  tautulli: TautulliSettings;
  radarr: RadarrSettings[];
  whisparr: WhisparrSettings[];
  sonarr: SonarrSettings[];
  sportarr: SportarrSettings[];
  lidarr: LidarrSettings[];
  aurral: AurralSettings[];
  droppedneedle: DroppedNeedleSettings[];
  readarr: ReadarrSettings[];
  audiobookshelf?: AudiobookshelfSettings | null;
  librarySources?: LibrarySource[];
  // podcasts whose played episodes are removed once newer ones are in
  podcastCleanup?: { itemIds: string[] };
  // who follows which show: SeerrNG user id -> Audiobookshelf user id, and
  // shows whose last follower left but could not be removed yet
  podcastFollowers?: PodcastFollowersSettings;
  navidrome?: NavidromeSettings | null;
  jellystat?: JellystatSettings | null;
  kavita?: KavitaSettings | null;
  mylar: MylarSettings[];
  kapowarr: KapowarrSettings[];
  backissue: BackIssueSettings[];
  lazylibrarian: LazyLibrarianSettings[];
  softwareAcquisition: SoftwareAcquisitionSettings;
  readerDelivery: ReaderDeliverySettings;
  prowlarr: ProwlarrSettings;
  liveDownloads: LiveDownloadSettings;
  tunerr: TunerrSettings;
  slskdn: SlskdnSettings;
  movies3d: Movies3dSettings;
  readmeabook: ReadMeABookSettings;
  swipe: SwipeSettings;
  recognition: RecognitionSettings;
  discoveryIntegrations: DiscoveryIntegrationsSettings;
  public: PublicSettings;
  lumenExperience: LumenExperienceConfig;
  notifications: NotificationSettings;
  jobs: Record<JobId, JobSettings>;
  network: NetworkSettings;
  metadataSettings: MetadataSettings;
  musicMetadataSettings: MusicMetadataSettings;
  migrations: string[];
}

const SETTINGS_PATH = process.env.CONFIG_DIRECTORY
  ? `${process.env.CONFIG_DIRECTORY}/settings.json`
  : path.join(__dirname, '../../../config/settings.json');

class Settings {
  private data: AllSettings;
  private readonly defaultData: AllSettings;
  private saveLock: Promise<void> = Promise.resolve();
  private settingsSaveLock = new AsyncLock();
  private persistenceOperations = 0;
  private loadedFromDisk = false;
  private persistedFileStamp?: string;

  constructor(
    initialSettings?: AllSettings,
    private readonly settingsPath = SETTINGS_PATH,
    private readonly coordinateFileWrites = process.env.NODE_ENV !== 'test'
  ) {
    this.data = {
      clientId: randomUUID(),
      sessionSecret: '',
      vapidPrivate: '',
      vapidPublic: '',
      main: {
        apiKey: '',
        connectionHosts: [],
        downloadPathMappings: [],
        applicationTitle: 'Seerr',
        applicationUrl: '',
        defaultFrontend: 'lumen',
        defaultInterfaceTheme: 'seerrOrig',
        enforceDefaultFrontend: false,
        lockLumenForNonAdmins: false,
        lumenPublicUrl: '',
        cacheImages: true,
        includeAdult: false,
        ageGate: { ...DEFAULT_AGE_GATE_SETTINGS },
        defaultPermissions: Permission.REQUEST,
        defaultQuotas: {
          movie: {},
          tv: {},
          music: {},
          book: {},
          comic: {},
          magazine: {},
          adult: {},
          software: {},
        },
        enabledMediaCategories: { ...DEFAULT_ENABLED_MEDIA_CATEGORIES },
        defaultEnabledMediaCategories: {
          ...DEFAULT_USER_ENABLED_MEDIA_CATEGORIES,
        },
        hideAvailable: false,
        hideBlocklisted: false,
        hideRequested: false,
        otherUsersAvailability: OtherUserAvailabilityMode.SHOW,
        enable4k: true,
        localLogin: true,
        mediaServerLogin: true,
        plexLoginWithOtherMediaServer: false,
        jellyfinQuickConnectOnly: false,
        oidcLogin: false,
        newPlexLogin: true,
        discoverRegion: '',
        streamingRegion: '',
        streamingRequestPolicy: { ...DEFAULT_STREAMING_REQUEST_POLICY },
        originalLanguage: '',
        blocklistRegion: '',
        blocklistLanguage: '',
        blocklistedTags: '',
        blocklistedGenresMovie: '',
        blocklistedGenresTv: '',
        blocklistedTagsLimit: 50,
        mediaServerType: MediaServerType.NOT_CONFIGURED,
        partialRequestsEnabled: true,
        tvSeasonWatchGateEnabled: false,
        personMovieBulkRequestsEnabled: false,
        enableSpecialEpisodes: false,
        trackEpisodeAvailability: false,
        locale: 'en',
        youtubeUrl: '',
        versionCheck: true,
        spotifyClientId: '',
        spotifyClientSecret: '',
        youtubeApiKey: '',
        comicVineApiKey: '',
        metronToken: '',
        googleBooksApiKey: '',
      },
      plex: {
        name: '',
        ip: '',
        port: 32400,
        useSsl: false,
        libraries: [],
      },
      jellyfin: {
        name: '',
        ip: '',
        port: 8096,
        useSsl: false,
        urlBase: '',
        externalHostname: '',
        jellyfinForgotPasswordUrl: '',
        libraries: [],
        serverId: '',
        apiKey: '',
        bridgeLoginEnabled: false,
        bridgeLoginGeneration: 0,
      },
      oidc: {
        providers: [],
      },
      tautulli: {},
      metadataSettings: {
        hardcoverToken: '',
        bookCatalogProvider: 'openlibrary',
        tv: MetadataProviderType.TMDB,
        anime: MetadataProviderType.TMDB,
      },
      musicMetadataSettings: structuredClone(DEFAULT_MUSIC_METADATA_SETTINGS),
      radarr: [],
      whisparr: [],
      sonarr: [],
      sportarr: [],
      lidarr: [],
      aurral: [],
      droppedneedle: [],
      readarr: [],
      audiobookshelf: null,
      librarySources: [],
      navidrome: null,
      jellystat: null,
      kavita: null,
      mylar: [],
      kapowarr: [],
      backissue: [],
      lazylibrarian: [],
      discoveryIntegrations: defaultDiscoveryIntegrations(),
      softwareAcquisition: {
        romarr: {
          hostname: '',
          port: 6868,
          useSsl: false,
          baseUrl: '',
          apiKey: '',
        },
        questarr: {
          hostname: '',
          port: 3000,
          useSsl: false,
          baseUrl: '',
          apiKey: '',
        },
        emulationCatalogProvider: 'questarr',
        steamApiKey: '',
        emulationSystemGroups: {},
        emulationPlatformMappings: {},
      },
      readerDelivery: defaultReaderDeliverySettings(),
      prowlarr: {
        hostname: '',
        port: 9696,
        useSsl: false,
        baseUrl: '',
        apiKey: '',
        categoryMappings: defaultProwlarrCategoryMappings(),
        indexerIdsByCategory: {},
        searchLimitPerUserPerMinute: 12,
        searchLimitByIndexer: {},
        showIndexerDetails: false,
      },
      liveDownloads: defaultLiveDownloadSettings(),
      tunerr: defaultTunerrSettings(),
      slskdn: defaultSlskdnSettings(),
      movies3d: defaultMovies3dSettings(),
      readmeabook: defaultReadMeABookSettings(),
      swipe: defaultSwipeSettings(),
      recognition: defaultRecognitionSettings(),
      public: {
        initialized: false,
      },
      notifications: {
        agents: {
          email: {
            enabled: false,
            embedPoster: true,
            options: {
              userEmailRequired: false,
              emailFrom: '',
              smtpHost: '',
              smtpPort: 587,
              secure: false,
              ignoreTls: false,
              requireTls: false,
              allowSelfSigned: false,
              senderName: 'Seerr',
              usePublicLogo: false,
            },
          },
          discord: {
            enabled: false,
            embedPoster: true,
            types: 0,
            options: {
              webhookUrl: '',
              webhookRoleId: '',
              enableMentions: true,
              locale: 'en',
              useUserLocale: true,
            },
          },
          slack: {
            enabled: false,
            embedPoster: true,
            types: 0,
            options: {
              webhookUrl: '',
              locale: 'en',
              requestActionsEnabled: false,
              workspaceId: '',
              signingSecret: '',
              requestManagerMappings: '',
            },
          },
          telegram: {
            enabled: false,
            embedPoster: true,
            types: 0,
            options: {
              botAPI: '',
              chatId: '',
              messageThreadId: '',
              sendSilently: false,
            },
          },
          pushbullet: {
            enabled: false,
            embedPoster: false,
            types: 0,
            options: {
              accessToken: '',
            },
          },
          pushover: {
            enabled: false,
            embedPoster: true,
            types: 0,
            options: {
              accessToken: '',
              userToken: '',
              sound: '',
            },
          },
          webhook: {
            enabled: false,
            embedPoster: true,
            types: 0,
            options: {
              webhookUrl: '',
              jsonPayload:
                'IntcbiAgXCJub3RpZmljYXRpb25fdHlwZVwiOiBcInt7bm90aWZpY2F0aW9uX3R5cGV9fVwiLFxuICBcImV2ZW50XCI6IFwie3tldmVudH19XCIsXG4gIFwic3ViamVjdFwiOiBcInt7c3ViamVjdH19XCIsXG4gIFwibWVzc2FnZVwiOiBcInt7bWVzc2FnZX19XCIsXG4gIFwiaW1hZ2VcIjogXCJ7e2ltYWdlfX1cIixcbiAgXCJ7e21lZGlhfX1cIjoge1xuICAgIFwibWVkaWFfdHlwZVwiOiBcInt7bWVkaWFfdHlwZX19XCIsXG4gICAgXCJ0bWRiSWRcIjogXCJ7e21lZGlhX3RtZGJpZH19XCIsXG4gICAgXCJ0dmRiSWRcIjogXCJ7e21lZGlhX3R2ZGJpZH19XCIsXG4gICAgXCJzdGF0dXNcIjogXCJ7e21lZGlhX3N0YXR1c319XCIsXG4gICAgXCJzdGF0dXM0a1wiOiBcInt7bWVkaWFfc3RhdHVzNGt9fVwiXG4gIH0sXG4gIFwie3tyZXF1ZXN0fX1cIjoge1xuICAgIFwicmVxdWVzdF9pZFwiOiBcInt7cmVxdWVzdF9pZH19XCIsXG4gICAgXCJyZXF1ZXN0ZWRCeV9lbWFpbFwiOiBcInt7cmVxdWVzdGVkQnlfZW1haWx9fVwiLFxuICAgIFwicmVxdWVzdGVkQnlfdXNlcm5hbWVcIjogXCJ7e3JlcXVlc3RlZEJ5X3VzZXJuYW1lfX1cIixcbiAgICBcInJlcXVlc3RlZEJ5X2F2YXRhclwiOiBcInt7cmVxdWVzdGVkQnlfYXZhdGFyfX1cIixcbiAgICBcInJlcXVlc3RlZEJ5X3NldHRpbmdzX2Rpc2NvcmRJZFwiOiBcInt7cmVxdWVzdGVkQnlfc2V0dGluZ3NfZGlzY29yZElkfX1cIixcbiAgICBcInJlcXVlc3RlZEJ5X3NldHRpbmdzX3RlbGVncmFtQ2hhdElkXCI6IFwie3tyZXF1ZXN0ZWRCeV9zZXR0aW5nc190ZWxlZ3JhbUNoYXRJZH19XCJcbiAgfSxcbiAgXCJ7e2lzc3VlfX1cIjoge1xuICAgIFwiaXNzdWVfaWRcIjogXCJ7e2lzc3VlX2lkfX1cIixcbiAgICBcImlzc3VlX3R5cGVcIjogXCJ7e2lzc3VlX3R5cGV9fVwiLFxuICAgIFwiaXNzdWVfc3RhdHVzXCI6IFwie3tpc3N1ZV9zdGF0dXN9fVwiLFxuICAgIFwicmVwb3J0ZWRCeV9lbWFpbFwiOiBcInt7cmVwb3J0ZWRCeV9lbWFpbH19XCIsXG4gICAgXCJyZXBvcnRlZEJ5X3VzZXJuYW1lXCI6IFwie3tyZXBvcnRlZEJ5X3VzZXJuYW1lfX1cIixcbiAgICBcInJlcG9ydGVkQnlfYXZhdGFyXCI6IFwie3tyZXBvcnRlZEJ5X2F2YXRhcn19XCIsXG4gICAgXCJyZXBvcnRlZEJ5X3NldHRpbmdzX2Rpc2NvcmRJZFwiOiBcInt7cmVwb3J0ZWRCeV9zZXR0aW5nc19kaXNjb3JkSWR9fVwiLFxuICAgIFwicmVwb3J0ZWRCeV9zZXR0aW5nc190ZWxlZ3JhbUNoYXRJZFwiOiBcInt7cmVwb3J0ZWRCeV9zZXR0aW5nc190ZWxlZ3JhbUNoYXRJZH19XCJcbiAgfSxcbiAgXCJ7e2NvbW1lbnR9fVwiOiB7XG4gICAgXCJjb21tZW50X21lc3NhZ2VcIjogXCJ7e2NvbW1lbnRfbWVzc2FnZX19XCIsXG4gICAgXCJjb21tZW50ZWRCeV9lbWFpbFwiOiBcInt7Y29tbWVudGVkQnlfZW1haWx9fVwiLFxuICAgIFwiY29tbWVudGVkQnlfdXNlcm5hbWVcIjogXCJ7e2NvbW1lbnRlZEJ5X3VzZXJuYW1lfX1cIixcbiAgICBcImNvbW1lbnRlZEJ5X2F2YXRhclwiOiBcInt7Y29tbWVudGVkQnlfYXZhdGFyfX1cIixcbiAgICBcImNvbW1lbnRlZEJ5X3NldHRpbmdzX2Rpc2NvcmRJZFwiOiBcInt7Y29tbWVudGVkQnlfc2V0dGluZ3NfZGlzY29yZElkfX1cIixcbiAgICBcImNvbW1lbnRlZEJ5X3NldHRpbmdzX3RlbGVncmFtQ2hhdElkXCI6IFwie3tjb21tZW50ZWRCeV9zZXR0aW5nc190ZWxlZ3JhbUNoYXRJZH19XCJcbiAgfSxcbiAgXCJ7e2V4dHJhfX1cIjogW11cbn0i',
            },
          },
          webpush: {
            enabled: false,
            embedPoster: true,
            options: {},
          },
          gotify: {
            enabled: false,
            embedPoster: false,
            types: 0,
            options: {
              url: '',
              token: '',
              priority: 0,
              locale: 'en',
            },
          },
          apprise: {
            enabled: false,
            embedPoster: false,
            types: 0,
            options: {
              url: '',
              configKey: '',
              tag: '',
              locale: 'en',
            },
          },
          ntfy: {
            enabled: false,
            embedPoster: true,
            types: 0,
            options: {
              url: '',
              topic: '',
              tags: '',
              priority: 3,
              locale: 'en',
            },
          },
        },
      },
      jobs: {
        'plex-recently-added-scan': {
          schedule: '0 */5 * * * *',
        },
        'plex-full-scan': {
          schedule: '0 0 3 * * *',
        },
        'plex-watchlist-sync': {
          schedule: '0 */3 * * * *',
        },
        'external-request-list-sync': {
          schedule: '0 0 3 * * *',
        },
        'reader-delivery-kobo-sync': {
          schedule: '0 */15 * * * *',
        },
        'follow-sync': {
          schedule: '0 */30 * * * *',
        },
        'podcast-cleanup': {
          schedule: '0 20 * * * *',
        },
        'plex-refresh-token': {
          schedule: '0 0 5 * * *',
        },
        'radarr-scan': {
          schedule: '0 0 4 * * *',
        },
        'sonarr-scan': {
          schedule: '0 30 4 * * *',
        },
        'lidarr-scan': {
          schedule: '0 30 4 * * *',
        },
        'aurral-scan': {
          schedule: '0 30 4 * * *',
        },
        'droppedneedle-scan': {
          schedule: '0 30 4 * * *',
        },
        'readarr-scan': {
          schedule: '0 45 4 * * *',
        },
        'navidrome-scan': {
          schedule: '0 15 5 * * *',
        },
        'readarr-request-retry': {
          schedule: '0 */5 * * * *',
        },
        'mylar-scan': {
          schedule: '0 0 5 * * *',
        },
        'kapowarr-scan': {
          schedule: '0 15 5 * * *',
        },
        'backissue-scan': {
          schedule: '0 30 5 * * *',
        },
        'magazine-scan': {
          schedule: '0 30 5 * * *',
        },
        'adult-scan': {
          schedule: '0 45 5 * * *',
        },
        'availability-sync': {
          schedule: '0 0 5 * * *',
        },
        'download-sync': {
          schedule: '0 * * * * *',
        },
        'software-request-reconciliation': {
          schedule: '0 * * * * *',
        },
        'live-tv-sync': {
          schedule: '30 * * * * *',
        },
        'soulseek-sync': {
          schedule: '45 */2 * * * *',
        },
        'download-recovery': {
          schedule: '0 */5 * * * *',
          enabled: true,
        },
        'download-sync-reset': {
          schedule: '0 0 1 * * *',
        },
        'jellyfin-recently-added-scan': {
          schedule: '0 */5 * * * *',
        },
        'jellyfin-full-scan': {
          schedule: '0 0 3 * * *',
        },
        'plex-playback-analysis': { schedule: '0 * * * * *' },
        'movie-collection-queue': { schedule: '0 * * * * *' },
        'jellyfin-watch-ahead': {
          schedule: '*/30 * * * * *',
        },
        'image-cache-cleanup': {
          schedule: '0 0 5 * * *',
        },
        'release-calendar-history': {
          schedule: '0 0 4 * * *',
        },
        'process-blocklisted-tags': {
          schedule: '0 30 1 */7 * *',
        },
      },
      network: {
        csrfProtection: false,
        forceIpv4First: false,
        trustProxy: false,
        restrictAdministratorSignInToNetworks: false,
        administratorSignInAllowedNetworks: '',
        tls: {
          mode: 'disabled',
          httpsPort: 5056,
          hosts: 'localhost,127.0.0.1,::1',
          certificateFile: '',
          keyFile: '',
          caFile: '',
          redirectHttpToHttps: false,
          showProvidedCertificateNotice: true,
          showLoginTransportWarning: true,
          allowHttpAuth: true,
          httpAuthAcknowledged: true,
        },
        proxy: {
          enabled: false,
          hostname: '',
          port: 8080,
          useSsl: false,
          user: '',
          password: '',
          bypassFilter: '',
          bypassLocalAddresses: true,
        },
        dnsCache: {
          enabled: false,
          forceMinTtl: 0,
          forceMaxTtl: -1,
        },
        apiRequestTimeout: 10000,
      },
      lumenExperience: structuredClone(DEFAULT_LUMEN_EXPERIENCE_CONFIG),
      migrations: [],
    };
    // Persisted refreshes must be rebased on defaults rather than this
    // process's prior in-memory state. Otherwise keys explicitly removed by
    // another process are silently restored by lodash's deep merge.
    this.defaultData = structuredClone(this.data);
    if (initialSettings) {
      this.data = mergeSettings(this.data, initialSettings);
    }
  }

  private mergePersistedSettings(
    persisted: DeepPartial<AllSettings>
  ): AllSettings {
    const merged = mergeSettings(structuredClone(this.defaultData), persisted);
    if (process.env.API_KEY) merged.main.apiKey = process.env.API_KEY;
    return merged;
  }

  private async withPersistenceLock<Result>(
    callback: () => Promise<Result>
  ): Promise<Result> {
    if (!this.coordinateFileWrites) return callback();
    this.persistenceOperations += 1;
    try {
      return await withSettingsFileLock(this.settingsPath, callback);
    } finally {
      this.persistenceOperations -= 1;
    }
  }

  public refreshIfChangedSync(): void {
    if (
      !this.coordinateFileWrites ||
      !this.loadedFromDisk ||
      this.persistenceOperations > 0
    ) {
      return;
    }

    assertNoSymlinkDirectoryComponents(path.dirname(this.settingsPath), {
      label: 'Settings directory',
    });
    let descriptor: number;
    try {
      descriptor = fs.openSync(
        this.settingsPath,
        fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    try {
      const stat = fs.fstatSync(descriptor);
      if (!stat.isFile() || stat.nlink !== 1) {
        throw new Error('Settings path must be a regular file.');
      }
      assertSettingsFileSize(stat.size);
      const pathStamp = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}`;
      if (pathStamp === this.persistedFileStamp) return;
      const persisted = JSON.parse(
        fs.readFileSync(descriptor, { encoding: 'utf8' })
      ) as DeepPartial<AllSettings>;
      this.data = this.mergePersistedSettings(persisted);
      this.persistedFileStamp = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}`;
    } finally {
      fs.closeSync(descriptor);
    }
  }

  private async refreshFromPersistedSettings(): Promise<void> {
    if (!this.coordinateFileWrites) return;
    try {
      const persisted = JSON.parse(
        await readPrivateSettingsFile(this.settingsPath)
      ) as DeepPartial<AllSettings>;
      this.data = this.mergePersistedSettings(persisted);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  private async persistCurrentSnapshot(): Promise<void> {
    await this.writeSnapshot(JSON.stringify(this.data, undefined, ' '));
  }

  private async persistMutationSnapshot(): Promise<void> {
    if (this.coordinateFileWrites) {
      await this.persistCurrentSnapshot();
    } else {
      await this.save();
    }
  }

  get main(): MainSettings {
    return this.data.main;
  }

  set main(data: MainSettings) {
    this.data.main = mergeSettings(this.data.main, data);
  }

  get plex(): PlexSettings {
    return this.data.plex;
  }

  set plex(data: PlexSettings) {
    this.data.plex = mergeSettings(this.data.plex, data);
  }

  get jellyfin(): JellyfinSettings {
    return this.data.jellyfin;
  }

  set jellyfin(data: JellyfinSettings) {
    this.data.jellyfin = mergeSettings(this.data.jellyfin, data);
  }

  get oidc(): OidcSettings {
    return this.data.oidc;
  }

  set oidc(data: OidcSettings) {
    this.data.oidc = data;
  }

  get tautulli(): TautulliSettings {
    return this.data.tautulli;
  }

  set tautulli(data: TautulliSettings) {
    this.data.tautulli = mergeSettings(this.data.tautulli, data);
  }

  get metadataSettings(): MetadataSettings {
    return this.data.metadataSettings;
  }

  set metadataSettings(data: MetadataSettings) {
    this.data.metadataSettings = mergeSettings(
      this.data.metadataSettings,
      data
    );
  }

  get musicMetadataSettings(): MusicMetadataSettings {
    return this.data.musicMetadataSettings;
  }

  set musicMetadataSettings(data: MusicMetadataSettings) {
    this.data.musicMetadataSettings = mergeSettings(
      this.data.musicMetadataSettings,
      data
    );
  }

  public replaceSection<K extends keyof AllSettings>(
    section: K,
    value: AllSettings[K]
  ): void {
    this.data[section] = value;
  }

  public async persistSection<K extends keyof AllSettings>(
    section: K,
    update: AllSettings[K] | ((current: AllSettings[K]) => AllSettings[K])
  ): Promise<AllSettings[K]> {
    return this.settingsSaveLock.dispatch('settings', async () => {
      return this.withPersistenceLock(async () => {
        await this.refreshFromPersistedSettings();
        const previous = this.data[section];
        const candidate =
          typeof update === 'function'
            ? (update as (current: AllSettings[K]) => AllSettings[K])(previous)
            : update;
        this.data[section] = candidate;

        try {
          await this.persistMutationSnapshot();
          return candidate;
        } catch (error) {
          if (this.data[section] === candidate) {
            this.data[section] = previous;
          }
          throw error;
        }
      });
    });
  }

  public async persistChanges(
    update: (current: AllSettings) => Partial<AllSettings>
  ): Promise<AllSettings> {
    return this.settingsSaveLock.dispatch('settings', async () => {
      return this.withPersistenceLock(async () => {
        await this.refreshFromPersistedSettings();
        const previous = this.data;
        const candidate = { ...previous, ...update(previous) };
        this.data = candidate;

        try {
          await this.persistMutationSnapshot();
          return candidate;
        } catch (error) {
          if (this.data === candidate) {
            this.data = previous;
          }
          throw error;
        }
      });
    });
  }

  get radarr(): RadarrSettings[] {
    return this.data.radarr;
  }

  set radarr(data: RadarrSettings[]) {
    this.data.radarr = data;
  }

  get whisparr(): WhisparrSettings[] {
    return this.data.whisparr;
  }

  set whisparr(data: WhisparrSettings[]) {
    this.data.whisparr = data;
  }

  get lidarr(): LidarrSettings[] {
    return this.data.lidarr;
  }

  set lidarr(data: LidarrSettings[]) {
    this.data.lidarr = data;
  }

  get aurral(): AurralSettings[] {
    return this.data.aurral;
  }

  set aurral(data: AurralSettings[]) {
    this.data.aurral = data;
  }

  get droppedneedle(): DroppedNeedleSettings[] {
    return this.data.droppedneedle;
  }

  set droppedneedle(data: DroppedNeedleSettings[]) {
    this.data.droppedneedle = data;
  }

  get readarr(): ReadarrSettings[] {
    return this.data.readarr;
  }

  set readarr(data: ReadarrSettings[]) {
    this.data.readarr = data;
  }

  get podcastCleanup(): { itemIds: string[] } {
    const ids = this.data.podcastCleanup?.itemIds;
    return { itemIds: Array.isArray(ids) ? [...ids] : [] };
  }

  set podcastCleanup(data: { itemIds: string[] }) {
    this.data.podcastCleanup = { itemIds: [...new Set(data.itemIds)] };
  }

  get podcastFollowers(): PodcastFollowersSettings {
    const stored = this.data.podcastFollowers;
    const links: Record<string, string> = {};
    if (stored?.links && typeof stored.links === 'object') {
      for (const [userId, absUserId] of Object.entries(stored.links)) {
        if (typeof absUserId === 'string' && absUserId) {
          links[userId] = absUserId;
        }
      }
    }
    const pending = stored?.pendingDeletes;
    return {
      links,
      pendingDeletes: Array.isArray(pending)
        ? pending.filter((id): id is string => typeof id === 'string')
        : [],
    };
  }

  set podcastFollowers(data: PodcastFollowersSettings) {
    this.data.podcastFollowers = {
      links: { ...data.links },
      pendingDeletes: [...new Set(data.pendingDeletes)],
    };
  }

  get librarySources(): LibrarySource[] {
    return this.data.librarySources ?? [];
  }

  get audiobookshelf(): AudiobookshelfSettings | null {
    return this.data.audiobookshelf ?? null;
  }

  get navidrome(): NavidromeSettings | null {
    return this.data.navidrome ?? null;
  }

  get jellystat(): JellystatSettings | null {
    return this.data.jellystat ?? null;
  }

  set jellystat(data: JellystatSettings | null) {
    this.data.jellystat = data;
  }

  set navidrome(data: NavidromeSettings | null) {
    this.data.navidrome = data;
  }

  set audiobookshelf(data: AudiobookshelfSettings | null) {
    this.data.audiobookshelf = data;
  }

  get kavita(): KavitaSettings | null {
    return this.data.kavita ?? null;
  }

  set kavita(data: KavitaSettings | null) {
    this.data.kavita = data;
  }

  get sonarr(): SonarrSettings[] {
    return this.data.sonarr;
  }

  set sonarr(data: SonarrSettings[]) {
    this.data.sonarr = data;
  }

  get sportarr(): SportarrSettings[] {
    return this.data.sportarr;
  }

  set sportarr(data: SportarrSettings[]) {
    this.data.sportarr = data;
  }

  get mylar(): MylarSettings[] {
    return this.data.mylar;
  }

  set mylar(data: MylarSettings[]) {
    this.data.mylar = data;
  }

  get kapowarr(): KapowarrSettings[] {
    return this.data.kapowarr;
  }

  set kapowarr(data: KapowarrSettings[]) {
    this.data.kapowarr = data;
  }

  get backissue(): BackIssueSettings[] {
    return this.data.backissue;
  }

  set backissue(data: BackIssueSettings[]) {
    this.data.backissue = data;
  }

  get lazylibrarian(): LazyLibrarianSettings[] {
    return this.data.lazylibrarian;
  }

  set lazylibrarian(data: LazyLibrarianSettings[]) {
    this.data.lazylibrarian = data;
  }

  get discoveryIntegrations(): DiscoveryIntegrationsSettings {
    return this.data.discoveryIntegrations ?? defaultDiscoveryIntegrations();
  }

  get softwareAcquisition(): SoftwareAcquisitionSettings {
    return this.data.softwareAcquisition;
  }

  set softwareAcquisition(data: SoftwareAcquisitionSettings) {
    this.data.softwareAcquisition = mergeSettings(
      this.data.softwareAcquisition,
      data
    );
  }

  get readerDelivery(): ReaderDeliverySettings {
    return this.data.readerDelivery;
  }

  set readerDelivery(data: ReaderDeliverySettings) {
    this.data.readerDelivery = mergeSettings(this.data.readerDelivery, data);
  }

  get prowlarr(): ProwlarrSettings {
    return this.data.prowlarr;
  }

  set prowlarr(data: ProwlarrSettings) {
    this.data.prowlarr = mergeSettings(this.data.prowlarr, data);
  }

  get liveDownloads(): LiveDownloadSettings {
    return this.data.liveDownloads;
  }

  set liveDownloads(data: LiveDownloadSettings) {
    this.data.liveDownloads = data;
  }

  get tunerr(): TunerrSettings {
    return this.data.tunerr;
  }

  set tunerr(data: TunerrSettings) {
    this.data.tunerr = data;
  }

  get slskdn(): SlskdnSettings {
    return this.data.slskdn;
  }

  get movies3d(): Movies3dSettings {
    return this.data.movies3d ?? defaultMovies3dSettings();
  }

  set movies3d(data: Movies3dSettings) {
    this.data.movies3d = data;
  }

  set slskdn(data: SlskdnSettings) {
    this.data.slskdn = data;
  }

  get readmeabook(): ReadMeABookSettings {
    return this.data.readmeabook;
  }

  set readmeabook(data: ReadMeABookSettings) {
    this.data.readmeabook = data;
  }

  get swipe(): SwipeSettings {
    return this.data.swipe;
  }

  set swipe(data: SwipeSettings) {
    this.data.swipe = data;
  }

  get recognition(): RecognitionSettings {
    return this.data.recognition ?? defaultRecognitionSettings();
  }

  set recognition(data: RecognitionSettings) {
    this.data.recognition = data;
  }

  get public(): PublicSettings {
    return this.data.public;
  }

  set public(data: PublicSettings) {
    this.data.public = mergeSettings(this.data.public, data);
  }

  get lumenExperience(): LumenExperienceConfig {
    return this.data.lumenExperience;
  }

  set lumenExperience(data: LumenExperienceConfig) {
    this.data.lumenExperience = data;
  }

  get fullPublicSettings(): FullPublicSettings {
    return {
      ...this.data.public,
      applicationTitle: this.data.main.applicationTitle,
      applicationUrl: this.data.main.applicationUrl,
      defaultInterfaceTheme:
        this.data.main.defaultInterfaceTheme ?? 'seerrOrig',
      hideAvailable: this.data.main.hideAvailable,
      lockLumenForNonAdmins:
        this.data.main.defaultFrontend === 'lumen' &&
        this.data.main.lockLumenForNonAdmins === true,
      hideBlocklisted: this.data.main.hideBlocklisted,
      hideRequested: this.data.main.hideRequested,
      otherUsersAvailability: this.data.main.otherUsersAvailability,
      enable4k: this.data.main.enable4k !== false,
      localLogin: this.data.main.localLogin,
      mediaServerLogin: this.data.main.mediaServerLogin,
      plexLoginWithOtherMediaServer:
        this.data.main.plexLoginWithOtherMediaServer === true,
      jellyfinQuickConnectOnly: this.data.main.jellyfinQuickConnectOnly,
      jellyfinExternalHost: this.data.jellyfin.externalHostname,
      jellyfinForgotPasswordUrl: this.data.jellyfin.jellyfinForgotPasswordUrl,
      movie4kEnabled: this.data.radarr.some(
        (radarr) =>
          this.data.main.enable4k !== false && radarr.is4k && radarr.isDefault
      ),
      series4kEnabled: this.data.sonarr.some(
        (sonarr) =>
          this.data.main.enable4k !== false && sonarr.is4k && sonarr.isDefault
      ),
      musicEnabled:
        this.data.lidarr.length > 0 ||
        this.data.aurral.length > 0 ||
        this.data.droppedneedle.length > 0,
      trackRequestsEnabled:
        Boolean(
          this.data.slskdn.enabled &&
          this.data.slskdn.hostname &&
          this.data.slskdn.apiKey
        ) ||
        this.data.aurral.length > 0 ||
        this.data.droppedneedle.length > 0,
      movie3dEnabled: Boolean(
        this.data.movies3d?.enabled &&
        this.data.movies3d.hostname &&
        this.data.movies3d.apiKey
      ),
      booksEnabled: this.data.readarr.length > 0,
      ebookServiceEnabled: this.data.readarr.some((service) =>
        readarrServiceSupportsFormat(service, 'ebook')
      ),
      audiobookServiceEnabled: this.data.readarr.some((service) =>
        readarrServiceSupportsFormat(service, 'audiobook')
      ),
      readmeabookEnabled: this.data.readmeabook.enabled,
      comicsEnabled:
        this.data.mylar.length > 0 ||
        this.data.kapowarr.length > 0 ||
        this.data.backissue.length > 0,
      magazinesEnabled: this.data.lazylibrarian.length > 0,
      adultEnabled: this.data.whisparr.length > 0,
      sportsEnabled: this.data.sportarr.length > 0,
      softwareEnabled: Boolean(
        this.data.softwareAcquisition.questarr.hostname &&
        this.data.softwareAcquisition.questarr.apiKey
      ),
      romarrEnabled: Boolean(
        this.data.softwareAcquisition.romarr.hostname &&
        this.data.softwareAcquisition.romarr.apiKey
      ),
      swipeEnabled: this.data.swipe.enabled !== false,
      requestDownloadTypes: getRequestDownloadTypes(this.data),
      enabledMediaCategories: {
        ...DEFAULT_ENABLED_MEDIA_CATEGORIES,
        ...this.data.main.enabledMediaCategories,
      },
      defaultEnabledMediaCategories: {
        ...DEFAULT_USER_ENABLED_MEDIA_CATEGORIES,
        ...this.data.main.defaultEnabledMediaCategories,
      },
      ageGate: {
        ...DEFAULT_AGE_GATE_SETTINGS,
        ...this.data.main.ageGate,
      },
      discoverRegion: this.data.main.discoverRegion,
      streamingRegion: this.data.main.streamingRegion,
      originalLanguage: this.data.main.originalLanguage,
      mediaServerType: this.main.mediaServerType,
      partialRequestsEnabled: this.data.main.partialRequestsEnabled,
      tvSeasonWatchGateEnabled: this.data.main.tvSeasonWatchGateEnabled,
      personMovieBulkRequestsEnabled:
        this.data.main.personMovieBulkRequestsEnabled,
      enableSpecialEpisodes: this.data.main.enableSpecialEpisodes,
      trackEpisodeAvailability: this.data.main.trackEpisodeAvailability,
      cacheImages: this.data.main.cacheImages,
      vapidPublic: this.vapidPublic,
      enablePushRegistration: this.data.notifications.agents.webpush.enabled,
      locale: this.data.main.locale,
      emailEnabled: this.data.notifications.agents.email.enabled,
      userEmailRequired:
        this.data.notifications.agents.email.options.userEmailRequired,
      newPlexLogin: this.data.main.newPlexLogin,
      youtubeUrl: this.data.main.youtubeUrl,
      versionCheck: this.data.main.versionCheck,
      plexClientIdentifier: this.data.clientId,
      openIdProviders: this.data.main.oidcLogin
        ? this.data.oidc.providers.map((p) => ({
            slug: p.slug,
            name: p.name,
            logo: p.logo,
          }))
        : [],
    };
  }

  get notifications(): NotificationSettings {
    return this.data.notifications;
  }

  set notifications(data: NotificationSettings) {
    this.data.notifications = mergeSettings(this.data.notifications, data);
  }

  get jobs(): Record<JobId, JobSettings> {
    return this.data.jobs;
  }

  set jobs(data: Record<JobId, JobSettings>) {
    this.data.jobs = mergeSettings(this.data.jobs, data);
  }

  get network(): NetworkSettings {
    return this.data.network;
  }

  set network(data: NetworkSettings) {
    this.data.network = mergeSettings(this.data.network, data);
  }

  get migrations(): string[] {
    return this.data.migrations;
  }

  set migrations(data: string[]) {
    this.data.migrations = data;
  }

  get clientId(): string {
    return this.data.clientId;
  }

  get sessionSecret(): string {
    return this.data.sessionSecret!;
  }

  get podcastProxySecret(): string {
    return this.data.podcastProxySecret ?? '';
  }

  get vapidPublic(): string {
    return this.data.vapidPublic;
  }

  get vapidPrivate(): string {
    return this.data.vapidPrivate;
  }

  public async regenerateApiKey(): Promise<MainSettings> {
    return this.persistSection('main', (current) => ({
      ...current,
      apiKey: this.generateApiKey(),
    }));
  }

  private generateApiKey(): string {
    if (process.env.API_KEY) {
      return process.env.API_KEY;
    } else {
      return Buffer.from(`${Date.now()}${randomUUID()}`).toString('base64');
    }
  }

  /**
   * Settings Load
   *
   * This will load settings from file unless an optional argument of the object structure
   * is passed in.
   * @param overrideSettings If passed in, will override all existing settings with these
   * @param raw If true, will load the settings without running migrations or generating missing
   * values
   */
  public async load(
    overrideSettings?: DeepPartial<AllSettings>,
    raw?: false
  ): Promise<Settings>;
  public async load(
    overrideSettings: AllSettings | undefined,
    raw: true
  ): Promise<Settings>;
  public async load(
    overrideSettings?: DeepPartial<AllSettings>,
    raw = false
  ): Promise<Settings> {
    if (overrideSettings) {
      if (raw) {
        this.data = overrideSettings as AllSettings;
      } else {
        this.data = mergeSettings(this.data, overrideSettings);
      }
      return this;
    }

    return this.settingsSaveLock.dispatch('settings', () =>
      this.withPersistenceLock(async () => {
        let data;
        try {
          data = await readPrivateSettingsFile(this.settingsPath);
        } catch (e) {
          if (e.code === 'ENOENT') {
            if (!raw)
              this.data = await runMigrations(this.data, this.settingsPath);
            await this.persistCurrentSnapshot();
          } else {
            throw e;
          }
        }

        if (data === '') {
          throw new Error(
            'Settings file is empty; SeerrNG will not overwrite it. Restore it from a backup or delete it to run setup again.'
          );
        }

        let change = false;
        if (data && !raw) {
          const parsedJson = JSON.parse(data);
          const migratedData = await runMigrations(
            parsedJson,
            this.settingsPath
          );
          const merged = mergeSettings(this.data, migratedData);

          if (JSON.stringify(merged) !== JSON.stringify(migratedData)) {
            change = true;
          }

          this.data = merged;
        } else if (data) {
          this.data = JSON.parse(data);
        }

        // generate keys and ids if it's missing
        if (!this.data.main.apiKey) {
          this.data.main.apiKey = this.generateApiKey();
          change = true;
        } else if (process.env.API_KEY) {
          if (this.main.apiKey != process.env.API_KEY) {
            this.main.apiKey = process.env.API_KEY;
          }
        }
        if (!this.data.clientId) {
          this.data.clientId = randomUUID();
          change = true;
        }
        if (!this.data.sessionSecret) {
          this.data.sessionSecret = randomBytes(32).toString('hex');
          change = true;
        }
        if (!this.data.podcastProxySecret) {
          this.data.podcastProxySecret = randomBytes(32).toString('hex');
          change = true;
        }
        if (!this.data.vapidPublic || !this.data.vapidPrivate) {
          const vapidKeys = webpush.generateVAPIDKeys();
          this.data.vapidPrivate = vapidKeys.privateKey;
          this.data.vapidPublic = vapidKeys.publicKey;
          change = true;
        }
        if (change) {
          await this.persistCurrentSnapshot();
        }

        this.loadedFromDisk = true;
        this.persistedFileStamp = undefined;
        return this;
      })
    );
  }

  public async save(): Promise<void> {
    // Capture the caller's completed mutation now. Serializing inside the
    // queued callback lets a later request's in-memory changes leak into this
    // save before its disk turn begins.
    const snapshot = JSON.stringify(this.data, undefined, ' ');
    const savePromise = this.saveLock.then(async () => {
      await this.withPersistenceLock(() => this.writeSnapshot(snapshot));
    });

    this.saveLock = savePromise.catch(() => {
      // Keep the chain alive so future saves aren't blocked by past failures
    });

    return savePromise;
  }

  protected async writeSnapshot(snapshot: string): Promise<void> {
    await writePrivateSettingsFile(this.settingsPath, snapshot);
  }

  public reset() {
    this.data = {
      clientId: randomUUID(),
      sessionSecret: '',
      vapidPrivate: '',
      vapidPublic: '',
      main: {
        apiKey: '',
        downloadPathMappings: [],
        applicationTitle: 'Seerr',
        applicationUrl: '',
        defaultFrontend: 'lumen',
        defaultInterfaceTheme: 'seerrOrig',
        enforceDefaultFrontend: false,
        lockLumenForNonAdmins: false,
        lumenPublicUrl: '',
        cacheImages: false,
        includeAdult: false,
        ageGate: { ...DEFAULT_AGE_GATE_SETTINGS },
        defaultPermissions: Permission.REQUEST,
        defaultQuotas: {
          movie: {},
          tv: {},
          music: {},
          book: {},
          comic: {},
          magazine: {},
          adult: {},
          software: {},
        },
        enabledMediaCategories: { ...DEFAULT_ENABLED_MEDIA_CATEGORIES },
        defaultEnabledMediaCategories: {
          ...DEFAULT_USER_ENABLED_MEDIA_CATEGORIES,
        },
        hideAvailable: false,
        hideBlocklisted: false,
        hideRequested: false,
        otherUsersAvailability: OtherUserAvailabilityMode.SHOW,
        enable4k: true,
        localLogin: true,
        mediaServerLogin: true,
        plexLoginWithOtherMediaServer: false,
        jellyfinQuickConnectOnly: false,
        oidcLogin: false,
        newPlexLogin: true,
        discoverRegion: '',
        streamingRegion: '',
        streamingRequestPolicy: { ...DEFAULT_STREAMING_REQUEST_POLICY },
        originalLanguage: '',
        blocklistRegion: '',
        blocklistLanguage: '',
        blocklistedTags: '',
        blocklistedGenresMovie: '',
        blocklistedGenresTv: '',
        blocklistedTagsLimit: 50,
        mediaServerType: MediaServerType.NOT_CONFIGURED,
        partialRequestsEnabled: true,
        tvSeasonWatchGateEnabled: false,
        personMovieBulkRequestsEnabled: false,
        enableSpecialEpisodes: false,
        trackEpisodeAvailability: false,
        locale: 'en',
        youtubeUrl: '',
        versionCheck: true,
      },
      plex: {
        name: '',
        ip: '',
        port: 32400,
        useSsl: false,
        libraries: [],
      },
      jellyfin: {
        name: '',
        ip: '',
        port: 8096,
        useSsl: false,
        urlBase: '',
        externalHostname: '',
        jellyfinForgotPasswordUrl: '',
        libraries: [],
        serverId: '',
        apiKey: '',
        bridgeLoginEnabled: false,
        bridgeLoginGeneration: 0,
      },
      oidc: {
        providers: [],
      },
      tautulli: {},
      metadataSettings: {
        hardcoverToken: '',
        bookCatalogProvider: 'openlibrary',
        tv: MetadataProviderType.TMDB,
        anime: MetadataProviderType.TMDB,
      },
      musicMetadataSettings: structuredClone(DEFAULT_MUSIC_METADATA_SETTINGS),
      radarr: [],
      whisparr: [],
      sonarr: [],
      sportarr: [],
      lidarr: [],
      aurral: [],
      droppedneedle: [],
      readarr: [],
      audiobookshelf: null,
      librarySources: [],
      navidrome: null,
      jellystat: null,
      kavita: null,
      mylar: [],
      kapowarr: [],
      backissue: [],
      lazylibrarian: [],
      discoveryIntegrations: defaultDiscoveryIntegrations(),
      softwareAcquisition: {
        romarr: {
          hostname: '',
          port: 6868,
          useSsl: false,
          baseUrl: '',
          apiKey: '',
        },
        questarr: {
          hostname: '',
          port: 3000,
          useSsl: false,
          baseUrl: '',
          apiKey: '',
        },
        emulationCatalogProvider: 'questarr',
        steamApiKey: '',
        emulationSystemGroups: {},
        emulationPlatformMappings: {},
      },
      readerDelivery: defaultReaderDeliverySettings(),
      prowlarr: {
        hostname: '',
        port: 9696,
        useSsl: false,
        baseUrl: '',
        apiKey: '',
        categoryMappings: defaultProwlarrCategoryMappings(),
        indexerIdsByCategory: {},
        searchLimitPerUserPerMinute: 12,
        searchLimitByIndexer: {},
        showIndexerDetails: false,
      },
      liveDownloads: defaultLiveDownloadSettings(),
      tunerr: defaultTunerrSettings(),
      slskdn: defaultSlskdnSettings(),
      movies3d: defaultMovies3dSettings(),
      readmeabook: defaultReadMeABookSettings(),
      swipe: defaultSwipeSettings(),
      recognition: defaultRecognitionSettings(),
      public: {
        initialized: false,
      },
      notifications: {
        agents: {
          email: {
            enabled: false,
            embedPoster: true,
            options: {
              userEmailRequired: false,
              emailFrom: '',
              smtpHost: '',
              smtpPort: 587,
              secure: false,
              ignoreTls: false,
              requireTls: false,
              allowSelfSigned: false,
              senderName: 'Seerr',
              usePublicLogo: false,
            },
          },
          discord: {
            enabled: false,
            embedPoster: true,
            types: 0,
            options: {
              webhookUrl: '',
              webhookRoleId: '',
              enableMentions: true,
              locale: 'en',
              useUserLocale: true,
            },
          },
          slack: {
            enabled: false,
            embedPoster: true,
            types: 0,
            options: {
              webhookUrl: '',
              locale: 'en',
              requestActionsEnabled: false,
              workspaceId: '',
              signingSecret: '',
              requestManagerMappings: '',
            },
          },
          telegram: {
            enabled: false,
            embedPoster: true,
            types: 0,
            options: {
              botAPI: '',
              chatId: '',
              messageThreadId: '',
              sendSilently: false,
            },
          },
          pushbullet: {
            enabled: false,
            embedPoster: false,
            types: 0,
            options: {
              accessToken: '',
            },
          },
          pushover: {
            enabled: false,
            embedPoster: true,
            types: 0,
            options: {
              accessToken: '',
              userToken: '',
              sound: '',
            },
          },
          webhook: {
            enabled: false,
            embedPoster: true,
            types: 0,
            options: {
              webhookUrl: '',
              jsonPayload:
                'IntcbiAgXCJub3RpZmljYXRpb25fdHlwZVwiOiBcInt7bm90aWZpY2F0aW9uX3R5cGV9fVwiLFxuICBcImV2ZW50XCI6IFwie3tldmVudH19XCIsXG4gIFwic3ViamVjdFwiOiBcInt7c3ViamVjdH19XCIsXG4gIFwibWVzc2FnZVwiOiBcInt7bWVzc2FnZX19XCIsXG4gIFwiaW1hZ2VcIjogXCJ7e2ltYWdlfX1cIixcbiAgXCJ7e21lZGlhfX1cIjoge1xuICAgIFwibWVkaWFfdHlwZVwiOiBcInt7bWVkaWFfdHlwZX19XCIsXG4gICAgXCJ0bWRiSWRcIjogXCJ7e21lZGlhX3RtZGJpZH19XCIsXG4gICAgXCJ0dmRiSWRcIjogXCJ7e21lZGlhX3R2ZGJpZH19XCIsXG4gICAgXCJzdGF0dXNcIjogXCJ7e21lZGlhX3N0YXR1c319XCIsXG4gICAgXCJzdGF0dXM0a1wiOiBcInt7bWVkaWFfc3RhdHVzNGt9fVwiXG4gIH0sXG4gIFwie3tyZXF1ZXN0fX1cIjoge1xuICAgIFwicmVxdWVzdF9pZFwiOiBcInt7cmVxdWVzdF9pZH19XCIsXG4gICAgXCJyZXF1ZXN0ZWRCeV9lbWFpbFwiOiBcInt7cmVxdWVzdGVkQnlfZW1haWx9fVwiLFxuICAgIFwicmVxdWVzdGVkQnlfdXNlcm5hbWVcIjogXCJ7e3JlcXVlc3RlZEJ5X3VzZXJuYW1lfX1cIixcbiAgICBcInJlcXVlc3RlZEJ5X2F2YXRhclwiOiBcInt7cmVxdWVzdGVkQnlfYXZhdGFyfX1cIixcbiAgICBcInJlcXVlc3RlZEJ5X3NldHRpbmdzX2Rpc2NvcmRJZFwiOiBcInt7cmVxdWVzdGVkQnlfc2V0dGluZ3NfZGlzY29yZElkfX1cIixcbiAgICBcInJlcXVlc3RlZEJ5X3NldHRpbmdzX3RlbGVncmFtQ2hhdElkXCI6IFwie3tyZXF1ZXN0ZWRCeV9zZXR0aW5nc190ZWxlZ3JhbUNoYXRJZH19XCJcbiAgfSxcbiAgXCJ7e2lzc3VlfX1cIjoge1xuICAgIFwiaXNzdWVfaWRcIjogXCJ7e2lzc3VlX2lkfX1cIixcbiAgICBcImlzc3VlX3R5cGVcIjogXCJ7e2lzc3VlX3R5cGV9fVwiLFxuICAgIFwiaXNzdWVfc3RhdHVzXCI6IFwie3tpc3N1ZV9zdGF0dXN9fVwiLFxuICAgIFwicmVwb3J0ZWRCeV9lbWFpbFwiOiBcInt7cmVwb3J0ZWRCeV9lbWFpbH19XCIsXG4gICAgXCJyZXBvcnRlZEJ5X3VzZXJuYW1lXCI6IFwie3tyZXBvcnRlZEJ5X3VzZXJuYW1lfX1cIixcbiAgICBcInJlcG9ydGVkQnlfYXZhdGFyXCI6IFwie3tyZXBvcnRlZEJ5X2F2YXRhcn19XCIsXG4gICAgXCJyZXBvcnRlZEJ5X3NldHRpbmdzX2Rpc2NvcmRJZFwiOiBcInt7cmVwb3J0ZWRCeV9zZXR0aW5nc19kaXNjb3JkSWR9fVwiLFxuICAgIFwicmVwb3J0ZWRCeV9zZXR0aW5nc190ZWxlZ3JhbUNoYXRJZFwiOiBcInt7cmVwb3J0ZWRCeV9zZXR0aW5nc190ZWxlZ3JhbUNoYXRJZH19XCJcbiAgfSxcbiAgXCJ7e2NvbW1lbnR9fVwiOiB7XG4gICAgXCJjb21tZW50X21lc3NhZ2VcIjogXCJ7e2NvbW1lbnRfbWVzc2FnZX19XCIsXG4gICAgXCJjb21tZW50ZWRCeV9lbWFpbFwiOiBcInt7Y29tbWVudGVkQnlfZW1haWx9fVwiLFxuICAgIFwiY29tbWVudGVkQnlfdXNlcm5hbWVcIjogXCJ7e2NvbW1lbnRlZEJ5X3VzZXJuYW1lfX1cIixcbiAgICBcImNvbW1lbnRlZEJ5X2F2YXRhclwiOiBcInt7Y29tbWVudGVkQnlfYXZhdGFyfX1cIixcbiAgICBcImNvbW1lbnRlZEJ5X3NldHRpbmdzX2Rpc2NvcmRJZFwiOiBcInt7Y29tbWVudGVkQnlfc2V0dGluZ3NfZGlzY29yZElkfX1cIixcbiAgICBcImNvbW1lbnRlZEJ5X3NldHRpbmdzX3RlbGVncmFtQ2hhdElkXCI6IFwie3tjb21tZW50ZWRCeV9zZXR0aW5nc190ZWxlZ3JhbUNoYXRJZH19XCJcbiAgfSxcbiAgXCJ7e2V4dHJhfX1cIjogW11cbn0i',
            },
          },
          webpush: {
            enabled: false,
            embedPoster: true,
            options: {},
          },
          gotify: {
            enabled: false,
            embedPoster: false,
            types: 0,
            options: {
              url: '',
              token: '',
              priority: 0,
              locale: 'en',
            },
          },
          apprise: {
            enabled: false,
            embedPoster: false,
            types: 0,
            options: {
              url: '',
              configKey: '',
              tag: '',
              locale: 'en',
            },
          },
          ntfy: {
            enabled: false,
            embedPoster: true,
            types: 0,
            options: {
              url: '',
              topic: '',
              priority: 3,
              locale: 'en',
            },
          },
        },
      },
      jobs: {
        'plex-recently-added-scan': {
          schedule: '0 */5 * * * *',
        },
        'plex-full-scan': {
          schedule: '0 0 3 * * *',
        },
        'plex-watchlist-sync': {
          schedule: '0 */3 * * * *',
        },
        'external-request-list-sync': {
          schedule: '0 0 3 * * *',
        },
        'reader-delivery-kobo-sync': {
          schedule: '0 */15 * * * *',
        },
        'follow-sync': {
          schedule: '0 */30 * * * *',
        },
        'podcast-cleanup': {
          schedule: '0 20 * * * *',
        },
        'plex-refresh-token': {
          schedule: '0 0 5 * * *',
        },
        'radarr-scan': {
          schedule: '0 0 4 * * *',
        },
        'sonarr-scan': {
          schedule: '0 30 4 * * *',
        },
        'lidarr-scan': {
          schedule: '0 30 4 * * *',
        },
        'aurral-scan': {
          schedule: '0 30 4 * * *',
        },
        'droppedneedle-scan': {
          schedule: '0 30 4 * * *',
        },
        'readarr-scan': {
          schedule: '0 45 4 * * *',
        },
        'navidrome-scan': {
          schedule: '0 15 5 * * *',
        },
        'readarr-request-retry': {
          schedule: '0 */5 * * * *',
        },
        'mylar-scan': {
          schedule: '0 0 5 * * *',
        },
        'kapowarr-scan': {
          schedule: '0 15 5 * * *',
        },
        'backissue-scan': {
          schedule: '0 30 5 * * *',
        },
        'magazine-scan': {
          schedule: '0 30 5 * * *',
        },
        'adult-scan': {
          schedule: '0 45 5 * * *',
        },
        'availability-sync': {
          schedule: '0 0 5 * * *',
        },
        'download-sync': {
          schedule: '0 * * * * *',
        },
        'software-request-reconciliation': {
          schedule: '0 * * * * *',
        },
        'live-tv-sync': {
          schedule: '30 * * * * *',
        },
        'soulseek-sync': {
          schedule: '45 */2 * * * *',
        },
        'download-recovery': {
          schedule: '0 */5 * * * *',
          enabled: true,
        },
        'download-sync-reset': {
          schedule: '0 0 1 * * *',
        },
        'jellyfin-recently-added-scan': {
          schedule: '0 */5 * * * *',
        },
        'jellyfin-full-scan': {
          schedule: '0 0 3 * * *',
        },
        'plex-playback-analysis': { schedule: '0 * * * * *' },
        'movie-collection-queue': { schedule: '0 * * * * *' },
        'jellyfin-watch-ahead': {
          schedule: '*/30 * * * * *',
        },
        'image-cache-cleanup': {
          schedule: '0 0 5 * * *',
        },
        'release-calendar-history': {
          schedule: '0 0 4 * * *',
        },
        'process-blocklisted-tags': {
          schedule: '0 30 1 */7 * *',
        },
      },
      network: {
        csrfProtection: false,
        forceIpv4First: false,
        trustProxy: false,
        restrictAdministratorSignInToNetworks: false,
        administratorSignInAllowedNetworks: '',
        tls: {
          mode: 'disabled',
          httpsPort: 5056,
          hosts: 'localhost,127.0.0.1,::1',
          certificateFile: '',
          keyFile: '',
          caFile: '',
          redirectHttpToHttps: false,
          showProvidedCertificateNotice: true,
          showLoginTransportWarning: true,
          allowHttpAuth: true,
          httpAuthAcknowledged: true,
        },
        proxy: {
          enabled: false,
          hostname: '',
          port: 8080,
          useSsl: false,
          user: '',
          password: '',
          bypassFilter: '',
          bypassLocalAddresses: true,
        },
        dnsCache: {
          enabled: false,
          forceMinTtl: 0,
          forceMaxTtl: -1,
        },
        apiRequestTimeout: 10000,
      },
      lumenExperience: structuredClone(DEFAULT_LUMEN_EXPERIENCE_CONFIG),
      migrations: [],
    };
  }
}

let settings: Settings | undefined;

// getSettings() runs many times per request (once per loaded media row, for
// one). Checking the file each time is several synchronous filesystem calls
// that hold up every other request, so changes made by another process are
// picked up at most a second later instead. Tests keep the immediate check.
const SETTINGS_REFRESH_INTERVAL_MS = 1_000;
let settingsCheckedAt = 0;

export const getSettings = (initialSettings?: AllSettings): Settings => {
  if (!settings) {
    settings = new Settings(initialSettings);
  }

  const now = Date.now();
  if (
    process.env.NODE_ENV === 'test' ||
    now - settingsCheckedAt >= SETTINGS_REFRESH_INTERVAL_MS ||
    now < settingsCheckedAt
  ) {
    settings.refreshIfChangedSync();
    // only after a successful check: a failing one is retried on every call
    settingsCheckedAt = now;
  }

  return settings;
};

export default Settings;
