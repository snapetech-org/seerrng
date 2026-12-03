import type { IconName } from '../icons';
import { ADMIN_SECTIONS, type AdminSection, SECTION_KEYS } from './registry.ts';

export type AdminSectionSlug =
  | 'overview'
  | 'people'
  | 'requests'
  | 'media-servers'
  | 'apps'
  | 'downloads'
  | 'discovery'
  | 'experience'
  | 'notifications'
  | 'system';

export interface AdminSectionPageItem {
  id: string;
  label: string;
  labelKey: string;
  path: string;
  description: string;
  descriptionKey: string;
  canonical?: boolean;
}

export interface AdminRailSection {
  slug: AdminSectionSlug;
  title: AdminSection;
  titleKey: string;
  icon: IconName;
  href: string;
  summary: string;
  summaryKey: string;
  pages: readonly AdminSectionPageItem[];
}

export const ADMIN_SECTION_SLUGS: Record<AdminSection, AdminSectionSlug> = {
  'Overview & setup': 'overview',
  'People & access': 'people',
  'Requests & categories': 'requests',
  'Media servers & players': 'media-servers',
  'Apps & services': 'apps',
  'Downloads & indexers': 'downloads',
  'Discovery & metadata': 'discovery',
  'Member experience': 'experience',
  Notifications: 'notifications',
  System: 'system',
};

export const sectionHubHref = (slug: AdminSectionSlug): string => {
  if (slug === 'overview') return '/admin';
  if (slug === 'experience') return '/admin/lumen';
  if (slug === 'notifications') return '/admin/notifications';
  return `/admin/section/${slug}`;
};

export const singlePageSectionRedirect = (
  section: Pick<AdminRailSection, 'pages'>,
  serviceCardCount: number,
  pages: readonly AdminSectionPageItem[] = section.pages
): string | null =>
  serviceCardCount === 0 && pages.length === 1 ? pages[0].path : null;

export const ADMIN_RAIL_SECTIONS: readonly AdminRailSection[] = [
  {
    slug: 'overview',
    title: 'Overview & setup',
    titleKey: SECTION_KEYS['Overview & setup'],
    icon: 'home',
    href: '/admin',
    summary:
      'Setup checklist, overall service health, recent problems, and server identity.',
    summaryKey: 'lumen.adminRail.summary.overview',
    pages: [
      {
        id: 'overview-home',
        label: 'Overview & setup',
        labelKey: 'lumen.admin.nav.overviewHome',
        path: '/admin',
        description:
          'View the setup checklist, live service summary, and recent issues.',
        descriptionKey: 'lumen.adminRail.page.overviewHome',
      },
      {
        id: 'setup-guide',
        label: 'Setup Guide',
        labelKey: 'lumen.admin.dest.setupGuide',
        path: '/admin#setup-checklist',
        description:
          'Interactive server setup checklist for media server, services, users, experience, and notifications.',
        descriptionKey: 'lumen.adminRail.page.setupGuide',
      },
      {
        id: 'general',
        label: 'General Settings',
        labelKey: 'lumen.admin.dest.general',
        path: '/admin/general',
        description:
          'Application title, public URL, API key, Spotify import, and path mappings.',
        descriptionKey: 'lumen.adminRail.page.general',
      },
    ],
  },
  {
    slug: 'people',
    title: 'People & access',
    titleKey: SECTION_KEYS['People & access'],
    icon: 'user',
    href: '/admin/section/people',
    summary:
      'Manage accounts, permissions, age rating defaults, and default request limits.',
    summaryKey: 'lumen.adminRail.summary.people',
    pages: [
      {
        id: 'users',
        label: 'Users',
        labelKey: 'lumen.admin.dest.users',
        path: '/admin/users',
        description:
          'Manage user accounts, per-user permissions, quotas, and experience profiles.',
        descriptionKey: 'lumen.adminRail.page.users',
      },
      {
        id: 'age-rating',
        label: 'Age Rating',
        labelKey: 'lumen.admin.dest.ageRating',
        path: '/admin/age-rating',
        description:
          'Canonical home for instance age-gate restrictions, rating limits, and adult content visibility.',
        descriptionKey: 'lumen.adminRail.page.ageRating',
        canonical: true,
      },
      {
        id: 'request-limits',
        label: 'Request Limits',
        labelKey: 'lumen.admin.dest.requestLimits',
        path: '/admin/request-limits',
        description:
          'Canonical home for instance-wide default request quotas across all media categories.',
        descriptionKey: 'lumen.adminRail.page.requestLimits',
        canonical: true,
      },
    ],
  },
  {
    slug: 'requests',
    title: 'Requests & categories',
    titleKey: SECTION_KEYS['Requests & categories'],
    icon: 'inbox',
    href: '/admin/section/requests',
    summary:
      'Control instance request rules, enabled media categories, and destination override rules.',
    summaryKey: 'lumen.adminRail.summary.requests',
    pages: [
      {
        id: 'requests',
        label: 'Request Rules & Defaults',
        labelKey: 'lumen.admin.dest.requestRules',
        path: '/admin/requests',
        description:
          'Canonical home for 4K, partial series, specials, watch-gate, streaming policy, and new-user defaults.',
        descriptionKey: 'lumen.adminRail.page.requests',
        canonical: true,
      },
      {
        id: 'categories',
        label: 'Media Categories',
        labelKey: 'lumen.admin.dest.categories',
        path: '/admin/categories',
        description:
          'Enable or disable media categories across the server and for new accounts.',
        descriptionKey: 'lumen.adminRail.page.categories',
      },
      {
        id: 'override-rules',
        label: 'Request Override Rules',
        labelKey: 'lumen.admin.dest.overrideRules',
        path: '/admin/override-rules',
        description:
          'Route matching requests to specific quality profiles, folders, and tags.',
        descriptionKey: 'lumen.adminRail.page.overrideRules',
      },
    ],
  },
  {
    slug: 'media-servers',
    title: 'Media servers & players',
    titleKey: SECTION_KEYS['Media servers & players'],
    icon: 'tv',
    href: '/admin/section/media-servers',
    summary:
      'Monitor and configure Plex, Jellyfin, Emby, reader servers, and music servers.',
    summaryKey: 'lumen.adminRail.summary.mediaServers',
    pages: [
      {
        id: 'media-libraries',
        label: 'Media Server Libraries',
        labelKey: 'lumen.admin.dest.mediaLibraries',
        path: '/admin/media-libraries',
        description:
          'Configure Plex, Jellyfin, Emby, and Tautulli connections and library scans.',
        descriptionKey: 'lumen.adminRail.page.mediaLibraries',
      },
      {
        id: 'jellystat',
        label: 'Jellystat Settings',
        labelKey: 'lumen.admin.dest.jellystat',
        path: '/admin/jellystat',
        description:
          'Connect Jellystat for Jellyfin and Emby watch statistics.',
        descriptionKey: 'lumen.adminRail.page.jellystat',
      },
      {
        id: 'navidrome',
        label: 'Navidrome Settings',
        labelKey: 'lumen.admin.dest.navidrome',
        path: '/admin/navidrome',
        description:
          'Connect Navidrome to sync music library availability and playback data.',
        descriptionKey: 'lumen.adminRail.page.navidrome',
      },
      {
        id: 'audiobookshelf',
        label: 'Audiobookshelf Settings',
        labelKey: 'lumen.admin.dest.audiobookshelf',
        path: '/admin/audiobookshelf',
        description:
          'Connect Audiobookshelf for book, audiobook, and podcast library syncing.',
        descriptionKey: 'lumen.adminRail.page.audiobookshelf',
      },
      {
        id: 'kavita',
        label: 'Kavita Settings',
        labelKey: 'lumen.admin.dest.kavita',
        path: '/admin/kavita',
        description:
          'Connect Kavita for comics, manga, magazines, and ebook library sync.',
        descriptionKey: 'lumen.adminRail.page.kavita',
      },
      {
        id: 'readmeabook',
        label: 'ReadMeABook Settings',
        labelKey: 'lumen.admin.dest.readmeabook',
        path: '/admin/readmeabook',
        description:
          'Connect ReadMeABook to track and fulfill audiobook requests.',
        descriptionKey: 'lumen.adminRail.page.readmeabook',
      },
      {
        id: 'reader-delivery',
        label: 'Reader Delivery',
        labelKey: 'lumen.admin.dest.readerDelivery',
        path: '/admin/reader-delivery',
        description:
          'Connect Grimmory or BookOrbit and manage Kobo and OPDS reader shelves.',
        descriptionKey: 'lumen.adminRail.page.readerDelivery',
      },
      {
        id: 'library-migration',
        label: 'Library Migration',
        labelKey: 'lumen.admin.dest.libraryMigration',
        path: '/admin/library-migration',
        description:
          'Preview and migrate BookshelfNG author directories across root folders.',
        descriptionKey: 'lumen.adminRail.page.libraryMigration',
      },
    ],
  },
  {
    slug: 'apps',
    title: 'Apps & services',
    titleKey: SECTION_KEYS['Apps & services'],
    icon: 'film',
    href: '/admin/section/apps',
    summary:
      'Live status and settings for Radarr, Sonarr, Lidarr, Aurral, Bookshelf, comics, live TV, software, and tools.',
    summaryKey: 'lumen.adminRail.summary.apps',
    pages: [
      {
        id: 'radarr',
        label: 'Radarr Services',
        labelKey: 'lumen.admin.dest.radarr',
        path: '/admin/radarr',
        description: 'Standard and 4K movie acquisition instances.',
        descriptionKey: 'lumen.adminRail.page.radarr',
      },
      {
        id: 'sonarr',
        label: 'Sonarr Services',
        labelKey: 'lumen.admin.dest.sonarr',
        path: '/admin/sonarr',
        description: 'TV series and anime acquisition instances.',
        descriptionKey: 'lumen.adminRail.page.sonarr',
      },
      {
        id: 'lidarr',
        label: 'Lidarr Services',
        labelKey: 'lumen.admin.dest.lidarr',
        path: '/admin/lidarr',
        description: 'Album and artist acquisition instances.',
        descriptionKey: 'lumen.adminRail.page.lidarr',
      },
      {
        id: 'aurral',
        label: 'Aurral Services',
        labelKey: 'lumen.admin.dest.aurral',
        path: '/admin/aurral',
        description: 'Music track requests, playlists, and browser playback.',
        descriptionKey: 'lumen.adminRail.page.aurral',
      },
      {
        id: 'readarr',
        label: 'Book and Audiobook Services',
        labelKey: 'lumen.admin.dest.books',
        path: '/admin/readarr',
        description:
          'BookshelfNG, Readarr, Bindery, and BookOrbit destinations.',
        descriptionKey: 'lumen.adminRail.page.readarr',
      },
      {
        id: 'lazylibrarian',
        label: 'LazyLibrarian Services',
        labelKey: 'lumen.admin.dest.lazyLibrarian',
        path: '/admin/lazylibrarian',
        description: 'Automated ebook and audiobook acquisition.',
        descriptionKey: 'lumen.adminRail.page.lazylibrarian',
      },
      {
        id: 'mylar',
        label: 'Mylar Services',
        labelKey: 'lumen.admin.dest.mylar',
        path: '/admin/mylar',
        description: 'Comic series and issue acquisition.',
        descriptionKey: 'lumen.adminRail.page.mylar',
      },
      {
        id: 'kapowarr',
        label: 'Kapowarr Services',
        labelKey: 'lumen.admin.dest.kapowarr',
        path: '/admin/kapowarr',
        description: 'Digital comic collections.',
        descriptionKey: 'lumen.adminRail.page.kapowarr',
      },
      {
        id: 'backissue',
        label: 'BackIssue Services',
        labelKey: 'lumen.admin.dest.backIssue',
        path: '/admin/backissue',
        description: 'Magazine and comic issue acquisition.',
        descriptionKey: 'lumen.adminRail.page.backissue',
      },
      {
        id: 'whisparr',
        label: 'Whisparr Services',
        labelKey: 'lumen.admin.dest.whisparr',
        path: '/admin/whisparr',
        description: 'Adult media request destinations.',
        descriptionKey: 'lumen.adminRail.page.whisparr',
      },
      {
        id: 'sportarr',
        label: 'Sportarr Services',
        labelKey: 'lumen.admin.dest.sportarr',
        path: '/admin/sportarr',
        description: 'Sports event scheduling and acquisition.',
        descriptionKey: 'lumen.adminRail.page.sportarr',
      },
      {
        id: 'tunerr',
        label: 'Tunerr Settings',
        labelKey: 'lumen.admin.dest.tunerr',
        path: '/admin/tunerr',
        description: 'Live TV guide feeds, channels, and DVR recordings.',
        descriptionKey: 'lumen.adminRail.page.tunerr',
      },
      {
        id: 'soulseek',
        label: 'Soulseek Settings',
        labelKey: 'lumen.admin.dest.soulseek',
        path: '/admin/soulseek',
        description: 'slskdN peer-to-peer music acquisition.',
        descriptionKey: 'lumen.adminRail.page.soulseek',
      },
      {
        id: 'software-acquisition',
        label: 'Software Acquisition',
        labelKey: 'lumen.admin.dest.softwareAcquisition',
        path: '/admin/software-acquisition',
        description: 'Romarr, Questarr, emulation catalogs, and Steam import.',
        descriptionKey: 'lumen.adminRail.page.softwareAcquisition',
      },
      {
        id: 'recognition',
        label: 'Share and Image Recognition',
        labelKey: 'lumen.admin.dest.shareRecognition',
        path: '/admin/recognition',
        description:
          'Share to Request capture, local OCR, and screenshot limits.',
        descriptionKey: 'lumen.adminRail.page.recognition',
      },
      {
        id: 'swipe',
        label: 'Swipe Settings',
        labelKey: 'lumen.admin.dest.swipe',
        path: '/admin/swipe',
        description: 'Swipe recommendation deck toggles.',
        descriptionKey: 'lumen.adminRail.page.swipe',
      },
    ],
  },
  {
    slug: 'downloads',
    title: 'Downloads & indexers',
    titleKey: SECTION_KEYS['Downloads & indexers'],
    icon: 'down',
    href: '/admin/section/downloads',
    summary:
      'Monitor download clients, Prowlarr indexer coverage, and reusable LAN hostnames.',
    summaryKey: 'lumen.adminRail.summary.downloads',
    pages: [
      {
        id: 'download-clients',
        label: 'Download Client Settings',
        labelKey: 'lumen.admin.dest.downloadClients',
        path: '/admin/download-clients',
        description:
          'Connect qBittorrent, Transmission, Deluge, rTorrent, SABnzbd, and TorrentNG.',
        descriptionKey: 'lumen.adminRail.page.downloadClients',
      },
      {
        id: 'prowlarr',
        label: 'Prowlarr Settings',
        labelKey: 'lumen.admin.dest.prowlarr',
        path: '/admin/prowlarr',
        description:
          'Indexer search connection, rate limits, category mappings, and diagnostics.',
        descriptionKey: 'lumen.adminRail.page.prowlarr',
      },
      {
        id: 'connection-hosts',
        label: 'Connection Hosts',
        labelKey: 'lumen.admin.dest.connectionHosts',
        path: '/admin/connection-hosts',
        description:
          'Reusable internal Docker and LAN hostnames for service connections.',
        descriptionKey: 'lumen.adminRail.page.connectionHosts',
      },
    ],
  },
  {
    slug: 'discovery',
    title: 'Discovery & metadata',
    titleKey: SECTION_KEYS['Discovery & metadata'],
    icon: 'spark',
    href: '/admin/section/discovery',
    summary:
      'Configure Trakt/AniList/Simkl integrations, regions, metadata providers, and shared AI provider settings.',
    summaryKey: 'lumen.adminRail.summary.discovery',
    pages: [
      {
        id: 'discovery',
        label: 'Discovery Integrations',
        labelKey: 'lumen.admin.dest.discovery',
        path: '/admin/discovery',
        description:
          'Trakt, AniList, and Simkl credentials, default regions, blocklists, and identity packs.',
        descriptionKey: 'lumen.adminRail.page.discovery',
      },
      {
        id: 'metadata',
        label: 'Metadata Providers',
        labelKey: 'lumen.admin.dest.metadata',
        path: '/admin/metadata',
        description:
          'TVDB, TMDB, MusicBrainz, Hardcover, book language policies, and credentials.',
        descriptionKey: 'lumen.adminRail.page.metadata',
      },
      {
        id: 'ai',
        label: 'AI Provider',
        labelKey: 'lumen.admin.dest.aiProvider',
        path: '/admin/ai',
        description:
          'Canonical home for Anthropic and OpenAI-compatible AI ranking and image recognition.',
        descriptionKey: 'lumen.adminRail.page.ai',
        canonical: true,
      },
    ],
  },
  {
    slug: 'experience',
    title: 'Member experience',
    titleKey: SECTION_KEYS['Member experience'],
    icon: 'lock',
    href: '/admin/lumen',
    summary:
      'Experience profiles, member navigation visibility, branding, defaults, and lumen-config.json.',
    summaryKey: 'lumen.adminRail.summary.experience',
    pages: [
      {
        id: 'lumen',
        label: 'Member experience',
        labelKey: 'lumen.admin.dest.lumenSettings',
        path: '/admin/lumen',
        description:
          'Manage experience profiles, branding, sign-in locks, music apps, and defaults.',
        descriptionKey: 'lumen.adminRail.page.lumen',
      },
    ],
  },
  {
    slug: 'notifications',
    title: 'Notifications',
    titleKey: SECTION_KEYS.Notifications,
    icon: 'bell',
    href: '/admin/notifications',
    summary:
      'Configure global notification agents including email, Discord, Slack, Telegram, and push channels.',
    summaryKey: 'lumen.adminRail.summary.notifications',
    pages: [
      {
        id: 'notifications',
        label: 'Instance Notifications',
        labelKey: 'lumen.admin.dest.notifications',
        path: '/admin/notifications',
        description:
          'Configure SMTP email, Discord, Slack, Telegram, Gotify, ntfy, Pushover, and Web Push.',
        descriptionKey: 'lumen.adminRail.page.notifications',
      },
    ],
  },
  {
    slug: 'system',
    title: 'System',
    titleKey: SECTION_KEYS.System,
    icon: 'info',
    href: '/admin/section/system',
    summary:
      'Network security, reverse proxy, HTTPS, scheduled jobs, logs, caches, and server version info.',
    summaryKey: 'lumen.adminRail.summary.system',
    pages: [
      {
        id: 'network',
        label: 'Network Settings',
        labelKey: 'lumen.admin.dest.network',
        path: '/admin/network',
        description:
          'CSRF protection, trusted proxy, admin network allowlists, outbound proxy, and TLS.',
        descriptionKey: 'lumen.adminRail.page.network',
      },
      {
        id: 'jobs',
        label: 'Scheduled Jobs',
        labelKey: 'lumen.admin.dest.jobs',
        path: '/admin/jobs',
        description:
          'Inspect schedules, run jobs manually, or pause background syncs.',
        descriptionKey: 'lumen.adminRail.page.jobs',
      },
      {
        id: 'logs',
        label: 'System Logs',
        labelKey: 'lumen.admin.dest.logs',
        path: '/admin/logs',
        description: 'Search server logs and filter by severity.',
        descriptionKey: 'lumen.adminRail.page.logs',
      },
      {
        id: 'caches',
        label: 'System Caches',
        labelKey: 'lumen.admin.dest.caches',
        path: '/admin/caches',
        description: 'Inspect and flush API, image, and DNS caches.',
        descriptionKey: 'lumen.adminRail.page.caches',
      },
      {
        id: 'about',
        label: 'About SeerrNG',
        labelKey: 'lumen.admin.dest.about',
        path: '/admin/about',
        description:
          'Server version, data directory stats, release notes, and credits.',
        descriptionKey: 'lumen.adminRail.page.about',
      },
    ],
  },
] as const;

export const VALID_SECTION_SLUGS = new Set<AdminSectionSlug>(
  ADMIN_RAIL_SECTIONS.map((section) => section.slug)
);

export function isValidAdminSectionSlug(
  value: string | undefined
): value is AdminSectionSlug {
  return !!value && VALID_SECTION_SLUGS.has(value as AdminSectionSlug);
}

export function getAdminSection(slug: AdminSectionSlug): AdminRailSection {
  return (
    ADMIN_RAIL_SECTIONS.find((section) => section.slug === slug) ??
    ADMIN_RAIL_SECTIONS[0]
  );
}

const exactRouteSections: Readonly<Record<string, AdminSectionSlug>> = {
  '/admin': 'overview',
  '/setup': 'overview',
  '/admin/general': 'overview',
  '/admin/users': 'people',
  '/admin/age-rating': 'people',
  '/admin/request-limits': 'people',
  '/admin/requests': 'requests',
  '/admin/categories': 'requests',
  '/admin/override-rules': 'requests',
  '/admin/media-libraries': 'media-servers',
  '/admin/jellystat': 'media-servers',
  '/admin/navidrome': 'media-servers',
  '/admin/audiobookshelf': 'media-servers',
  '/admin/kavita': 'media-servers',
  '/admin/readmeabook': 'media-servers',
  '/admin/reader-delivery': 'media-servers',
  '/admin/library-migration': 'media-servers',
  '/admin/radarr': 'apps',
  '/admin/sonarr': 'apps',
  '/admin/lidarr': 'apps',
  '/admin/aurral': 'apps',
  '/admin/readarr': 'apps',
  '/admin/lazylibrarian': 'apps',
  '/admin/mylar': 'apps',
  '/admin/kapowarr': 'apps',
  '/admin/backissue': 'apps',
  '/admin/whisparr': 'apps',
  '/admin/sportarr': 'apps',
  '/admin/tunerr': 'apps',
  '/admin/soulseek': 'apps',
  '/admin/software-acquisition': 'apps',
  '/admin/recognition': 'apps',
  '/admin/swipe': 'apps',
  '/admin/download-clients': 'downloads',
  '/admin/prowlarr': 'downloads',
  '/admin/connection-hosts': 'downloads',
  '/admin/discovery': 'discovery',
  '/admin/metadata': 'discovery',
  '/admin/ai': 'discovery',
  '/admin/lumen': 'experience',
  '/admin/notifications': 'notifications',
  '/admin/network': 'system',
  '/admin/jobs': 'system',
  '/admin/logs': 'system',
  '/admin/caches': 'system',
  '/admin/about': 'system',
};

export function resolveAdminSection(pathname: string): AdminSectionSlug {
  // links may carry a setting anchor (#id) or a query
  const path = pathname.replace(/[?#].*$/, '') || '/';
  const normalized =
    path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
  const sectionMatch = /^\/admin\/section\/([a-z-]+)$/.exec(normalized);
  if (sectionMatch && isValidAdminSectionSlug(sectionMatch[1])) {
    return sectionMatch[1];
  }
  if (Object.hasOwn(exactRouteSections, normalized)) {
    return exactRouteSections[normalized];
  }
  if (normalized.startsWith('/admin/users/')) return 'people';
  if (normalized.startsWith('/admin/notifications/')) return 'notifications';
  return 'overview';
}

export function adminSectionOrderMatchesRegistry(): boolean {
  return (
    ADMIN_RAIL_SECTIONS.length === ADMIN_SECTIONS.length &&
    ADMIN_RAIL_SECTIONS.every(
      (section, index) => section.title === ADMIN_SECTIONS[index]
    )
  );
}
