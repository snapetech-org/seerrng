import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { isAdministrator, useAuth } from '../auth';
import AvatarContent from '../components/AvatarContent';
import { CardTitleToggle } from '../components/CardTitleToggle';
import { ConfirmSheet } from '../components/ConfirmSheet';
import { canChooseRequestOptions, canRequestMusic } from '../components/detail';
import { PhoneSection } from '../components/MoreActions';
import { MusicPlayerSettings } from '../components/MusicPlayback';
import RequestLimits from '../components/RequestLimits';
import { SettingRow } from '../components/SettingRow';
import { SettingsSearch } from '../components/SettingsSearch';
import { useToast } from '../components/toast';
import { useExtras } from '../extras';
import { CAN_HOVER } from '../hooks';
import { useLumenLocale } from '../i18n';
import { Icon } from '../icons';
import { mediaServer, services } from '../mediaServer';
import {
  DISCOVER_ROWS,
  discoverRowLabel,
  RESETTABLE_PREFS,
  useExperience,
  usePrefs,
  useYouPage,
  type DiscoverRow,
} from '../settings';
import type { YouSection } from '../youPage';
import { canSeeRecent } from './Discover';

const WATCHLIST_PLEX_MASK = 16777216n | 33554432n;
const WATCHLIST_SEERR_MASK =
  8589934592n | 68719476736n | 549755813888n | 4398046511104n;
const WATCHLIST_AUTO_REQUEST_BIT = 8388608n;

function Toggle({
  id,
  registryId,
  path,
  title,
  titleKey,
  titleValues,
  sub,
  subKey,
  on,
}: {
  id?: string;
  registryId?: string;
  path: string;
  title: string;
  titleKey: string;
  titleValues?: Record<string, string | number>;
  sub?: string;
  subKey?: string;
  on: boolean;
}) {
  const { t } = useLumenLocale();
  const { set, locked } = usePrefs();
  const isLocked = locked.has(path);
  return (
    <SettingRow
      id={id}
      registryId={registryId}
      label={t(titleKey, title, titleValues)}
      help={
        isLocked
          ? t('lumen.me.setByAdmin', 'Set by your admin')
          : subKey
            ? t(subKey, sub)
            : sub
      }
      switchControl={{
        checked: on,
        disabled: isLocked,
        onToggle: () => {
          if (!isLocked) void set(path, !on).catch(() => {});
        },
      }}
    />
  );
}

function SettingLinkRow({
  id,
  settingId,
  title,
  subtitle,
  to,
}: {
  id?: string;
  settingId: string;
  title: string;
  subtitle?: string;
  to: string;
}) {
  const { t } = useLumenLocale();
  const open = t('lumen.me.open', 'Open');
  const openLink = t('lumen.me.openLink', 'Open {resource}', {
    resource: title,
  });
  return (
    <SettingRow id={id} registryId={settingId} label={title} help={subtitle}>
      <Link className="go" to={to} aria-label={openLink}>
        {open} <Icon name="chev" size="sm" />
      </Link>
    </SettingRow>
  );
}

interface LinkItem {
  id: string;
  settingId: string;
  title: string;
  subtitle?: string;
  to: string;
  visible: boolean;
}

function renderLinkRows(items: LinkItem[]): ReactNode[] {
  return items
    .filter((item) => item.visible)
    .map((item) => (
      <SettingLinkRow
        key={item.settingId}
        id={item.id}
        settingId={item.settingId}
        title={item.title}
        subtitle={item.subtitle}
        to={item.to}
      />
    ));
}

export default function Me() {
  const { t } = useLumenLocale();
  const { user, signOut } = useAuth();
  const toast = useToast();
  const {
    prefs,
    adminConfig,
    set,
    reset,
    locked,
    preferenceSaveError,
    retryPreferenceSave,
  } = usePrefs();
  // Profiles are presentation, never permission: the server keeps enforcing permissions and profiles can only hide, never grant.
  const experience = useExperience();
  const extras = useExtras();
  const [askReset, setAskReset] = useState(false);
  const isAdmin = isAdministrator(user?.permissions) && experience.isAdmin;
  const canManageUsers =
    isAdmin || (!experience.isPreview && ((user?.permissions ?? 0) & 8) !== 0);
  const rawPerms = user?.permissions;
  const permMask =
    typeof rawPerms === 'number' &&
    Number.isSafeInteger(rawPerms) &&
    rawPerms >= 0
      ? BigInt(rawPerms)
      : 0n;
  const canSeeWatchlist =
    isAdministrator(rawPerms) ||
    (permMask & (WATCHLIST_AUTO_REQUEST_BIT | WATCHLIST_SEERR_MASK)) !== 0n ||
    (user?.userType === 1 && (permMask & WATCHLIST_PLEX_MASK) !== 0n);

  const me = (key: string, fallback: string) => t(`lumen.me.${key}`, fallback);
  const secTitle = (key: string, fallback: string) =>
    t(`lumen.settingsSearch.section.${key}`, fallback);
  // an admin can hide parts of this page, or all of it, from people who aren't admins
  // (Member experience > You page); the account card, My Profile and Sign out always stay
  const you = useYouPage();
  const canSeeYouPage = you.page && experience.isMenuVisible('you');
  const shows = (section: YouSection) => canSeeYouPage && you.sections[section];
  const settingShows = (settingId: string) =>
    experience.isSettingVisible(settingId);

  const accountRows = renderLinkRows([
    {
      id: 'you-my-profile',
      settingId: 'you-my-profile',
      title: me('myProfile', 'My Profile'),
      to: '/household/me',
      visible: Boolean(user) && settingShows('you-my-profile'),
    },
    {
      id: 'you-account-settings',
      settingId: 'you-account-settings',
      title: me('accountSettings', 'Account Settings'),
      to: '/me/account#general',
      // like My Profile, the way to account settings stays when the page is hidden
      visible: settingShows('you-account-settings'),
    },
    {
      id: 'you-display-name',
      settingId: 'you-display-name',
      title: t(
        'components.UserProfile.UserSettings.UserGeneralSettings.displayName',
        'Display Name'
      ),
      subtitle: user?.displayName || undefined,
      to: '/me/account#account-username',
      visible: canSeeYouPage && settingShows('you-display-name'),
    },
    {
      id: 'you-email',
      settingId: 'you-email',
      title: t(
        'components.UserProfile.UserSettings.UserGeneralSettings.email',
        'Email'
      ),
      to: '/me/account#account-email',
      visible: canSeeYouPage && settingShows('you-email'),
    },
  ]);

  const showTheme = shows('appearance') && settingShows('you-theme');
  const showCardTitleQuick =
    shows('appearance') && settingShows('you-card-title-view');
  const lookLinkRows = shows('appearance')
    ? renderLinkRows([
        {
          id: 'you-display-language',
          settingId: 'you-display-language',
          title: t(
            'components.UserProfile.UserSettings.UserGeneralSettings.applanguage',
            'Display Language'
          ),
          to: '/me/account#display-language',
          visible: settingShows('you-display-language'),
        },
        {
          id: 'you-metadata-language',
          settingId: 'you-metadata-language',
          title: t(
            'components.UserProfile.UserSettings.UserGeneralSettings.metadataLanguage',
            'Metadata Language Code'
          ),
          to: '/me/account#account-metadata-locale',
          visible: settingShows('you-metadata-language'),
        },
        {
          id: 'you-regional-format',
          settingId: 'you-regional-format',
          title: t(
            'components.UserProfile.UserSettings.UserGeneralSettings.formatRegion',
            'Regional Format Code'
          ),
          to: '/me/account#account-format-region',
          visible: settingShows('you-regional-format'),
        },
        {
          id: 'you-discover-region',
          settingId: 'you-discover-region',
          title: t(
            'components.UserProfile.UserSettings.UserGeneralSettings.discoverRegion',
            'Discover Region'
          ),
          to: '/me/account#account-discover-region',
          visible: settingShows('you-discover-region'),
        },
        {
          id: 'you-streaming-region',
          settingId: 'you-streaming-region',
          title: t(
            'components.UserProfile.UserSettings.UserGeneralSettings.streamingRegion',
            'Streaming Region'
          ),
          to: '/me/account#account-streaming-region',
          visible: settingShows('you-streaming-region'),
        },
        {
          id: 'you-discover-language',
          settingId: 'you-discover-language',
          title: t(
            'components.UserProfile.UserSettings.UserGeneralSettings.originallanguage',
            'Discover Language'
          ),
          to: '/me/account#account-original-language',
          visible: settingShows('you-discover-language'),
        },
        {
          id: 'you-preferred-language-all',
          settingId: 'you-preferred-language-all',
          title: t(
            'components.UserProfile.UserSettings.UserGeneralSettings.preferredLanguageAll',
            'Preferred Language for All Media'
          ),
          to: '/me/account#preferred-language-all',
          visible: settingShows('you-preferred-language-all'),
        },
        {
          id: 'you-preferred-language-overrides',
          settingId: 'you-preferred-language-overrides',
          title: t(
            'lumen.settingsSearch.title.you-preferred-language-overrides',
            'Per-Media Preferred Languages'
          ),
          to: '/me/account#preferred-language-movie',
          visible: settingShows('you-preferred-language-overrides'),
        },
        {
          id: 'you-card-titles-detail',
          settingId: 'you-card-titles-detail',
          title: t(
            'components.UserProfile.UserSettings.UserGeneralSettings.cardTextVisibility',
            'Card Title Preferences'
          ),
          to: '/me/account#card-titles',
          visible: settingShows('you-card-titles-detail'),
        },
        {
          id: 'you-book-home-sections',
          settingId: 'you-book-home-sections',
          title: t(
            'lumen.account.bookSections.title',
            'Book and Audiobook Home Sections'
          ),
          to: '/me/account#book-home-sections',
          visible:
            (experience.isMenuVisible('books') ||
              experience.isMenuVisible('audiobooks')) &&
            settingShows('you-book-home-sections'),
        },
        {
          id: 'you-advanced-theme-overrides',
          settingId: 'you-advanced-theme-overrides',
          title: t(
            'pages.profile.advancedTheme.title',
            'Advanced Theme Preferences'
          ),
          to: '/me/account#advanced-theme',
          visible: isAdmin && settingShows('you-advanced-theme-overrides'),
        },
      ])
    : [];

  const visibleDiscoverRows = (
    Object.keys(DISCOVER_ROWS) as DiscoverRow[]
  ).filter(
    (r) =>
      experience.isDiscoverRowVisible(r) &&
      (prefs.showBooks || (r !== 'books' && r !== 'audiobooks')) &&
      (r !== 'newOnPlex' || canSeeRecent(user?.permissions))
  );
  const showDiscoverRowsSetting =
    shows('discoverRows') &&
    settingShows('you-discover-rows') &&
    visibleDiscoverRows.length > 0;
  const showResetPreferences =
    shows('discoverRows') && settingShows('you-reset-preferences');
  const showAnyLookAndLanguage =
    showTheme ||
    showCardTitleQuick ||
    lookLinkRows.length > 0 ||
    showDiscoverRowsSetting ||
    showResetPreferences;

  const showQuickReq =
    settingShows('you-quick-request') &&
    experience.features.requesting.quickRequest;
  const showWholeSeries =
    settingShows('you-whole-series') &&
    experience.features.requesting.seasonPicker;
  const showNarratorChoice =
    settingShows('you-narrator-choice') &&
    experience.features.requesting.narratorChoice;
  const showReqOptions =
    settingShows('you-request-options') &&
    canChooseRequestOptions(user?.permissions) &&
    experience.features.requesting.quickRequestOptions &&
    experience.features.requesting.serverQualityPicker;
  const showAnimeOpt =
    adminConfig.animeShortcut === true && experience.isMenuVisible('series');
  const showBooksOpt =
    settingShows('you-show-books') &&
    services().books &&
    (experience.isMenuVisible('books') ||
      experience.isMenuVisible('audiobooks'));
  const showRequestLimits =
    Boolean(user) &&
    shows('requestLimits') &&
    settingShows('you-request-limits');
  const showRequestToggles =
    shows('requesting') &&
    (showQuickReq ||
      showWholeSeries ||
      showNarratorChoice ||
      showReqOptions ||
      showAnimeOpt ||
      showBooksOpt);
  const requestLinkRows = renderLinkRows([
    {
      id: 'you-streaming-subscriptions',
      settingId: 'you-streaming-subscriptions',
      title: t(
        'lumen.account.streamingSubscriptions',
        'Streaming Subscriptions'
      ),
      to: '/me/account#streaming-subscriptions',
      visible:
        shows('requesting') && settingShows('you-streaming-subscriptions'),
    },
    {
      id: 'you-request-root-folders',
      settingId: 'you-request-root-folders',
      title: t('lumen.account.rootFoldersTitle', 'Default Request Folders'),
      to: '/me/account#request-root-folders',
      visible:
        shows('requesting') &&
        canChooseRequestOptions(user?.permissions) &&
        settingShows('you-request-root-folders'),
    },
    {
      id: 'you-watchlist-sync',
      settingId: 'you-watchlist-sync',
      title: t(
        'lumen.settingsSearch.title.you-watchlist-sync',
        'Auto-Request Watchlists'
      ),
      to: '/me/account#watchlist-sync-movies',
      visible:
        shows('requesting') &&
        canSeeWatchlist &&
        settingShows('you-watchlist-sync'),
    },
    {
      id: 'you-tv-watch-gate',
      settingId: 'you-tv-watch-gate',
      title: t(
        'components.UserProfile.UserSettings.UserTvSeasonWatchGateAccess.title',
        'Previous-season watch requirement'
      ),
      to: '/me/account/tv-requests#tv-watch-gate',
      visible: shows('requesting') && settingShows('you-tv-watch-gate'),
    },
    {
      id: 'you-tv-episode-queue',
      settingId: 'you-tv-episode-queue',
      title: t(
        'components.UserProfile.UserSettings.UserEpisodeQueueSettings.title',
        'Episode queue defaults'
      ),
      to: '/me/account/tv-requests#episode-queue',
      visible: shows('requesting') && settingShows('you-tv-episode-queue'),
    },
    {
      id: 'you-import-lists',
      settingId: 'you-import-lists',
      title: me('importLists', 'Import lists'),
      subtitle: me(
        'importListsHelp',
        'IMDb watchlists, Goodreads and Hardcover shelves'
      ),
      to: '/me/account#import-lists',
      visible: shows('importLists') && settingShows('you-import-lists'),
    },
  ]);
  const showAnyRequests =
    showRequestLimits || showRequestToggles || requestLinkRows.length > 0;

  const showNotifications = canSeeYouPage && settingShows('you-notifications');
  const notificationRows = showNotifications
    ? renderLinkRows([
        {
          id: 'you-notifications-all',
          settingId: 'you-notifications',
          title: t(
            'components.UserProfile.UserSettings.menuNotifications',
            'Notification Settings'
          ),
          to: '/me/account/notifications',
          visible: true,
        },
        {
          id: 'you-notification-email',
          settingId: 'you-notification-email',
          title: t(
            'components.UserProfile.UserSettings.UserNotificationSettings.email',
            'Email'
          ),
          to: '/me/account/notifications#notification-email',
          visible: settingShows('you-notification-email'),
        },
        {
          id: 'you-notification-openpgp',
          settingId: 'you-notification-openpgp',
          title: t(
            'components.UserProfile.UserSettings.UserNotificationSettings.pgpPublicKey',
            'OpenPGP'
          ),
          to: '/me/account/notifications#notification-openpgp',
          visible: settingShows('you-notification-openpgp'),
        },
        {
          id: 'you-notification-discord',
          settingId: 'you-notification-discord',
          title: t(
            'lumen.settingsSearch.title.you-notification-discord',
            'Discord Notifications'
          ),
          to: '/me/account/notifications#notification-discord',
          visible: settingShows('you-notification-discord'),
        },
        {
          id: 'you-notification-telegram',
          settingId: 'you-notification-telegram',
          title: t(
            'lumen.settingsSearch.title.you-notification-telegram',
            'Telegram Notifications'
          ),
          to: '/me/account/notifications#notification-telegram',
          visible: settingShows('you-notification-telegram'),
        },
        {
          id: 'you-notification-pushbullet',
          settingId: 'you-notification-pushbullet',
          title: t(
            'lumen.settingsSearch.title.you-notification-pushbullet',
            'Pushbullet Notifications'
          ),
          to: '/me/account/notifications#notification-pushbullet',
          visible: settingShows('you-notification-pushbullet'),
        },
        {
          id: 'you-notification-pushover',
          settingId: 'you-notification-pushover',
          title: t(
            'lumen.settingsSearch.title.you-notification-pushover',
            'Pushover Notifications'
          ),
          to: '/me/account/notifications#notification-pushover',
          visible: settingShows('you-notification-pushover'),
        },
        {
          id: 'you-notification-webpush',
          settingId: 'you-notification-webpush',
          title: t(
            'components.UserProfile.UserSettings.UserNotificationSettings.webpush',
            'Browser Push'
          ),
          to: '/me/account/notifications#notification-webpush',
          visible: settingShows('you-notification-webpush'),
        },
      ])
    : [];

  const linkedAccountRows = canSeeYouPage
    ? renderLinkRows([
        {
          id: 'you-linked-accounts-row',
          settingId: 'you-linked-accounts',
          title: t('lumen.account.linked.signInMethods', 'Sign-in Methods'),
          to: '/me/account/linked-accounts#sign-in-methods',
          visible: settingShows('you-linked-accounts'),
        },
        {
          id: 'you-link-media-server',
          settingId: 'you-link-media-server',
          title: t(
            'lumen.settingsSearch.title.you-link-media-server',
            'Link Media Server Account'
          ),
          to: '/me/account/linked-accounts#link-media-server',
          visible: settingShows('you-link-media-server'),
        },
        {
          id: 'you-link-identity-provider',
          settingId: 'you-link-identity-provider',
          title: t(
            'components.UserProfile.UserSettings.UserLinkedAccountsSettings.linkIdentityProvider',
            'Link an Identity Provider'
          ),
          to: '/me/account/linked-accounts#link-identity-provider',
          visible: settingShows('you-link-identity-provider'),
        },
        {
          id: 'you-tracking-accounts',
          settingId: 'you-tracking-accounts',
          title: t('lumen.discoveryAccounts.heading', 'Tracking Accounts'),
          to: '/me/account/linked-accounts#tracking-accounts',
          visible: settingShows('you-tracking-accounts'),
        },
      ])
    : [];

  const showPlayback =
    shows('play') &&
    canRequestMusic(user?.permissions) &&
    experience.isMenuVisible('music') &&
    extras.list.some((extra) => extra.key === 'music') &&
    (settingShows('you-music-player') || settingShows('you-music-previews'));

  const privacyLinkRows = canSeeYouPage
    ? renderLinkRows([
        {
          id: 'you-password',
          settingId: 'you-password',
          title: t(
            'components.UserProfile.UserSettings.menuChangePass',
            'Password'
          ),
          to: '/me/account#password',
          visible: settingShows('you-password'),
        },
        {
          id: 'you-client-tokens',
          settingId: 'you-client-tokens',
          title: t('lumen.clientTokens.createToken', 'Create Client Token'),
          to: '/me/account/client-tokens#create-token',
          visible: settingShows('you-client-tokens'),
        },
        {
          id: 'you-saved-client-tokens',
          settingId: 'you-saved-client-tokens',
          title: t('lumen.clientTokens.yourTokens', 'Your Tokens'),
          to: '/me/account/client-tokens#your-tokens',
          visible: settingShows('you-saved-client-tokens'),
        },
        {
          id: 'you-permissions-view',
          settingId: 'you-permissions-view',
          title: t(
            'components.UserProfile.UserSettings.menuPermissions',
            'Permissions'
          ),
          to: '/me/account#account-permissions',
          visible: settingShows('you-permissions-view'),
        },
        {
          id: 'you-maturity-controls',
          settingId: 'you-maturity-controls',
          title: t(
            'components.UserProfile.UserSettings.menuMaturityControls',
            'Maturity Controls'
          ),
          to: '/me/account#maturity-controls',
          visible: canManageUsers && settingShows('you-maturity-controls'),
        },
      ])
    : [];
  const showMediaServerInfo =
    shows('more') && settingShows('you-media-server-info');
  const showAnyPrivacy = privacyLinkRows.length > 0 || showMediaServerInfo;

  return (
    <>
      <header className="ph">
        <div className="ph-row">
          <div>
            <h1>{t('components.Layout.Sidebar.you', 'You')}</h1>
          </div>
        </div>
      </header>
      <SettingsSearch context="you" />
      {preferenceSaveError && (
        <div className="empty" role="alert">
          <b>
            {me(
              'preferencesSaveFailure',
              'Lumen preferences could not be synced to your account.'
            )}
          </b>
          <button className="btn btn-tonal" onClick={retryPreferenceSave}>
            {me('retry', 'Retry')}
          </button>
        </div>
      )}
      <div className="me-card">
        <span className="avatar">
          <AvatarContent
            key={user?.id}
            name={user?.displayName}
            avatar={user?.avatar}
          />
        </span>
        <div>
          <b>{user?.displayName}</b>
          <small>{t('lumen.me.signedInTo', 'Signed in to SeerrNG')}</small>
        </div>
      </div>

      {accountRows.length > 0 && (
        <PhoneSection id="you-account" title={secTitle('account', 'Account')}>
          <div className="setlist">{accountRows}</div>
        </PhoneSection>
      )}

      {showAnyLookAndLanguage && (
        <PhoneSection
          id="you-look-language"
          title={secTitle('lookLanguage', 'Look & language')}
        >
          {(showTheme || showCardTitleQuick || lookLinkRows.length > 0) && (
            <div className="setlist">
              {showTheme && (
                <SettingRow
                  id="theme"
                  registryId="you-theme"
                  label={me('theme', 'Theme')}
                  help={
                    locked.has('theme')
                      ? me('setByAdmin', 'Set by your admin')
                      : me('darkDefault', 'Dark is the default')
                  }
                >
                  <div
                    className="seg"
                    role="group"
                    aria-label={me('theme', 'Theme')}
                  >
                    {(['dark', 'light', 'system'] as const).map((v) => (
                      <button
                        key={v}
                        disabled={locked.has('theme')}
                        aria-pressed={prefs.theme === v}
                        onClick={() => void set('theme', v).catch(() => {})}
                      >
                        {me(
                          `theme.${v}`,
                          v === 'system'
                            ? 'Device'
                            : v[0].toUpperCase() + v.slice(1)
                        )}
                      </button>
                    ))}
                  </div>
                </SettingRow>
              )}
              {showCardTitleQuick && (
                <CardTitleToggle row kinds={['movie', 'tv', 'album', 'book']} />
              )}
              {lookLinkRows}
            </div>
          )}
          {showDiscoverRowsSetting && (
            <div
              id="discover-rows"
              className="phone-sub"
              style={{
                marginTop:
                  showTheme || showCardTitleQuick || lookLinkRows.length > 0
                    ? 14
                    : 0,
              }}
            >
              <h3 className="phone-sub-title">
                {me('discoverRows', 'Discover rows')}
              </h3>
              <div className="setlist">
                {visibleDiscoverRows.map((r) => (
                  <Toggle
                    key={r}
                    id={`row-${r.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}`}
                    registryId="you-discover-rows"
                    path={`rows.${r}`}
                    on={prefs.rows[r]}
                    titleKey={
                      r === 'newOnPlex'
                        ? 'lumen.me.row.newOnServer'
                        : `lumen.me.row.${r}`
                    }
                    title={discoverRowLabel(r)}
                    titleValues={
                      r === 'newOnPlex'
                        ? { server: mediaServer().name }
                        : undefined
                    }
                    subKey="lumen.me.discoverRowHelp"
                    sub="Show or hide this row on your Discover home screen."
                  />
                ))}
              </div>
            </div>
          )}
          {showResetPreferences && (
            <button
              id="reset-preferences"
              className="btn btn-quiet btn-sm"
              style={{
                marginTop:
                  showTheme ||
                  showCardTitleQuick ||
                  lookLinkRows.length > 0 ||
                  showDiscoverRowsSetting
                    ? 10
                    : 0,
              }}
              onClick={() => setAskReset(true)}
            >
              {me('resetDefaults', 'Reset to defaults')}
            </button>
          )}
        </PhoneSection>
      )}

      {showAnyRequests && (
        <PhoneSection
          id="you-requests"
          title={secTitle('requests', 'Requests')}
        >
          {showRequestLimits && user && (
            <RequestLimits
              id={user.id}
              categories={
                prefs.showBooks ? ['movie', 'tv', 'book'] : ['movie', 'tv']
              }
            />
          )}
          {(showRequestToggles || requestLinkRows.length > 0) && (
            <div className="setlist">
              {shows('requesting') && showQuickReq && (
                <Toggle
                  id="hover-request"
                  registryId="you-quick-request"
                  path="hoverRequest"
                  on={prefs.hoverRequest}
                  titleKey="lumen.me.quickRequestTitle"
                  title="Quick request on posters"
                  subKey={
                    CAN_HOVER
                      ? 'lumen.me.quickRequestHover'
                      : 'lumen.me.quickRequestTouch'
                  }
                  sub={
                    CAN_HOVER
                      ? 'Hovering a poster shows Request without opening it'
                      : 'A + on each poster requests it without opening it'
                  }
                />
              )}
              {shows('requesting') && showWholeSeries && (
                <Toggle
                  id="whole-series-default"
                  registryId="you-whole-series"
                  path="wholeSeriesDefault"
                  on={prefs.wholeSeriesDefault}
                  titleKey="lumen.me.wholeSeriesTitle"
                  title="Request whole series by default"
                  subKey="lumen.me.wholeSeriesHelp"
                  sub="Off: pick seasons yourself every time"
                />
              )}
              {shows('requesting') && showNarratorChoice && (
                <Toggle
                  id="narrator-choice"
                  registryId="you-narrator-choice"
                  path="narratorChoice"
                  on={prefs.narratorChoice}
                  titleKey="lumen.me.narratorTitle"
                  title="Choose audiobook narrators"
                  subKey="lumen.me.narratorHelp"
                  sub="Off: one straight Request button, best available recording"
                />
              )}
              {shows('requesting') && showReqOptions && (
                <Toggle
                  id="request-options"
                  registryId="you-request-options"
                  path="requestOptions"
                  on={prefs.requestOptions}
                  titleKey="lumen.me.requestOptionsTitle"
                  title="Choose server and folder on quick requests"
                  subKey="lumen.me.requestOptionsHelp"
                  sub="Off: poster Request buttons use the default server, quality and folder"
                />
              )}
              {shows('requesting') && showAnimeOpt && (
                <Toggle
                  id="show-anime"
                  path="showAnime"
                  on={prefs.showAnime}
                  titleKey="lumen.me.showAnime"
                  title="Show Anime under Series"
                />
              )}
              {shows('requesting') && showBooksOpt && (
                <Toggle
                  id="show-books"
                  registryId="you-show-books"
                  path="showBooks"
                  on={prefs.showBooks}
                  titleKey="lumen.me.showBooksTitle"
                  title="Show books and audiobooks"
                  subKey="lumen.me.showBooksHelp"
                  sub="Off: Lumen is movies and series only"
                />
              )}
              {requestLinkRows}
            </div>
          )}
        </PhoneSection>
      )}

      {notificationRows.length > 0 && (
        <PhoneSection
          id="you-notifications"
          title={secTitle('notifications', 'Notifications')}
        >
          <div className="setlist">{notificationRows}</div>
        </PhoneSection>
      )}

      {linkedAccountRows.length > 0 && (
        <PhoneSection
          id="you-linked-accounts"
          title={secTitle('linkedAccounts', 'Linked accounts')}
        >
          <div className="setlist">{linkedAccountRows}</div>
        </PhoneSection>
      )}

      {showPlayback && (
        <PhoneSection
          id="you-playback"
          title={secTitle('playback', 'Playback')}
        >
          <MusicPlayerSettings />
        </PhoneSection>
      )}

      {showAnyPrivacy && (
        <PhoneSection id="you-privacy" title={secTitle('privacy', 'Privacy')}>
          <div className="setlist">
            {privacyLinkRows}
            {showMediaServerInfo && (
              <SettingRow
                id="media-server-info"
                registryId="you-media-server-info"
                label={t('lumen.me.mediaServer', 'Media server: {name}', {
                  name: mediaServer().name,
                })}
                help={
                  isAdmin
                    ? mediaServer().source === 'config'
                      ? me(
                          'mediaServerAdmin',
                          'Set by your admin in lumen-config.json'
                        )
                      : me(
                          'mediaServerFollows',
                          'Follows SeerrNG’s media server setting'
                        )
                    : undefined
                }
              />
            )}
          </div>
        </PhoneSection>
      )}

      {askReset && (
        <ConfirmSheet
          title={me('resetDefaultsQuestion', 'Reset to defaults?')}
          body={me(
            'resetPreferencesListHelp',
            'The following settings will be reset:'
          )}
          confirm={me('reset', 'Reset')}
          onClose={() => setAskReset(false)}
          onConfirm={() => {
            setAskReset(false);
            void reset().catch(() => {});
          }}
        >
          <ul className="reset-list">
            {RESETTABLE_PREFS.filter(
              ({ path }) => path !== 'showAnime' || showAnimeOpt
            ).map(({ path, labelKey, fallback }) => (
              <li key={path}>
                {t(
                  labelKey,
                  path === 'rows.newOnPlex'
                    ? discoverRowLabel('newOnPlex')
                    : fallback,
                  path === 'rows.newOnPlex'
                    ? { server: mediaServer().name }
                    : undefined
                )}
              </li>
            ))}
          </ul>
        </ConfirmSheet>
      )}

      <button
        className="btn btn-quiet"
        style={{ justifySelf: 'start' }}
        onClick={() =>
          signOut().catch(() =>
            toast(me('signOutFailure', 'Couldn’t sign out. Try again.'))
          )
        }
      >
        {me('signOut', 'Sign out')}
      </button>
    </>
  );
}
