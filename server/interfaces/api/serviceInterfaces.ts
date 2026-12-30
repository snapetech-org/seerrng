import type { QualityProfile, RootFolder, Tag } from '@server/api/servarr/base';
import type {
  LanguageProfile,
  SonarrMetadataLanguage,
} from '@server/api/servarr/sonarr';
import type { BookshelfProvider } from '@server/utils/bookshelfProvider';
import type {
  RequestDestinationDefaultKey,
  RequestDestinationDefaultServiceType,
} from '@server/interfaces/api/userSettingsInterfaces';

export interface ServiceCommonServer {
  id: number;
  name: string;
  is4k: boolean;
  isAlt?: boolean;
  isDefault: boolean;
  backendType?: 'lidarr' | 'aurral' | 'droppedneedle';
  activeProfileId?: number;
  musicQuality?: 'mp3' | 'flac';
  activeMetadataProfileId?: number;
  activeDirectory?: string;
  activeLanguageProfileId?: number;
  activeAnimeProfileId?: number;
  activeAnimeDirectory?: string;
  activeAnimeLanguageProfileId?: number;
  activeTags?: number[];
  activeAnimeTags?: number[];
  tagRequests?: boolean;
  requestButtonLabel?: string;
  requestButtonAnimeOnly?: boolean;
  backend?: 'readarr' | 'bindery' | 'bookorbit' | 'lazylibrarian';
  serviceType?: 'ebook' | 'audiobook' | 'both';
  requestDefaultFormats?: ('ebook' | 'audiobook')[];
  provider?: BookshelfProvider;
  providerNotice?: string;
  legacyWarning?: string;
  metadataSource?: string;
}

export interface RequestDestinationServiceOption {
  key: RequestDestinationDefaultKey;
  serviceType: RequestDestinationDefaultServiceType;
  serverId: number;
  name: string;
  isDefault: boolean;
}

export interface ServiceCommonServerWithDetails {
  server: ServiceCommonServer;
  profiles: QualityProfile[];
  metadataProfiles?: QualityProfile[];
  rootFolders: Partial<RootFolder>[];
  languageProfiles?: LanguageProfile[];
  metadataLanguages?: SonarrMetadataLanguage[];
  tags: Tag[];
}

// Comics don't share Servarr's quality-profile/root-folder concept, so this
// is deliberately a much smaller shape than ServiceCommonServer rather than
// a forced fit into it.
export interface ComicServiceOption {
  id: number;
  name: string;
  isDefault: boolean;
  backendType: 'mylar' | 'kapowarr' | 'backissue';
}

export interface MusicServiceOption {
  id: number;
  name: string;
  isDefault: boolean;
  backendType: 'lidarr' | 'aurral' | 'droppedneedle';
  musicQuality?: 'mp3' | 'flac';
  /** Browser address of the music app (Aurral), for Play links. */
  externalUrl?: string;
}

export interface MagazineServiceOption {
  id: number;
  name: string;
  isDefault: boolean;
}

export interface WhisparrServiceOption {
  id: number;
  name: string;
  isDefault: boolean;
}

export interface SportarrServiceOption {
  id: number;
  name: string;
  isDefault: boolean;
  profileName: string;
}
