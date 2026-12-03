import { onSessionReset, sessionGeneration } from '../sessionState.ts';

export type ServiceCardSection = 'media-servers' | 'apps' | 'downloads';

export type ServiceHealthState =
  'connected' | 'needs-attention' | 'off' | 'checking';

export type ServiceStatusNoteKey =
  | 'checking'
  | 'notSetUp'
  | 'disabled'
  | 'configured'
  | 'instancesConfigured'
  | 'librariesEnabled'
  | 'noLibrariesEnabled'
  | 'clientsHealthy'
  | 'clientFailing'
  | 'prowlarrHealthy'
  | 'prowlarrIssue'
  | 'needsConfig'
  | 'syncError'
  | 'unreachable';

export interface ServiceStatusEntry {
  id: string;
  state: ServiceHealthState;
  noteKey: ServiceStatusNoteKey;
  count?: number;
  lastCheckedAt: number | null;
}

export interface ServiceCardDefinition {
  id: string;
  section: ServiceCardSection;
  name: string;
  nameKey: string;
  path: string;
  summary: string;
  summaryKey: string;
}

export const SERVICE_STATUS_TTL_MS = 45_000;

export const SERVICE_CARD_CATALOG: readonly ServiceCardDefinition[] = [
  // Media servers & players
  {
    id: 'media-libraries',
    section: 'media-servers',
    name: 'Media Server (Plex / Jellyfin / Emby)',
    nameKey: 'lumen.serviceCard.mediaLibraries.name',
    path: '/admin/media-libraries#media-libraries',
    summary: 'Libraries, sync status, and Tautulli connection.',
    summaryKey: 'lumen.serviceCard.mediaLibraries.summary',
  },
  {
    id: 'jellystat',
    section: 'media-servers',
    name: 'Jellystat',
    nameKey: 'lumen.serviceCard.jellystat.name',
    path: '/admin/jellystat#jellystat',
    summary: 'Jellyfin and Emby playback statistics.',
    summaryKey: 'lumen.serviceCard.jellystat.summary',
  },
  {
    id: 'navidrome',
    section: 'media-servers',
    name: 'Navidrome',
    nameKey: 'lumen.serviceCard.navidrome.name',
    path: '/admin/navidrome#navidrome',
    summary: 'Music library sync and playback availability.',
    summaryKey: 'lumen.serviceCard.navidrome.summary',
  },
  {
    id: 'audiobookshelf',
    section: 'media-servers',
    name: 'Audiobookshelf',
    nameKey: 'lumen.serviceCard.audiobookshelf.name',
    path: '/admin/audiobookshelf#audiobookshelf',
    summary: 'Book and audiobook library sync.',
    summaryKey: 'lumen.serviceCard.audiobookshelf.summary',
  },
  {
    id: 'kavita',
    section: 'media-servers',
    name: 'Kavita',
    nameKey: 'lumen.serviceCard.kavita.name',
    path: '/admin/kavita#kavita',
    summary: 'Comics, manga, and magazine library sync.',
    summaryKey: 'lumen.serviceCard.kavita.summary',
  },
  {
    id: 'readmeabook',
    section: 'media-servers',
    name: 'ReadMeABook',
    nameKey: 'lumen.serviceCard.readmeabook.name',
    path: '/admin/readmeabook#readmeabook',
    summary: 'Audiobook request handling and tracking.',
    summaryKey: 'lumen.serviceCard.readmeabook.summary',
  },
  {
    id: 'reader-delivery',
    section: 'media-servers',
    name: 'Reader Delivery',
    nameKey: 'lumen.serviceCard.readerDelivery.name',
    path: '/admin/reader-delivery#grimmory',
    summary: 'Grimmory, BookOrbit, and managed Kobo shelves.',
    summaryKey: 'lumen.serviceCard.readerDelivery.summary',
  },

  // Apps & services
  {
    id: 'radarr',
    section: 'apps',
    name: 'Radarr',
    nameKey: 'lumen.serviceCard.radarr.name',
    path: '/admin/radarr#services-radarr',
    summary: 'Movie acquisition servers.',
    summaryKey: 'lumen.serviceCard.radarr.summary',
  },
  {
    id: 'sonarr',
    section: 'apps',
    name: 'Sonarr',
    nameKey: 'lumen.serviceCard.sonarr.name',
    path: '/admin/sonarr#services-sonarr',
    summary: 'Series and anime acquisition servers.',
    summaryKey: 'lumen.serviceCard.sonarr.summary',
  },
  {
    id: 'lidarr',
    section: 'apps',
    name: 'Lidarr',
    nameKey: 'lumen.serviceCard.lidarr.name',
    path: '/admin/lidarr#services-lidarr',
    summary: 'Album acquisition servers.',
    summaryKey: 'lumen.serviceCard.lidarr.summary',
  },
  {
    id: 'aurral',
    section: 'apps',
    name: 'Aurral',
    nameKey: 'lumen.serviceCard.aurral.name',
    path: '/admin/aurral#services-aurral',
    summary: 'Music tracks, playlists, and playback.',
    summaryKey: 'lumen.serviceCard.aurral.summary',
  },
  {
    id: 'readarr',
    section: 'apps',
    name: 'Book & Audiobook (Bookshelf / Readarr)',
    nameKey: 'lumen.serviceCard.readarr.name',
    path: '/admin/readarr#services-readarr',
    summary: 'Book and audiobook automation servers.',
    summaryKey: 'lumen.serviceCard.readarr.summary',
  },
  {
    id: 'lazylibrarian',
    section: 'apps',
    name: 'LazyLibrarian',
    nameKey: 'lumen.serviceCard.lazylibrarian.name',
    path: '/admin/lazylibrarian#services-lazylibrarian',
    summary: 'Automated book and audiobook fetching.',
    summaryKey: 'lumen.serviceCard.lazylibrarian.summary',
  },
  {
    id: 'mylar',
    section: 'apps',
    name: 'Mylar',
    nameKey: 'lumen.serviceCard.mylar.name',
    path: '/admin/mylar#services-mylar',
    summary: 'Comic series and issue automation.',
    summaryKey: 'lumen.serviceCard.mylar.summary',
  },
  {
    id: 'kapowarr',
    section: 'apps',
    name: 'Kapowarr',
    nameKey: 'lumen.serviceCard.kapowarr.name',
    path: '/admin/kapowarr#services-kapowarr',
    summary: 'Digital comic volumes.',
    summaryKey: 'lumen.serviceCard.kapowarr.summary',
  },
  {
    id: 'backissue',
    section: 'apps',
    name: 'BackIssue',
    nameKey: 'lumen.serviceCard.backissue.name',
    path: '/admin/backissue#services-backissue',
    summary: 'Magazine and periodical issues.',
    summaryKey: 'lumen.serviceCard.backissue.summary',
  },
  {
    id: 'whisparr',
    section: 'apps',
    name: 'Whisparr',
    nameKey: 'lumen.serviceCard.whisparr.name',
    path: '/admin/whisparr#services-whisparr',
    summary: 'Adult category acquisition servers.',
    summaryKey: 'lumen.serviceCard.whisparr.summary',
  },
  {
    id: 'sportarr',
    section: 'apps',
    name: 'Sportarr',
    nameKey: 'lumen.serviceCard.sportarr.name',
    path: '/admin/sportarr#services-sportarr',
    summary: 'Sports event scheduling and recording.',
    summaryKey: 'lumen.serviceCard.sportarr.summary',
  },
  {
    id: 'tunerr',
    section: 'apps',
    name: 'Tunerr',
    nameKey: 'lumen.serviceCard.tunerr.name',
    path: '/admin/tunerr#tunerr-connection',
    summary: 'Live TV guide feeds and channel tuner.',
    summaryKey: 'lumen.serviceCard.tunerr.summary',
  },
  {
    id: 'soulseek',
    section: 'apps',
    name: 'Soulseek (slskdN)',
    nameKey: 'lumen.serviceCard.soulseek.name',
    path: '/admin/soulseek#slskdn',
    summary: 'Peer-to-peer track requests.',
    summaryKey: 'lumen.serviceCard.soulseek.summary',
  },
  {
    id: 'software-acquisition',
    section: 'apps',
    name: 'Software Acquisition',
    nameKey: 'lumen.serviceCard.softwareAcquisition.name',
    path: '/admin/software-acquisition#romarr',
    summary: 'Romarr, Questarr, emulation catalogs, and Steam import.',
    summaryKey: 'lumen.serviceCard.softwareAcquisition.summary',
  },
  {
    id: 'recognition',
    section: 'apps',
    name: 'Share & Image Recognition',
    nameKey: 'lumen.serviceCard.recognition.name',
    path: '/admin/recognition#share-to-request',
    summary: 'Share to Request capture and local OCR.',
    summaryKey: 'lumen.serviceCard.recognition.summary',
  },
  {
    id: 'swipe',
    section: 'apps',
    name: 'Swipe Mode',
    nameKey: 'lumen.serviceCard.swipe.name',
    path: '/admin/swipe#swipe-settings',
    summary: 'Interactive recommendation swipe mode.',
    summaryKey: 'lumen.serviceCard.swipe.summary',
  },

  // Downloads & indexers
  {
    id: 'download-clients',
    section: 'downloads',
    name: 'Download Clients',
    nameKey: 'lumen.serviceCard.downloadClients.name',
    path: '/admin/download-clients#download-clients',
    summary: 'Live queue status for configured torrent and NZB clients.',
    summaryKey: 'lumen.serviceCard.downloadClients.summary',
  },
  {
    id: 'prowlarr',
    section: 'downloads',
    name: 'Prowlarr',
    nameKey: 'lumen.serviceCard.prowlarr.name',
    path: '/admin/prowlarr#prowlarr-connection',
    summary: 'Indexer search coverage and indexer health diagnostics.',
    summaryKey: 'lumen.serviceCard.prowlarr.summary',
  },
];

export type ApiFetcher = <T>(path: string) => Promise<T>;

const isObjectRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const servarrServices = new Set([
  'radarr',
  'sonarr',
  'lidarr',
  'aurral',
  'readarr',
  'lazylibrarian',
  'mylar',
  'kapowarr',
  'backissue',
  'whisparr',
  'sportarr',
]);

function evaluateServarr(
  id: string,
  payload: unknown,
  checkedAt: number
): ServiceStatusEntry {
  if (!Array.isArray(payload) || payload.length === 0) {
    return { id, state: 'off', noteKey: 'notSetUp', lastCheckedAt: checkedAt };
  }
  const hasIncomplete = payload.some((entry) => {
    if (!isObjectRecord(entry)) return true;
    const host =
      typeof entry.hostname === 'string' ? entry.hostname.trim() : '';
    const hasKey =
      typeof entry.apiKey === 'string' && entry.apiKey.trim().length > 0;
    return !host || !hasKey;
  });
  return {
    id,
    state: hasIncomplete ? 'needs-attention' : 'connected',
    noteKey: hasIncomplete ? 'needsConfig' : 'instancesConfigured',
    count: payload.length,
    lastCheckedAt: checkedAt,
  };
}

// Evaluate status strictly using existing admin-only GET endpoints without exposing secrets or hostnames.
export async function probeServiceStatus(
  id: string,
  fetcher: ApiFetcher,
  now: () => number = Date.now
): Promise<ServiceStatusEntry> {
  const checkedAt = now();
  try {
    if (servarrServices.has(id)) {
      const instances = await fetcher<unknown[]>(`/settings/${id}`);
      return evaluateServarr(id, instances, checkedAt);
    }

    if (id === 'media-libraries') {
      const pub = await fetcher<{ mediaServerType?: number }>(
        '/settings/public'
      );
      if (!pub.mediaServerType || pub.mediaServerType >= 4) {
        return {
          id,
          state: 'off',
          noteKey: 'notSetUp',
          lastCheckedAt: checkedAt,
        };
      }
      const provider = pub.mediaServerType === 1 ? 'plex' : 'jellyfin';
      const settings = await fetcher<{
        ip?: string;
        libraries?: { enabled?: boolean }[];
      }>(`/settings/${provider}`);
      const host = typeof settings.ip === 'string' ? settings.ip.trim() : '';
      if (!host) {
        return {
          id,
          state: 'needs-attention',
          noteKey: 'needsConfig',
          lastCheckedAt: checkedAt,
        };
      }
      const enabledCount = Array.isArray(settings.libraries)
        ? settings.libraries.filter((lib) => lib.enabled).length
        : 0;
      if (enabledCount === 0) {
        return {
          id,
          state: 'needs-attention',
          noteKey: 'noLibrariesEnabled',
          lastCheckedAt: checkedAt,
        };
      }
      return {
        id,
        state: 'connected',
        noteKey: 'librariesEnabled',
        count: enabledCount,
        lastCheckedAt: checkedAt,
      };
    }

    if (id === 'jellystat' || id === 'kavita') {
      const data = await fetcher<Record<string, unknown> | null>(
        `/settings/${id}`
      );
      if (!isObjectRecord(data)) {
        return {
          id,
          state: 'off',
          noteKey: 'notSetUp',
          lastCheckedAt: checkedAt,
        };
      }
      const hostOrUrl =
        typeof data.url === 'string'
          ? data.url.trim()
          : typeof data.hostname === 'string'
            ? data.hostname.trim()
            : '';
      return {
        id,
        state: hostOrUrl ? 'connected' : 'needs-attention',
        noteKey: hostOrUrl ? 'configured' : 'needsConfig',
        lastCheckedAt: checkedAt,
      };
    }

    if (id === 'navidrome') {
      const data = await fetcher<{
        url?: string;
        syncEnabled?: boolean;
      } | null>('/settings/navidrome');
      if (!isObjectRecord(data) || !data.url) {
        return {
          id,
          state: 'off',
          noteKey: 'notSetUp',
          lastCheckedAt: checkedAt,
        };
      }
      if (data.syncEnabled === false) {
        return {
          id,
          state: 'off',
          noteKey: 'disabled',
          lastCheckedAt: checkedAt,
        };
      }
      return {
        id,
        state: 'connected',
        noteKey: 'configured',
        lastCheckedAt: checkedAt,
      };
    }

    if (id === 'audiobookshelf') {
      const data = await fetcher<{
        hostname?: string;
        libraryId?: string;
        syncEnabled?: boolean;
      } | null>('/settings/audiobookshelf');
      if (!isObjectRecord(data) || !data.hostname) {
        return {
          id,
          state: 'off',
          noteKey: 'notSetUp',
          lastCheckedAt: checkedAt,
        };
      }
      if (data.syncEnabled === false) {
        return {
          id,
          state: 'off',
          noteKey: 'disabled',
          lastCheckedAt: checkedAt,
        };
      }
      return {
        id,
        state: data.libraryId ? 'connected' : 'needs-attention',
        noteKey: data.libraryId ? 'configured' : 'needsConfig',
        lastCheckedAt: checkedAt,
      };
    }

    if (id === 'readmeabook') {
      const data = await fetcher<{
        enabled?: boolean;
        hostname?: string;
        apiKeyConfigured?: boolean;
      }>('/settings/readmeabook');
      if (!data.enabled) {
        return {
          id,
          state: 'off',
          noteKey: 'disabled',
          lastCheckedAt: checkedAt,
        };
      }
      const ready = Boolean(data.hostname?.trim() && data.apiKeyConfigured);
      return {
        id,
        state: ready ? 'connected' : 'needs-attention',
        noteKey: ready ? 'configured' : 'needsConfig',
        lastCheckedAt: checkedAt,
      };
    }

    if (id === 'reader-delivery') {
      const settings = await fetcher<{
        grimmoryUrl?: string;
        bookorbitUrl?: string;
      }>('/settings/reader-delivery');
      const configured = Boolean(
        settings.grimmoryUrl?.trim() || settings.bookorbitUrl?.trim()
      );
      if (!configured) {
        return {
          id,
          state: 'off',
          noteKey: 'notSetUp',
          lastCheckedAt: checkedAt,
        };
      }
      const shelves = await fetcher<
        { status?: string; koboSyncStatus?: string }[]
      >('/settings/reader-delivery/shelves').catch(() => []);
      const hasShelfError =
        Array.isArray(shelves) &&
        shelves.some(
          (shelf) =>
            shelf.status === 'error' || shelf.koboSyncStatus === 'error'
        );
      return {
        id,
        state: hasShelfError ? 'needs-attention' : 'connected',
        noteKey: hasShelfError ? 'syncError' : 'configured',
        lastCheckedAt: checkedAt,
      };
    }

    if (id === 'tunerr') {
      const data = await fetcher<{ enabled?: boolean; hostname?: string }>(
        '/settings/tunerr'
      );
      if (!data.enabled) {
        return {
          id,
          state: 'off',
          noteKey: 'disabled',
          lastCheckedAt: checkedAt,
        };
      }
      if (!data.hostname?.trim()) {
        return {
          id,
          state: 'needs-attention',
          noteKey: 'needsConfig',
          lastCheckedAt: checkedAt,
        };
      }
      const integration = await fetcher<{
        sportarr?: { configured?: boolean; reachable?: boolean | null };
      }>('/settings/tunerr/integration').catch(() => null);
      const sportarrFailing =
        integration?.sportarr?.configured === true &&
        integration.sportarr.reachable === false;
      return {
        id,
        state: sportarrFailing ? 'needs-attention' : 'connected',
        noteKey: sportarrFailing ? 'unreachable' : 'configured',
        lastCheckedAt: checkedAt,
      };
    }

    if (id === 'soulseek') {
      const data = await fetcher<{
        enabled?: boolean;
        hostname?: string;
        apiKeyConfigured?: boolean;
      }>('/settings/slskdn');
      if (!data.enabled) {
        return {
          id,
          state: 'off',
          noteKey: 'disabled',
          lastCheckedAt: checkedAt,
        };
      }
      const ready = Boolean(data.hostname?.trim() && data.apiKeyConfigured);
      return {
        id,
        state: ready ? 'connected' : 'needs-attention',
        noteKey: ready ? 'configured' : 'needsConfig',
        lastCheckedAt: checkedAt,
      };
    }

    if (id === 'software-acquisition') {
      const data = await fetcher<{
        romarr?: { hostname?: string; apiKeyConfigured?: boolean };
        questarr?: { hostname?: string; apiKeyConfigured?: boolean };
      }>('/settings/software-acquisition');
      const romarrSet = Boolean(data.romarr?.hostname?.trim());
      const questarrSet = Boolean(data.questarr?.hostname?.trim());
      if (!romarrSet && !questarrSet) {
        return {
          id,
          state: 'off',
          noteKey: 'notSetUp',
          lastCheckedAt: checkedAt,
        };
      }
      const missingKey =
        (romarrSet && !data.romarr?.apiKeyConfigured) ||
        (questarrSet && !data.questarr?.apiKeyConfigured);
      return {
        id,
        state: missingKey ? 'needs-attention' : 'connected',
        noteKey: missingKey ? 'needsConfig' : 'configured',
        lastCheckedAt: checkedAt,
      };
    }

    if (id === 'recognition') {
      const data = await fetcher<{
        enabled?: boolean;
        localOcr?: boolean;
        visionProvider?: string;
        externalConsent?: boolean;
      }>('/settings/recognition');
      if (!data.enabled) {
        return {
          id,
          state: 'off',
          noteKey: 'disabled',
          lastCheckedAt: checkedAt,
        };
      }
      const missingConsent =
        data.visionProvider &&
        data.visionProvider !== 'none' &&
        data.externalConsent !== true;
      return {
        id,
        state: missingConsent ? 'needs-attention' : 'connected',
        noteKey: missingConsent ? 'needsConfig' : 'configured',
        lastCheckedAt: checkedAt,
      };
    }

    if (id === 'swipe') {
      const data = await fetcher<{ enabled?: boolean }>('/settings/swipe');
      return {
        id,
        state: data.enabled ? 'connected' : 'off',
        noteKey: data.enabled ? 'configured' : 'disabled',
        lastCheckedAt: checkedAt,
      };
    }

    if (id === 'download-clients') {
      const settings = await fetcher<{
        clients?: { id?: number; enabled?: boolean }[];
      }>('/settings/download-clients');
      const enabledClients = Array.isArray(settings.clients)
        ? settings.clients.filter((c) => c.enabled !== false)
        : [];
      if (!enabledClients.length) {
        return {
          id,
          state: 'off',
          noteKey: 'notSetUp',
          lastCheckedAt: checkedAt,
        };
      }
      const status = await fetcher<{
        clients?: { clientId: number; ok: boolean }[];
      }>('/settings/download-clients/status');
      const anyFailed =
        Array.isArray(status.clients) &&
        status.clients.some((entry) => entry.ok === false);
      return {
        id,
        state: anyFailed ? 'needs-attention' : 'connected',
        noteKey: anyFailed ? 'clientFailing' : 'clientsHealthy',
        count: enabledClients.length,
        lastCheckedAt: checkedAt,
      };
    }

    if (id === 'prowlarr') {
      const coverage = await fetcher<{
        configured?: boolean;
        enabledSearchableIndexers?: number;
        error?: string;
        diagnostics?: { success?: boolean }[];
      }>('/settings/prowlarr/coverage');
      if (!coverage.configured) {
        return {
          id,
          state: 'off',
          noteKey: 'notSetUp',
          lastCheckedAt: checkedAt,
        };
      }
      const anyFailed =
        Boolean(coverage.error) ||
        (coverage.enabledSearchableIndexers ?? 0) === 0 ||
        (Array.isArray(coverage.diagnostics) &&
          coverage.diagnostics.some((diag) => diag.success === false));
      return {
        id,
        state: anyFailed ? 'needs-attention' : 'connected',
        noteKey: anyFailed ? 'prowlarrIssue' : 'prowlarrHealthy',
        count: coverage.enabledSearchableIndexers ?? 0,
        lastCheckedAt: checkedAt,
      };
    }

    return { id, state: 'off', noteKey: 'notSetUp', lastCheckedAt: checkedAt };
  } catch {
    return {
      id,
      state: 'needs-attention',
      noteKey: 'unreachable',
      lastCheckedAt: checkedAt,
    };
  }
}

interface CachedStatus {
  entry: ServiceStatusEntry;
  expiresAt: number;
}

const statusCache = new Map<string, CachedStatus>();
const inflightProbes = new Map<string, Promise<ServiceStatusEntry>>();

export function clearServiceStatusCache() {
  statusCache.clear();
  inflightProbes.clear();
}

onSessionReset(clearServiceStatusCache);

export function getCachedServiceStatus(
  id: string,
  now: number = Date.now()
): ServiceStatusEntry | undefined {
  const hit = statusCache.get(id);
  if (!hit || hit.expiresAt <= now) return undefined;
  return hit.entry;
}

export async function loadServiceStatusCached(
  id: string,
  {
    force = false,
    fetcher,
    ttlMs = SERVICE_STATUS_TTL_MS,
    now = Date.now,
  }: {
    force?: boolean;
    fetcher: ApiFetcher;
    ttlMs?: number;
    now?: () => number;
  }
): Promise<ServiceStatusEntry> {
  const currentTime = now();
  if (!force) {
    const cached = getCachedServiceStatus(id, currentTime);
    if (cached) return cached;
    const inflight = inflightProbes.get(id);
    if (inflight) return inflight;
  }
  const generation = sessionGeneration();
  const promise = probeServiceStatus(id, fetcher, now)
    .then((entry) => {
      if (generation === sessionGeneration()) {
        statusCache.set(id, { entry, expiresAt: now() + ttlMs });
      }
      return entry;
    })
    .finally(() => {
      inflightProbes.delete(id);
    });
  inflightProbes.set(id, promise);
  return promise;
}
