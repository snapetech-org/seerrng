import AurralAPI, { AURRAL_CATALOG_SEARCH_WINDOW } from '@server/api/aurral';
import type MusicBrainz from '@server/api/musicbrainz';
import {
  sanitizeMusicBrainzAlbum,
  sanitizeMusicBrainzArtist,
} from '@server/api/musicbrainz';
import type {
  MbAlbumDetails,
  MbArtistDetails,
} from '@server/api/musicbrainz/interfaces';
import {
  isValidMusicBrainzResourceId,
  normalizeMusicBrainzId,
} from '@server/lib/externalIds';
import { getSettings } from '@server/lib/settings';
import logger from '@server/logger';

/**
 * Global search asks Aurral's catalog (AurralBrainz, built from MusicBrainz
 * data, same ids) before musicbrainz.org. musicbrainz.org allows one request
 * a second for the whole server, so two search calls plus everything else
 * queued behind them often ran past the 5 s provider budget. Aurral answers
 * in well under a second; musicbrainz.org stays the fallback.
 *
 * Aurral gets 2.5 s, so a fallback to musicbrainz.org still fits the budget.
 */
export const AURRAL_CATALOG_SEARCH_TIMEOUT_MS = 2_500;

/** After Aurral fails, skip it for this long so searches don't wait on it. */
export const AURRAL_CATALOG_SEARCH_BACKOFF_MS = 60_000;

let aurralSkipUntil = 0;

export const resetAurralCatalogSearchBackoff = (): void => {
  aurralSkipUntil = 0;
};

const getAurralCatalogClient = (): AurralAPI | undefined => {
  if (Date.now() < aurralSkipUntil) return undefined;
  const servers = getSettings().aurral ?? [];
  const server = servers.find((entry) => entry.isDefault) ?? servers[0];
  if (!server?.hostname || !server.apiKey) return undefined;
  return new AurralAPI({
    url: AurralAPI.buildUrl(server),
    apiKey: server.apiKey,
  });
};

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

const mbid = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const normalized = normalizeMusicBrainzId(value);
  return normalized && isValidMusicBrainzResourceId(normalized)
    ? normalized
    : undefined;
};

const strings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter(
        (entry): entry is string => typeof entry === 'string' && !!entry.trim()
      )
    : [];

/**
 * Aurral orders results by its own match ranking. The search page sorts music
 * by score, so the score is taken from the position: 100 for the first match,
 * counting down across pages.
 */
const positionScore = (position: number): number => Math.max(1, 100 - position);

/** An Aurral album item in the shape MusicBrainz release-group search gives. */
export const mapAurralAlbumToMusicBrainz = (
  item: Record<string, unknown>,
  position: number
): MbAlbumDetails | undefined => {
  const id = mbid(item.id);
  if (!id) return undefined;
  const artistName = text(item.artistName);
  const artistId = mbid(item.artistMbid);
  return sanitizeMusicBrainzAlbum({
    id,
    title: item.title,
    score: positionScore(position),
    'primary-type': text(item.primaryType) ?? 'Album',
    'secondary-types': strings(item.secondaryTypes),
    'first-release-date': text(item.releaseDate) ?? '',
    'artist-credit':
      artistName && artistId
        ? [
            {
              name: artistName,
              artist: {
                id: artistId,
                name: artistName,
                'sort-name': artistName,
              },
            },
          ]
        : [],
  });
};

/** An Aurral artist item in the shape MusicBrainz artist search gives. */
export const mapAurralArtistToMusicBrainz = (
  item: Record<string, unknown>,
  position: number
): MbArtistDetails | undefined => {
  const id = mbid(item.id);
  if (!id) return undefined;
  const name = text(item.name);
  return sanitizeMusicBrainzArtist({
    id,
    name,
    score: positionScore(position),
    type: text(item.artistType),
    'sort-name': text(item.sortName) ?? name,
    disambiguation: text(item.disambiguation),
    tags: strings(item.genres).map((tag) => ({ name: tag, count: 0 })),
  });
};

type SearchPage<T> = { results: T[]; totalResults: number };

/**
 * Runs the Aurral search, or returns undefined when the caller should use
 * musicbrainz.org: no Aurral server, a page past Aurral's result window, a
 * failure or timeout, or an empty first page (Aurral's artist search answers
 * an upstream failure with an empty list).
 */
const searchAurral = async <T>(
  scope: 'album' | 'artist',
  {
    query,
    limit,
    offset,
    releaseTypes,
  }: {
    query: string;
    limit: number;
    offset: number;
    releaseTypes?: readonly string[];
  },
  map: (item: Record<string, unknown>, position: number) => T | undefined
): Promise<SearchPage<T> | undefined> => {
  if (!query.trim() || offset >= AURRAL_CATALOG_SEARCH_WINDOW) {
    return undefined;
  }
  const aurral = getAurralCatalogClient();
  if (!aurral) return undefined;
  try {
    const page = await aurral.searchCatalog({
      scope,
      query,
      limit,
      offset,
      releaseTypes,
      timeoutMs: AURRAL_CATALOG_SEARCH_TIMEOUT_MS,
    });
    const results = page.items
      .map((item, index) => map(item, offset + index))
      .filter((item): item is NonNullable<typeof item> => item !== undefined);
    if (!results.length && offset === 0) return undefined;
    return { results, totalResults: page.count };
  } catch (error) {
    aurralSkipUntil = Date.now() + AURRAL_CATALOG_SEARCH_BACKOFF_MS;
    logger.debug('Aurral catalog search failed; using MusicBrainz', {
      label: 'Search',
      scope,
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
};

/**
 * Album search for the global search page. `aurralQuery` is the plain text
 * Aurral can take (undefined keeps musicbrainz.org, for fielded Lucene
 * queries); `mbQuery` is what musicbrainz.org gets on a fallback.
 */
export const searchAlbumsPreferAurral = async ({
  musicbrainz,
  aurralQuery,
  releaseTypes,
  mbQuery,
  limit,
  offset,
}: {
  musicbrainz: MusicBrainz;
  aurralQuery: string | undefined;
  releaseTypes?: readonly string[];
  mbQuery: string;
  limit: number;
  offset: number;
}): Promise<SearchPage<MbAlbumDetails>> =>
  (aurralQuery !== undefined
    ? await searchAurral(
        'album',
        { query: aurralQuery, limit, offset, releaseTypes },
        mapAurralAlbumToMusicBrainz
      )
    : undefined) ??
  musicbrainz.searchAlbumWithTotal({ query: mbQuery, limit, offset });

/** Artist search for the global search page; see searchAlbumsPreferAurral. */
export const searchArtistsPreferAurral = async ({
  musicbrainz,
  aurralQuery,
  mbQuery,
  limit,
  offset,
}: {
  musicbrainz: MusicBrainz;
  aurralQuery: string | undefined;
  mbQuery: string;
  limit: number;
  offset: number;
}): Promise<SearchPage<MbArtistDetails>> =>
  (aurralQuery !== undefined
    ? await searchAurral(
        'artist',
        { query: aurralQuery, limit, offset },
        mapAurralArtistToMusicBrainz
      )
    : undefined) ??
  musicbrainz.searchArtistWithTotal({ query: mbQuery, limit, offset });
