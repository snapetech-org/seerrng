import { SETTINGS_REGISTRY, type SettingsEntry } from './registry.ts';

export type SettingHelpSpec = {
  readonly id: string;
  readonly registryId?: string;
  readonly helpKey: string;
  readonly help: string;
  readonly detailsKey: string;
  readonly details: string;
};

export const REGISTRY_BY_ID: ReadonlyMap<string, SettingsEntry> = new Map(
  SETTINGS_REGISTRY.map((item) => [item.id, item])
);

const regDetail = (
  registryId: string,
  details: string,
  overrideHelp?: { helpKey?: string; help?: string }
): readonly [string, SettingHelpSpec] => {
  const reg = REGISTRY_BY_ID.get(registryId);
  const helpKey =
    overrideHelp?.helpKey ??
    reg?.helpKey ??
    `lumen.settingsSearch.help.${registryId}`;
  const help = overrideHelp?.help ?? reg?.help ?? details;
  return [
    registryId,
    {
      id: registryId,
      registryId,
      helpKey,
      help,
      detailsKey: `lumen.help.detail.${registryId}`,
      details,
    },
  ];
};

const fieldHelp = (
  id: string,
  help: string,
  details: string,
  existingHelpKey?: string
): readonly [string, SettingHelpSpec] => [
  id,
  {
    id,
    helpKey: existingHelpKey ?? `lumen.help.summary.${id}`,
    help,
    detailsKey: `lumen.help.detail.${id}`,
    details,
  },
];

const ENTRIES: readonly (readonly [string, SettingHelpSpec])[] = [
  // === PERSONAL: You page & Account ===
  regDetail(
    'you-my-profile',
    'Opens your household profile page with request limits, recent requests, watchlist, and playback history. Does not change account settings.'
  ),
  regDetail(
    'you-account-settings',
    'Opens your full account settings page for display name, email, languages, streaming services, folders, import lists, and password.'
  ),
  regDetail(
    'you-display-name',
    'Sets the display name shown on your profile, requests, and activity lists. Cannot be empty.'
  ),
  regDetail(
    'you-email',
    'Sets the email address used for local sign-in and email notifications. Managed automatically for Plex accounts.'
  ),
  regDetail(
    'you-theme',
    'Dark uses dark surfaces, Light uses light surfaces, and Device follows your operating system theme. Disabled when locked by an administrator.'
  ),
  regDetail(
    'you-card-title-view',
    'On shows poster titles all the time; Off shows them on hover or keyboard focus on desktop. Touch devices always keep titles visible. Does not reset when resetting Lumen preferences.'
  ),
  regDetail(
    'you-display-language',
    'Changes interface labels, dates, and messages across Lumen. Choosing Use Browser Language follows your browser language settings.'
  ),
  regDetail(
    'you-metadata-language',
    'Overrides TMDB metadata titles and overviews for your account (for example, en or fr-FR). Leave empty to follow the server default.'
  ),
  regDetail(
    'you-regional-format',
    'Enter a two-letter country code such as US or CA for dates, numbers, and units. Leave empty to use your display language default.'
  ),
  regDetail(
    'you-discover-region',
    'Enter a two-letter region code (such as US), all to show every region, or leave empty for the server default.'
  ),
  regDetail(
    'you-streaming-region',
    'Enter a two-letter country code to filter Watch Providers and streaming availability on your account. Leave empty for the server default.'
  ),
  regDetail(
    'you-discover-language',
    'Enter a two-letter original language code (such as ja or en), all for any language, or leave empty for the server default.'
  ),
  regDetail(
    'you-preferred-language-all',
    'Default preferred audio or metadata language across movies, series, music, and books. Individual media overrides fall back to this setting.'
  ),
  regDetail(
    'you-preferred-language-overrides',
    'Choose a specific preferred language for this media type, or keep Use all-media preference to inherit your global choice.'
  ),
  regDetail(
    'you-card-titles-detail',
    'Control whether poster cards show titles Always or Only on hover/keyboard focus for each media type. Touch screens keep titles visible.'
  ),
  regDetail(
    'you-book-home-sections',
    'Add, show or hide, and reorder book and audiobook rows shown on your Discover page. Changes take effect after clicking Save Sections.'
  ),
  regDetail(
    'you-discover-rows',
    'Toggle individual rows on or off on your Discover page. Off hides the row without deleting requests or library items.'
  ),
  regDetail(
    'you-reset-preferences',
    'Resets your personal Lumen theme, requesting toggles, music app, previews, book toggle, and Discover rows back to defaults. Does not reset Card Titles.'
  ),
  regDetail(
    'you-advanced-theme-overrides',
    'Administrators only: applies per-account hex color overrides or a built-in preset over the active Lumen theme.'
  ),
  regDetail(
    'you-quick-request',
    'When on, posters show quick Request buttons without opening the detail page. When off, tap or open a title to request it.'
  ),
  regDetail(
    'you-whole-series',
    'When on, requesting a TV show requests every available season in one step. When off, you pick seasons or episodes each time.'
  ),
  regDetail(
    'you-narrator-choice',
    'When on, audiobook requests prompt you to choose a narrator edition when multiple exist. When off, the best match is requested automatically.'
  ),
  regDetail(
    'you-request-options',
    'When on, quick poster requests ask for server, quality, and folder before submitting. When off, poster buttons submit immediately with defaults.'
  ),
  regDetail(
    'you-show-books',
    'When on, books and audiobooks appear in Discover, search, and quotas. When off, book and audiobook sections are hidden for your account.'
  ),
  regDetail(
    'you-request-limits',
    'Shows how many requests remain in your current rolling quota window per category. Quotas are configured by an administrator.'
  ),
  regDetail(
    'you-streaming-subscriptions',
    'Select streaming services you pay for in your region so request rules can warn or block duplicate requests for titles already on your services.'
  ),
  regDetail(
    'you-request-root-folders',
    'Overrides the destination root folder when your requests are sent to each media service. Leave on Use service default to let the server decide.'
  ),
  regDetail(
    'you-request-destinations',
    'Choose your preferred connected service for each request category. Other configured services remain available in request options. Automatic selection uses the configured service default, or the first compatible service when none is marked.'
  ),
  regDetail(
    'you-import-lists',
    'Links public IMDb, Goodreads, or Hardcover watchlists so newly added titles are automatically checked daily and requested using your permissions.'
  ),
  regDetail(
    'you-watchlist-sync',
    'When enabled for a media type, titles added to your synced watchlist are requested automatically subject to your approval and quota limits.'
  ),
  regDetail(
    'you-tv-first-episode',
    'When enabled, regular season requests include episode one from each selected season. Requests for specific episodes and automatic requests are unchanged.'
  ),
  regDetail(
    'you-tv-watch-gate',
    'When enabled, requesting later seasons requires watching the previous regular season (specials excluded). May require manager approval before toggling.'
  ),
  regDetail(
    'you-tv-episode-queue',
    'Controls how many upcoming episodes stay queued automatically during playback on interactive TV requests. Changing this updates existing and future interactive requests.'
  ),
  regDetail(
    'you-notifications',
    'Open personal notification settings to manage Email, OpenPGP, Discord, Telegram, Pushbullet, Pushover, and Browser Push alerts.'
  ),
  regDetail(
    'you-notification-email',
    'Enable or disable email delivery per request and issue event using the email address on your profile.'
  ),
  regDetail(
    'you-notification-openpgp',
    'Paste an ASCII-armored OpenPGP public key so notification emails sent to you are encrypted. Removing it stops email encryption.'
  ),
  regDetail(
    'you-notification-discord',
    'List up to 10 numeric Discord user IDs to mention on alerts the server allows. In Discord, enable Developer Mode and choose Copy User ID.'
  ),
  regDetail(
    'you-notification-telegram',
    'Start a chat with the server Telegram bot, enter your numeric Chat ID, optional forum Topic ID, and select which events to receive.'
  ),
  regDetail(
    'you-notification-pushbullet',
    'Enter your Pushbullet API access token to deliver selected events to Pushbullet. Saving an empty replacement keeps the current token.'
  ),
  regDetail(
    'you-notification-pushover',
    'Enter your 30-character Pushover application token and user or group key, choose an alert sound, and pick events.'
  ),
  regDetail(
    'you-notification-webpush',
    'Register this browser over HTTPS and choose which notification events trigger desktop or mobile browser push alerts.'
  ),
  regDetail(
    'you-linked-accounts',
    'Shows connected local password, media server, and OpenID sign-in methods. Unlinking stops sign-in through that provider.'
  ),
  regDetail(
    'you-link-media-server',
    'Links a Plex, Jellyfin, or Emby login to your existing SeerrNG account so either login signs into the same profile.'
  ),
  regDetail(
    'you-link-identity-provider',
    'Links an OpenID Connect provider configured on this server so you can sign in through SSO.'
  ),
  regDetail(
    'you-tracking-accounts',
    'Connects Trakt, AniList, or Simkl to improve discovery and watchlist sync. Allow writes lets SeerrNG update watched/list status on that service.'
  ),
  regDetail(
    'you-music-player',
    'Controls which music app opens when pressing Play on music items. Locked if set by your administrator.'
  ),
  regDetail(
    'you-music-previews',
    'When on, track cards play short 30-second audio previews inline. When off, preview playback stops and is hidden.'
  ),
  regDetail(
    'you-password',
    'Sets or changes your local password. Requires at least 8 characters. Changing your password revokes all active Client Tokens.'
  ),
  regDetail(
    'you-client-tokens',
    'Creates scoped personal API tokens (up to 10 active). Tokens are shown only once at creation and expire automatically.'
  ),
  regDetail(
    'you-saved-client-tokens',
    'Lists your active client tokens, scopes, and expiry dates. Revoking a token immediately disconnects that client.'
  ),
  regDetail(
    'you-permissions-view',
    'Read-only list of permissions granted to your account. Only administrators or user managers can edit permissions.'
  ),
  regDetail(
    'you-maturity-controls',
    'Sets maximum allowed movie and TV ratings for browsing and requests on your account. Titles without a matching rating are hidden.'
  ),
  regDetail(
    'you-media-server-info',
    'Shows the configured media server product for your sign-in and playback links.'
  ),

  // Personal per-field details
  fieldHelp(
    'account-current-password',
    'Verify your existing local password before changing it.',
    'Required when this account already has a local password. Left blank for first-time local password setup.'
  ),
  fieldHelp(
    'account-new-password',
    'Minimum 8 characters; invalidates existing client tokens.',
    'Enter a new local password of at least 8 characters. Saving a new password immediately invalidates all active client tokens.'
  ),
  fieldHelp(
    'account-confirm-password',
    'Re-enter the new password to confirm there are no typos.',
    'Must match New Password exactly before Save Password becomes available.'
  ),
  fieldHelp(
    'external-list-url',
    'Public URL of an IMDb watchlist or Goodreads shelf.',
    'Paste a public watchlist or RSS URL. Checked daily; matched titles are requested using your normal quotas and permissions.'
  ),
  fieldHelp(
    'external-list-token',
    'Personal Hardcover API token (16+ characters).',
    'Get your API key from hardcover.app/account/api. Used only to sync your Want to Read shelf.'
  ),
  fieldHelp(
    'book-section-add',
    'Pick a book or audiobook row to add to Discover.',
    'Adds the chosen shelf to your Discover Home Sections list until you save changes.'
  ),
  fieldHelp(
    'book-section-row',
    'Toggle Discover visibility or change display order.',
    'Uncheck Show on Home to keep the shelf configured while hiding it from your Discover screen.'
  ),
  fieldHelp(
    'card-title-kind',
    'Show titles always or only on hover/focus.',
    'On hover or keyboard focus keeps poster art clean on desktop; Always displays titles underneath every card. Touch devices always show titles.'
  ),
  fieldHelp(
    'theme-preset',
    'Apply a built-in palette preset to your account.',
    'Applying a preset writes preset colors to your account while keeping any explicit color overrides you already set.'
  ),
  fieldHelp(
    'theme-color',
    'Hex color token (#rrggbb) or empty for default.',
    'Enter a 6-digit hex color such as #2950e0. Clear the box and save to fall back to the active preset or theme default.'
  ),
  fieldHelp(
    'theme-json',
    'JSON map of CSS variable names to hex or numeric values.',
    'Advanced per-account theme overrides. Remove any key from the JSON object to restore its default value.'
  ),
  fieldHelp(
    'telegram-chat-id',
    'Numeric Telegram user or group chat ID.',
    'Start a conversation with the bot first, then enter your numeric chat ID (for example from @userinfobot). Required to enable Telegram alerts.'
  ),
  fieldHelp(
    'telegram-topic-id',
    'Optional numeric forum topic thread ID.',
    'Enter the topic number when routing Telegram messages into a specific topic in a forum supergroup.'
  ),
  fieldHelp(
    'telegram-silent',
    'Deliver Telegram messages without notification sound.',
    'When on, alerts arrive silently in Telegram. When off, Telegram plays your normal alert tone.'
  ),
  fieldHelp(
    'pushbullet-remove',
    'Delete your saved token and turn off Pushbullet events.',
    'Checking and saving clears the stored Pushbullet token and resets Pushbullet event flags to off.'
  ),
  fieldHelp(
    'pushover-app-token',
    '30-character Pushover application API token.',
    'Create an application in Pushover and paste its 30-character token. Required alongside User or Group Key to enable Pushover.'
  ),
  fieldHelp(
    'pushover-user-key',
    '30-character Pushover user or delivery group key.',
    'Found on your Pushover dashboard. Leave blank after saving to keep the existing credential.'
  ),
  fieldHelp(
    'pushover-remove',
    'Delete Pushover keys and turn off all Pushover events.',
    'Checking and saving clears both saved Pushover credentials and disables all Pushover notifications.'
  ),
  fieldHelp(
    'pushover-sound',
    'Notification tone played by the Pushover app.',
    'Requires a saved Pushover application token to load available sounds. Device default uses your phone Pushover preference.'
  ),
  fieldHelp(
    'link-media-username',
    'Your username on the connected media server.',
    'Enter the Jellyfin or Emby username you want to attach to this SeerrNG account.'
  ),
  fieldHelp(
    'link-media-password',
    'Password for the media server account.',
    'Sent once to verify ownership and link the account; never stored in plain text.'
  ),
  fieldHelp(
    'client-token-name',
    'Friendly name identifying which app or script uses this token.',
    'Used only to label this token in Your Tokens so you know what to revoke later. Up to 80 characters.'
  ),
  fieldHelp(
    'client-token-access',
    'Limit what endpoints this token can call.',
    'Discover and Request allows browsing and submitting requests; Discover Only is read-only; Request Only restricts browsing.'
  ),
  fieldHelp(
    'client-token-expiry',
    'Number of days until the token stops working.',
    'Choose 1, 7, 30, or 90 days. Changing your password revokes all active tokens immediately regardless of expiry.'
  ),

  // === ADMIN: Overview, General, Lumen Settings ===
  regDetail(
    'admin-application-title',
    'Displayed in the navigation bar, browser page titles, and emails. Cannot be empty.'
  ),
  regDetail(
    'admin-application-url',
    'Used to build invite, password-reset, and notification links (for example https://requests.example.com).'
  ),
  regDetail(
    'admin-youtube-url',
    'Optional base URL for an Invidious or self-hosted YouTube frontend; SeerrNG appends video IDs automatically.'
  ),
  regDetail(
    'admin-default-interface',
    'Full SeerrNG opens classic UI; Bundled Lumen serves Lumen under the same port; Standalone Lumen redirects visitors to Lumen Companion URL.'
  ),
  fieldHelp(
    'admin-companion-url',
    'Public URL where your standalone Lumen frontend is hosted.',
    'Required when Default Interface is set to Standalone Lumen. Visitors using the default interface redirect here.'
  ),
  regDetail(
    'admin-enforce-default-frontend',
    'On redirects every visitor to Default Interface even if a browser stored a preference. Off lets individuals switch interfaces.'
  ),
  regDetail(
    'admin-lock-lumen-non-admins',
    'On redirects guests and non-admin members to bundled Lumen and hides Full SeerrNG links. Administrators can still open classic SeerrNG.'
  ),
  regDetail(
    'admin-other-users-availability',
    'Show for Everyone treats all copies as available; Mark Shared labels requests made by others; Hide Shared shows availability only for your own completed requests.'
  ),
  regDetail(
    'admin-cache-images',
    'On stores TMDB posters and avatars on SeerrNG disk to speed up loads and reduce external calls. Off fetches images directly from TMDB.'
  ),
  regDetail(
    'admin-version-check',
    'On queries GitHub releases periodically and displays update badges for admins. Off disables update checks.'
  ),
  regDetail(
    'admin-local-login',
    'On lets users sign in with a local email or username and SeerrNG password. Keep at least one sign-in method enabled to avoid lockouts.'
  ),
  regDetail(
    'admin-media-server-login',
    'On lets users sign in with Plex, Jellyfin, or Emby credentials. Turning it off requires users to have local passwords or OpenID.'
  ),
  regDetail(
    'admin-new-plex-login',
    'On creates a SeerrNG account automatically with Default User Permissions when an eligible media server friend first signs in.'
  ),
  regDetail(
    'admin-jellyfin-quick-connect',
    'On restricts Jellyfin login to Quick Connect codes and blocks username/password sign-in. Requires Media Server Sign-In enabled.'
  ),
  regDetail(
    'admin-api-key',
    'Grants full server-level API access for third-party scripts and integrations. Regenerating invalidates the previous key immediately.'
  ),
  fieldHelp(
    'admin-spotify-client-id',
    'Spotify Developer app Client ID for playlist imports.',
    'Create an app at developer.spotify.com and paste its Client ID here so members can import public Spotify playlists and albums.',
    'lumen.adminGeneral.spotify.clientIdHelp'
  ),
  fieldHelp(
    'admin-spotify-client-secret',
    'Spotify app Client Secret (redacted after saving).',
    'Stored encrypted on the server and never shown again after saving. Leave blank to keep the existing secret.',
    'lumen.adminGeneral.spotify.clientSecretHelp'
  ),
  fieldHelp(
    'admin-spotify-remove-secret',
    'Clear the saved Spotify Client Secret and disable Spotify imports.',
    'Checking and saving removes the stored Spotify Client Secret immediately.'
  ),
  regDetail(
    'admin-download-path-mappings',
    'JSON array with {serviceType, serviceId?, remoteRoot, localRoot}. Maps remote *arr paths to read-only mounts inside SeerrNG for serving downloads.'
  ),
  regDetail(
    'admin-lumen-signin-server',
    'Overrides the detected media server product or custom display label shown in Lumen sign-in buttons, status badges, and Companion links.'
  ),
  regDetail(
    'admin-lumen-login-full-seerr',
    'On by default. Turn it off when members should only use Lumen, for example when Lumen runs as a separate companion and Keep Non-Administrators in Lumen is not available. Admins still reach full SeerrNG from the Lumen menu.'
  ),
  fieldHelp(
    'admin-lumen-login-style',
    'Choose between sign-in provider buttons or an immediate credential form.',
    'Buttons shows provider buttons and remembers each device’s last sign-in method; Form shows Jellyfin/Emby username and password inputs immediately.'
  ),
  fieldHelp(
    'admin-lumen-seerr-url',
    'Public URL opened by Full SeerrNG links in Lumen.',
    'Set when Standalone Lumen is hosted separately so Full SeerrNG links point to your main SeerrNG instance URL.'
  ),
  fieldHelp(
    'admin-lumen-audiobookshelf-url',
    'Public URL opened by Listen in Audiobookshelf buttons.',
    'Leave blank to use the external URL configured in Admin > Audiobookshelf.'
  ),
  fieldHelp(
    'admin-lumen-kavita-url',
    'Public URL opened by Read in Kavita buttons.',
    'Leave blank to fall back to the external URL saved on the Kavita connection page.'
  ),
  fieldHelp(
    'admin-lumen-branding-name',
    'Title displayed next to your logo and in browser tabs.',
    'Overrides SeerrNG in Lumen headers and page titles. Clear the field to show only your logo.'
  ),
  fieldHelp(
    'admin-lumen-branding-logo',
    'Custom header logo URL or uploaded image (up to 2 MB).',
    'Uploads PNG, JPEG, or WebP files to writable Lumen storage, or point to an HTTPS URL or mounted /branding/ asset.'
  ),
  fieldHelp(
    'admin-lumen-branding-icon',
    'Custom browser tab favicon URL or uploaded image (up to 2 MB).',
    'Square PNG, JPEG, WebP, or SVG icon used as the browser tab icon across Lumen.'
  ),
  fieldHelp(
    'admin-lumen-branding-shape',
    'Visual mask applied around the header logo.',
    'Rounded square and Circle crop square logos to a badge shape; As uploaded keeps transparent or wide wordmarks uncropped.'
  ),
  fieldHelp(
    'admin-lumen-branding-preview',
    'Live preview of how your brand mark appears in navigation.',
    'Updates immediately as you change Name, Logo, or Logo shape before saving.'
  ),
  fieldHelp(
    'admin-lumen-music-app',
    'Allow members to open tracks and albums in this music player.',
    'Turning an app off hides it from members’ You > Playback choices. If all apps are off, Play buttons hide and tracks keep previews only.'
  ),
  fieldHelp(
    'admin-lumen-music-default',
    'Default music player used for members who have not chosen one.',
    'Only apps enabled above can be picked. Members fall back to this player automatically.'
  ),

  // === ADMIN: Requests, Quotas, Permissions, Categories, Age Rating ===
  regDetail(
    'admin-4k-requests',
    'On enables 4K movie/series request options and separate 4K tracking globally. Off hides 4K options everywhere. Still requires a 4K Radarr/Sonarr service.'
  ),
  regDetail(
    'admin-partial-requests',
    'On lets members pick individual seasons or episodes on TV requests. Off requests entire series only.'
  ),
  regDetail(
    'admin-special-episodes',
    'On includes Season 0 specials in the TV season request picker. Off hides Season 0 from requests.'
  ),
  regDetail(
    'admin-track-episode-availability',
    'On tracks per-episode file presence across Sonarr and media servers. Sonarr tracking requires TheTVDB metadata provider to match episode numbers.'
  ),
  regDetail(
    'admin-tv-watch-gate-global',
    'On forces every non-bypass user to finish watching the previous regular season before requesting later seasons. Off lets individual accounts request opt-in.'
  ),
  regDetail(
    'admin-person-bulk-requests',
    'On adds a bulk-request control on actor and director pages (sent in batches of 100). Off requires requesting movies individually.'
  ),
  fieldHelp(
    'admin-quota-type',
    'Pick which media category’s default quota to inspect or save.',
    'Changing category switches the editor view. Clicking Save Default Quota saves ONLY the currently selected media type.'
  ),
  fieldHelp(
    'admin-quota-limit',
    'Maximum requests allowed in the window (0 = unlimited).',
    'Applies to users without a custom per-user quota. Set to 0 for unlimited requests; max 10,000 for defaults (100,000 per-user).'
  ),
  fieldHelp(
    'admin-quota-days',
    'Rolling day window for the request limit (0 = all-time).',
    'When Request Limit is positive, 0 counts total requests across all time; positive values measure a sliding N-day window.'
  ),
  regDetail(
    'admin-age-gate-default',
    'On restricts accounts without an explicit override from Adult content and titles above the rating ceiling. Off leaves new accounts unrestricted by default. Admins are always exempt.'
  ),
  regDetail(
    'admin-age-gate-country',
    'Two-letter ISO country code (for example US, GB, CA) whose content ratings are evaluated when filtering restricted accounts.'
  ),
  fieldHelp(
    'admin-age-gate-movie-max',
    'Highest movie certification restricted accounts can browse or request.',
    'Titles rated above this ceiling or lacking a recognized rating in the Rating Country are hidden from restricted accounts.'
  ),
  fieldHelp(
    'admin-age-gate-tv-max',
    'Highest TV certification restricted accounts can browse or request.',
    'Series rated above this ceiling or unrated in the Rating Country are blocked server-side for restricted accounts.'
  ),
  regDetail(
    'admin-include-adult',
    'On allows adult-flagged TMDB results in search and discovery for unrestricted users. Off hides adult TMDB results instance-wide.'
  ),
  fieldHelp(
    'admin-category-adult',
    'Allow adult-scene discovery and Whisparr v3 requests.',
    'Requires a configured Whisparr v3 service and explicit Adult permission per user. Restricted accounts never see Adult content.'
  ),
  fieldHelp(
    'admin-category-sports',
    'Allow live sports discovery, Tunerr guide, and Sportarr requests.',
    'Shows the Sports section in navigation and enables Sportarr / Tunerr sports request workflows.'
  ),
  fieldHelp(
    'managed-user-age-gate',
    'Override the instance age-gate restriction for this account.',
    'Use Server Default follows Admin > Age Rating; Restricted locks mature/adult content; Unrestricted allows full catalog (subject to Adult permission).'
  ),
  fieldHelp(
    'managed-user-indexer-details',
    'Control whether this user sees Prowlarr indexer names in search results.',
    'Requires global indexer details to be enabled on Prowlarr settings. Saves immediately on selection.'
  ),
  fieldHelp(
    'managed-user-request-dest',
    'Limit which Radarr/Sonarr service this user’s requests target.',
    'Select one or more destinations or leave unselected to use default server selection and Override Rules.'
  ),
  fieldHelp(
    'managed-user-quota-limit',
    'Maximum requests for this user and category (blank = server default).',
    'Leave both Limit and Days blank to inherit the instance default from Request Limits. Enter 0 limit for unlimited.'
  ),
  fieldHelp(
    'managed-user-quota-days',
    'Rolling day window for this user’s quota (0 = all time).',
    'Requires Request Limit if overriding. Leave both blank to fall back to the server default quota.'
  ),

  // === ADMIN: Network & Connection Hosts ===
  regDetail(
    'admin-csrf-protection',
    'On blocks cross-site state-changing requests via CSRF tokens; requires HTTPS so cookies transmit properly. Turning off lowers CSRF security.'
  ),
  regDetail(
    'admin-force-ipv4',
    'On tries IPv4 addresses before IPv6 for outbound calls. Useful when Docker containers lack working IPv6 routing.'
  ),
  regDetail(
    'admin-trust-proxy',
    'On reads X-Forwarded-* client IP headers from a single trusted reverse proxy. Keep off when exposed directly without a proxy.'
  ),
  regDetail(
    'admin-restrict-admin-signin',
    'On blocks Administrator logins outside Allowed Administrator Networks. When behind a reverse proxy, enable Trust Reverse Proxy and sanitize X-Forwarded-For.'
  ),
  regDetail(
    'admin-allowed-admin-networks',
    'Up to 100 IPv4/IPv6 addresses or CIDR ranges (one per line) permitted for Administrator sign-in when network restriction is enabled.'
  ),
  regDetail(
    'admin-dns-cache-settings',
    'On caches DNS lookups in memory using the Min/Max TTL below. Turn off if troubleshooting stale or changing LAN IP addresses.'
  ),
  regDetail(
    'admin-api-timeout',
    'Seconds SeerrNG waits for external APIs before aborting (0 disables the timeout). Too low a value can cause intermittent metadata failures.'
  ),
  regDetail(
    'admin-outbound-proxy',
    'On routes all outgoing SeerrNG HTTP/HTTPS service calls through the configured proxy host and port. Does not serve incoming HTTPS.'
  ),
  regDetail(
    'admin-proxy-password',
    'Optional password for authenticated outbound HTTP/HTTPS proxies. Leave blank after saving to keep the stored password.'
  ),
  regDetail(
    'admin-proxy-bypass',
    'Comma-separated hostnames or wildcard subdomains (for example *.local) accessed directly without using the outbound proxy.'
  ),
  regDetail(
    'admin-https-tls',
    'Disabled serves HTTP only; Self-signed generates a local certificate for HTTPS Port; Provided uses your PEM certificate and key paths. Listener changes require a restart.'
  ),
  fieldHelp(
    'network-dns-min-ttl',
    'Minimum seconds to cache a DNS record (unless DNS asks longer).',
    'Optional floor in seconds for in-memory DNS cache entries. Set to 0 or leave blank to use default TTL handling.'
  ),
  fieldHelp(
    'network-dns-max-ttl',
    'Maximum seconds to hold a cached DNS response.',
    'Caps how long DNS results stay cached before forcing a fresh lookup. Useful for dynamic LAN or container IPs.'
  ),
  fieldHelp(
    'network-proxy-host',
    'Hostname or IP address of the outbound HTTP/HTTPS proxy.',
    'Required when Outbound Proxy is enabled. Do not include http:// unless your proxy config expects only host/IP.'
  ),
  fieldHelp(
    'network-proxy-port',
    'TCP port of the outbound proxy server.',
    'Standard proxy ports include 8080, 3128, or 8888.'
  ),
  fieldHelp(
    'network-proxy-ssl',
    'Connect to the proxy server itself over TLS/HTTPS.',
    'Enable only if your proxy listener accepts encrypted TLS connections directly.'
  ),
  fieldHelp(
    'network-proxy-user',
    'Username for authenticated outbound proxies.',
    'Optional unless your proxy requires Basic authentication.'
  ),
  fieldHelp(
    'network-proxy-clear-password',
    'Remove the saved outbound proxy password on save.',
    'Check and save to clear the stored proxy password; while checked, the password field is disabled.'
  ),
  fieldHelp(
    'network-proxy-bypass-local',
    'Skip the outbound proxy for loopback and private LAN addresses.',
    'Keeps local Docker, LAN, and loopback requests to Radarr, Sonarr, Plex, and Prowlarr direct.'
  ),
  fieldHelp(
    'network-tls-port',
    'TCP port used by SeerrNG’s built-in HTTPS listener.',
    'Must differ from the HTTP port (default 5056). Changing this port requires restarting SeerrNG.'
  ),
  fieldHelp(
    'network-tls-hostnames',
    'SAN hostnames and IPs embedded in the self-signed certificate.',
    'Comma-separated DNS names and IP addresses (default localhost,127.0.0.1,::1) trusted when browsers verify the generated certificate.'
  ),
  fieldHelp(
    'network-tls-cert-file',
    'Path inside the SeerrNG process to the PEM certificate file.',
    'Must be readable by the SeerrNG container or process when Built-in HTTPS mode is set to Provided.'
  ),
  fieldHelp(
    'network-tls-key-file',
    'Path inside the SeerrNG process to the unencrypted private key.',
    'Must match Certificate file and remain readable only by the SeerrNG user.'
  ),
  fieldHelp(
    'network-tls-ca-file',
    'Optional path to an intermediate CA chain PEM file.',
    'Needed only if clients require intermediate certificates bundled with your Provided certificate.'
  ),
  fieldHelp(
    'network-tls-cert-notice',
    'Show certificate SHA-256 fingerprint on sign-in pages.',
    'Helps household members verify a self-signed or private CA certificate fingerprint when signing in.'
  ),
  fieldHelp(
    'network-tls-redirect-http',
    'Automatically redirect plain HTTP traffic to the HTTPS port.',
    'Save and test HTTPS first before enabling, or browsers may become unable to reach the UI if HTTPS fails.'
  ),
  fieldHelp(
    'network-tls-allow-http-auth',
    'Permit authenticated browser login cookies over plain HTTP.',
    'Disabled is safer; only enable on isolated LANs where clients cannot verify TLS, as session cookies over HTTP can be intercepted.'
  ),
  fieldHelp(
    'network-tls-http-ack',
    'Confirm you accept the risk of unencrypted HTTP login cookies.',
    'Required when Allow authenticated browser sessions over HTTP is enabled alongside Built-in HTTPS disabled.'
  ),
  fieldHelp(
    'connection-host-name',
    'Short friendly label shown in service host dropdowns.',
    'Pick a recognizable name such as Unraid Box or Docker Host (up to 64 characters; max 16 saved hosts).'
  ),
  fieldHelp(
    'connection-host-address',
    'Hostname or IP address without scheme or port.',
    'Enter only the host or IP (e.g. 192.168.1.20 or media-server). Selecting a saved host fills the Hostname input in service forms.'
  ),
  fieldHelp(
    'saved-connection-host',
    'Autofill the Hostname field from your Connection Hosts list.',
    'Selecting a saved host copies its hostname into the form below. Manage saved hosts on /admin/connection-hosts.'
  ),

  // === ADMIN: Discovery, Blocklist, Streaming Policy, Metadata, AI, Recognition, Swipe, Override Rules ===
  fieldHelp(
    'discovery-trakt-client-id',
    'Trakt API application Client ID for Watchlist & history linking.',
    'Register an application at trakt.tv/oauth/applications so users can connect Trakt under Linked Accounts.'
  ),
  fieldHelp(
    'discovery-anilist-client-id',
    'AniList OAuth Client ID for anime list syncing.',
    'Create an OAuth client in AniList Developer settings so users can authorize AniList under Linked Accounts.'
  ),
  fieldHelp(
    'discovery-anilist-client-secret',
    'AniList OAuth Client Secret (hidden after saving).',
    'Required alongside Client ID for AniList OAuth token exchange. Leave blank after saving to keep it.'
  ),
  fieldHelp(
    'discovery-simkl-client-id',
    'Simkl API Client ID for PIN-based watch tracking.',
    'Create an app at simkl.com/settings/developer so users can pair Simkl accounts via PIN.'
  ),
  fieldHelp(
    'discovery-mdblist-api-key',
    'Server MDBList API key for curated ratings and list enrichment.',
    'Generate an API key in your MDBList account preferences. Leave blank after saving to retain it.'
  ),
  fieldHelp(
    'discovery-region-discover',
    'Default country filter for Discover rows unless users override it.',
    'Leave on Any region to avoid restricting Discover results by release country.'
  ),
  fieldHelp(
    'discovery-region-streaming',
    'Default country for Watch Providers and streaming availability.',
    'Determines which streaming catalogs are checked for availability and user subscriptions unless overridden per user.'
  ),
  fieldHelp(
    'discovery-language-discover',
    'Default original spoken language filter for Discover.',
    'Leave on Any language to show releases in all original languages.'
  ),
  fieldHelp(
    'discovery-language-blocklist',
    'Language used when scanning tags/genres for automatic blocklisting.',
    'Independent of Discover Language; controls which TMDB tag/genre names and scan results are evaluated by blocklist jobs.'
  ),
  fieldHelp(
    'discovery-hide-available',
    'Hide titles already available in libraries from Discover rows.',
    'Affects Discover shelves instance-wide; search results still show available titles.'
  ),
  fieldHelp(
    'discovery-hide-blocklisted',
    'Hide blocklisted titles on Discover for blocklist managers.',
    'When off, users with Manage Blocklist permission can still spot blocklisted items on Discover.'
  ),
  fieldHelp(
    'discovery-blocklist-keywords',
    'Comma-separated TMDB keyword IDs automatically blocklisted by jobs.',
    'Up to 100 numeric TMDB keyword IDs. Use Find Keywords below to look up IDs by name.'
  ),
  fieldHelp(
    'discovery-blocklist-pages',
    'Number of TMDB result pages (0–250) scanned per tag or genre.',
    'Higher numbers blocklist deeper catalog pages during the Process Blocklist Rules job, at the cost of extra API calls (default 50).'
  ),
  fieldHelp(
    'streaming-policy-enabled',
    'Apply automatic approve, pending, or reject rules using streaming subscriptions.',
    'When off, user streaming subscriptions are informational only and do not block or alter requests.'
  ),
  fieldHelp(
    'streaming-policy-when',
    'Condition evaluated against the requester’s saved subscriptions.',
    'Triggers the Request action below when the requested movie or show matches Available or Unavailable on their selected services.'
  ),
  fieldHelp(
    'streaming-policy-action',
    'Action taken when the streaming condition matches.',
    'Reject blocks the request with your message; Require approval holds it as pending; Approve auto-approves it.'
  ),
  fieldHelp(
    'streaming-policy-rejection',
    'Message displayed to users when a request is rejected by this policy.',
    'Plain text explanation (up to 1,000 characters) telling members why the request was declined.'
  ),
  fieldHelp(
    'streaming-policy-override',
    'Allow individual users or request managers to bypass this rule.',
    'When on, permitted requests can override a streaming policy rejection.'
  ),
  fieldHelp(
    'identity-pack-ack',
    'Confirm publishing shared matches for every user on this server.',
    'Required safeguard because shared packs immediately apply to all users (personal title matches still take priority).'
  ),
  fieldHelp(
    'metadata-tv-provider',
    'Primary metadata source for TV series pages and seasons.',
    'TMDB uses The Movie Database; TheTVDB is required if you enable per-episode availability tracking with Sonarr. Test after changing.'
  ),
  fieldHelp(
    'metadata-anime-provider',
    'Primary metadata source for anime series and episodes.',
    'Choose between TMDB or TheTVDB for anime season and episode numbering.'
  ),
  fieldHelp(
    'metadata-caa-concurrent',
    'Maximum simultaneous Cover Art Archive requests (1–5).',
    'Keep low (1–2) to avoid rate-limiting by MusicBrainz / Cover Art Archive.'
  ),
  fieldHelp(
    'metadata-caa-rps',
    'Total Cover Art Archive requests allowed per second (1–50).',
    'Includes validated redirect hops to Internet Archive servers.'
  ),
  regDetail(
    'admin-metadata-books',
    'Comma-separated three-letter ISO codes (for example eng, fre, ger; up to 50). Leave blank to allow any language.'
  ),
  fieldHelp(
    'metadata-cred-comicvine',
    'Free ComicVine API key enabling comic discovery and searches.',
    'Register at comicvine.gamespot.com/api. Leave empty after saving to keep the stored key.'
  ),
  fieldHelp(
    'metadata-cred-metron',
    'Optional Metron token used as fallback for comic matching.',
    'Consulted when ComicVine search returns no match. Requires a Metron account.'
  ),
  fieldHelp(
    'metadata-cred-google-books',
    'Google Books API key for public magazine and book searches.',
    'Create a Books API key in Google Cloud Console alongside LazyLibrarian for magazine discovery.'
  ),
  fieldHelp(
    'metadata-cred-youtube',
    'Google YouTube Data API v3 key for importing public YouTube playlists.',
    'Required for resolving YouTube playlist tracks; not needed just for trailer links.'
  ),
  fieldHelp(
    'metadata-cred-remove',
    'Check and save to delete this saved metadata credential.',
    'Disables entering a replacement key while checked and removes the stored secret when saved.'
  ),
  regDetail(
    'admin-swipe',
    'On enables the Swipe recommendation deck in Lumen navigation. Off hides Swipe for every member.'
  ),
  fieldHelp(
    'ai-swipe-provider',
    'AI service used to rank Swipe cards and explain picks.',
    'Off uses catalog order without external AI calls. Anthropic or OpenAI-compatible servers send titles, taste notes, and swipe history to order decks.'
  ),
  fieldHelp(
    'ai-swipe-model',
    'Model identifier expected by your AI provider.',
    'Selecting Anthropic fills the default Claude model automatically (overwriting any previous typed model). For Ollama or LM Studio, enter the pulled model tag.'
  ),
  fieldHelp(
    'ai-swipe-base-url',
    'API base URL for OpenAI or compatible local servers.',
    'Example: https://api.openai.com/v1 or http://ollama:11434/v1. Ignored when using Anthropic.'
  ),
  fieldHelp(
    'ai-swipe-effort',
    'Controls reasoning effort sent to the AI model.',
    'Higher effort can improve recommendations but increases latency and token cost per Swipe deck.'
  ),
  fieldHelp(
    'ai-swipe-api-key',
    'Secret API key for Anthropic or remote OpenAI providers.',
    'Optional for local servers (such as Ollama) that do not require auth. Leave blank after saving to keep it.'
  ),
  fieldHelp(
    'ai-swipe-clear-key',
    'Delete the saved Discovery AI API key on save.',
    'Removes the stored key from server configuration; switching AI Provider to Off does not delete a saved key unless checked.'
  ),
  regDetail(
    'admin-recognition',
    'On allows users to share screenshots, URLs, and ISBNs to find and request titles. Off disables the Share to Request resolver.'
  ),
  fieldHelp(
    'recognition-local-ocr',
    'Extract text from uploaded screenshots locally with Tesseract.',
    'When on, text recognition runs on the SeerrNG server without sending images to any third-party AI.'
  ),
  fieldHelp(
    'recognition-vision-provider',
    'Optional external AI vision model for hard-to-read screenshots.',
    'Off uses local OCR only. Important: changing Vision Provider automatically unchecks Allow Uploaded Images Consent until you re-confirm it.'
  ),
  fieldHelp(
    'recognition-vision-base-url',
    'Base URL of an OpenAI-compatible vision server.',
    'Important: editing the Base URL automatically clears Allow Uploaded Images Consent so new endpoints require explicit re-approval.'
  ),
  fieldHelp(
    'recognition-vision-model',
    'Vision-capable model ID (for example claude-sonnet or gpt-4o).',
    'Must support image inputs on the chosen provider.'
  ),
  fieldHelp(
    'recognition-vision-api-key',
    'Secret API key for the Vision provider.',
    'Stored securely on the server and never shown again after saving.'
  ),
  fieldHelp(
    'recognition-vision-clear-key',
    'Delete the saved Vision API key on save.',
    'Clears the stored Vision API key when changes are saved.'
  ),
  fieldHelp(
    'recognition-external-consent',
    'Explicit consent required before sending user images to AI.',
    'Uploaded screenshots stay local unless checked. Changing Vision Provider or Base URL automatically unticks this box.'
  ),
  fieldHelp(
    'recognition-max-image',
    'Maximum upload size per screenshot in MiB (0.0625–20 MiB).',
    'Larger limits support uncompressed screenshots (default 6 MiB) at the cost of extra upload memory.'
  ),
  fieldHelp(
    'override-service',
    'Destination *arr service this override rule applies to.',
    'Changing the service type clears incompatible conditions and fetches quality profiles, root folders, and tags for the selected service.'
  ),
  fieldHelp(
    'override-condition',
    'Optional match filter; all non-empty conditions must match.',
    'Enter comma-separated numeric IDs or codes, or use Find Conditions by Name below to toggle values automatically.'
  ),
  fieldHelp(
    'override-setting',
    'Value applied to matching requests instead of the service default.',
    'Overrides the destination service’s default profile, root folder, or tags whenever all rule conditions match.'
  ),
  fieldHelp(
    'override-tag',
    'Automatically attach this tag on matching requests.',
    'Toggles inclusion of this service tag ID in the rule’s Tag IDs override list.'
  ),

  // === ADMIN: Notification Channels ===
  fieldHelp(
    'notify-enabled',
    'Turn this server-wide notification channel on or off.',
    'When off, no notifications are sent via this agent and per-user options for it are hidden where applicable.'
  ),
  fieldHelp(
    'notify-embed-poster',
    'Include media poster artwork inside supported notifications.',
    'Off sends text-only notifications. Some channels (like Apprise) do not embed posters.'
  ),
  fieldHelp(
    'notify-field-default',
    'Channel-specific connection or message setting.',
    'Saved secrets (SMTP Host, SMTP Username, tokens, signing secrets) appear blank on reload; use Clear to delete a stored value.'
  ),
  fieldHelp(
    'notify-email-encryption',
    'TLS mode used when connecting to the SMTP mail server.',
    'Automatic uses STARTTLS if offered; Implicit TLS uses SMTPS (port 465); Require STARTTLS fails if unencrypted; None sends plain SMTP.'
  ),
  fieldHelp(
    'notify-email-switch',
    'Optional server email formatting and delivery behavior.',
    'Require user email enforces recipients have a valid address; Allow Self-Signed permits private SMTP certificates; Public logo hides instance name.'
  ),
  fieldHelp(
    'notify-webhook-variables',
    'Substitute {placeholders} inside Webhook URL query or path.',
    'When on, you can use template variables inside the Webhook URL as well as the JSON Payload.'
  ),
  fieldHelp(
    'notify-discord-mentions',
    'Ping Discord users and the notification role on selected events.',
    'Off sends messages without @mentions; On tags configured Notification Role ID and user Discord IDs.'
  ),
  fieldHelp(
    'notify-discord-user-locale',
    'Send alerts in each recipient’s Display Language when possible.',
    'Falls back to the channel locale when a user has no locale override.'
  ),
  fieldHelp(
    'notify-slack-actions',
    'Add interactive Approve and Decline buttons to Slack alerts.',
    'Requires a Slack App Workspace ID, Signing Secret, and Slack-to-SeerrNG user mappings below.'
  ),
  fieldHelp(
    'notify-auth-mode',
    'Authentication method used when sending to this server.',
    'None sends unauthenticated requests; Username and Password adds HTTP Basic auth; Access Token uses a bearer token.'
  ),
  fieldHelp(
    'notify-ntfy-priority',
    'Urgency level (1 Minimum to 5 Urgent) attached to ntfy alerts.',
    'Controls phone sound/vibration and banner priority in the ntfy app (default 3).'
  ),
  fieldHelp(
    'notify-telegram-silent',
    'Deliver group or channel messages silently without chime.',
    'Maps to Telegram’s disable_notification flag for server alerts.'
  ),
  fieldHelp(
    'notify-pushover-sound',
    'Default notification sound played for Pushover server alerts.',
    'Populated after saving a valid Pushover Application API Token.'
  ),

  // === ADMIN: Services, Readers, Download Clients, Prowlarr, Libraries, Migration, Jobs ===
  fieldHelp(
    'servarr-backend',
    'Server software handling book and audiobook requests.',
    'Locked when editing an existing service (remove and re-add to switch backends). Defaults to port 8787 for ChaptarrNG/Bindery or 3000 for BookOrbit.'
  ),
  fieldHelp(
    'servarr-book-format',
    'Choose whether this service handles Ebooks, Audiobooks, or Both.',
    'ChaptarrNG/Readarr requires separate connections for Ebooks and Audiobooks; Bindery/BookOrbit supports Both Formats. Changing clears selected profile/folder.'
  ),
  fieldHelp(
    'servarr-bookorbit-user',
    'Optional BookOrbit username when signing in with user credentials.',
    'Leave blank if authenticating with a BookOrbit API key instead of username/password.'
  ),
  fieldHelp(
    'servarr-conn-name',
    'Display label used in SeerrNG logs and request pickers.',
    'Shown to permitted requesters when multiple services exist for the same media type.'
  ),
  fieldHelp(
    'servarr-conn-hostname',
    'Hostname or IP address (without http:// or port).',
    'You can also pick a Saved Connection Host above to populate this field.'
  ),
  fieldHelp(
    'servarr-conn-port',
    'TCP port where this service listens.',
    'Standard defaults: Radarr 7878, Sonarr 8989, Lidarr 8686, Readarr 8787, BookOrbit 3000, Mylar 8090, Kapowarr 5656.'
  ),
  fieldHelp(
    'servarr-conn-base-url',
    'Optional URL base path if served behind a reverse-proxy subpath.',
    'For example /radarr or /sonarr. Leave empty when served at root /.'
  ),
  fieldHelp(
    'servarr-conn-external-url',
    'Optional browser URL for admin Open in Service links.',
    'Used for clickable links only; API traffic continues using Hostname, Port, and Base Path.'
  ),
  fieldHelp(
    'servarr-conn-api-key',
    'API key (or BookOrbit password/key) from the service Settings.',
    'Required to test and save connections. After saving, leave empty or see Saved key placeholder to retain it.'
  ),
  fieldHelp(
    'servarr-root-folder',
    'Filesystem folder path on the service where downloads are stored.',
    'Required for Kapowarr; optional for Mylar.'
  ),
  fieldHelp(
    'servarr-use-ssl',
    'Connect to this service over HTTPS instead of HTTP.',
    'Enable only if the service port itself serves TLS/HTTPS.'
  ),
  fieldHelp(
    'servarr-default',
    'Mark as the default request destination for this media type.',
    'Requests automatically route here unless overridden by a user selection or Request Override Rule.'
  ),
  fieldHelp(
    'servarr-4k',
    'Designate this instance strictly for 4K/2160p requests.',
    'Only routes 4K requests; does not enable 4K globally (configure global 4K on Request Rules & Defaults).'
  ),
  fieldHelp(
    'servarr-sync',
    'Sync library and request availability from this service.',
    'Keep Availability in Sync / Enable Library Scan periodically checks this service to update item availability in SeerrNG.'
  ),
  fieldHelp(
    'servarr-search',
    'Control automatic indexer searching right after approval.',
    'Skip Automatic Search leaves approved items unsearched in *arr; for collectors, Search on Approval triggers an immediate search when approved.'
  ),
  fieldHelp(
    'servarr-tag-requests',
    'Automatically create and attach requester tags on sent items.',
    'Tags new entries in Radarr/Sonarr/Lidarr/Whisparr with the requester’s username and user ID.'
  ),
  fieldHelp(
    'servarr-anime-only',
    'Show this destination button only on anime titles.',
    'Useful for routing anime movies or series to a dedicated instance.'
  ),
  fieldHelp(
    'servarr-sonarr-option',
    'Sonarr series defaults applied to newly requested shows.',
    'Sets Series Type, Anime Series Type, Season Order (Official vs Automatic), and Monitoring mode when sending new series to Sonarr.'
  ),
  fieldHelp(
    'servarr-season-folders',
    'Organize downloaded series episodes into Season subfolders.',
    'Maps directly to Sonarr’s Season Folders flag when creating series.'
  ),
  fieldHelp(
    'servarr-min-availability',
    'Earliest release stage Radarr treats as available to grab.',
    'Released waits for home release; In Cinemas grabs theatrical cams; Announced monitors immediately.'
  ),
  fieldHelp(
    'servarr-queue-size',
    'Maximum active download queue items read from this service (default 1000).',
    'Caps queue polling size per scan so large download queues do not slow down status sync.'
  ),
  fieldHelp(
    'servarr-button-label',
    'Optional custom text shown on this server’s Request button.',
    'Helps members tell multiple Radarr/Sonarr servers apart (e.g. "Anime 4K").'
  ),
  fieldHelp(
    'servarr-bindery-mappings',
    'JSON map of numeric SeerrNG user IDs to Bindery user IDs.',
    'Maps each SeerrNG requester ID to a Bindery user ID (for example {"2": "user_abc"}) for request attribution.'
  ),
  fieldHelp(
    'servarr-tested-option',
    'Service profile, folder, or language loaded after Test.',
    'Run Test above to refresh Quality Profile, Root Folder, Metadata Profile, and Tag choices from the server before saving.'
  ),
  fieldHelp(
    'request-service-enable',
    'Enable or disable integration and requests through this service.',
    'Turning off stops new requests and hides status dashboards for this provider.'
  ),
  fieldHelp(
    'request-service-search-filter',
    'Optional exclusion filter string for Soulseek queries.',
    'Filters out unwanted terms or file types from slskdN search queries (up to 512 characters).'
  ),
  fieldHelp(
    'url-conn-server-url',
    'Full HTTP or HTTPS base URL including port and any subpath.',
    'Example: http://navidrome:4533 or https://jellystat.example.com.'
  ),
  fieldHelp(
    'url-conn-scan',
    'Periodically sync music library availability from Navidrome.',
    'When off, existing availability links remain until cleared, but new albums are not scanned automatically.'
  ),
  fieldHelp(
    'reader-abs-library',
    'Audiobookshelf library scanned for availability and playback links.',
    'Run Test Connection to populate libraries. Changing Hostname, Port, Base Path, HTTPS, or API Key clears the chosen library.'
  ),
  fieldHelp(
    'reader-delivery-opds',
    'Read-only OPDS catalog endpoint derived from the base URL.',
    'Copy into e-reader apps (such as KOReader or PocketBook) that browse your library over OPDS.'
  ),
  fieldHelp(
    'reader-delivery-komga',
    'Read-only Komga-compatible API endpoint derived from Grimmory.',
    'Copy into comic reader apps supporting the Komga API.'
  ),
  fieldHelp(
    'reader-delivery-preferred',
    'Default reader app used when delivering ebooks or comics.',
    'Choose between Grimmory and BookOrbit for automatic reader shelf delivery.'
  ),
  fieldHelp(
    'software-catalog-source',
    'Primary database used to identify emulation platforms and titles.',
    'QuestarrNG, ROMarrNG IGDB, or ROMarrNG DAT. Requires a saved ROMarrNG hostname to list and classify systems.'
  ),
  fieldHelp(
    'software-system-group',
    'Classify this emulated platform under Retro, Modern, or Unassigned.',
    'Controls whether games for this console appear in Retro Software or Modern Software categories (or stay hidden when Unassigned).'
  ),
  fieldHelp(
    'software-platform-match',
    'Override which IGDB platform maps to this ROMarrNG system.',
    'Keep Automatic unless ROMarrNG matched the wrong IGDB console ID.'
  ),
  fieldHelp(
    'software-steam-key',
    'Steam Web API key for importing a user’s owned Steam games.',
    'Obtain a key from steamcommunity.com/dev/apikey to enable Steam library matching.'
  ),
  fieldHelp(
    'tunerr-enable',
    'Enable Live TV guide feeds and recording requests via Tunerr.',
    'Off hides Live TV guide rows and Tunerr recording actions across Lumen.'
  ),
  fieldHelp(
    'tunerr-guide-window',
    'Hours of upcoming TV guide data to sync (6 to 336 hours).',
    'Larger windows show further ahead in the Live TV schedule (max 14 days = 336 hours).'
  ),
  fieldHelp(
    'download-client-type',
    'Software running on this download client (resets port and clears saved password).',
    'Warning: changing Client Type automatically resets the port to that client’s default and marks any saved password for removal.'
  ),
  fieldHelp(
    'download-client-live',
    'Poll this client for live download progress percentages.',
    'Download clients are used solely to show active progress bars in SeerrNG and do not dispatch downloads.'
  ),
  fieldHelp(
    'download-client-interval',
    'How often (1–60 seconds) SeerrNG refreshes active download progress.',
    'Applies to all enabled download clients. Shorter intervals update progress bars faster with slightly more polling.'
  ),
  fieldHelp(
    'prowlarr-connection-field',
    'Where SeerrNG reaches Prowlarr: hostname, port and optional base path.',
    'Use the address SeerrNG itself can reach, for example a container name or LAN address. Test the connection before saving.'
  ),
  fieldHelp(
    'prowlarr-search-rate',
    'How many indexer searches each person may run per minute (1–60).',
    'Applies to everyone. Each indexer can have its own lower limit under Search limits.'
  ),
  fieldHelp(
    'prowlarr-api-key',
    'The API key from Prowlarr’s Settings > General page.',
    'The saved key is never shown again. Leave the box empty to keep the saved key.'
  ),
  fieldHelp(
    'prowlarr-clear-api-key',
    'Removes the saved Prowlarr API key when you save.',
    'Searches through Prowlarr stop working until a new key is saved.'
  ),
  fieldHelp(
    'prowlarr-use-ssl',
    'Connect to Prowlarr over HTTPS.',
    'Turn on only when Prowlarr is served over HTTPS at this address.'
  ),
  fieldHelp(
    'prowlarr-show-details',
    'Lets search results show which indexer a release came from.',
    'When off, nobody sees indexer names. When on, people see them unless their account is set to hide them in Users.'
  ),
  fieldHelp(
    'prowlarr-category-ids',
    'Comma-separated Prowlarr category numbers sent with searches of this type.',
    'See Available Prowlarr categories above for the numbers. Leave empty to search without a category filter.'
  ),
  fieldHelp(
    'prowlarr-indexer-limit',
    'Per-person searches per minute (1–60) for this indexer.',
    'Leave blank to use the overall Searches per User per Minute limit.'
  ),
  fieldHelp(
    'media-server-discovered',
    'Connections Plex.tv reported for your Plex servers.',
    'Picking one fills in the hostname, port and HTTPS setting below. Unreachable connections cannot be picked. Use Discover Plex Servers to refresh the list.'
  ),
  fieldHelp(
    'media-server-address',
    'Where SeerrNG reaches your media server.',
    'Use an address SeerrNG itself can reach, such as a LAN address or container name. Save the connection to apply it.'
  ),
  fieldHelp(
    'media-server-external-url',
    'The public address people use to open the server in a browser.',
    'Used for links that open the media server. Leave empty to use the hostname above.'
  ),
  fieldHelp(
    'media-server-api-key',
    'An API key created in the media server’s admin settings.',
    'The saved key is never shown again. Leave the box empty to keep the saved key.'
  ),
  fieldHelp(
    'media-server-password-reset',
    'Optional page people are sent to when they forget their Jellyfin password.',
    'Leave empty to hide the password reset link on the sign-in page.'
  ),
  fieldHelp(
    'media-server-use-ssl',
    'Connect to the server over HTTPS.',
    'Turn on only when the server is served over HTTPS at this address and port.'
  ),
  fieldHelp(
    'media-server-web-app',
    'Optional Plex web app address used for Watch in Plex links.',
    'Leave empty to use https://app.plex.tv/desktop.'
  ),
  fieldHelp(
    'media-server-analyze-playback',
    'Asks Plex to analyze a TV season when someone plays one of its episodes.',
    'Only TV libraries that are turned on are used. Each season is retried at most once a day, and not again for 30 days once Plex has queued it.'
  ),
  fieldHelp(
    'media-server-bridge',
    'Lets Jellyfin users sign in to SeerrNG straight from Jellyfin.',
    'Saves as soon as you change it. Turning it off ends existing bridge sign-ins. Needs Jellyfin as the active media server with media-server sign-in on.'
  ),
  fieldHelp(
    'media-library-row',
    'Choose which libraries SeerrNG scans and how each one is read.',
    'Libraries that are not enabled are skipped by scans, so their titles do not show as available. Episode Order picks TMDB or TVDB numbering for a TV library (Automatic lets SeerrNG decide). Library Type lets a Plex music or book library count as Music or Audiobooks.'
  ),
  fieldHelp(
    'jobs-schedule-edit',
    'Pick a frequency preset or write a 6-field cron expression.',
    'Uses 6-field cron with leading seconds (for example 0 */5 * * * *). Running a job manually never modifies its saved schedule.'
  ),
  fieldHelp(
    'managed-user-profile-field',
    'Account display name or login email for this user.',
    'Changes save directly to the user’s SeerrNG account profile.'
  ),
  fieldHelp(
    'managed-user-password',
    'Set a new SeerrNG local password (minimum 8 characters).',
    'Allows this user to sign in locally with their email/username. Does not alter Plex or Jellyfin passwords.'
  ),
  fieldHelp(
    'download-setup-profile',
    'Which kinds of download clients this setup step offers.',
    'Only narrows the Client Type list while you set things up. It does not change clients you already saved.'
  ),
  fieldHelp(
    'setup-default-toggle',
    'A starting choice saved when you finish this setup step.',
    'Each choice can be changed later in Administration, under Requests & categories or People & access.'
  ),
];

export const SETTING_HELP: ReadonlyMap<string, SettingHelpSpec> = new Map(
  ENTRIES
);

export type TranslateFn = (
  key: string,
  fallback?: string,
  values?: Record<string, string | number>
) => string;

export function getRegistryHelp(
  registryId: string,
  t?: TranslateFn
): { helpKey: string; help: string } | undefined {
  const entry = REGISTRY_BY_ID.get(registryId);
  if (!entry) return undefined;
  return {
    helpKey: entry.helpKey,
    help: t ? t(entry.helpKey, entry.help) : entry.help,
  };
}

export function resolveSettingHelp({
  t,
  registryId,
  helpId,
  help,
  helpKey,
  helpValues,
  details,
  detailsKey,
  detailsValues,
}: {
  t: TranslateFn;
  registryId?: string;
  helpId?: string;
  help?: string;
  helpKey?: string;
  helpValues?: Record<string, string | number>;
  details?: string;
  detailsKey?: string;
  detailsValues?: Record<string, string | number>;
}): { help: string; details: string } {
  const lookupId = helpId ?? registryId;
  const spec = lookupId ? SETTING_HELP.get(lookupId) : undefined;
  const reg = registryId
    ? REGISTRY_BY_ID.get(registryId)
    : spec?.registryId
      ? REGISTRY_BY_ID.get(spec.registryId)
      : undefined;

  let resolvedHelp = '';
  if (helpKey || help) {
    resolvedHelp = helpKey ? t(helpKey, help, helpValues) : (help ?? '');
  } else if (reg) {
    resolvedHelp = t(reg.helpKey, reg.help, helpValues);
  } else if (spec) {
    resolvedHelp = t(spec.helpKey, spec.help, helpValues);
  }

  let resolvedDetails: string;
  if (detailsKey || details) {
    resolvedDetails = detailsKey
      ? t(detailsKey, details, detailsValues)
      : (details ?? '');
  } else if (spec) {
    resolvedDetails = t(spec.detailsKey, spec.details, detailsValues);
  } else {
    resolvedDetails = resolvedHelp;
  }

  return {
    help: resolvedHelp,
    details: resolvedDetails || resolvedHelp,
  };
}
