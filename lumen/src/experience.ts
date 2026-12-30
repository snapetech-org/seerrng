import {
  YOU_SECTIONS,
  readYouPageSetting,
  seesWholeYouPage,
  type YouPageSetting,
  type YouPageView,
  type YouSection,
} from './youPage.ts';

export type DiscoverRowKey =
  | 'hero'
  | 'newOnPlex'
  | 'trendingMovies'
  | 'popularSeries'
  | 'audiobooks'
  | 'books'
  | 'comingSoon'
  | 'genres';

export const EXPERIENCE_LIMITS = {
  maxProfiles: 50,
  maxNameLength: 60,
  maxIdLength: 40,
} as const;

export const DISCOVER_ROW_KEYS: readonly DiscoverRowKey[] = [
  'hero',
  'newOnPlex',
  'trendingMovies',
  'popularSeries',
  'audiobooks',
  'books',
  'comingSoon',
  'genres',
];

export type ExperienceTemplateId = 'simple' | 'standard' | 'full' | 'kids';

export const EXPERIENCE_MOVIE_RATING_LIMITS = [
  'G',
  'PG',
  'PG-13',
  'R',
  'NC-17',
] as const;
export type ExperienceMovieRatingLimit =
  (typeof EXPERIENCE_MOVIE_RATING_LIMITS)[number];

export const EXPERIENCE_TV_RATING_LIMITS = [
  'TV-Y',
  'TV-Y7',
  'TV-G',
  'TV-PG',
  'TV-14',
  'TV-MA',
] as const;
export type ExperienceTvRatingLimit =
  (typeof EXPERIENCE_TV_RATING_LIMITS)[number];

export const EXPERIENCE_REQUEST_TYPE_KEYS = [
  'movie',
  'tv',
  'music',
  'book',
  'comic',
  'magazine',
  'sports',
  'adult',
  'software',
] as const;
export type ExperienceRequestTypeKey =
  (typeof EXPERIENCE_REQUEST_TYPE_KEYS)[number];

export interface ExperienceContentRating {
  maxMovie?: ExperienceMovieRatingLimit;
  maxTv?: ExperienceTvRatingLimit;
}

export interface ExperienceContentRatingOverride {
  maxMovie?: ExperienceMovieRatingLimit | null;
  maxTv?: ExperienceTvRatingLimit | null;
}

export type ExperienceAssignmentSource = 'admin' | 'invite';

export const EXPERIENCE_MENU_KEYS = [
  'discover',
  'search',
  'movies',
  'series',
  'books',
  'audiobooks',
  'music',
  'podcasts',
  'comics',
  'magazines',
  'games',
  'software',
  'patches',
  'sports',
  'adult',
  'bookRecommendations',
  'collectorPicks',
  'share',
  'requests',
  'following',
  'downloads',
  'indexerSearch',
  'issues',
  'blocklist',
  'watchlist',
  'myMedia',
  'swipe',
  'watchSessions',
  'recordings',
  'calendar',
  'comingSoon',
  'providers',
  'you',
] as const;

export type ExperienceMenuKey = (typeof EXPERIENCE_MENU_KEYS)[number];

export interface ExperienceFeatures {
  menu: Record<ExperienceMenuKey, boolean>;
  discover: {
    rows: Record<DiscoverRowKey, boolean>;
    configuredShelves: boolean;
    bookShelves: boolean;
    ratingsPopover: boolean;
  };
  requesting: {
    serverQualityPicker: boolean;
    seasonPicker: boolean;
    narratorChoice: boolean;
    quickRequest: boolean;
    quickRequestOptions: boolean;
  };
  youPage: {
    hidePage: boolean;
    sections: Record<YouSection, boolean>;
  };
  contentRating: ExperienceContentRating;
  requestTypes: Record<ExperienceRequestTypeKey, boolean>;
}

export interface ExperienceFeatureOverrides {
  menu?: Partial<Record<ExperienceMenuKey, boolean>>;
  discover?: {
    rows?: Partial<Record<DiscoverRowKey, boolean>>;
    configuredShelves?: boolean;
    bookShelves?: boolean;
    ratingsPopover?: boolean;
  };
  requesting?: {
    serverQualityPicker?: boolean;
    seasonPicker?: boolean;
    narratorChoice?: boolean;
    quickRequest?: boolean;
    quickRequestOptions?: boolean;
  };
  youPage?: {
    hidePage?: boolean;
    sections?: Partial<Record<YouSection, boolean>>;
  };
  contentRating?: ExperienceContentRatingOverride;
  requestTypes?: Partial<Record<ExperienceRequestTypeKey, boolean>>;
}

export interface ExperiencePrefsDefaults {
  rows?: Partial<Record<DiscoverRowKey, boolean>>;
  narratorChoice?: boolean;
  hoverRequest?: boolean;
  wholeSeriesDefault?: boolean;
  showBooks?: boolean;
  requestOptions?: boolean;
  theme?: 'dark' | 'light' | 'system';
  musicPlayer?: string;
  musicPreviews?: boolean;
}

export interface ExperienceProfileSettings {
  hidden: string[];
  defaults: ExperiencePrefsDefaults;
}

export interface ExperienceProfile {
  id: string;
  name: string;
  basedOn: ExperienceTemplateId | null;
  features: ExperienceFeatures;
  settings: ExperienceProfileSettings;
}

export interface ExperienceOverrides {
  features?: ExperienceFeatureOverrides;
  hidden?: string[];
  shown?: string[];
  defaults?: ExperiencePrefsDefaults;
}

export interface ExperienceAssignment {
  profileId: string;
  overrides?: ExperienceOverrides;
  source?: ExperienceAssignmentSource;
}

export interface ExperienceConfig {
  profiles: ExperienceProfile[];
  defaultProfileId: string;
  assignments: Record<string, ExperienceAssignment>;
}

export type ExperiencePreviewTarget =
  | {
      kind: 'template';
      templateId: ExperienceTemplateId;
      returnTo?: string;
    }
  | {
      kind: 'profile';
      profileId: string;
      draft?: ExperienceProfile;
      returnTo?: string;
    }
  | {
      kind: 'user';
      userId: number;
      displayName: string;
      returnTo?: string;
    };

export interface ServerExperienceView {
  configured?: boolean;
  source?: 'template' | 'profile';
  templateId?: ExperienceTemplateId | null;
  profileId?: string | null;
  profileName?: string;
  features?: ExperienceFeatures;
  hiddenSettings?: string[];
  defaults?: ExperiencePrefsDefaults;
}

export interface ResolvedExperience {
  source: 'template' | 'profile';
  templateId: ExperienceTemplateId | null;
  profileId: string | null;
  profileName: string;
  isAdmin: boolean;
  isPreview: boolean;
  features: ExperienceFeatures;
  hiddenSettings: ReadonlySet<string>;
  defaults: ExperiencePrefsDefaults;
  youView: YouPageView;
}

export interface ExperienceMenuMeta {
  key: ExperienceMenuKey;
  labelKey: string;
  fallback: string;
  helpKey: string;
  helpFallback: string;
  pathPrefixes?: readonly string[];
}

export const EXPERIENCE_MENU_ITEMS: readonly ExperienceMenuMeta[] = [
  {
    key: 'discover',
    labelKey: 'components.Layout.Sidebar.discover',
    fallback: 'Discover',
    helpKey: 'lumen.experience.menu.discoverHelp',
    helpFallback: 'Main home feed with curated rails and recommendations.',
  },
  {
    key: 'search',
    labelKey: 'i18n.searchLabel',
    fallback: 'Search',
    helpKey: 'lumen.experience.menu.searchHelp',
    helpFallback: 'Search box, Search tab on phones, and /search page.',
  },
  {
    key: 'movies',
    labelKey: 'components.Layout.Sidebar.browsemovies',
    fallback: 'Movies',
    helpKey: 'lumen.experience.menu.moviesHelp',
    helpFallback: 'Browse Movies sidebar item and Discover filter chip.',
  },
  {
    key: 'series',
    labelKey: 'components.Layout.Sidebar.browsetv',
    fallback: 'Series',
    helpKey: 'lumen.experience.menu.seriesHelp',
    helpFallback: 'Browse Series sidebar item and Discover filter chip.',
  },
  {
    key: 'books',
    labelKey: 'components.Layout.Sidebar.browsebooks',
    fallback: 'Books',
    helpKey: 'lumen.experience.menu.booksHelp',
    helpFallback: 'Books category in navigation, Discover, and Search.',
  },
  {
    key: 'audiobooks',
    labelKey: 'components.Layout.Sidebar.browseaudiobooks',
    fallback: 'Audiobooks',
    helpKey: 'lumen.experience.menu.audiobooksHelp',
    helpFallback: 'Audiobooks category in navigation, Discover, and Search.',
  },
  {
    key: 'music',
    labelKey: 'components.Layout.Sidebar.browsemusic',
    fallback: 'Music',
    helpKey: 'lumen.experience.menu.musicHelp',
    helpFallback: 'Music catalog and request pages.',
  },
  {
    key: 'podcasts',
    labelKey: 'components.Layout.Sidebar.browsepodcasts',
    fallback: 'Podcasts',
    helpKey: 'lumen.experience.menu.podcastsHelp',
    helpFallback: 'Podcasts catalog and request pages.',
  },
  {
    key: 'comics',
    labelKey: 'components.Layout.Sidebar.browsecomics',
    fallback: 'Comics',
    helpKey: 'lumen.experience.menu.comicsHelp',
    helpFallback: 'Comics catalog and request pages.',
  },
  {
    key: 'magazines',
    labelKey: 'components.Layout.Sidebar.browsemagazines',
    fallback: 'Magazines',
    helpKey: 'lumen.experience.menu.magazinesHelp',
    helpFallback: 'Magazines catalog and request pages.',
  },
  {
    key: 'games',
    labelKey: 'components.Layout.Sidebar.browsegames',
    fallback: 'Games',
    helpKey: 'lumen.experience.menu.gamesHelp',
    helpFallback: 'Games catalog, Game Finder, and My Games.',
  },
  {
    key: 'software',
    labelKey: 'components.Layout.Sidebar.browsesoftware',
    fallback: 'Software',
    helpKey: 'lumen.experience.menu.softwareHelp',
    helpFallback: 'Software request entry under Games.',
  },
  {
    key: 'patches',
    labelKey: 'components.Layout.Sidebar.patches',
    fallback: 'Translations & Hacks',
    helpKey: 'lumen.experience.menu.patchesHelp',
    helpFallback: 'ROM translations and fan patches section.',
  },
  {
    key: 'sports',
    labelKey: 'components.Layout.Sidebar.browsesports',
    fallback: 'Sports',
    helpKey: 'lumen.experience.menu.sportsHelp',
    helpFallback: 'Sports events catalog and requests.',
  },
  {
    key: 'adult',
    labelKey: 'components.Layout.Sidebar.browseadult',
    fallback: 'Adult',
    helpKey: 'lumen.experience.menu.adultHelp',
    helpFallback: 'Adult category (also requires account permission).',
  },
  {
    key: 'bookRecommendations',
    labelKey: 'lumen.books.recommendations',
    fallback: 'Book Recommendations',
    helpKey: 'lumen.experience.menu.bookRecommendationsHelp',
    helpFallback: 'Personalized AI/similar book recommendations page.',
  },
  {
    key: 'collectorPicks',
    labelKey: 'lumen.music.collectorPicks',
    fallback: 'Collector Picks',
    helpKey: 'lumen.experience.menu.collectorPicksHelp',
    helpFallback: 'Curated community music album picks.',
  },
  {
    key: 'share',
    labelKey: 'components.Layout.Sidebar.share',
    fallback: 'Share & Identify',
    helpKey: 'lumen.experience.menu.shareHelp',
    helpFallback: 'Paste a link or file hash to match media.',
  },
  {
    key: 'requests',
    labelKey: 'components.Layout.Sidebar.requests',
    fallback: 'Requests',
    helpKey: 'lumen.experience.menu.requestsHelp',
    helpFallback: 'Requests inbox tab and sidebar destination.',
  },
  {
    key: 'following',
    labelKey: 'components.Layout.Sidebar.following',
    fallback: 'Following',
    helpKey: 'lumen.experience.menu.followingHelp',
    helpFallback: 'Followed artists, authors, and upcoming release alerts.',
  },
  {
    key: 'downloads',
    labelKey: 'components.Layout.Sidebar.downloads',
    fallback: 'Download Inbox',
    helpKey: 'lumen.experience.menu.downloadsHelp',
    helpFallback: 'Active download queue (also requires permission).',
  },
  {
    key: 'indexerSearch',
    labelKey: 'components.Layout.Sidebar.indexerSearch',
    fallback: 'Indexer Search',
    helpKey: 'lumen.experience.menu.indexerSearchHelp',
    helpFallback: 'Direct release search (also requires permission).',
  },
  {
    key: 'issues',
    labelKey: 'components.Layout.Sidebar.issues',
    fallback: 'Issues',
    helpKey: 'lumen.experience.menu.issuesHelp',
    helpFallback: 'Reported playback and file issues list.',
  },
  {
    key: 'blocklist',
    labelKey: 'components.Layout.Sidebar.blocklist',
    fallback: 'Blocklist',
    helpKey: 'lumen.experience.menu.blocklistHelp',
    helpFallback: 'Blocked titles list (also requires permission).',
  },
  {
    key: 'watchlist',
    labelKey: 'library.watchlist',
    fallback: 'Watchlist',
    helpKey: 'lumen.experience.menu.watchlistHelp',
    helpFallback: 'Synced watchlist titles page.',
  },
  {
    key: 'myMedia',
    labelKey: 'components.Layout.Sidebar.myMedia',
    fallback: 'My Media',
    helpKey: 'lumen.experience.menu.myMediaHelp',
    helpFallback: 'Browse what is already available in the media library.',
  },
  {
    key: 'swipe',
    labelKey: 'components.Layout.Sidebar.swipe',
    fallback: 'Swipe',
    helpKey: 'lumen.experience.menu.swipeHelp',
    helpFallback: 'Swipe deck for quick movie and series picks.',
  },
  {
    key: 'watchSessions',
    labelKey: 'components.Layout.Sidebar.watchSessions',
    fallback: 'Watch Sessions',
    helpKey: 'lumen.experience.menu.watchSessionsHelp',
    helpFallback: 'Shared household watch session voting.',
  },
  {
    key: 'recordings',
    labelKey: 'components.LiveTv.RecordingList.title',
    fallback: 'Recordings',
    helpKey: 'lumen.experience.menu.recordingsHelp',
    helpFallback: 'Live TV DVR recordings when Live TV is configured.',
  },
  {
    key: 'calendar',
    labelKey: 'components.Layout.Sidebar.calendar',
    fallback: 'Release Calendar',
    helpKey: 'lumen.experience.menu.calendarHelp',
    helpFallback: 'Calendar view of upcoming episodes and releases.',
  },
  {
    key: 'comingSoon',
    labelKey: 'components.Layout.Sidebar.comingSoon',
    fallback: 'Coming soon',
    helpKey: 'lumen.experience.menu.comingSoonHelp',
    helpFallback: 'Dedicated Coming soon page in the sidebar.',
  },
  {
    key: 'providers',
    labelKey: 'i18n.providerDiscovery',
    fallback: 'Provider Discovery',
    helpKey: 'lumen.experience.menu.providersHelp',
    helpFallback: 'Browse catalog filtered by streaming service.',
  },
  {
    key: 'you',
    labelKey: 'components.Layout.Sidebar.you',
    fallback: 'You',
    helpKey: 'lumen.experience.menu.youHelp',
    helpFallback: 'Personal settings hub (hiding routes avatar to My Profile).',
  },
];

export interface ExperienceSettingMeta {
  id: string;
  labelKey: string;
  fallback: string;
  sectionGroup: 'you' | 'account' | 'notifications' | 'privacy';
  prefKey?:
    | 'theme'
    | 'musicPlayer'
    | 'musicPreviews'
    | 'hoverRequest'
    | 'wholeSeriesDefault'
    | 'narratorChoice'
    | 'requestOptions'
    | 'showBooks';
}

export const EXPERIENCE_SETTING_ITEMS: readonly ExperienceSettingMeta[] = [
  {
    id: 'you-my-profile',
    labelKey: 'lumen.me.myProfile',
    fallback: 'My Profile',
    sectionGroup: 'you',
  },
  {
    id: 'you-account-settings',
    labelKey: 'lumen.me.accountSettings',
    fallback: 'Account Settings',
    sectionGroup: 'account',
  },
  {
    id: 'you-display-name',
    labelKey:
      'components.UserProfile.UserSettings.UserGeneralSettings.displayName',
    fallback: 'Display Name',
    sectionGroup: 'account',
  },
  {
    id: 'you-email',
    labelKey: 'components.UserProfile.UserSettings.UserGeneralSettings.email',
    fallback: 'Email',
    sectionGroup: 'account',
  },
  {
    id: 'you-theme',
    labelKey: 'lumen.me.theme',
    fallback: 'Theme',
    sectionGroup: 'you',
    prefKey: 'theme',
  },
  {
    id: 'you-card-title-view',
    labelKey: 'lumen.cards.titleView',
    fallback: 'Card Titles Quick Toggle',
    sectionGroup: 'you',
  },
  {
    id: 'you-display-language',
    labelKey:
      'components.UserProfile.UserSettings.UserGeneralSettings.applanguage',
    fallback: 'Display Language',
    sectionGroup: 'account',
  },
  {
    id: 'you-metadata-language',
    labelKey:
      'components.UserProfile.UserSettings.UserGeneralSettings.metadataLanguage',
    fallback: 'Metadata Language Code',
    sectionGroup: 'account',
  },
  {
    id: 'you-regional-format',
    labelKey:
      'components.UserProfile.UserSettings.UserGeneralSettings.formatRegion',
    fallback: 'Regional Format Code',
    sectionGroup: 'account',
  },
  {
    id: 'you-discover-region',
    labelKey:
      'components.UserProfile.UserSettings.UserGeneralSettings.discoverRegion',
    fallback: 'Discover Region',
    sectionGroup: 'account',
  },
  {
    id: 'you-streaming-region',
    labelKey:
      'components.UserProfile.UserSettings.UserGeneralSettings.streamingRegion',
    fallback: 'Streaming Region',
    sectionGroup: 'account',
  },
  {
    id: 'you-discover-language',
    labelKey:
      'components.UserProfile.UserSettings.UserGeneralSettings.originallanguage',
    fallback: 'Discover Language',
    sectionGroup: 'account',
  },
  {
    id: 'you-preferred-language-all',
    labelKey:
      'components.UserProfile.UserSettings.UserGeneralSettings.preferredLanguageAll',
    fallback: 'Preferred Language for All Media',
    sectionGroup: 'account',
  },
  {
    id: 'you-preferred-language-overrides',
    labelKey: 'lumen.settingsSearch.title.you-preferred-language-overrides',
    fallback: 'Per-Media Preferred Languages',
    sectionGroup: 'account',
  },
  {
    id: 'you-card-titles-detail',
    labelKey:
      'components.UserProfile.UserSettings.UserGeneralSettings.cardTextVisibility',
    fallback: 'Card Title Preferences',
    sectionGroup: 'account',
  },
  {
    id: 'you-book-home-sections',
    labelKey: 'lumen.account.bookSections.title',
    fallback: 'Book and Audiobook Home Sections',
    sectionGroup: 'account',
  },
  {
    id: 'you-discover-rows',
    labelKey: 'lumen.me.discoverRows',
    fallback: 'Discover Rows',
    sectionGroup: 'you',
  },
  {
    id: 'you-reset-preferences',
    labelKey: 'lumen.me.resetDefaults',
    fallback: 'Reset Personal Preferences',
    sectionGroup: 'you',
  },
  {
    id: 'you-quick-request',
    labelKey: 'lumen.me.quickRequestTitle',
    fallback: 'Quick Request on Posters',
    sectionGroup: 'you',
    prefKey: 'hoverRequest',
  },
  {
    id: 'you-whole-series',
    labelKey: 'lumen.me.wholeSeriesTitle',
    fallback: 'Request Whole Series by Default',
    sectionGroup: 'you',
    prefKey: 'wholeSeriesDefault',
  },
  {
    id: 'you-narrator-choice',
    labelKey: 'lumen.me.narratorTitle',
    fallback: 'Choose Audiobook Narrators',
    sectionGroup: 'you',
    prefKey: 'narratorChoice',
  },
  {
    id: 'you-request-options',
    labelKey: 'lumen.me.requestOptionsTitle',
    fallback: 'Choose Server and Folder on Quick Requests',
    sectionGroup: 'you',
    prefKey: 'requestOptions',
  },
  {
    id: 'you-show-books',
    labelKey: 'lumen.me.showBooksTitle',
    fallback: 'Show Books and Audiobooks',
    sectionGroup: 'you',
    prefKey: 'showBooks',
  },
  {
    id: 'you-request-limits',
    labelKey: 'lumen.requestLimits.title',
    fallback: 'Request Limits',
    sectionGroup: 'you',
  },
  {
    id: 'you-streaming-subscriptions',
    labelKey: 'lumen.account.streamingSubscriptions',
    fallback: 'Streaming Subscriptions',
    sectionGroup: 'account',
  },
  {
    id: 'you-request-root-folders',
    labelKey: 'lumen.account.rootFoldersTitle',
    fallback: 'Default Request Folders',
    sectionGroup: 'account',
  },
  {
    id: 'you-request-destinations',
    labelKey: 'lumen.account.requestDestinationDefaultsTitle',
    fallback: 'Default Request Destinations',
    sectionGroup: 'account',
  },
  {
    id: 'you-import-lists',
    labelKey: 'lumen.account.external.title',
    fallback: 'External Request Lists',
    sectionGroup: 'account',
  },
  {
    id: 'you-watchlist-sync',
    labelKey: 'lumen.settingsSearch.title.you-watchlist-sync',
    fallback: 'Auto-Request Watchlists',
    sectionGroup: 'account',
  },
  {
    id: 'you-tv-first-episode',
    labelKey:
      'components.UserProfile.UserSettings.UserGeneralSettings.seasonRequestFirstEpisodeOnly',
    fallback: 'Request only the first episode of each selected season',
    sectionGroup: 'account',
  },
  {
    id: 'you-tv-watch-gate',
    labelKey:
      'components.UserProfile.UserSettings.UserTvSeasonWatchGateAccess.title',
    fallback: 'Previous-Season Watch Requirement',
    sectionGroup: 'account',
  },
  {
    id: 'you-tv-episode-queue',
    labelKey:
      'components.UserProfile.UserSettings.UserEpisodeQueueSettings.title',
    fallback: 'Episode Queue Defaults',
    sectionGroup: 'account',
  },
  {
    id: 'you-notifications',
    labelKey: 'components.UserProfile.UserSettings.menuNotifications',
    fallback: 'Notification Settings',
    sectionGroup: 'notifications',
  },
  {
    id: 'you-notification-email',
    labelKey: 'components.Settings.Notifications.email',
    fallback: 'Email Notifications',
    sectionGroup: 'notifications',
  },
  {
    id: 'you-notification-openpgp',
    labelKey: 'components.Settings.Notifications.pgpPublicKey',
    fallback: 'OpenPGP Public Key',
    sectionGroup: 'notifications',
  },
  {
    id: 'you-notification-discord',
    labelKey: 'lumen.settingsSearch.title.you-notification-discord',
    fallback: 'Discord Notifications',
    sectionGroup: 'notifications',
  },
  {
    id: 'you-notification-telegram',
    labelKey: 'lumen.settingsSearch.title.you-notification-telegram',
    fallback: 'Telegram Notifications',
    sectionGroup: 'notifications',
  },
  {
    id: 'you-notification-pushbullet',
    labelKey: 'lumen.settingsSearch.title.you-notification-pushbullet',
    fallback: 'Pushbullet Notifications',
    sectionGroup: 'notifications',
  },
  {
    id: 'you-notification-pushover',
    labelKey: 'lumen.settingsSearch.title.you-notification-pushover',
    fallback: 'Pushover Notifications',
    sectionGroup: 'notifications',
  },
  {
    id: 'you-notification-webpush',
    labelKey: 'components.Settings.Notifications.webpush',
    fallback: 'Browser Push Notifications',
    sectionGroup: 'notifications',
  },
  {
    id: 'you-linked-accounts',
    labelKey: 'lumen.account.linked.signInMethods',
    fallback: 'Sign-in Methods',
    sectionGroup: 'account',
  },
  {
    id: 'you-link-media-server',
    labelKey: 'lumen.settingsSearch.title.you-link-media-server',
    fallback: 'Link Media Server Account',
    sectionGroup: 'account',
  },
  {
    id: 'you-link-identity-provider',
    labelKey:
      'components.UserProfile.UserSettings.UserLinkedAccountsSettings.linkIdentityProvider',
    fallback: 'Link an Identity Provider',
    sectionGroup: 'account',
  },
  {
    id: 'you-tracking-accounts',
    labelKey: 'lumen.discoveryAccounts.heading',
    fallback: 'Tracking Accounts',
    sectionGroup: 'account',
  },
  {
    id: 'you-music-player',
    labelKey: 'lumen.music.whenYouPressPlay',
    fallback: 'Music Player App',
    sectionGroup: 'you',
    prefKey: 'musicPlayer',
  },
  {
    id: 'you-music-previews',
    labelKey: 'lumen.music.previews',
    fallback: '30-Second Music Previews',
    sectionGroup: 'you',
    prefKey: 'musicPreviews',
  },
  {
    id: 'you-library-tools',
    labelKey: 'lumen.me.libraryTools',
    fallback: 'Library & Tools',
    sectionGroup: 'you',
  },
  {
    id: 'you-password',
    labelKey: 'components.UserProfile.UserSettings.menuChangePass',
    fallback: 'Password',
    sectionGroup: 'privacy',
  },
  {
    id: 'you-client-tokens',
    labelKey: 'lumen.clientTokens.createToken',
    fallback: 'Create Client Token',
    sectionGroup: 'privacy',
  },
  {
    id: 'you-saved-client-tokens',
    labelKey: 'lumen.clientTokens.yourTokens',
    fallback: 'Saved Client Tokens',
    sectionGroup: 'privacy',
  },
  {
    id: 'you-permissions-view',
    labelKey: 'components.UserProfile.UserSettings.menuPermissions',
    fallback: 'Account Permissions',
    sectionGroup: 'privacy',
  },
  {
    id: 'you-media-server-info',
    labelKey: 'lumen.settingsSearch.title.you-media-server-info',
    fallback: 'Connected Media Server',
    sectionGroup: 'you',
  },
];

const ALL_SETTING_IDS = new Set(
  EXPERIENCE_SETTING_ITEMS.map((item) => item.id)
);

const PREF_TO_SETTING_ID: Record<string, string> = {
  theme: 'you-theme',
  musicPlayer: 'you-music-player',
  musicPreviews: 'you-music-previews',
  hoverRequest: 'you-quick-request',
  wholeSeriesDefault: 'you-whole-series',
  narratorChoice: 'you-narrator-choice',
  requestOptions: 'you-request-options',
  showBooks: 'you-show-books',
};

const allMenu = (value: boolean): Record<ExperienceMenuKey, boolean> =>
  Object.fromEntries(EXPERIENCE_MENU_KEYS.map((key) => [key, value])) as Record<
    ExperienceMenuKey,
    boolean
  >;

const allRows = (value: boolean): Record<DiscoverRowKey, boolean> =>
  Object.fromEntries(DISCOVER_ROW_KEYS.map((key) => [key, value])) as Record<
    DiscoverRowKey,
    boolean
  >;

const allYouSections = (value: boolean): Record<YouSection, boolean> =>
  Object.fromEntries(YOU_SECTIONS.map((section) => [section, value])) as Record<
    YouSection,
    boolean
  >;

const allRequestTypes = (
  value: boolean
): Record<ExperienceRequestTypeKey, boolean> =>
  Object.fromEntries(
    EXPERIENCE_REQUEST_TYPE_KEYS.map((key) => [key, value])
  ) as Record<ExperienceRequestTypeKey, boolean>;

export const EXPERIENCE_REQUEST_TYPE_ITEMS: readonly {
  key: ExperienceRequestTypeKey;
  labelKey: string;
  fallback: string;
}[] = [
  {
    key: 'movie',
    labelKey: 'lumen.experience.requestType.movie',
    fallback: 'Movies',
  },
  {
    key: 'tv',
    labelKey: 'lumen.experience.requestType.tv',
    fallback: 'TV shows',
  },
  {
    key: 'music',
    labelKey: 'lumen.experience.requestType.music',
    fallback: 'Music',
  },
  {
    key: 'book',
    labelKey: 'lumen.experience.requestType.book',
    fallback: 'Books & Audiobooks',
  },
  {
    key: 'comic',
    labelKey: 'lumen.experience.requestType.comic',
    fallback: 'Comics & Manga',
  },
  {
    key: 'magazine',
    labelKey: 'lumen.experience.requestType.magazine',
    fallback: 'Magazines',
  },
  {
    key: 'sports',
    labelKey: 'lumen.experience.requestType.sports',
    fallback: 'Sports',
  },
  {
    key: 'adult',
    labelKey: 'lumen.experience.requestType.adult',
    fallback: 'Adult content',
  },
  {
    key: 'software',
    labelKey: 'lumen.experience.requestType.software',
    fallback: 'Games & Software',
  },
];

export const makeStandardFeatures = (): ExperienceFeatures => ({
  menu: allMenu(true),
  discover: {
    rows: allRows(true),
    configuredShelves: true,
    bookShelves: true,
    ratingsPopover: true,
  },
  requesting: {
    serverQualityPicker: true,
    seasonPicker: true,
    narratorChoice: true,
    quickRequest: true,
    quickRequestOptions: true,
  },
  youPage: {
    hidePage: false,
    sections: allYouSections(true),
  },
  contentRating: {},
  requestTypes: allRequestTypes(true),
});

export const makeSimpleFeatures = (): ExperienceFeatures => {
  const menu = allMenu(true);
  for (const hidden of [
    'swipe',
    'calendar',
    'comingSoon',
    'providers',
    'watchSessions',
    'collectorPicks',
    'following',
    'games',
    'patches',
    'software',
    'share',
    'bookRecommendations',
  ] as const) {
    menu[hidden] = false;
  }
  const rows = allRows(true);
  rows.comingSoon = false;
  const sections = allYouSections(true);
  sections.play = false;
  sections.requesting = false;
  sections.discoverRows = false;
  sections.importLists = false;
  sections.libraryTools = false;
  sections.more = false;
  return {
    menu,
    discover: {
      rows,
      configuredShelves: true,
      bookShelves: true,
      ratingsPopover: false,
    },
    requesting: {
      serverQualityPicker: false,
      seasonPicker: false,
      narratorChoice: false,
      quickRequest: true,
      quickRequestOptions: false,
    },
    youPage: {
      hidePage: false,
      sections,
    },
    contentRating: {},
    requestTypes: allRequestTypes(true),
  };
};

export const makeKidsFeatures = (): ExperienceFeatures => {
  const base = makeSimpleFeatures();
  return {
    ...base,
    contentRating: {
      maxMovie: 'PG',
      maxTv: 'TV-PG',
    },
    requestTypes: {
      ...base.requestTypes,
      adult: false,
      sports: false,
      software: false,
    },
  };
};

export interface ExperienceTemplateDef {
  id: ExperienceTemplateId;
  nameKey: string;
  fallbackName: string;
  descriptionKey: string;
  fallbackDescription: string;
  features: () => ExperienceFeatures;
  settings: () => ExperienceProfileSettings;
}

const SIMPLE_HIDDEN_SETTINGS = [
  'you-card-title-view',
  'you-book-home-sections',
  'you-discover-rows',
  'you-reset-preferences',
  'you-quick-request',
  'you-whole-series',
  'you-narrator-choice',
  'you-request-options',
  'you-show-books',
  'you-streaming-subscriptions',
  'you-request-root-folders',
  'you-request-destinations',
  'you-import-lists',
  'you-watchlist-sync',
  'you-tv-watch-gate',
  'you-tv-episode-queue',
  'you-music-player',
  'you-music-previews',
  'you-library-tools',
  'you-client-tokens',
  'you-saved-client-tokens',
  'you-permissions-view',
  'you-media-server-info',
  'you-preferred-language-overrides',
  'you-card-titles-detail',
  'you-link-identity-provider',
  'you-tracking-accounts',
];

export const EXPERIENCE_TEMPLATES: Record<
  ExperienceTemplateId,
  ExperienceTemplateDef
> = {
  simple: {
    id: 'simple',
    nameKey: 'lumen.experience.template.simple.name',
    fallbackName: 'Simple',
    descriptionKey: 'lumen.experience.template.simple.description',
    fallbackDescription:
      'Discover, Search, Requests and essential You settings. Hides advanced tools, pickers, ratings popovers and extra sections.',
    features: makeSimpleFeatures,
    settings: () => ({
      hidden: [...SIMPLE_HIDDEN_SETTINGS],
      defaults: {
        wholeSeriesDefault: true,
        narratorChoice: false,
        requestOptions: false,
      },
    }),
  },
  standard: {
    id: 'standard',
    nameKey: 'lumen.experience.template.standard.name',
    fallbackName: 'Standard',
    descriptionKey: 'lumen.experience.template.standard.description',
    fallbackDescription:
      'Matches default Lumen behaviour with personal customization enabled and no extra restrictions.',
    features: makeStandardFeatures,
    settings: () => ({
      hidden: [],
      defaults: {},
    }),
  },
  full: {
    id: 'full',
    nameKey: 'lumen.experience.template.full.name',
    fallbackName: 'Full',
    descriptionKey: 'lumen.experience.template.full.description',
    fallbackDescription:
      'Shows every catalog, Discover shelf, picker and You section the account is permitted to use.',
    features: makeStandardFeatures,
    settings: () => ({
      hidden: [],
      defaults: {},
    }),
  },
  kids: {
    id: 'kids',
    nameKey: 'lumen.experience.template.kids.name',
    fallbackName: 'Kids',
    descriptionKey: 'lumen.experience.template.kids.description',
    fallbackDescription:
      'Movies up to PG, TV up to TV-PG, no adult, sports or software requests, plus Simple’s menu.',
    features: makeKidsFeatures,
    settings: () => ({
      hidden: [...SIMPLE_HIDDEN_SETTINGS],
      defaults: {
        wholeSeriesDefault: true,
        narratorChoice: false,
        requestOptions: false,
      },
    }),
  },
};

export const TEMPLATE_ORDER: readonly ExperienceTemplateId[] = [
  'simple',
  'standard',
  'full',
  'kids',
];

const isObjectRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export const cloneFeatures = (
  features: ExperienceFeatures
): ExperienceFeatures => ({
  menu: { ...features.menu },
  discover: {
    rows: { ...features.discover.rows },
    configuredShelves: features.discover.configuredShelves,
    bookShelves: features.discover.bookShelves,
    ratingsPopover: features.discover.ratingsPopover,
  },
  requesting: { ...features.requesting },
  youPage: {
    hidePage: features.youPage.hidePage,
    sections: { ...features.youPage.sections },
  },
  contentRating: { ...(features.contentRating ?? {}) },
  requestTypes: {
    ...allRequestTypes(true),
    ...(features.requestTypes ?? {}),
  },
});

export const cloneDefaults = (
  defaults: ExperiencePrefsDefaults | undefined
): ExperiencePrefsDefaults => {
  if (!defaults) return {};
  const next: ExperiencePrefsDefaults = {};
  for (const key of [
    'narratorChoice',
    'hoverRequest',
    'wholeSeriesDefault',
    'showBooks',
    'requestOptions',
    'musicPreviews',
  ] as const) {
    if (typeof defaults[key] === 'boolean') next[key] = defaults[key];
  }
  if (
    defaults.theme === 'dark' ||
    defaults.theme === 'light' ||
    defaults.theme === 'system'
  ) {
    next.theme = defaults.theme;
  }
  if (typeof defaults.musicPlayer === 'string' && defaults.musicPlayer) {
    next.musicPlayer = defaults.musicPlayer;
  }
  if (defaults.rows && isObjectRecord(defaults.rows)) {
    const rows: Partial<Record<DiscoverRowKey, boolean>> = {};
    for (const row of DISCOVER_ROW_KEYS) {
      if (typeof defaults.rows[row] === 'boolean')
        rows[row] = defaults.rows[row];
    }
    if (Object.keys(rows).length) next.rows = rows;
  }
  return next;
};

const cleanHiddenList = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of value) {
    if (
      typeof entry === 'string' &&
      ALL_SETTING_IDS.has(entry) &&
      !seen.has(entry)
    ) {
      seen.add(entry);
      result.push(entry);
    }
  }
  return result;
};

const mergeFeatureLayer = (
  base: ExperienceFeatures,
  over: unknown
): ExperienceFeatures => {
  const next = cloneFeatures(base);
  if (!isObjectRecord(over)) return next;

  if (isObjectRecord(over.menu)) {
    for (const key of EXPERIENCE_MENU_KEYS) {
      if (typeof over.menu[key] === 'boolean') next.menu[key] = over.menu[key];
    }
  }
  if (isObjectRecord(over.discover)) {
    if (isObjectRecord(over.discover.rows)) {
      for (const row of DISCOVER_ROW_KEYS) {
        if (typeof over.discover.rows[row] === 'boolean') {
          next.discover.rows[row] = over.discover.rows[row];
        }
      }
    }
    for (const key of [
      'configuredShelves',
      'bookShelves',
      'ratingsPopover',
    ] as const) {
      if (typeof over.discover[key] === 'boolean') {
        next.discover[key] = over.discover[key];
      }
    }
  }
  if (isObjectRecord(over.requesting)) {
    for (const key of [
      'serverQualityPicker',
      'seasonPicker',
      'narratorChoice',
      'quickRequest',
      'quickRequestOptions',
    ] as const) {
      if (typeof over.requesting[key] === 'boolean') {
        next.requesting[key] = over.requesting[key];
      }
    }
  }
  if (isObjectRecord(over.youPage)) {
    if (typeof over.youPage.hidePage === 'boolean') {
      next.youPage.hidePage = over.youPage.hidePage;
    }
    if (isObjectRecord(over.youPage.sections)) {
      for (const section of YOU_SECTIONS) {
        if (typeof over.youPage.sections[section] === 'boolean') {
          next.youPage.sections[section] = over.youPage.sections[section];
        }
      }
    }
  }
  if (isObjectRecord(over.contentRating)) {
    if ('maxMovie' in over.contentRating) {
      if (over.contentRating.maxMovie === null) {
        delete next.contentRating.maxMovie;
      } else if (
        typeof over.contentRating.maxMovie === 'string' &&
        (EXPERIENCE_MOVIE_RATING_LIMITS as readonly string[]).includes(
          over.contentRating.maxMovie
        )
      ) {
        next.contentRating.maxMovie = over.contentRating
          .maxMovie as ExperienceMovieRatingLimit;
      }
    }
    if ('maxTv' in over.contentRating) {
      if (over.contentRating.maxTv === null) {
        delete next.contentRating.maxTv;
      } else if (
        typeof over.contentRating.maxTv === 'string' &&
        (EXPERIENCE_TV_RATING_LIMITS as readonly string[]).includes(
          over.contentRating.maxTv
        )
      ) {
        next.contentRating.maxTv = over.contentRating
          .maxTv as ExperienceTvRatingLimit;
      }
    }
  }
  if (isObjectRecord(over.requestTypes)) {
    for (const key of EXPERIENCE_REQUEST_TYPE_KEYS) {
      if (typeof over.requestTypes[key] === 'boolean') {
        next.requestTypes[key] = over.requestTypes[key];
      }
    }
  }
  return next;
};

const cleanFeatureOverrides = (
  raw: unknown
): ExperienceFeatureOverrides | undefined => {
  if (!isObjectRecord(raw)) return undefined;
  const out: ExperienceFeatureOverrides = {};

  if (isObjectRecord(raw.menu)) {
    const menu: Partial<Record<ExperienceMenuKey, boolean>> = {};
    for (const key of EXPERIENCE_MENU_KEYS) {
      if (typeof raw.menu[key] === 'boolean') menu[key] = raw.menu[key];
    }
    if (Object.keys(menu).length) out.menu = menu;
  }

  if (isObjectRecord(raw.discover)) {
    const discover: NonNullable<ExperienceFeatureOverrides['discover']> = {};
    if (isObjectRecord(raw.discover.rows)) {
      const rows: Partial<Record<DiscoverRowKey, boolean>> = {};
      for (const row of DISCOVER_ROW_KEYS) {
        if (typeof raw.discover.rows[row] === 'boolean') {
          rows[row] = raw.discover.rows[row];
        }
      }
      if (Object.keys(rows).length) discover.rows = rows;
    }
    for (const key of [
      'configuredShelves',
      'bookShelves',
      'ratingsPopover',
    ] as const) {
      if (typeof raw.discover[key] === 'boolean')
        discover[key] = raw.discover[key];
    }
    if (Object.keys(discover).length) out.discover = discover;
  }

  if (isObjectRecord(raw.requesting)) {
    const requesting: NonNullable<ExperienceFeatureOverrides['requesting']> =
      {};
    for (const key of [
      'serverQualityPicker',
      'seasonPicker',
      'narratorChoice',
      'quickRequest',
      'quickRequestOptions',
    ] as const) {
      if (typeof raw.requesting[key] === 'boolean')
        requesting[key] = raw.requesting[key];
    }
    if (Object.keys(requesting).length) out.requesting = requesting;
  }

  if (isObjectRecord(raw.youPage)) {
    const youPage: NonNullable<ExperienceFeatureOverrides['youPage']> = {};
    if (typeof raw.youPage.hidePage === 'boolean') {
      youPage.hidePage = raw.youPage.hidePage;
    }
    if (isObjectRecord(raw.youPage.sections)) {
      const sections: Partial<Record<YouSection, boolean>> = {};
      for (const section of YOU_SECTIONS) {
        if (typeof raw.youPage.sections[section] === 'boolean') {
          sections[section] = raw.youPage.sections[section];
        }
      }
      if (Object.keys(sections).length) youPage.sections = sections;
    }
    if (Object.keys(youPage).length) out.youPage = youPage;
  }

  if (isObjectRecord(raw.contentRating)) {
    const cr: ExperienceContentRatingOverride = {};
    if ('maxMovie' in raw.contentRating) {
      if (
        raw.contentRating.maxMovie === null ||
        (typeof raw.contentRating.maxMovie === 'string' &&
          (EXPERIENCE_MOVIE_RATING_LIMITS as readonly string[]).includes(
            raw.contentRating.maxMovie
          ))
      ) {
        cr.maxMovie = raw.contentRating
          .maxMovie as ExperienceMovieRatingLimit | null;
      }
    }
    if ('maxTv' in raw.contentRating) {
      if (
        raw.contentRating.maxTv === null ||
        (typeof raw.contentRating.maxTv === 'string' &&
          (EXPERIENCE_TV_RATING_LIMITS as readonly string[]).includes(
            raw.contentRating.maxTv
          ))
      ) {
        cr.maxTv = raw.contentRating.maxTv as ExperienceTvRatingLimit | null;
      }
    }
    if (Object.keys(cr).length) out.contentRating = cr;
  }

  if (isObjectRecord(raw.requestTypes)) {
    const rt: Partial<Record<ExperienceRequestTypeKey, boolean>> = {};
    for (const key of EXPERIENCE_REQUEST_TYPE_KEYS) {
      if (typeof raw.requestTypes[key] === 'boolean') {
        rt[key] = raw.requestTypes[key];
      }
    }
    if (Object.keys(rt).length) out.requestTypes = rt;
  }

  return Object.keys(out).length ? out : undefined;
};

export const cleanOverrides = (
  raw: unknown
): ExperienceOverrides | undefined => {
  if (!isObjectRecord(raw)) return undefined;
  const features = cleanFeatureOverrides(raw.features);
  const hidden = cleanHiddenList(raw.hidden);
  const shown = cleanHiddenList(raw.shown);
  const defaults = cloneDefaults(
    raw.defaults as ExperiencePrefsDefaults | undefined
  );
  const out: ExperienceOverrides = {};
  if (features) out.features = features;
  if (hidden.length) out.hidden = hidden;
  if (shown.length) out.shown = shown;
  if (Object.keys(defaults).length) out.defaults = defaults;
  return Object.keys(out).length ? out : undefined;
};

const isTemplateId = (value: unknown): value is ExperienceTemplateId =>
  value === 'simple' ||
  value === 'standard' ||
  value === 'full' ||
  value === 'kids';

export const isBuiltInTemplateId = isTemplateId;

export const normalizeExperienceConfig = (
  raw: unknown
): ExperienceConfig | undefined => {
  if (!isObjectRecord(raw)) return undefined;
  const rawProfiles = Array.isArray(raw.profiles) ? raw.profiles : [];
  const profiles: ExperienceProfile[] = [];
  const seenIds = new Set<string>();

  for (const item of rawProfiles) {
    if (!isObjectRecord(item)) continue;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!id || !name || seenIds.has(id)) continue;
    seenIds.add(id);

    const basedOn = isTemplateId(item.basedOn) ? item.basedOn : null;
    const templateBase = basedOn
      ? EXPERIENCE_TEMPLATES[basedOn]
      : EXPERIENCE_TEMPLATES.standard;
    const features = mergeFeatureLayer(templateBase.features(), item.features);
    const settingsObj = isObjectRecord(item.settings) ? item.settings : {};
    const hidden = cleanHiddenList(settingsObj.hidden);
    const defaults = cloneDefaults(
      settingsObj.defaults as ExperiencePrefsDefaults | undefined
    );

    profiles.push({
      id,
      name,
      basedOn,
      features,
      settings: { hidden, defaults },
    });
  }

  const defaultProfileIdRaw =
    typeof raw.defaultProfileId === 'string' ? raw.defaultProfileId.trim() : '';
  const defaultProfileId = seenIds.has(defaultProfileIdRaw)
    ? defaultProfileIdRaw
    : (profiles[0]?.id ?? '');

  const assignments: Record<string, ExperienceAssignment> = {};
  if (isObjectRecord(raw.assignments)) {
    for (const [userKey, entry] of Object.entries(raw.assignments)) {
      if (!userKey || !isObjectRecord(entry)) continue;
      const profileId =
        typeof entry.profileId === 'string' ? entry.profileId.trim() : '';
      const validProfile =
        seenIds.has(profileId) || isTemplateId(profileId)
          ? profileId
          : defaultProfileId;
      if (!validProfile) continue;
      const overrides = cleanOverrides(entry.overrides);
      const source =
        entry.source === 'invite' || entry.source === 'admin'
          ? entry.source
          : undefined;
      assignments[userKey] = {
        profileId: validProfile,
        ...(overrides ? { overrides } : {}),
        ...(source ? { source } : {}),
      };
    }
  }

  return {
    profiles,
    defaultProfileId,
    assignments,
  };
};

export const generateProfileId = (
  name: string,
  existingIds: Iterable<string>
): string => {
  const taken = new Set(existingIds);
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const base =
    (slug || 'profile')
      .slice(0, EXPERIENCE_LIMITS.maxIdLength)
      .replace(/-+$/g, '') || 'profile';
  if (!taken.has(base)) return base;
  let index = 2;
  while (true) {
    const suffix = `-${index}`;
    const prefixMax = EXPERIENCE_LIMITS.maxIdLength - suffix.length;
    const prefix = base.slice(0, prefixMax).replace(/-+$/g, '') || 'p';
    const candidate = `${prefix}${suffix}`;
    if (!taken.has(candidate)) return candidate;
    index += 1;
  }
};

export const cloneTemplateToProfile = (
  templateId: ExperienceTemplateId,
  name: string,
  existingIds: Iterable<string>
): ExperienceProfile => {
  const def = EXPERIENCE_TEMPLATES[templateId];
  const trimmedName = (name.trim() || def.fallbackName).slice(
    0,
    EXPERIENCE_LIMITS.maxNameLength
  );
  return {
    id: generateProfileId(trimmedName, existingIds),
    name: trimmedName,
    basedOn: templateId,
    features: def.features(),
    settings: def.settings(),
  };
};

export const duplicateExperienceProfile = (
  source: ExperienceProfile,
  name: string,
  existingIds: Iterable<string>
): ExperienceProfile => {
  const trimmedName = (name.trim() || `${source.name} Copy`).slice(
    0,
    EXPERIENCE_LIMITS.maxNameLength
  );
  return {
    id: generateProfileId(trimmedName, existingIds),
    name: trimmedName,
    basedOn: source.basedOn,
    features: cloneFeatures(source.features),
    settings: {
      hidden: [...source.settings.hidden],
      defaults: cloneDefaults(source.settings.defaults),
    },
  };
};

export interface LegacyLumenSource {
  defaults?: ExperiencePrefsDefaults;
  locked?: string[];
  youPage?: YouPageSetting;
  experience?: unknown;
}

/**
 * Migrate pre-profiles Lumen config (`youPage`, `defaults`, `locked`) into an
 * initial editable profile when `/admin/lumen` has no `experience` block yet.
 */
export const migrateLegacyConfig = (
  adminConfig: LegacyLumenSource,
  defaultName = 'Standard'
): ExperienceConfig => {
  const normalized = normalizeExperienceConfig(adminConfig.experience);
  if (normalized && normalized.profiles.length > 0) return normalized;

  const base = cloneTemplateToProfile('standard', defaultName, []);
  const legacyYou = readYouPageSetting(adminConfig.youPage);
  if (legacyYou.hidePage) base.features.youPage.hidePage = true;
  for (const section of legacyYou.hideSections) {
    base.features.youPage.sections[section] = false;
  }

  const defaults = cloneDefaults(adminConfig.defaults);
  base.settings.defaults = defaults;

  const locked = Array.isArray(adminConfig.locked)
    ? adminConfig.locked.filter((key): key is string => typeof key === 'string')
    : [];
  const hiddenSet = new Set(base.settings.hidden);
  let lockedRowCount = 0;

  for (const key of locked) {
    if (key in PREF_TO_SETTING_ID) {
      hiddenSet.add(PREF_TO_SETTING_ID[key]);
    } else if (key.startsWith('rows.')) {
      const row = key.slice(5) as DiscoverRowKey;
      if (DISCOVER_ROW_KEYS.includes(row)) {
        lockedRowCount += 1;
        if (defaults.rows?.[row] === false) {
          base.features.discover.rows[row] = false;
        }
      }
    }
  }
  if (lockedRowCount === DISCOVER_ROW_KEYS.length) {
    hiddenSet.add('you-discover-rows');
  }
  if (locked.includes('hoverRequest') && defaults.hoverRequest === false) {
    base.features.requesting.quickRequest = false;
  }
  if (locked.includes('narratorChoice') && defaults.narratorChoice === false) {
    base.features.requesting.narratorChoice = false;
  }
  if (locked.includes('requestOptions') && defaults.requestOptions === false) {
    base.features.requesting.quickRequestOptions = false;
  }
  if (
    locked.includes('wholeSeriesDefault') &&
    defaults.wholeSeriesDefault === true
  ) {
    base.features.requesting.seasonPicker = false;
  }
  if (locked.includes('showBooks') && defaults.showBooks === false) {
    base.features.menu.books = false;
    base.features.menu.audiobooks = false;
  }

  base.settings.hidden = [...hiddenSet];

  return {
    profiles: [base],
    defaultProfileId: base.id,
    assignments: normalized?.assignments ?? {},
  };
};

export const mergeDefaults = (
  base: ExperiencePrefsDefaults,
  over: ExperiencePrefsDefaults | undefined
): ExperiencePrefsDefaults => {
  const merged = cloneDefaults(base);
  const patch = cloneDefaults(over);
  for (const key of [
    'narratorChoice',
    'hoverRequest',
    'wholeSeriesDefault',
    'showBooks',
    'requestOptions',
    'theme',
    'musicPlayer',
    'musicPreviews',
  ] as const) {
    if (patch[key] !== undefined) {
      (merged as Record<string, unknown>)[key] = patch[key];
    }
  }
  if (patch.rows) {
    merged.rows = { ...(merged.rows ?? {}), ...patch.rows };
  }
  return merged;
};

const applyLegacyRestrictions = (
  features: ExperienceFeatures,
  hiddenSettings: Set<string>,
  defaults: ExperiencePrefsDefaults,
  adminConfig: LegacyLumenSource
) => {
  const legacyYou = readYouPageSetting(adminConfig.youPage);
  if (legacyYou.hidePage) features.youPage.hidePage = true;
  for (const section of legacyYou.hideSections) {
    features.youPage.sections[section] = false;
  }
  if (adminConfig.defaults) {
    Object.assign(defaults, mergeDefaults(defaults, adminConfig.defaults));
  }
  if (Array.isArray(adminConfig.locked)) {
    for (const key of adminConfig.locked) {
      if (typeof key === 'string' && key in PREF_TO_SETTING_ID) {
        hiddenSettings.add(PREF_TO_SETTING_ID[key]);
      }
    }
  }
};

export const computeYouView = (
  youPage: ExperienceFeatures['youPage'],
  effectiveAdmin: boolean
): YouPageView => {
  const sections = allYouSections(true);
  if (effectiveAdmin) return { page: true, sections };
  for (const section of YOU_SECTIONS) {
    sections[section] = youPage.sections[section] !== false;
  }
  return {
    page: !youPage.hidePage,
    sections,
  };
};

/**
 * Convert a server `/api/v1/lumen/experience/me` response into a `ResolvedExperience`.
 * Profiles are presentation, never permission; legacy lumen-config fallbacks apply
 * only before any server profile has been configured.
 */
export const buildResolvedFromServerView = (
  raw: ServerExperienceView | null | undefined,
  options: {
    permissions?: unknown;
    legacyAdminConfig?: LegacyLumenSource;
  } = {}
): ResolvedExperience => {
  const userIsAdmin = seesWholeYouPage(options.permissions);
  if (userIsAdmin) {
    const full = EXPERIENCE_TEMPLATES.full;
    const features = full.features();
    return {
      source: 'template',
      templateId: 'full',
      profileId: null,
      profileName: full.fallbackName,
      isAdmin: true,
      isPreview: false,
      features,
      hiddenSettings: new Set<string>(),
      defaults: cloneDefaults(options.legacyAdminConfig?.defaults),
      youView: computeYouView(features.youPage, true),
    };
  }

  const configured = raw?.configured === true && isObjectRecord(raw.features);
  if (!configured) {
    const standard = EXPERIENCE_TEMPLATES.standard;
    const features = standard.features();
    const hiddenSettings = new Set<string>(standard.settings().hidden);
    const defaults = standard.settings().defaults;
    if (options.legacyAdminConfig) {
      applyLegacyRestrictions(
        features,
        hiddenSettings,
        defaults,
        options.legacyAdminConfig
      );
    }
    return {
      source: 'template',
      templateId: 'standard',
      profileId: null,
      profileName: standard.fallbackName,
      isAdmin: false,
      isPreview: false,
      features,
      hiddenSettings,
      defaults,
      youView: computeYouView(features.youPage, false),
    };
  }

  const templateId = isTemplateId(raw.templateId) ? raw.templateId : null;
  const baseFeatures = templateId
    ? EXPERIENCE_TEMPLATES[templateId].features()
    : EXPERIENCE_TEMPLATES.standard.features();
  const features = mergeFeatureLayer(baseFeatures, raw.features);
  // The server sends the effective rating limit; a missing limit means none,
  // never the template's default.
  const serverRating = isObjectRecord(raw.features?.contentRating)
    ? raw.features.contentRating
    : {};
  features.contentRating = {};
  if (
    typeof serverRating.maxMovie === 'string' &&
    (EXPERIENCE_MOVIE_RATING_LIMITS as readonly string[]).includes(
      serverRating.maxMovie
    )
  ) {
    features.contentRating.maxMovie =
      serverRating.maxMovie as ExperienceMovieRatingLimit;
  }
  if (
    typeof serverRating.maxTv === 'string' &&
    (EXPERIENCE_TV_RATING_LIMITS as readonly string[]).includes(
      serverRating.maxTv
    )
  ) {
    features.contentRating.maxTv =
      serverRating.maxTv as ExperienceTvRatingLimit;
  }
  const hiddenSettings = new Set(cleanHiddenList(raw.hiddenSettings));
  const defaults = cloneDefaults(raw.defaults);
  const profileName =
    typeof raw.profileName === 'string' && raw.profileName.trim()
      ? raw.profileName.trim()
      : EXPERIENCE_TEMPLATES.standard.fallbackName;

  return {
    source: raw.source === 'profile' ? 'profile' : 'template',
    templateId,
    profileId:
      typeof raw.profileId === 'string' && raw.profileId.trim()
        ? raw.profileId.trim()
        : null,
    profileName,
    isAdmin: false,
    isPreview: false,
    features,
    hiddenSettings,
    defaults,
    youView: computeYouView(features.youPage, false),
  };
};

/**
 * Resolve the effective experience for the current member or an active preview.
 * Order for non-admins:
 * 1) assigned profile -> 2) default profile -> 3) Standard template -> 4) person overrides.
 * Administrators (permission bit 2) always receive Full unless actively previewing.
 */
export const resolveExperience = (options: {
  adminConfig: LegacyLumenSource;
  permissions?: unknown;
  userId?: number | null;
  preview?: ExperiencePreviewTarget | null;
}): ResolvedExperience => {
  const { adminConfig, permissions, userId, preview } = options;
  const userIsAdmin = seesWholeYouPage(permissions);
  const experience = normalizeExperienceConfig(adminConfig.experience);
  const hasConfiguredProfiles = Boolean(
    experience && experience.profiles.length > 0
  );

  // Admins always get Full unless previewing a template, profile, or person.
  if (userIsAdmin && !preview) {
    const full = EXPERIENCE_TEMPLATES.full;
    const features = full.features();
    return {
      source: 'template',
      templateId: 'full',
      profileId: null,
      profileName: full.fallbackName,
      isAdmin: true,
      isPreview: false,
      features,
      hiddenSettings: new Set<string>(),
      defaults: cloneDefaults(adminConfig.defaults),
      youView: computeYouView(features.youPage, true),
    };
  }

  if (preview?.kind === 'template') {
    const def = EXPERIENCE_TEMPLATES[preview.templateId];
    const features = def.features();
    const settings = def.settings();
    return {
      source: 'template',
      templateId: preview.templateId,
      profileId: null,
      profileName: def.fallbackName,
      isAdmin: false,
      isPreview: true,
      features,
      hiddenSettings: new Set(settings.hidden),
      defaults: settings.defaults,
      youView: computeYouView(features.youPage, false),
    };
  }

  let profile: ExperienceProfile | undefined;
  let assignment: ExperienceAssignment | undefined;

  if (preview?.kind === 'profile') {
    profile =
      preview.draft ??
      experience?.profiles.find((p) => p.id === preview.profileId);
  } else {
    const targetUserId =
      preview?.kind === 'user' ? preview.userId : (userId ?? null);
    if (experience) {
      if (targetUserId != null) {
        assignment = experience.assignments[String(targetUserId)];
        if (assignment) {
          profile = experience.profiles.find(
            (p) => p.id === assignment!.profileId
          );
          if (!profile && isTemplateId(assignment.profileId)) {
            const tpl = EXPERIENCE_TEMPLATES[assignment.profileId];
            profile = {
              id: tpl.id,
              name: tpl.fallbackName,
              basedOn: tpl.id,
              features: tpl.features(),
              settings: tpl.settings(),
            };
          }
        }
      }
      if (!profile && experience.defaultProfileId) {
        profile = experience.profiles.find(
          (p) => p.id === experience.defaultProfileId
        );
      }
      if (!profile) {
        profile = experience.profiles[0];
      }
    }
  }

  if (!profile) {
    const standard = EXPERIENCE_TEMPLATES.standard;
    const features = standard.features();
    const hiddenSettings = new Set(standard.settings().hidden);
    const defaults = standard.settings().defaults;
    if (!hasConfiguredProfiles) {
      applyLegacyRestrictions(features, hiddenSettings, defaults, adminConfig);
    }
    return {
      source: 'template',
      templateId: 'standard',
      profileId: null,
      profileName:
        preview?.kind === 'user' ? preview.displayName : standard.fallbackName,
      isAdmin: false,
      isPreview: Boolean(preview),
      features,
      hiddenSettings,
      defaults,
      youView: computeYouView(features.youPage, false),
    };
  }

  let features = cloneFeatures(profile.features);
  const hiddenSettings = new Set(profile.settings.hidden);
  let defaults = cloneDefaults(profile.settings.defaults);

  if (assignment?.overrides) {
    const { overrides } = assignment;
    if (overrides.features) {
      features = mergeFeatureLayer(features, overrides.features);
    }
    if (overrides.hidden) {
      for (const id of overrides.hidden) hiddenSettings.add(id);
    }
    if (overrides.shown) {
      for (const id of overrides.shown) hiddenSettings.delete(id);
    }
    if (overrides.defaults) {
      defaults = mergeDefaults(defaults, overrides.defaults);
    }
  }

  return {
    source: 'profile',
    templateId: profile.basedOn,
    profileId: profile.id,
    profileName: preview?.kind === 'user' ? preview.displayName : profile.name,
    isAdmin: false,
    isPreview: Boolean(preview),
    features,
    hiddenSettings,
    defaults,
    youView: computeYouView(features.youPage, false),
  };
};

/**
 * Count how many individual feature, hidden-setting, or default overrides
 * an assignment changes relative to its base profile.
 */
export const countAssignmentChanges = (
  assignment: ExperienceAssignment | undefined,
  baseProfile: ExperienceProfile | undefined
): number => {
  const overrides = assignment?.overrides;
  if (!overrides || !baseProfile) return 0;
  let count = 0;

  const f = overrides.features;
  if (f?.menu) {
    for (const [k, v] of Object.entries(f.menu)) {
      if (
        typeof v === 'boolean' &&
        v !== baseProfile.features.menu[k as ExperienceMenuKey]
      ) {
        count += 1;
      }
    }
  }
  if (f?.discover) {
    if (f.discover.rows) {
      for (const [k, v] of Object.entries(f.discover.rows)) {
        if (
          typeof v === 'boolean' &&
          v !== baseProfile.features.discover.rows[k as DiscoverRowKey]
        ) {
          count += 1;
        }
      }
    }
    for (const k of [
      'configuredShelves',
      'bookShelves',
      'ratingsPopover',
    ] as const) {
      if (
        typeof f.discover[k] === 'boolean' &&
        f.discover[k] !== baseProfile.features.discover[k]
      ) {
        count += 1;
      }
    }
  }
  if (f?.requesting) {
    for (const k of [
      'serverQualityPicker',
      'seasonPicker',
      'narratorChoice',
      'quickRequest',
      'quickRequestOptions',
    ] as const) {
      if (
        typeof f.requesting[k] === 'boolean' &&
        f.requesting[k] !== baseProfile.features.requesting[k]
      ) {
        count += 1;
      }
    }
  }
  if (f?.youPage) {
    if (
      typeof f.youPage.hidePage === 'boolean' &&
      f.youPage.hidePage !== baseProfile.features.youPage.hidePage
    ) {
      count += 1;
    }
    if (f.youPage.sections) {
      for (const [k, v] of Object.entries(f.youPage.sections)) {
        if (
          typeof v === 'boolean' &&
          v !== baseProfile.features.youPage.sections[k as YouSection]
        ) {
          count += 1;
        }
      }
    }
  }
  if (f?.contentRating) {
    if ('maxMovie' in f.contentRating) {
      const nextVal = f.contentRating.maxMovie ?? undefined;
      if (nextVal !== baseProfile.features.contentRating?.maxMovie) {
        count += 1;
      }
    }
    if ('maxTv' in f.contentRating) {
      const nextVal = f.contentRating.maxTv ?? undefined;
      if (nextVal !== baseProfile.features.contentRating?.maxTv) {
        count += 1;
      }
    }
  }
  if (f?.requestTypes) {
    for (const [k, v] of Object.entries(f.requestTypes)) {
      if (
        typeof v === 'boolean' &&
        v !== baseProfile.features.requestTypes[k as ExperienceRequestTypeKey]
      ) {
        count += 1;
      }
    }
  }

  const baseHidden = new Set(baseProfile.settings.hidden);
  for (const id of overrides.hidden ?? []) {
    if (!baseHidden.has(id)) count += 1;
  }
  for (const id of overrides.shown ?? []) {
    if (baseHidden.has(id)) count += 1;
  }

  if (overrides.defaults) {
    for (const [k, v] of Object.entries(overrides.defaults)) {
      if (k === 'rows' && isObjectRecord(v)) {
        for (const [r, rv] of Object.entries(v)) {
          if (
            typeof rv === 'boolean' &&
            rv !== baseProfile.settings.defaults.rows?.[r as DiscoverRowKey]
          ) {
            count += 1;
          }
        }
      } else if (
        v !== undefined &&
        v !== (baseProfile.settings.defaults as Record<string, unknown>)[k]
      ) {
        count += 1;
      }
    }
  }

  return count;
};

/**
 * Compute per-profile member counts across a user list (ignoring admins unless explicitly wanted,
 * because admins always see Full).
 */
export const countUsersPerProfile = (
  users: readonly { id: number; permissions: number }[],
  experience: ExperienceConfig | undefined
): Record<string, number> => {
  const counts: Record<string, number> = {};
  if (!experience || !experience.profiles.length) return counts;
  for (const profile of experience.profiles) counts[profile.id] = 0;
  const fallbackId = experience.defaultProfileId || experience.profiles[0].id;
  for (const user of users) {
    if (seesWholeYouPage(user.permissions)) continue;
    const assigned = experience.assignments[String(user.id)]?.profileId;
    const effectiveId =
      assigned && Object.hasOwn(counts, assigned) ? assigned : fallbackId;
    counts[effectiveId] = (counts[effectiveId] ?? 0) + 1;
  }
  return counts;
};

export const isUserJoinedThisMonth = (
  createdAt: string | undefined,
  referenceDate: Date = new Date()
): boolean => {
  if (!createdAt) return false;
  const parsed = new Date(createdAt);
  if (Number.isNaN(parsed.getTime())) return false;
  return (
    parsed.getUTCFullYear() === referenceDate.getUTCFullYear() &&
    parsed.getUTCMonth() === referenceDate.getUTCMonth()
  );
};

export const countDiscoverRows = (
  features: ExperienceFeatures
): { visible: number; total: number } => {
  const values = Object.values(features.discover.rows);
  return {
    visible: values.filter(Boolean).length,
    total: values.length,
  };
};

export const sanitizePreviewReturnTo = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (
    !trimmed ||
    trimmed.length > 512 ||
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    Array.from(trimmed).some((char) => char.charCodeAt(0) < 32)
  ) {
    return undefined;
  }
  return trimmed;
};

export const parsePreviewTarget = (
  raw: unknown
): ExperiencePreviewTarget | null => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const returnTo = sanitizePreviewReturnTo(obj.returnTo);
  if (
    obj.kind === 'template' &&
    typeof obj.templateId === 'string' &&
    Object.hasOwn(EXPERIENCE_TEMPLATES, obj.templateId)
  ) {
    return returnTo
      ? {
          kind: 'template',
          templateId: obj.templateId as ExperienceTemplateId,
          returnTo,
        }
      : {
          kind: 'template',
          templateId: obj.templateId as ExperienceTemplateId,
        };
  }
  if (
    obj.kind === 'profile' &&
    typeof obj.profileId === 'string' &&
    obj.profileId
  ) {
    const normalizedDraft = obj.draft
      ? normalizeExperienceConfig({
          profiles: [obj.draft],
          defaultProfileId: obj.profileId,
          assignments: {},
        })?.profiles[0]
      : undefined;
    return {
      kind: 'profile',
      profileId: obj.profileId,
      ...(normalizedDraft ? { draft: normalizedDraft } : {}),
      ...(returnTo ? { returnTo } : {}),
    };
  }
  if (
    obj.kind === 'user' &&
    typeof obj.userId === 'number' &&
    Number.isSafeInteger(obj.userId) &&
    obj.userId > 0 &&
    typeof obj.displayName === 'string'
  ) {
    return {
      kind: 'user',
      userId: obj.userId,
      displayName: obj.displayName,
      ...(returnTo ? { returnTo } : {}),
    };
  }
  return null;
};

export const parsePreviewTargetJson = (
  raw: string | null
): ExperiencePreviewTarget | null => {
  if (!raw) return null;
  try {
    return parsePreviewTarget(JSON.parse(raw));
  } catch {
    return null;
  }
};
