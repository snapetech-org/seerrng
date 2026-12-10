import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { isAdministrator, useAuth } from '../auth';
import { Section } from '../components/cards';
import { PhoneSection, PhoneSubsection } from '../components/MoreActions';
import {
  formatServiceStatusDetail,
  formatServiceStatusLabel,
} from '../components/ServiceCardsGrid';
import { SettingsSearch } from '../components/SettingsSearch';
import { fullSeerrUrl } from '../components/Shell';
import { useApi, usePublicSettings } from '../hooks';
import { useLumenLocale } from '../i18n';
import { Icon } from '../icons';
import { sessionGeneration } from '../sessionState';
import { usePrefs } from '../settings';
import { SERVICE_CARD_CATALOG } from '../settings/serviceStatus';
import { useLazyServiceStatuses } from '../settings/useServiceStatuses';

const destinationMessages: Record<string, string> = {
  'Setup Guide': 'lumen.admin.dest.setupGuide',
  'General Settings': 'lumen.admin.dest.general',
  'Network Settings': 'lumen.admin.dest.network',
  'Connection Hosts': 'lumen.admin.dest.connectionHosts',
  'Prowlarr Settings': 'lumen.admin.dest.prowlarr',
  'Radarr Services': 'lumen.admin.dest.radarr',
  'Sonarr Services': 'lumen.admin.dest.sonarr',
  'Lidarr Services': 'lumen.admin.dest.lidarr',
  'Aurral Services': 'lumen.admin.dest.aurral',
  'Book and Audiobook Services': 'lumen.admin.dest.books',
  'LazyLibrarian Services': 'lumen.admin.dest.lazyLibrarian',
  'Mylar Services': 'lumen.admin.dest.mylar',
  'Kapowarr Services': 'lumen.admin.dest.kapowarr',
  'BackIssue Services': 'lumen.admin.dest.backIssue',
  'Software Acquisition': 'lumen.admin.dest.softwareAcquisition',
  'Tunerr Settings': 'lumen.admin.dest.tunerr',
  'Sportarr Services': 'lumen.admin.dest.sportarr',
  'Soulseek Settings': 'lumen.admin.dest.soulseek',
  'Reader Delivery': 'lumen.admin.dest.readerDelivery',
  'Share and Image Recognition': 'lumen.admin.dest.shareRecognition',
  'Swipe Settings': 'lumen.admin.dest.swipe',
  'Request Override Rules': 'lumen.admin.dest.overrideRules',
  'Download Client Settings': 'lumen.admin.dest.downloadClients',
  'ReadMeABook Settings': 'lumen.admin.dest.readmeabook',
  'Navidrome Settings': 'lumen.admin.dest.navidrome',
  'Jellystat Settings': 'lumen.admin.dest.jellystat',
  'Audiobookshelf Settings': 'lumen.admin.dest.audiobookshelf',
  'Kavita Settings': 'lumen.admin.dest.kavita',
  'Whisparr Services': 'lumen.admin.dest.whisparr',
  'Discovery Integrations': 'lumen.admin.dest.discovery',
  'Metadata Providers': 'lumen.admin.dest.metadata',
  'Instance Notifications': 'lumen.admin.dest.notifications',
  'Library Migration': 'lumen.admin.dest.libraryMigration',
  'Media Server Libraries': 'lumen.admin.dest.mediaLibraries',
  'Media Categories': 'lumen.admin.dest.categories',
  'Scheduled Jobs': 'lumen.admin.dest.jobs',
  'About SeerrNG': 'lumen.admin.dest.about',
  'System Logs': 'lumen.admin.dest.logs',
  Users: 'lumen.admin.dest.users',
  'System Caches': 'lumen.admin.dest.caches',
  'Member experience': 'lumen.admin.dest.lumenSettings',
  '4K Requests': 'lumen.admin.dest.4k',
  'Application API Key': 'lumen.admin.dest.apiKey',
  'Download Client Refresh Interval': 'lumen.admin.dest.downloadRefresh',
  'Spotify Playlist Import': 'lumen.admin.dest.spotifyImport',
  'Steam Library Import': 'lumen.admin.dest.steamImport',
  'Default Request Quotas': 'lumen.admin.dest.quotas',
  'Default User Permissions': 'lumen.admin.dest.defaultPermissions',
  'Default User Categories': 'lumen.admin.dest.defaultCategories',
  'Request Defaults': 'lumen.admin.dest.requestDefaults',
  'Request Rules & Defaults': 'lumen.admin.dest.requestRules',
  'Age Rating': 'lumen.admin.dest.ageRating',
  'AI Provider': 'lumen.admin.dest.aiProvider',
  'Request Limits': 'lumen.admin.dest.requestLimits',
};

const destinations = [
  ['Setup Guide', '/admin#setup-checklist'],
  ['Overview & setup', '/admin'],
  ['General Settings', '/admin/general'],
  ['Age Rating', '/admin/age-rating'],
  ['Request Limits', '/admin/request-limits'],
  ['Request Rules & Defaults', '/admin/requests'],
  ['AI Provider', '/admin/ai'],
  ['Network Settings', '/admin/network'],
  ['Connection Hosts', '/admin/connection-hosts'],
  ['Prowlarr Settings', '/admin/prowlarr'],
  ['Radarr Services', '/admin/radarr'],
  ['Sonarr Services', '/admin/sonarr'],
  ['Lidarr Services', '/admin/lidarr'],
  ['Aurral Services', '/admin/aurral'],
  ['Book and Audiobook Services', '/admin/readarr'],
  ['LazyLibrarian Services', '/admin/lazylibrarian'],
  ['Mylar Services', '/admin/mylar'],
  ['Kapowarr Services', '/admin/kapowarr'],
  ['BackIssue Services', '/admin/backissue'],
  ['Software Acquisition', '/admin/software-acquisition'],
  ['Tunerr Settings', '/admin/tunerr'],
  ['Sportarr Services', '/admin/sportarr'],
  ['Soulseek Settings', '/admin/soulseek'],
  ['Reader Delivery', '/admin/reader-delivery'],
  ['Share and Image Recognition', '/admin/recognition'],
  ['Swipe Settings', '/admin/swipe'],
  ['Request Override Rules', '/admin/override-rules'],
  ['Download Client Settings', '/admin/download-clients'],
  ['ReadMeABook Settings', '/admin/readmeabook'],
  ['Navidrome Settings', '/admin/navidrome'],
  ['Jellystat Settings', '/admin/jellystat'],
  ['Audiobookshelf Settings', '/admin/audiobookshelf'],
  ['Kavita Settings', '/admin/kavita'],
  ['Whisparr Services', '/admin/whisparr'],
  ['Discovery Integrations', '/admin/discovery'],
  ['Metadata Providers', '/admin/metadata'],
  ['Instance Notifications', '/admin/notifications'],
  ['Library Migration', '/admin/library-migration'],
  ['Media Server Libraries', '/admin/media-libraries'],
  ['Media Categories', '/admin/categories'],
  ['Scheduled Jobs', '/admin/jobs'],
  ['About SeerrNG', '/admin/about'],
  ['System Logs', '/admin/logs'],
  ['Users', '/admin/users'],
  ['System Caches', '/admin/caches'],
  ['Member experience', '/admin/lumen'],
] as const;

const serviceGroups = {
  'tv-movies': {
    label: 'TV and Movies',
    pages: ['radarr', 'sonarr', 'tunerr', 'sportarr', 'whisparr', 'jellystat'],
  },
  'audiobooks-books': {
    label: 'Audiobooks and Books',
    pages: [
      'readarr',
      'reader-delivery',
      'readmeabook',
      'audiobookshelf',
      'lazylibrarian',
      'mylar',
      'kapowarr',
      'backissue',
      'kavita',
    ],
  },
  music: {
    label: 'Music',
    pages: ['lidarr', 'aurral', 'soulseek', 'navidrome'],
  },
  'tools-other': {
    label: 'System Services',
    pages: [
      'connection-hosts',
      'prowlarr',
      'download-clients',
      'override-rules',
      'software-acquisition',
      'recognition',
    ],
  },
} satisfies Record<string, { label: string; pages: string[] }>;
const groupMessages: Record<string, string> = {
  'tv-movies': 'lumen.admin.group.tvMovies',
  'audiobooks-books': 'lumen.admin.group.booksAudiobooks',
  music: 'lumen.admin.group.music',
  'tools-other': 'lumen.admin.group.systemServices',
};

// The Administration home lists every page once, grouped by what it is for.
const homeGroups = [
  [
    'general',
    'General',
    [
      '/admin#setup-checklist',
      '/admin/general',
      '/admin/requests',
      '/admin/users',
      '/admin/notifications',
      '/admin/categories',
      '/admin/lumen',
      '/admin/network',
    ],
  ],
  [
    'requests',
    'Requests and Discovery',
    [
      '/admin/override-rules',
      '/admin/discovery',
      '/admin/metadata',
      '/admin/recognition',
      '/admin/swipe',
    ],
  ],
  [
    'servers',
    'Media Servers and Readers',
    [
      '/admin/media-libraries',
      '/admin/library-migration',
      '/admin/jellystat',
      '/admin/navidrome',
      '/admin/audiobookshelf',
      '/admin/kavita',
      '/admin/reader-delivery',
    ],
  ],
  [
    'downloads',
    'Indexers and Downloads',
    ['/admin/prowlarr', '/admin/download-clients', '/admin/connection-hosts'],
  ],
  [
    'tv-movies',
    'TV and Movies',
    [
      '/admin/radarr',
      '/admin/sonarr',
      '/admin/tunerr',
      '/admin/sportarr',
      '/admin/whisparr',
    ],
  ],
  [
    'books',
    'Books, Audiobooks and Comics',
    [
      '/admin/readarr',
      '/admin/lazylibrarian',
      '/admin/readmeabook',
      '/admin/mylar',
      '/admin/kapowarr',
      '/admin/backissue',
    ],
  ],
  ['music', 'Music', ['/admin/lidarr', '/admin/aurral', '/admin/soulseek']],
  ['software', 'Software and Games', ['/admin/software-acquisition']],
  [
    'system',
    'System',
    ['/admin/jobs', '/admin/logs', '/admin/caches', '/admin/about'],
  ],
] as const;

const homeGroupMessages: Record<(typeof homeGroups)[number][0], string> = {
  general: 'lumen.admin.home.general',
  requests: 'lumen.admin.home.requestsDiscovery',
  servers: 'lumen.admin.home.mediaServersReaders',
  downloads: 'lumen.admin.home.indexersDownloads',
  'tv-movies': 'lumen.admin.group.tvMovies',
  books: 'lumen.admin.home.booksAudiobooksComics',
  music: 'lumen.admin.group.music',
  software: 'lumen.admin.home.softwareGames',
  system: 'lumen.admin.home.system',
};

const shortcuts = [
  ['4K Requests', '/admin/requests#enable4k', '4k uhd ultra hd'],
  ['Application API Key', '/admin/general#apiKey', 'apikey token'],
  [
    'Download Client Refresh Interval',
    '/admin/download-clients#download-clients-interval',
    'poll polling frequency seconds live download progress',
  ],
  [
    'Spotify Playlist Import',
    '/admin/general#spotifyClientId',
    'spotify client id secret credentials',
  ],
  [
    'Steam Library Import',
    '/admin/software-acquisition#steam-library-import',
    'steam api key apikey credentials',
  ],
  [
    'Default Request Quotas',
    '/admin/request-limits#default-request-quotas',
    'limit limits quotas',
  ],
  [
    'Default User Permissions',
    '/admin/requests#default-user-permissions',
    'permissions roles grants access defaults',
  ],
  [
    'Default User Categories',
    '/admin/categories#default-user-categories',
    'categories media defaults account',
  ],
  [
    'Proxy Password',
    '/admin/network#proxy.password',
    'outbound proxy credentials secret password',
  ],
  [
    'Prowlarr Settings',
    '/admin/prowlarr',
    'indexer search nzbhydra2 nzb hydra2',
  ],
] as const;

export function AdminLinks({
  pages,
  paths,
  terms = [],
}: {
  pages?: readonly string[];
  paths?: readonly string[];
  terms?: readonly string[];
} = {}) {
  const { t } = useLumenLocale();
  const localizedLabel = (label: string) =>
    t(destinationMessages[label] ?? '', label);
  const entries = terms.length
    ? [
        ...destinations.filter(
          ([, path]) => !shortcuts.some(([, target]) => target === path)
        ),
        ...shortcuts,
      ].filter(([label, , aliases]) => {
        const searchable =
          `${label} ${localizedLabel(label)} ${aliases ?? ''}`.toLowerCase();
        return terms.every((term) => searchable.includes(term));
      })
    : paths
      ? paths.flatMap((target) =>
          destinations.filter(([, path]) => path === target)
        )
      : destinations.filter(
          ([, path]) => !pages || pages.includes(path.slice('/admin/'.length))
        );

  if (!entries.length)
    return (
      <p className="note">
        {t('lumen.admin.noSettingsMatch', 'No settings match this search.')}
      </p>
    );
  return (
    <div className="setlist">
      {entries.map(([label, path]) => (
        <div className="set" key={path}>
          <b>{localizedLabel(label)}</b>
          <Link
            className="go"
            to={path}
            aria-label={`${t('lumen.admin.open', 'Open')} ${localizedLabel(label)}`}
          >
            {t('lumen.admin.open', 'Open')} <Icon name="chev" size="sm" />
          </Link>
        </div>
      ))}
    </div>
  );
}

// Phones fold the groups; the per-kind service groups share one fold so the page is short.
const phoneMerges: Partial<
  Record<(typeof homeGroups)[number][0], (typeof homeGroups)[number][0][]>
> = { 'tv-movies': ['tv-movies', 'books', 'music', 'software'] };
const mergedAway = new Set(
  Object.values(phoneMerges).flatMap((keys) => keys.slice(1))
);

/** Every settings page once, grouped by what it is for (Administration home and You).
 * On You (fold), phones keep all of it in one folded box. */
export function AdminGroups({ fold = false }: { fold?: boolean } = {}) {
  const { t } = useLumenLocale();
  const group = (key: (typeof homeGroups)[number][0]) =>
    homeGroups.find(([name]) => name === key)!;
  const sub = (key: (typeof homeGroups)[number][0]) => {
    const [, label, paths] = group(key);
    return (
      <PhoneSubsection key={key} title={t(homeGroupMessages[key], label)}>
        <AdminLinks paths={paths} />
      </PhoneSubsection>
    );
  };
  if (fold)
    return (
      <div className="admin-groups">
        <PhoneSection
          splitOnWide
          title={t('lumen.admin.allSettingsTools', 'All Settings and Tools')}
        >
          {homeGroups.map(([key]) => sub(key))}
        </PhoneSection>
      </div>
    );
  return (
    <div className="admin-groups">
      {homeGroups.map(([key, label, paths]) => {
        if (mergedAway.has(key)) return null;
        const merged = phoneMerges[key];
        if (merged)
          return (
            <PhoneSection
              key={key}
              splitOnWide
              title={t('lumen.admin.home.mediaServices', 'Media Services')}
            >
              {merged.map(sub)}
            </PhoneSection>
          );
        return (
          <PhoneSection key={key} title={t(homeGroupMessages[key], label)}>
            <AdminLinks paths={paths} />
          </PhoneSection>
        );
      })}
    </div>
  );
}

interface RecentLogEntry {
  timestamp: string;
  level: string;
  label?: string;
  message: string;
}

interface VersionOverviewStatus {
  version?: string;
  updateAvailable?: boolean;
}

const OVERVIEW_SERVICE_IDS = [
  'media-libraries',
  'radarr',
  'sonarr',
  'download-clients',
  'prowlarr',
  'lidarr',
  'readarr',
] as const;

// Strip credentials, query strings, and internal URLs before rendering brief error previews.
export function sanitizeProblemPreview(raw: string): string {
  const cleaned = raw
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(
      /\b(?:api[_-]?key|token|password|secret)\s*[:=]\s*\S+/gi,
      '[redacted]'
    )
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > 140 ? `${cleaned.slice(0, 137)}…` : cleaned;
}

export default function AdminHome() {
  const { user } = useAuth();
  const { locale, t } = useLumenLocale();
  const { seerrPublicUrl } = usePrefs();
  const { experienceConfig, experienceState } = usePrefs();
  const [params] = useSearchParams();
  const { hash } = useLocation();
  const [search, setSearch] = useState('');
  const isAdmin = isAdministrator(user?.permissions);
  const fullSeerrHref = fullSeerrUrl(seerrPublicUrl);
  const lumenPublicSettings = usePublicSettings();
  const lockedOutOfFullSeerr =
    lumenPublicSettings?.lockLumenForNonAdmins && !isAdmin;

  const publicSettings = useApi<{
    mediaServerType?: number;
    emailEnabled?: boolean;
  }>(isAdmin ? '/settings/public' : null);
  const statusInfo = useApi<VersionOverviewStatus>(isAdmin ? '/status' : null);
  const usersSummary = useApi<{
    pageInfo?: { results?: number };
    results?: { id: number }[];
  }>(isAdmin ? '/user?take=2&skip=0' : null);
  const emailNotif = useApi<{ enabled?: boolean }>(
    isAdmin ? '/settings/notifications/email' : null
  );
  const discordNotif = useApi<{ enabled?: boolean }>(
    isAdmin ? '/settings/notifications/discord' : null
  );
  const webhookNotif = useApi<{ enabled?: boolean }>(
    isAdmin ? '/settings/notifications/webhook' : null
  );
  const appriseNotif = useApi<{ enabled?: boolean }>(
    isAdmin ? '/settings/notifications/apprise' : null
  );
  const gotifyNotif = useApi<{ enabled?: boolean }>(
    isAdmin ? '/settings/notifications/gotify' : null
  );
  const ntfyNotif = useApi<{ enabled?: boolean }>(
    isAdmin ? '/settings/notifications/ntfy' : null
  );
  const pushbulletNotif = useApi<{ enabled?: boolean }>(
    isAdmin ? '/settings/notifications/pushbullet' : null
  );
  const pushoverNotif = useApi<{ enabled?: boolean }>(
    isAdmin ? '/settings/notifications/pushover' : null
  );
  const slackNotif = useApi<{ enabled?: boolean }>(
    isAdmin ? '/settings/notifications/slack' : null
  );
  const telegramNotif = useApi<{ enabled?: boolean }>(
    isAdmin ? '/settings/notifications/telegram' : null
  );
  const webpushNotif = useApi<{ enabled?: boolean }>(
    isAdmin ? '/settings/notifications/webpush' : null
  );

  const { statuses, refreshing, refresh } = useLazyServiceStatuses(
    OVERVIEW_SERVICE_IDS,
    isAdmin
  );

  const [recentErrors, setRecentErrors] = useState<RecentLogEntry[]>();
  const [logsLoaded, setLogsLoaded] = useState(false);

  const loadRecentErrors = useCallback(() => {
    if (!isAdmin) return;
    let cancelled = false;
    const generation = sessionGeneration();
    const timer = window.setTimeout(() => {
      void api<{ results?: RecentLogEntry[] }>(
        '/settings/logs?take=5&filter=error'
      )
        .then((response) => {
          if (cancelled || generation !== sessionGeneration()) return;
          setRecentErrors(
            Array.isArray(response?.results) ? response.results.slice(0, 5) : []
          );
          setLogsLoaded(true);
        })
        .catch(() => {
          if (cancelled || generation !== sessionGeneration()) return;
          setRecentErrors([]);
          setLogsLoaded(true);
        });
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isAdmin]);

  useEffect(() => loadRecentErrors(), [loadRecentErrors]);

  if (hash === '#prowlarr') return <Navigate to="/admin/prowlarr" replace />;

  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const category = params.get('serviceCategory') ?? '';
  const group = Object.hasOwn(serviceGroups, category)
    ? serviceGroups[category as keyof typeof serviceGroups]
    : undefined;

  const mediaConnected =
    statuses['media-libraries']?.state === 'connected' ||
    (publicSettings.data?.mediaServerType !== undefined &&
      publicSettings.data.mediaServerType < 4 &&
      statuses['media-libraries']?.state !== 'needs-attention');
  const requestServicesReady =
    (['radarr', 'sonarr', 'lidarr', 'readarr'] as const).some(
      (id) => statuses[id]?.state === 'connected'
    ) ||
    statuses['download-clients']?.state === 'connected' ||
    statuses.prowlarr?.state === 'connected';
  const usersReady =
    (usersSummary.data?.pageInfo?.results ??
      usersSummary.data?.results?.length ??
      0) > 1;
  // done once at least one member experience profile is saved
  const experienceReady =
    experienceState === 'ready' && (experienceConfig?.profiles.length ?? 0) > 0;
  const notificationsReady =
    publicSettings.data?.emailEnabled === true ||
    emailNotif.data?.enabled === true ||
    discordNotif.data?.enabled === true ||
    webhookNotif.data?.enabled === true ||
    appriseNotif.data?.enabled === true ||
    gotifyNotif.data?.enabled === true ||
    ntfyNotif.data?.enabled === true ||
    pushbulletNotif.data?.enabled === true ||
    pushoverNotif.data?.enabled === true ||
    slackNotif.data?.enabled === true ||
    telegramNotif.data?.enabled === true ||
    webpushNotif.data?.enabled === true;

  const checklist = [
    {
      id: 'media-server',
      done: mediaConnected,
      label: t(
        'lumen.adminOverview.check.mediaServer',
        'Connect media server & enable libraries'
      ),
      path: '/admin/media-libraries#media-libraries',
    },
    {
      id: 'apps',
      done: requestServicesReady,
      label: t(
        'lumen.adminOverview.check.requestServices',
        'Connect request services & downloaders'
      ),
      path: '/admin/section/apps#section-apps-services',
    },
    {
      id: 'users',
      done: usersReady,
      label: t(
        'lumen.adminOverview.check.usersPermissions',
        'Manage users & default permissions'
      ),
      path: '/admin/users#users-list',
    },
    {
      id: 'experience',
      done: experienceReady,
      label: t(
        'lumen.adminOverview.check.memberExperience',
        'Configure member experience profiles'
      ),
      path: '/admin/lumen#experience-profiles',
    },
    {
      id: 'notifications',
      done: notificationsReady,
      label: t(
        'lumen.adminOverview.check.notifications',
        'Configure notification channels'
      ),
      path: '/admin/notifications#notifications-channels',
    },
  ];
  const doneCount = checklist.filter((item) => item.done).length;

  const summaryEntries = OVERVIEW_SERVICE_IDS.map((id) => ({
    card: SERVICE_CARD_CATALOG.find((item) => item.id === id)!,
    entry: statuses[id],
  }));
  const connectedCount = summaryEntries.filter(
    ({ entry }) => entry?.state === 'connected'
  ).length;
  const attentionEntries = summaryEntries.filter(
    ({ entry }) => entry?.state === 'needs-attention'
  );
  const offCount = summaryEntries.filter(
    ({ entry }) => entry?.state === 'off'
  ).length;

  return (
    <>
      <header className="ph">
        <div>
          <h1>{t('lumen.adminOverview.title', 'Overview & setup')}</h1>
          <p className="note">
            {t(
              'lumen.adminOverview.subtitle',
              'Setup progress, live service health, and recent server problems.'
            )}
          </p>
        </div>
        <div className="toolbar">
          <Link
            className="btn btn-quiet btn-sm"
            to="/admin/general#application"
          >
            {t('lumen.admin.dest.general', 'General Settings')}
          </Link>
          <Link
            className="btn btn-quiet btn-sm"
            to="/admin/about#server-information"
          >
            {t('lumen.admin.dest.about', 'About SeerrNG')}
          </Link>
          {!lockedOutOfFullSeerr && (
            <a className="btn btn-quiet btn-sm" href={fullSeerrHref}>
              {t('lumen.me.fullSeerrNG', 'Full SeerrNG')}
            </a>
          )}
        </div>
      </header>

      <div className="toolbar">
        <SettingsSearch
          context="admin"
          value={search}
          onValueChange={setSearch}
          label={t('lumen.admin.searchSettings', 'Search Settings')}
        />
      </div>
      <nav
        className="chips wrap"
        aria-label={t(
          'lumen.admin.administrationCategories',
          'Administration Categories'
        )}
      >
        <Link
          className="chip"
          to="/admin"
          onClick={() => setSearch('')}
          aria-current={!group ? 'page' : undefined}
        >
          {t('lumen.admin.allSettingsTools', 'All Settings and Tools')}
        </Link>
        {Object.entries(serviceGroups).map(([key, { label }]) => (
          <Link
            className="chip"
            key={key}
            to={`/admin?serviceCategory=${key}`}
            onClick={() => setSearch('')}
            aria-current={group && category === key ? 'page' : undefined}
          >
            {t(groupMessages[key], label)}
          </Link>
        ))}
      </nav>

      {terms.length || group ? (
        <Section
          title={
            terms.length
              ? t('lumen.admin.searchResults', 'Search Results')
              : t(groupMessages[category], group!.label)
          }
        >
          <AdminLinks pages={group?.pages} terms={terms} />
        </Section>
      ) : (
        <div className="admin-overview-grid">
          <Section
            id="setup-checklist"
            title={t('lumen.admin.dest.setupGuide', 'Setup Guide')}
          >
            <p className="note">
              {t(
                'lumen.adminOverview.checklistProgress',
                '{done} of {total} setup steps complete',
                { done: doneCount, total: checklist.length }
              )}
            </p>
            <ul className="admin-checklist">
              {checklist.map((item) => (
                <li
                  key={item.id}
                  className="admin-checklist-item"
                  data-done={item.done ? 'true' : 'false'}
                >
                  <span className="admin-checklist-status">
                    <Icon name={item.done ? 'check' : 'clock'} size="sm" />
                    <span>{item.label}</span>
                  </span>
                  <Link
                    className="go"
                    to={item.path}
                    aria-label={`${
                      item.done
                        ? t('lumen.admin.open', 'Open')
                        : t('lumen.adminOverview.setUp', 'Set up')
                    }: ${item.label}`}
                  >
                    {item.done
                      ? t('lumen.admin.open', 'Open')
                      : t('lumen.adminOverview.setUp', 'Set up')}{' '}
                    <Icon name="chev" size="sm" />
                  </Link>
                </li>
              ))}
            </ul>
          </Section>

          <Section
            id="service-status"
            title={t('lumen.adminOverview.servicesTitle', 'Service status')}
            action={
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                disabled={refreshing}
                onClick={refresh}
              >
                {refreshing
                  ? t('lumen.serviceStatus.refreshing', 'Checking services…')
                  : t('lumen.serviceStatus.refresh', 'Refresh status')}
              </button>
            }
          >
            <div className="admin-status-rollup">
              <div className="admin-status-stat" data-tone="connected">
                <strong>{connectedCount}</strong>
                <span>{t('lumen.serviceStatus.connected', 'Connected')}</span>
              </div>
              <div className="admin-status-stat" data-tone="attention">
                <strong>{attentionEntries.length}</strong>
                <span>
                  {t('lumen.serviceStatus.needsAttention', 'Needs attention')}
                </span>
              </div>
              <div className="admin-status-stat" data-tone="off">
                <strong>{offCount}</strong>
                <span>{t('lumen.serviceStatus.off', 'Off')}</span>
              </div>
            </div>
            <div className="setlist">
              {summaryEntries.map(({ card, entry }) => {
                const name = t(card.nameKey, card.name);
                return (
                  <div className="set" key={card.id}>
                    <span>
                      <b>{name}</b>
                      <small>{formatServiceStatusDetail(entry, t)}</small>
                    </span>
                    <div className="admin-overview-row-actions">
                      <span
                        className={`service-pill service-pill--${entry?.state ?? 'checking'}`}
                      >
                        {formatServiceStatusLabel(entry, t)}
                      </span>
                      <Link
                        className="go"
                        to={card.path}
                        aria-label={`${t('lumen.admin.open', 'Open')} ${name}`}
                      >
                        {t('lumen.admin.open', 'Open')}{' '}
                        <Icon name="chev" size="sm" />
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="toolbar">
              <Link
                className="btn btn-quiet btn-sm"
                to="/admin/section/media-servers"
              >
                {t(
                  'lumen.settingsSearch.section.mediaServersPlayers',
                  'Media servers & players'
                )}
              </Link>
              <Link className="btn btn-quiet btn-sm" to="/admin/section/apps">
                {t(
                  'lumen.settingsSearch.section.appsServices',
                  'Apps & services'
                )}
              </Link>
              <Link
                className="btn btn-quiet btn-sm"
                to="/admin/section/downloads"
              >
                {t(
                  'lumen.settingsSearch.section.downloadsIndexers',
                  'Downloads & indexers'
                )}
              </Link>
            </div>
          </Section>

          <Section
            id="recent-problems"
            title={t('lumen.adminOverview.problemsTitle', 'Recent problems')}
            link={[t('lumen.admin.dest.logs', 'System Logs'), '/admin/logs']}
          >
            {statusInfo.data?.updateAvailable && (
              <div className="admin-problem-item">
                <span>
                  <b>
                    {t(
                      'lumen.adminOverview.updateAvailable',
                      'Server update available'
                    )}
                  </b>
                  <small>
                    {t(
                      'lumen.adminOverview.updateHelp',
                      'Review release details on About SeerrNG.'
                    )}
                  </small>
                </span>
                <Link className="go" to="/admin/about">
                  {t('lumen.admin.open', 'Open')} <Icon name="chev" size="sm" />
                </Link>
              </div>
            )}

            {attentionEntries.map(({ card, entry }) => (
              <div className="admin-problem-item" key={card.id}>
                <span>
                  <b>{t(card.nameKey, card.name)}</b>
                  <small>{formatServiceStatusDetail(entry, t)}</small>
                </span>
                <Link className="go" to={card.path}>
                  {t('lumen.admin.open', 'Open')} <Icon name="chev" size="sm" />
                </Link>
              </div>
            ))}

            {recentErrors && recentErrors.length > 0 && (
              <div className="setlist">
                {recentErrors.map((entry, index) => {
                  const date = new Date(entry.timestamp);
                  const timestampText = Number.isFinite(date.getTime())
                    ? new Intl.DateTimeFormat(locale, {
                        month: 'short',
                        day: '2-digit',
                        hour: 'numeric',
                        minute: '2-digit',
                      }).format(date)
                    : '';
                  return (
                    <div
                      className="set"
                      key={`${entry.timestamp}-${entry.label ?? index}`}
                    >
                      <span>
                        <b>
                          {entry.label ||
                            t(
                              'lumen.adminOverview.serverError',
                              'Server error'
                            )}
                          {timestampText ? ` · ${timestampText}` : ''}
                        </b>
                        <small>{sanitizeProblemPreview(entry.message)}</small>
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {logsLoaded &&
              !statusInfo.data?.updateAvailable &&
              attentionEntries.length === 0 &&
              (!recentErrors || recentErrors.length === 0) && (
                <p className="note">
                  {t(
                    'lumen.adminOverview.noProblems',
                    'No recent problems detected.'
                  )}
                </p>
              )}

            {!logsLoaded && (
              <p className="note" role="status">
                {t(
                  'lumen.adminOverview.checkingProblems',
                  'Checking recent server status and logs…'
                )}
              </p>
            )}
          </Section>
        </div>
      )}
      {/* The full index stays one fold away: every settings page once, next to
          the section rail, so nothing moved off You is lost. */}
      {!terms.length && !group && <AdminGroups />}
    </>
  );
}
