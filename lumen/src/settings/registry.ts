import type { ExperienceFeatures } from '../experience.ts';
import type { YouPageView, YouSection } from '../youPage.ts';

export const ADMIN_SECTIONS = [
  'Overview & setup',
  'People & access',
  'Requests & categories',
  'Media servers & players',
  'Apps & services',
  'Downloads & indexers',
  'Discovery & metadata',
  'Member experience',
  'Notifications',
  'System',
] as const;

export const YOU_SEARCH_SECTIONS = [
  'Account',
  'Look & language',
  'Requests',
  'Notifications',
  'Linked accounts',
  'Playback',
  'Privacy',
] as const;

export type AdminSection = (typeof ADMIN_SECTIONS)[number];
export type YouSearchSection = (typeof YOU_SEARCH_SECTIONS)[number];
export type SettingsSearchSection = AdminSection | YouSearchSection;
export type SettingsAudience = 'admin' | 'everyone';
export type SettingsScope = 'admin' | 'you';

export const SECTION_KEYS: Record<SettingsSearchSection, string> = {
  'Overview & setup': 'lumen.settingsSearch.section.overviewSetup',
  'People & access': 'lumen.settingsSearch.section.peopleAccess',
  'Requests & categories': 'lumen.settingsSearch.section.requestsCategories',
  'Media servers & players': 'lumen.settingsSearch.section.mediaServersPlayers',
  'Apps & services': 'lumen.settingsSearch.section.appsServices',
  'Downloads & indexers': 'lumen.settingsSearch.section.downloadsIndexers',
  'Discovery & metadata': 'lumen.settingsSearch.section.discoveryMetadata',
  'Member experience': 'lumen.settingsSearch.section.memberExperience',
  Notifications: 'lumen.settingsSearch.section.notifications',
  System: 'lumen.settingsSearch.section.system',
  Account: 'lumen.settingsSearch.section.account',
  'Look & language': 'lumen.settingsSearch.section.lookLanguage',
  Requests: 'lumen.settingsSearch.section.requests',
  'Linked accounts': 'lumen.settingsSearch.section.linkedAccounts',
  Playback: 'lumen.settingsSearch.section.playback',
  Privacy: 'lumen.settingsSearch.section.privacy',
};

export interface SettingsEntry {
  id: string;
  title: string;
  titleKey: string;
  help: string;
  helpKey: string;
  keywords: readonly string[];
  path: string;
  anchor: string;
  section: SettingsSearchSection;
  audience: SettingsAudience;
  scope: SettingsScope;
  youSection?: YouSection;
}

const helpKeyFor = (id: string) => `lumen.settingsSearch.help.${id}`;
const titleKeyFor = (id: string) => `lumen.settingsSearch.title.${id}`;

const entry = (
  id: string,
  title: string,
  titleKey: string,
  help: string,
  keywords: readonly string[],
  path: string,
  anchor: string,
  section: SettingsSearchSection,
  audience: SettingsAudience,
  scope: SettingsScope,
  youSection?: YouSection
): SettingsEntry => ({
  id,
  title,
  titleKey,
  help,
  helpKey: helpKeyFor(id),
  keywords,
  path,
  anchor,
  section,
  audience,
  scope,
  ...(youSection ? { youSection } : {}),
});

export const SETTINGS_REGISTRY: readonly SettingsEntry[] = [
  // === YOU: Account ===
  entry(
    'you-my-profile',
    'My Profile',
    'lumen.me.myProfile',
    'View your household profile, request limits, and recent playback activity.',
    ['profile', 'household', 'avatar', 'bio', 'activity', 'me'],
    '/household/me',
    '',
    'Account',
    'everyone',
    'you'
  ),
  entry(
    'you-account-settings',
    'Account Settings',
    'lumen.me.accountSettings',
    'Open your full account profile, language, request folders, and password page.',
    ['account', 'profile', 'user settings', 'general settings'],
    '/me/account',
    'general',
    'Account',
    'everyone',
    'you'
  ),
  entry(
    'you-display-name',
    'Display Name',
    'components.UserProfile.UserSettings.UserGeneralSettings.displayName',
    'Change the display name shown on your profile and requests.',
    ['username', 'name', 'alias', 'display name', 'rename'],
    '/me/account',
    'account-username',
    'Account',
    'everyone',
    'you'
  ),
  entry(
    'you-email',
    'Email',
    'components.UserProfile.UserSettings.UserGeneralSettings.email',
    'Update the email address associated with your local account.',
    ['email', 'mail', 'address', 'contact'],
    '/me/account',
    'account-email',
    'Account',
    'everyone',
    'you'
  ),

  // === YOU: Look & language ===
  entry(
    'you-theme',
    'Theme',
    'lumen.me.theme',
    'Switch Lumen between Dark, Light, or your device theme preference.',
    ['theme', 'dark', 'light', 'device', 'appearance', 'color mode'],
    '/me',
    'theme',
    'Look & language',
    'everyone',
    'you',
    'appearance'
  ),
  entry(
    'you-card-title-view',
    'Card Titles Quick Toggle',
    'lumen.cards.titleView',
    'Choose whether titles on poster cards show only on hover or always.',
    ['poster', 'titles', 'cards', 'labels', 'hover', 'always'],
    '/me',
    'card-title-view',
    'Look & language',
    'everyone',
    'you',
    'appearance'
  ),
  entry(
    'you-display-language',
    'Display Language',
    'components.UserProfile.UserSettings.UserGeneralSettings.applanguage',
    'Pick the language used across Lumen menus, buttons, and messages.',
    ['locale', 'language', 'english', 'french', 'arabic', 'translation', 'rtl'],
    '/me/account',
    'display-language',
    'Look & language',
    'everyone',
    'you'
  ),
  entry(
    'you-metadata-language',
    'Metadata Language Code',
    'components.UserProfile.UserSettings.UserGeneralSettings.metadataLanguage',
    'Override the metadata language code used for media descriptions.',
    ['metadata language', 'tmdb', 'locale', 'descriptions', 'overview'],
    '/me/account',
    'account-metadata-locale',
    'Look & language',
    'everyone',
    'you'
  ),
  entry(
    'you-regional-format',
    'Regional Format Code',
    'components.UserProfile.UserSettings.UserGeneralSettings.formatRegion',
    'Set a two-letter country code for personal date and number formatting.',
    ['region', 'date format', 'country code', 'formatting', 'locale'],
    '/me/account',
    'account-format-region',
    'Look & language',
    'everyone',
    'you'
  ),
  entry(
    'you-discover-region',
    'Discover Region',
    'components.UserProfile.UserSettings.UserGeneralSettings.discoverRegion',
    'Filter Discover rows by releases in a specific country or region.',
    ['discover region', 'country', 'catalog', 'filter'],
    '/me/account',
    'account-discover-region',
    'Look & language',
    'everyone',
    'you'
  ),
  entry(
    'you-streaming-region',
    'Streaming Region',
    'components.UserProfile.UserSettings.UserGeneralSettings.streamingRegion',
    'Choose the country used when showing streaming availability providers.',
    ['streaming country', 'watch providers', 'where to watch', 'region'],
    '/me/account',
    'account-streaming-region',
    'Look & language',
    'everyone',
    'you'
  ),
  entry(
    'you-discover-language',
    'Discover Language',
    'components.UserProfile.UserSettings.UserGeneralSettings.originallanguage',
    'Filter Discover titles by original spoken language.',
    ['original language', 'discover language', 'spoken language', 'audio'],
    '/me/account',
    'account-original-language',
    'Look & language',
    'everyone',
    'you'
  ),
  entry(
    'you-preferred-language-all',
    'Preferred Language for All Media',
    'components.UserProfile.UserSettings.UserGeneralSettings.preferredLanguageAll',
    'Set your default preferred language for titles and descriptions.',
    ['preferred language', 'media language', 'default language', 'all media'],
    '/me/account',
    'preferred-language-all',
    'Look & language',
    'everyone',
    'you'
  ),
  entry(
    'you-preferred-language-overrides',
    'Per-Media Preferred Languages',
    titleKeyFor('you-preferred-language-overrides'),
    'Override your preferred metadata language separately for movies, series, music, or books.',
    ['movie language', 'series language', 'music language', 'book language'],
    '/me/account',
    'preferred-language-movie',
    'Look & language',
    'everyone',
    'you'
  ),
  entry(
    'you-card-titles-detail',
    'Card Title Preferences',
    'components.UserProfile.UserSettings.UserGeneralSettings.cardTextVisibility',
    'Control poster title visibility individually for movies, series, albums, and books.',
    ['card text', 'poster titles', 'movie cards', 'album cards', 'book cards'],
    '/me/account',
    'card-titles',
    'Look & language',
    'everyone',
    'you'
  ),
  entry(
    'you-book-home-sections',
    'Book and Audiobook Home Sections',
    'lumen.account.bookSections.title',
    'Choose and reorder the book and audiobook rows shown on Discover.',
    ['books', 'audiobooks', 'discover rows', 'home sections', 'reading'],
    '/me/account',
    'book-home-sections',
    'Look & language',
    'everyone',
    'you'
  ),
  entry(
    'you-discover-rows',
    'Discover Rows',
    'lumen.me.discoverRows',
    'Show or hide individual shelves on the Discover home screen.',
    ['discover', 'rows', 'shelves', 'trending', 'popular', 'upcoming', 'plex'],
    '/me',
    'discover-rows',
    'Look & language',
    'everyone',
    'you',
    'discoverRows'
  ),
  entry(
    'you-reset-preferences',
    'Reset Personal Preferences',
    'lumen.me.resetDefaults',
    'Restore your Lumen theme, playback, requesting, and Discover row preferences to defaults.',
    ['reset', 'restore', 'defaults', 'clear preferences', 'factory reset'],
    '/me',
    'reset-preferences',
    'Look & language',
    'everyone',
    'you',
    'discoverRows'
  ),
  entry(
    'you-advanced-theme-overrides',
    'Advanced Theme Overrides',
    'pages.profile.advancedTheme.title',
    'Customize per-token CSS theme colors or apply a built-in theme preset.',
    ['theme preset', 'colors', 'accent', 'css', 'palette', 'customize theme'],
    '/me/account',
    'advanced-theme',
    'Look & language',
    'admin',
    'you'
  ),

  // === YOU: Requests ===
  entry(
    'you-quick-request',
    'Quick Request on Posters',
    'lumen.me.quickRequestTitle',
    'Show a quick request button directly on media posters without opening the details page.',
    ['quick request', 'poster', 'hover', 'one click request'],
    '/me',
    'hover-request',
    'Requests',
    'everyone',
    'you',
    'requesting'
  ),
  entry(
    'you-whole-series',
    'Request Whole Series by Default',
    'lumen.me.wholeSeriesTitle',
    'Request every season of a TV show by default instead of picking seasons manually.',
    ['tv', 'series', 'seasons', 'whole series', 'all seasons'],
    '/me',
    'whole-series-default',
    'Requests',
    'everyone',
    'you',
    'requesting'
  ),
  entry(
    'you-narrator-choice',
    'Choose Audiobook Narrators',
    'lumen.me.narratorTitle',
    'Prompt to pick a preferred narrator when requesting an audiobook.',
    ['audiobooks', 'narrator', 'voice', 'edition'],
    '/me',
    'narrator-choice',
    'Requests',
    'everyone',
    'you',
    'requesting'
  ),
  entry(
    'you-request-options',
    'Choose Server and Folder on Quick Requests',
    'lumen.me.requestOptionsTitle',
    'Ask which server, quality profile, and root folder to use on quick requests.',
    ['root folder', 'quality profile', 'server', 'quick request', '4k'],
    '/me',
    'request-options',
    'Requests',
    'everyone',
    'you',
    'requesting'
  ),
  entry(
    'you-show-books',
    'Show Books and Audiobooks',
    'lumen.me.showBooksTitle',
    'Include books and audiobooks across Discover and search in Lumen.',
    ['books', 'audiobooks', 'ebooks', 'hide books'],
    '/me',
    'show-books',
    'Requests',
    'everyone',
    'you',
    'requesting'
  ),
  entry(
    'you-request-limits',
    'Request Limits',
    'lumen.requestLimits.title',
    'Check how many movie, TV, and book requests remain in your current quota period.',
    ['quota', 'limits', 'remaining requests', 'allowance', 'cap'],
    '/me',
    'request-limits',
    'Requests',
    'everyone',
    'you',
    'requestLimits'
  ),
  entry(
    'you-streaming-subscriptions',
    'Streaming Subscriptions',
    'lumen.account.streamingSubscriptions',
    'Pick streaming services you already subscribe to for request availability rules.',
    [
      'streaming',
      'netflix',
      'disney',
      'prime',
      'hulu',
      'subscriptions',
      'providers',
    ],
    '/me/account',
    'streaming-subscriptions',
    'Requests',
    'everyone',
    'you'
  ),
  entry(
    'you-request-root-folders',
    'Default Request Folders',
    'lumen.account.rootFoldersTitle',
    'Choose your preferred destination root folder per media service.',
    [
      'root folder',
      'download folder',
      'destination',
      'radarr',
      'sonarr',
      'path',
    ],
    '/me/account',
    'request-root-folders',
    'Requests',
    'everyone',
    'you'
  ),
  entry(
    'you-request-destinations',
    'Default Request Destinations',
    'lumen.account.requestDestinationDefaultsTitle',
    'Choose which connected service receives requests in each category. Other configured services remain available in request options.',
    [
      'default service',
      'request destination',
      'radarr',
      'sonarr',
      'readarr',
      'bookorbit',
      'aurral',
      'mylar',
      'sports',
    ],
    '/me/account',
    'request-destination-defaults',
    'Requests',
    'everyone',
    'you'
  ),
  entry(
    'you-import-lists',
    'External Request Lists',
    'lumen.account.external.title',
    'Connect IMDb watchlists, Goodreads shelves, or Hardcover lists to auto-request titles.',
    [
      'imdb',
      'goodreads',
      'hardcover',
      'import list',
      'csv',
      'sync list',
      'watchlist',
    ],
    '/me/account',
    'import-lists',
    'Requests',
    'everyone',
    'you',
    'importLists'
  ),
  entry(
    'you-watchlist-sync',
    'Auto-Request Watchlists',
    titleKeyFor('you-watchlist-sync'),
    'Automatically request movies, shows, music, books, comics, or magazines you add to watchlists.',
    ['plex watchlist', 'auto request', 'watchlist sync', 'automatic requests'],
    '/me/account',
    'watchlist-sync-movies',
    'Requests',
    'everyone',
    'you'
  ),
  entry(
    'you-tv-first-episode',
    'First Episode Only',
    titleKeyFor('you-tv-first-episode'),
    'Request episode one only for regular season requests.',
    ['first episode', 'episode one', 'season requests', 'tv requests'],
    '/me/account',
    'tv-first-episode-only',
    'Requests',
    'everyone',
    'you',
    'requesting'
  ),
  entry(
    'you-tv-watch-gate',
    'Previous-Season Watch Requirement',
    'components.UserProfile.UserSettings.UserTvSeasonWatchGateAccess.title',
    'Manage whether later TV seasons require finishing earlier seasons first.',
    ['tv requests', 'watch gate', 'season lock', 'previous season', 'tv'],
    '/me/account/tv-requests',
    'tv-watch-gate',
    'Requests',
    'everyone',
    'you'
  ),
  entry(
    'you-tv-episode-queue',
    'Episode Queue Defaults',
    'components.UserProfile.UserSettings.UserEpisodeQueueSettings.title',
    'Set how many upcoming episodes stay queued automatically during TV playback.',
    ['episode queue', 'watch ahead', 'upcoming episodes', 'tv playback'],
    '/me/account/tv-requests',
    'episode-queue',
    'Requests',
    'everyone',
    'you'
  ),

  // === YOU: Notifications ===
  entry(
    'you-notifications',
    'Notification Settings',
    'components.UserProfile.UserSettings.menuNotifications',
    'Choose which personal alerts you receive and configure delivery channels.',
    ['notifications', 'alerts', 'events', 'messages'],
    '/me/account/notifications',
    '',
    'Notifications',
    'everyone',
    'you'
  ),
  entry(
    'you-notification-email',
    'Email Notifications',
    'components.Settings.Notifications.email',
    'Select which request and media events trigger email notifications.',
    ['email', 'mail', 'smtp', 'alerts'],
    '/me/account/notifications',
    'notification-email',
    'Notifications',
    'everyone',
    'you'
  ),
  entry(
    'you-notification-openpgp',
    'OpenPGP Public Key',
    'components.Settings.Notifications.pgpPublicKey',
    'Add an OpenPGP public key to encrypt outgoing notification emails.',
    ['pgp', 'openpgp', 'gpg', 'encrypt email', 'public key'],
    '/me/account/notifications',
    'notification-openpgp',
    'Notifications',
    'everyone',
    'you'
  ),
  entry(
    'you-notification-discord',
    'Discord Notifications',
    titleKeyFor('you-notification-discord'),
    'Configure personal Discord user ID mentions and notification events.',
    ['discord', 'dm', 'mention', 'alerts'],
    '/me/account/notifications',
    'notification-discord',
    'Notifications',
    'everyone',
    'you'
  ),
  entry(
    'you-notification-telegram',
    'Telegram Notifications',
    titleKeyFor('you-notification-telegram'),
    'Link your Telegram chat ID and choose which notifications are delivered.',
    ['telegram', 'chat id', 'bot', 'silent'],
    '/me/account/notifications',
    'notification-telegram',
    'Notifications',
    'everyone',
    'you'
  ),
  entry(
    'you-notification-pushbullet',
    'Pushbullet Notifications',
    titleKeyFor('you-notification-pushbullet'),
    'Enter your Pushbullet access token and notification event preferences.',
    ['pushbullet', 'push', 'token'],
    '/me/account/notifications',
    'notification-pushbullet',
    'Notifications',
    'everyone',
    'you'
  ),
  entry(
    'you-notification-pushover',
    'Pushover Notifications',
    titleKeyFor('you-notification-pushover'),
    'Configure your Pushover keys, alert sound, and notification triggers.',
    ['pushover', 'sound', 'push', 'mobile alert'],
    '/me/account/notifications',
    'notification-pushover',
    'Notifications',
    'everyone',
    'you'
  ),
  entry(
    'you-notification-webpush',
    'Browser Push Notifications',
    'components.Settings.Notifications.webpush',
    'Subscribe this browser and manage devices receiving Web Push alerts.',
    ['webpush', 'browser notifications', 'push', 'devices'],
    '/me/account/notifications',
    'notification-webpush',
    'Notifications',
    'everyone',
    'you'
  ),

  // === YOU: Linked accounts ===
  entry(
    'you-linked-accounts',
    'Sign-in Methods',
    'lumen.account.linked.signInMethods',
    'View or unlink external providers and media server accounts connected for sign-in.',
    ['linked accounts', 'plex', 'jellyfin', 'emby', 'sso', 'oidc', 'unlink'],
    '/me/account/linked-accounts',
    'sign-in-methods',
    'Linked accounts',
    'everyone',
    'you'
  ),
  entry(
    'you-link-media-server',
    'Link Media Server Account',
    titleKeyFor('you-link-media-server'),
    'Connect your Plex or Jellyfin account to this profile for single sign-on.',
    ['link plex', 'link jellyfin', 'quick connect', 'connect media server'],
    '/me/account/linked-accounts',
    'link-media-server',
    'Linked accounts',
    'everyone',
    'you'
  ),
  entry(
    'you-link-identity-provider',
    'Link an Identity Provider',
    'components.UserProfile.UserSettings.UserLinkedAccountsSettings.linkIdentityProvider',
    'Associate an OpenID Connect identity provider with your account.',
    ['oidc', 'openid', 'authentik', 'keycloak', 'sso'],
    '/me/account/linked-accounts',
    'link-identity-provider',
    'Linked accounts',
    'everyone',
    'you'
  ),
  entry(
    'you-tracking-accounts',
    'Tracking Accounts',
    'lumen.discoveryAccounts.heading',
    'Connect Trakt, AniList, or Simkl to sync watch history and discovery ratings.',
    ['trakt', 'anilist', 'simkl', 'tracking', 'scrobble', 'sync'],
    '/me/account/linked-accounts',
    'tracking-accounts',
    'Linked accounts',
    'everyone',
    'you'
  ),

  // === YOU: Playback ===
  entry(
    'you-music-player',
    'Music Player App',
    'lumen.music.whenYouPressPlay',
    'Choose which app opens when you press Play on tracks and albums.',
    ['music', 'play', 'plexamp', 'plex', 'aurral', 'hearth', 'audio'],
    '/me',
    'music-player',
    'Playback',
    'everyone',
    'you',
    'play'
  ),
  entry(
    'you-music-previews',
    '30-Second Music Previews',
    'lumen.music.previews',
    'Enable short audio previews before requesting music albums.',
    ['previews', 'sample', 'audio', '30 second', 'music'],
    '/me',
    'music-previews',
    'Playback',
    'everyone',
    'you',
    'play'
  ),

  // === YOU: Privacy ===
  entry(
    'you-password',
    'Password',
    'components.UserProfile.UserSettings.menuChangePass',
    'Set or change your local SeerrNG sign-in password.',
    ['password', 'security', 'credentials', 'login', 'change password'],
    '/me/account',
    'password',
    'Privacy',
    'everyone',
    'you'
  ),
  entry(
    'you-client-tokens',
    'Create Client Token',
    'lumen.clientTokens.createToken',
    'Generate scoped personal API tokens for companion apps or scripts.',
    ['token', 'api key', 'pat', 'companion', 'client token', 'auth'],
    '/me/account/client-tokens',
    'create-token',
    'Privacy',
    'everyone',
    'you'
  ),
  entry(
    'you-saved-client-tokens',
    'Saved Client Tokens',
    'lumen.clientTokens.yourTokens',
    'Review active client tokens and revoke any you no longer trust.',
    ['revoke token', 'active tokens', 'expiration', 'security'],
    '/me/account/client-tokens',
    'your-tokens',
    'Privacy',
    'everyone',
    'you'
  ),
  entry(
    'you-permissions-view',
    'Account Permissions',
    'components.UserProfile.UserSettings.menuPermissions',
    'Inspect the permissions granted to your account by an administrator.',
    ['permissions', 'role', 'access', 'rights'],
    '/me/account',
    'account-permissions',
    'Privacy',
    'everyone',
    'you'
  ),
  entry(
    'you-maturity-controls',
    'Maturity Controls',
    'components.UserProfile.UserSettings.menuMaturityControls',
    'Configure content rating restrictions and adult-content access for this account.',
    ['maturity', 'age gate', 'parental controls', 'ratings', 'restricted'],
    '/me/account',
    'maturity-controls',
    'Privacy',
    'admin',
    'you'
  ),
  entry(
    'you-media-server-info',
    'Connected Media Server',
    titleKeyFor('you-media-server-info'),
    'See which media server instance is configured for your account.',
    ['media server', 'plex', 'jellyfin', 'emby', 'server name'],
    '/me',
    'media-server-info',
    'Privacy',
    'everyone',
    'you',
    'more'
  ),

  // === ADMIN: Overview & setup ===
  entry(
    'admin-setup-guide',
    'Setup Guide',
    'lumen.admin.dest.setupGuide',
    'Track live completion steps for media server, request services, users, experience, and notifications.',
    ['setup', 'wizard', 'onboarding', 'first time', 'guide', 'checklist'],
    '/admin',
    'setup-checklist',
    'Overview & setup',
    'admin',
    'admin'
  ),
  entry(
    'admin-general',
    'General Settings',
    'lumen.admin.dest.general',
    'Configure your instance title, public URL, sign-in methods, and interface defaults.',
    ['general', 'main', 'instance', 'server settings'],
    '/admin/general',
    'application',
    'Overview & setup',
    'admin',
    'admin'
  ),
  entry(
    'admin-application-title',
    'Application Title',
    'lumen.adminGeneral.field.applicationTitle',
    'Set the server title shown in titles, emails, and headers.',
    ['server name', 'app title', 'branding', 'site name'],
    '/admin/general',
    'application-title',
    'Overview & setup',
    'admin',
    'admin'
  ),
  entry(
    'admin-application-url',
    'Application URL',
    'lumen.adminGeneral.field.applicationUrl',
    'Set the public base URL included in emails, invitations, and notification links.',
    ['public url', 'domain', 'base url', 'links', 'external url'],
    '/admin/general',
    'application-url',
    'Overview & setup',
    'admin',
    'admin'
  ),
  entry(
    'admin-youtube-url',
    'Custom YouTube URL',
    'lumen.adminGeneral.field.youtubeUrl',
    'Route trailer links through a self-hosted Invidious or YouTube frontend URL.',
    ['youtube', 'trailers', 'invidious', 'video proxy'],
    '/admin/general',
    'youtube-url',
    'Overview & setup',
    'admin',
    'admin'
  ),
  entry(
    'admin-default-interface',
    'Default Interface',
    'lumen.adminGeneral.defaultInterface',
    'Pick whether visitors land on Full SeerrNG, Bundled Lumen, or Standalone Lumen.',
    ['frontend', 'lumen', 'default ui', 'interface', 'companion'],
    '/admin/general',
    'default-interface',
    'Overview & setup',
    'admin',
    'admin'
  ),
  entry(
    'admin-enforce-default-frontend',
    'Enforce Default Interface',
    'lumen.adminGeneral.switch.enforceDefaultFrontend',
    'Redirect all visitors to the configured default interface instead of letting them switch.',
    ['enforce frontend', 'redirect', 'force lumen', 'interface lock'],
    '/admin/general',
    'enforce-default-frontend',
    'Overview & setup',
    'admin',
    'admin'
  ),
  entry(
    'admin-lock-lumen-non-admins',
    'Keep Non-Administrators in Lumen',
    'lumen.adminGeneral.switch.lockLumenForNonAdmins',
    'Redirect signed-out visitors and non-administrators from classic SeerrNG pages to bundled Lumen, and hide the SeerrNG links on the sign-in page.',
    [
      'lock lumen',
      'hide full ui',
      'non-admin',
      'sign-in links',
      'open full seerrng',
      'more sign-in options',
      'login redirect',
    ],
    '/admin/general',
    'lock-lumen-for-non-admins',
    'Overview & setup',
    'admin',
    'admin'
  ),
  entry(
    'admin-other-users-availability',
    'Other Users’ Availability',
    'lumen.adminGeneral.otherAvailability',
    'Control whether members can see availability requested by other accounts.',
    ['privacy', 'availability', 'shared', 'other users'],
    '/admin/general',
    'other-users-availability',
    'Overview & setup',
    'admin',
    'admin'
  ),
  entry(
    'admin-cache-images',
    'Enable Image Cache',
    'lumen.adminGeneral.switch.cacheImages',
    'Proxy and cache TMDB posters and avatars locally on the SeerrNG server.',
    ['image cache', 'posters', 'tmdb proxy', 'disk'],
    '/admin/general',
    'cache-images',
    'Overview & setup',
    'admin',
    'admin'
  ),
  entry(
    'admin-version-check',
    'Check for Updates',
    'lumen.adminGeneral.switch.versionCheck',
    'Periodically check GitHub releases for newer versions of SeerrNG.',
    ['updates', 'release check', 'version', 'upgrade'],
    '/admin/general',
    'version-check',
    'Overview & setup',
    'admin',
    'admin'
  ),
  entry(
    'admin-api-key',
    'Application API Key',
    'lumen.adminGeneral.apiKey.title',
    'View, copy, or regenerate the server-wide API key used by automation tools.',
    ['api key', 'token', 'integrations', 'webhook', 'regenerate'],
    '/admin/general',
    'apiKey',
    'Overview & setup',
    'admin',
    'admin'
  ),
  entry(
    'admin-spotify-import',
    'Spotify Playlist Import',
    'lumen.adminGeneral.spotify.title',
    'Configure Spotify client credentials so users can import Spotify playlists and albums.',
    ['spotify', 'client id', 'client secret', 'music import', 'playlists'],
    '/admin/general',
    'spotifyClientId',
    'Overview & setup',
    'admin',
    'admin'
  ),
  entry(
    'admin-download-path-mappings',
    'Library Path Mappings',
    'lumen.adminGeneral.downloadMappings.title',
    'Map remote Radarr, Sonarr, Lidarr, or Bookshelf library paths to local read-only mounts.',
    ['path mapping', 'remote root', 'local root', 'download copies', 'volumes'],
    '/admin/general',
    'download-path-mappings',
    'Overview & setup',
    'admin',
    'admin'
  ),

  // === ADMIN: People & access ===
  entry(
    'admin-users',
    'Users',
    'lumen.admin.dest.users',
    'Browse accounts, edit per-user permissions, quotas, and categories, or remove users.',
    ['users', 'members', 'accounts', 'manage users', 'roles', 'permissions'],
    '/admin/users',
    'users-list',
    'People & access',
    'admin',
    'admin'
  ),
  entry(
    'admin-user-actions',
    'Import or Create Local Users',
    titleKeyFor('admin-user-actions'),
    'Import users directly from your media server or create local email and password accounts.',
    [
      'create user',
      'import plex users',
      'import jellyfin users',
      'invite',
      'new user',
    ],
    '/admin/users',
    'user-actions',
    'People & access',
    'admin',
    'admin'
  ),
  entry(
    'admin-default-permissions',
    'Default User Permissions',
    'lumen.adminGeneral.permissions.title',
    'Permissions new members get, such as View Requests (see everyone’s requests) and Manage Downloads (the Download Inbox).',
    [
      'default permissions',
      'roles',
      'auto approve',
      'manage requests',
      'manage settings',
      'manage downloads',
      'download inbox',
      'downloads menu',
      'hide downloads',
      'view requests',
      'request view',
      "everyone's requests",
      "other people's requests",
      'see all requests',
    ],
    '/admin/requests',
    'default-user-permissions',
    'People & access',
    'admin',
    'admin'
  ),
  entry(
    'admin-local-login',
    'Enable Local Sign-In',
    'lumen.adminGeneral.switch.localLogin',
    'Allow users to sign in with an email or username and a SeerrNG password.',
    ['local login', 'password sign in', 'authentication'],
    '/admin/general',
    'local-login',
    'People & access',
    'admin',
    'admin'
  ),
  entry(
    'admin-media-server-login',
    'Enable Media Server Sign-In',
    'lumen.adminGeneral.switch.mediaServerLogin',
    'Allow sign-in via Plex, Jellyfin, or Emby credentials.',
    ['plex login', 'jellyfin login', 'emby login', 'oauth', 'sso'],
    '/admin/general',
    'media-server-login',
    'People & access',
    'admin',
    'admin'
  ),
  entry(
    'admin-new-plex-login',
    'Allow New Plex Users to Sign In',
    'lumen.adminGeneral.switch.newPlexLogin',
    'Automatically create accounts when Plex server friends sign in for the first time.',
    ['plex auto import', 'new plex users', 'sign in'],
    '/admin/general',
    'new-plex-login',
    'People & access',
    'admin',
    'admin'
  ),
  entry(
    'admin-jellyfin-quick-connect',
    'Jellyfin Quick Connect Only',
    'lumen.adminGeneral.switch.jellyfinQuickConnectOnly',
    'Require Jellyfin users to sign in with Quick Connect codes instead of passwords.',
    ['jellyfin', 'quick connect', 'passwordless'],
    '/admin/general',
    'jellyfin-quick-connect-only',
    'People & access',
    'admin',
    'admin'
  ),
  entry(
    'admin-restrict-admin-signin',
    'Restrict Administrator Sign-In to Networks',
    'components.Settings.SettingsNetwork.restrictAdministratorSignInToNetworks',
    'Limit administrator logins to trusted LAN subnets or VPN CIDR ranges.',
    ['admin ip', 'cidr', 'firewall', 'lan only', 'security'],
    '/admin/network',
    'restrictAdministratorSignInToNetworks',
    'People & access',
    'admin',
    'admin'
  ),
  entry(
    'admin-allowed-admin-networks',
    'Allowed Administrator Networks',
    'components.Settings.SettingsNetwork.administratorSignInAllowedNetworks',
    'List the IP addresses and CIDR ranges permitted for administrator sign-in.',
    ['cidr', 'ip whitelist', 'subnet', 'admin networks'],
    '/admin/network',
    'administratorSignInAllowedNetworks',
    'People & access',
    'admin',
    'admin'
  ),
  entry(
    'admin-age-gate',
    'Age Gate',
    'components.Settings.SettingsCategories.ageGateTitle',
    'Hide adult content and mature titles server-side for restricted accounts.',
    [
      'age gate',
      'age rating',
      'parental controls',
      'maturity ratings',
      'kids',
      'restricted',
    ],
    '/admin/age-rating',
    'age-gate',
    'People & access',
    'admin',
    'admin'
  ),
  entry(
    'admin-age-gate-default',
    'Restrict Accounts by Default',
    'components.Settings.SettingsCategories.ageGateDefault',
    'Apply age-gate restrictions automatically to accounts without an explicit override.',
    ['default restriction', 'age limit', 'child safety', 'age rating'],
    '/admin/age-rating',
    'age-gate-default',
    'People & access',
    'admin',
    'admin'
  ),
  entry(
    'admin-age-gate-country',
    'Rating Country',
    'components.Settings.SettingsCategories.ageGateCountry',
    'Pick which country’s certification board determines movie and TV maturity ratings.',
    ['mpaa', 'bbfc', 'certification', 'country', 'ratings'],
    '/admin/age-rating',
    'age-gate-country',
    'People & access',
    'admin',
    'admin'
  ),
  entry(
    'admin-include-adult',
    'Adult Content in Search & Discovery',
    'lumen.ageRating.adultTitle',
    'Control whether adult TMDB titles appear in search and discovery across the instance.',
    ['adult', 'nsfw', 'tmdb adult', 'age rating', 'mature content'],
    '/admin/age-rating',
    'adult-content',
    'People & access',
    'admin',
    'admin'
  ),
  entry(
    'admin-default-quotas',
    'Default Request Quotas',
    'lumen.adminGeneral.quotas.title',
    'Set instance-wide request limits and rolling day windows by media type.',
    [
      'quotas',
      'limits',
      'request limits',
      'rate limit',
      'requests per week',
      'movies',
      'tv',
      'books',
    ],
    '/admin/request-limits',
    'default-request-quotas',
    'People & access',
    'admin',
    'admin'
  ),

  // === ADMIN: Requests & categories ===
  entry(
    'admin-request-defaults',
    'Instance Request Settings',
    'lumen.adminGeneral.requestSettings.title',
    'Configure global 4K, partial series, special episodes, and watch-gate request rules.',
    ['request defaults', 'requests', 'policy', 'rules'],
    '/admin/requests',
    'instance-request-settings',
    'Requests & categories',
    'admin',
    'admin'
  ),
  entry(
    'admin-4k-requests',
    '4K Requests',
    'lumen.admin.dest.4k',
    'Enable or disable 4K movie and series request support across the instance.',
    ['4k', 'uhd', 'ultra hd', '2160p', 'enable4k'],
    '/admin/requests',
    'enable4k',
    'Requests & categories',
    'admin',
    'admin'
  ),
  entry(
    'admin-partial-requests',
    'Partial Series Requests',
    'components.Settings.SettingsMain.partialRequestsEnabled',
    'Allow users to request individual seasons instead of the whole TV show.',
    ['partial', 'seasons', 'tv requests', 'series'],
    '/admin/requests',
    'partialRequestsEnabled',
    'Requests & categories',
    'admin',
    'admin'
  ),
  entry(
    'admin-special-episodes',
    'Special Episodes',
    'components.Settings.SettingsMain.enableSpecialEpisodes',
    'Allow Season 0 specials to be requested alongside regular TV seasons.',
    ['specials', 'season 0', 'ova', 'episodes'],
    '/admin/requests',
    'enableSpecialEpisodes',
    'Requests & categories',
    'admin',
    'admin'
  ),
  entry(
    'admin-track-episode-availability',
    'Track Episode Availability',
    'components.Settings.SettingsMain.trackEpisodeAvailability',
    'Track per-episode availability states synced from your media server.',
    ['episodes', 'availability', 'sonarr', 'plex'],
    '/admin/requests',
    'trackEpisodeAvailability',
    'Requests & categories',
    'admin',
    'admin'
  ),
  entry(
    'admin-tv-watch-gate-global',
    'Previous-Season Watch Requirement',
    'components.Settings.SettingsMain.tvSeasonWatchGateEnabled',
    'Require users to finish the previous season before requesting later seasons of a show.',
    ['watch gate', 'binge', 'season requirement', 'tv'],
    '/admin/requests',
    'tvSeasonWatchGateEnabled',
    'Requests & categories',
    'admin',
    'admin'
  ),
  entry(
    'admin-person-bulk-requests',
    'Person Bulk Movie Requests',
    'components.Settings.SettingsMain.personMovieBulkRequestsEnabled',
    'Allow requesting all movies from a person’s filmography in one action.',
    ['actor', 'director', 'bulk request', 'filmography'],
    '/admin/requests',
    'personMovieBulkRequestsEnabled',
    'Requests & categories',
    'admin',
    'admin'
  ),
  entry(
    'admin-streaming-policy',
    'Streaming Request Policy',
    'lumen.streamingPolicy.title',
    'Block or warn when users request titles already available on their streaming services.',
    [
      'streaming policy',
      'reject streaming',
      'subscriptions rule',
      'request rules',
    ],
    '/admin/requests',
    'streaming-request-policy',
    'Requests & categories',
    'admin',
    'admin'
  ),
  entry(
    'admin-available-categories',
    'Available Categories',
    'components.Settings.SettingsCategories.groupTitle',
    'Enable or disable movies, TV, music, books, comics, magazines, adult, or software globally.',
    [
      'media categories',
      'movies',
      'series',
      'books',
      'music',
      'comics',
      'adult',
      'software',
    ],
    '/admin/categories',
    'available-categories',
    'Requests & categories',
    'admin',
    'admin'
  ),
  entry(
    'admin-default-user-categories',
    'Default User Categories',
    'lumen.adminCategories.defaultUserCategories',
    'Choose which media categories are turned on by default for new users.',
    ['default categories', 'user defaults', 'new users'],
    '/admin/categories',
    'default-user-categories',
    'Requests & categories',
    'admin',
    'admin'
  ),
  entry(
    'admin-override-rules',
    'Request Override Rules',
    'lumen.override.title',
    'Route matching requests to specific Radarr, Sonarr, Lidarr, or Bookshelf profiles and folders.',
    [
      'override rules',
      'routing',
      'tags',
      'root folder',
      'quality profile',
      'anime',
    ],
    '/admin/override-rules',
    'override-rules',
    'Requests & categories',
    'admin',
    'admin'
  ),

  // === ADMIN: Media servers & players ===
  entry(
    'admin-media-libraries',
    'Media Server Libraries',
    'lumen.admin.dest.mediaLibraries',
    'Configure Plex, Jellyfin, or Emby connection settings and choose which libraries scan.',
    [
      'plex',
      'jellyfin',
      'emby',
      'libraries',
      'media server',
      'sync',
      'tautulli',
    ],
    '/admin/media-libraries',
    'media-libraries',
    'Media servers & players',
    'admin',
    'admin'
  ),
  entry(
    'admin-full-library-scan',
    'Full Library Scan',
    'lumen.adminMediaLibraries.fullScan',
    'Start or cancel a full availability scan across every enabled media server library.',
    ['scan libraries', 'reindex', 'refresh availability', 'plex scan'],
    '/admin/media-libraries',
    'full-library-scan',
    'Media servers & players',
    'admin',
    'admin'
  ),
  entry(
    'admin-jellystat',
    'Jellystat Settings',
    'lumen.admin.dest.jellystat',
    'Connect Jellystat to show Jellyfin and Emby playback statistics and watch history.',
    ['jellystat', 'jellyfin', 'emby', 'watch stats', 'playback'],
    '/admin/jellystat',
    '',
    'Media servers & players',
    'admin',
    'admin'
  ),
  entry(
    'admin-navidrome',
    'Navidrome Settings',
    'lumen.admin.dest.navidrome',
    'Connect Navidrome to sync music library availability and playback data.',
    ['navidrome', 'subsonic', 'music server', 'audio'],
    '/admin/navidrome',
    '',
    'Media servers & players',
    'admin',
    'admin'
  ),
  entry(
    'admin-audiobookshelf',
    'Audiobookshelf Settings',
    'lumen.admin.dest.audiobookshelf',
    'Connect Audiobookshelf for book and audiobook library syncing and playback links.',
    ['audiobookshelf', 'abs', 'audiobooks', 'ebooks', 'podcasts'],
    '/admin/audiobookshelf',
    '',
    'Media servers & players',
    'admin',
    'admin'
  ),
  entry(
    'admin-kavita',
    'Kavita Settings',
    'lumen.admin.dest.kavita',
    'Connect Kavita to sync books, manga, comics, and magazines in your library.',
    ['kavita', 'comics', 'manga', 'ebooks', 'opds'],
    '/admin/kavita',
    '',
    'Media servers & players',
    'admin',
    'admin'
  ),
  entry(
    'admin-readmeabook',
    'ReadMeABook Settings',
    'lumen.admin.dest.readmeabook',
    'Connect ReadMeABook to track or request audiobook availability.',
    ['readmeabook', 'audiobooks', 'books'],
    '/admin/readmeabook',
    '',
    'Media servers & players',
    'admin',
    'admin'
  ),
  entry(
    'admin-reader-delivery',
    'Reader Delivery',
    'lumen.adminReaderDelivery.pageTitle',
    'Connect Grimmory or Bookorbit reader instances and manage Kobo or OPDS reader shelves.',
    ['grimmory', 'bookorbit', 'kobo', 'ereader', 'shelves', 'opds'],
    '/admin/reader-delivery',
    'grimmory',
    'Media servers & players',
    'admin',
    'admin'
  ),
  entry(
    'admin-managed-shelves',
    'Managed Reader Shelves',
    'lumen.adminReaderDelivery.managedShelves',
    'Inspect and remove managed Kobo collections and e-reader delivery shelves.',
    ['kobo', 'shelves', 'collections', 'ebooks'],
    '/admin/reader-delivery',
    'managed-shelves',
    'Media servers & players',
    'admin',
    'admin'
  ),
  entry(
    'admin-library-migration',
    'Bookshelf Library Path Migration',
    'lumen.migration.title',
    'Preview and move book or audiobook files safely between BookshelfNG root folders.',
    ['bookshelf', 'migration', 'root folder', 'move files', 'books'],
    '/admin/library-migration',
    '',
    'Media servers & players',
    'admin',
    'admin'
  ),

  // === ADMIN: Apps & services ===
  entry(
    'admin-radarr',
    'Radarr Services',
    'lumen.admin.dest.radarr',
    'Configure Radarr instances for standard and 4K movie automation.',
    ['radarr', 'movies', 'arr', '4k', 'profiles'],
    '/admin/radarr',
    'services-radarr',
    'Apps & services',
    'admin',
    'admin'
  ),
  entry(
    'admin-sonarr',
    'Sonarr Services',
    'lumen.admin.dest.sonarr',
    'Configure Sonarr instances for TV series and anime automation.',
    ['sonarr', 'tv', 'series', 'anime', 'arr'],
    '/admin/sonarr',
    'services-sonarr',
    'Apps & services',
    'admin',
    'admin'
  ),
  entry(
    'admin-lidarr',
    'Lidarr Services',
    'lumen.admin.dest.lidarr',
    'Configure Lidarr instances for album and music automation.',
    ['lidarr', 'music', 'albums', 'artists', 'arr'],
    '/admin/lidarr',
    'services-lidarr',
    'Apps & services',
    'admin',
    'admin'
  ),
  entry(
    'admin-aurral',
    'Aurral Services',
    'lumen.admin.dest.aurral',
    'Configure Aurral connections for music tracks, playlists, and browser playback.',
    ['aurral', 'music', 'tracks', 'player', 'arr'],
    '/admin/aurral',
    'services-aurral',
    'Apps & services',
    'admin',
    'admin'
  ),
  entry(
    'admin-books',
    'Book and Audiobook Services',
    'lumen.admin.dest.books',
    'Configure BookshelfNG, Readarr, Bindery, or Bookorbit services for book and audiobook requests.',
    ['readarr', 'bookshelf', 'bookshelfng', 'bindery', 'books', 'audiobooks'],
    '/admin/readarr',
    'services-readarr',
    'Apps & services',
    'admin',
    'admin'
  ),
  entry(
    'admin-lazylibrarian',
    'LazyLibrarian Services',
    'lumen.admin.dest.lazyLibrarian',
    'Configure LazyLibrarian instances for automated ebook and audiobook requests.',
    ['lazylibrarian', 'books', 'ebooks', 'audiobooks'],
    '/admin/lazylibrarian',
    'services-lazylibrarian',
    'Apps & services',
    'admin',
    'admin'
  ),
  entry(
    'admin-mylar',
    'Mylar Services',
    'lumen.admin.dest.mylar',
    'Configure Mylar3 services for comic book issues and series.',
    ['mylar', 'mylar3', 'comics', 'pull list'],
    '/admin/mylar',
    'services-mylar',
    'Apps & services',
    'admin',
    'admin'
  ),
  entry(
    'admin-kapowarr',
    'Kapowarr Services',
    'lumen.admin.dest.kapowarr',
    'Configure Kapowarr services for digital comic collections.',
    ['kapowarr', 'comics', 'cbz', 'cbr'],
    '/admin/kapowarr',
    'services-kapowarr',
    'Apps & services',
    'admin',
    'admin'
  ),
  entry(
    'admin-backissue',
    'BackIssue Services',
    'lumen.admin.dest.backIssue',
    'Configure BackIssue instances for comics and magazine issues.',
    ['backissue', 'magazines', 'comics', 'periodicals'],
    '/admin/backissue',
    'services-backissue',
    'Apps & services',
    'admin',
    'admin'
  ),
  entry(
    'admin-whisparr',
    'Whisparr Services',
    'lumen.admin.dest.whisparr',
    'Configure Whisparr v3 services for adult category media requests.',
    ['whisparr', 'adult', 'nsfw', 'xxx'],
    '/admin/whisparr',
    'services-whisparr',
    'Apps & services',
    'admin',
    'admin'
  ),
  entry(
    'admin-sportarr',
    'Sportarr Services',
    'lumen.admin.dest.sportarr',
    'Configure Sportarr connections for sports events and automated recording.',
    ['sportarr', 'sports', 'live events', 'matches'],
    '/admin/sportarr',
    'services-sportarr',
    'Apps & services',
    'admin',
    'admin'
  ),
  entry(
    'admin-tunerr',
    'Tunerr Settings',
    'lumen.tunerr.title',
    'Connect Tunerr for live TV guide feeds, channel matching, and Sportarr guide syncing.',
    ['tunerr', 'live tv', 'iptv', 'epg', 'channels', 'dvr'],
    '/admin/tunerr',
    'tunerr-connection',
    'Apps & services',
    'admin',
    'admin'
  ),
  entry(
    'admin-soulseek',
    'Soulseek Settings',
    'lumen.admin.dest.soulseek',
    'Configure Soulseek integration for music acquisition.',
    ['soulseek', 'slsk', 'music', 'tracks'],
    '/admin/soulseek',
    '',
    'Apps & services',
    'admin',
    'admin'
  ),
  entry(
    'admin-software-acquisition',
    'Software Acquisition',
    'lumen.software.title',
    'Configure Romarr, Questarr, emulation catalogs, and Steam library import credentials.',
    [
      'romarr',
      'questarr',
      'steam',
      'games',
      'roms',
      'igdb',
      'screenscraper',
      'software',
    ],
    '/admin/software-acquisition',
    'romarr',
    'Apps & services',
    'admin',
    'admin'
  ),
  entry(
    'admin-recognition',
    'Share and Image Recognition',
    'lumen.admin.dest.shareRecognition',
    'Enable Share to Request, local OCR reading, and screenshot upload size limits.',
    ['share', 'ocr', 'tesseract', 'image recognition', 'screenshot'],
    '/admin/recognition',
    'share-to-request',
    'Apps & services',
    'admin',
    'admin'
  ),
  entry(
    'admin-swipe',
    'Swipe Settings',
    'lumen.admin.dest.swipe',
    'Enable or disable interactive recommendation Swipe mode.',
    ['swipe', 'tinder', 'recommendations'],
    '/admin/swipe',
    'swipe-settings',
    'Apps & services',
    'admin',
    'admin'
  ),

  // === ADMIN: Downloads & indexers ===
  entry(
    'admin-prowlarr',
    'Prowlarr Settings',
    'lumen.admin.dest.prowlarr',
    'Connect Prowlarr for interactive indexer search, category mappings, and indexer diagnostics.',
    ['prowlarr', 'indexers', 'torrent', 'usenet', 'newznab', 'torznab'],
    '/admin/prowlarr',
    'prowlarr-connection',
    'Downloads & indexers',
    'admin',
    'admin'
  ),
  entry(
    'admin-prowlarr-search-limits',
    'Indexer Search Limits',
    'components.SettingsProwlarr.indexerSearchLimits',
    'Cap how many Prowlarr indexer searches a user can run per minute.',
    ['rate limit', 'prowlarr limits', 'searches per minute', 'indexers'],
    '/admin/prowlarr',
    'prowlarr-search-limits',
    'Downloads & indexers',
    'admin',
    'admin'
  ),
  entry(
    'admin-download-clients',
    'Download Client Settings',
    'lumen.adminDownloadClients.pageTitle',
    'Connect qBittorrent, Transmission, Deluge, rTorrent, SABnzbd, or TorrentNG for live download status.',
    [
      'qbittorrent',
      'sabnzbd',
      'transmission',
      'deluge',
      'rtorrent',
      'torrentng',
      'downloads',
    ],
    '/admin/download-clients',
    'download-clients',
    'Downloads & indexers',
    'admin',
    'admin'
  ),
  entry(
    'admin-download-refresh',
    'Download Client Refresh Interval',
    'lumen.admin.dest.downloadRefresh',
    'Set how often SeerrNG polls connected download clients for progress updates.',
    ['refresh interval', 'polling', 'seconds', 'download queue'],
    '/admin/download-clients',
    'download-clients-interval',
    'Downloads & indexers',
    'admin',
    'admin'
  ),
  entry(
    'admin-connection-hosts',
    'Connection Hosts',
    'lumen.adminConnectionHosts.title',
    'Save reusable hostnames and IP addresses for internal docker or LAN service URLs.',
    ['hosts', 'hostnames', 'ip address', 'reusable hosts', 'docker'],
    '/admin/connection-hosts',
    'saved-hosts',
    'Downloads & indexers',
    'admin',
    'admin'
  ),

  // === ADMIN: Discovery & metadata ===
  entry(
    'admin-discovery-credentials',
    'Discovery Integrations',
    'lumen.adminDiscovery.title',
    'Configure server API credentials for Trakt, AniList, and Simkl integrations.',
    ['trakt', 'anilist', 'simkl', 'discovery', 'oauth', 'client id'],
    '/admin/discovery',
    'discovery-trakt',
    'Discovery & metadata',
    'admin',
    'admin'
  ),
  entry(
    'admin-discovery-regions',
    'Discovery Regions and Languages',
    'lumen.discoveryRegions.title',
    'Configure default Discover and streaming regions plus which genres or regions appear.',
    ['discovery regions', 'default country', 'streaming region', 'languages'],
    '/admin/discovery',
    'discovery-regions',
    'Discovery & metadata',
    'admin',
    'admin'
  ),
  entry(
    'admin-automatic-blocklist',
    'Automatic Blocklist',
    'lumen.automaticBlocklist.title',
    'Automatically hide Discover titles matching blocked TMDB tags or genres.',
    ['blocklist', 'filter genres', 'blocked tags', 'hide titles'],
    '/admin/discovery',
    'automatic-blocklist',
    'Discovery & metadata',
    'admin',
    'admin'
  ),
  entry(
    'admin-ai-provider',
    'AI Provider',
    'lumen.aiProvider.title',
    'Configure Anthropic or OpenAI-compatible AI providers for Swipe discovery and vision recognition.',
    ['ai', 'ai provider', 'claude', 'anthropic', 'openai', 'ollama', 'llm'],
    '/admin/ai',
    'swipe-ai-provider',
    'Discovery & metadata',
    'admin',
    'admin'
  ),
  entry(
    'admin-vision-ai',
    'Image Recognition Vision Provider',
    'lumen.aiProvider.visionTitle',
    'Configure the AI vision model and consent used for Share to Request image matching.',
    ['vision', 'vision ai', 'image recognition', 'claude', 'openai'],
    '/admin/ai',
    'vision-ai-provider',
    'Discovery & metadata',
    'admin',
    'admin'
  ),
  entry(
    'admin-curated-packs',
    'Shared Discovery Title Matches',
    'lumen.identityPacks.title',
    'Publish or remove shared JSON packs that fix title matching across discovery sources.',
    ['identity packs', 'title matches', 'imdb mapping', 'tmdb mapping', 'json'],
    '/admin/discovery',
    'curated-identity-packs',
    'Discovery & metadata',
    'admin',
    'admin'
  ),
  entry(
    'admin-metadata-video',
    'TV and Anime Metadata Providers',
    'lumen.metadata.section.video',
    'Choose whether TMDB or TheTVDB provides metadata for TV series and anime.',
    ['tvdb', 'tmdb', 'anime metadata', 'tv metadata'],
    '/admin/metadata',
    'metadata-video',
    'Discovery & metadata',
    'admin',
    'admin'
  ),
  entry(
    'admin-metadata-music',
    'Music Metadata Rate Limits',
    'lumen.metadata.section.music',
    'Adjust MusicBrainz and Cover Art Archive concurrency and requests per second.',
    ['musicbrainz', 'cover art archive', 'rate limit', 'music metadata'],
    '/admin/metadata',
    'metadata-music',
    'Discovery & metadata',
    'admin',
    'admin'
  ),
  entry(
    'admin-metadata-books',
    'Book Language Restrictions',
    'lumen.metadata.section.books',
    'Restrict book requests to verified editions in specific three-letter language codes.',
    [
      'books',
      'language restriction',
      'open library',
      'hardcover',
      'primary book catalog',
      'eng',
      'editions',
    ],
    '/admin/metadata',
    'metadata-books',
    'Discovery & metadata',
    'admin',
    'admin'
  ),
  entry(
    'admin-metadata-hardcover-token',
    'Hardcover API Token',
    'lumen.metadata.field.hardcoverToken',
    'Enable Hardcover Trending with a token shared by the server.',
    ['hardcover', 'trending books', 'trending audiobooks', 'api token'],
    '/admin/metadata',
    'metadata-hardcover-token',
    'Discovery & metadata',
    'admin',
    'admin'
  ),
  entry(
    'admin-metadata-credentials',
    'Metadata Credentials',
    'lumen.metadata.credentials',
    'Enter optional API tokens or contact strings for TVDB, MusicBrainz, and Cover Art Archive.',
    ['tvdb key', 'musicbrainz user agent', 'api credentials'],
    '/admin/metadata',
    'metadata-credentials',
    'Discovery & metadata',
    'admin',
    'admin'
  ),

  // === ADMIN: Member experience ===
  entry(
    'admin-member-experience',
    'Member experience',
    'lumen.nav.lumenSettings',
    'Configure instance branding, member preference defaults, locks, and You page visibility.',
    ['lumen settings', 'member experience', 'lumen-config.json', 'defaults'],
    '/admin/lumen',
    'defaults',
    'Member experience',
    'admin',
    'admin'
  ),
  entry(
    'admin-experience-download-inbox',
    'Download Inbox in Member Menu',
    'lumen.admin.setting.downloadInbox',
    'Show or hide the Download Inbox menu entry per profile; also requires the Manage Downloads permission in Default User Permissions.',
    [
      'download inbox',
      'downloads menu',
      'hide downloads',
      'manage downloads',
      'member menu',
    ],
    '/admin/lumen',
    'experience-profiles',
    'Member experience',
    'admin',
    'admin'
  ),
  entry(
    'admin-experience-preview',
    'Preview Member Experience',
    'lumen.admin.setting.experiencePreview',
    'Preview a member profile, starting point, or user account with their permissions and hidden items.',
    [
      'preview',
      'preview as member',
      'simulate member',
      'experience profiles',
      'test profile',
    ],
    '/admin/lumen',
    'experience-profiles',
    'Member experience',
    'admin',
    'admin'
  ),
  entry(
    'admin-lumen-signin-server',
    'Sign-In Page & Media Server Label',
    'lumen.adminSettings.signInSection',
    'Customize the media server product name, sign-in button layout, and companion links.',
    [
      'media server name',
      'login style',
      'seerr url',
      'audiobookshelf url',
      'kavita url',
    ],
    '/admin/lumen',
    'signin-media-server',
    'Member experience',
    'admin',
    'admin'
  ),
  entry(
    'admin-lumen-login-full-seerr',
    'Show Open Full SeerrNG',
    'lumen.adminSettings.showFullSeerr',
    'Shows a button on the sign-in page that opens full SeerrNG. Turn it off to keep people in Lumen.',
    [
      'open full seerrng',
      'full seerrng',
      'classic',
      'sign in',
      'login button',
      'hide full ui',
      'companion',
    ],
    '/admin/lumen',
    'lumen-login-full-seerr',
    'Member experience',
    'admin',
    'admin'
  ),
  entry(
    'admin-lumen-lock-non-admins',
    'Keep Non-Administrators in Lumen',
    'lumen.adminSettings.lockNonAdminsTitle',
    'Redirect signed-out visitors and non-administrators from classic SeerrNG pages to bundled Lumen, and hide the SeerrNG links on the sign-in page.',
    [
      'lock lumen',
      'keep non-administrators in lumen',
      'hide full ui',
      'sign-in links',
      'open full seerrng',
      'more sign-in options',
    ],
    // the setting lives in General Settings; Member experience only links to it
    '/admin/general',
    'lock-lumen-for-non-admins',
    'People & access',
    'admin',
    'admin'
  ),
  entry(
    'admin-lumen-signin-methods',
    'Sign-in methods',
    'lumen.adminSettings.signInMethodsTitle',
    'Sign-in methods (Plex only, local, and OpenID) are set under the sign-in methods settings.',
    [
      'sign-in methods',
      'plex only',
      'local login',
      'openid',
      'oidc',
      'authentication',
    ],
    '/admin/general',
    'local-login',
    'People & access',
    'admin',
    'admin'
  ),
  entry(
    'admin-lumen-branding',
    'Logo and Tab Icon',
    'lumen.adminSettings.brandingSection',
    'Set the Lumen brand title, upload a custom logo, tab icon, and choose logo framing.',
    ['logo', 'favicon', 'tab icon', 'branding', 'app name', 'upload'],
    '/admin/lumen',
    'branding',
    'Member experience',
    'admin',
    'admin'
  ),
  entry(
    'admin-lumen-defaults',
    'Member Defaults & Setting Locks',
    'lumen.adminSettings.defaultsSection',
    'Set default theme and request toggles for everyone, or lock settings so members cannot override them.',
    ['defaults', 'lock settings', 'theme', 'hover request', 'show books'],
    '/admin/lumen',
    'defaults',
    'Member experience',
    'admin',
    'admin'
  ),
  entry(
    'admin-lumen-discover-rows',
    'Default Discover Rows',
    titleKeyFor('admin-lumen-discover-rows'),
    'Choose default visibility and locks for Discover shelves across member accounts.',
    ['discover rows', 'default shelves', 'trending', 'lock rows'],
    '/admin/lumen',
    'discover-rows',
    'Member experience',
    'admin',
    'admin'
  ),
  entry(
    'admin-lumen-music-apps',
    'Music Apps for Members',
    'lumen.adminSettings.musicAppsTitle',
    'Pick which music players (Plex, Aurral, Hearth) members see and choose the default player.',
    ['music player', 'plex', 'aurral', 'hearth', 'play button'],
    '/admin/lumen',
    'music-apps',
    'Member experience',
    'admin',
    'admin'
  ),
  entry(
    'admin-lumen-you-page',
    'You Page Visibility',
    'lumen.adminSettings.youPageTitle',
    'Hide individual sections or the entire You page from non-admin members.',
    ['you page', 'hide page', 'hide sections', 'member visibility', 'privacy'],
    '/admin/lumen',
    'you-page',
    'Member experience',
    'admin',
    'admin'
  ),
  entry(
    'admin-lumen-config-json',
    'lumen-config.json Export & Import',
    titleKeyFor('admin-lumen-config-json'),
    'Save changes for everyone, copy or download lumen-config.json, or import an existing config file.',
    ['lumen-config.json', 'export', 'import', 'backup', 'json'],
    '/admin/lumen',
    'lumen-config-json',
    'Member experience',
    'admin',
    'admin'
  ),

  // === ADMIN: Notifications ===
  entry(
    'admin-notifications-email',
    'Server Email Notifications',
    titleKeyFor('admin-notifications-email'),
    'Configure global SMTP settings, sender identity, encryption, and PGP signing for email alerts.',
    ['smtp', 'email server', 'tls', 'sender', 'mail'],
    '/admin/notifications',
    'email',
    'Notifications',
    'admin',
    'admin'
  ),
  entry(
    'admin-notifications-discord',
    'Server Discord Notifications',
    titleKeyFor('admin-notifications-discord'),
    'Connect a Discord webhook URL and choose server events to post.',
    ['discord', 'webhook', 'channel alerts'],
    '/admin/notifications',
    'discord',
    'Notifications',
    'admin',
    'admin'
  ),
  entry(
    'admin-notifications-slack',
    'Server Slack Notifications',
    titleKeyFor('admin-notifications-slack'),
    'Connect a Slack webhook URL and configure interactive or informational channel alerts.',
    ['slack', 'webhook', 'workspace'],
    '/admin/notifications',
    'slack',
    'Notifications',
    'admin',
    'admin'
  ),
  entry(
    'admin-notifications-telegram',
    'Server Telegram Notifications',
    titleKeyFor('admin-notifications-telegram'),
    'Set a Telegram bot token and chat ID for automated server notifications.',
    ['telegram', 'bot token', 'chat'],
    '/admin/notifications',
    'telegram',
    'Notifications',
    'admin',
    'admin'
  ),
  entry(
    'admin-notifications-pushbullet',
    'Server Pushbullet Notifications',
    titleKeyFor('admin-notifications-pushbullet'),
    'Configure a server-wide Pushbullet access token and channel tag.',
    ['pushbullet', 'access token'],
    '/admin/notifications',
    'pushbullet',
    'Notifications',
    'admin',
    'admin'
  ),
  entry(
    'admin-notifications-pushover',
    'Server Pushover Notifications',
    titleKeyFor('admin-notifications-pushover'),
    'Set up Pushover application and user keys for mobile push notifications.',
    ['pushover', 'app token', 'push alerts'],
    '/admin/notifications',
    'pushover',
    'Notifications',
    'admin',
    'admin'
  ),
  entry(
    'admin-notifications-gotify',
    'Server Gotify Notifications',
    titleKeyFor('admin-notifications-gotify'),
    'Connect a self-hosted Gotify server URL and application token.',
    ['gotify', 'self hosted', 'push server'],
    '/admin/notifications',
    'gotify',
    'Notifications',
    'admin',
    'admin'
  ),
  entry(
    'admin-notifications-ntfy',
    'Server ntfy Notifications',
    titleKeyFor('admin-notifications-ntfy'),
    'Send alerts to an ntfy server URL and topic with optional authentication.',
    ['ntfy', 'topic', 'self hosted', 'push'],
    '/admin/notifications',
    'ntfy',
    'Notifications',
    'admin',
    'admin'
  ),
  entry(
    'admin-notifications-webhook',
    'Server Webhook Notifications',
    titleKeyFor('admin-notifications-webhook'),
    'Send custom JSON payloads to an HTTP webhook endpoint with custom headers.',
    ['webhook', 'json payload', 'http', 'custom integration'],
    '/admin/notifications',
    'webhook',
    'Notifications',
    'admin',
    'admin'
  ),
  entry(
    'admin-notifications-webpush',
    'Server Web Push Notifications',
    titleKeyFor('admin-notifications-webpush'),
    'Enable browser Web Push notifications for users across the instance.',
    ['webpush', 'vapid', 'browser push'],
    '/admin/notifications',
    'webpush',
    'Notifications',
    'admin',
    'admin'
  ),

  // === ADMIN: System ===
  entry(
    'admin-network',
    'Network Settings',
    'lumen.admin.dest.network',
    'Configure CSRF protection, IPv4 preference, trusted proxies, timeouts, outbound proxy, and HTTPS.',
    ['network', 'proxy', 'tls', 'ssl', 'https', 'timeout'],
    '/admin/network',
    'network',
    'System',
    'admin',
    'admin'
  ),
  entry(
    'admin-csrf-protection',
    'CSRF Protection',
    'components.Settings.SettingsNetwork.csrfProtection',
    'Reject cross-site state-changing browser requests when running over HTTPS.',
    ['csrf', 'security', 'xsrf', 'cross-site'],
    '/admin/network',
    'csrfProtection',
    'System',
    'admin',
    'admin'
  ),
  entry(
    'admin-force-ipv4',
    'Prefer IPv4',
    'components.Settings.SettingsNetwork.forceIpv4First',
    'Resolve IPv4 addresses ahead of IPv6 when connecting to external services.',
    ['ipv4', 'ipv6', 'dns', 'network order'],
    '/admin/network',
    'forceIpv4First',
    'System',
    'admin',
    'admin'
  ),
  entry(
    'admin-trust-proxy',
    'Trust Reverse Proxy',
    'components.Settings.SettingsNetwork.trustProxy',
    'Honor forwarded client headers when SeerrNG sits behind nginx, Caddy, or Traefik.',
    ['reverse proxy', 'nginx', 'caddy', 'traefik', 'x-forwarded-for'],
    '/admin/network',
    'trustProxy',
    'System',
    'admin',
    'admin'
  ),
  entry(
    'admin-api-timeout',
    'API Request Timeout',
    'components.Settings.SettingsNetwork.apiRequestTimeout',
    'Set maximum seconds SeerrNG waits for external API responses before timing out.',
    ['timeout', 'slow response', 'seconds', 'api'],
    '/admin/network',
    'apiRequestTimeout',
    'System',
    'admin',
    'admin'
  ),
  entry(
    'admin-dns-cache-settings',
    'DNS Cache Configuration',
    'components.Settings.SettingsNetwork.dnsCache',
    'Enable in-memory DNS caching and override minimum or maximum TTL lifetimes.',
    ['dns cache', 'ttl', 'hostname lookup'],
    '/admin/network',
    'dnsCache',
    'System',
    'admin',
    'admin'
  ),
  entry(
    'admin-outbound-proxy',
    'Outbound Proxy',
    'lumen.adminNetwork.outboundProxy',
    'Route outgoing HTTP and HTTPS service traffic through an HTTP or SOCKS proxy.',
    ['proxy', 'outbound proxy', 'http proxy', 'vpn proxy'],
    '/admin/network',
    'proxy.enabled',
    'System',
    'admin',
    'admin'
  ),
  entry(
    'admin-proxy-password',
    'Proxy Password',
    'components.Settings.SettingsNetwork.proxyPassword',
    'Update or clear the password used for outbound proxy authentication.',
    ['proxy password', 'outbound proxy', 'credentials'],
    '/admin/network',
    'proxy.password',
    'System',
    'admin',
    'admin'
  ),
  entry(
    'admin-proxy-bypass',
    'Proxy Bypass Filter',
    'components.Settings.SettingsNetwork.proxyBypassFilter',
    'Exclude local subnets or listed hostnames from the outbound proxy.',
    ['proxy bypass', 'local addresses', 'no proxy'],
    '/admin/network',
    'proxy.bypassFilter',
    'System',
    'admin',
    'admin'
  ),
  entry(
    'admin-https-tls',
    'Built-in HTTPS & TLS',
    'components.Settings.SettingsNetwork.tlsMode',
    'Enable self-signed or custom certificate HTTPS directly inside the SeerrNG server.',
    ['https', 'ssl', 'tls', 'certificate', 'port', 'pem'],
    '/admin/network',
    'tls.mode',
    'System',
    'admin',
    'admin'
  ),
  entry(
    'admin-jobs',
    'Scheduled Jobs',
    'lumen.admin.dest.jobs',
    'Inspect cron schedules, trigger manual runs, pause jobs, or cancel running background tasks.',
    ['jobs', 'cron', 'schedule', 'background tasks', 'sync'],
    '/admin/jobs',
    'scheduled-jobs',
    'System',
    'admin',
    'admin'
  ),
  entry(
    'admin-logs',
    'System Logs',
    'lumen.admin.dest.logs',
    'Search live server logs, filter by severity level, and copy log entries.',
    ['logs', 'debug', 'errors', 'troubleshooting', 'stdout'],
    '/admin/logs',
    'log-filters',
    'System',
    'admin',
    'admin'
  ),
  entry(
    'admin-caches',
    'API Caches',
    'lumen.adminCaches.apiCaches',
    'Monitor API response cache hit rates and flush individual caches.',
    ['cache', 'flush cache', 'memory', 'api cache'],
    '/admin/caches',
    'api-caches',
    'System',
    'admin',
    'admin'
  ),
  entry(
    'admin-image-caches',
    'Image Caches',
    'lumen.adminCaches.imageCaches',
    'Check cached TMDB image and avatar counts and disk usage.',
    ['image cache', 'disk usage', 'tmdb images', 'avatars'],
    '/admin/caches',
    'image-caches',
    'System',
    'admin',
    'admin'
  ),
  entry(
    'admin-dns-cache-stats',
    'DNS Cache Statistics',
    'components.Settings.SettingsJobsCache.dnsCache',
    'Inspect runtime DNS lookup cache metrics and hit ratios.',
    ['dns stats', 'dns hits', 'cache metrics'],
    '/admin/caches',
    'dns-cache',
    'System',
    'admin',
    'admin'
  ),
  entry(
    'admin-about',
    'About SeerrNG',
    'lumen.admin.dest.about',
    'Check server version, commit status, time zone, release notes, and attribution.',
    ['about', 'version', 'release notes', 'docs', 'system info'],
    '/admin/about',
    'server-information',
    'System',
    'admin',
    'admin'
  ),
];

export const LOOKING_FOR_TOPICS: readonly {
  triggers: readonly string[];
  entryIds: readonly string[];
}[] = [
  {
    triggers: ['plex'],
    entryIds: [
      'admin-media-libraries',
      'admin-new-plex-login',
      'you-linked-accounts',
      'you-watchlist-sync',
    ],
  },
  {
    triggers: ['jellyfin', 'emby'],
    entryIds: [
      'admin-media-libraries',
      'admin-jellyfin-quick-connect',
      'admin-jellystat',
      'you-linked-accounts',
    ],
  },
  {
    triggers: ['users', 'user', 'permissions', 'roles', 'accounts'],
    entryIds: [
      'admin-users',
      'admin-user-actions',
      'admin-default-permissions',
      'you-permissions-view',
    ],
  },
  {
    triggers: ['requests', 'request', 'quota', 'quotas'],
    entryIds: [
      'admin-request-defaults',
      'admin-default-quotas',
      'admin-override-rules',
      'you-quick-request',
      'you-request-limits',
      'you-tv-watch-gate',
    ],
  },
  {
    triggers: ['notifications', 'notification', 'alerts', 'email', 'discord'],
    entryIds: [
      'admin-notifications-email',
      'admin-notifications-discord',
      'you-notifications',
      'you-notification-email',
    ],
  },
  {
    triggers: ['theme', 'appearance', 'dark', 'light', 'colors'],
    entryIds: [
      'you-theme',
      'admin-lumen-defaults',
      'you-advanced-theme-overrides',
    ],
  },
  {
    triggers: [
      'books',
      'book',
      'audiobooks',
      'audiobook',
      'reading',
      'hardcover',
    ],
    entryIds: [
      'admin-books',
      'admin-audiobookshelf',
      'admin-reader-delivery',
      'you-show-books',
      'you-book-home-sections',
    ],
  },
  {
    triggers: ['music', 'audio', 'songs', 'albums'],
    entryIds: [
      'admin-lidarr',
      'admin-aurral',
      'admin-lumen-music-apps',
      'you-music-player',
      'you-music-previews',
    ],
  },
  {
    triggers: ['downloads', 'download', 'indexers', 'indexer', 'prowlarr'],
    entryIds: [
      'admin-prowlarr',
      'admin-download-clients',
      'admin-connection-hosts',
      'admin-download-path-mappings',
    ],
  },
  {
    triggers: ['proxy', 'https', 'ssl', 'tls', 'network', 'security'],
    entryIds: [
      'admin-network',
      'admin-outbound-proxy',
      'admin-proxy-password',
      'admin-https-tls',
    ],
  },
  {
    triggers: ['lumen', 'you', 'member', 'branding', 'reset'],
    entryIds: [
      'admin-member-experience',
      'admin-lumen-branding',
      'admin-lumen-you-page',
      'you-reset-preferences',
    ],
  },
  {
    triggers: ['password', 'token', 'tokens', 'login', 'signin'],
    entryIds: [
      'you-password',
      'you-client-tokens',
      'you-linked-accounts',
      'admin-local-login',
    ],
  },
];

export interface LocalizedSettingsFields {
  title: string;
  help: string;
  section: string;
}

export type LocalizeSettingsEntry = (
  entry: SettingsEntry
) => LocalizedSettingsFields;

export interface RankedSettingsMatch {
  entry: SettingsEntry;
  score: number;
  matchedBy: 'title' | 'keyword' | 'help';
  localizedTitle: string;
  localizedHelp: string;
  localizedSection: string;
}

export interface DidYouMeanSuggestion {
  term: string;
  entry: SettingsEntry;
}

export interface SettingsSearchResult {
  results: RankedSettingsMatch[];
  didYouMean: DidYouMeanSuggestion | null;
  lookingFor: SettingsEntry[];
}

export function normalizeSearchText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’'`".,/_:&-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeSearchText(text: string): string[] {
  const normalized = normalizeSearchText(text);
  return normalized ? normalized.split(' ') : [];
}

/**
 * Optimal string alignment distance (Damerau-Levenshtein) so adjacent swapped
 * letters like "pxle" -> "plex" or "thme" -> "theme" cost 1 edit.
 */
export function damerauLevenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const alen = a.length;
  const blen = b.length;
  if (alen === 0) return blen;
  if (blen === 0) return alen;
  const dp: number[][] = Array.from({ length: alen + 1 }, () =>
    new Array<number>(blen + 1).fill(0)
  );
  for (let i = 0; i <= alen; i++) dp[i][0] = i;
  for (let j = 0; j <= blen; j++) dp[0][j] = j;
  for (let i = 1; i <= alen; i++) {
    for (let j = 1; j <= blen; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
    }
  }
  return dp[alen][blen];
}

export function filterSettingsEntries(
  entries: readonly SettingsEntry[],
  options: {
    isAdmin: boolean;
    youView?: YouPageView;
    hiddenSettings?: ReadonlySet<string> | readonly string[];
    features?: ExperienceFeatures;
  }
): SettingsEntry[] {
  const { isAdmin, youView, hiddenSettings, features } = options;
  if (isAdmin) return [...entries];
  const hiddenSet =
    hiddenSettings instanceof Set
      ? hiddenSettings
      : Array.isArray(hiddenSettings)
        ? new Set<string>(hiddenSettings)
        : undefined;
  return entries.filter((item) => {
    if (item.audience !== 'everyone') return false;
    if (hiddenSet?.has(item.id)) return false;
    if (
      hiddenSet?.has('you-notifications') &&
      item.id.startsWith('you-notification-')
    ) {
      return false;
    }
    if (features) {
      if (
        !features.menu.books &&
        !features.menu.audiobooks &&
        (item.id === 'you-show-books' || item.id === 'you-book-home-sections')
      ) {
        return false;
      }
      if (!features.menu.audiobooks && item.id === 'you-narrator-choice') {
        return false;
      }
      if (
        !features.menu.music &&
        (item.id === 'you-music-player' || item.id === 'you-music-previews')
      ) {
        return false;
      }
      if (
        !features.requesting.quickRequest &&
        item.id === 'you-quick-request'
      ) {
        return false;
      }
      if (
        !features.requesting.quickRequestOptions &&
        item.id === 'you-request-options'
      ) {
        return false;
      }
      if (
        !features.requesting.narratorChoice &&
        item.id === 'you-narrator-choice'
      ) {
        return false;
      }
      if (!features.requesting.seasonPicker && item.id === 'you-whole-series') {
        return false;
      }
    }
    if (!youView) return true;
    if (item.youSection) {
      if (!youView.page) return false;
      return youView.sections[item.youSection] !== false;
    }
    if (item.path === '/me' && !youView.page) return false;
    return true;
  });
}

function matchWords(
  text: string,
  tokens: readonly string[]
): {
  allPresent: boolean;
  prefixMatches: number;
  substringMatches: number;
} {
  if (!text || !tokens.length) {
    return { allPresent: false, prefixMatches: 0, substringMatches: 0 };
  }
  const words = text.split(' ');
  let prefixMatches = 0;
  let substringMatches = 0;
  for (const token of tokens) {
    if (words.some((word) => word.startsWith(token))) {
      prefixMatches++;
      substringMatches++;
    } else if (text.includes(token)) {
      substringMatches++;
    }
  }
  return {
    allPresent: substringMatches === tokens.length,
    prefixMatches,
    substringMatches,
  };
}

function scoreEntry(
  item: SettingsEntry,
  normalizedQuery: string,
  tokens: readonly string[],
  context: SettingsScope | undefined,
  localized: LocalizedSettingsFields
): RankedSettingsMatch | null {
  const titleText = [localized.title, item.title]
    .map(normalizeSearchText)
    .filter(Boolean);
  const keywordTexts = item.keywords.map(normalizeSearchText).filter(Boolean);
  const sectionTexts = [localized.section, item.section]
    .map(normalizeSearchText)
    .filter(Boolean);
  const helpTexts = [localized.help, item.help]
    .map(normalizeSearchText)
    .filter(Boolean);

  const combinedText = [
    ...titleText,
    ...keywordTexts,
    ...sectionTexts,
    ...helpTexts,
  ].join(' ');
  const combinedMatch = matchWords(combinedText, tokens);
  const partialThreshold =
    tokens.length <= 1 ? 1 : Math.ceil(tokens.length * 0.5);
  if (combinedMatch.substringMatches < partialThreshold) return null;

  let bestTitleScore = 0;
  for (const candidate of titleText) {
    const m = matchWords(candidate, tokens);
    let score = 0;
    if (candidate === normalizedQuery) score = 4_000_000;
    else if (candidate.startsWith(normalizedQuery)) score = 3_200_000;
    else if (candidate.includes(normalizedQuery)) score = 2_600_000;
    else if (m.allPresent && m.prefixMatches === tokens.length)
      score = 2_000_000;
    else if (m.allPresent) score = 1_600_000;
    else if (m.substringMatches > 0)
      score = Math.round((400_000 * m.substringMatches) / tokens.length);
    if (score > bestTitleScore) bestTitleScore = score;
  }

  let bestKeywordScore = 0;
  for (const kw of keywordTexts) {
    if (kw === normalizedQuery)
      bestKeywordScore = Math.max(bestKeywordScore, 500_000);
    else if (kw.includes(normalizedQuery))
      bestKeywordScore = Math.max(bestKeywordScore, 360_000);
  }
  const joinedKeywords = [...keywordTexts, ...sectionTexts].join(' ');
  const km = matchWords(joinedKeywords, tokens);
  if (km.allPresent) {
    bestKeywordScore = Math.max(
      bestKeywordScore,
      260_000 + km.prefixMatches * 10_000
    );
  } else if (km.substringMatches > 0) {
    bestKeywordScore = Math.max(
      bestKeywordScore,
      Math.round((80_000 * km.substringMatches) / tokens.length)
    );
  }

  let bestHelpScore = 0;
  for (const candidate of helpTexts) {
    const m = matchWords(candidate, tokens);
    let score = 0;
    if (candidate.includes(normalizedQuery)) score = 45_000;
    else if (m.allPresent) score = 28_000 + m.prefixMatches * 1_000;
    else if (m.substringMatches > 0)
      score = Math.round((6_000 * m.substringMatches) / tokens.length);
    if (score > bestHelpScore) bestHelpScore = score;
  }

  const allTokensGate = combinedMatch.allPresent ? 10_000_000 : 0;
  const tierScore =
    bestTitleScore >= 1_600_000
      ? 40_000_000 + bestTitleScore
      : bestTitleScore > 0
        ? 20_000_000 + bestTitleScore + bestKeywordScore + bestHelpScore
        : bestKeywordScore >= 260_000
          ? 12_000_000 + bestKeywordScore
          : bestKeywordScore > 0
            ? 8_000_000 + bestKeywordScore + bestHelpScore
            : 1_000_000 + bestHelpScore;

  const contextBonus = context && item.scope === context ? 5 : 0;
  const totalScore = allTokensGate + tierScore + contextBonus;

  const matchedBy: RankedSettingsMatch['matchedBy'] =
    bestTitleScore >= 400_000 ||
    (bestTitleScore > 0 && bestTitleScore >= bestKeywordScore)
      ? 'title'
      : bestKeywordScore > 0 && bestKeywordScore >= bestHelpScore
        ? 'keyword'
        : 'help';

  return {
    entry: item,
    score: totalScore,
    matchedBy,
    localizedTitle: localized.title,
    localizedHelp: localized.help,
    localizedSection: localized.section,
  };
}

const isSubsequence = (needle: string, haystack: string): boolean => {
  let index = 0;
  for (const char of haystack) {
    if (char === needle[index]) index++;
    if (index === needle.length) return true;
  }
  return index === needle.length;
};

const sharedPrefixLength = (left: string, right: string): number => {
  let index = 0;
  while (
    index < left.length &&
    index < right.length &&
    left[index] === right[index]
  )
    index++;
  return index;
};

function findDidYouMean(
  normalizedQuery: string,
  tokens: readonly string[],
  entries: readonly SettingsEntry[],
  localize?: LocalizeSettingsEntry
): DidYouMeanSuggestion | null {
  if (!normalizedQuery || normalizedQuery.length < 2) return null;
  const candidates = new Map<string, { label: string; entry: SettingsEntry }>();

  for (const item of entries) {
    const locTitle = localize ? localize(item).title : item.title;
    const phrases = [locTitle, item.title, ...item.keywords];
    for (const phrase of phrases) {
      const norm = normalizeSearchText(phrase);
      if (!norm || norm.length < 3) continue;
      if (!candidates.has(norm))
        candidates.set(norm, { label: phrase, entry: item });
      for (const word of norm.split(' ')) {
        if (word.length >= 3 && !candidates.has(word)) {
          candidates.set(word, { label: word, entry: item });
        }
      }
    }
  }

  let best: {
    distance: number;
    term: string;
    entry: SettingsEntry;
    subsequence: boolean;
    prefix: number;
    normLength: number;
  } | null = null;

  for (const [normTerm, info] of candidates.entries()) {
    if (normTerm === normalizedQuery) continue;
    const maxDistance =
      tokens.length === 1
        ? normalizedQuery.length <= 4
          ? 1
          : normalizedQuery.length <= 8
            ? 2
            : 3
        : 3;
    if (Math.abs(normTerm.length - normalizedQuery.length) > maxDistance)
      continue;
    const distance = damerauLevenshtein(normalizedQuery, normTerm);
    if (distance <= 0 || distance > maxDistance) continue;
    // ties: a word holding every typed letter in order wins (a missed letter
    // is the commonest typo: "thme" is "theme", not "time"), then the longer
    // shared start, then the shorter word
    const subsequence = isSubsequence(normalizedQuery, normTerm);
    const prefix = sharedPrefixLength(normalizedQuery, normTerm);
    if (
      !best ||
      distance < best.distance ||
      (distance === best.distance &&
        (subsequence !== best.subsequence
          ? subsequence
          : prefix !== best.prefix
            ? prefix > best.prefix
            : normTerm.length < best.normLength))
    ) {
      best = {
        distance,
        term: info.label,
        entry: info.entry,
        subsequence,
        prefix,
        normLength: normTerm.length,
      };
    }
  }

  if (!best) return null;
  return { term: best.term, entry: best.entry };
}

function findLookingFor(
  tokens: readonly string[],
  normalizedQuery: string,
  visibleEntries: readonly SettingsEntry[],
  shownIds: Set<string>
): SettingsEntry[] {
  if (!tokens.length) return [];
  const byId = new Map(visibleEntries.map((item) => [item.id, item]));
  const picked: SettingsEntry[] = [];
  const seen = new Set<string>();

  for (const topic of LOOKING_FOR_TOPICS) {
    const hit = topic.triggers.some(
      (trigger) =>
        normalizedQuery === trigger ||
        tokens.some((tok) => tok.length >= 3 && trigger.startsWith(tok))
    );
    if (!hit) continue;
    for (const id of topic.entryIds) {
      const target = byId.get(id);
      if (!target || seen.has(id)) continue;
      seen.add(id);
      picked.push(target);
    }
  }

  // Exclude entries already shown in top search hits.
  return picked.filter((item) => !shownIds.has(item.id)).slice(0, 4);
}

export function searchSettings(
  rawQuery: string,
  entries: readonly SettingsEntry[],
  options: {
    limit?: number;
    context?: SettingsScope;
    localize?: LocalizeSettingsEntry;
  } = {}
): SettingsSearchResult {
  const { limit = 8, context, localize } = options;
  const normalizedQuery = normalizeSearchText(rawQuery);
  const tokens = tokenizeSearchText(rawQuery);

  if (!tokens.length) {
    return { results: [], didYouMean: null, lookingFor: [] };
  }

  const scored: RankedSettingsMatch[] = [];
  for (const item of entries) {
    const localized = localize
      ? localize(item)
      : { title: item.title, help: item.help, section: item.section };
    const match = scoreEntry(item, normalizedQuery, tokens, context, localized);
    if (match) scored.push(match);
  }

  scored.sort(
    (a, b) =>
      b.score - a.score || a.localizedTitle.localeCompare(b.localizedTitle)
  );

  const results = scored.slice(0, limit);
  const shownIds = new Set(results.map((item) => item.entry.id));

  const weakHits = results.length === 0 || results[0].score < 10_000_000;
  const didYouMean = weakHits
    ? findDidYouMean(normalizedQuery, tokens, entries, localize)
    : null;
  const lookingFor = findLookingFor(tokens, normalizedQuery, entries, shownIds);

  return { results, didYouMean, lookingFor };
}

export const entryHref = (item: SettingsEntry): string =>
  item.anchor ? `${item.path}#${item.anchor}` : item.path;
