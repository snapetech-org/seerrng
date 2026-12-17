import type { AudiobookshelfSettings } from '@server/lib/settings';
import {
  createSafeHttpUrl,
  stringifySafeHttpUrl,
} from '@server/utils/security';
import {
  normalizeServiceHostname,
  normalizeUrlBase,
  trimSurroundingSlashes,
  trimTrailingSlashes,
} from '@server/utils/serviceUrl';
import axios from 'axios';

export interface AudiobookshelfLibrary {
  id: string;
  name: string;
  mediaType: 'book' | 'podcast' | string;
  numBooks?: number;
}

export interface AudiobookshelfLibraryItem {
  id: string;
  isMissing?: boolean;
  isInvalid?: boolean;
  libraryId?: string;
  mediaType?: 'book' | 'podcast' | string;
  media?: {
    audioFiles?: {
      ino?: string | number;
      invalid?: boolean;
      exclude?: boolean;
      isMissing?: boolean;
    }[];
    numAudioFiles?: number;
    numTracks?: number;
    ebookFile?: unknown;
    coverPath?: string | null;
    metadata?: {
      title?: string | null;
      authorName?: string | null;
      isbn?: string | null;
      asin?: string | null;
      publishedYear?: string | null;
    };
  };
  addedAt?: number;
}

export interface AudiobookshelfLibraryItemsResponse {
  results: AudiobookshelfLibraryItem[];
  total: number;
  limit: number;
  page: number;
}

function itemSegment(id: string) {
  if (!id || id === '.' || id === '..' || /[/\\]/.test(id))
    throw new Error('Invalid library item ID.');
  return encodeURIComponent(id);
}

export default class AudiobookshelfAPI {
  private readonly root: string;

  constructor(private readonly settings: AudiobookshelfSettings) {
    const host = normalizeServiceHostname(settings.hostname);
    if (
      !host ||
      !Number.isInteger(settings.port) ||
      settings.port < 1 ||
      settings.port > 65535
    )
      throw new Error('Audiobookshelf service URL is invalid.');
    // Set the authority and path separately. A proxy prefix can never
    // select a different server or change the configured protocol.
    const service = new URL(
      settings.useSsl ? 'https://service.invalid/' : 'http://service.invalid/'
    );
    service.hostname = host;
    service.port = String(settings.port);
    service.pathname = normalizeUrlBase(settings.baseUrl) + '/api';
    if (
      service.hostname === 'service.invalid' ||
      service.hostname !== new URL('http://' + host).hostname
    )
      throw new Error('Audiobookshelf service URL is invalid.');
    this.root = service.href;
  }

  private async client() {
    const service = await createSafeHttpUrl(this.root, {
      allowPrivateAddresses: true,
    });
    if (
      !service ||
      service.search ||
      service.hash ||
      !service.pathname.endsWith('/api')
    ) {
      throw new Error('Audiobookshelf service URL is invalid.');
    }
    // Only the configured service may receive credentials, including when
    // it is installed under a reverse proxy prefix.
    service.pathname = service.pathname.slice(0, -3);
    return axios.create({
      baseURL: stringifySafeHttpUrl(service),
      allowAbsoluteUrls: false,
      maxRedirects: 0,
    });
  }

  private async get<T>(path: string, params?: Record<string, number | string>) {
    const client = await this.client();
    const response = await client.get<T>(`api${path}`, {
      headers: { Authorization: `Bearer ${this.settings.apiKey}` },
      params,
      timeout: 15_000,
      maxContentLength: 32 * 1024 * 1024,
      maxBodyLength: 32 * 1024 * 1024,
    });

    return response.data;
  }

  public async signIn(username: string, password: string): Promise<string> {
    const client = await this.client();
    const response = await client.post<{
      user?: { accessToken?: unknown; token?: unknown };
    }>(
      'login',
      { username, password },
      { timeout: 15_000, maxContentLength: 256 * 1024 }
    );
    const token =
      response.data?.user?.accessToken ?? response.data?.user?.token;
    if (typeof token !== 'string' || !token || token.length > 4096) {
      throw new Error('Audiobookshelf did not return an access token.');
    }
    return token;
  }

  public getLibraryItem(itemId: string): Promise<AudiobookshelfLibraryItem> {
    return this.get(`/items/${itemSegment(itemId)}`);
  }

  public async getLibraryCover(itemId: string) {
    const client = await this.client();
    return client.get<ArrayBuffer>(`api/items/${itemSegment(itemId)}/cover`, {
      headers: { Authorization: `Bearer ${this.settings.apiKey}` },
      responseType: 'arraybuffer',
      timeout: 10_000,
      maxContentLength: 4 * 1024 * 1024,
      params: { width: 320 },
    });
  }

  public async searchLibrary(libraryId: string, query: string) {
    const response = await this.get<{
      book?: { libraryItem: AudiobookshelfLibraryItem }[];
    }>(`/libraries/${encodeURIComponent(libraryId)}/search`, {
      q: query,
      limit: 100,
    });
    if (!response || !Array.isArray(response.book))
      throw new Error('Audiobookshelf returned an invalid search result.');
    return {
      results: response.book.map(({ libraryItem }) => libraryItem),
      total: response.book.length,
    };
  }

  public async getLibraries(): Promise<AudiobookshelfLibrary[]> {
    const response = await this.get<{ libraries: AudiobookshelfLibrary[] }>(
      '/libraries'
    );
    if (!response || !Array.isArray(response.libraries)) {
      throw new Error('Audiobookshelf returned an invalid library list.');
    }
    return response.libraries;
  }

  public async getLibraryItems(
    libraryId: string,
    page: number,
    limit: number
  ): Promise<AudiobookshelfLibraryItemsResponse> {
    if (
      !Number.isSafeInteger(page) ||
      page < 0 ||
      !Number.isSafeInteger(limit) ||
      limit < 1
    ) {
      throw new Error('Audiobookshelf page request is invalid.');
    }

    const response = await this.get<AudiobookshelfLibraryItemsResponse>(
      `/libraries/${encodeURIComponent(libraryId)}/items`,
      { page, limit }
    );

    if (
      !response ||
      !Array.isArray(response.results) ||
      !Number.isSafeInteger(response.total) ||
      response.total < 0 ||
      response.page !== page ||
      response.limit !== limit ||
      response.results.length > limit
    ) {
      throw new Error('Audiobookshelf returned an invalid library page.');
    }

    return response;
  }

  public static buildItemUrl(
    settings: AudiobookshelfSettings,
    itemId: string
  ): string {
    const protocol = settings.useSsl ? 'https' : 'http';
    const baseUrl = trimSurroundingSlashes(settings.baseUrl ?? '');
    const serviceUrl = new URL(
      settings.externalUrl ||
        `${protocol}://${settings.hostname}:${settings.port}`
    );
    serviceUrl.username = '';
    serviceUrl.password = '';
    serviceUrl.search = '';
    serviceUrl.hash = '';

    const externalPath = trimTrailingSlashes(serviceUrl.pathname);
    const normalizedBaseUrl = baseUrl.toLowerCase();
    const externalPathAlreadyIncludesBaseUrl =
      normalizedBaseUrl &&
      (externalPath.toLowerCase() === `/${normalizedBaseUrl}` ||
        externalPath.toLowerCase().endsWith(`/${normalizedBaseUrl}`));
    const path = [
      externalPath,
      baseUrl && !externalPathAlreadyIncludesBaseUrl ? baseUrl : '',
      'item',
      encodeURIComponent(itemId),
    ]
      .filter(Boolean)
      .join('/');

    serviceUrl.pathname = path.startsWith('/') ? path : `/${path}`;
    return serviceUrl.toString();
  }
}
