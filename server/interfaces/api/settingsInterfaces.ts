import type { AgeGateSettings } from '@server/constants/ageGate';
import type { OtherUserAvailabilityMode } from '@server/constants/availability';
import type { EnabledMediaCategories } from '@server/constants/mediaCategories';
import type { PublicOidcProvider } from '@server/lib/settings';
import type { DnsEntries, DnsStats } from 'dns-caching';
import type { PaginatedResponse } from './common';

export type LogMessage = {
  timestamp: string;
  level: string;
  label?: string;
  message: string;
  data?: Record<string, unknown>;
};

export interface LogsResultsResponse extends PaginatedResponse {
  results: LogMessage[];
}

export interface SettingsAboutResponse {
  version: string;
  totalRequests: number;
  totalMediaItems: number;
  tz?: string;
  appDataPath: string;
}

export interface PublicSettingsResponse {
  jellyfinHost?: string;
  jellyfinExternalHost?: string;
  jellyfinServerName?: string;
  jellyfinForgotPasswordUrl?: string;
  initialized: boolean;
  applicationTitle: string;
  applicationUrl: string;
  defaultInterfaceTheme?: 'seerrOrig' | 'seerrNGJ' | 'persiusNG';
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
  trackRequestsEnabled?: boolean;
  movie3dEnabled?: boolean;
  booksEnabled: boolean;
  ebookServiceEnabled: boolean;
  audiobookServiceEnabled: boolean;
  readmeabookEnabled?: boolean;
  comicsEnabled: boolean;
  magazinesEnabled: boolean;
  adultEnabled: boolean;
  sportsEnabled: boolean;
  softwareEnabled: boolean;
  romarrEnabled?: boolean;
  swipeEnabled?: boolean;
  /** request types whose finished files can be downloaded from this server */
  requestDownloadTypes?: string[];
  enabledMediaCategories?: EnabledMediaCategories;
  defaultEnabledMediaCategories?: EnabledMediaCategories;
  ageGate?: AgeGateSettings;
  discoverRegion: string;
  streamingRegion: string;
  originalLanguage: string;
  mediaServerType: number;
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
  newPlexLogin: boolean;
  youtubeUrl: string;
  versionCheck: boolean;
  plexClientIdentifier: string;
  openIdProviders: PublicOidcProvider[];
}

export interface CacheItem {
  id: string;
  name: string;
  stats: {
    hits: number;
    misses: number;
    keys: number;
    ksize: number;
    vsize: number;
  };
}

export interface CacheResponse {
  apiCaches: CacheItem[];
  imageCache: Record<'tmdb' | 'avatar', { size: number; imageCount: number }>;
  dnsCache: {
    stats: DnsStats | undefined;
    entries: DnsEntries | undefined;
  };
}

export interface StatusResponse {
  version: string;
  commitTag: string;
  updateAvailable?: boolean;
  updateCheckSucceeded?: boolean;
  commitsBehind?: number;
  restartRequired: boolean;
}

export interface TlsStatusResponse {
  mode: 'disabled' | 'self-signed' | 'provided';
  httpPort: number;
  httpsPort: number | null;
  httpAuthAllowed: boolean;
  redirectsHttpToHttps: boolean;
  hosts: string[];
  fingerprint?: string;
  caDownloadAvailable: boolean;
  configuredMode: 'disabled' | 'self-signed' | 'provided';
  configuredHttpsPort: number | null;
  configuredHttpAuthAllowed: boolean;
  configuredRedirectsHttpToHttps: boolean;
  showProvidedCertificateNotice?: boolean;
  showLoginTransportWarning?: boolean;
  environmentOverrides: string[];
  pendingRestart: boolean;
  setupRequired: boolean;
}

export interface TunerrSportarrIntegrationStatus {
  tunerr: {
    configured: boolean;
    sportsAutomation: 'unavailable' | 'disabled' | 'enabled';
    eventCount?: number;
    matchedEventCount?: number;
  };
  sportarr: {
    configured: boolean;
    reachable: boolean | null;
    name?: string;
    feeds: {
      linked: boolean;
      source?: {
        id: number;
        name: string;
        active: boolean;
        channelCount: number;
        hasError: boolean;
      };
      guide?: {
        id: number;
        name: string;
        active: boolean;
        programCount: number;
        linkedToSource: boolean;
        hasError: boolean;
      };
    };
  };
}
