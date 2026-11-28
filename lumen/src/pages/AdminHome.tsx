import { useState } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { Section } from '../components/cards';
import { PhoneSection, PhoneSubsection } from '../components/MoreActions';
import { useLumenLocale } from '../i18n';
import { Icon } from '../icons';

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
  'Lumen Settings': 'lumen.admin.dest.lumenSettings',
  '4K Requests': 'lumen.admin.dest.4k',
  'Application API Key': 'lumen.admin.dest.apiKey',
  'Download Client Refresh Interval': 'lumen.admin.dest.downloadRefresh',
  'Spotify Playlist Import': 'lumen.admin.dest.spotifyImport',
  'Steam Library Import': 'lumen.admin.dest.steamImport',
  'Default Request Quotas': 'lumen.admin.dest.quotas',
  'Default User Permissions': 'lumen.admin.dest.defaultPermissions',
  'Default User Categories': 'lumen.admin.dest.defaultCategories',
  'Request Defaults': 'lumen.admin.dest.requestDefaults',
};

const destinations = [
  ['Setup Guide', '/setup?guide=1'],
  ['General Settings', '/admin/general'],
  ['Request Defaults', '/admin/requests'],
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
  ['Lumen Settings', '/me/lumen'],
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
      '/setup?guide=1',
      '/admin/general',
      '/admin/requests',
      '/admin/users',
      '/admin/notifications',
      '/admin/categories',
      '/me/lumen',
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
    '/admin/requests#default-request-quotas',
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

export default function AdminHome() {
  const { t } = useLumenLocale();
  const [params] = useSearchParams();
  const { hash } = useLocation();
  const [search, setSearch] = useState('');
  if (hash === '#prowlarr') return <Navigate to="/admin/prowlarr" replace />;
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const category = params.get('serviceCategory') ?? '';
  const group = Object.hasOwn(serviceGroups, category)
    ? serviceGroups[category as keyof typeof serviceGroups]
    : undefined;
  return (
    <>
      <header className="ph">
        <h1>{t('lumen.admin.title', 'Administration')}</h1>
      </header>
      <div className="toolbar">
        <label className="search">
          <Icon name="search" size="sm" />
          <input
            type="search"
            value={search}
            aria-label={t('lumen.admin.searchSettings', 'Search Settings')}
            placeholder={t('lumen.admin.searchSettings', 'Search Settings')}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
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
        <AdminGroups />
      )}
    </>
  );
}
