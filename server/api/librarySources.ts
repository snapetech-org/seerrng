import KavitaAPI, { KavitaLibraryType } from '@server/api/kavita';
import { listRetromGames } from '@server/api/retromLibrary';
import type { KavitaSettings } from '@server/lib/settings';
import {
  createSafeHttpUrl,
  stringifySafeHttpUrl,
} from '@server/utils/security';
import axios, { type AxiosRequestConfig } from 'axios';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { readdir, realpath } from 'node:fs/promises';
import path from 'node:path';

export const LIBRARY_PROVIDERS = [
  'romm',
  'gameyfin',
  'gaseous',
  'retrom',
  'komga',
  'kavita',
  'folder',
] as const;
export type LibraryProvider = (typeof LIBRARY_PROVIDERS)[number];
export const LIBRARY_CATEGORIES = [
  'comic',
  'magazine',
  'retro',
  'modern',
  'game',
] as const;
export type LibraryCategory = (typeof LIBRARY_CATEGORIES)[number];

export interface LibrarySource {
  id: string;
  label: string;
  provider: LibraryProvider;
  category: LibraryCategory;
  address: string;
  username?: string;
  apiKey?: string;
}

export interface LibraryTitle {
  id: string;
  title: string;
  url?: string;
}

const pageSize = 50;
type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as RecordValue)
    : {};
const rows = (value: unknown): RecordValue[] =>
  Array.isArray(value) ? value.map(record) : [];
const text = (value: unknown) =>
  typeof value === 'string'
    ? value.trim().slice(0, 512)
    : typeof value === 'number' && Number.isSafeInteger(value)
      ? String(value)
      : '';
const tokenAuthorization = (source: LibrarySource) =>
  source.apiKey ? { Authorization: `Bearer ${source.apiKey}` } : undefined;
const link = (base: string, pathname: string) => `${base}${pathname}`;

async function read(
  source: LibrarySource,
  route: string,
  config: AxiosRequestConfig = {}
) {
  const safeUrl = await createSafeHttpUrl(`${source.address}${route}`, {
    allowPrivateAddresses: true,
  });
  if (!safeUrl) throw new Error('Invalid library service address.');
  return axios.request<unknown>({
    ...config,
    url: stringifySafeHttpUrl(safeUrl),
    timeout: 12_000,
    maxRedirects: 0,
    maxContentLength: 8 * 1024 * 1024,
  });
}

// Cache identity only. A fresh process key prevents offline credential comparisons.
const sessionKey = randomBytes(32);
const gaseousSessions = new Map<
  string,
  {
    identity: string;
    expires: number;
    cookie: Promise<string>;
  }
>();

function gaseousCookie(source: LibrarySource): Promise<string> {
  const identity = createHmac('sha256', sessionKey)
    .update(JSON.stringify([source.address, source.username, source.apiKey]))
    .digest('hex');
  const cached = gaseousSessions.get(source.id);
  if (cached?.identity === identity && cached.expires > Date.now())
    return cached.cookie;
  const cookie = (async () => {
    const signIn = await read(source, '/api/v1/Account/Login', {
      method: 'POST',
      data: {
        email: source.username,
        password: source.apiKey,
        rememberMe: false,
      },
    });
    const cookies = (signIn.headers['set-cookie'] ?? [])
      .map((cookie: string) => cookie.split(';', 1)[0])
      .filter((cookie: string) => /^Gaseous\.Identity(?:C\d+)?=/.test(cookie));
    if (!cookies.length)
      throw new Error('Gaseous sign-in needs a service account.');
    return cookies.join('; ');
  })();
  if (gaseousSessions.size >= 32) {
    for (const [id, session] of gaseousSessions) {
      if (session.expires <= Date.now()) gaseousSessions.delete(id);
    }
  }
  gaseousSessions.set(source.id, {
    identity,
    expires: Date.now() + 60_000,
    cookie,
  });
  return cookie;
}

function normalize(
  id: unknown,
  title: unknown,
  destination?: (id: string) => string
): LibraryTitle[] {
  const key = text(id);
  const name = text(title);
  return key && name
    ? [{ id: key, title: name, url: destination?.(encodeURIComponent(key)) }]
    : [];
}

const comicExtensions = new Set(['.cbz', '.cbr', '.cb7', '.pdf', '.epub']);
const gameExtensions = new Set([
  '.7z',
  '.bin',
  '.chd',
  '.cue',
  '.gb',
  '.gba',
  '.gbc',
  '.gcm',
  '.iso',
  '.md',
  '.n64',
  '.nds',
  '.nes',
  '.pce',
  '.rvz',
  '.sfc',
  '.smc',
  '.v64',
  '.wbfs',
  '.xci',
  '.z64',
  '.zip',
]);

async function listFolder(source: LibrarySource) {
  const root = await realpath(source.address);
  const extensions = ['comic', 'magazine'].includes(source.category)
    ? comicExtensions
    : gameExtensions;
  const titles: LibraryTitle[] = [];
  const pending = [root];
  let inspected = 0;
  while (pending.length) {
    const directory = pending.pop()!;
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (++inspected > 40_000)
        throw new Error('Library folder is too large to browse.');
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) pending.push(absolute);
      else if (
        entry.isFile() &&
        extensions.has(path.extname(entry.name).toLowerCase())
      ) {
        titles.push({
          id: createHash('sha256')
            .update(path.relative(root, absolute))
            .digest('hex'),
          title: path.parse(entry.name).name,
        });
      }
    }
  }
  return titles;
}

const categoryForKavita = (type: number): LibraryCategory | undefined => {
  if (
    type === KavitaLibraryType.Comic ||
    type === KavitaLibraryType.Manga ||
    type === KavitaLibraryType.ComicVine
  )
    return 'comic';
  if (type === KavitaLibraryType.Image || type === KavitaLibraryType.Book)
    return 'magazine';
  return undefined;
};

export async function readLibrarySource(
  source: LibrarySource,
  page: number,
  query: string
) {
  const from = page * pageSize;
  let titles: LibraryTitle[];
  let total: number | undefined;
  switch (source.provider) {
    case 'romm': {
      const response = record(
        (
          await read(source, '/api/roms', {
            headers: tokenAuthorization(source),
            params: {
              limit: pageSize,
              offset: from,
              search_term: query || undefined,
              with_provider_metadata: false,
            },
          })
        ).data
      );
      if (!Array.isArray(response.items))
        throw new Error('RomM returned an invalid library page.');
      titles = rows(response.items).flatMap((row) =>
        normalize(row.id, row.name || row.fs_name, (id) =>
          link(source.address, `/rom/${id}`)
        )
      );
      total = Number(response.total);
      break;
    }
    case 'gameyfin': {
      const response = record(
        (
          await read(source, '/v1/games', {
            headers: { 'X-API-Key': source.apiKey },
            params: { page, size: pageSize, q: query || undefined },
          })
        ).data
      );
      if (!Array.isArray(response.items))
        throw new Error('Gameyfin returned an invalid library page.');
      titles = rows(response.items).flatMap((row) =>
        normalize(row.id, row.title, (id) =>
          link(source.address, `/game/${id}`)
        )
      );
      total = Number(response.totalElements);
      break;
    }
    case 'komga': {
      const response = record(
        (
          await read(source, '/api/v1/series/list', {
            method: 'POST',
            headers: { 'X-API-Key': source.apiKey },
            data: {
              fullTextSearch: query || undefined,
              condition: source.username
                ? { libraryId: { operator: 'is', value: source.username } }
                : undefined,
            },
            params: { page, size: pageSize },
          })
        ).data
      );
      if (!Array.isArray(response.content))
        throw new Error('Komga returned an invalid library page.');
      titles = rows(response.content).flatMap((row) =>
        normalize(row.id, record(row.metadata).title || row.name, (id) =>
          link(source.address, `/series/${id}`)
        )
      );
      total = Number(response.totalElements);
      break;
    }
    case 'gaseous': {
      const cookie = await gaseousCookie(source);
      const response = record(
        (
          await read(source, '/api/v1.1/Games', {
            method: 'POST',
            headers: { Cookie: cookie },
            data: { name: query },
            params: { pageNumber: page + 1, pageSize },
          })
        ).data
      );
      if (!Array.isArray(response.games))
        throw new Error('Gaseous returned an invalid library page.');
      titles = rows(response.games).flatMap((row) =>
        normalize(row.metadataMapId, row.name, () => source.address)
      );
      total = Number(response.count);
      break;
    }
    case 'kavita': {
      const address = new URL(source.address);
      const settings = {
        hostname: address.hostname,
        port: Number(
          address.port || (address.protocol === 'https:' ? 443 : 80)
        ),
        useSsl: address.protocol === 'https:',
        baseUrl: address.pathname,
        externalUrl: source.address,
        apiKey: source.apiKey ?? '',
      } satisfies Pick<
        KavitaSettings,
        'hostname' | 'port' | 'useSsl' | 'baseUrl' | 'externalUrl' | 'apiKey'
      >;
      const api = new KavitaAPI(settings);
      const libraries = new Set(
        (await api.getLibraries())
          .filter(({ type }) => categoryForKavita(type) === source.category)
          .map(({ id }) => id)
      );
      titles = (await api.getAllSeries())
        .filter((series) => libraries.has(series.libraryId))
        .map((series) => ({
          id: String(series.id),
          title: series.name,
          url: KavitaAPI.buildSeriesUrl(settings, series.libraryId, series.id),
        }));
      break;
    }
    case 'retrom':
      titles = (await listRetromGames(source.address, source.apiKey)).map(
        (game) => ({
          ...game,
          url: link(source.address, `/games/${game.id}`),
        })
      );
      break;
    case 'folder':
      titles = await listFolder(source);
      break;
  }
  if (
    source.provider === 'kavita' ||
    source.provider === 'retrom' ||
    source.provider === 'folder'
  ) {
    const needle = query.toLowerCase();
    const filtered = titles
      .filter(({ title }) => title.toLowerCase().includes(needle))
      .sort((a, b) => a.title.localeCompare(b.title));
    return {
      items: filtered.slice(from, from + pageSize),
      hasMore: from + pageSize < filtered.length,
    };
  }
  if (total === undefined || !Number.isSafeInteger(total) || total < 0)
    throw new Error('Library service returned an invalid total.');
  return { items: titles, hasMore: from + pageSize < total };
}
