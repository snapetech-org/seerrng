import ComicVineAPI, {
  type ComicVineVolumeResult,
} from '@server/api/comicvine';
import { getCoverArtArchiveThumbnailUrl } from '@server/api/coverartarchive/urls';
import GoogleBooksAPI from '@server/api/googlebooks';
import LazyLibrarianAPI from '@server/api/lazylibrarian';
import ListenBrainzAPI from '@server/api/listenbrainz';
import type {
  LbFreshReleasesResponse,
  LbRelease,
  LbReleaseGroup,
  LbTopAlbumsResponse,
} from '@server/api/listenbrainz/interfaces';
import MusicBrainz from '@server/api/musicbrainz';
import type { MbAlbumResult } from '@server/api/musicbrainz/interfaces';
import type {
  OpenLibrarySearchDoc,
  OpenLibrarySearchResponse,
} from '@server/api/openlibrary';
import OpenLibraryAPI, {
  OPENLIBRARY_SEARCH_TIMEOUT_MS,
} from '@server/api/openlibrary';
import RadarrAPI, { type RadarrMovie } from '@server/api/servarr/radarr';
import SportarrAPI from '@server/api/servarr/sportarr';
import type { SortOptions } from '@server/api/themoviedb';
import TheMovieDb, {
  MovieSortOptionsIterable,
  SortOptionsIterable,
  TvSortOptionsIterable,
} from '@server/api/themoviedb';
import type {
  TmdbCollectionResult,
  TmdbKeyword,
  TmdbMovieResult,
  TmdbPersonResult,
  TmdbTvResult,
} from '@server/api/themoviedb/interfaces';
import {
  MAX_DISCOVER_KEYWORD_IDS,
  isTmdbPublicListId,
} from '@server/constants/discover';
import { MediaStatus, MediaType } from '@server/constants/media';
import {
  MUSIC_PRIMARY_TYPES,
  musicReleaseTypeField,
} from '@server/constants/musicReleaseTypes';
import { getRepository } from '@server/datasource';
import type MediaEntity from '@server/entity/Media';
import Media from '@server/entity/Media';
import MediaIdentifier, {
  MediaIdentifierProvider,
} from '@server/entity/MediaIdentifier';
import { MediaSearchMetadata } from '@server/entity/MediaSearchMetadata';
import { User } from '@server/entity/User';
import type {
  GenreSliderItem,
  WatchlistResponse,
} from '@server/interfaces/api/discoverInterfaces';
import {
  getOpenLibraryDateSortClauses,
  sortBookshelfBooks,
} from '@server/lib/bookCatalogueSort';
import {
  bookLanguageAllowed,
  bookLanguageIso6391,
  bookLanguageQuery,
  bookListingVisible,
  listingBookLanguages,
  listingSearchLanguage,
  localizedBookTitle,
  titleLooksForeign,
} from '@server/lib/bookLanguagePolicy';
import {
  findBookMediaForBookResults,
  findBookMediaForSearchDocs,
} from '@server/lib/bookMediaMatcher';
import {
  browseComicCatalogIndex,
  getComicCatalogIndexStatus,
  lookupComicCatalogVolumes,
  searchComicCatalogIndex,
} from '@server/lib/comicCatalogIndex';
import {
  MANGA_GENRES,
  browseMangaWorks,
  buildComicLanding,
  buildComicWorkSearch,
  listComicLibrary,
  westernWorksFromVolumes,
  type MangaSort,
} from '@server/lib/comicDiscovery';
import { findComicMediaByComicVineIds } from '@server/lib/comicMediaMatcher';
import { MAJOR_WESTERN_PUBLISHERS } from '@server/lib/comicPublisherLanguages';
import { buildComicSearchResults } from '@server/lib/comicSearchResults';
import { withWorkMedia, type ComicWork } from '@server/lib/comicWorks';
import {
  allowedByCurrentContentPolicy,
  currentContentRestriction,
} from '@server/lib/contentRestriction';
import {
  getCachedDiscoverMovieFeed,
  getDiscoverMovieFeedCacheKey,
  getMovieFeedShelf,
  saveDiscoverMovieFeed,
  type DiscoverMovieFeedPage,
} from '@server/lib/discoverMovieFeedCache';
import {
  normalizeMusicBrainzId,
  normalizeOpenLibraryWorkId,
} from '@server/lib/externalIds';
import { getExternalRuntimeConfig } from '@server/lib/externalRuntimeConfig';
import { getHardcoverTrendingBooks } from '@server/lib/hardcoverTrending';
import { extractImageCacheUrls } from '@server/lib/imageCacheUrls';
import { enqueueImageCacheWarm } from '@server/lib/imageCacheWarmer';
import { normalizeMagazineTitle } from '@server/lib/magazineIdentity';
import { findMagazineMediaByTitles } from '@server/lib/magazineMediaMatcher';
import { getPresentationMediaServerAccessContext } from '@server/lib/mediaServerAvailability';
import { hydrateMediaSummaryRelations } from '@server/lib/mediaSummaryHydration';
import {
  loadDefaultCheckedAlbums,
  loadDefaultOwnedAlbums,
  markOwnedAlbumResults,
  type OwnedAlbumLookup,
} from '@server/lib/musicOwnedSongs';
import {
  getAvailableMusicQualities,
  getMusicQualityStatuses,
} from '@server/lib/musicQualityAvailability';
import { enrichSearchCredits } from '@server/lib/searchCredits';
import {
  BOOKSHELF_SEARCH_CACHE_TTL_MS,
  cachedSearchProvider,
} from '@server/lib/searchProviderCache';
import { learnSearchResults } from '@server/lib/searchSuggest';
import { runWithServarrServiceSnapshot } from '@server/lib/serviceAdmission';
import type { RadarrSettings } from '@server/lib/settings';
import { getSettings } from '@server/lib/settings';
import {
  clampNumber,
  getRecencyScore,
  getSeededJitter,
  rankByQualityScore,
  rankTmdbMovieResults,
  rankTmdbTvResults,
} from '@server/lib/tmdbRank';
import { isUserMediaCategoryEnabled } from '@server/lib/userMediaCategories';
import {
  UserMutationActorUnauthorizedError,
  isUserSessionCredentialVersionCurrent,
  runUserSecurityMutation,
} from '@server/lib/userSecurityMutation';
import {
  filterVideoItemsForUser,
  filterVideoResultsByMaturityPolicy,
  getUserVideoMaturityPolicy,
} from '@server/lib/videoMaturityPolicy';
import {
  filterVideoSearchResults,
  matchesVideoListFilter,
} from '@server/lib/videoSearchFilters';
import { getCombinedWatchlist } from '@server/lib/watchlist';
import { watchlistFiltersSchema } from '@server/lib/watchlistFilters';
import logger from '@server/logger';
import { mapOpenLibrarySearchDoc, type BookResult } from '@server/models/Book';
import { mapComicVineVolumeResult } from '@server/models/Comic';
import {
  mapGoogleBooksMagazine,
  mapLazyLibrarianMagazine,
} from '@server/models/Magazine';
import { mapProductionCompany } from '@server/models/Movie';
import {
  mapAlbumResult,
  mapCollectionResult,
  mapMovieResult,
  mapPersonResult,
  mapTvResult,
  type AlbumResult,
} from '@server/models/Search';
import { mapSportarrLeague } from '@server/models/Sportarr';
import { mapNetwork } from '@server/models/Tv';
import {
  getBookshelfAudiobookLibrary,
  isHardcoverBookId,
  searchBookshelfCatalogs,
  searchBookshelfNarrators,
} from '@server/utils/bookshelfCatalog';
import {
  mapWithConcurrency,
  settlePromisesWithin,
} from '@server/utils/concurrency';
import { filterEntityResponse } from '@server/utils/entityResponse';
import { getHttpErrorDetails, hasHttpStatus } from '@server/utils/httpError';
import {
  buildMusicAlbumSearchQuery,
  parseMusicSearchFilters,
} from '@server/utils/musicSearchFilters';
import { parsePositiveInt } from '@server/utils/pagination';
import { readarrServiceSupportsFormat } from '@server/utils/readarrService';
import { parsePositiveRouteId } from '@server/utils/routeId';
import {
  matchesAllSearchTerms,
  toFieldedBooleanAndQuery,
} from '@server/utils/searchTerms';
import { isCollection, isMovie, isPerson } from '@server/utils/typeHelpers';
import {
  parseOptionalAllowedString,
  parseOptionalBoundedString,
  parseOptionalLanguage,
} from '@server/utils/validation';
import type { Response } from 'express';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { sortBy } from 'lodash';
import { In } from 'typeorm';
import { z } from 'zod';
import discoverHomeRoutes from './discoverHome';

function resolveDiscoverRegion(user?: User) {
  // Preserve the previous streaming-region fallback for accounts without
  // an explicit Discover override.
  const region =
    user?.settings?.discoverRegion || user?.settings?.streamingRegion;
  return region === 'all' ? '' : region || getSettings().main.discoverRegion;
}

export const createTmdbWithRegionLanguage = (user?: User): TheMovieDb => {
  const settings = getSettings();
  const discoverRegion = resolveDiscoverRegion(user);

  const originalLanguage =
    user?.settings?.originalLanguage === 'all'
      ? ''
      : user?.settings?.originalLanguage
        ? user?.settings?.originalLanguage
        : settings.main.originalLanguage;

  return new TheMovieDb({
    discoverRegion,
    originalLanguage,
  });
};

export const createTmdbWithBlocklistSettings = (): TheMovieDb => {
  const settings = getSettings();

  return new TheMovieDb({
    discoverRegion: settings.main.blocklistRegion,
    originalLanguage: settings.main.blocklistLanguage,
  });
};

const discoverRoutes = Router();

const filterRequestVideoResults = async <T extends { id: number }>(
  tmdb: TheMovieDb,
  userId: number | undefined,
  mediaType: MediaType.MOVIE | MediaType.TV,
  results: T[],
  language?: string
): Promise<T[]> => {
  if (!userId || results.length === 0) {
    return results;
  }

  const policy = await getUserVideoMaturityPolicy(userId);
  return filterVideoResultsByMaturityPolicy(
    tmdb,
    policy,
    mediaType,
    results,
    language
  );
};
const MAX_DISCOVER_QUERY_LENGTH = 256;
const MAX_DISCOVER_FILTER_LENGTH = 512;
// Book discovery takes several genres as one pipe-separated subject
// ("fantasy|science fiction"); a book in any of them matches.
const MAX_BOOK_SUBJECTS = 8;
const splitBookSubjects = (subject: string): string[] => [
  ...new Set(
    subject
      .split('|')
      .map((part) =>
        part
          .replace(/["\\]/g, '')
          .replace(/\s+/g, ' ')
          .trim()
          .toLocaleLowerCase()
      )
      .filter(Boolean)
  ),
];
const MAGAZINE_CATALOG_LOOKUP_TIMEOUT_MS = 20_000;
export const MAX_GENRE_SLIDER_ITEMS = 50;
export const GENRE_SLIDER_CONCURRENCY = 10;
export const EXTERNAL_DISCOVER_RATE_LIMIT = {
  windowMs: 60 * 1000,
  limit: 30,
} as const;
const MAX_TMDB_KEYWORD_ID = 1_000_000_000;
const trendingMediaTypes = ['all', 'movie', 'tv'] as const;
const trendingTimeWindows = ['day', 'week'] as const;

discoverRoutes.use((req, res, next) => {
  const route = req.path;
  const category =
    route === '/movies' || route.startsWith('/movies/')
      ? 'movie'
      : route === '/tv' || route.startsWith('/tv/')
        ? 'tv'
        : route === '/music'
          ? 'music'
          : route === '/comics' || route.startsWith('/comics/')
            ? 'comic'
            : route === '/magazines'
              ? 'magazine'
              : route === '/sports'
                ? 'sports'
                : route === '/genreslider/movie'
                  ? 'movie'
                  : route === '/genreslider/tv'
                    ? 'tv'
                    : undefined;

  if (category && !isUserMediaCategoryEnabled(req.user, category)) {
    return res.status(404).json({ status: 404, message: 'Not found.' });
  }

  if (route === '/books') {
    const format = req.query.format;
    const ebookEnabled = isUserMediaCategoryEnabled(req.user, 'ebook');
    const audiobookEnabled = isUserMediaCategoryEnabled(req.user, 'audiobook');
    if (
      (format === 'audiobook' && !audiobookEnabled) ||
      (format === 'ebook' && !ebookEnabled) ||
      (format !== 'audiobook' &&
        format !== 'ebook' &&
        !ebookEnabled &&
        !audiobookEnabled)
    ) {
      return res.status(404).json({ status: 404, message: 'Not found.' });
    }
  }

  if (route === '/trending') {
    const mediaType = req.query.mediaType;
    if (
      (mediaType === 'movie' &&
        !isUserMediaCategoryEnabled(req.user, 'movie')) ||
      (mediaType === 'tv' && !isUserMediaCategoryEnabled(req.user, 'tv'))
    ) {
      return res.status(404).json({ status: 404, message: 'Not found.' });
    }
  }

  return next();
});

discoverRoutes.use('/home', discoverHomeRoutes);
// Menus ask whether comics can be shown at all. That reads a setting only, so it
// stays outside the provider budget below: the answer used to come from a full
// catalogue query that spent the budget on pages that show no comics.
discoverRoutes.get('/comics/status', (_req, res) =>
  res
    .status(200)
    .json({ comicVineConfigured: !!getSettings().main.comicVineApiKey })
);
discoverRoutes.use(
  ['/music', '/books', '/magazines', '/comics'],
  rateLimit({
    ...EXTERNAL_DISCOVER_RATE_LIMIT,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () =>
      process.env.NODE_ENV === 'test' || process.env.E2E_TESTS === 'true',
    // one budget per catalogue: the Music page's shelves no longer use up the
    // requests the Comics or Books pages need a moment later
    keyGenerator: (req) =>
      `user:${req.user?.id ?? 'anonymous'}:${req.baseUrl.split('/').pop()}`,
  })
);

const parseOptionalDiscoverString = (
  value: unknown,
  fieldName: string,
  maxLength = MAX_DISCOVER_QUERY_LENGTH
) =>
  parseOptionalBoundedString(value, {
    fieldName,
    maxLength,
  });

const isValidIsoCalendarDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
};

const matchesLocalReleaseDate = (date: string, min?: string, max?: string) => {
  if (!min && !max) return true;
  if (/^\d{4}$/.test(date)) {
    return (!min || `${date}-12-31` >= min) && (!max || `${date}-01-01` <= max);
  }
  return (
    isValidIsoCalendarDate(date) &&
    (!min || date >= min) &&
    (!max || date <= max)
  );
};

const parseOptionalDateFilter = (value: unknown, fieldName: string) => {
  const parsed = parseOptionalDiscoverString(value, fieldName, 10);
  if ('error' in parsed || parsed.value === undefined) {
    return parsed;
  }

  return isValidIsoCalendarDate(parsed.value)
    ? parsed
    : { error: `${fieldName} must be a valid YYYY-MM-DD date.` };
};

const parseTmdbKeywordFilter = (
  value: string | undefined,
  fieldName: string
): { value?: string; ids: number[] } | { error: string } => {
  if (value === undefined || value.trim() === '') {
    return { value: undefined, ids: [] };
  }

  const parts = value.split(',');
  if (parts.length > MAX_DISCOVER_KEYWORD_IDS) {
    return {
      error: `${fieldName} is limited to ${MAX_DISCOVER_KEYWORD_IDS} ids.`,
    };
  }

  const ids: number[] = [];
  const seen = new Set<number>();
  for (const part of parts) {
    const normalized = part.trim();
    if (!/^[1-9]\d*$/.test(normalized)) {
      return { error: `${fieldName} must contain positive integer ids.` };
    }

    const id = Number(normalized);
    if (!Number.isSafeInteger(id) || id > MAX_TMDB_KEYWORD_ID) {
      return { error: `${fieldName} contains an invalid id.` };
    }

    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }

  return { value: ids.join(','), ids };
};

const getErrorLogFields = (error: unknown) => ({
  ...getHttpErrorDetails(error),
  errorStack: error instanceof Error ? error.stack : undefined,
});

const getDiscoverLogQuery = (query: Record<string, unknown>) => ({
  page: query.page,
  sortBy: query.sortBy,
  format: query.format,
  search: query.search,
  query: query.query,
  genre: query.genre,
  subject: query.subject,
  releaseType: query.releaseType,
  days: query.days,
  shuffleSeed: query.shuffleSeed,
  primaryReleaseDateGte: query.primaryReleaseDateGte,
  primaryReleaseDateLte: query.primaryReleaseDateLte,
});

const parseDiscoverLanguage = (
  value: unknown,
  fallbackLanguage: string | undefined
) => {
  const parsed = parseOptionalLanguage(value);
  if ('error' in parsed) {
    return parsed;
  }

  return { value: parsed.value ?? fallbackLanguage };
};

discoverRoutes.use((_req, res, next) => {
  const json = res.json.bind(res);

  res.json = ((body: unknown) => {
    enqueueImageCacheWarm(extractImageCacheUrls(body));

    return json(body);
  }) as Response['json'];

  next();
});

const emptyDiscoverResponse = (page: number) => ({
  page,
  totalPages: 1,
  totalResults: 0,
  results: [],
});

const normalizeDiscoverTitle = (value?: string) =>
  (value ?? '')
    .toLocaleLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const getMusicBrainzIdKey = (id?: string | null): string | undefined => {
  if (typeof id !== 'string') {
    return undefined;
  }

  const normalizedId = normalizeMusicBrainzId(id);

  return normalizedId || undefined;
};

const getRelatedMusicMedia = (
  relatedMediaMap: Map<string, MediaEntity>,
  id?: string | null
): MediaEntity | undefined => {
  const idKey = getMusicBrainzIdKey(id);

  return idKey ? relatedMediaMap.get(idKey) : undefined;
};

const dedupeMusicAlbums = <T extends MbAlbumResult>(albums: T[]): T[] => {
  const seenIds = new Set<string>();
  const seenTitles = new Set<string>();

  return albums.filter((album) => {
    const idKey = getMusicBrainzIdKey(album.id);

    if (!idKey) {
      return false;
    }

    const titleKey = [
      normalizeDiscoverTitle(album.title),
      normalizeDiscoverTitle(album['artist-credit']?.[0]?.name),
      album['first-release-date']?.slice(0, 4) ?? '',
      normalizeDiscoverTitle(album['primary-type']),
    ].join('|');

    if (seenIds.has(idKey) || seenTitles.has(titleKey)) {
      return false;
    }

    seenIds.add(idKey);
    seenTitles.add(titleKey);
    return true;
  });
};

const dedupeFreshReleases = (releases: LbRelease[]): LbRelease[] => {
  const seenIds = new Set<string>();
  const seenTitles = new Set<string>();

  return releases.filter((release) => {
    const idKey = getMusicBrainzIdKey(release.release_group_mbid);

    if (!idKey) {
      return false;
    }

    const titleKey = [
      normalizeDiscoverTitle(release.release_name),
      normalizeDiscoverTitle(release.artist_credit_name),
      release.release_date?.slice(0, 4) ?? '',
      normalizeDiscoverTitle(release.release_group_primary_type),
    ].join('|');

    if (seenIds.has(idKey) || seenTitles.has(titleKey)) {
      return false;
    }

    seenIds.add(idKey);
    seenTitles.add(titleKey);
    return true;
  });
};

const dedupeBookDocs = (
  docs: OpenLibrarySearchDoc[]
): OpenLibrarySearchDoc[] => {
  const seenKeys = new Set<string>();
  const seenTitles = new Set<string>();

  return docs.filter((doc) => {
    const key = normalizeOpenLibraryWorkId(doc.key).toLocaleLowerCase();
    const titleKey = [
      normalizeDiscoverTitle(doc.title),
      normalizeDiscoverTitle(doc.author_name?.[0]),
    ].join('|');

    if (seenKeys.has(key) || seenTitles.has(titleKey)) {
      return false;
    }

    seenKeys.add(key);
    seenTitles.add(titleKey);
    return true;
  });
};

const getUnknownTotalResults = (
  page: number,
  resultCount: number,
  itemsPerPage: number
) =>
  resultCount === itemsPerPage
    ? page * itemsPerPage + itemsPerPage + 1
    : (page - 1) * itemsPerPage + resultCount;

const getProviderWindow = (
  page: number,
  itemsPerPage: number,
  windowSize = 100
) => {
  const pageOffset = (page - 1) * itemsPerPage;
  const windowOffset = Math.floor(pageOffset / windowSize) * windowSize;

  return {
    offset: windowOffset,
    limit: windowSize,
    sliceStart: pageOffset - windowOffset,
    sliceEnd: pageOffset - windowOffset + itemsPerPage,
  };
};

const getRelatedMusicMediaMap = async (
  ids: (string | null | undefined)[],
  user?: User
): Promise<Map<string, MediaEntity>> => {
  const normalizedIds = [...new Set(ids.map(getMusicBrainzIdKey))].filter(
    (id): id is string => Boolean(id)
  );

  if (!normalizedIds.length) {
    return new Map();
  }

  const relatedMedia = await getRepository(Media).find({
    where: { mbId: In(normalizedIds), mediaType: MediaType.MUSIC },
  });
  await hydrateMediaSummaryRelations(relatedMedia, user);

  return new Map(
    relatedMedia
      .filter((media) => media.mbId)
      .map((media) => [normalizeMusicBrainzId(media.mbId as string), media])
  );
};

const mapDiscoverAlbumResult = (
  album: MbAlbumResult,
  relatedMediaMap: Map<string, MediaEntity>,
  ownedAlbums?: OwnedAlbumLookup | null
) => {
  const media = getRelatedMusicMedia(relatedMediaMap, album.id);
  const services = getSettings().lidarr;
  const availableQualities = getAvailableMusicQualities(
    media,
    media?.requests ?? [],
    services
  );

  const [mapped] = markOwnedAlbumResults(
    [mapAlbumResult(album, media)],
    ownedAlbums
  );
  return {
    ...mapped,
    availableQualities,
    qualityStatuses: getMusicQualityStatuses(
      media,
      media?.requests ?? [],
      services
    ),
  };
};

const normalizeLocalAlbumType = (
  value?: string | null
): AlbumResult['primary-type'] => {
  const normalized = value?.trim().toLocaleLowerCase();

  return (
    MUSIC_PRIMARY_TYPES.find((type) => type.toLowerCase() === normalized) ??
    'Album'
  );
};

const getLocalAvailableMusic = async ({
  availability,
  page,
  itemsPerPage,
  query,
  artist,
  artistId,
  genreFilter,
  releaseTypeFilter,
  releaseDateGte,
  releaseDateLte,
  sortByValue,
  user,
}: {
  availability: 'mp3' | 'flac';
  page: number;
  itemsPerPage: number;
  query: string;
  artist?: string;
  artistId?: string;
  genreFilter: string[];
  releaseTypeFilter: string[];
  releaseDateGte?: string;
  releaseDateLte?: string;
  sortByValue: string;
  user?: User;
}) => {
  const media = await getRepository(Media).find({
    where: { mediaType: MediaType.MUSIC },
  });
  await hydrateMediaSummaryRelations(media, user);

  const metadata = media.length
    ? await getRepository(MediaSearchMetadata).find({
        where: { mediaId: In(media.map((item) => item.id)) },
      })
    : [];
  const metadataByMediaId = new Map(
    metadata.map((item) => [item.mediaId, item])
  );
  const settings = getSettings();
  const requestedQuality = availability.toLocaleUpperCase();
  const sortAscending = sortByValue.endsWith('.asc');
  const sortByBase = sortByValue.replace(/\.(?:asc|desc)$/, '');

  // Scanned metadata stores artist names and primary types. Resolve exact
  // artist and secondary type membership before local pagination.
  const secondaryTypes = releaseTypeFilter.filter(
    (type) => musicReleaseTypeField(type) === 'secondarytype'
  );
  let artistMatches: Set<string> | undefined;
  let secondaryMatches: Set<string> | undefined;
  const musicServices = [...settings.lidarr, ...settings.aurral];
  if (artistId || secondaryTypes.length) {
    const ids = media
      .filter((item) =>
        getAvailableMusicQualities(
          item,
          item.requests ?? [],
          musicServices
        ).includes(requestedQuality as 'MP3' | 'FLAC')
      )
      .map((item) => item.mbId)
      .filter(
        (id): id is string =>
          !!id && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
      );
    const batches = Array.from(
      { length: Math.ceil(ids.length / 100) },
      (_, index) => ids.slice(index * 100, index * 100 + 100)
    );
    const api = new MusicBrainz();
    const findMatchingIds = async (filter: string) => {
      const results = await mapWithConcurrency(batches, 2, (batch) =>
        api.searchAlbumWithTotal({
          query: `(${batch.map((id) => `rgid:"${id}"`).join(' OR ')}) AND ${filter}`,
          limit: 100,
          offset: 0,
        })
      );
      return new Set(
        results.flatMap(({ results }) => results.map(({ id }) => id))
      );
    };
    if (artistId)
      artistMatches = await findMatchingIds(
        buildMusicAlbumSearchQuery('', { artistId })
      );
    if (secondaryTypes.length)
      secondaryMatches = await findMatchingIds(
        buildMusicAlbumSearchQuery('', {
          artistId,
          releaseType: secondaryTypes.join(','),
        })
      );
  }

  const matches = media
    .map((item) => {
      const searchMetadata = metadataByMediaId.get(item.id);
      const availableQualities = getAvailableMusicQualities(
        item,
        item.requests ?? [],
        musicServices
      );
      const genres = (searchMetadata?.genres ?? '')
        .split(',')
        .map((genre) => genre.trim())
        .filter(Boolean);
      const releaseDate = searchMetadata?.releaseDate ?? '';
      const albumType = normalizeLocalAlbumType(searchMetadata?.albumType);

      return {
        item,
        searchMetadata,
        availableQualities,
        genres,
        releaseDate,
        albumType,
      };
    })
    .filter(
      ({
        item,
        searchMetadata,
        availableQualities,
        genres,
        releaseDate,
        albumType,
      }) =>
        Boolean(searchMetadata?.title) &&
        (!artistMatches || artistMatches.has(item.mbId ?? '')) &&
        (artistId ||
          !artist ||
          matchesAllSearchTerms([searchMetadata?.artist], artist)) &&
        availableQualities.includes(requestedQuality as 'MP3' | 'FLAC') &&
        (!query ||
          matchesAllSearchTerms(
            [searchMetadata?.title, searchMetadata?.artist, ...genres],
            query
          )) &&
        (!releaseTypeFilter.length ||
          releaseTypeFilter.some((type) =>
            musicReleaseTypeField(type) === 'secondarytype'
              ? secondaryMatches?.has(item.mbId ?? '')
              : type.toLocaleLowerCase() === albumType.toLocaleLowerCase()
          )) &&
        (!genreFilter.length ||
          genreFilter.some((filterGenre) =>
            genres.some(
              (genre) =>
                genre.toLocaleLowerCase() === filterGenre.toLocaleLowerCase()
            )
          )) &&
        (!releaseDateGte || releaseDate >= releaseDateGte) &&
        (!releaseDateLte || releaseDate <= releaseDateLte)
    )
    .sort((left, right) => {
      if (sortByBase === 'release_date') {
        const comparison = left.releaseDate.localeCompare(right.releaseDate);
        return sortAscending ? comparison : -comparison;
      }

      const leftAdded =
        left.item.mediaAddedAt?.getTime() ?? left.item.updatedAt.getTime();
      const rightAdded =
        right.item.mediaAddedAt?.getTime() ?? right.item.updatedAt.getTime();
      const comparison =
        rightAdded - leftAdded ||
        (left.searchMetadata?.title ?? '').localeCompare(
          right.searchMetadata?.title ?? ''
        );

      return sortAscending ? -comparison : comparison;
    });

  const offset = (page - 1) * itemsPerPage;
  const pagedMatches = matches.slice(offset, offset + itemsPerPage);

  return {
    page,
    totalPages: Math.max(1, Math.ceil(matches.length / itemsPerPage)),
    totalResults: matches.length,
    results: pagedMatches.map(
      ({
        item,
        searchMetadata,
        availableQualities,
        releaseDate,
        albumType,
      }) => ({
        ...mapAlbumResult(
          {
            id: item.mbId as string,
            score: 0,
            media_type: 'album',
            title: searchMetadata?.title as string,
            'primary-type': albumType,
            'first-release-date': releaseDate,
            posterPath: `https://coverartarchive.org/release-group/${encodeURIComponent(
              item.mbId as string
            )}/front-250`,
            'artist-credit': searchMetadata?.artist
              ? [
                  {
                    name: searchMetadata.artist,
                    artist: {
                      id: '',
                      name: searchMetadata.artist,
                      'sort-name': searchMetadata.artist,
                    },
                  },
                ]
              : [],
          },
          item
        ),
        availableQualities,
        qualityStatuses: getMusicQualityStatuses(
          item,
          item.requests ?? [],
          musicServices
        ),
      })
    ),
  };
};

const scoreMusicRelease = (release: LbRelease): number => {
  const listenScore = Math.log10((release.listen_count ?? 0) + 1) * 40;
  const recencyScore = getRecencyScore(release.release_date);
  const coverScore = release.caa_release_mbid ? 8 : 0;
  const typeScore =
    release.release_group_primary_type === 'Album'
      ? 8
      : release.release_group_primary_type === 'EP'
        ? 4
        : 0;

  return listenScore + recencyScore + coverScore + typeScore;
};

const scoreMusicAlbum = (album: MbAlbumResult): number => {
  const searchScore = clampNumber(album.score) * 2;
  const recencyScore = getRecencyScore(album['first-release-date']);
  const coverScore = album.posterPath ? 8 : 0;
  const typeScore =
    album['primary-type'] === 'Album'
      ? 8
      : album['primary-type'] === 'EP'
        ? 4
        : 0;

  return searchScore + recencyScore + coverScore + typeScore;
};

const scoreBookDoc = (doc: OpenLibrarySearchDoc): number => {
  const ratingScore = clampNumber(doc.ratings_average) * 12;
  const ratingCountScore = Math.log10(clampNumber(doc.ratings_count) + 1) * 18;
  const wantToReadScore =
    Math.log10(clampNumber(doc.want_to_read_count) + 1) * 12;
  const editionScore = Math.log10(clampNumber(doc.edition_count) + 1) * 10;
  const recencyScore =
    getRecencyScore(doc.first_publish_year?.toString()) * 0.5;
  const metadataScore =
    (doc.cover_i ? 8 : 0) + (doc.author_name?.length ? 4 : 0);

  return (
    ratingScore +
    ratingCountScore +
    wantToReadScore +
    editionScore +
    recencyScore +
    metadataScore
  );
};

const mapTopAlbumRelease = (releaseGroup: LbReleaseGroup): MbAlbumResult => ({
  id: releaseGroup.release_group_mbid,
  score: releaseGroup.listen_count ?? 0,
  media_type: 'album',
  title: releaseGroup.release_group_name,
  'primary-type': 'Album' as const,
  'first-release-date': '',
  'artist-credit': [
    {
      name: releaseGroup.artist_name,
      artist: {
        id: releaseGroup.artist_mbids[0],
        name: releaseGroup.artist_name,
        'sort-name': releaseGroup.artist_name,
      },
    },
  ],
  posterPath:
    getCoverArtArchiveThumbnailUrl(
      releaseGroup.caa_release_mbid,
      releaseGroup.caa_id
    ) ??
    (releaseGroup.caa_release_mbid
      ? `https://coverartarchive.org/release/${releaseGroup.caa_release_mbid}/front-250`
      : undefined),
});

const mapFreshReleaseAlbum = (release: LbRelease): MbAlbumResult => ({
  id: release.release_group_mbid,
  score: scoreMusicRelease(release),
  media_type: 'album',
  title: release.release_name,
  'primary-type':
    release.release_group_primary_type === 'Single' ||
    release.release_group_primary_type === 'EP'
      ? release.release_group_primary_type
      : 'Album',
  'first-release-date': release.release_date,
  'artist-credit': [
    {
      name: release.artist_credit_name,
      artist: {
        id: release.artist_mbids[0],
        name: release.artist_credit_name,
        'sort-name': release.artist_credit_name,
      },
    },
  ],
  posterPath:
    getCoverArtArchiveThumbnailUrl(release.caa_release_mbid, release.caa_id) ??
    (release.caa_release_mbid
      ? `https://coverartarchive.org/release/${release.caa_release_mbid}/front-250`
      : undefined),
});

const mergeMusicAlbumMetadata = (
  existingAlbum: MbAlbumResult,
  incomingAlbum: MbAlbumResult
): MbAlbumResult => {
  const primaryAlbum =
    scoreMusicAlbum(incomingAlbum) > scoreMusicAlbum(existingAlbum)
      ? incomingAlbum
      : existingAlbum;
  const fallbackAlbum =
    primaryAlbum === incomingAlbum ? existingAlbum : incomingAlbum;

  return {
    ...primaryAlbum,
    score: Math.max(
      clampNumber(existingAlbum.score),
      clampNumber(incomingAlbum.score)
    ),
    title: primaryAlbum.title || fallbackAlbum.title,
    'first-release-date':
      primaryAlbum['first-release-date'] || fallbackAlbum['first-release-date'],
    'artist-credit': primaryAlbum['artist-credit'].length
      ? primaryAlbum['artist-credit']
      : fallbackAlbum['artist-credit'],
    posterPath: primaryAlbum.posterPath ?? fallbackAlbum.posterPath,
  };
};

const getMusicArtistDiversityKey = (album: MbAlbumResult): string =>
  album['artist-credit'][0]?.artist?.id ??
  album['artist-credit'][0]?.name ??
  album.id;

const diversifyMusicAlbumsByArtist = (
  albums: MbAlbumResult[],
  limit: number,
  maxPerArtist = 2
): MbAlbumResult[] => {
  const selectedAlbums: MbAlbumResult[] = [];
  const skippedAlbums: MbAlbumResult[] = [];
  const artistCounts = new Map<string, number>();

  albums.forEach((album) => {
    const artistKey = getMusicArtistDiversityKey(album);
    const artistCount = artistCounts.get(artistKey) ?? 0;

    if (artistCount < maxPerArtist) {
      selectedAlbums.push(album);
      artistCounts.set(artistKey, artistCount + 1);
    } else {
      skippedAlbums.push(album);
    }
  });

  return [...selectedAlbums, ...skippedAlbums].slice(0, limit);
};

// Leave room for the search client's abort deadline to report the failure.
const MUSIC_DISCOVERY_BLEND_TIMEOUT_MS = 5_000;
const OPENLIBRARY_SINGLE_REQUEST_TIMEOUT_MS =
  OPENLIBRARY_SEARCH_TIMEOUT_MS + 2_000;

// ---- book rows: answer fast, keep the last good page ----
// Browse rows (Popular, Top rated, New releases) waited out Open Library's
// 30 s search deadline and then failed with a 503, leaving the books home
// blank for 20+ s. Rows now wait a few seconds at most: the last page Open
// Library gave for the same row is kept for a week and served when it is slow
// or failing (a late answer still refreshes it), and a row with nothing kept
// falls back to Open Library's precomputed trending list.
export const BOOK_ROW_TIMEOUT_MS = 8_000;
const BOOK_ROW_TRENDING_TTL_MS = 10 * 60_000;
const BOOK_ROW_LAST_GOOD_TTL_MS = 7 * 24 * 60 * 60_000;
const BOOK_ROW_LAST_GOOD_LIMIT = 300;
const lastGoodBookRows = new Map<
  string,
  { expiresAt: number; books: OpenLibrarySearchResponse }
>();

const rememberBookRow = (
  key: string,
  books: OpenLibrarySearchResponse,
  ttlMs = BOOK_ROW_LAST_GOOD_TTL_MS
) => {
  if (!books.docs.length) return;
  lastGoodBookRows.delete(key);
  lastGoodBookRows.set(key, {
    expiresAt: Date.now() + ttlMs,
    books,
  });
  while (lastGoodBookRows.size > BOOK_ROW_LAST_GOOD_LIMIT) {
    const oldest = lastGoodBookRows.keys().next().value;
    if (oldest === undefined) break;
    lastGoodBookRows.delete(oldest);
  }
};

const recallBookRow = (key: string): OpenLibrarySearchResponse | undefined => {
  const kept = lastGoodBookRows.get(key);
  if (!kept) return undefined;
  if (Date.now() > kept.expiresAt) {
    lastGoodBookRows.delete(key);
    return undefined;
  }
  return kept.books;
};

/** Test hook: forget the kept book rows. */
export const clearBookRowMemory = (): void => lastGoodBookRows.clear();

const AUDIO_TITLE_LOOKUP_TIMEOUT_MS = 750;

/**
 * Titles for audiobook rows. The audio catalogue query makes Open Library
 * return each work's audio edition, whose title carries packaging ("James
 * and the Giant Peach CD") or, when another book's recording is linked to
 * the work, that book's series ("The Rainbow (John Putnam Thatcher
 * Mysteries)"); a work without an audio edition in the viewer's language
 * kept its original title ("La neige était sale" where the ebook row shows
 * "Dirty snow"). Rows show the work's own title in the viewer's language, as
 * the ebook rows do: one batched lookup of the page's works, and the work
 * title (or a matching edition title) when that lookup is slow or fails.
 */
const audioRowTitles = async (
  openLibrary: OpenLibraryAPI,
  docs: OpenLibrarySearchDoc[],
  listedLanguages: string[],
  searchLang: string | undefined
): Promise<OpenLibrarySearchDoc[]> => {
  const fallbackTitle = (doc: OpenLibrarySearchDoc) => {
    const edition = localizedBookTitle(
      {
        title: doc.title,
        editionTitle: doc.edition_title,
        editionLanguages: doc.edition_language,
      },
      listedLanguages
    );
    // a foreign work title gives way to the viewer's-language recording
    return edition && titleLooksForeign(doc.title, listedLanguages)
      ? edition
      : doc.title;
  };
  const needsLookup = docs.filter(
    (doc) =>
      listedLanguages.length > 0 &&
      ((doc.edition_title && doc.edition_title !== doc.title) ||
        titleLooksForeign(doc.title, listedLanguages))
  );
  const localized = new Map<string, string>();
  if (needsLookup.length && searchLang) {
    const keys = needsLookup.map(
      (doc) => `/works/${normalizeOpenLibraryWorkId(doc.key)}`
    );
    const { results } = await settlePromisesWithin(
      [
        openLibrary.searchBooks({
          query: `key:(${keys.join(' OR ')})`,
          limit: keys.length,
          lang: searchLang,
        }),
      ],
      AUDIO_TITLE_LOOKUP_TIMEOUT_MS
    );
    const answer = results[0];
    if (answer?.status === 'fulfilled') {
      for (const work of answer.value.docs) {
        const title = localizedBookTitle(
          {
            title: work.title,
            editionTitle: work.edition_title,
            editionLanguages: work.edition_language,
          },
          listedLanguages
        );
        if (title) localized.set(normalizeOpenLibraryWorkId(work.key), title);
      }
    }
  }
  return docs.map((doc) => {
    const title =
      localized.get(normalizeOpenLibraryWorkId(doc.key)) ?? fallbackTitle(doc);
    return title === doc.title ? doc : { ...doc, title };
  });
};

const defaultMusicDiscoveryTags = [
  'pop',
  'rock',
  'hip hop',
  'electronic',
  'jazz',
  'folk',
  'indie',
  'soul',
];

const getDailyRotationOffset = (itemCount: number): number => {
  if (itemCount <= 0) {
    return 0;
  }

  return Math.floor(Date.now() / 86_400_000) % itemCount;
};

const rotateItems = <T>(items: T[], offset: number): T[] => [
  ...items.slice(offset),
  ...items.slice(0, offset),
];

const musicSortOptions = new Set([
  'ranked',
  'ranked.asc',
  'popular.week',
  'popular.week.asc',
  'popular.month',
  'popular.month.asc',
  'popular.year',
  'popular.year.asc',
  'listen_count.desc',
  'listen_count.asc',
  'release_date.desc',
  'release_date.asc',
]);

const bookSortOptions = new Set([
  'ranked',
  'ranked.asc',
  'newest',
  'oldest',
  'random',
  'rating',
  'rating.desc',
  'rating.asc',
  'editions',
  'editions.asc',
  'trending',
]);

const tmdbSortOptions = new Set<string>(SortOptionsIterable);

const getValidatedSort = (
  sortBy: unknown,
  allowedSortOptions: Set<string>
): string =>
  typeof sortBy === 'string' && allowedSortOptions.has(sortBy)
    ? sortBy
    : 'ranked';

const getValidatedTmdbSort = (sortBy: unknown): SortOptions =>
  (typeof sortBy === 'string' && tmdbSortOptions.has(sortBy)
    ? sortBy
    : 'popularity.desc') as SortOptions;

const optionalTmdbQueryString = (maxLength = MAX_DISCOVER_FILTER_LENGTH) =>
  z
    .union([z.string(), z.number()])
    .transform((value) => String(value).trim())
    .pipe(z.string().max(maxLength))
    .optional();
const optionalTmdbDateString = z
  .string()
  .trim()
  .refine(isValidIsoCalendarDate)
  .optional();
const optionalTmdbRatingQueryString = z
  .union([z.string(), z.number()])
  .transform((value) => String(value).trim())
  .refine((value) => {
    const score = Number(value);

    return (
      value.length <= 16 &&
      /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) &&
      Number.isFinite(score) &&
      score >= 0 &&
      score <= 10
    );
  })
  .optional();

const QueryFilterOptions = z.object({
  page: optionalTmdbQueryString(16),
  sortBy: optionalTmdbQueryString(64),
  search: optionalTmdbQueryString(),
  availability: z.enum(['hd', '4k']).optional(),
  primaryReleaseDateGte: optionalTmdbDateString,
  primaryReleaseDateLte: optionalTmdbDateString,
  firstAirDateGte: optionalTmdbDateString,
  firstAirDateLte: optionalTmdbDateString,
  studio: optionalTmdbQueryString(),
  country: optionalTmdbQueryString(16),
  genre: optionalTmdbQueryString(),
  keywords: optionalTmdbQueryString(),
  excludeKeywords: optionalTmdbQueryString(),
  excludeGenre: z.literal('true').optional(),
  includeCredits: z.literal('true').optional(),
  excludeStudio: z.literal('true').optional(),
  excludeStatus: z.literal('true').optional(),
  language: optionalTmdbQueryString(32),
  withRuntimeGte: optionalTmdbQueryString(16),
  withRuntimeLte: optionalTmdbQueryString(16),
  voteAverageGte: optionalTmdbRatingQueryString,
  voteAverageLte: optionalTmdbRatingQueryString,
  voteCountGte: optionalTmdbQueryString(16),
  voteCountLte: optionalTmdbQueryString(16),
  network: optionalTmdbQueryString(),
  watchProviders: optionalTmdbQueryString().refine(
    (value) =>
      value === undefined || /^\d{1,10}(?:[|,]\d{1,10}){0,49}$/.test(value)
  ),
  watchProviderMode: z.enum(['include', 'exclude']).optional(),
  watchRegion: optionalTmdbQueryString(16).refine(
    (value) => value === undefined || /^[A-Za-z]{2}$/.test(value)
  ),
  status: optionalTmdbQueryString(32),
  certification: optionalTmdbQueryString(32),
  certificationGte: optionalTmdbQueryString(32),
  certificationLte: optionalTmdbQueryString(32),
  certificationCountry: optionalTmdbQueryString(16),
  certificationMode: z.enum(['exact', 'range']).optional(),
  shuffleSeed: optionalTmdbQueryString(128),
});

export type FilterOptions = z.infer<typeof QueryFilterOptions>;

const getVideoFilterCompatibilityError = (
  query: FilterOptions,
  mediaType: 'movie' | 'tv'
): string | undefined => {
  const primaryDates = mediaType === 'movie' || Boolean(query.availability);
  const start = [
    primaryDates ? query.primaryReleaseDateGte : undefined,
    mediaType === 'tv' ? query.firstAirDateGte : undefined,
  ]
    .filter((date): date is string => date !== undefined)
    .sort()
    .at(-1);
  const end = [
    primaryDates ? query.primaryReleaseDateLte : undefined,
    mediaType === 'tv' ? query.firstAirDateLte : undefined,
  ]
    .filter((date): date is string => date !== undefined)
    .sort()[0];
  if (start && end && start > end) {
    return 'The start date must be on or before the end date.';
  }
  if (query.excludeGenre && !query.genre) {
    return 'Choose a genre before excluding it.';
  }
  if (query.excludeStudio) {
    if (mediaType !== 'movie') {
      return 'Studio exclusions are only available for movies.';
    }
    if (!query.studio) {
      return 'Choose a studio before excluding it.';
    }
    if (query.availability) {
      return 'Studio exclusions cannot be combined with local availability results.';
    }
  }
  if (query.availability && query.studio) {
    return 'Studio filters cannot be combined with local availability results.';
  }
  if (query.availability && query.watchProviders) {
    return 'Streaming service filters cannot be combined with local availability results.';
  }
  if (query.watchProviderMode && !query.watchProviders) {
    return 'Choose a streaming service before setting its match mode.';
  }
  if (
    query.watchProviderMode === 'exclude' &&
    query.watchProviders &&
    !query.watchRegion
  ) {
    return 'A watch region is required to exclude watch providers.';
  }
  if (query.excludeStatus) {
    if (mediaType !== 'tv') {
      return 'TV status exclusions are only available for series.';
    }
    if (!query.status || !/^[0-5]$/.test(query.status)) {
      return 'Choose one TV status before excluding it.';
    }
    if (query.availability) {
      return 'TV status exclusions cannot be combined with local availability results.';
    }
  }
  if (query.availability && query.status) {
    return 'TV status filters cannot be combined with local availability results.';
  }
  return undefined;
};

const TMDB_TV_STATUS_CODES = ['0', '1', '2', '3', '4', '5'] as const;

const getTmdbTvStatusFilter = (
  status: string | undefined,
  excludeStatus: boolean
): string | undefined =>
  !status || !excludeStatus
    ? status
    : TMDB_TV_STATUS_CODES.filter((code) => code !== status).join('|');
const MovieApiQuerySchema = QueryFilterOptions.omit({
  certificationMode: true,
}).extend({
  sortBy: z.enum(MovieSortOptionsIterable).optional().catch(undefined),
});

const TvApiQuerySchema = QueryFilterOptions.omit({
  certificationMode: true,
}).extend({
  sortBy: z.enum(TvSortOptionsIterable).optional().catch(undefined),
});
const SEEDED_DISCOVERY_SHUFFLE_WINDOW = 80;
const AVAILABLE_MEDIA_STATUSES = [
  MediaStatus.PARTIALLY_AVAILABLE,
  MediaStatus.AVAILABLE,
];

const LOCAL_MOVIE_GENRES = new Map([
  [28, 'Action'],
  [12, 'Adventure'],
  [16, 'Animation'],
  [35, 'Comedy'],
  [80, 'Crime'],
  [99, 'Documentary'],
  [18, 'Drama'],
  [10751, 'Family'],
  [14, 'Fantasy'],
  [36, 'History'],
  [27, 'Horror'],
  [10402, 'Music'],
  [9648, 'Mystery'],
  [10749, 'Romance'],
  [878, 'Science Fiction'],
  [10770, 'TV Movie'],
  [53, 'Thriller'],
  [10752, 'War'],
  [37, 'Western'],
]);
const LOCAL_TV_GENRES = new Map([
  [10759, 'Action & Adventure'],
  [16, 'Animation'],
  [35, 'Comedy'],
  [80, 'Crime'],
  [99, 'Documentary'],
  [18, 'Drama'],
  [10751, 'Family'],
  [10762, 'Kids'],
  [9648, 'Mystery'],
  [10763, 'News'],
  [10764, 'Reality'],
  [10765, 'Sci-Fi & Fantasy'],
  [10766, 'Soap'],
  [10767, 'Talk'],
  [10768, 'War & Politics'],
  [37, 'Western'],
]);

const getLocalVideoGenreIds = (
  mediaType: MediaType.MOVIE | MediaType.TV,
  genres: string[]
): number[] => {
  const normalizedGenres = new Set(genres.map(normalizeDiscoverTitle));
  const genreMap =
    mediaType === MediaType.MOVIE ? LOCAL_MOVIE_GENRES : LOCAL_TV_GENRES;

  return [...genreMap.entries()]
    .filter(([, name]) => normalizedGenres.has(normalizeDiscoverTitle(name)))
    .map(([id]) => id);
};

const parseLocalRuntime = (runtime?: string | null): number | undefined => {
  const value = runtime?.match(/\d+(?:\.\d+)?/)?.[0];
  const parsed = value ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
};

type LiveRadarrMovie = {
  movie: RadarrMovie;
  server: RadarrSettings;
};

type LiveRadarrMovieAvailability = {
  hd: Map<number, LiveRadarrMovie>;
  isHdAuthoritative: boolean;
  is4k: Map<number, LiveRadarrMovie>;
  is4kAuthoritative: boolean;
};

const getLiveRadarrMovieAvailability =
  async (): Promise<LiveRadarrMovieAvailability> => {
    const servers = getExternalRuntimeConfig().radarr.filter(
      (server) => server.syncEnabled
    );
    const hdServers = servers.filter((server) => !server.is4k);
    const servers4k = servers.filter((server) => server.is4k);
    const result: LiveRadarrMovieAvailability = {
      hd: new Map(),
      isHdAuthoritative: hdServers.length > 0,
      is4k: new Map(),
      is4kAuthoritative: servers4k.length > 0,
    };

    await Promise.all(
      servers.map(async (server) => {
        const movies = await runWithServarrServiceSnapshot(
          'radarr',
          server,
          async (current) =>
            new RadarrAPI({
              apiKey: current.apiKey,
              url: RadarrAPI.buildUrl(current, '/api/v3'),
            }).getMovies()
        );
        const destination = server.is4k ? result.is4k : result.hd;

        for (const movie of movies) {
          if (movie.hasFile && !destination.has(movie.tmdbId)) {
            destination.set(movie.tmdbId, { movie, server });
          }
        }
      })
    );

    return result;
  };

const clearStaleAvailableStatus = (
  status: MediaStatus | undefined
): MediaStatus =>
  status === MediaStatus.AVAILABLE || status === MediaStatus.PARTIALLY_AVAILABLE
    ? MediaStatus.UNKNOWN
    : (status ?? MediaStatus.UNKNOWN);

const getLiveAvailableMovieDiscoverResponse = async ({
  quality,
  page,
  query,
  user,
}: {
  quality: 'hd' | '4k';
  page: number;
  query: FilterOptions;
  user?: User;
}) => {
  // Live Arr inventory has no viewer-scoped media-server identity to verify.
  // The indexed fallback below carries native media-server IDs and can fail
  // closed for linked viewers instead of presenting global Arr status.
  if (await getPresentationMediaServerAccessContext(user)) {
    return undefined;
  }

  const availability = await getLiveRadarrMovieAvailability();
  const isRequestedQualityAuthoritative =
    quality === '4k'
      ? availability.is4kAuthoritative
      : availability.isHdAuthoritative;

  if (!isRequestedQualityAuthoritative) {
    return undefined;
  }

  const requestedMovies =
    quality === '4k' ? availability.is4k : availability.hd;
  const excludeGenre = query.excludeGenre === 'true';

  const movies = [...requestedMovies.values()]
    .map(({ movie, server }) => {
      const genreIds = getLocalVideoGenreIds(
        MediaType.MOVIE,
        movie.genres ?? []
      );
      const releaseDate = movie.year ? String(movie.year) : '';
      const runtime = movie.runtime;

      return {
        movie,
        server,
        genreIds,
        releaseDate,
        runtime,
      };
    })
    .filter(
      ({ movie, genreIds, releaseDate, runtime }) =>
        (!query.search ||
          matchesAllSearchTerms(
            [movie.title, movie.originalTitle, movie.overview],
            query.search
          )) &&
        matchesVideoListFilter(query.genre, genreIds, excludeGenre) &&
        matchesLocalReleaseDate(
          releaseDate,
          query.primaryReleaseDateGte,
          query.primaryReleaseDateLte
        ) &&
        (!query.withRuntimeGte ||
          (runtime ?? 0) >= Number(query.withRuntimeGte)) &&
        (!query.withRuntimeLte ||
          (runtime ?? Number.POSITIVE_INFINITY) <= Number(query.withRuntimeLte))
    )
    .sort((left, right) => {
      const sortOption = getValidatedTmdbSort(query.sortBy);
      const ascending = sortOption.endsWith('.asc');
      const direction = ascending ? 1 : -1;

      if (
        sortOption.startsWith('release_date') ||
        sortOption.startsWith('primary_release_date')
      ) {
        return left.releaseDate.localeCompare(right.releaseDate) * direction;
      }
      if (sortOption.startsWith('original_title')) {
        return (
          (left.movie.originalTitle || left.movie.title).localeCompare(
            right.movie.originalTitle || right.movie.title
          ) * direction
        );
      }
      if (sortOption.startsWith('vote_average')) {
        return (
          ((left.movie.ratings?.value ?? 0) -
            (right.movie.ratings?.value ?? 0)) *
          direction
        );
      }

      return left.movie.title.localeCompare(right.movie.title);
    });

  const itemsPerPage = 20;
  const pageStart = (page - 1) * itemsPerPage;
  const pageItems = movies.slice(pageStart, pageStart + itemsPerPage);
  const pageTmdbIds = pageItems.map(({ movie }) => movie.tmdbId);
  const persistedMedia = pageTmdbIds.length
    ? await getRepository(Media).find({
        where: { mediaType: MediaType.MOVIE, tmdbId: In(pageTmdbIds) },
      })
    : [];
  await hydrateMediaSummaryRelations(persistedMedia, user);
  const mediaByTmdbId = new Map(
    persistedMedia.map((media) => [media.tmdbId, media])
  );

  return {
    page,
    totalPages: Math.max(1, Math.ceil(movies.length / itemsPerPage)),
    totalResults: movies.length,
    results: pageItems.map(({ movie, server, genreIds, releaseDate }) => {
      const persisted = mediaByTmdbId.get(movie.tmdbId);
      const hdMovie = availability.hd.get(movie.tmdbId);
      const movie4k = availability.is4k.get(movie.tmdbId);
      const media = new Media({
        ...persisted,
        mediaType: MediaType.MOVIE,
        tmdbId: movie.tmdbId,
        status: availability.isHdAuthoritative
          ? hdMovie
            ? MediaStatus.AVAILABLE
            : clearStaleAvailableStatus(persisted?.status)
          : (persisted?.status ?? MediaStatus.UNKNOWN),
        status4k: availability.is4kAuthoritative
          ? movie4k
            ? MediaStatus.AVAILABLE
            : clearStaleAvailableStatus(persisted?.status4k)
          : (persisted?.status4k ?? MediaStatus.UNKNOWN),
        serviceId: hdMovie?.server.id ?? persisted?.serviceId,
        externalServiceId: hdMovie?.movie.id ?? persisted?.externalServiceId,
        serviceId4k: movie4k?.server.id ?? persisted?.serviceId4k,
        externalServiceId4k:
          movie4k?.movie.id ?? persisted?.externalServiceId4k,
      });

      return mapMovieResult(
        {
          id: movie.tmdbId,
          media_type: 'movie',
          title: movie.title,
          original_title: movie.originalTitle || movie.title,
          release_date: releaseDate,
          adult: false,
          video: false,
          popularity: 0,
          poster_path: `/api/v1/movie/${movie.tmdbId}/cover?serviceId=${server.id}&externalServiceId=${movie.id}&is4k=${server.is4k}`,
          backdrop_path: undefined,
          vote_count: movie.ratings?.votes ?? 0,
          vote_average: movie.ratings?.value ?? 0,
          genre_ids: genreIds,
          overview: movie.overview ?? '',
          original_language: '',
        },
        media
      );
    }),
  };
};

const getLocalAvailableVideoDiscoverResponse = async ({
  mediaType,
  quality,
  page,
  query,
  user,
}: {
  mediaType: MediaType.MOVIE | MediaType.TV;
  quality: 'hd' | '4k';
  page: number;
  query: FilterOptions;
  user?: User;
}) => {
  if (mediaType === MediaType.MOVIE) {
    try {
      const liveResponse = await getLiveAvailableMovieDiscoverResponse({
        quality,
        page,
        query,
        user,
      });
      if (liveResponse) {
        return liveResponse;
      }
    } catch (e) {
      logger.warn(
        'Unable to retrieve live Radarr availability; using indexed movie availability',
        {
          label: 'API',
          quality,
          errorMessage: e.message,
        }
      );
    }
  }

  const statusField = quality === '4k' ? 'status4k' : 'status';
  const mediaItems = await getRepository(Media)
    .createQueryBuilder('media')
    .where('media.mediaType = :mediaType', { mediaType })
    .andWhere(`media.${statusField} IN (:...availableStatuses)`, {
      availableStatuses: AVAILABLE_MEDIA_STATUSES,
    })
    .orderBy('media.updatedAt', 'DESC')
    .getMany();

  const metadata = mediaItems.length
    ? await getRepository(MediaSearchMetadata).find({
        where: { mediaId: In(mediaItems.map((item) => item.id)) },
      })
    : [];
  const metadataByMediaId = new Map(
    metadata.map((item) => [item.mediaId, item])
  );
  const excludeGenre = query.excludeGenre === 'true';

  const localItems = mediaItems
    .map((media) => {
      const itemMetadata = metadataByMediaId.get(media.id);
      const title =
        itemMetadata?.title ??
        media.externalServiceSlug?.replace(/[-_]+/g, ' ') ??
        `${mediaType === MediaType.MOVIE ? 'Movie' : 'Series'} ${media.tmdbId}`;
      const genres = (itemMetadata?.genres ?? '')
        .split(',')
        .map((genre) => genre.trim())
        .filter(Boolean);
      const genreIds = getLocalVideoGenreIds(mediaType, genres);
      const releaseDate = itemMetadata?.releaseDate ?? '';
      const runtime = parseLocalRuntime(itemMetadata?.runtime);

      return {
        media,
        metadata: itemMetadata,
        title,
        genreIds,
        releaseDate,
        runtime,
      };
    })
    .filter(
      ({ metadata, title, genreIds, releaseDate, runtime }) =>
        (!query.search ||
          matchesAllSearchTerms(
            [title, metadata?.alternateTitle, metadata?.searchText],
            query.search
          )) &&
        matchesVideoListFilter(query.genre, genreIds, excludeGenre) &&
        matchesLocalReleaseDate(
          releaseDate,
          query.primaryReleaseDateGte,
          query.primaryReleaseDateLte
        ) &&
        matchesLocalReleaseDate(
          releaseDate,
          query.firstAirDateGte,
          query.firstAirDateLte
        ) &&
        (!query.withRuntimeGte ||
          (runtime ?? 0) >= Number(query.withRuntimeGte)) &&
        (!query.withRuntimeLte ||
          (runtime ?? Number.POSITIVE_INFINITY) <= Number(query.withRuntimeLte))
    )
    .sort((left, right) => {
      const sortOption = getValidatedTmdbSort(query.sortBy);
      const ascending = sortOption.endsWith('.asc');
      const direction = ascending ? 1 : -1;

      if (
        sortOption.startsWith('release_date') ||
        sortOption.startsWith('primary_release_date') ||
        sortOption.startsWith('first_air_date')
      ) {
        return left.releaseDate.localeCompare(right.releaseDate) * direction;
      }
      if (
        sortOption.startsWith('original_title') ||
        sortOption.startsWith('original_name')
      ) {
        return (
          (left.metadata?.alternateTitle ?? left.title).localeCompare(
            right.metadata?.alternateTitle ?? right.title
          ) * direction
        );
      }

      return right.media.updatedAt.getTime() - left.media.updatedAt.getTime();
    });

  const itemsPerPage = 20;
  const pageStart = (page - 1) * itemsPerPage;
  const pageItems = localItems.slice(pageStart, pageStart + itemsPerPage);
  const pageMedia = pageItems.map(({ media }) => media);
  await hydrateMediaSummaryRelations(pageMedia, user, {
    preferredAvailabilityFormat: quality === '4k' ? '4k' : 'standard',
  });
  const viewerAccessContext =
    await getPresentationMediaServerAccessContext(user);
  const visiblePageItems = viewerAccessContext
    ? pageItems.filter(({ media }) =>
        AVAILABLE_MEDIA_STATUSES.includes(media[statusField])
      )
    : pageItems;

  return {
    page,
    totalPages: Math.max(1, Math.ceil(localItems.length / itemsPerPage)),
    totalResults: localItems.length,
    results: visiblePageItems.map(
      ({ media, metadata: itemMetadata, title, genreIds, releaseDate }) => {
        const common = {
          id: media.tmdbId,
          popularity: 0,
          poster_path: `/api/v1/${
            mediaType === MediaType.MOVIE ? 'movie' : 'tv'
          }/${media.tmdbId}/cover?mediaId=${media.id}&is4k=${quality === '4k'}`,
          backdrop_path: undefined,
          vote_count: 0,
          vote_average: 0,
          genre_ids: genreIds,
          overview: '',
          original_language: '',
        };

        return mediaType === MediaType.MOVIE
          ? mapMovieResult(
              {
                ...common,
                media_type: 'movie',
                title,
                original_title: itemMetadata?.alternateTitle ?? title,
                release_date: releaseDate,
                adult: false,
                video: false,
              },
              media
            )
          : mapTvResult(
              {
                ...common,
                media_type: 'tv',
                name: title,
                original_name: itemMetadata?.alternateTitle ?? title,
                origin_country: [],
                first_air_date: releaseDate,
              },
              media
            );
      }
    ),
  };
};

const shuffleRankedWindow = <T>(
  rankedResults: T[],
  seed?: string,
  windowSize = SEEDED_DISCOVERY_SHUFFLE_WINDOW
): T[] => {
  if (!seed) {
    return rankedResults;
  }

  const windowedResults = rankedResults
    .slice(0, windowSize)
    .map((result, index) => ({
      result,
      rank: getSeededJitter(seed, index),
    }))
    .sort((a, b) => b.rank - a.rank)
    .map(({ result }) => result);

  return [...windowedResults, ...rankedResults.slice(windowSize)];
};

const findMatchingVideoKeywordIds = async (
  tmdb: TheMovieDb,
  search: string
): Promise<string | undefined> => {
  try {
    const response = await tmdb.searchKeyword({ query: search });
    const ids = response.results
      .filter((keyword) => matchesAllSearchTerms([keyword.name], search))
      .slice(0, MAX_DISCOVER_KEYWORD_IDS)
      .map((keyword) => keyword.id);
    return ids.length ? ids.join('|') : undefined;
  } catch (error) {
    logger.debug('Unable to include TMDB keywords in discovery search', {
      label: 'API',
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    return undefined;
  }
};

const MAX_VIDEO_DISCOVERY_PAGE = 500;

discoverRoutes.get('/movies', async (req, res, next) => {
  const tmdb = createTmdbWithRegionLanguage(req.user);

  try {
    const parsedQuery = MovieApiQuerySchema.safeParse({ ...req.query });
    if (!parsedQuery.success) {
      return res.status(400).json({
        status: 400,
        message: 'Invalid discovery query parameters.',
      });
    }
    const query = parsedQuery.data;
    const filterError = getVideoFilterCompatibilityError(query, 'movie');
    if (filterError) {
      return res.status(400).json({ status: 400, message: filterError });
    }
    const parsedKeywords = parseTmdbKeywordFilter(query.keywords, 'Keywords');
    const parsedExcludeKeywords = parseTmdbKeywordFilter(
      query.excludeKeywords,
      'Excluded keywords'
    );
    const parsedShuffleSeed = parseOptionalDiscoverString(
      query.shuffleSeed,
      'Shuffle seed',
      128
    );
    if ('error' in parsedShuffleSeed) {
      return res
        .status(400)
        .json({ status: 400, message: parsedShuffleSeed.error });
    }
    if ('error' in parsedKeywords) {
      return res
        .status(400)
        .json({ status: 400, message: parsedKeywords.error });
    }
    if ('error' in parsedExcludeKeywords) {
      return res
        .status(400)
        .json({ status: 400, message: parsedExcludeKeywords.error });
    }
    const keywords = parsedKeywords.value;
    const excludeKeywords = parsedExcludeKeywords.value;

    const page = parsePositiveInt(query.page, 1, MAX_VIDEO_DISCOVERY_PAGE);
    if (query.availability) {
      const localResults = await getLocalAvailableVideoDiscoverResponse({
        mediaType: MediaType.MOVIE,
        quality: query.availability,
        page,
        query,
        user: req.user,
      });
      localResults.results = await filterRequestVideoResults(
        tmdb,
        req.user?.id,
        MediaType.MOVIE,
        localResults.results,
        req.metadataLocale
      );
      if (query.includeCredits)
        localResults.results = await enrichSearchCredits(
          tmdb,
          localResults.results,
          'movie',
          req.metadataLocale
        );
      return res.status(200).json(localResults);
    }
    const feedShelf = getMovieFeedShelf(query);
    const settings = getSettings();
    const userOriginalLanguage = req.user?.settings?.originalLanguage;
    const feedCacheKey =
      feedShelf && page <= 5 && !currentContentRestriction()
        ? getDiscoverMovieFeedCacheKey({
            shelf: feedShelf,
            page,
            language: req.metadataLocale ?? query.language ?? '',
            region: resolveDiscoverRegion(req.user),
            originalLanguage:
              query.language === 'all'
                ? ''
                : query.language ||
                  (userOriginalLanguage === 'all'
                    ? ''
                    : userOriginalLanguage || settings.main.originalLanguage),
            includeAdult: settings.main.includeAdult === true,
          })
        : undefined;
    const savedFeed = feedCacheKey
      ? await getCachedDiscoverMovieFeed(feedCacheKey)
      : undefined;

    let rankedResults: TmdbMovieResult[];
    let totalPages: number;
    let totalResults: number;
    let responsePage: number;
    let keywordData: TmdbKeyword[] = [];
    let stale = false;

    if (feedCacheKey) {
      let feed: DiscoverMovieFeedPage | undefined;
      try {
        const data = await tmdb.getDiscoverMovies({
          page,
          sortBy: query.sortBy,
          language: req.metadataLocale ?? query.language,
          originalLanguage: query.language,
          primaryReleaseDateGte: query.primaryReleaseDateGte
            ? new Date(query.primaryReleaseDateGte).toISOString().split('T')[0]
            : undefined,
        });
        const filteredResults = await filterVideoSearchResults(
          tmdb,
          'movie',
          data.results,
          query,
          req.metadataLocale
        );
        feed = {
          page: data.page,
          totalPages: Math.min(data.total_pages, MAX_VIDEO_DISCOVERY_PAGE),
          totalResults: data.total_results,
          results: filteredResults,
        };
        if (feed.results.length > 0) {
          await saveDiscoverMovieFeed(feedCacheKey, feed);
        }
      } catch (error) {
        if (!savedFeed) throw error;
        feed = savedFeed.page;
        stale = true;
        logger.debug('TMDB movie discovery is unavailable; using saved feed', {
          label: 'Discover Cache',
          shelf: feedShelf,
          errorMessage: error instanceof Error ? error.message : String(error),
        });
      }

      const results =
        stale && feedShelf === 'upcoming'
          ? feed.results.filter(
              (result) =>
                result.release_date &&
                result.release_date >= query.primaryReleaseDateGte!
            )
          : feed.results;
      rankedResults = shuffleRankedWindow(
        rankTmdbMovieResults(results, parsedShuffleSeed.value),
        parsedShuffleSeed.value
      );
      responsePage = feed.page;
      totalPages = feed.totalPages;
      totalResults =
        stale && feedShelf === 'upcoming' ? results.length : feed.totalResults;
    } else {
      const matchingKeywordIdsPromise = query.search
        ? findMatchingVideoKeywordIds(tmdb, query.search)
        : Promise.resolve(undefined);
      const data = query.search
        ? await tmdb.searchMovies({
            query: query.search,
            page,
            language: req.metadataLocale ?? query.language,
          })
        : await tmdb.getDiscoverMovies({
            page,
            sortBy: query.sortBy,
            language: req.metadataLocale ?? query.language,
            originalLanguage: query.language,
            genre: query.genre,
            excludeGenre: query.excludeGenre === 'true',
            studio: query.studio,
            excludeStudio: query.excludeStudio === 'true',
            country: query.country,
            primaryReleaseDateLte: query.primaryReleaseDateLte
              ? new Date(query.primaryReleaseDateLte)
                  .toISOString()
                  .split('T')[0]
              : undefined,
            primaryReleaseDateGte: query.primaryReleaseDateGte
              ? new Date(query.primaryReleaseDateGte)
                  .toISOString()
                  .split('T')[0]
              : undefined,
            keywords,
            excludeKeywords,
            withRuntimeGte: query.withRuntimeGte,
            withRuntimeLte: query.withRuntimeLte,
            voteAverageGte: query.voteAverageGte,
            voteAverageLte: query.voteAverageLte,
            voteCountGte: query.voteCountGte,
            voteCountLte: query.voteCountLte,
            watchProviders:
              query.watchProviderMode === 'exclude'
                ? undefined
                : query.watchProviders,
            withoutWatchProviders:
              query.watchProviderMode === 'exclude'
                ? query.watchProviders
                : undefined,
            watchRegion: query.watchRegion,
            certification: query.certification,
            certificationGte: query.certificationGte,
            certificationLte: query.certificationLte,
            certificationCountry: query.certificationCountry,
          });
      const matchingKeywordIds = await matchingKeywordIdsPromise;
      const taggedData = matchingKeywordIds
        ? await tmdb.getDiscoverMovies({
            page,
            language: req.metadataLocale ?? query.language,
            keywords: matchingKeywordIds,
          })
        : undefined;
      const taggedIds = new Set(taggedData?.results.map((result) => result.id));
      const combinedResults = [...data.results, ...(taggedData?.results ?? [])];
      data.results = await filterVideoSearchResults(
        tmdb,
        'movie',
        combinedResults.filter(
          (result, index) =>
            combinedResults.findIndex(
              (candidate) => candidate.id === result.id
            ) === index
        ),
        query,
        req.metadataLocale
      );
      const providerResults =
        query.search || query.sortBy
          ? data.results
          : shuffleRankedWindow(
              rankTmdbMovieResults(data.results, parsedShuffleSeed.value),
              parsedShuffleSeed.value
            );
      rankedResults = query.search
        ? providerResults.filter(
            (result) =>
              taggedIds.has(result.id) ||
              matchesAllSearchTerms(
                [result.title, result.original_title],
                query.search ?? ''
              )
          )
        : providerResults;
      responsePage = data.page;
      totalPages = Math.max(data.total_pages, taggedData?.total_pages ?? 0);
      totalResults = data.total_results + (taggedData?.total_results ?? 0);

      if (keywords) {
        const keywordResults = await Promise.all(
          parsedKeywords.ids.map(async (keywordId) => {
            return await tmdb.getKeywordDetails({ keywordId });
          })
        );

        keywordData = keywordResults.filter(
          (keyword): keyword is TmdbKeyword => keyword !== null
        );
      }
    }

    rankedResults = await filterRequestVideoResults(
      tmdb,
      req.user?.id,
      MediaType.MOVIE,
      rankedResults,
      req.metadataLocale
    );

    const media = await Media.getRelatedMedia(
      req.user,
      rankedResults.map((result) => ({
        tmdbId: result.id,
        mediaType: MediaType.MOVIE,
      })),
      { includeActiveRequest: true }
    );

    const results = rankedResults.map((result) =>
      mapMovieResult(
        result,
        media.find(
          (req) => req.tmdbId === result.id && req.mediaType === MediaType.MOVIE
        )
      )
    );

    return res.status(200).json({
      page: responsePage,
      totalPages: Math.min(totalPages, MAX_VIDEO_DISCOVERY_PAGE),
      totalResults,
      stale,
      keywords: keywordData,
      results: query.includeCredits
        ? await enrichSearchCredits(tmdb, results, 'movie', req.metadataLocale)
        : results,
    });
  } catch (e) {
    logger.debug('Something went wrong retrieving movie discovery results', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message:
        'Unable to retrieve movie discovery results from TMDB. Check your TMDB connection and try again.',
      cause: e,
    });
  }
});

discoverRoutes.get<{ language: string }>(
  '/movies/language/:language',
  async (req, res, next) => {
    const tmdb = createTmdbWithRegionLanguage(req.user);

    try {
      const parsedLanguage = parseDiscoverLanguage(
        req.query.language,
        req.metadataLocale
      );
      if ('error' in parsedLanguage) {
        return next({ status: 400, message: parsedLanguage.error });
      }
      const languages = await tmdb.getLanguages();

      const language = languages.find(
        (lang) => lang.iso_639_1 === req.params.language
      );

      if (!language) {
        return next({ status: 404, message: 'Language not found.' });
      }

      const data = await tmdb.getDiscoverMovies({
        page: parsePositiveInt(req.query.page, 1, MAX_VIDEO_DISCOVERY_PAGE),
        language: parsedLanguage.value,
        originalLanguage: req.params.language,
      });
      let rankedResults = rankTmdbMovieResults(data.results);
      rankedResults = await filterRequestVideoResults(
        tmdb,
        req.user?.id,
        MediaType.MOVIE,
        rankedResults,
        parsedLanguage.value
      );

      const media = await Media.getRelatedMedia(
        req.user,
        rankedResults.map((result) => ({
          tmdbId: result.id,
          mediaType: MediaType.MOVIE,
        })),
        { includeActiveRequest: true }
      );

      return res.status(200).json({
        page: data.page,
        totalPages: Math.min(data.total_pages, MAX_VIDEO_DISCOVERY_PAGE),
        totalResults: data.total_results,
        language,
        results: rankedResults.map((result) =>
          mapMovieResult(
            result,
            media.find(
              (req) =>
                req.tmdbId === result.id && req.mediaType === MediaType.MOVIE
            )
          )
        ),
      });
    } catch (e) {
      logger.debug('Something went wrong retrieving movies by language', {
        label: 'API',
        errorMessage: e.message,
        language: req.params.language,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve movies by language.',
      });
    }
  }
);

discoverRoutes.get<{ genreId: string }>(
  '/movies/genre/:genreId',
  async (req, res, next) => {
    const tmdb = createTmdbWithRegionLanguage(req.user);
    const genreId = parsePositiveRouteId(req.params.genreId);
    if (!genreId) {
      return next({ status: 404, message: 'Genre not found.' });
    }

    try {
      const parsedLanguage = parseDiscoverLanguage(
        req.query.language,
        req.metadataLocale
      );
      if ('error' in parsedLanguage) {
        return next({ status: 400, message: parsedLanguage.error });
      }
      const genres = await tmdb.getMovieGenres({
        language: parsedLanguage.value,
      });

      const genre = genres.find((genre) => genre.id === genreId);

      if (!genre) {
        return next({ status: 404, message: 'Genre not found.' });
      }

      const data = await tmdb.getDiscoverMovies({
        page: parsePositiveInt(req.query.page, 1, MAX_VIDEO_DISCOVERY_PAGE),
        language: parsedLanguage.value,
        genre: genreId.toString(),
      });
      let rankedResults = rankTmdbMovieResults(data.results);
      rankedResults = await filterRequestVideoResults(
        tmdb,
        req.user?.id,
        MediaType.MOVIE,
        rankedResults,
        parsedLanguage.value
      );

      const media = await Media.getRelatedMedia(
        req.user,
        rankedResults.map((result) => ({
          tmdbId: result.id,
          mediaType: MediaType.MOVIE,
        })),
        { includeActiveRequest: true }
      );

      return res.status(200).json({
        page: data.page,
        totalPages: Math.min(data.total_pages, MAX_VIDEO_DISCOVERY_PAGE),
        totalResults: data.total_results,
        genre,
        results: rankedResults.map((result) =>
          mapMovieResult(
            result,
            media.find(
              (req) =>
                req.tmdbId === result.id && req.mediaType === MediaType.MOVIE
            )
          )
        ),
      });
    } catch (e) {
      logger.debug('Something went wrong retrieving movies by genre', {
        label: 'API',
        errorMessage: e.message,
        genreId,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve movies by genre.',
      });
    }
  }
);

discoverRoutes.get<{ studioId: string }>(
  '/movies/studio/:studioId',
  async (req, res, next) => {
    const tmdb = new TheMovieDb();
    const studioId = parsePositiveRouteId(req.params.studioId);
    if (!studioId) {
      return next({ status: 404, message: 'Studio not found.' });
    }

    try {
      const parsedLanguage = parseDiscoverLanguage(
        req.query.language,
        req.metadataLocale
      );
      if ('error' in parsedLanguage) {
        return next({ status: 400, message: parsedLanguage.error });
      }
      const studio = await tmdb.getStudio(studioId);

      const data = await tmdb.getDiscoverMovies({
        page: parsePositiveInt(req.query.page, 1, MAX_VIDEO_DISCOVERY_PAGE),
        language: parsedLanguage.value,
        studio: studioId.toString(),
      });
      let rankedResults = rankTmdbMovieResults(data.results);
      rankedResults = await filterRequestVideoResults(
        tmdb,
        req.user?.id,
        MediaType.MOVIE,
        rankedResults,
        parsedLanguage.value
      );

      const media = await Media.getRelatedMedia(
        req.user,
        rankedResults.map((result) => ({
          tmdbId: result.id,
          mediaType: MediaType.MOVIE,
        })),
        { includeActiveRequest: true }
      );

      return res.status(200).json({
        page: data.page,
        totalPages: Math.min(data.total_pages, MAX_VIDEO_DISCOVERY_PAGE),
        totalResults: data.total_results,
        studio: mapProductionCompany(studio),
        results: rankedResults.map((result) =>
          mapMovieResult(
            result,
            media.find(
              (med) =>
                med.tmdbId === result.id && med.mediaType === MediaType.MOVIE
            )
          )
        ),
      });
    } catch (e) {
      logger.debug('Something went wrong retrieving movies by studio', {
        label: 'API',
        errorMessage: e.message,
        studioId,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve movies by studio.',
      });
    }
  }
);

discoverRoutes.get('/movies/upcoming', async (req, res, next) => {
  const tmdb = createTmdbWithRegionLanguage(req.user);

  const now = new Date();
  const offset = now.getTimezoneOffset();
  const date = new Date(now.getTime() - offset * 60 * 1000)
    .toISOString()
    .split('T')[0];

  try {
    const parsedLanguage = parseDiscoverLanguage(
      req.query.language,
      req.metadataLocale
    );
    if ('error' in parsedLanguage) {
      return res
        .status(400)
        .json({ status: 400, message: parsedLanguage.error });
    }
    const data = await tmdb.getDiscoverMovies({
      page: parsePositiveInt(req.query.page, 1, MAX_VIDEO_DISCOVERY_PAGE),
      language: parsedLanguage.value,
      primaryReleaseDateGte: date,
    });
    const maturityFilteredResults = await filterRequestVideoResults(
      tmdb,
      req.user?.id,
      MediaType.MOVIE,
      data.results,
      parsedLanguage.value
    );

    const media = await Media.getRelatedMedia(
      req.user,
      maturityFilteredResults.map((result) => ({
        tmdbId: result.id,
        mediaType: MediaType.MOVIE,
      })),
      { includeActiveRequest: true }
    );

    return res.status(200).json({
      page: data.page,
      totalPages: Math.min(data.total_pages, MAX_VIDEO_DISCOVERY_PAGE),
      totalResults: data.total_results,
      results: maturityFilteredResults.map((result) =>
        mapMovieResult(
          result,
          media.find(
            (med) =>
              med.tmdbId === result.id && med.mediaType === MediaType.MOVIE
          )
        )
      ),
    });
  } catch (e) {
    logger.debug('Something went wrong retrieving upcoming movies', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve upcoming movies.',
    });
  }
});

discoverRoutes.get('/tv', async (req, res, next) => {
  const tmdb = createTmdbWithRegionLanguage(req.user);

  try {
    const parsedQuery = TvApiQuerySchema.safeParse({ ...req.query });
    if (!parsedQuery.success) {
      return res.status(400).json({
        status: 400,
        message: 'Invalid discovery query parameters.',
      });
    }
    const query = parsedQuery.data;
    const filterError = getVideoFilterCompatibilityError(query, 'tv');
    if (filterError) {
      return res.status(400).json({ status: 400, message: filterError });
    }
    const parsedKeywords = parseTmdbKeywordFilter(query.keywords, 'Keywords');
    const parsedExcludeKeywords = parseTmdbKeywordFilter(
      query.excludeKeywords,
      'Excluded keywords'
    );
    const parsedShuffleSeed = parseOptionalDiscoverString(
      query.shuffleSeed,
      'Shuffle seed',
      128
    );
    const network =
      query.network === undefined
        ? undefined
        : parsePositiveRouteId(query.network);

    if ('error' in parsedShuffleSeed) {
      return res
        .status(400)
        .json({ status: 400, message: parsedShuffleSeed.error });
    }
    if ('error' in parsedKeywords) {
      return res
        .status(400)
        .json({ status: 400, message: parsedKeywords.error });
    }
    if ('error' in parsedExcludeKeywords) {
      return res
        .status(400)
        .json({ status: 400, message: parsedExcludeKeywords.error });
    }
    if (query.network !== undefined && network === undefined) {
      return res.status(400).json({
        status: 400,
        message: 'Network must be a positive decimal identifier.',
      });
    }

    const keywords = parsedKeywords.value;
    const excludeKeywords = parsedExcludeKeywords.value;

    const page = parsePositiveInt(query.page, 1, MAX_VIDEO_DISCOVERY_PAGE);
    if (query.availability) {
      const localResults = await getLocalAvailableVideoDiscoverResponse({
        mediaType: MediaType.TV,
        quality: query.availability,
        page,
        query,
        user: req.user,
      });
      localResults.results = await filterRequestVideoResults(
        tmdb,
        req.user?.id,
        MediaType.TV,
        localResults.results,
        req.metadataLocale
      );
      if (query.includeCredits)
        localResults.results = await enrichSearchCredits(
          tmdb,
          localResults.results,
          'tv',
          req.metadataLocale
        );
      return res.status(200).json(localResults);
    }
    const matchingKeywordIdsPromise = query.search
      ? findMatchingVideoKeywordIds(tmdb, query.search)
      : Promise.resolve(undefined);
    const data = query.search
      ? await tmdb.searchTvShows({
          query: query.search,
          page,
          language: req.metadataLocale ?? query.language,
        })
      : await tmdb.getDiscoverTv({
          page,
          sortBy: query.sortBy,
          language: req.metadataLocale ?? query.language,
          genre: query.genre,
          excludeGenre: query.excludeGenre === 'true',
          network,
          country: query.country,
          firstAirDateLte: query.firstAirDateLte
            ? new Date(query.firstAirDateLte).toISOString().split('T')[0]
            : undefined,
          firstAirDateGte: query.firstAirDateGte
            ? new Date(query.firstAirDateGte).toISOString().split('T')[0]
            : undefined,
          originalLanguage: query.language,
          keywords,
          excludeKeywords,
          withRuntimeGte: query.withRuntimeGte,
          withRuntimeLte: query.withRuntimeLte,
          voteAverageGte: query.voteAverageGte,
          voteAverageLte: query.voteAverageLte,
          voteCountGte: query.voteCountGte,
          voteCountLte: query.voteCountLte,
          watchProviders:
            query.watchProviderMode === 'exclude'
              ? undefined
              : query.watchProviders,
          withoutWatchProviders:
            query.watchProviderMode === 'exclude'
              ? query.watchProviders
              : undefined,
          watchRegion: query.watchRegion,
          withStatus: getTmdbTvStatusFilter(
            query.status,
            query.excludeStatus === 'true'
          ),
          certification: query.certification,
          certificationGte: query.certificationGte,
          certificationLte: query.certificationLte,
          certificationCountry: query.certificationCountry,
        });
    const matchingKeywordIds = await matchingKeywordIdsPromise;
    const taggedData = matchingKeywordIds
      ? await tmdb.getDiscoverTv({
          page,
          language: req.metadataLocale ?? query.language,
          keywords: matchingKeywordIds,
        })
      : undefined;
    const taggedIds = new Set(taggedData?.results.map((result) => result.id));
    const combinedResults = [...data.results, ...(taggedData?.results ?? [])];
    data.results = await filterVideoSearchResults(
      tmdb,
      'tv',
      combinedResults.filter(
        (result, index) =>
          combinedResults.findIndex(
            (candidate) => candidate.id === result.id
          ) === index
      ),
      query,
      req.metadataLocale
    );
    const providerResults =
      query.search || query.sortBy
        ? data.results
        : shuffleRankedWindow(
            rankTmdbTvResults(data.results, parsedShuffleSeed.value),
            parsedShuffleSeed.value
          );
    const rankedResults = query.search
      ? providerResults.filter(
          (result) =>
            taggedIds.has(result.id) ||
            matchesAllSearchTerms(
              [result.name, result.original_name],
              query.search ?? ''
            )
        )
      : providerResults;

    const maturityFilteredResults = await filterRequestVideoResults(
      tmdb,
      req.user?.id,
      MediaType.TV,
      rankedResults,
      req.metadataLocale
    );

    const media = await Media.getRelatedMedia(
      req.user,
      maturityFilteredResults.map((result) => ({
        tmdbId: result.id,
        mediaType: MediaType.TV,
      })),
      { includeActiveRequest: true }
    );

    let keywordData: TmdbKeyword[] = [];
    if (keywords) {
      const keywordResults = await Promise.all(
        parsedKeywords.ids.map(async (keywordId) => {
          return await tmdb.getKeywordDetails({ keywordId });
        })
      );

      keywordData = keywordResults.filter(
        (keyword): keyword is TmdbKeyword => keyword !== null
      );
    }

    const results = maturityFilteredResults.map((result) =>
      mapTvResult(
        result,
        media.find(
          (med) => med.tmdbId === result.id && med.mediaType === MediaType.TV
        )
      )
    );

    return res.status(200).json({
      page: data.page,
      totalPages: Math.min(
        Math.max(data.total_pages, taggedData?.total_pages ?? 0),
        MAX_VIDEO_DISCOVERY_PAGE
      ),
      totalResults: data.total_results + (taggedData?.total_results ?? 0),
      keywords: keywordData,
      results: query.includeCredits
        ? await enrichSearchCredits(tmdb, results, 'tv', req.metadataLocale)
        : results,
    });
  } catch (e) {
    logger.debug('Something went wrong retrieving popular series', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve popular series.',
      cause: e,
    });
  }
});

discoverRoutes.get<{ language: string }>(
  '/tv/language/:language',
  async (req, res, next) => {
    const tmdb = createTmdbWithRegionLanguage(req.user);

    try {
      const parsedLanguage = parseDiscoverLanguage(
        req.query.language,
        req.metadataLocale
      );
      if ('error' in parsedLanguage) {
        return next({ status: 400, message: parsedLanguage.error });
      }
      const languages = await tmdb.getLanguages();

      const language = languages.find(
        (lang) => lang.iso_639_1 === req.params.language
      );

      if (!language) {
        return next({ status: 404, message: 'Language not found.' });
      }

      const data = await tmdb.getDiscoverTv({
        page: parsePositiveInt(req.query.page, 1, MAX_VIDEO_DISCOVERY_PAGE),
        language: parsedLanguage.value,
        originalLanguage: req.params.language,
      });
      let rankedResults = rankTmdbTvResults(data.results);
      rankedResults = await filterRequestVideoResults(
        tmdb,
        req.user?.id,
        MediaType.TV,
        rankedResults,
        parsedLanguage.value
      );

      const media = await Media.getRelatedMedia(
        req.user,
        rankedResults.map((result) => ({
          tmdbId: result.id,
          mediaType: MediaType.TV,
        })),
        { includeActiveRequest: true }
      );

      return res.status(200).json({
        page: data.page,
        totalPages: Math.min(data.total_pages, MAX_VIDEO_DISCOVERY_PAGE),
        totalResults: data.total_results,
        language,
        results: rankedResults.map((result) =>
          mapTvResult(
            result,
            media.find(
              (med) =>
                med.tmdbId === result.id && med.mediaType === MediaType.TV
            )
          )
        ),
      });
    } catch (e) {
      logger.debug('Something went wrong retrieving series by language', {
        label: 'API',
        errorMessage: e.message,
        language: req.params.language,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve series by language.',
      });
    }
  }
);

discoverRoutes.get<{ genreId: string }>(
  '/tv/genre/:genreId',
  async (req, res, next) => {
    const tmdb = createTmdbWithRegionLanguage(req.user);
    const genreId = parsePositiveRouteId(req.params.genreId);
    if (!genreId) {
      return next({ status: 404, message: 'Genre not found.' });
    }

    try {
      const parsedLanguage = parseDiscoverLanguage(
        req.query.language,
        req.metadataLocale
      );
      if ('error' in parsedLanguage) {
        return res
          .status(400)
          .json({ status: 400, message: parsedLanguage.error });
      }
      const genres = await tmdb.getTvGenres({
        language: parsedLanguage.value,
      });

      const genre = genres.find((genre) => genre.id === genreId);

      if (!genre) {
        return next({ status: 404, message: 'Genre not found.' });
      }

      const data = await tmdb.getDiscoverTv({
        page: parsePositiveInt(req.query.page, 1, MAX_VIDEO_DISCOVERY_PAGE),
        language: parsedLanguage.value,
        genre: genreId.toString(),
      });
      let rankedResults = rankTmdbTvResults(data.results);
      rankedResults = await filterRequestVideoResults(
        tmdb,
        req.user?.id,
        MediaType.TV,
        rankedResults,
        parsedLanguage.value
      );

      const media = await Media.getRelatedMedia(
        req.user,
        rankedResults.map((result) => ({
          tmdbId: result.id,
          mediaType: MediaType.TV,
        })),
        { includeActiveRequest: true }
      );

      return res.status(200).json({
        page: data.page,
        totalPages: Math.min(data.total_pages, MAX_VIDEO_DISCOVERY_PAGE),
        totalResults: data.total_results,
        genre,
        results: rankedResults.map((result) =>
          mapTvResult(
            result,
            media.find(
              (med) =>
                med.tmdbId === result.id && med.mediaType === MediaType.TV
            )
          )
        ),
      });
    } catch (e) {
      logger.debug('Something went wrong retrieving series by genre', {
        label: 'API',
        errorMessage: e.message,
        genreId,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve series by genre.',
      });
    }
  }
);

discoverRoutes.get<{ networkId: string }>(
  '/tv/network/:networkId',
  async (req, res, next) => {
    const tmdb = new TheMovieDb();
    const networkId = parsePositiveRouteId(req.params.networkId);
    if (!networkId) {
      return next({ status: 404, message: 'Network not found.' });
    }

    try {
      const parsedLanguage = parseDiscoverLanguage(
        req.query.language,
        req.metadataLocale
      );
      if ('error' in parsedLanguage) {
        return res
          .status(400)
          .json({ status: 400, message: parsedLanguage.error });
      }
      const network = await tmdb.getNetwork(networkId);

      const data = await tmdb.getDiscoverTv({
        page: parsePositiveInt(req.query.page, 1, MAX_VIDEO_DISCOVERY_PAGE),
        language: parsedLanguage.value,
        network: networkId,
      });
      let rankedResults = rankTmdbTvResults(data.results);
      rankedResults = await filterRequestVideoResults(
        tmdb,
        req.user?.id,
        MediaType.TV,
        rankedResults,
        parsedLanguage.value
      );

      const media = await Media.getRelatedMedia(
        req.user,
        rankedResults.map((result) => ({
          tmdbId: result.id,
          mediaType: MediaType.TV,
        })),
        { includeActiveRequest: true }
      );

      return res.status(200).json({
        page: data.page,
        totalPages: Math.min(data.total_pages, MAX_VIDEO_DISCOVERY_PAGE),
        totalResults: data.total_results,
        network: mapNetwork(network),
        results: rankedResults.map((result) =>
          mapTvResult(
            result,
            media.find(
              (med) =>
                med.tmdbId === result.id && med.mediaType === MediaType.TV
            )
          )
        ),
      });
    } catch (e) {
      logger.debug('Something went wrong retrieving series by network', {
        label: 'API',
        errorMessage: e.message,
        networkId,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve series by network.',
      });
    }
  }
);

discoverRoutes.get('/tv/upcoming', async (req, res, next) => {
  const tmdb = createTmdbWithRegionLanguage(req.user);

  const now = new Date();
  const offset = now.getTimezoneOffset();
  const date = new Date(now.getTime() - offset * 60 * 1000)
    .toISOString()
    .split('T')[0];

  try {
    const parsedLanguage = parseDiscoverLanguage(
      req.query.language,
      req.metadataLocale
    );
    if ('error' in parsedLanguage) {
      return res
        .status(400)
        .json({ status: 400, message: parsedLanguage.error });
    }
    const data = await tmdb.getDiscoverTv({
      page: parsePositiveInt(req.query.page, 1, MAX_VIDEO_DISCOVERY_PAGE),
      language: parsedLanguage.value,
      firstAirDateGte: date,
    });
    const maturityFilteredResults = await filterRequestVideoResults(
      tmdb,
      req.user?.id,
      MediaType.TV,
      data.results,
      parsedLanguage.value
    );

    const media = await Media.getRelatedMedia(
      req.user,
      maturityFilteredResults.map((result) => ({
        tmdbId: result.id,
        mediaType: MediaType.TV,
      })),
      { includeActiveRequest: true }
    );

    return res.status(200).json({
      page: data.page,
      totalPages: Math.min(data.total_pages, MAX_VIDEO_DISCOVERY_PAGE),
      totalResults: data.total_results,
      results: maturityFilteredResults.map((result) =>
        mapTvResult(
          result,
          media.find(
            (med) => med.tmdbId === result.id && med.mediaType === MediaType.TV
          )
        )
      ),
    });
  } catch (e) {
    logger.debug('Something went wrong retrieving upcoming series', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve upcoming series.',
    });
  }
});

discoverRoutes.get('/trending', async (req, res, next) => {
  const tmdb = createTmdbWithRegionLanguage(req.user);

  try {
    const parsedMediaType = parseOptionalAllowedString(req.query.mediaType, {
      fieldName: 'Media type',
      allowedValues: trendingMediaTypes,
      maxLength: 16,
    });
    if ('error' in parsedMediaType) {
      return res
        .status(400)
        .json({ status: 400, message: parsedMediaType.error });
    }
    const parsedTimeWindow = parseOptionalAllowedString(req.query.timeWindow, {
      fieldName: 'Time window',
      allowedValues: trendingTimeWindows,
      maxLength: 8,
    });
    if ('error' in parsedTimeWindow) {
      return res
        .status(400)
        .json({ status: 400, message: parsedTimeWindow.error });
    }
    const parsedLanguage = parseDiscoverLanguage(
      req.query.language,
      req.metadataLocale
    );
    if ('error' in parsedLanguage) {
      return res
        .status(400)
        .json({ status: 400, message: parsedLanguage.error });
    }
    const mediaType = parsedMediaType.value ?? 'all';
    const timeWindow = parsedTimeWindow.value ?? 'day';
    const language = parsedLanguage.value;
    const page = parsePositiveInt(req.query.page, 1, MAX_VIDEO_DISCOVERY_PAGE);

    const trendingFetchers = {
      movie: async () => ({
        data: await tmdb.getMovieTrending({ page, language, timeWindow }),
        mapper: mapMovieResult,
      }),
      tv: async () => ({
        data: await tmdb.getTvTrending({ page, language, timeWindow }),
        mapper: mapTvResult,
      }),
      all: async () => ({
        data: await tmdb.getAllTrending({ page, language, timeWindow }),
        mapper: (
          result:
            | TmdbMovieResult
            | TmdbTvResult
            | TmdbPersonResult
            | TmdbCollectionResult,
          media?: Media
        ) => {
          if (isCollection(result)) {
            return mapCollectionResult(result);
          } else if (isMovie(result)) {
            return mapMovieResult(result, media);
          } else if (isPerson(result)) {
            return mapPersonResult(result);
          } else {
            return mapTvResult(result, media);
          }
        },
      }),
    } as const;

    const { data, mapper } = await trendingFetchers[mediaType]();
    const mapTrendingResult = mapper as (
      result: (typeof data.results)[number],
      media?: Media
    ) => unknown;
    const availableTrendingResults = data.results.filter((result) =>
      isCollection(result) || isMovie(result)
        ? isUserMediaCategoryEnabled(req.user, 'movie')
        : isPerson(result) || isUserMediaCategoryEnabled(req.user, 'tv')
    );

    const maturityPolicy = req.user
      ? await getUserVideoMaturityPolicy(req.user.id)
      : { movie: null, tv: null };
    const movieTrendingResults = await filterVideoResultsByMaturityPolicy(
      tmdb,
      maturityPolicy,
      MediaType.MOVIE,
      availableTrendingResults.filter(
        (result): result is TmdbMovieResult =>
          !isCollection(result) && isMovie(result)
      ),
      language
    );
    const tvTrendingResults = await filterVideoResultsByMaturityPolicy(
      tmdb,
      maturityPolicy,
      MediaType.TV,
      availableTrendingResults.filter(
        (result) =>
          !isMovie(result) && !isPerson(result) && !isCollection(result)
      ),
      language
    );
    const allowedMovieIds = new Set(movieTrendingResults.map(({ id }) => id));
    const allowedTvIds = new Set(tvTrendingResults.map(({ id }) => id));
    const maturityFilteredTrendingResults = availableTrendingResults.filter(
      (result) =>
        isCollection(result)
          ? maturityPolicy.movie === null
          : isMovie(result)
            ? allowedMovieIds.has(result.id)
            : isPerson(result) || allowedTvIds.has(result.id)
    );

    const media = await Media.getRelatedMedia(
      req.user,
      maturityFilteredTrendingResults
        .filter((result) => !isPerson(result) && !isCollection(result))
        .map((result) => ({
          tmdbId: result.id,
          mediaType: isMovie(result) ? MediaType.MOVIE : MediaType.TV,
        })),
      { includeActiveRequest: true }
    );

    const mediaByIdentity = new Map(
      media.map((entry) => [`${entry.mediaType}:${entry.tmdbId}`, entry])
    );

    return res.status(200).json({
      page: data.page,
      totalPages: Math.min(data.total_pages, MAX_VIDEO_DISCOVERY_PAGE),
      totalResults: data.total_results,
      results: maturityFilteredTrendingResults.map((result) => {
        const type = isMovie(result) ? MediaType.MOVIE : MediaType.TV;
        const selectedMedia =
          isPerson(result) || isCollection(result)
            ? undefined
            : mediaByIdentity.get(`${type}:${result.id}`);
        return mapTrendingResult(result, selectedMedia);
      }),
    });
  } catch (e) {
    logger.debug('Something went wrong retrieving trending items', {
      label: 'API',
      errorMessage: e.message,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve trending items.',
      cause: e,
    });
  }
});

discoverRoutes.get<{ listId: string }>(
  '/list/:listId',
  async (req, res, next) => {
    if (!isTmdbPublicListId(req.params.listId)) {
      return res.status(404).json({
        status: 404,
        message: 'TMDB list was not found or is not public.',
      });
    }

    const parsedLanguage = parseDiscoverLanguage(
      req.query.language,
      req.metadataLocale
    );
    if ('error' in parsedLanguage) {
      return res
        .status(400)
        .json({ status: 400, message: parsedLanguage.error });
    }

    const page = parsePositiveInt(req.query.page, 1, MAX_VIDEO_DISCOVERY_PAGE);
    const tmdb = createTmdbWithRegionLanguage(req.user);

    try {
      const list = await tmdb.getTmdbList({
        listId: req.params.listId,
        page,
        language: parsedLanguage.value,
      });
      const results = list.results.filter((item) =>
        item.media_type === 'movie'
          ? isUserMediaCategoryEnabled(req.user, 'movie')
          : isUserMediaCategoryEnabled(req.user, 'tv')
      );
      const maturityPolicy = req.user
        ? await getUserVideoMaturityPolicy(req.user.id)
        : { movie: null, tv: null };
      const movieListResults = await filterVideoResultsByMaturityPolicy(
        tmdb,
        maturityPolicy,
        MediaType.MOVIE,
        results.filter((item) => item.media_type === 'movie'),
        parsedLanguage.value
      );
      const tvListResults = await filterVideoResultsByMaturityPolicy(
        tmdb,
        maturityPolicy,
        MediaType.TV,
        results.filter((item) => item.media_type === 'tv'),
        parsedLanguage.value
      );
      const allowedMovieIds = new Set(movieListResults.map(({ id }) => id));
      const allowedTvIds = new Set(tvListResults.map(({ id }) => id));
      const maturityFilteredResults = results.filter((item) =>
        item.media_type === 'movie'
          ? allowedMovieIds.has(item.id)
          : allowedTvIds.has(item.id)
      );
      const relatedMedia = await Media.getRelatedMedia(
        req.user,
        maturityFilteredResults.map((item) => ({
          tmdbId: item.id,
          mediaType:
            item.media_type === 'movie' ? MediaType.MOVIE : MediaType.TV,
        })),
        { includeActiveRequest: true }
      );

      return res.status(200).json({
        page: list.page,
        totalPages: list.total_pages,
        totalResults: list.item_count,
        list: {
          name: list.name,
          description: list.description,
        },
        results: maturityFilteredResults.map((item) => {
          const type =
            item.media_type === 'movie' ? MediaType.MOVIE : MediaType.TV;
          const media = relatedMedia.find(
            (entry) => entry.tmdbId === item.id && entry.mediaType === type
          );
          return item.media_type === 'movie'
            ? mapMovieResult(item, media)
            : mapTvResult(item, media);
        }),
      });
    } catch (error) {
      if ([401, 403, 404].some((status) => hasHttpStatus(error, status))) {
        return res.status(404).json({
          status: 404,
          message: 'TMDB list was not found or is not public.',
        });
      }

      logger.debug('Something went wrong retrieving a TMDB list', {
        label: 'API',
        ...getErrorLogFields(error),
      });
      return next({
        status: 502,
        message: 'Unable to retrieve TMDB list.',
        cause: error,
      });
    }
  }
);

discoverRoutes.get<{ keywordId: string }>(
  '/keyword/:keywordId/movies',
  async (req, res, next) => {
    const tmdb = new TheMovieDb();
    const keywordId = parsePositiveRouteId(req.params.keywordId);
    if (!keywordId) {
      return next({ status: 404, message: 'Keyword not found.' });
    }

    try {
      const parsedLanguage = parseDiscoverLanguage(
        req.query.language,
        req.metadataLocale
      );
      if ('error' in parsedLanguage) {
        return res
          .status(400)
          .json({ status: 400, message: parsedLanguage.error });
      }
      const data = await tmdb.getMoviesByKeyword({
        keywordId,
        page: parsePositiveInt(req.query.page, 1, MAX_VIDEO_DISCOVERY_PAGE),
        language: parsedLanguage.value,
      });
      let rankedResults = rankTmdbMovieResults(data.results);
      rankedResults = await filterRequestVideoResults(
        tmdb,
        req.user?.id,
        MediaType.MOVIE,
        rankedResults,
        parsedLanguage.value
      );

      const media = await Media.getRelatedMedia(
        req.user,
        rankedResults.map((result) => ({
          tmdbId: result.id,
          mediaType: MediaType.MOVIE,
        })),
        { includeActiveRequest: true }
      );

      return res.status(200).json({
        page: data.page,
        totalPages: Math.min(data.total_pages, MAX_VIDEO_DISCOVERY_PAGE),
        totalResults: data.total_results,
        results: rankedResults.map((result) =>
          mapMovieResult(
            result,
            media.find(
              (med) =>
                med.tmdbId === result.id && med.mediaType === MediaType.MOVIE
            )
          )
        ),
      });
    } catch (e) {
      logger.debug('Something went wrong retrieving movies by keyword', {
        label: 'API',
        errorMessage: e.message,
        keywordId,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve movies by keyword.',
      });
    }
  }
);

discoverRoutes.get<{ language: string }, GenreSliderItem[]>(
  '/genreslider/movie',
  async (req, res, next) => {
    const tmdb = new TheMovieDb();

    try {
      const parsedLanguage = parseDiscoverLanguage(
        req.query.language,
        req.metadataLocale
      );
      if ('error' in parsedLanguage) {
        return next({ status: 400, message: parsedLanguage.error });
      }

      const genres = await tmdb.getMovieGenres({
        language: parsedLanguage.value,
      });

      const mappedGenres = await mapWithConcurrency(
        genres.slice(0, MAX_GENRE_SLIDER_ITEMS),
        GENRE_SLIDER_CONCURRENCY,
        async (genre): Promise<GenreSliderItem> => {
          const genreData = await tmdb.getDiscoverMovies({
            genre: genre.id.toString(),
          });
          const rankedResults = await filterRequestVideoResults(
            tmdb,
            req.user?.id,
            MediaType.MOVIE,
            rankTmdbMovieResults(genreData.results),
            parsedLanguage.value
          );

          return {
            id: genre.id,
            name: genre.name,
            backdrops: rankedResults
              .filter((title) => !!title.backdrop_path)
              .map((title) => title.backdrop_path) as string[],
          };
        }
      );

      const sortedData = sortBy(mappedGenres, 'name');

      return res.status(200).json(sortedData);
    } catch (e) {
      logger.debug('Something went wrong retrieving the movie genre slider', {
        label: 'API',
        errorMessage: e.message,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve movie genre slider.',
        cause: e,
      });
    }
  }
);

discoverRoutes.get<{ language: string }, GenreSliderItem[]>(
  '/genreslider/tv',
  async (req, res, next) => {
    const tmdb = new TheMovieDb();

    try {
      const parsedLanguage = parseDiscoverLanguage(
        req.query.language,
        req.metadataLocale
      );
      if ('error' in parsedLanguage) {
        return next({ status: 400, message: parsedLanguage.error });
      }

      const genres = await tmdb.getTvGenres({
        language: parsedLanguage.value,
      });

      const mappedGenres = await mapWithConcurrency(
        genres.slice(0, MAX_GENRE_SLIDER_ITEMS),
        GENRE_SLIDER_CONCURRENCY,
        async (genre): Promise<GenreSliderItem> => {
          const genreData = await tmdb.getDiscoverTv({
            genre: genre.id.toString(),
          });
          const rankedResults = await filterRequestVideoResults(
            tmdb,
            req.user?.id,
            MediaType.TV,
            rankTmdbTvResults(genreData.results),
            parsedLanguage.value
          );

          return {
            id: genre.id,
            name: genre.name,
            backdrops: rankedResults
              .filter((title) => !!title.backdrop_path)
              .map((title) => title.backdrop_path) as string[],
          };
        }
      );

      const sortedData = sortBy(mappedGenres, 'name');

      return res.status(200).json(sortedData);
    } catch (e) {
      logger.debug('Something went wrong retrieving the series genre slider', {
        label: 'API',
        errorMessage: e.message,
      });
      return next({
        status: 500,
        message: 'Unable to retrieve series genre slider.',
        cause: e,
      });
    }
  }
);

discoverRoutes.get('/music', async (req, res) => {
  // the music library's own state for each album (as on the Music pages)
  const ownedAlbumsPromise = loadDefaultOwnedAlbums();
  ownedAlbumsPromise.catch(() => undefined);
  const parsedMusicFilters = parseMusicSearchFilters(req.query);
  if ('error' in parsedMusicFilters)
    return res
      .status(400)
      .json({ status: 400, message: parsedMusicFilters.error });
  const musicFilters = parsedMusicFilters.value;
  const listenBrainz = new ListenBrainzAPI();
  const musicBrainz = new MusicBrainz();
  const itemsPerPage = 20;
  const page = parsePositiveInt(req.query.page, 1, 500);
  const days = parsePositiveInt(req.query.days, 14, 365);
  const hasCustomDays = typeof req.query.days === 'string';
  const sortByValue = getValidatedSort(req.query.sortBy, musicSortOptions);
  const sortAscending = sortByValue.endsWith('.asc');
  const sortByBase = sortByValue.replace(/\.(?:asc|desc)$/, '');
  const parsedGenre = parseOptionalDiscoverString(
    req.query.genre,
    'Genre',
    MAX_DISCOVER_FILTER_LENGTH
  );
  const parsedReleaseType = parseOptionalDiscoverString(
    req.query.releaseType,
    'Release type',
    MAX_DISCOVER_FILTER_LENGTH
  );
  const parsedQuery = parseOptionalDiscoverString(req.query.query, 'Query');
  const parsedAvailability = parseOptionalAllowedString(
    req.query.availability,
    {
      fieldName: 'Availability',
      allowedValues: ['mp3', 'flac'] as const,
      maxLength: 4,
    }
  );
  const parsedShuffleSeed = parseOptionalDiscoverString(
    req.query.shuffleSeed,
    'Shuffle seed',
    128
  );
  const parsedReleaseDateGte = parseOptionalDateFilter(
    req.query.primaryReleaseDateGte,
    'Primary release date start'
  );
  const parsedReleaseDateLte = parseOptionalDateFilter(
    req.query.primaryReleaseDateLte,
    'Primary release date end'
  );

  if ('error' in parsedGenre) {
    return res.status(400).json({ status: 400, message: parsedGenre.error });
  }
  if ('error' in parsedReleaseType) {
    return res
      .status(400)
      .json({ status: 400, message: parsedReleaseType.error });
  }
  if ('error' in parsedQuery) {
    return res.status(400).json({ status: 400, message: parsedQuery.error });
  }
  if ('error' in parsedAvailability) {
    return res
      .status(400)
      .json({ status: 400, message: parsedAvailability.error });
  }
  if ('error' in parsedShuffleSeed) {
    return res
      .status(400)
      .json({ status: 400, message: parsedShuffleSeed.error });
  }
  if ('error' in parsedReleaseDateGte) {
    return res
      .status(400)
      .json({ status: 400, message: parsedReleaseDateGte.error });
  }
  if ('error' in parsedReleaseDateLte) {
    return res
      .status(400)
      .json({ status: 400, message: parsedReleaseDateLte.error });
  }

  const genreFilter = parsedGenre.value
    ? parsedGenre.value
        .split(',')
        .map((genre) => genre.trim())
        .filter(Boolean)
    : [];
  const releaseTypeFilter = parsedReleaseType.value
    ? parsedReleaseType.value
        .split(',')
        .map((type) => type.trim())
        .filter(Boolean)
    : [];
  const query = parsedQuery.value ?? '';
  const shuffleSeed = parsedShuffleSeed.value;
  const releaseDateGte = parsedReleaseDateGte.value;
  const releaseDateLte = parsedReleaseDateLte.value;

  try {
    if (parsedAvailability.value) {
      return res.status(200).json(
        await getLocalAvailableMusic({
          availability: parsedAvailability.value,
          page,
          itemsPerPage,
          query,
          artist: musicFilters.artist,
          artistId: musicFilters.artistId,
          genreFilter,
          releaseTypeFilter,
          releaseDateGte,
          releaseDateLte,
          sortByValue,
          user: req.user,
        })
      );
    }

    if (
      query ||
      musicFilters.artistId ||
      musicFilters.artist ||
      releaseDateGte ||
      releaseDateLte ||
      releaseTypeFilter.length
    ) {
      const response = await musicBrainz.searchAlbumWithTotal({
        query: buildMusicAlbumSearchQuery(query, musicFilters),
        limit: itemsPerPage,
        offset: (page - 1) * itemsPerPage,
      });
      const albums = dedupeMusicAlbums(response.results)
        .filter(
          (album) =>
            !query ||
            matchesAllSearchTerms(
              [
                album.title,
                ...album['artist-credit'].map((credit) => credit.name),
                ...(album.tags ?? []).map((tag) => tag.name),
              ],
              query
            )
        )
        .sort((a, b) => {
          if (sortByBase === 'release_date') {
            const comparison = (a['first-release-date'] ?? '').localeCompare(
              b['first-release-date'] ?? ''
            );
            return sortAscending ? comparison : -comparison;
          }
          const comparison = scoreMusicAlbum(b) - scoreMusicAlbum(a);
          return sortAscending ? -comparison : comparison;
        });
      const [related, ownedAlbums] = await Promise.all([
        getRelatedMusicMediaMap(
          albums.map((album) => album.id),
          req.user
        ),
        loadDefaultCheckedAlbums(
          albums.map((album) => album.id),
          ownedAlbumsPromise
        ),
      ]);
      return res.status(200).json({
        page,
        totalPages: Math.max(
          1,
          Math.ceil(response.totalResults / itemsPerPage)
        ),
        totalResults: response.totalResults,
        results: albums.map((album) =>
          mapDiscoverAlbumResult(album, related, ownedAlbums)
        ),
      });
    }

    if (genreFilter.length) {
      const providerWindow = getProviderWindow(page, itemsPerPage);
      const { releaseGroups, totalCount } =
        await musicBrainz.searchReleaseGroupsByTag({
          tags: genreFilter,
          primaryTypes: releaseTypeFilter.length
            ? releaseTypeFilter
            : undefined,
          releaseDateGte,
          releaseDateLte,
          limit: providerWindow.limit,
          offset: providerWindow.offset,
        });
      const sortedAlbums = dedupeMusicAlbums(releaseGroups).sort((a, b) => {
        if (sortByBase === 'ranked') {
          return scoreMusicAlbum(b) - scoreMusicAlbum(a);
        }

        if (sortByBase === 'listen_count' || sortByBase.startsWith('popular')) {
          const comparison = (b.score ?? 0) - (a.score ?? 0);
          return sortAscending ? -comparison : comparison;
        }

        const left = a['first-release-date'] ?? '';
        const right = b['first-release-date'] ?? '';
        return sortAscending
          ? left.localeCompare(right)
          : right.localeCompare(left);
      });
      const albums =
        sortByBase === 'ranked'
          ? (() => {
              const rankedAlbums = diversifyMusicAlbumsByArtist(
                shuffleRankedWindow(
                  rankByQualityScore(
                    sortedAlbums,
                    scoreMusicAlbum,
                    0.08,
                    4,
                    shuffleSeed
                  ),
                  shuffleSeed
                ),
                providerWindow.sliceEnd
              ).slice(providerWindow.sliceStart, providerWindow.sliceEnd);

              return sortAscending ? rankedAlbums.reverse() : rankedAlbums;
            })()
          : sortedAlbums.slice(
              providerWindow.sliceStart,
              providerWindow.sliceEnd
            );
      const [relatedMediaMap, ownedAlbums] = await Promise.all([
        getRelatedMusicMediaMap(
          albums.map((album) => album.id),
          req.user
        ),
        loadDefaultCheckedAlbums(
          albums.map((album) => album.id),
          ownedAlbumsPromise
        ),
      ]);

      return res.status(200).json({
        page,
        totalPages: Math.max(1, Math.ceil(totalCount / itemsPerPage)),
        totalResults: totalCount,
        results: albums.map((album) =>
          mapDiscoverAlbumResult(album, relatedMediaMap, ownedAlbums)
        ),
      });
    }

    const providerWindow = getProviderWindow(page, itemsPerPage);
    const hasReleaseDateFilter = Boolean(releaseDateGte || releaseDateLte);

    if (
      !genreFilter.length &&
      (sortByBase.startsWith('popular') || sortByBase === 'listen_count')
    ) {
      const range =
        sortByBase === 'listen_count'
          ? 'all_time'
          : sortByBase === 'popular.week'
            ? 'week'
            : sortByBase === 'popular.year'
              ? 'year'
              : 'month';
      const topAlbums = await listenBrainz.getTopAlbums({
        range,
        offset: providerWindow.offset,
        count: providerWindow.limit,
      });
      const chartAlbums = diversifyMusicAlbumsByArtist(
        dedupeMusicAlbums(
          topAlbums.payload.release_groups.map(mapTopAlbumRelease)
        ),
        providerWindow.sliceEnd
      ).slice(providerWindow.sliceStart, providerWindow.sliceEnd);
      const albums = sortAscending ? chartAlbums.reverse() : chartAlbums;
      const [relatedMediaMap, ownedAlbums] = await Promise.all([
        getRelatedMusicMediaMap(
          albums.map((album) => album.id),
          req.user
        ),
        loadDefaultCheckedAlbums(
          albums.map((album) => album.id),
          ownedAlbumsPromise
        ),
      ]);

      return res.status(200).json({
        page,
        totalPages: Math.max(
          1,
          Math.ceil(topAlbums.payload.count / itemsPerPage)
        ),
        totalResults: topAlbums.payload.count,
        results: albums.map((album) =>
          mapDiscoverAlbumResult(album, relatedMediaMap, ownedAlbums)
        ),
      });
    }

    if (
      sortByBase === 'ranked' &&
      !releaseTypeFilter.length &&
      !hasReleaseDateFilter &&
      !hasCustomDays
    ) {
      const primaryResults = await settlePromisesWithin<
        LbTopAlbumsResponse | LbFreshReleasesResponse
      >(
        [
          listenBrainz.getTopAlbums({
            range: 'week',
            offset: providerWindow.offset,
            count: providerWindow.limit,
          }),
          listenBrainz.getFreshReleases({
            days,
            sort: 'release_date',
            offset: providerWindow.offset,
            count: providerWindow.limit,
          }),
        ],
        MUSIC_DISCOVERY_BLEND_TIMEOUT_MS
      );
      const topAlbumsResult = primaryResults.results[0] as
        PromiseSettledResult<LbTopAlbumsResponse> | undefined;
      const freshReleasesResult = primaryResults.results[1] as
        PromiseSettledResult<LbFreshReleasesResponse> | undefined;
      const topAlbums =
        topAlbumsResult?.status === 'fulfilled'
          ? topAlbumsResult.value.payload.release_groups
          : [];
      const freshReleases =
        freshReleasesResult?.status === 'fulfilled'
          ? freshReleasesResult.value.payload.releases
          : [];

      if (primaryResults.timedOut) {
        logger.warn('Ranked music discovery blend timed out', {
          label: 'Discover Music',
          completedSources: primaryResults.results.length,
          requestQuery: getDiscoverLogQuery(req.query),
        });
      }

      if (!topAlbums.length && !freshReleases.length) {
        logger.warn(
          'No ListenBrainz ranked music discovery sources were available, falling back to MusicBrainz tags',
          {
            label: 'Discover Music',
          }
        );

        const fallbackTags = rotateItems(
          defaultMusicDiscoveryTags,
          getDailyRotationOffset(defaultMusicDiscoveryTags.length)
        ).slice(0, 4);
        const fallbackResults = await settlePromisesWithin(
          fallbackTags.map((tag) =>
            musicBrainz.searchReleaseGroupsByTag({
              tags: [tag],
              primaryTypes: ['Album'],
              limit: Math.ceil(providerWindow.limit / 2),
              offset: providerWindow.offset,
            })
          ),
          MUSIC_DISCOVERY_BLEND_TIMEOUT_MS
        );
        if (fallbackResults.timedOut) {
          logger.warn('Music discovery fallback timed out', {
            label: 'Discover Music',
            completedSources: fallbackResults.results.length,
            requestQuery: getDiscoverLogQuery(req.query),
          });
        }
        const fallbackAlbumsById = new Map<string, MbAlbumResult>();

        fallbackResults.results
          .flatMap((result) =>
            result.status === 'fulfilled' ? result.value.releaseGroups : []
          )
          .forEach((album) => {
            const albumId = getMusicBrainzIdKey(album.id);

            if (!albumId) {
              return;
            }

            const existingAlbum = fallbackAlbumsById.get(albumId);

            fallbackAlbumsById.set(
              albumId,
              existingAlbum
                ? mergeMusicAlbumMetadata(existingAlbum, album)
                : album
            );
          });

        const rankedFallbackAlbums = diversifyMusicAlbumsByArtist(
          shuffleRankedWindow(
            rankByQualityScore(
              [...fallbackAlbumsById.values()].sort(
                (a, b) => scoreMusicAlbum(b) - scoreMusicAlbum(a)
              ),
              scoreMusicAlbum,
              0.08,
              4,
              shuffleSeed
            ),
            shuffleSeed
          ),
          providerWindow.sliceEnd
        ).slice(providerWindow.sliceStart, providerWindow.sliceEnd);
        const fallbackAlbums = sortAscending
          ? rankedFallbackAlbums.reverse()
          : rankedFallbackAlbums;

        if (!fallbackAlbums.length) {
          return res.status(200).json(emptyDiscoverResponse(page));
        }

        const [fallbackRelatedMediaMap, ownedAlbums] = await Promise.all([
          getRelatedMusicMediaMap(
            fallbackAlbums.map((album) => album.id),
            req.user
          ),
          loadDefaultCheckedAlbums(
            fallbackAlbums.map((album) => album.id),
            ownedAlbumsPromise
          ),
        ]);

        return res.status(200).json({
          page,
          totalPages: fallbackAlbums.length === itemsPerPage ? page + 1 : 1,
          totalResults: getUnknownTotalResults(
            page,
            fallbackAlbums.length,
            itemsPerPage
          ),
          results: fallbackAlbums.map((album) =>
            mapDiscoverAlbumResult(album, fallbackRelatedMediaMap, ownedAlbums)
          ),
        });
      }

      if (topAlbumsResult?.status === 'rejected') {
        logger.warn('Music chart discovery failed during ranked blend', {
          label: 'Discover Music',
          ...getErrorLogFields(topAlbumsResult.reason),
          requestQuery: getDiscoverLogQuery(req.query),
        });
      }

      if (freshReleasesResult?.status === 'rejected') {
        logger.warn('Fresh music discovery failed during ranked blend', {
          label: 'Discover Music',
          ...getErrorLogFields(freshReleasesResult.reason),
          requestQuery: getDiscoverLogQuery(req.query),
        });
      }

      const albumsById = new Map<string, MbAlbumResult>();

      [
        ...topAlbums.map(mapTopAlbumRelease),
        ...freshReleases
          .filter(
            (release) => release.release_group_mbid && release.release_name
          )
          .map(mapFreshReleaseAlbum),
      ].forEach((album) => {
        const albumId = getMusicBrainzIdKey(album.id);

        if (!albumId) {
          return;
        }

        const existingAlbum = albumsById.get(albumId);

        albumsById.set(
          albumId,
          existingAlbum ? mergeMusicAlbumMetadata(existingAlbum, album) : album
        );
      });

      const rankedAlbums = diversifyMusicAlbumsByArtist(
        shuffleRankedWindow(
          rankByQualityScore(
            [...albumsById.values()].sort(
              (a, b) => scoreMusicAlbum(b) - scoreMusicAlbum(a)
            ),
            scoreMusicAlbum,
            0.08,
            4,
            shuffleSeed
          ),
          shuffleSeed
        ),
        providerWindow.sliceEnd
      ).slice(providerWindow.sliceStart, providerWindow.sliceEnd);
      const albums = sortAscending ? rankedAlbums.reverse() : rankedAlbums;
      const [relatedMediaMap, ownedAlbums] = await Promise.all([
        getRelatedMusicMediaMap(
          albums.map((album) => album.id),
          req.user
        ),
        loadDefaultCheckedAlbums(
          albums.map((album) => album.id),
          ownedAlbumsPromise
        ),
      ]);

      return res.status(200).json({
        page,
        totalPages: albums.length === itemsPerPage ? page + 1 : 1,
        totalResults: getUnknownTotalResults(page, albums.length, itemsPerPage),
        results: albums.map((album) =>
          mapDiscoverAlbumResult(album, relatedMediaMap, ownedAlbums)
        ),
      });
    }

    let freshReleases;
    try {
      freshReleases = await listenBrainz.getFreshReleases({
        days,
        sort: 'release_date',
        order: sortByBase === 'release_date' && !sortAscending ? 'desc' : 'asc',
        offset: providerWindow.offset,
        count: providerWindow.limit,
      });
    } catch (e) {
      if (days <= 7) {
        throw e;
      }

      logger.warn('Music discovery failed, retrying with a shorter window', {
        label: 'Discover Music',
        days,
        ...getErrorLogFields(e),
        requestQuery: getDiscoverLogQuery(req.query),
      });
      freshReleases = await listenBrainz.getFreshReleases({
        days: 7,
        sort: 'release_date',
        order: sortByBase === 'release_date' && !sortAscending ? 'desc' : 'asc',
        offset: providerWindow.offset,
        count: providerWindow.limit,
      });
    }
    const sortedReleases = dedupeFreshReleases(
      freshReleases.payload.releases
        .filter((release) => release.release_group_mbid && release.release_name)
        .filter(
          (release) =>
            !releaseTypeFilter.length ||
            releaseTypeFilter.includes(
              release.release_group_primary_type ?? 'Album'
            )
        )
    ).sort((a, b) => {
      if (sortByBase === 'ranked') {
        const comparison = scoreMusicRelease(b) - scoreMusicRelease(a);
        return sortAscending ? -comparison : comparison;
      }

      if (sortByBase === 'listen_count' || sortByBase.startsWith('popular')) {
        const comparison = (b.listen_count ?? 0) - (a.listen_count ?? 0);
        return sortAscending ? -comparison : comparison;
      }

      const left = a.release_date ?? '';
      const right = b.release_date ?? '';
      return sortAscending
        ? left.localeCompare(right)
        : right.localeCompare(left);
    });
    const releases =
      sortByBase === 'ranked'
        ? (() => {
            const rankedReleases = diversifyMusicAlbumsByArtist(
              shuffleRankedWindow(
                rankByQualityScore(
                  sortedReleases.map(mapFreshReleaseAlbum),
                  scoreMusicAlbum,
                  0.08,
                  4,
                  shuffleSeed
                ),
                shuffleSeed
              ),
              providerWindow.sliceEnd
            )
              .slice(providerWindow.sliceStart, providerWindow.sliceEnd)
              .map((album) => {
                const release = sortedReleases.find(
                  (sortedRelease) =>
                    getMusicBrainzIdKey(sortedRelease.release_group_mbid) ===
                    getMusicBrainzIdKey(album.id)
                );

                return release;
              })
              .filter((release): release is LbRelease => !!release);

            return sortAscending ? rankedReleases.reverse() : rankedReleases;
          })()
        : sortedReleases.slice(
            providerWindow.sliceStart,
            providerWindow.sliceEnd
          );
    const relatedMediaMap = await getRelatedMusicMediaMap(
      releases.map((release) => release.release_group_mbid),
      req.user
    );

    const results = releases.map((release) =>
      mapDiscoverAlbumResult(
        {
          ...mapFreshReleaseAlbum(release),
          score:
            sortByBase === 'ranked'
              ? scoreMusicRelease(release)
              : (release.listen_count ?? 0),
        },
        relatedMediaMap
      )
    );

    return res.status(200).json({
      page,
      totalPages: releases.length === itemsPerPage ? page + 1 : page,
      totalResults: getUnknownTotalResults(page, releases.length, itemsPerPage),
      results,
    });
  } catch (e) {
    logger.error('Failed to fetch music discovery results', {
      label: 'Discover Music',
      ...getErrorLogFields(e),
      requestQuery: getDiscoverLogQuery(req.query),
    });
    if (query || Object.values(musicFilters).some(Boolean)) {
      return res.status(503).json({
        status: 503,
        message: 'Music search is temporarily unavailable. Please try again.',
      });
    }
    return res.status(200).json(emptyDiscoverResponse(page));
  }
});

discoverRoutes.get('/books', async (req, res) => {
  const openLibrary = new OpenLibraryAPI();
  const itemsPerPage = 50;
  const page = parsePositiveInt(req.query.page, 1, 500);
  const requestedSortBy =
    typeof req.query.sortBy === 'string' &&
    bookSortOptions.has(req.query.sortBy)
      ? req.query.sortBy
      : undefined;
  const parsedFormat = req.query.format
    ? parseOptionalAllowedString(req.query.format, {
        fieldName: 'Format',
        allowedValues: ['ebook', 'audiobook'] as const,
        maxLength: 16,
      })
    : ({ value: undefined } as { value?: 'ebook' | 'audiobook' });
  const parsedSubject = parseOptionalDiscoverString(
    req.query.subject,
    'Subject',
    MAX_DISCOVER_FILTER_LENGTH
  );
  const parsedSearchQuery = parseOptionalDiscoverString(
    req.query.query,
    'Query'
  );
  const parsedAuthorQuery = parseOptionalDiscoverString(
    req.query.author,
    'Author'
  );
  const parsedNarratorQuery = parseOptionalDiscoverString(
    req.query.narrator,
    'Narrator'
  );
  const parsedFirstPublishYear = parseOptionalDiscoverString(
    req.query.firstPublishYear,
    'First publish year',
    16
  );
  const parsedLanguage = parseOptionalDiscoverString(
    req.query.language,
    'Language',
    3
  );
  const parsedMinRating = parseOptionalDiscoverString(
    req.query.minRating,
    'Minimum rating',
    3
  );
  const parsedShuffleSeed = parseOptionalDiscoverString(
    req.query.shuffleSeed,
    'Shuffle seed',
    128
  );

  if ('error' in parsedFormat) {
    return res.status(400).json({ status: 400, message: parsedFormat.error });
  }
  if ('error' in parsedSubject) {
    return res.status(400).json({ status: 400, message: parsedSubject.error });
  }
  if ('error' in parsedSearchQuery) {
    return res
      .status(400)
      .json({ status: 400, message: parsedSearchQuery.error });
  }
  if ('error' in parsedAuthorQuery) {
    return res
      .status(400)
      .json({ status: 400, message: parsedAuthorQuery.error });
  }
  if ('error' in parsedNarratorQuery) {
    return res
      .status(400)
      .json({ status: 400, message: parsedNarratorQuery.error });
  }
  if ('error' in parsedFirstPublishYear) {
    return res
      .status(400)
      .json({ status: 400, message: parsedFirstPublishYear.error });
  }
  if ('error' in parsedLanguage) {
    return res.status(400).json({ status: 400, message: parsedLanguage.error });
  }
  if ('error' in parsedMinRating) {
    return res
      .status(400)
      .json({ status: 400, message: parsedMinRating.error });
  }
  if ('error' in parsedShuffleSeed) {
    return res
      .status(400)
      .json({ status: 400, message: parsedShuffleSeed.error });
  }

  const rawSearchQuery = parsedSearchQuery.value ?? '';
  const authorQuery = parsedAuthorQuery.value ?? '';
  const narratorQuery = parsedNarratorQuery.value ?? '';
  if (narratorQuery && parsedFormat.value !== 'audiobook') {
    return res.status(400).json({
      status: 400,
      message: 'Narrator Search requires the audiobook format.',
    });
  }
  const legacySubjectQuery = rawSearchQuery
    .match(/^subject:(.+)$/i)?.[1]
    ?.trim();
  const subjectQuery = parsedSubject.value ?? legacySubjectQuery ?? '';
  // a single subject goes to the provider as it came; a list becomes one OR
  // clause of quoted phrases
  const subjectList = subjectQuery.includes('|')
    ? splitBookSubjects(subjectQuery)
    : undefined;
  if (subjectList && subjectList.length > MAX_BOOK_SUBJECTS) {
    return res.status(400).json({
      status: 400,
      message: `Subject can list at most ${MAX_BOOK_SUBJECTS} genres.`,
    });
  }
  const subjectClause = subjectList
    ? subjectList.length > 1
      ? `(${subjectList.map((subject) => `subject:"${subject}"`).join(' OR ')})`
      : subjectList.length
        ? `subject:"${subjectList[0]}"`
        : ''
    : subjectQuery
      ? `subject:${subjectQuery}`
      : '';
  const hasSubjectFilter = !!subjectClause;
  const matchesSubject = (subjects: string[]) =>
    subjectList
      ? !subjectList.length ||
        subjectList.some((subject) =>
          matchesAllSearchTerms(subjects, `"${subject}"`)
        )
      : !subjectQuery || matchesAllSearchTerms(subjects, subjectQuery);
  const searchQuery = legacySubjectQuery ? '' : rawSearchQuery;
  const firstPublishYear = parsedFirstPublishYear.value ?? '';
  const language = parsedLanguage.value ?? '';
  // rows and searches show the viewer's languages (no foreign-language
  // records of translated works); a chosen language filter replaces them
  const listedLanguages = language ? [] : listingBookLanguages(req.locale);
  const listingQuery = searchQuery || authorQuery || undefined;
  const parsedRatingNumber = parsedMinRating.value
    ? Number(parsedMinRating.value)
    : undefined;

  if (
    firstPublishYear &&
    firstPublishYear !== 'before-1970' &&
    !/^\d{4}$/.test(firstPublishYear)
  ) {
    return res.status(400).json({
      status: 400,
      message: 'First publish year must be a four-digit year or before-1970.',
    });
  }
  if (language && !/^[a-z]{3}$/.test(language)) {
    return res.status(400).json({
      status: 400,
      message: 'Language must be a three-letter ISO 639 code.',
    });
  }
  if (
    parsedRatingNumber !== undefined &&
    (!Number.isFinite(parsedRatingNumber) ||
      parsedRatingNumber < 1 ||
      parsedRatingNumber > 5 ||
      parsedRatingNumber * 2 !== Math.round(parsedRatingNumber * 2))
  ) {
    return res.status(400).json({
      status: 400,
      message: 'Minimum rating must be between 1 and 5 in half-star steps.',
    });
  }
  const shuffleSeed = parsedShuffleSeed.value;
  const hasSearchQuery = !!searchQuery;
  // books a search found become suggestable (Lumen searches books here)
  const learnFoundBooks = (books: readonly unknown[]) => {
    if (hasSearchQuery || authorQuery)
      learnSearchResults(
        books.slice(0, 20) as unknown as Record<string, unknown>[]
      );
  };
  const ebookEnabled =
    parsedFormat.value !== 'audiobook' &&
    isUserMediaCategoryEnabled(req.user, 'ebook');
  const audiobookEnabled =
    parsedFormat.value !== 'ebook' &&
    isUserMediaCategoryEnabled(req.user, 'audiobook');
  // The manager's /book endpoint contains tracked titles, not discoveries.
  // Browse canonical works with a catalogued audio edition independently of
  // the household's library. Explicit title/author and narrator searches keep
  // using the configured manager's lookup and recording metadata below.
  const browseAudioCatalog =
    audiobookEnabled &&
    !ebookEnabled &&
    !hasSearchQuery &&
    !authorQuery &&
    !narratorQuery &&
    (getSettings().readarr.some((server) =>
      readarrServiceSupportsFormat(server, 'audiobook')
    ) ||
      getSettings().readmeabook.enabled);
  const pageSizePerFormat = itemsPerPage;
  const sortByValue = requestedSortBy ?? (hasSearchQuery ? 'newest' : 'ranked');
  const sortAscending = sortByValue.endsWith('.asc');
  const sortByBase = sortByValue.replace(/\.(?:asc|desc)$/, '');
  const bookDiscoveryContext = {
    format:
      parsedFormat.value === 'audiobook'
        ? 'audiobook'
        : parsedFormat.value === 'ebook'
          ? 'book'
          : 'all',
    keyword: searchQuery || undefined,
    ...(narratorQuery ? { narrator: narratorQuery } : {}),
    page,
    pageSize: pageSizePerFormat,
    sort: sortByValue,
    genre: subjectQuery || undefined,
    firstPublishYear: firstPublishYear || undefined,
    language: language || undefined,
    minRating: parsedRatingNumber,
  };
  const queryParts = [
    hasSearchQuery
      ? toFieldedBooleanAndQuery(searchQuery, ['title', 'author', 'subject'])
      : subjectClause,
    ...(browseAudioCatalog ? ['format:(audio OR audiobook OR mp3)'] : []),
  ];

  if (hasSearchQuery && hasSubjectFilter) {
    queryParts.push(subjectClause);
  }
  if (authorQuery) {
    queryParts.push(toFieldedBooleanAndQuery(authorQuery, ['author']));
  }
  if (language) {
    queryParts.push(`language:${language}`);
  }
  if (sortByBase === 'trending') {
    queryParts.push('trending_score_hourly_sum:[1 TO *]');
  }
  if (firstPublishYear && firstPublishYear !== 'before-1970') {
    queryParts.push(`first_publish_year:${firstPublishYear}`);
  }
  queryParts.push(
    ...getOpenLibraryDateSortClauses({
      sortBy: sortByValue,
      browsing: !hasSearchQuery && !authorQuery,
      exactYear: !!firstPublishYear && firstPublishYear !== 'before-1970',
    })
  );

  // A match-all prefix combined with real clauses is much more expensive for
  // Open Library. Keep it only for an otherwise unfiltered catalog request.
  const query =
    [...queryParts, bookLanguageQuery()].filter(Boolean).join(' AND ') || '*:*';
  // The plain Trending row (no search or filters) drops very old and
  // coverless works so public-domain classics don't dominate it.
  const plainTrendingRow =
    sortByBase === 'trending' &&
    !hasSearchQuery &&
    !authorQuery &&
    !narratorQuery &&
    !hasSubjectFilter &&
    !firstPublishYear &&
    !language &&
    parsedRatingNumber === undefined;
  const needsLocalFiltering =
    hasSearchQuery ||
    parsedRatingNumber !== undefined ||
    firstPublishYear === 'before-1970' ||
    plainTrendingRow;
  // Catalogue records carry no library state of their own. Attach the media
  // row each one resolves to (one batched lookup per page, the same matching
  // /book/library uses) so clients can tell which books are already owned.
  const withBookMedia = async (books: BookResult[]): Promise<BookResult[]> => {
    if (!books.some((book) => !book.mediaInfo)) return books;
    try {
      const mediaByBookId = await findBookMediaForBookResults(
        books.filter((book) => !book.mediaInfo),
        req.user
      );
      return books.map((book) => {
        const media = book.mediaInfo ? undefined : mediaByBookId.get(book.id);
        return media ? { ...book, mediaInfo: media } : book;
      });
    } catch (error) {
      logger.debug('Book library state is unavailable for discovery', {
        label: 'Discover Books',
        ...getErrorLogFields(error),
      });
      return books;
    }
  };
  if (getSettings().metadataSettings.bookCatalogProvider === 'hardcover') {
    const bookshelfServers = getSettings().readarr.filter(
      (server) => server.backend !== 'bindery' && server.backend !== 'bookorbit'
    );
    const selectedFormat =
      parsedFormat.value === 'audiobook' || browseAudioCatalog
        ? 'audiobook'
        : parsedFormat.value === 'ebook'
          ? 'ebook'
          : undefined;
    if (bookshelfServers.length === 0) {
      return res.status(503).json({
        status: 503,
        message: 'Configure a Bookshelf catalog before selecting Hardcover.',
      });
    }
    const term = [searchQuery, authorQuery, narratorQuery]
      .filter(Boolean)
      .join(' ');
    try {
      let catalogBooks: BookResult[] = [];
      if (sortByBase === 'trending' && !term) {
        const targetServer =
          bookshelfServers.find(
            (server) =>
              server.isDefault &&
              (!selectedFormat ||
                readarrServiceSupportsFormat(server, selectedFormat))
          ) ?? bookshelfServers[0];
        if (targetServer) {
          const trending = await getHardcoverTrendingBooks({
            format: selectedFormat ?? 'all',
            serviceId: targetServer.id,
          });
          catalogBooks = trending?.results ?? [];
        }
      }
      if (!catalogBooks.length) {
        catalogBooks = await cachedSearchProvider(
          'hardcover-discover-books',
          [bookshelfServers.map((server) => server.id), term, selectedFormat],
          () =>
            searchBookshelfCatalogs(bookshelfServers, term, selectedFormat, {
              failOnAllUnavailable: true,
            }),
          BOOKSHELF_SEARCH_CACHE_TTL_MS
        );
      }
      const filteredBooks = sortBookshelfBooks(
        catalogBooks.filter(
          (book) =>
            isHardcoverBookId(book.id) &&
            allowedByCurrentContentPolicy(book) &&
            bookLanguageAllowed(book.languages) &&
            bookListingVisible(book, listedLanguages, searchQuery) &&
            (!searchQuery ||
              matchesAllSearchTerms(
                [book.title, book.author, ...(book.subjects ?? [])],
                searchQuery
              )) &&
            (!authorQuery ||
              matchesAllSearchTerms([book.author], authorQuery)) &&
            (!narratorQuery ||
              matchesAllSearchTerms(book.narrators ?? [], narratorQuery)) &&
            (!language || book.languages?.includes(language)) &&
            (parsedRatingNumber === undefined ||
              (book.ratingsAverage ?? 0) >= parsedRatingNumber) &&
            matchesSubject(book.subjects ?? []) &&
            (!firstPublishYear ||
              (firstPublishYear === 'before-1970'
                ? (book.firstPublishYear ?? Number.POSITIVE_INFINITY) < 1970
                : book.firstPublishYear === Number(firstPublishYear)))
        ),
        sortByValue
      );
      const offset = (page - 1) * itemsPerPage;
      const results = await withBookMedia(
        filteredBooks.slice(offset, offset + itemsPerPage)
      );
      learnFoundBooks(results);
      return res.status(200).json({
        page,
        totalPages: Math.max(Math.ceil(filteredBooks.length / itemsPerPage), 1),
        totalResults: filteredBooks.length,
        results,
      });
    } catch (error) {
      logger.warn('Hardcover book discovery is unavailable', {
        label: 'Discover Books',
        ...getErrorLogFields(error),
        discoveryContext: bookDiscoveryContext,
      });
      return res.status(503).json({
        status: 503,
        message: 'The selected Hardcover catalog is temporarily unavailable.',
      });
    }
  }
  if (
    (ebookEnabled || audiobookEnabled) &&
    sortByBase === 'trending' &&
    !hasSearchQuery &&
    !authorQuery &&
    !narratorQuery &&
    !hasSubjectFilter &&
    !firstPublishYear &&
    !language &&
    parsedRatingNumber === undefined
  ) {
    const bookshelfServers = getSettings().readarr.filter(
      (server) => server.backend !== 'bindery' && server.backend !== 'bookorbit'
    );
    const trendingFormat =
      parsedFormat.value === 'audiobook' ||
      browseAudioCatalog ||
      (!ebookEnabled && audiobookEnabled)
        ? 'audiobook'
        : parsedFormat.value === 'ebook' || (ebookEnabled && !audiobookEnabled)
          ? 'ebook'
          : 'all';
    const targetServer =
      trendingFormat !== 'all'
        ? (bookshelfServers.find(
            (server) =>
              server.isDefault &&
              readarrServiceSupportsFormat(server, trendingFormat)
          ) ??
          bookshelfServers.find((server) =>
            readarrServiceSupportsFormat(server, trendingFormat)
          ))
        : (bookshelfServers.find((server) => server.isDefault) ??
          bookshelfServers[0]);
    const hardcoverTrending =
      targetServer !== undefined
        ? await getHardcoverTrendingBooks({
            format: trendingFormat,
            serviceId: targetServer.id,
          })
        : null;
    if (hardcoverTrending) {
      const visibleResults = hardcoverTrending.results.filter((book) =>
        allowedByCurrentContentPolicy(book)
      );
      if (visibleResults.length > 0) {
        const pagedResults = visibleResults.slice(
          (page - 1) * itemsPerPage,
          page * itemsPerPage
        );
        const results = await withBookMedia(pagedResults);
        learnFoundBooks(results);
        return res.status(200).json({
          page,
          totalPages: Math.max(
            Math.ceil(visibleResults.length / itemsPerPage),
            1
          ),
          totalResults: visibleResults.length,
          results,
        });
      }
    }
  }
  const filterAndSortAudiobooks = (books: BookResult[]) =>
    sortBookshelfBooks(
      books.filter(
        (book) =>
          bookLanguageAllowed(book.languages) &&
          bookListingVisible(book, listedLanguages, listingQuery) &&
          (!searchQuery ||
            matchesAllSearchTerms(
              [book.title, book.author, ...(book.subjects ?? [])],
              searchQuery
            )) &&
          (!authorQuery || matchesAllSearchTerms([book.author], authorQuery)) &&
          (!narratorQuery ||
            matchesAllSearchTerms(book.narrators ?? [], narratorQuery)) &&
          matchesSubject(book.subjects ?? []) &&
          (!language || book.languages?.includes(language)) &&
          (parsedRatingNumber === undefined ||
            (book.ratingsAverage ?? 0) >= parsedRatingNumber) &&
          (!firstPublishYear ||
            (firstPublishYear === 'before-1970'
              ? (book.firstPublishYear ?? Number.POSITIVE_INFINITY) < 1970
              : book.firstPublishYear === Number(firstPublishYear)))
      ),
      sortByValue
    );
  const searchAudiobookResults = async (): Promise<BookResult[]> => {
    if (narratorQuery) {
      return filterAndSortAudiobooks(
        await searchBookshelfNarrators(getSettings().readarr, narratorQuery)
      );
    }
    if (!hasSearchQuery && !authorQuery) {
      return filterAndSortAudiobooks(
        await getBookshelfAudiobookLibrary(getSettings().readarr)
      );
    }
    let catalogError: unknown;
    let results: BookResult[] = [];
    try {
      const term = searchQuery || authorQuery;
      results = filterAndSortAudiobooks(
        await cachedSearchProvider(
          'bookshelf-audiobooks',
          [getSettings().readarr.map((server) => server.id), term],
          () =>
            searchBookshelfCatalogs(getSettings().readarr, term, 'audiobook', {
              failOnAllUnavailable: true,
            }),
          BOOKSHELF_SEARCH_CACHE_TTL_MS
        )
      );
    } catch (error) {
      catalogError = error;
    }
    if (results.length) return results;
    // Provider text search can fail or come back empty (ChaptarrNG's hosted
    // search outage) while the title is already in the audiobook catalogue.
    // Match the known catalogue locally; its library read goes through the
    // Bookshelf API cache and keeps the normal bookshelf ids for requests.
    try {
      results = filterAndSortAudiobooks(
        await getBookshelfAudiobookLibrary(getSettings().readarr)
      );
    } catch (libraryError) {
      if (catalogError) throw catalogError;
      logger.debug('Audiobook catalogue fallback search is unavailable', {
        label: 'Discover Books',
        ...getErrorLogFields(libraryError),
      });
      return [];
    }
    if (results.length) {
      if (catalogError) {
        logger.debug(
          'Audiobook catalog search failed; using known catalogue matches',
          {
            label: 'Discover Books',
            ...getErrorLogFields(catalogError),
            resultCount: results.length,
          }
        );
      }
      return results;
    }
    if (catalogError) throw catalogError;
    return results;
  };
  // Manager searches sort the complete matching set before paging. Browsing
  // uses Open Library's paged audio catalogue, so a slow library sync cannot
  // hold the discovery shelves open or limit them to already tracked authors.
  const audiobookSearchOutcome: Promise<{
    books: BookResult[];
    error?: unknown;
  }> =
    audiobookEnabled && !browseAudioCatalog
      ? searchAudiobookResults().then(
          (books) => ({ books }),
          (error: unknown) => ({ books: [] as BookResult[], error })
        )
      : Promise.resolve({ books: [] as BookResult[] });
  const providerWindow = needsLocalFiltering
    ? getProviderWindow(page, pageSizePerFormat, pageSizePerFormat)
    : undefined;
  const providerPage = providerWindow
    ? Math.floor(providerWindow.offset / providerWindow.limit) + 1
    : page;
  const providerLimit = providerWindow?.limit ?? itemsPerPage;

  if (!ebookEnabled && !browseAudioCatalog) {
    try {
      const outcome = await audiobookSearchOutcome;
      if ('error' in outcome) throw outcome.error;
      const books = outcome.books;
      const offset = (page - 1) * itemsPerPage;
      const resultCount = books.length;
      const results = await withBookMedia(
        books.slice(offset, offset + itemsPerPage)
      );
      learnFoundBooks(results);
      return res.status(200).json({
        page,
        totalPages: Math.max(Math.ceil(resultCount / itemsPerPage), 1),
        totalResults: resultCount,
        results,
      });
    } catch (error) {
      logger.error('Failed to search audiobook catalog', {
        label: 'Discover Books',
        ...getErrorLogFields(error),
        discoveryContext: bookDiscoveryContext,
      });
      return res.status(503).json({
        status: 503,
        message: 'The audiobook catalog is unavailable. Please try again.',
      });
    }
  }

  try {
    const openLibrarySort =
      sortByBase === 'ranked' &&
      !hasSearchQuery &&
      !hasSubjectFilter &&
      !authorQuery
        ? 'trending'
        : sortByValue === 'newest'
          ? 'new'
          : sortByValue === 'oldest'
            ? 'old'
            : sortByValue === 'random'
              ? 'random'
              : sortByBase === 'rating'
                ? 'rating'
                : sortByBase === 'editions'
                  ? 'editions'
                  : sortByBase === 'trending'
                    ? 'trending'
                    : undefined;
    const searchLang = language
      ? bookLanguageIso6391(language)
      : listingSearchLanguage(listedLanguages, req.locale);
    // a browse row (no search words): answered from the kept page when Open
    // Library is slow; searches keep the full deadline
    const browsingRow = !hasSearchQuery && !authorQuery && !narratorQuery;
    const rowKey = browsingRow
      ? JSON.stringify([
          query,
          providerPage,
          providerLimit,
          openLibrarySort ?? '',
          searchLang ?? '',
        ])
      : undefined;
    const keptRow = rowKey ? recallBookRow(rowKey) : undefined;
    const search = openLibrary.searchBooks({
      query,
      page: providerPage,
      limit: providerLimit,
      sort: openLibrarySort,
      lang: searchLang,
    });
    if (rowKey) {
      // a late answer still refreshes the kept page for the next visit
      search.then(
        (result) => rememberBookRow(rowKey, result),
        () => undefined
      );
    }
    const emptyDefaultFeed = (value: OpenLibrarySearchResponse) =>
      query === '*:*' && value.numFound === 0 && value.docs.length === 0;
    // an unfiltered home row with nothing kept can show the trending list
    // rather than an empty, failed shelf (not audiobook rows: the list
    // doesn't say which works have audio)
    const trendingAllowed =
      browsingRow &&
      !browseAudioCatalog &&
      page === 1 &&
      !hasSubjectFilter &&
      !firstPublishYear &&
      !language &&
      parsedRatingNumber === undefined;
    const tryTrending = async (
      error: unknown
    ): Promise<OpenLibrarySearchResponse | undefined> => {
      if (!trendingAllowed) return undefined;
      try {
        const trending = await openLibrary.getTrendingWorks('daily');
        if (!trending.docs.length) return undefined;
        if (rowKey) {
          rememberBookRow(rowKey, trending, BOOK_ROW_TRENDING_TTL_MS);
        }
        logger.warn('Open Library search failed; showing its trending list', {
          label: 'Discover Books',
          ...getErrorLogFields(error),
          discoveryContext: bookDiscoveryContext,
        });
        return trending;
      } catch {
        return undefined;
      }
    };
    const insteadOf = async (
      error: unknown
    ): Promise<OpenLibrarySearchResponse> => {
      if (keptRow) {
        logger.debug('Open Library is slow; serving the kept book row', {
          label: 'Discover Books',
          ...getErrorLogFields(error),
          discoveryContext: bookDiscoveryContext,
        });
        return keptRow;
      }
      const trending = await tryTrending(error);
      if (trending) return trending;
      throw error;
    };
    const settledSearch = (
      settled: PromiseSettledResult<OpenLibrarySearchResponse> | undefined
    ): Promise<OpenLibrarySearchResponse> => {
      if (settled?.status === 'rejected') return insteadOf(settled.reason);
      if (!settled || emptyDefaultFeed(settled.value))
        return insteadOf(
          new Error('Open Library returned an empty default discovery feed.')
        );
      return Promise.resolve(settled.value);
    };
    const timedOut = () =>
      new Error('Open Library book discovery request timed out.');
    const firstWait = browsingRow
      ? BOOK_ROW_TIMEOUT_MS
      : OPENLIBRARY_SINGLE_REQUEST_TIMEOUT_MS;
    const first = keptRow
      ? { timedOut: true as const, results: [] }
      : await settlePromisesWithin([search], firstWait);
    let books: OpenLibrarySearchResponse;
    if (!first.timedOut) {
      books = await settledSearch(first.results[0]);
    } else if (keptRow || !browsingRow) {
      books = await insteadOf(timedOut());
    } else {
      // nothing kept: the trending list, or else the row waits out the full
      // deadline for a slow but working catalog
      const trending = await tryTrending(timedOut());
      if (trending) {
        books = trending;
      } else {
        const rest = await settlePromisesWithin(
          [search],
          Math.max(0, OPENLIBRARY_SINGLE_REQUEST_TIMEOUT_MS - firstWait)
        );
        if (rest.timedOut) throw timedOut();
        books = await settledSearch(rest.results[0]);
      }
    }
    const dedupedDocs = dedupeBookDocs(books.docs).filter((doc) => {
      if (
        hasSearchQuery &&
        !matchesAllSearchTerms(
          [
            doc.title,
            doc.edition_title ?? '',
            ...(doc.author_name ?? []),
            ...(doc.subject ?? []),
          ],
          searchQuery
        )
      ) {
        return false;
      }

      if (
        parsedRatingNumber !== undefined &&
        (doc.ratings_average ?? 0) < parsedRatingNumber
      ) {
        return false;
      }

      if (
        firstPublishYear === 'before-1970' &&
        (doc.first_publish_year === undefined || doc.first_publish_year >= 1970)
      ) {
        return false;
      }

      if (
        plainTrendingRow &&
        (!doc.cover_i ||
          (typeof doc.first_publish_year === 'number' &&
            doc.first_publish_year < 1950))
      ) {
        return false;
      }

      return true;
    });
    const rankedDocs =
      sortByBase === 'ranked' && !hasSearchQuery
        ? shuffleRankedWindow(
            rankByQualityScore(
              [...dedupedDocs].sort(
                (a, b) => scoreBookDoc(b) - scoreBookDoc(a)
              ),
              scoreBookDoc,
              0.08,
              4,
              shuffleSeed
            ),
            shuffleSeed
          )
        : undefined;
    const sortedDocs = rankedDocs
      ? sortAscending
        ? [...rankedDocs].reverse()
        : rankedDocs
      : sortByValue === 'rating.asc'
        ? [...dedupedDocs].sort(
            (a, b) =>
              (a.ratings_average ?? Number.POSITIVE_INFINITY) -
              (b.ratings_average ?? Number.POSITIVE_INFINITY)
          )
        : sortByBase === 'editions' && sortAscending
          ? [...dedupedDocs].reverse()
          : sortByBase === 'random'
            ? shuffleRankedWindow(dedupedDocs, shuffleSeed, dedupedDocs.length)
            : dedupedDocs;
    const languageFilteredDocs = sortedDocs.flatMap((doc) => {
      const candidate = {
        title: doc.title,
        languages: doc.language,
        editionTitle: doc.edition_title,
        editionLanguages: doc.edition_language,
      };
      if (
        !bookLanguageAllowed(doc.language) ||
        !bookListingVisible(candidate, listedLanguages, listingQuery)
      )
        return [];
      // audio rows name the work, not the recording (below)
      if (browseAudioCatalog) return [doc];
      // the viewer's-language edition's title ("Poor Folk", not "Бедные люди")
      const title = localizedBookTitle(candidate, listedLanguages);
      return [title ? { ...doc, title } : doc];
    });
    const windowDocs = providerWindow
      ? languageFilteredDocs.slice(
          providerWindow.sliceStart,
          providerWindow.sliceEnd
        )
      : languageFilteredDocs;
    const pagedDocs = browseAudioCatalog
      ? await audioRowTitles(
          openLibrary,
          windowDocs,
          listedLanguages,
          searchLang
        )
      : windowDocs;
    const providerHasMore = providerPage * providerLimit < books.numFound;
    const mediaByOpenLibraryId = await findBookMediaForSearchDocs(
      pagedDocs,
      req.user
    );
    const audiobookOutcome = await audiobookSearchOutcome;
    if ('error' in audiobookOutcome) {
      logger.warn(
        'Audiobook catalog search failed during combined discovery.',
        {
          label: 'Discover Books',
          ...getErrorLogFields(audiobookOutcome.error),
          discoveryContext: bookDiscoveryContext,
        }
      );
    }
    const audiobookOffset = (page - 1) * itemsPerPage;
    const audiobookResults = await withBookMedia(
      audiobookOutcome.books.slice(
        audiobookOffset,
        audiobookOffset + itemsPerPage
      )
    );
    const audiobookTotalResults = audiobookOutcome.books.length;
    const openLibraryResults = pagedDocs.map((doc) => ({
      ...mapOpenLibrarySearchDoc(
        doc,
        mediaByOpenLibraryId.get(normalizeOpenLibraryWorkId(doc.key))
      ),
      ...(browseAudioCatalog
        ? {
            bookFormat: 'audiobook' as const,
            metadataSource: {
              name: 'Open Library',
              url: `https://openlibrary.org/works/${normalizeOpenLibraryWorkId(doc.key)}`,
            },
          }
        : {}),
      score:
        sortByBase === 'trending'
          ? (doc.trending_score_hourly_sum ?? scoreBookDoc(doc))
          : scoreBookDoc(doc),
    }));
    const results: BookResult[] = [];
    for (
      let index = 0;
      results.length < itemsPerPage &&
      (index < audiobookResults.length || index < openLibraryResults.length);
      index += 1
    ) {
      const audiobook = audiobookResults[index];
      const book = openLibraryResults[index];
      if (audiobook) results.push(audiobook);
      if (results.length < itemsPerPage && book) results.push(book);
    }
    const openLibraryTotalPages = needsLocalFiltering
      ? providerHasMore
        ? page + 1
        : page
      : Math.max(Math.ceil(books.numFound / itemsPerPage), 1);
    const openLibraryTotalResults = needsLocalFiltering
      ? providerHasMore
        ? page * itemsPerPage + 1
        : (page - 1) * itemsPerPage + pagedDocs.length
      : books.numFound;

    learnFoundBooks(results);
    return res.status(200).json({
      page,
      totalPages: Math.max(
        openLibraryTotalPages,
        Math.ceil(audiobookTotalResults / itemsPerPage),
        1
      ),
      totalResults: openLibraryTotalResults + audiobookTotalResults,
      results,
    });
  } catch (e) {
    const audiobookOutcome = await audiobookSearchOutcome;
    if (audiobookOutcome.books.length > 0) {
      const offset = (page - 1) * itemsPerPage;
      const results = await withBookMedia(
        audiobookOutcome.books.slice(offset, offset + itemsPerPage)
      );
      const audiobookTotalResults = audiobookOutcome.books.length;
      learnFoundBooks(results);
      logger.warn(
        'Open Library failed during combined discovery; returning audiobook results.',
        {
          label: 'Discover Books',
          ...getErrorLogFields(e),
          discoveryContext: bookDiscoveryContext,
        }
      );
      return res.status(200).json({
        page,
        totalPages: Math.max(
          Math.ceil(audiobookTotalResults / itemsPerPage),
          1
        ),
        totalResults: audiobookTotalResults,
        results,
      });
    }
    logger.error('Failed to fetch book discovery results', {
      label: 'Discover Books',
      ...getErrorLogFields(e),
      discoveryContext: bookDiscoveryContext,
    });
    return res.status(503).json({
      status: 503,
      message: getSettings().readarr.some(
        (server) =>
          audiobookEnabled &&
          server.backend !== 'bindery' &&
          server.backend !== 'bookorbit' &&
          readarrServiceSupportsFormat(server, 'audiobook')
      )
        ? 'Book discovery catalogs are unavailable right now. Please try again.'
        : 'Open Library, the service used for book searches, timed out or is unavailable. Please try again.',
    });
  }
});

// ---- Comics page (Lumen): works with editions, from AniList and the library ----

const comicLibraryFor = (user?: User) => {
  const apiKey = getSettings().main.comicVineApiKey;
  return listComicLibrary({
    user,
    lookupIndexed: lookupComicCatalogVolumes,
    lookupVolume: apiKey
      ? (id) => new ComicVineAPI(apiKey).getVolume(id)
      : undefined,
  });
};

// The western row is the same for everyone and the index changes only on a
// scan: its volumes are kept for five minutes like the AniList rows
const WESTERN_LANDING_TTL_MS = 5 * 60_000;
let westernLandingVolumes:
  { at: number; volumes: Promise<ComicVineVolumeResult[]> } | undefined;
const westernLanding = async (): Promise<ComicWork[]> => {
  const cached = westernLandingVolumes;
  if (!cached || Date.now() - cached.at >= WESTERN_LANDING_TTL_MS) {
    const entry = {
      at: Date.now(),
      volumes: loadWesternLandingVolumes(),
    };
    westernLandingVolumes = entry;
    // a failed read isn't kept: the next view tries again
    entry.volumes.catch(() => {
      if (westernLandingVolumes === entry) westernLandingVolumes = undefined;
    });
    return westernWorksFromVolumes(await entry.volumes);
  }
  return westernWorksFromVolumes(await cached.volumes);
};
const loadWesternLandingVolumes = async (): Promise<
  ComicVineVolumeResult[]
> => {
  const recent = await browseComicCatalogIndex({
    publishers: MAJOR_WESTERN_PUBLISHERS,
    sinceYear: new Date().getFullYear() - 3,
    minIssues: 3,
    sort: 'newest',
    page: 1,
    limit: 20,
    // the landing row shows no total
    withTotal: false,
  });
  // a first index scan reaches recent volumes last: modern long runs meanwhile
  const volumes =
    recent.results.length >= 8
      ? recent.results
      : (
          await browseComicCatalogIndex({
            publishers: MAJOR_WESTERN_PUBLISHERS,
            sinceYear: 2010,
            minIssues: 12,
            sort: 'issues',
            page: 1,
            limit: 20,
            withTotal: false,
          })
        ).results;
  return volumes;
};

discoverRoutes.get('/comics/landing', async (req, res) => {
  const comicVineConfigured = !!getSettings().main.comicVineApiKey;
  try {
    const library = await comicLibraryFor(req.user).catch((error) => {
      logger.warn('Could not list the comic library', {
        label: 'Discover Comics',
        ...getErrorLogFields(error),
      });
      return [] as ComicWork[];
    });
    const landing = await buildComicLanding({
      user: req.user,
      library,
      western: comicVineConfigured ? westernLanding : undefined,
    });
    return res.status(200).json({
      ...landing,
      genres: MANGA_GENRES,
      publishers: MAJOR_WESTERN_PUBLISHERS,
      comicVineConfigured,
    });
  } catch (e) {
    logger.error('Failed to build the comics landing page', {
      label: 'Discover Comics',
      ...getErrorLogFields(e),
    });
    return res.status(503).json({
      status: 503,
      message: 'Comics are unavailable right now. Please try again.',
    });
  }
});

const MANGA_SORTS: MangaSort[] = ['trending', 'popular', 'newest', 'title'];

discoverRoutes.get('/comics/browse', async (req, res) => {
  const page = parsePositiveInt(req.query.page, 1, 500);
  const perPage = 20;
  const type = req.query.type === 'comic' ? 'comic' : 'manga';
  const show =
    req.query.show === 'library' || req.query.show === 'requested'
      ? req.query.show
      : undefined;
  const sortParam = typeof req.query.sort === 'string' ? req.query.sort : '';
  const genres = (typeof req.query.genre === 'string' ? req.query.genre : '')
    .split(',')
    .map((g) => g.trim())
    .filter((g) => MANGA_GENRES.includes(g));
  const status =
    req.query.status === 'ongoing'
      ? 'RELEASING'
      : req.query.status === 'finished'
        ? 'FINISHED'
        : undefined;
  const publisher =
    typeof req.query.publisher === 'string' &&
    MAJOR_WESTERN_PUBLISHERS.includes(req.query.publisher)
      ? req.query.publisher
      : undefined;
  try {
    if (show) {
      // what's in the library or asked for: one page, filtered here
      const library = await comicLibraryFor(req.user);
      const results = library.filter((work) => {
        const s = work.mediaInfo?.status;
        const have =
          s === MediaStatus.AVAILABLE || s === MediaStatus.PARTIALLY_AVAILABLE;
        // asked for and not complete yet: nothing in, downloading, or some volumes still missing
        const asked =
          s === MediaStatus.PENDING ||
          s === MediaStatus.PROCESSING ||
          s === MediaStatus.PARTIALLY_AVAILABLE;
        if (show === 'library' ? !have : !asked) return false;
        if (req.query.type === 'manga' && work.kind !== 'manga') return false;
        if (req.query.type === 'comic' && work.kind !== 'comic') return false;
        if (publisher && work.publisher !== publisher) return false;
        if (
          genres.length &&
          !genres.every((g) => work.genres?.includes(g) ?? false)
        )
          return false;
        return true;
      });
      return res.status(200).json({
        page: 1,
        totalPages: 1,
        totalResults: results.length,
        results,
      });
    }
    if (type === 'comic') {
      if (!getSettings().main.comicVineApiKey) {
        return res.status(200).json({
          page: 1,
          totalPages: 0,
          totalResults: 0,
          results: [],
          comicVineConfigured: false,
        });
      }
      const sort =
        sortParam === 'newest' || sortParam === 'title' ? sortParam : 'issues';
      const indexed = await browseComicCatalogIndex({
        publishers: publisher ? undefined : MAJOR_WESTERN_PUBLISHERS,
        publisher,
        sort,
        minIssues: sort === 'issues' ? undefined : 2,
        page,
        limit: perPage,
      });
      const works = westernWorksFromVolumes(indexed.results);
      const media = await findComicMediaByComicVineIds(
        works.flatMap((w) => w.editions.map((e) => Number(e.id))),
        req.user
      );
      return res.status(200).json({
        page,
        totalPages: Math.ceil(indexed.totalResults / perPage),
        totalResults: indexed.totalResults,
        results: works.map((w) => withWorkMedia(w, media)),
        indexing: indexed.indexing,
      });
    }
    const sort = MANGA_SORTS.includes(sortParam as MangaSort)
      ? (sortParam as MangaSort)
      : 'popular';
    const library = await comicLibraryFor(req.user).catch(
      () => [] as ComicWork[]
    );
    const answer = await browseMangaWorks({
      sort,
      genres: genres.length ? genres : undefined,
      status,
      page,
      perPage,
      library,
      user: req.user,
    });
    return res.status(200).json({
      page,
      totalPages: answer.hasNextPage ? page + 1 : page,
      totalResults: (page - 1) * perPage + answer.results.length,
      results: answer.results,
    });
  } catch (e) {
    logger.error('Failed to browse comics', {
      label: 'Discover Comics',
      ...getErrorLogFields(e),
    });
    return res.status(503).json({
      status: 503,
      message:
        type === 'manga' &&
        /anilist|timeout|timed out|ECONN|ETIMEDOUT|socket hang up|\b429\b|\b5\d\d\b/i.test(
          e instanceof Error ? e.message : String(e)
        )
          ? 'AniList, the service used for manga, timed out or is unavailable. Please try again.'
          : 'Comics are unavailable right now. Please try again.',
    });
  }
});

discoverRoutes.get('/comics', async (req, res) => {
  const { comicVineApiKey } = getSettings().main;
  if (!comicVineApiKey) {
    return res.status(200).json({
      page: 1,
      totalPages: 0,
      totalResults: 0,
      results: [],
      comicVineConfigured: false,
    });
  }

  const itemsPerPage = 20;
  const page = parsePositiveInt(req.query.page, 1, 500);
  const parsedSearchQuery = parseOptionalDiscoverString(
    req.query.query,
    'Query'
  );
  if ('error' in parsedSearchQuery) {
    return res
      .status(400)
      .json({ status: 400, message: parsedSearchQuery.error });
  }
  const query = parsedSearchQuery.value?.trim() ?? '';
  const parsedPublisher = parseOptionalDiscoverString(
    req.query.publisher,
    'Publisher',
    128
  );
  const parseIntegerFilter = (
    value: unknown,
    fieldName: string,
    minimum: number,
    maximum: number
  ): { value?: number; error?: string } => {
    if (value === undefined) return {};
    if (
      typeof value !== 'string' ||
      !/^\d{1,6}$/.test(value) ||
      Number(value) < minimum ||
      Number(value) > maximum
    ) {
      return {
        error: `${fieldName} must be between ${minimum} and ${maximum}.`,
      };
    }
    return { value: Number(value) };
  };
  const startYear = parseIntegerFilter(
    req.query.startYear,
    'Start year',
    1800,
    2200
  );
  const minIssues = parseIntegerFilter(
    req.query.minIssues,
    'Minimum issues',
    0,
    100000
  );
  const maxIssues = parseIntegerFilter(
    req.query.maxIssues,
    'Maximum issues',
    0,
    100000
  );
  if (
    'error' in parsedPublisher ||
    startYear.error ||
    minIssues.error ||
    maxIssues.error ||
    (minIssues.value !== undefined &&
      maxIssues.value !== undefined &&
      minIssues.value > maxIssues.value)
  ) {
    return res.status(400).json({
      status: 400,
      message:
        ('error' in parsedPublisher && parsedPublisher.error) ||
        startYear.error ||
        minIssues.error ||
        maxIssues.error ||
        'Minimum issues cannot exceed maximum issues.',
    });
  }
  const publisher = parsedPublisher.value?.trim() || undefined;
  const hasMetadataFilters =
    publisher !== undefined ||
    startYear.value !== undefined ||
    minIssues.value !== undefined ||
    maxIssues.value !== undefined;

  try {
    // User-selected filters (or a bare browse with no query) use the indexed
    // catalog; this does not gate authorization or change which catalog data
    // the route can expose.
    if (hasMetadataFilters || !query) {
      const scan = await getComicCatalogIndexStatus();
      if (scan.completeGeneration === 0) {
        return res.status(200).json({
          page: 1,
          totalPages: 0,
          totalResults: 0,
          results: [],
          comicVineConfigured: true,
          indexing: true,
          indexedResults: scan.indexedResults,
          expectedResults: scan.totalResults,
          indexError: scan.lastError,
        });
      }
      const indexed = await searchComicCatalogIndex(scan.completeGeneration, {
        query: query || '*',
        publisher,
        startYear: startYear.value,
        minIssues: minIssues.value,
        maxIssues: maxIssues.value,
        page,
        limit: itemsPerPage,
      });
      const mediaByComicVineId = await findComicMediaByComicVineIds(
        indexed.results.map((volume) => volume.id),
        req.user
      );
      return res.status(200).json({
        page,
        totalPages: Math.ceil(indexed.totalResults / itemsPerPage),
        totalResults: indexed.totalResults,
        results: indexed.results.map((volume) =>
          mapComicVineVolumeResult(volume, mediaByComicVineId.get(volume.id))
        ),
        comicVineConfigured: true,
        indexing: false,
        lastIndexedAt: scan.lastCompletedAt,
      });
    }
    const comicVine = new ComicVineAPI(comicVineApiKey);
    const response = await comicVine.searchVolumes({
      query,
      page,
      limit: itemsPerPage,
    });
    if (req.query.group === 'works') {
      // One card per work, editions inside (Lumen's search and Comics page)
      const works = await buildComicWorkSearch({
        query,
        page,
        comicVine,
        volumes: response.results,
        user: req.user,
      });
      // what was found becomes suggestable (Lumen searches comics here)
      learnSearchResults(
        works.results.slice(0, 20) as unknown as Record<string, unknown>[]
      );
      return res.status(200).json({
        page,
        totalPages: Math.max(
          Math.ceil(response.number_of_total_results / itemsPerPage),
          1
        ),
        totalResults: response.number_of_total_results + works.mangaResults,
        results: works.results,
        comicVineConfigured: true,
      });
    }
    // Manga: AniList finds the series, ComicVine its English edition; merged
    // into the first page (see buildComicSearchResults).
    const { results, mangaResults } = await buildComicSearchResults({
      query,
      page,
      comicVine,
      volumes: response.results,
      user: req.user,
    });
    learnSearchResults(
      results.slice(0, 20) as unknown as Record<string, unknown>[]
    );

    return res.status(200).json({
      page,
      totalPages: Math.max(
        Math.ceil(response.number_of_total_results / itemsPerPage),
        1
      ),
      totalResults: response.number_of_total_results + mangaResults,
      results,
      comicVineConfigured: true,
    });
  } catch (e) {
    logger.error('Failed to fetch comic discovery results', {
      label: 'Discover Comics',
      ...getErrorLogFields(e),
    });
    return res.status(503).json({
      status: 503,
      message:
        'ComicVine, the service used for comic searches, timed out or is unavailable. Please try again.',
    });
  }
});

discoverRoutes.get('/sports', async (req, res) => {
  if (!isUserMediaCategoryEnabled(req.user, 'sports')) {
    return res.status(404).json({ status: 404, message: 'Not found.' });
  }

  const parsedQuery = parseOptionalDiscoverString(
    req.query.query,
    'Query',
    MAX_DISCOVER_QUERY_LENGTH
  );
  if ('error' in parsedQuery) {
    return res.status(400).json({ status: 400, message: parsedQuery.error });
  }

  const query = parsedQuery.value?.trim() ?? '';
  const page = parsePositiveInt(req.query.page, 1, 500);
  const itemsPerPage = 20;
  const settings = getExternalRuntimeConfig();
  const service =
    settings.sportarr.find((instance) => instance.isDefault) ??
    settings.sportarr[0];

  if (!service) {
    return res.status(503).json({
      status: 503,
      message: 'Connect Sportarr in Settings > Services to browse leagues.',
    });
  }
  if (!query) {
    return res.status(200).json({
      page,
      totalPages: 0,
      totalResults: 0,
      results: [],
    });
  }

  try {
    const { leagues, library } = await runWithServarrServiceSnapshot(
      'sportarr',
      service,
      async (current) => {
        const api = new SportarrAPI({
          url: SportarrAPI.buildUrl(current, '/api'),
          apiKey: current.apiKey,
        });
        const [catalog, existing] = await Promise.all([
          api.getLeaguesByTitle(query),
          api.getLibraryLeagues(),
        ]);
        return { leagues: catalog, library: existing };
      }
    );
    const libraryByExternalId = new Map(
      library.map((league) => [league.externalId, league])
    );
    const libraryAwareLeagues = leagues.map((league) => {
      const libraryLeague = libraryByExternalId.get(league.externalId);
      return libraryLeague ? { ...league, ...libraryLeague } : league;
    });
    const uniqueLeagues = [
      ...new Map(
        libraryAwareLeagues.map((league) => [league.externalId, league])
      ).values(),
    ];
    const totalResults = uniqueLeagues.length;
    const pageItems = uniqueLeagues.slice(
      (page - 1) * itemsPerPage,
      page * itemsPerPage
    );
    const identifiers = pageItems.length
      ? await getRepository(MediaIdentifier).find({
          where: {
            provider: MediaIdentifierProvider.SPORTARR,
            value: In(pageItems.map((league) => league.externalId)),
          },
          relations: { media: true },
          relationLoadStrategy: 'query',
        })
      : [];
    const mediaByExternalId = new Map(
      identifiers
        .filter(
          (identifier) => identifier.media?.mediaType === MediaType.SPORTS
        )
        .map((identifier) => [identifier.value, identifier.media])
    );
    const hydratedMedia = await hydrateMediaSummaryRelations(
      [...mediaByExternalId.values()],
      req.user
    );
    const hydratedById = new Map(
      hydratedMedia.map((media) => [media.id, media])
    );
    const results = pageItems.map((league) => {
      const media = mediaByExternalId.get(league.externalId);
      return mapSportarrLeague(
        league,
        media ? hydratedById.get(media.id) : undefined,
        service.id
      );
    });

    return res.status(200).json({
      page,
      totalPages: Math.ceil(totalResults / itemsPerPage),
      totalResults,
      results: filterEntityResponse(results, req.user),
    });
  } catch (error) {
    logger.warn('Failed to search Sportarr leagues', {
      label: 'Discover Sports',
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    return res.status(503).json({
      status: 503,
      message: 'Sportarr is unavailable. Try again shortly.',
    });
  }
});

discoverRoutes.get('/magazines', async (req, res) => {
  const parsedSearchQuery = parseOptionalDiscoverString(
    req.query.query,
    'Query',
    256
  );
  if ('error' in parsedSearchQuery) {
    return res
      .status(400)
      .json({ status: 400, message: parsedSearchQuery.error });
  }
  const query = parsedSearchQuery.value?.trim().toLowerCase() ?? '';
  const publicQuery = parsedSearchQuery.value?.trim() ?? '';
  const catalog = req.query.catalog ?? 'tracked';
  if (catalog !== 'tracked' && catalog !== 'public') {
    return res
      .status(400)
      .json({ status: 400, message: 'Catalog must be tracked or public.' });
  }
  const page = parsePositiveInt(req.query.page, 1, 500);
  const itemsPerPage = 20;
  const settings = getExternalRuntimeConfig();

  if (catalog === 'public') {
    if (!publicQuery) {
      return res
        .status(200)
        .json({ page, totalPages: 0, totalResults: 0, results: [] });
    }

    const googleBooksApiKey = getSettings().main.googleBooksApiKey?.trim();
    if (!googleBooksApiKey) {
      return res.status(503).json({
        status: 503,
        message:
          'Public magazine search requires a Google Books API key. Configure it in Settings > Main.',
      });
    }

    try {
      const response = await new GoogleBooksAPI(
        googleBooksApiKey
      ).searchMagazines({
        query: publicQuery,
        page,
        limit: itemsPerPage,
      });
      const mediaByTitle = await findMagazineMediaByTitles(
        response.results.map((magazine) => magazine.title),
        req.user
      );
      const results = response.results.map((magazine) => {
        const media = mediaByTitle.get(normalizeMagazineTitle(magazine.title));
        return mapGoogleBooksMagazine(
          magazine,
          media,
          settings.lazylibrarian.length > 0
        );
      });

      return res.status(200).json({
        page,
        totalPages: Math.max(
          Math.ceil(response.totalItems / itemsPerPage),
          response.totalItems > 0 ? 1 : 0
        ),
        totalResults: response.totalItems,
        results: filterEntityResponse(results, req.user),
      });
    } catch (error) {
      logger.error('Failed to fetch public magazine discovery results', {
        label: 'Discover Magazines',
        ...getErrorLogFields(error),
      });
      return res.status(503).json({
        status: 503,
        message: 'Google Books is unavailable. Try again shortly.',
      });
    }
  }

  if (settings.lazylibrarian.length === 0) {
    return res
      .status(200)
      .json({ page, totalPages: 0, totalResults: 0, results: [] });
  }

  try {
    const magazinesByTitle = new Map<
      string,
      Awaited<ReturnType<LazyLibrarianAPI['getMagazines']>>[number] & {
        serviceId: number;
      }
    >();
    const configuredServices = [...settings.lazylibrarian];
    type MagazineCatalogOutcome =
      | {
          status: 'fulfilled';
          index: number;
          serviceId: number;
          value: (Awaited<
            ReturnType<LazyLibrarianAPI['getMagazines']>
          >[number] & {
            serviceId: number;
          })[];
        }
      | {
          status: 'rejected';
          index: number;
          serviceId: number;
          reason: unknown;
        };
    const completedCatalogs: MagazineCatalogOutcome[] = [];
    let nextService = 0;
    let deadlineReached = false;
    const lookupSignal = AbortSignal.timeout(
      MAGAZINE_CATALOG_LOOKUP_TIMEOUT_MS - 1_000
    );
    const workers = Array.from(
      { length: Math.min(2, configuredServices.length) },
      async () => {
        while (
          !deadlineReached &&
          !lookupSignal.aborted &&
          nextService < configuredServices.length
        ) {
          const index = nextService++;
          const service = configuredServices[index];
          try {
            const magazines = await runWithServarrServiceSnapshot(
              'lazylibrarian',
              service,
              async (current) =>
                (
                  await new LazyLibrarianAPI({
                    url: LazyLibrarianAPI.buildUrl(current),
                    apiKey: current.apiKey,
                  }).getMagazines(lookupSignal)
                ).map((magazine) => ({ ...magazine, serviceId: current.id }))
            );
            completedCatalogs.push({
              status: 'fulfilled',
              index,
              serviceId: service.id,
              value: magazines,
            });
          } catch (reason) {
            completedCatalogs.push({
              status: 'rejected',
              index,
              serviceId: service.id,
              reason,
            });
          }
        }
      }
    );
    const { timedOut } = await settlePromisesWithin(
      [Promise.all(workers)],
      MAGAZINE_CATALOG_LOOKUP_TIMEOUT_MS
    );
    deadlineReached = true;
    const lookupTimedOut = timedOut || lookupSignal.aborted;
    const catalogs = [...completedCatalogs].sort(
      (left, right) => left.index - right.index
    );
    if (lookupTimedOut) {
      logger.warn('Magazine catalog discovery reached its service deadline', {
        label: 'Discover Magazines',
        timeoutMs: MAGAZINE_CATALOG_LOOKUP_TIMEOUT_MS,
        completedServices: catalogs.length,
        configuredServices: configuredServices.length,
      });
    }
    let availableCatalogs = 0;
    for (const catalog of catalogs) {
      if (catalog.status === 'rejected') {
        logger.warn('Failed to fetch a LazyLibrarian magazine catalog', {
          label: 'Discover Magazines',
          serviceId: catalog.serviceId,
          ...getErrorLogFields(catalog.reason),
        });
        continue;
      }
      availableCatalogs += 1;
      for (const magazine of catalog.value) {
        const key = normalizeMagazineTitle(magazine.title);
        if (key && !magazinesByTitle.has(key)) {
          magazinesByTitle.set(key, magazine);
        }
      }
    }
    if (availableCatalogs === 0) {
      throw new Error('All LazyLibrarian magazine catalogs are unavailable.');
    }

    const matched = [...magazinesByTitle.entries()]
      .filter(([key, magazine]) =>
        query ? `${magazine.title.toLowerCase()} ${key}`.includes(query) : true
      )
      .sort((left, right) => left[1].title.localeCompare(right[1].title));
    const pageItems = matched.slice(
      (page - 1) * itemsPerPage,
      page * itemsPerPage
    );
    const identifiers = pageItems.length
      ? await getRepository(MediaIdentifier).find({
          where: {
            provider: MediaIdentifierProvider.LAZYLIBRARIAN,
            value: In(pageItems.map(([key]) => key)),
          },
          relations: { media: true },
          relationLoadStrategy: 'query',
        })
      : [];
    const mediaByTitle = new Map(
      identifiers
        .filter(
          (identifier) => identifier.media?.mediaType === MediaType.MAGAZINE
        )
        .map((identifier) => [identifier.value, identifier.media])
    );
    const hydratedMedia = await hydrateMediaSummaryRelations(
      [...mediaByTitle.values()],
      req.user
    );
    const hydratedById = new Map(
      hydratedMedia.map((media) => [media.id, media])
    );
    const results = pageItems.map(([key, magazine]) =>
      mapLazyLibrarianMagazine(
        magazine,
        [],
        mediaByTitle.get(key)
          ? hydratedById.get(mediaByTitle.get(key)!.id)
          : undefined,
        magazine.serviceId
      )
    );

    return res.status(200).json({
      page,
      totalPages: Math.max(Math.ceil(matched.length / itemsPerPage), 1),
      totalResults: matched.length,
      results: filterEntityResponse(results, req.user),
    });
  } catch (error) {
    logger.error('Failed to fetch magazine discovery results', {
      label: 'Discover Magazines',
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    return res.status(503).json({
      status: 503,
      message: 'LazyLibrarian is unavailable. Try again shortly.',
    });
  }
});

discoverRoutes.get<Record<string, unknown>, WatchlistResponse>(
  '/watchlist',
  async (req, res, next) => {
    const userRepository = getRepository(User);
    const itemsPerPage = 20;
    const page = parsePositiveInt(req.query.page, 1, 500);
    const filters = watchlistFiltersSchema.safeParse(req.query);
    if (!filters.success) {
      return next({ status: 400, message: 'Invalid watchlist filters.' });
    }

    try {
      return await runUserSecurityMutation(req.user!.id, async () => {
        const activeUser = await userRepository.findOne({
          where: { id: req.user!.id },
          select: { id: true, plexToken: true, passwordChangedAt: true },
        });
        if (
          !activeUser ||
          (req.session?.userId === activeUser.id &&
            !isUserSessionCredentialVersionCurrent(
              activeUser,
              req.session.credentialVersion
            ))
        ) {
          throw new UserMutationActorUnauthorizedError();
        }

        const watchlist = await getCombinedWatchlist({
          userId: activeUser.id,
          plexToken: activeUser.plexToken,
          page,
          itemsPerPage,
          filters: filters.data,
        });
        const videoItems = watchlist.results.flatMap((item) =>
          item.mediaType === MediaType.MOVIE || item.mediaType === MediaType.TV
            ? [
                {
                  id: item.tmdbId ?? item.id,
                  mediaType: item.mediaType as MediaType.MOVIE | MediaType.TV,
                },
              ]
            : []
        );
        const allowedVideoItems = await filterVideoItemsForUser(
          new TheMovieDb(),
          activeUser.id,
          videoItems
        );
        const allowedVideoKeys = new Set(
          allowedVideoItems.map((item) => `${item.mediaType}:${item.id}`)
        );
        watchlist.results = watchlist.results.filter(
          (item) =>
            (item.mediaType !== MediaType.MOVIE &&
              item.mediaType !== MediaType.TV) ||
            allowedVideoKeys.has(`${item.mediaType}:${item.tmdbId ?? item.id}`)
        );

        return res.json(watchlist);
      });
    } catch (error) {
      if (error instanceof UserMutationActorUnauthorizedError) {
        return res.status(403).json({
          page: 1,
          totalPages: 1,
          totalResults: 0,
          filtersSupported: false,
          results: [],
        });
      }
      throw error;
    }
  }
);

export default discoverRoutes;
