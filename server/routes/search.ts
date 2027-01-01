import ComicVineAPI from '@server/api/comicvine';
import CoverArtArchive from '@server/api/coverartarchive';
import LazyLibrarianAPI, {
  type LazyLibrarianMagazine,
} from '@server/api/lazylibrarian';
import MetronAPI from '@server/api/metron';
import MusicBrainz, { escapeMusicBrainzQuery } from '@server/api/musicbrainz';
import OpenLibraryAPI from '@server/api/openlibrary';
import TheAudioDb from '@server/api/theaudiodb';
import TheMovieDb from '@server/api/themoviedb';
import TmdbPersonMapper from '@server/api/themoviedb/personMapper';
import { MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import MetadataAlbum from '@server/entity/MetadataAlbum';
import MetadataArtist from '@server/entity/MetadataArtist';
import {
  aurralCatalogConfigured,
  searchAlbumsPreferAurral,
  searchArtistsPreferAurral,
} from '@server/lib/aurralCatalogSearch';
import {
  bookLanguageAllowed,
  bookLanguageQuery,
  bookListingVisible,
  listingBookLanguages,
  listingSearchLanguage,
  localizedBookTitle,
} from '@server/lib/bookLanguagePolicy';
import {
  findBookMediaForBookResults,
  findBookMediaForSearchDocs,
} from '@server/lib/bookMediaMatcher';
import { findComicMediaByComicVineIds } from '@server/lib/comicMediaMatcher';
import {
  normalizeMusicBrainzId,
  normalizeOpenLibraryWorkId,
} from '@server/lib/externalIds';
import {
  getExternalRuntimeConfig,
  type ExternalRuntimeConfig,
} from '@server/lib/externalRuntimeConfig';
import { normalizeMagazineTitle } from '@server/lib/magazineIdentity';
import { findMagazineMediaByTitles } from '@server/lib/magazineMediaMatcher';
import {
  loadDefaultCheckedAlbums,
  markOwnedAlbumResults,
} from '@server/lib/musicOwnedSongs';
import {
  getAvailableMusicQualities,
  getMusicQualityStatuses,
} from '@server/lib/musicQualityAvailability';
import { Permission } from '@server/lib/permissions';
import {
  findSearchProvider,
  type CombinedSearchResponse,
} from '@server/lib/search';
import { enrichSearchCredits } from '@server/lib/searchCredits';
import {
  mediaTypesForHint,
  parseSearchIntent,
  publicSearchIntent,
  type SearchIntent,
} from '@server/lib/searchIntent';
import {
  intentNeedsVideoLookup,
  resolveVideoIntent,
  type IntentTopResult,
} from '@server/lib/searchIntentResolver';
import {
  BOOKSHELF_SEARCH_CACHE_TTL_MS,
  cachedSearchProvider,
} from '@server/lib/searchProviderCache';
import {
  leadingSectionsForResults,
  MUSIC_RESULT_TYPES,
  rankSearchResults,
  textMatchScore,
  titleAndCreatorScore,
  tokenizeSearchText,
  topResultPriority,
  wordMatchScore,
  type RankableResult,
} from '@server/lib/searchRanking';
import {
  correctSearchQuery,
  dictionaryEntriesStale,
  ensureLibraryIndex,
  learnSearchResults,
  matchSuggestions,
  popularEntriesStale,
  setDictionaryEntries,
  setPopularEntries,
  SUGGEST_MEDIA_TYPES,
  type SuggestEntry,
  type SuggestionMatch,
} from '@server/lib/searchSuggest';
import {
  SUGGEST_LIVE_BUDGET_MS,
  suggestFromAurral,
  suggestFromOpenLibrary,
} from '@server/lib/searchSuggestLive';
import { runWithServarrServiceSnapshot } from '@server/lib/serviceAdmission';
import { getSettings } from '@server/lib/settings';
import { isUserMediaCategoryEnabled } from '@server/lib/userMediaCategories';
import {
  filterVideoResultsByMaturityPolicy,
  getUserVideoMaturityPolicy,
  type UserVideoMaturityPolicy,
} from '@server/lib/videoMaturityPolicy';
import logger from '@server/logger';
import {
  mapOpenLibraryAuthorSearchDoc,
  mapOpenLibrarySearchDoc,
  type AuthorResult,
} from '@server/models/Book';
import { mapComicVineVolumeResult } from '@server/models/Comic';
import { mapLazyLibrarianMagazine } from '@server/models/Magazine';
import {
  mapArtistResult,
  mapPersonResult,
  mapSearchResults,
} from '@server/models/Search';
import { searchPodcastShows } from '@server/routes/podcast';
import { trackBackgroundTask } from '@server/utils/backgroundTasks';
import {
  isHardcoverAuthorId,
  isHardcoverBookId,
  searchBookshelfAuthors,
  searchBookshelfCatalogs,
} from '@server/utils/bookshelfCatalog';
import { settlePromisesWithin } from '@server/utils/concurrency';
import { getHttpErrorDetails } from '@server/utils/httpError';
import {
  buildArtistAutocompleteQuery,
  buildMusicAlbumSearchQuery,
  parseMusicSearchFilters,
} from '@server/utils/musicSearchFilters';
import { parsePositiveInt } from '@server/utils/pagination';
import {
  isReadarrBackend,
  readarrServiceSupportsFormat,
} from '@server/utils/readarrService';
import {
  matchesAllSearchTerms,
  toFieldedBooleanAndQuery,
  toMusicAlbumRefinementQuery,
} from '@server/utils/searchTerms';
import {
  parseBoundedString,
  parseOptionalAllowedString,
  parseOptionalBoundedString,
  parseOptionalLanguage,
} from '@server/utils/validation';
import axios from 'axios';
import type { Request, Response } from 'express';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { In } from 'typeorm';

const searchRoutes = Router();
const MAX_SEARCH_QUERY_LENGTH = 256;

/**
 * Searches ComicVine, then Metron when ComicVine throws or reports a failed
 * status. Metron results carry ComicVine IDs, so they flow into the same
 * request path. Detail pages still require ComicVine.
 */
export const searchComicVolumes = async ({
  comicVine,
  metron,
  query,
  page,
}: {
  comicVine: ComicVineAPI;
  metron?: MetronAPI;
  query: string;
  page: number;
}): Promise<Awaited<ReturnType<ComicVineAPI['searchVolumes']>>> => {
  const fallback = () =>
    metron ? metron.searchVolumes({ query, page, limit: 20 }) : undefined;
  try {
    const response = await comicVine.searchVolumes({ query, page, limit: 20 });
    if (response.status_code !== 1) {
      return (await fallback()) ?? response;
    }
    return response;
  } catch (error) {
    const replacement = await fallback();
    if (replacement) {
      return replacement;
    }
    throw error;
  }
};

export const SEARCH_RATE_LIMIT = {
  windowMs: 60 * 1000,
  limit: 30,
} as const;
export const MAX_SEARCH_RESULTS_PER_PROVIDER = 20;
export const MAX_COMBINED_SEARCH_RESULTS = 100;
export const SEARCH_PROVIDER_TIMEOUT_MS = 5_000;
export const BOOK_SEARCH_PROVIDER_TIMEOUT_MS = 15_000;
// "All" search: once TMDB and the local catalogs have answered, the public
// catalogs (MusicBrainz, Open Library, ComicVine) get this much longer instead
// of holding every search to the full deadline when one of them is slow. A
// late answer still lands in the provider cache for the next search.
export const ALL_SEARCH_GRACE_MS = 1_500;
// TMDB, Bookshelf books, Bookshelf authors, LazyLibrarian, TMDB collections
const ALL_SEARCH_PRIMARY_PROVIDERS = [0, 4, 6, 8, 9];

/**
 * Provider groups of the streamed search. Each group is searched on its own
 * and answers as soon as its providers do, so slow catalogs (books, music,
 * comics) never hold back the fast ones (TMDB).
 */
export const SEARCH_GROUPS = [
  'video',
  'music',
  'books',
  'authors',
  'comics',
  'magazines',
  // streamed search only: podcast shows from the directory (iTunes, through
  // Audiobookshelf), when a podcast library is set up
  'podcasts',
] as const;
export type SearchGroup = (typeof SEARCH_GROUPS)[number];
// the group of each entry in the provider list below, by index
const PROVIDER_GROUPS: SearchGroup[] = [
  'video',
  'music',
  'music',
  'books',
  'books',
  'authors',
  'authors',
  'comics',
  'magazines',
  'video',
];
/** Names a person understands, for "X didn't answer" notes. */
export const SEARCH_SOURCE_NAMES: Record<SearchGroup, string> = {
  video: 'Movies & TV',
  music: 'Music',
  books: 'Books',
  authors: 'Authors',
  comics: 'Comics',
  magazines: 'Magazines',
  podcasts: 'Podcasts',
};
const groupsForType = (type?: string): SearchGroup[] => {
  switch (type) {
    case 'movie':
    case 'tv':
    case 'person':
      return ['video'];
    case 'album':
    case 'artist':
    case 'music':
      return ['music'];
    case 'book':
      return ['books'];
    case 'author':
      return ['authors'];
    case 'comic':
      return ['comics'];
    case 'magazine':
      return ['magazines'];
    default:
      return [...SEARCH_GROUPS];
  }
};

type SearchOutcome =
  | { status: number; body: Record<string, unknown>; noStore?: boolean }
  | { error: { status: number; message: string } };
type RunSearchOptions = {
  /** Search only these provider groups (the streamed search). */
  groups?: ReadonlySet<SearchGroup>;
  /**
   * Ask only one of the two book catalogs (the streamed search shows
   * whichever answers first while the other is still looking).
   */
  bookSource?: 'openlibrary' | 'bookshelf';
};
const jsonOutcome = (status: number, body: unknown): SearchOutcome => ({
  status,
  body: body as Record<string, unknown>,
});
const errorOutcome = (error: {
  status: number;
  message: string;
}): SearchOutcome => ({ error });

type TmdbMultiResults = Awaited<ReturnType<TheMovieDb['searchMulti']>>;
type VideoSearchWithIntent = TmdbMultiResults & {
  intentKeys: string[];
  intentTop?: IntentTopResult;
  correctedQuery?: string;
};

/**
 * The TMDB "All" search plus what the query's intent adds: a comedian's
 * specials for "nate standup", a series for "the bear season 3", a genre
 * browse for "2015 horror". Both run at once; the intent lookup can only add
 * results, and its failure is ignored. When neither finds anything, a "did
 * you mean" correction from the suggestion index is tried once.
 */
const searchVideoWithIntent = async ({
  tmdb,
  query,
  page,
  language,
  intent,
  moviesEnabled,
  seriesEnabled,
}: {
  tmdb: TheMovieDb;
  query: string;
  page: number;
  language?: string;
  intent: SearchIntent;
  moviesEnabled: boolean;
  seriesEnabled: boolean;
}): Promise<VideoSearchWithIntent> => {
  const useIntent = page === 1 && intentNeedsVideoLookup(intent);
  const [plain, resolution] = await Promise.all([
    tmdb.searchMulti({ query, page, language, throwOnError: true }),
    useIntent
      ? resolveVideoIntent(tmdb, intent, {
          language,
          moviesEnabled,
          seriesEnabled,
        }).catch(() => undefined)
      : Promise.resolve(undefined),
  ]);
  let base = plain;
  let correctedQuery: string | undefined;
  if (page === 1 && plain.results.length === 0 && !resolution?.results.length) {
    const correction = correctSearchQuery(query);
    if (correction) {
      const retry = await tmdb
        .searchMulti({ query: correction, page, language })
        .catch(() => undefined);
      if (retry?.results.length) {
        base = retry;
        correctedQuery = correction;
      }
    }
  }
  const seen = new Set(
    base.results.map((result) => `${result.media_type}:${result.id}`)
  );
  const additions = [
    ...(resolution?.people ?? []).map((person) => ({
      ...person,
      media_type: 'person' as const,
    })),
    ...(resolution?.results ?? []),
  ].filter((result) => {
    const key = `${result.media_type}:${result.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return {
    ...base,
    results: [
      ...base.results.slice(0, MAX_SEARCH_RESULTS_PER_PROVIDER),
      ...(additions as TmdbMultiResults['results']),
    ],
    intentKeys: (resolution?.results ?? []).map(
      (result) => `${result.media_type}:${result.id}`
    ),
    intentTop: resolution?.topResult,
    correctedQuery,
  };
};

type RankedResult = RankableResult & {
  matchScore: number;
  id: string | number;
  mediaType: string;
  knownFor?: unknown[];
};

/**
 * The card shown above the sections when the intent is clear.
 *
 * - From the intent lookup: the person and their fitting works ("Nate
 *   Bargatze" with his stand-up specials), or the series and season.
 * - Otherwise the best result when its title or name fits the query at 0.9
 *   or better (an exact or near-exact title, a full name); a person comes
 *   with the titles they are known for.
 */
const buildTopResult = (
  results: readonly RankedResult[],
  intent: SearchIntent,
  intentTop?: IntentTopResult,
  query = intent.query,
  correctedQuery?: string,
  {
    leading = [],
    musicAllowed = true,
  }: {
    /** the sections the query leads with (it names an author or a band) */
    leading?: readonly string[];
    /** music is never the top result for a viewer without music access */
    musicAllowed?: boolean;
  } = {}
) => {
  const byKey = new Map(
    results.map((result) => [`${result.mediaType}:${result.id}`, result])
  );
  if (intentTop?.kind === 'person') {
    const works = intentTop.works
      .map((key) => byKey.get(key))
      .filter((result): result is RankedResult => !!result);
    if (works.length) {
      return {
        kind: 'person' as const,
        label: intentTop.label,
        reason: 'intent' as const,
        item: byKey.get(`person:${intentTop.person.id}`) ?? {
          ...mapPersonResult(intentTop.person),
          knownFor: [],
        },
        works,
      };
    }
  }
  if (intentTop?.kind === 'title') {
    const item = byKey.get(`${intentTop.mediaType}:${intentTop.id}`);
    if (item) {
      return {
        kind: 'title' as const,
        label: intentTop.label,
        reason: 'intent' as const,
        item,
        ...(intentTop.season !== undefined && { season: intentTop.season }),
        ...(intentTop.episode !== undefined && { episode: intentTop.episode }),
        works: [],
      };
    }
  }
  let best: { result: RankedResult; rank: number } | undefined;
  for (const result of results) {
    if (!musicAllowed && MUSIC_RESULT_TYPES.has(result.mediaType)) continue;
    // the video search's spelling correction only speaks for videos
    const video =
      result.mediaType === 'movie' ||
      result.mediaType === 'tv' ||
      result.mediaType === 'person' ||
      result.mediaType === 'collection';
    const fit = Math.max(
      ...[query, ...(video && correctedQuery ? [correctedQuery] : [])].map(
        (asked) =>
          Math.max(
            textMatchScore(asked, result.title ?? result.name),
            textMatchScore(asked, result.originalTitle ?? result.originalName)
          )
      ),
      // "saga brian k vaughan": the title with its author
      titleAndCreatorScore(query, result)
    );
    if (fit < 0.9) continue;
    const rank = topResultPriority(result, query, leading);
    if (!best || rank > best.rank) {
      best = { result, rank };
    }
  }
  if (!best) return undefined;
  const item = best.result;
  return {
    kind:
      item.mediaType === 'person' ? ('person' as const) : ('title' as const),
    reason: 'match' as const,
    item,
    // compares top results from different result groups (streamed search)
    rank: best.rank,
    works:
      item.mediaType === 'person' && Array.isArray(item.knownFor)
        ? item.knownFor
        : [],
  };
};

/**
 * Section order for a viewer without music access: music last. It still
 * shows (some servers let everyone browse), but never ahead of what they can
 * request.
 */
const demoteMusicSections = (
  sections: string[],
  musicAllowed: boolean
): string[] =>
  musicAllowed
    ? sections
    : [
        ...sections.filter((type) => !MUSIC_RESULT_TYPES.has(type)),
        ...sections.filter((type) => MUSIC_RESULT_TYPES.has(type)),
      ];

const isMusicSearchEnabled = (
  services: ExternalRuntimeConfig,
  user: Request['user']
): boolean =>
  (services.lidarr.length > 0 ||
    services.aurral.length > 0 ||
    services.droppedneedle.length > 0) &&
  isUserMediaCategoryEnabled(user, 'music');

const viewerHasMusicAccess = (req: Request): boolean =>
  !!req.user?.hasPermission(
    [
      Permission.ADMIN,
      Permission.MANAGE_REQUESTS,
      Permission.REQUEST,
      Permission.REQUEST_MUSIC,
    ],
    { type: 'or' }
  );

const searchRateLimit = rateLimit({
  ...SEARCH_RATE_LIMIT,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () =>
    process.env.NODE_ENV === 'test' || process.env.E2E_TESTS === 'true',
  keyGenerator: (req) => `user:${req.user?.id ?? 'anonymous'}`,
});

/**
 * Suggestions answer from memory within this budget; a TMDB lookup that is
 * still running when it ends keeps going and teaches the index for the next
 * keystroke.
 */
export const SUGGEST_BUDGET_MS = 120;
const MAX_SUGGEST_QUERY_LENGTH = 100;
// suggestions run on keystrokes, so they get their own, roomier limit
const suggestRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 300,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () =>
    process.env.NODE_ENV === 'test' || process.env.E2E_TESTS === 'true',
  keyGenerator: (req) => `suggest:${req.user?.id ?? 'anonymous'}`,
});

const waitAtMost = <T>(promise: Promise<T>, ms: number) =>
  new Promise<T | undefined>((resolve) => {
    const timer = setTimeout(() => resolve(undefined), Math.max(0, ms));
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(undefined);
      }
    );
  });

const toSuggestEntries = async (
  raw: Parameters<typeof mapSearchResults>[0]
): Promise<SuggestEntry[]> =>
  (await mapSearchResults(raw)).flatMap((result): SuggestEntry[] => {
    const item = result as unknown as Record<string, unknown>;
    if (item.adult === true) return [];
    const mediaType = item.mediaType;
    if (mediaType !== 'movie' && mediaType !== 'tv' && mediaType !== 'person')
      return [];
    const date = String(item.releaseDate ?? item.firstAirDate ?? '');
    const knownFor = Array.isArray(item.knownFor)
      ? (item.knownFor as {
          genreIds?: number[];
          title?: string;
          name?: string;
        }[])
      : [];
    return [
      {
        mediaType,
        id: item.id as number,
        title: String(item.title ?? item.name ?? ''),
        year: /^\d{4}/.test(date) ? date.slice(0, 4) : undefined,
        posterPath: (item.posterPath ?? item.profilePath) as string | undefined,
        subtitle:
          mediaType === 'person'
            ? knownFor
                .slice(0, 2)
                .map((work) => work.title ?? work.name)
                .filter(Boolean)
                .join(', ') || undefined
            : undefined,
        popularity: Number(item.popularity ?? 0) || 0,
        owned: false,
        source: 'popular',
        comedian:
          mediaType === 'person' &&
          knownFor.some(
            (work) =>
              work.genreIds?.includes(35) ||
              /stand.?up|special/i.test(work.title ?? work.name ?? '')
          ),
      },
    ];
  });

let popularLoading = false;
let dictionaryLoading = false;
/** Pages of TMDB popular people and stand-up specials seeded daily. */
const DICTIONARY_PEOPLE_PAGES = 5;
const DICTIONARY_STANDUP_PAGES = 5;
const refreshPopularSuggestions = () => {
  if (!popularLoading && popularEntriesStale()) {
    popularLoading = true;
    trackBackgroundTask('search suggestion trending titles', async () => {
      try {
        const trending = await new TheMovieDb().getAllTrending({
          timeWindow: 'week',
        });
        setPopularEntries(await toSuggestEntries(trending.results));
      } finally {
        popularLoading = false;
      }
    });
  }
  // The dictionary behind "did you mean": popular people and popular
  // stand-up specials (their titles carry the comedians' names), so
  // "bergatze" corrects to "bargatze" before anyone searched for him.
  if (!dictionaryLoading && dictionaryEntriesStale()) {
    dictionaryLoading = true;
    trackBackgroundTask('search suggestion dictionary', async () => {
      try {
        const tmdb = new TheMovieDb();
        const pages = (count: number) =>
          Array.from({ length: count }, (_, index) => index + 1);
        const [people, specials] = await Promise.all([
          Promise.all(
            pages(DICTIONARY_PEOPLE_PAGES).map((page) =>
              tmdb
                .getPopularPeople({ page })
                .then((response) => response.results)
                .catch(() => [])
            )
          ),
          Promise.all(
            pages(DICTIONARY_STANDUP_PAGES).map((page) =>
              tmdb
                .getDiscoverMovies({ keywords: '9716', page })
                .then((response) =>
                  response.results.map((movie) => ({
                    ...movie,
                    media_type: 'movie' as const,
                  }))
                )
                .catch(() => [])
            )
          ),
        ]);
        setDictionaryEntries(
          await toSuggestEntries([
            ...people.flat().map((person) => ({
              ...person,
              media_type: 'person' as const,
            })),
            ...specials.flat(),
          ])
        );
      } finally {
        dictionaryLoading = false;
      }
    });
  }
};

// last words that are still being typed into an intent ("nate st…")
const INTENT_COMPLETIONS: {
  words: string[];
  phrase: string;
  types: string[];
}[] = [
  {
    words: ['standup', 'stand', 'specials', 'comedy'],
    phrase: 'stand-up specials',
    types: ['person'],
  },
  { words: ['live'], phrase: 'live albums', types: ['artist'] },
  {
    words: ['audiobooks', 'audio'],
    phrase: 'audiobooks',
    types: ['author'],
  },
  { words: ['documentaries'], phrase: 'documentaries', types: ['person'] },
  { words: ['season'], phrase: 'season 1', types: ['tv'] },
];

async function handleSuggest(req: Request, res: Response) {
  const startedAt = Date.now();
  const parsed = parseOptionalBoundedString(req.query.q, {
    fieldName: 'Query',
    maxLength: MAX_SUGGEST_QUERY_LENGTH,
  });
  if ('error' in parsed) {
    return res.status(400).json({ status: 400, message: parsed.error });
  }
  const query = (parsed.value ?? '').trim();
  const empty = {
    query,
    queries: [],
    titles: [],
    people: [],
    elapsedMs: 0,
  };
  if (query.length < 2) {
    return res.status(200).json(empty);
  }
  const parsedLanguage = parseOptionalLanguage(req.query.language);
  const language =
    ('value' in parsedLanguage && parsedLanguage.value) || req.metadataLocale;
  // a section's own box (Books: books and authors) asks for its kinds only,
  // so other kinds do not take the places in the lists
  const types =
    typeof req.query.types === 'string' && req.query.types.trim()
      ? new Set(
          req.query.types
            .slice(0, 100)
            .split(',')
            .map((type) => type.trim())
            .filter((type): type is SuggestEntry['mediaType'] =>
              (SUGGEST_MEDIA_TYPES as readonly string[]).includes(type)
            )
        )
      : undefined;
  const wanted = (type: SuggestEntry['mediaType']) =>
    !types?.size || types.has(type);
  const user = req.user;
  const moviesEnabled = isUserMediaCategoryEnabled(user, 'movie');
  const seriesEnabled = isUserMediaCategoryEnabled(user, 'tv');
  const runtime = getExternalRuntimeConfig();
  const musicEnabled = isMusicSearchEnabled(runtime, user);
  const booksEnabled =
    runtime.readarr.length > 0 &&
    (isUserMediaCategoryEnabled(user, 'ebook') ||
      isUserMediaCategoryEnabled(user, 'audiobook'));
  const comicsEnabled =
    !!getSettings().main.comicVineApiKey &&
    isUserMediaCategoryEnabled(user, 'comic');
  const allow = (entry: SuggestEntry) =>
    !entry.adult &&
    wanted(entry.mediaType) &&
    ((entry.mediaType === 'movie' || entry.mediaType === 'collection'
      ? moviesEnabled
      : entry.mediaType === 'tv'
        ? seriesEnabled
        : entry.mediaType === 'person'
          ? moviesEnabled || seriesEnabled
          : entry.mediaType === 'album' || entry.mediaType === 'artist'
            ? musicEnabled
            : entry.mediaType === 'book' || entry.mediaType === 'author'
              ? booksEnabled
              : entry.mediaType === 'comic'
                ? comicsEnabled
                : false) as boolean);

  // raised to the live budget when a live catalog is asked (below)
  let budgetMs = SUGGEST_BUDGET_MS;
  const remaining = () => budgetMs - (Date.now() - startedAt);
  const maturityPolicyPromise = user
    ? getUserVideoMaturityPolicy(user.id).catch(
        () =>
          ({
            movie: 'G',
            tv: 'TV-Y',
          }) as unknown as UserVideoMaturityPolicy
      )
    : Promise.resolve({ movie: null, tv: null } as UserVideoMaturityPolicy);
  await waitAtMost(ensureLibraryIndex(), Math.min(60, remaining()));
  refreshPopularSuggestions();

  const intent = parseSearchIntent(query);
  const words = intent.normalized.split(' ');
  const lastWord = words[words.length - 1] ?? '';
  const completion =
    words.length > 1 && lastWord.length >= 2
      ? INTENT_COMPLETIONS.find((candidate) =>
          candidate.words.some((word) => word.startsWith(lastWord))
        )
      : undefined;
  // the words that name the thing: "nate" for "nate standup" and "nate st"
  const base =
    intent.entity && intent.entity !== intent.normalized
      ? intent.entity
      : completion
        ? words.slice(0, -1).join(' ')
        : query;

  const find = () => {
    const direct = matchSuggestions(query, { limit: 12, allow });
    const byBase =
      base !== query ? matchSuggestions(base, { limit: 12, allow }) : [];
    const merged = new Map<string, SuggestionMatch>();
    for (const match of [...direct, ...byBase]) {
      const key = `${match.mediaType}:${match.id}`;
      const existing = merged.get(key);
      if (!existing || existing.score < match.score) merged.set(key, match);
    }
    return [...merged.values()].sort((left, right) => right.score - left.score);
  };
  let matches = find();

  // Live catalogs for the kinds the index knows little about: Aurral's
  // catalog for artists and albums, Open Library for books and authors (see
  // searchSuggestLive). They answer in about 2 to 300 ms and are awaited for
  // up to SUGGEST_LIVE_BUDGET_MS; a late answer still lands in the index.
  const strong = (types: readonly SuggestEntry['mediaType'][]) =>
    matches.filter(
      (match) => types.includes(match.mediaType) && match.score >= 0.8
    ).length;
  const live: Promise<number>[] = [];
  const startLive = (name: string, lookup: Promise<number>) => {
    const settled = lookup.catch(() => 0);
    trackBackgroundTask(`search suggestion ${name} lookup`, () => settled);
    live.push(settled);
  };
  if (query.length >= 3) {
    if (
      musicEnabled &&
      (wanted('artist') || wanted('album')) &&
      aurralCatalogConfigured() &&
      strong(['artist', 'album']) < 2
    ) {
      startLive('music', suggestFromAurral(base));
    }
    if (
      booksEnabled &&
      (wanted('book') || wanted('author')) &&
      strong(['book', 'author']) < 2
    ) {
      startLive('book', suggestFromOpenLibrary(base));
    }
  }
  if (live.length) budgetMs = SUGGEST_LIVE_BUDGET_MS;

  // little known about this query: ask TMDB. With no good match yet the
  // answer is awaited within the budget; otherwise it only teaches the index
  // for the next keystroke. A late answer always lands in the index.
  let tmdbWait: Promise<unknown> | undefined;
  if (
    (moviesEnabled || seriesEnabled) &&
    (wanted('movie') || wanted('tv') || wanted('person')) &&
    query.length >= 3 &&
    matches.filter((match) => match.score >= 0.8).length < 3 &&
    remaining() > 10
  ) {
    const wait = !matches.some((match) => match.score >= 0.8);
    const lookup = new TheMovieDb()
      .searchMulti({ query: base, language })
      .then(async (response) => {
        learnSearchResults(
          (await mapSearchResults(
            response.results.slice(0, 10)
          )) as unknown as Record<string, unknown>[]
        );
        return true;
      });
    trackBackgroundTask('search suggestion lookup', () =>
      lookup.catch(() => false)
    );
    // TMDB keeps its own, shorter budget
    if (wait)
      tmdbWait = waitAtMost(
        lookup,
        SUGGEST_BUDGET_MS - (Date.now() - startedAt)
      );
  }
  if (tmdbWait || live.length) {
    await Promise.all([
      tmdbWait,
      live.length ? waitAtMost(Promise.all(live), remaining()) : undefined,
    ]);
    matches = find();
  }

  // a maturity limit applies to suggestions too: titles that cannot be
  // checked within the budget are left out rather than shown unchecked
  const policy = await waitAtMost(maturityPolicyPromise, remaining());
  const restricted = !policy || policy.movie !== null || policy.tv !== null;
  if (restricted) {
    const tmdb = new TheMovieDb();
    const videoMatches = matches.filter(
      (match) =>
        (match.mediaType === 'movie' || match.mediaType === 'tv') &&
        typeof match.id === 'number'
    ) as (SuggestionMatch & { id: number })[];
    const allowedKeys = new Set<string>();
    if (policy) {
      const checked = await waitAtMost(
        Promise.all([
          filterVideoResultsByMaturityPolicy(
            tmdb,
            policy,
            MediaType.MOVIE,
            videoMatches
              .filter((match) => match.mediaType === 'movie')
              .slice(0, 6),
            language
          ),
          filterVideoResultsByMaturityPolicy(
            tmdb,
            policy,
            MediaType.TV,
            videoMatches
              .filter((match) => match.mediaType === 'tv')
              .slice(0, 6),
            language
          ),
        ]),
        Math.max(remaining(), 30)
      );
      for (const match of checked?.flat() ?? []) {
        allowedKeys.add(`${match.mediaType}:${match.id}`);
      }
    }
    matches = matches.filter(
      (match) =>
        (match.mediaType !== 'movie' &&
          match.mediaType !== 'tv' &&
          match.mediaType !== 'collection') ||
        allowedKeys.has(`${match.mediaType}:${match.id}`)
    );
  }

  const toItem = (match: SuggestionMatch) => ({
    mediaType: match.mediaType,
    id: match.id,
    title: match.title,
    ...(match.year && { year: match.year }),
    ...(match.posterPath && { posterPath: match.posterPath }),
    ...(match.image && { image: match.image }),
    ...(match.subtitle && { subtitle: match.subtitle }),
    owned: match.owned,
    source: match.source,
    score: Math.round(match.score * 100),
  });
  const isPersonLike = (match: SuggestionMatch) =>
    match.mediaType === 'person' ||
    match.mediaType === 'artist' ||
    match.mediaType === 'author';
  // library-only rows for books and comics have no page to open
  const openable = (match: SuggestionMatch) =>
    typeof match.id === 'number' || !String(match.id).startsWith('media-');
  const people = matches.filter(isPersonLike).slice(0, 3);
  const titles = matches
    .filter((match) => !isPersonLike(match) && openable(match))
    .slice(0, 6);

  const queries: { text: string; kind: 'intent' | 'correction' }[] = [];
  const didYouMean = correctSearchQuery(query);
  if (didYouMean && didYouMean !== intent.normalized) {
    queries.push({ text: didYouMean, kind: 'correction' });
  }
  const phrase =
    intent.format === 'standup'
      ? 'stand-up specials'
      : intent.format === 'live'
        ? 'live albums'
        : intent.format === 'audiobook'
          ? 'audiobooks'
          : intent.format === 'documentary'
            ? 'documentaries'
            : intent.season !== undefined
              ? `season ${intent.season}`
              : completion?.phrase;
  // the phrase belongs to a kind of thing: stand-up to a person, live
  // albums to an artist, a season to a series
  const phraseTypes =
    intent.format === 'standup' || intent.format === 'documentary'
      ? ['person']
      : intent.format === 'live'
        ? ['artist']
        : intent.format === 'audiobook'
          ? ['author']
          : intent.season !== undefined
            ? ['tv']
            : completion?.types;
  const lead = matches.find(
    (match) =>
      match.score >= 0.75 &&
      (!phrase || !phraseTypes || phraseTypes.includes(match.mediaType))
  );
  if (lead) {
    if (phrase) {
      queries.push({ text: `${lead.title} ${phrase}`, kind: 'intent' });
    } else if (lead.mediaType === 'person' && lead.comedian) {
      queries.push({ text: `${lead.title} stand-up specials`, kind: 'intent' });
    } else if (lead.mediaType === 'artist') {
      queries.push({ text: `${lead.title} live albums`, kind: 'intent' });
    } else if (lead.mediaType === 'author') {
      queries.push({ text: `${lead.title} audiobooks`, kind: 'intent' });
    }
  }

  return res.status(200).json({
    query,
    queries: queries.slice(0, 3),
    titles: titles.map(toItem),
    people: people.map(toItem),
    ...(didYouMean && { didYouMean }),
    elapsedMs: Date.now() - startedAt,
  });
}

searchRoutes.get('/suggest', suggestRateLimit, (req, res, next) => {
  handleSuggest(req, res).catch(next);
});

searchRoutes.use(searchRateLimit);

export const capSearchProviderResults = <T>(
  value: unknown,
  limit = MAX_SEARCH_RESULTS_PER_PROVIDER
): T[] => {
  const maxResults =
    Number.isSafeInteger(limit) && limit > 0
      ? Math.min(limit, MAX_COMBINED_SEARCH_RESULTS)
      : MAX_SEARCH_RESULTS_PER_PROVIDER;
  return Array.isArray(value) ? value.slice(0, maxResults) : [];
};

const searchTypes = [
  'movie',
  'tv',
  'person',
  'album',
  'artist',
  'book',
  'author',
  'music',
  'comic',
  'magazine',
] as const;
type SearchType = (typeof searchTypes)[number];
const bookFormats = ['ebook', 'audiobook'] as const;
type BookFormat = (typeof bookFormats)[number];

const parseSearchQuery = (value: unknown) =>
  parseBoundedString(value, {
    fieldName: 'Query',
    maxLength: MAX_SEARCH_QUERY_LENGTH,
  });

const normalizeSearchText = (value?: string) =>
  (value ?? '')
    .toLocaleLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

type MagazineCatalogSearchResults = {
  totalResults: number;
  results: (LazyLibrarianMagazine & { serviceId: number })[];
};

const searchLazyLibrarianCatalogs = async (
  services: ReturnType<typeof getExternalRuntimeConfig>['lazylibrarian'],
  query: string,
  page: number
): Promise<MagazineCatalogSearchResults> => {
  type CatalogOutcome =
    | {
        status: 'fulfilled';
        index: number;
        value: (LazyLibrarianMagazine & { serviceId: number })[];
      }
    | { status: 'rejected'; index: number; reason: unknown };
  const completed: CatalogOutcome[] = [];
  let nextService = 0;
  let deadlineReached = false;
  const lookupSignal = AbortSignal.timeout(SEARCH_PROVIDER_TIMEOUT_MS - 1_500);
  const workers = Array.from(
    { length: Math.min(2, services.length) },
    async () => {
      while (
        !deadlineReached &&
        !lookupSignal.aborted &&
        nextService < services.length
      ) {
        const index = nextService++;
        const service = services[index];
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
          completed.push({ status: 'fulfilled', index, value: magazines });
        } catch (reason) {
          completed.push({ status: 'rejected', index, reason });
        }
      }
    }
  );
  const { timedOut } = await settlePromisesWithin(
    [Promise.all(workers)],
    SEARCH_PROVIDER_TIMEOUT_MS - 1_000
  );
  deadlineReached = true;
  const settled = [...completed].sort(
    (left, right) => left.index - right.index
  );
  const successful = settled.flatMap((result) =>
    result.status === 'fulfilled' ? [result.value] : []
  );
  const failures = settled.filter(
    (result): result is Extract<CatalogOutcome, { status: 'rejected' }> =>
      result.status === 'rejected'
  );

  if (successful.length === 0 && (failures.length > 0 || timedOut)) {
    throw failures[0]?.reason ?? new Error('Magazine search timed out.');
  }
  if (failures.length > 0 || timedOut) {
    logger.warn(
      'Some LazyLibrarian instances failed or timed out during magazine search',
      {
        label: 'Search',
        failedServices: failures.map(({ index, reason }) => ({
          serviceId: services[index].id,
          ...getHttpErrorDetails(reason),
        })),
        timedOut,
      }
    );
  }

  const magazinesByTitle = new Map<
    string,
    LazyLibrarianMagazine & { serviceId: number }
  >();
  for (const magazine of successful.flat()) {
    const key = normalizeMagazineTitle(magazine.title);
    if (key && !magazinesByTitle.has(key)) {
      magazinesByTitle.set(key, magazine);
    }
  }

  const matched = [...magazinesByTitle.values()]
    .filter((magazine) => matchesAllSearchTerms([magazine.title], query))
    .sort((left, right) => left.title.localeCompare(right.title));
  const offset = (page - 1) * MAX_SEARCH_RESULTS_PER_PROVIDER;

  return {
    totalResults: matched.length,
    results: matched.slice(offset, offset + MAX_SEARCH_RESULTS_PER_PROVIDER),
  };
};

const dedupeAlbumSearchResults = <T extends { id: string }>(
  albums: T[]
): T[] => {
  const seenIds = new Set<string>();

  return albums.filter((album) => {
    const id = normalizeMusicBrainzId(album.id);

    if (seenIds.has(id)) {
      return false;
    }

    seenIds.add(id);
    return true;
  });
};

const dedupeBookSearchDocs = <
  T extends { key: string; title: string; author_name?: string[] },
>(
  docs: T[]
): T[] => {
  const seenKeys = new Set<string>();
  const seenTitles = new Set<string>();

  return docs.filter((doc) => {
    const key = normalizeOpenLibraryWorkId(doc.key).toLocaleLowerCase();
    const titleKey = [
      normalizeSearchText(doc.title),
      normalizeSearchText(doc.author_name?.[0]),
    ].join('|');

    if (seenKeys.has(key) || seenTitles.has(titleKey)) {
      return false;
    }

    seenKeys.add(key);
    seenTitles.add(titleKey);
    return true;
  });
};

const runGlobalSearch = async (
  req: Request,
  options: RunSearchOptions = {}
): Promise<SearchOutcome> => {
  const parsedQuery = parseSearchQuery(req.query.query);
  if ('error' in parsedQuery) {
    return jsonOutcome(400, { status: 400, message: parsedQuery.error });
  }

  const queryString = parsedQuery.value;
  const intent = parseSearchIntent(queryString);
  const groupOn = (group: SearchGroup) =>
    !options.groups || options.groups.has(group);
  let typeSpecificTotalResults: number | undefined;
  let typeSpecificTotalPages: number | undefined;
  let partial = false;
  let failedSources: string[] = [];
  let videoIntentKeys: string[] = [];
  let videoIntentTop: IntentTopResult | undefined;
  let correctedQuery: string | undefined;
  const page = parsePositiveInt(req.query.page, 1, 500);
  const parsedLanguage = parseOptionalLanguage(req.query.language);
  if ('error' in parsedLanguage) {
    return jsonOutcome(400, { status: 400, message: parsedLanguage.error });
  }
  const language = parsedLanguage.value ?? req.metadataLocale;

  const parsedType = req.query.type
    ? parseOptionalAllowedString(req.query.type, {
        fieldName: 'Type',
        allowedValues: searchTypes,
        maxLength: 16,
      })
    : ({ value: undefined } as { value?: SearchType });
  if ('error' in parsedType) {
    return jsonOutcome(400, { status: 400, message: parsedType.error });
  }
  const typeFilter = parsedType.value;
  const parsedMusicFilters = parseMusicSearchFilters(req.query);
  if ('error' in parsedMusicFilters)
    return jsonOutcome(400, { status: 400, message: parsedMusicFilters.error });
  const musicFilters = parsedMusicFilters.value;
  const hasMusicFilters = Object.keys(musicFilters).length > 0;
  if (hasMusicFilters && typeFilter !== 'music' && typeFilter !== 'album')
    return jsonOutcome(400, {
      status: 400,
      message: 'Music filters require the Music media type.',
    });
  const parsedResultFilter = parseOptionalBoundedString(
    req.query.resultFilter,
    {
      fieldName: 'Result filter',
      maxLength: MAX_SEARCH_QUERY_LENGTH,
    }
  );
  if ('error' in parsedResultFilter) {
    return jsonOutcome(400, { status: 400, message: parsedResultFilter.error });
  }
  const resultFilter = parsedResultFilter.value;
  const parsedFormat = req.query.format
    ? parseOptionalAllowedString(req.query.format, {
        fieldName: 'Format',
        allowedValues: bookFormats,
        maxLength: 16,
      })
    : ({ value: undefined } as { value?: BookFormat });
  if ('error' in parsedFormat) {
    return jsonOutcome(400, { status: 400, message: parsedFormat.error });
  }
  const bookFormat = parsedFormat.value;
  if (bookFormat && typeFilter !== 'book') {
    return jsonOutcome(400, {
      status: 400,
      message: 'Format can only be used with book searches.',
    });
  }
  const settings = getExternalRuntimeConfig();
  const ebookServiceEnabled = settings.readarr.some((server) =>
    readarrServiceSupportsFormat(server, 'ebook')
  );
  const audiobookServiceEnabled = settings.readarr.some((server) =>
    readarrServiceSupportsFormat(server, 'audiobook')
  );
  const ebookEnabled =
    isUserMediaCategoryEnabled(req.user, 'ebook') && ebookServiceEnabled;
  const audiobookEnabled =
    isUserMediaCategoryEnabled(req.user, 'audiobook') &&
    audiobookServiceEnabled;
  const bookFormatEnabled = (format: BookFormat) =>
    format === 'ebook' ? ebookEnabled : audiobookEnabled;
  const booksEnabled = bookFormat
    ? bookFormatEnabled(bookFormat)
    : ebookEnabled || audiobookEnabled;
  const bookFormatForProviderSearch =
    bookFormat ??
    (ebookEnabled && !audiobookEnabled
      ? 'ebook'
      : audiobookEnabled && !ebookEnabled
        ? 'audiobook'
        : undefined);
  const musicEnabled = isMusicSearchEnabled(settings, req.user);
  const { comicVineApiKey, metronToken } = getSettings().main;
  const comicsEnabled =
    !!comicVineApiKey && isUserMediaCategoryEnabled(req.user, 'comic');
  const magazinesEnabled =
    settings.lazylibrarian.length > 0 &&
    isUserMediaCategoryEnabled(req.user, 'magazine');
  const moviesEnabled = isUserMediaCategoryEnabled(req.user, 'movie');
  const seriesEnabled = isUserMediaCategoryEnabled(req.user, 'tv');

  if (
    (typeFilter === 'movie' && !moviesEnabled) ||
    (typeFilter === 'tv' && !seriesEnabled) ||
    ((typeFilter === 'album' ||
      typeFilter === 'artist' ||
      typeFilter === 'music') &&
      !musicEnabled)
  ) {
    return jsonOutcome(200, {
      page,
      totalPages: 1,
      totalResults: 0,
      results: [],
    });
  }

  if ((typeFilter === 'book' || typeFilter === 'author') && !booksEnabled) {
    return jsonOutcome(200, {
      page,
      totalPages: 1,
      totalResults: 0,
      results: [],
    });
  }

  if (typeFilter === 'comic' && !comicsEnabled) {
    return jsonOutcome(200, {
      page,
      totalPages: 1,
      totalResults: 0,
      results: [],
    });
  }

  if (typeFilter === 'magazine' && !magazinesEnabled) {
    return jsonOutcome(200, {
      page,
      totalPages: 1,
      totalResults: 0,
      results: [],
    });
  }

  try {
    const tmdb = new TheMovieDb();
    const searchProvider = findSearchProvider(queryString.toLowerCase());
    let results: CombinedSearchResponse;
    let maturityPolicyForSearch: UserVideoMaturityPolicy | undefined;

    if (searchProvider) {
      const [id] = queryString
        .toLowerCase()
        .match(searchProvider.pattern) as RegExpMatchArray;
      results = await searchProvider.search({
        id,
        language,
        query: queryString,
      });
    } else {
      const musicbrainz = new MusicBrainz();
      const openLibrary = new OpenLibraryAPI();
      const comicVine = comicVineApiKey
        ? new ComicVineAPI(comicVineApiKey)
        : undefined;
      const metron =
        comicVine && metronToken ? new MetronAPI(metronToken) : undefined;
      const theAudioDb = new TheAudioDb();
      const coverArtArchive = new CoverArtArchive();
      const personMapper = new TmdbPersonMapper();
      const musicOffset = (page - 1) * 20;
      maturityPolicyForSearch =
        req.user && !typeFilter && moviesEnabled
          ? await getUserVideoMaturityPolicy(req.user.id)
          : undefined;

      const shouldSearchVideo =
        groupOn('video') &&
        (((!typeFilter || typeFilter === 'movie' || typeFilter === 'tv') &&
          (moviesEnabled || seriesEnabled)) ||
          (typeFilter === 'person' && (moviesEnabled || seriesEnabled)));
      const shouldSearchCollections =
        groupOn('video') &&
        !typeFilter &&
        moviesEnabled &&
        (!req.user || maturityPolicyForSearch?.movie === null);
      const shouldSearchMusic =
        groupOn('music') &&
        (!typeFilter ||
          typeFilter === 'album' ||
          typeFilter === 'artist' ||
          typeFilter === 'music');
      const shouldSearchBooks =
        groupOn('books') && (!typeFilter || typeFilter === 'book');
      const shouldSearchAuthors =
        groupOn('authors') && (!typeFilter || typeFilter === 'author');
      const hardcoverCatalogSelected =
        getSettings().metadataSettings.bookCatalogProvider === 'hardcover';
      const shouldSearchComics =
        groupOn('comics') && (!typeFilter || typeFilter === 'comic');
      const shouldSearchMagazines =
        groupOn('magazines') && (!typeFilter || typeFilter === 'magazine');
      const hasBookshelfBookCatalog = settings.readarr.some(
        (server) =>
          isReadarrBackend(server) &&
          Number.isSafeInteger(server.id) &&
          server.id >= 0 &&
          (!bookFormat || readarrServiceSupportsFormat(server, bookFormat))
      );
      // BookOrbit accepts requests, but does not expose a Bookshelf catalog.
      // Resolve works through Open Library only for explicit audiobook searches.
      const useOpenLibraryForAudiobooks =
        bookFormat === 'audiobook' &&
        audiobookEnabled &&
        !hardcoverCatalogSelected &&
        !hasBookshelfBookCatalog &&
        settings.readarr.some(
          (server) =>
            server.backend === 'bookorbit' &&
            readarrServiceSupportsFormat(server, 'audiobook')
        );
      // In the "All" search the intent narrows what the slower catalogs are
      // asked: "metallica live" asks MusicBrainz for Metallica's live
      // albums, "sanderson audiobook" asks the audiobook catalog for
      // "sanderson". Scoped searches (a type chip) keep the query as typed.
      const allSearch = !typeFilter;
      const intentEntity = intent.entity || queryString;
      const musicIntentQuery =
        allSearch && intent.format === 'live' && intent.entity
          ? `(artist:(${escapeMusicBrainzQuery(intent.entity)}) OR releasegroup:(${escapeMusicBrainzQuery(intent.entity)})) AND secondarytype:live`
          : allSearch && intent.format === 'soundtrack' && intent.entity
            ? `releasegroup:(${escapeMusicBrainzQuery(intent.entity)}) AND secondarytype:soundtrack`
            : undefined;
      // Aurral's catalog search takes plain text, not Lucene fields. A
      // soundtrack search is a title search filtered by secondary type, which
      // Aurral can do (releaseTypes); the "live" form also matches the artist
      // field, so it stays on MusicBrainz, like the filtered and refinement
      // queries below.
      const musicIntentAurral =
        allSearch && intent.format === 'soundtrack' && intent.entity
          ? { query: intent.entity, releaseTypes: ['Soundtrack'] }
          : musicIntentQuery
            ? undefined
            : { query: queryString, releaseTypes: [] };
      const musicArtistQuery =
        allSearch &&
        intent.entity &&
        (intent.mediaType === 'music' || intent.role === 'artist')
          ? intent.entity
          : queryString;
      const bookIntent =
        allSearch &&
        (intent.mediaType === 'book' ||
          intent.role === 'author' ||
          intent.role === 'narrator');
      const bookQuery = bookIntent
        ? [intent.entity, intent.creator].filter(Boolean).join(' ') ||
          queryString
        : queryString;
      const authorQuery = bookIntent
        ? (intent.creator ?? intentEntity)
        : queryString;
      // books in the viewer's languages, each under its translated title
      const listedBookLanguages = listingBookLanguages(req.locale);
      const bookEditionLanguage = listingSearchLanguage(
        listedBookLanguages,
        req.locale
      );
      const bookshelfFormat =
        bookIntent &&
        (intent.format === 'audiobook' || intent.format === 'ebook') &&
        bookFormatEnabled(intent.format)
          ? intent.format
          : bookFormatForProviderSearch;
      const providerNames = [
        'TMDB',
        'MusicBrainz albums',
        'MusicBrainz artists',
        'Open Library books',
        'Bookshelf books',
        'Open Library authors',
        'Bookshelf authors',
        'ComicVine',
        'LazyLibrarian magazines',
        'TMDB collections',
      ];
      const providerPromises: Promise<unknown>[] = [
        shouldSearchVideo
          ? typeFilter === 'movie'
            ? tmdb
                .searchMovies({
                  query: queryString,
                  page,
                  language,
                  throwOnError: true,
                })
                .then((response) => ({
                  ...response,
                  results: response.results.map((result) => ({
                    ...result,
                    media_type: 'movie' as const,
                  })),
                }))
            : typeFilter === 'tv'
              ? tmdb
                  .searchTvShows({
                    query: queryString,
                    page,
                    language,
                    throwOnError: true,
                  })
                  .then((response) => ({
                    ...response,
                    results: response.results.map((result) => ({
                      ...result,
                      media_type: 'tv' as const,
                    })),
                  }))
              : searchVideoWithIntent({
                  tmdb,
                  query: queryString,
                  page,
                  language,
                  intent,
                  moviesEnabled,
                  seriesEnabled,
                }).then((response) => {
                  videoIntentKeys = response.intentKeys;
                  videoIntentTop = response.intentTop;
                  correctedQuery = response.correctedQuery;
                  return response;
                })
          : Promise.resolve({
              page,
              results: [],
              total_pages: 1,
              total_results: 0,
            }),
        shouldSearchMusic && musicEnabled && typeFilter !== 'artist'
          ? searchAlbumsPreferAurral({
              musicbrainz,
              aurralQuery:
                hasMusicFilters || (typeFilter === 'music' && resultFilter)
                  ? undefined
                  : musicIntentAurral?.query,
              releaseTypes: musicIntentAurral?.releaseTypes,
              mbQuery: hasMusicFilters
                ? buildMusicAlbumSearchQuery(
                    queryString,
                    musicFilters,
                    resultFilter
                  )
                : typeFilter === 'music' && resultFilter
                  ? toMusicAlbumRefinementQuery(queryString, resultFilter)
                  : (musicIntentQuery ?? escapeMusicBrainzQuery(queryString)),
              limit: 20,
              offset: musicOffset,
            })
          : Promise.resolve({ results: [], totalResults: 0 }),
        shouldSearchMusic && musicEnabled && !resultFilter && !hasMusicFilters
          ? searchArtistsPreferAurral({
              musicbrainz,
              // The artist chip is typeahead: MusicBrainz prefix-matches
              // each word ("Mad" finds Madonna). Aurral's text search does
              // not promise prefix matches, so typeahead stays there.
              aurralQuery:
                typeFilter === 'artist' ? undefined : musicArtistQuery,
              mbQuery:
                typeFilter === 'artist'
                  ? buildArtistAutocompleteQuery(queryString)
                  : escapeMusicBrainzQuery(musicArtistQuery),
              limit: 20,
              offset: musicOffset,
            })
          : Promise.resolve({ results: [], totalResults: 0 }),
        shouldSearchBooks &&
        (bookFormat === 'audiobook'
          ? useOpenLibraryForAudiobooks
          : ebookEnabled && !hardcoverCatalogSelected) &&
        options.bookSource !== 'bookshelf'
          ? (() => {
              const openLibraryQuery = [
                toFieldedBooleanAndQuery(bookQuery, [
                  'title',
                  'author',
                  'subject',
                ]),
                bookLanguageQuery(),
              ]
                .filter(Boolean)
                .join(' AND ');
              // shared by the streamed search's early and full book answers
              return cachedSearchProvider(
                'openlibrary-books',
                [openLibraryQuery, page, bookEditionLanguage ?? ''],
                () =>
                  openLibrary.searchBooks({
                    query: openLibraryQuery,
                    page,
                    limit: 20,
                    lang: bookEditionLanguage,
                  })
              );
            })()
          : Promise.resolve({ numFound: 0, start: 0, docs: [] }),
        shouldSearchBooks &&
        booksEnabled &&
        options.bookSource !== 'openlibrary'
          ? cachedSearchProvider(
              'bookshelf-books',
              [
                getSettings().readarr.map((server) => server.id),
                bookQuery,
                bookshelfFormat,
                typeFilter === 'book',
              ],
              () =>
                searchBookshelfCatalogs(
                  getSettings().readarr,
                  bookQuery,
                  bookshelfFormat,
                  { failOnAllUnavailable: typeFilter === 'book' }
                ),
              BOOKSHELF_SEARCH_CACHE_TTL_MS
            )
          : Promise.resolve([]),
        // Choosing a validated search type selects a provider; it does not
        // bypass provider authorization or transport policy.
        // codeql[js/user-controlled-bypass]
        shouldSearchAuthors && booksEnabled && !hardcoverCatalogSelected
          ? openLibrary.searchAuthors({
              query: authorQuery,
              page,
              limit: 20,
            })
          : Promise.resolve({ numFound: 0, start: 0, docs: [] }),
        // Choosing a validated search type selects a provider; it does not
        // bypass provider authorization or transport policy.
        // codeql[js/user-controlled-bypass]
        shouldSearchAuthors && booksEnabled
          ? cachedSearchProvider(
              'bookshelf-authors',
              [getSettings().readarr.map((server) => server.id), authorQuery],
              () => searchBookshelfAuthors(getSettings().readarr, authorQuery),
              BOOKSHELF_SEARCH_CACHE_TTL_MS
            )
          : Promise.resolve([]),
        shouldSearchComics && comicsEnabled && comicVine
          ? cachedSearchProvider('comicvine', [queryString, page], () =>
              searchComicVolumes({
                comicVine,
                metron,
                query: queryString,
                page,
              })
            )
          : Promise.resolve({
              error: 'OK',
              limit: 20,
              offset: 0,
              number_of_page_results: 0,
              number_of_total_results: 0,
              status_code: 1,
              results: [],
            }),
        shouldSearchMagazines && magazinesEnabled
          ? searchLazyLibrarianCatalogs(
              settings.lazylibrarian,
              queryString,
              page
            )
          : Promise.resolve({ totalResults: 0, results: [] }),
        shouldSearchCollections
          ? tmdb.searchCollections({
              query: queryString,
              page,
              language,
            })
          : Promise.resolve({
              page,
              total_pages: 1,
              total_results: 0,
              results: [],
            }),
      ];
      type SearchProviderResult = {
        index: number;
        result: PromiseSettledResult<unknown>;
      };
      type TmdbSearchResults = Awaited<ReturnType<TheMovieDb['searchMulti']>>;
      type CollectionSearchResults = Awaited<
        ReturnType<TheMovieDb['searchCollections']>
      >;
      type AlbumSearchResults = Awaited<
        ReturnType<MusicBrainz['searchAlbumWithTotal']>
      >;
      type ArtistSearchResults = Awaited<
        ReturnType<MusicBrainz['searchArtistWithTotal']>
      >;
      type BookSearchResults = Awaited<
        ReturnType<OpenLibraryAPI['searchBooks']>
      >;
      type BookshelfSearchResults = Awaited<
        ReturnType<typeof searchBookshelfCatalogs>
      >;
      type AuthorSearchResults = Awaited<
        ReturnType<OpenLibraryAPI['searchAuthors']>
      >;
      type BookshelfAuthorSearchResults = Awaited<
        ReturnType<typeof searchBookshelfAuthors>
      >;
      type ComicSearchResults = Awaited<
        ReturnType<ComicVineAPI['searchVolumes']>
      >;
      type MagazineSearchResults = MagazineCatalogSearchResults;

      const providerDeadlineMs =
        typeFilter === 'book'
          ? BOOK_SEARCH_PROVIDER_TIMEOUT_MS
          : SEARCH_PROVIDER_TIMEOUT_MS;
      const providerResponses =
        await settlePromisesWithin<SearchProviderResult>(
          providerPromises.map((promise, index) =>
            promise.then(
              (value): SearchProviderResult => ({
                index,
                result: { status: 'fulfilled', value },
              }),
              (reason): SearchProviderResult => ({
                index,
                result: { status: 'rejected', reason },
              })
            )
          ),
          providerDeadlineMs,
          // Single-catalog and grouped searches wait for their active
          // providers rather than starting grace when a skipped one resolves.
          typeFilter || options.bookSource || options.groups
            ? {}
            : {
                primary: ALL_SEARCH_PRIMARY_PROVIDERS,
                graceMs: ALL_SEARCH_GRACE_MS,
              }
        );
      const providerResults = new Map(
        providerResponses.results
          .filter(
            (
              response
            ): response is PromiseFulfilledResult<SearchProviderResult> =>
              response.status === 'fulfilled'
          )
          .map(({ value }) => [value.index, value.result])
      );
      const failedProviders = providerNames.flatMap((provider, index) => {
        const response = providerResults.get(index);
        if (response?.status === 'rejected') {
          return [
            {
              provider,
              group: PROVIDER_GROUPS[index],
              ...getHttpErrorDetails(response.reason),
            },
          ];
        }

        if (response || !providerResponses.timedOut) return [];
        // An "All" search stops waiting a short grace period after the
        // primary catalogs answer, well before the full deadline. Report the
        // cutoff that actually applied: a provider that was still retrying an
        // upstream 503 when the grace period ended did not time out.
        const graceExpired = providerResponses.cutoff === 'grace';
        // Its real outcome arrives later; log it so upstream failures are
        // visible instead of hiding behind the cutoff.
        void providerPromises[index].catch((reason: unknown) => {
          if (axios.isCancel(reason)) return;
          logger.warn(
            'Global search provider failed after the search answered',
            {
              label: 'API',
              provider,
              group: PROVIDER_GROUPS[index],
              ...getHttpErrorDetails(reason),
            }
          );
        });
        return [
          {
            provider,
            group: PROVIDER_GROUPS[index],
            timedOut: true,
            timeoutMs: graceExpired
              ? providerResponses.waitedMs
              : providerDeadlineMs,
            errorCode: graceExpired
              ? 'SEARCH_PROVIDER_GRACE_EXPIRED'
              : 'SEARCH_PROVIDER_TIMEOUT',
            errorMessage: graceExpired
              ? 'Provider was still pending when the grace period after the faster catalogs ended; a late answer is cached for the next search.'
              : 'Provider did not finish before the global search deadline.',
          },
        ];
      });
      if (failedProviders.length > 0) {
        partial = true;
        failedSources = [
          ...new Set(
            failedProviders.map(({ group }) => SEARCH_SOURCE_NAMES[group])
          ),
        ];
        logger.warn('One or more global search providers failed', {
          label: 'API',
          failedProviders,
        });
      }
      const getProviderValue = <T>(index: number, fallback: T): T => {
        const response = providerResults.get(index);
        return response?.status === 'fulfilled'
          ? (response.value as T)
          : fallback;
      };

      const bookProviderResponse = providerResults.get(3);
      const bookshelfProviderResponse = providerResults.get(4);
      const authorProviderResponse = providerResults.get(5);
      const bookshelfAuthorProviderResponse = providerResults.get(6);
      const albumProviderResponse = providerResults.get(1);
      const artistProviderResponse = providerResults.get(2);
      if (
        typeFilter === 'artist' &&
        musicEnabled &&
        (!artistProviderResponse ||
          artistProviderResponse.status === 'rejected')
      )
        return errorOutcome({
          status: 503,
          message:
            'Artist search is temporarily unavailable. Please try again.',
        });
      if (
        (typeFilter === 'music' || typeFilter === 'album') &&
        musicEnabled &&
        (!albumProviderResponse || albumProviderResponse.status === 'rejected')
      ) {
        return jsonOutcome(503, {
          message:
            'MusicBrainz, the service used for music searches, timed out or is unavailable. Please try again.',
        });
      }
      const openLibraryBookSearchFailed =
        !bookProviderResponse || bookProviderResponse.status === 'rejected';
      const bookshelfBookSearchFailed =
        !bookshelfProviderResponse ||
        bookshelfProviderResponse.status === 'rejected' ||
        !hasBookshelfBookCatalog;
      const bookSearchFailed =
        bookFormat === 'audiobook' && !useOpenLibraryForAudiobooks
          ? bookshelfBookSearchFailed
          : openLibraryBookSearchFailed && bookshelfBookSearchFailed;
      if (
        typeFilter === 'book' &&
        shouldSearchBooks &&
        booksEnabled &&
        bookSearchFailed
      ) {
        return jsonOutcome(503, {
          status: 503,
          message:
            bookFormat === 'audiobook'
              ? 'The configured audiobook catalog is unavailable. Please try again.'
              : 'Open Library and configured book catalogs are unavailable. Please try again.',
        });
      }
      if (
        typeFilter === 'author' &&
        shouldSearchAuthors &&
        booksEnabled &&
        (!authorProviderResponse ||
          authorProviderResponse.status === 'rejected') &&
        (!bookshelfAuthorProviderResponse ||
          bookshelfAuthorProviderResponse.status === 'rejected')
      ) {
        return errorOutcome({
          status: 503,
          message:
            'The author catalogs timed out or are unavailable. Please try again.',
        });
      }
      const comicProviderResponse = providerResults.get(7);
      if (
        typeFilter === 'comic' &&
        shouldSearchComics &&
        comicsEnabled &&
        (!comicProviderResponse || comicProviderResponse.status === 'rejected')
      ) {
        return errorOutcome({
          status: 503,
          message:
            'ComicVine, the service used for comic searches, timed out or is unavailable. Please try again.',
        });
      }
      const magazineProviderResponse = providerResults.get(8);
      if (
        typeFilter === 'magazine' &&
        shouldSearchMagazines &&
        magazinesEnabled &&
        (!magazineProviderResponse ||
          magazineProviderResponse.status === 'rejected')
      ) {
        return errorOutcome({
          status: 503,
          message:
            'LazyLibrarian, the service used for magazine searches, is unavailable. Please try again.',
        });
      }

      if (providerResponses.timedOut) {
        logger.debug('Global search provider deadline exceeded', {
          label: 'API',
          query: queryString,
          timeoutMs: providerDeadlineMs,
          cutoff: providerResponses.cutoff,
          waitedMs: providerResponses.waitedMs,
          completedProviders: providerResults.size,
        });
      }

      const rawTmdbResults = getProviderValue<TmdbSearchResults>(0, {
        page,
        results: [],
        total_pages: 1,
        total_results: 0,
      });
      const rawCollectionResults = getProviderValue<CollectionSearchResults>(
        9,
        {
          page,
          results: [],
          total_pages: 1,
          total_results: 0,
        }
      );
      const seenCollectionIds = new Set(
        rawTmdbResults.results
          .filter((result) => result.media_type === 'collection')
          .map((result) => result.id)
      );
      const collectionResults = capSearchProviderResults<
        CollectionSearchResults['results'][number]
      >(rawCollectionResults.results)
        .filter((result) => {
          if (
            seenCollectionIds.has(result.id) ||
            typeof result.name !== 'string' ||
            result.name.trim().length === 0
          ) {
            return false;
          }

          seenCollectionIds.add(result.id);
          return true;
        })
        .map((result) => ({
          id: result.id,
          media_type: 'collection' as const,
          title: result.name.trim(),
          original_title:
            typeof result.original_name === 'string'
              ? result.original_name
              : result.name.trim(),
          adult: result.adult === true,
          poster_path: result.poster_path,
          backdrop_path: result.backdrop_path,
          overview: result.overview ?? '',
          original_language: result.original_language ?? '',
        }));
      const tmdbResults = {
        ...rawTmdbResults,
        total_pages: Math.max(
          rawTmdbResults.total_pages,
          rawCollectionResults.total_pages
        ),
        total_results:
          rawTmdbResults.total_results + rawCollectionResults.total_results,
        results: [
          // a TMDB page holds 20; the intent lookup may add a person and up
          // to 20 of their works after them
          ...rawTmdbResults.results.slice(
            0,
            MAX_SEARCH_RESULTS_PER_PROVIDER * 2 + 1
          ),
          ...collectionResults,
        ],
      };
      const rawAlbumResults = getProviderValue<AlbumSearchResults>(1, {
        results: [],
        totalResults: 0,
      });
      const albumResults = capSearchProviderResults<
        AlbumSearchResults['results'][number]
      >(rawAlbumResults.results);
      const rawArtistResults = getProviderValue<ArtistSearchResults>(2, {
        results: [],
        totalResults: 0,
      });
      const artistResults = capSearchProviderResults<
        ArtistSearchResults['results'][number]
      >(rawArtistResults.results);
      // Artist selection needs exact MusicBrainz IDs, including artists linked
      // to TMDB people. It does not need slower poster/person enrichment.
      if (typeFilter === 'artist') {
        return jsonOutcome(200, {
          page,
          totalPages: Math.max(
            1,
            Math.ceil(rawArtistResults.totalResults / 20)
          ),
          totalResults: rawArtistResults.totalResults,
          results: artistResults.map(mapArtistResult),
        });
      }
      const rawBookResults = getProviderValue<BookSearchResults>(3, {
        numFound: 0,
        start: 0,
        docs: [],
      });
      const rawBookshelfResults = getProviderValue<BookshelfSearchResults>(
        4,
        []
      );
      const rawAuthorResults = getProviderValue<AuthorSearchResults>(5, {
        numFound: 0,
        start: 0,
        docs: [],
      });
      const rawBookshelfAuthorResults =
        getProviderValue<BookshelfAuthorSearchResults>(6, []);
      const rawComicResults = getProviderValue<ComicSearchResults>(7, {
        error: 'OK',
        limit: 20,
        offset: 0,
        number_of_page_results: 0,
        number_of_total_results: 0,
        status_code: 1,
        results: [],
      });
      const rawMagazineResults = getProviderValue<MagazineSearchResults>(8, {
        totalResults: 0,
        results: [],
      });
      if (typeFilter === 'movie' || typeFilter === 'tv') {
        typeSpecificTotalResults = rawTmdbResults.total_results;
        typeSpecificTotalPages = rawTmdbResults.total_pages;
      } else if (typeFilter === 'comic') {
        typeSpecificTotalResults = rawComicResults.number_of_total_results;
      } else if (typeFilter === 'magazine') {
        typeSpecificTotalResults = rawMagazineResults.totalResults;
      }
      if (
        typeSpecificTotalResults !== undefined &&
        typeSpecificTotalPages === undefined
      ) {
        typeSpecificTotalPages = Math.max(
          1,
          Math.ceil(typeSpecificTotalResults / MAX_SEARCH_RESULTS_PER_PROVIDER)
        );
      }
      const comicVolumes = capSearchProviderResults<
        ComicSearchResults['results'][number]
      >(rawComicResults.results);
      const bookResults = {
        ...rawBookResults,
        docs: capSearchProviderResults<BookSearchResults['docs'][number]>(
          rawBookResults.docs
        ),
      };

      const personIds = tmdbResults.results
        .filter(
          (result) => result.media_type === 'person' && !result.profile_path
        )
        .map((p) => p.id.toString());

      const dedupedAlbumResults = dedupeAlbumSearchResults(albumResults);
      // Only work IDs can open a book page and carry an audiobook request.
      const openLibraryBookDocs = useOpenLibraryForAudiobooks
        ? bookResults.docs.filter((doc) =>
            /^OL[1-9]\d*W$/.test(normalizeOpenLibraryWorkId(doc.key))
          )
        : bookResults.docs;
      const dedupedBookDocs = dedupeBookSearchDocs(openLibraryBookDocs).flatMap(
        (doc) => {
          const candidate = {
            title: doc.title,
            languages: doc.language,
            editionTitle: doc.edition_title,
            editionLanguages: doc.edition_language,
          };
          if (
            !matchesAllSearchTerms(
              [
                doc.title,
                doc.edition_title ?? '',
                ...(doc.author_name ?? []),
                ...(doc.subject ?? []),
              ],
              bookQuery
            ) ||
            !bookListingVisible(candidate, listedBookLanguages, queryString)
          )
            return [];
          const title = localizedBookTitle(candidate, listedBookLanguages);
          return [title ? { ...doc, title } : doc];
        }
      );
      const dedupedAuthors = new Map<string, AuthorResult>();
      for (const author of [
        ...(hardcoverCatalogSelected
          ? []
          : capSearchProviderResults<AuthorSearchResults['docs'][number]>(
              rawAuthorResults.docs
            ).map(mapOpenLibraryAuthorSearchDoc)),
        ...capSearchProviderResults<AuthorResult>(
          rawBookshelfAuthorResults
        ).filter(
          (author) =>
            !hardcoverCatalogSelected || isHardcoverAuthorId(author.id)
        ),
      ]) {
        if (!isRelevantAuthorResult(author.name, authorQuery)) {
          continue;
        }
        const key = normalizeSearchText(author.name);
        if (key && !dedupedAuthors.has(key)) {
          dedupedAuthors.set(key, author);
        }
      }
      const authorResults = [...dedupedAuthors.values()];

      const albumIds = dedupedAlbumResults.map((album) =>
        normalizeMusicBrainzId(album.id)
      );
      const artistIds = artistResults.map((artist) =>
        normalizeMusicBrainzId(artist.id)
      );
      const tmdbPersonIds = tmdbResults.results
        .filter((result) => result.media_type === 'person')
        .map((person) => person.id.toString());

      const [artistMetadata, albumMetadata, artistsMetadata, existingMappings] =
        await Promise.all([
          personIds.length > 0
            ? getRepository(MetadataArtist).find({
                where: { tmdbPersonId: In(personIds) },
                cache: true,
                select: {
                  tmdbPersonId: true,
                  tadbThumb: true,
                  tadbCover: true,
                },
              })
            : [],
          albumIds.length > 0
            ? getRepository(MetadataAlbum).find({
                where: { mbAlbumId: In(albumIds) },
                select: { mbAlbumId: true, caaUrl: true },
              })
            : [],
          artistIds.length > 0
            ? getRepository(MetadataArtist).find({
                where: { mbArtistId: In(artistIds) },
                cache: true,
                select: {
                  mbArtistId: true,
                  tmdbPersonId: true,
                  tadbThumb: true,
                  tadbCover: true,
                },
              })
            : [],
          tmdbPersonIds.length > 0
            ? getRepository(MetadataArtist).find({
                where: { tmdbPersonId: In(tmdbPersonIds) },
                cache: true,
                select: { mbArtistId: true, tmdbPersonId: true },
              })
            : [],
        ]);

      const artistMetadataMap = new Map(
        artistMetadata.map((m) => [m.tmdbPersonId, m])
      );

      const artistsMetadataMap = new Map(
        artistsMetadata.map((m) => [normalizeMusicBrainzId(m.mbArtistId), m])
      );

      const existingMappingsMap = new Map(
        existingMappings.map((m) => [
          normalizeMusicBrainzId(m.mbArtistId),
          m.tmdbPersonId,
        ])
      );

      const coverArtByAlbumId = Object.fromEntries(
        albumMetadata.map((metadata) => [
          normalizeMusicBrainzId(metadata.mbAlbumId),
          metadata.caaUrl,
        ])
      );

      const personsWithoutImages = tmdbResults.results.filter(
        (result) => result.media_type === 'person' && !result.profile_path
      );

      personsWithoutImages.forEach((person) => {
        const metadata = artistMetadataMap.get(person.id.toString());
        if (metadata?.tadbThumb) {
          // nosemgrep: javascript.express.security.express-data-exfiltration.express-data-exfiltration -- assigns an allow-listed, validated object to an entity; nothing is sent back to the client
          Object.assign(person, {
            profile_path: metadata.tadbThumb,
            artist_backdrop: metadata.tadbCover,
          });
        }
      });

      const artistsNeedingMapping = artistResults
        .filter(
          (artist) =>
            artist.type === 'Person' &&
            !artistsMetadataMap.get(normalizeMusicBrainzId(artist.id))
              ?.tmdbPersonId
        )
        .map((artist) => ({
          artistId: normalizeMusicBrainzId(artist.id),
          artistName: artist.name,
        }));

      const artistsNeedingImages = artistIds.filter((id) => {
        const metadata = artistsMetadataMap.get(normalizeMusicBrainzId(id));
        return !metadata?.tadbThumb && !metadata?.tadbCover;
      });

      if (
        albumIds.length > 0 ||
        artistsNeedingMapping.length > 0 ||
        artistsNeedingImages.length > 0
      ) {
        trackBackgroundTask('search metadata enrichment', async () => {
          await Promise.allSettled([
            albumIds.length > 0
              ? coverArtArchive.batchGetCoverArt(albumIds)
              : Promise.resolve(),
            artistsNeedingMapping.length > 0
              ? personMapper.batchGetMappings(artistsNeedingMapping)
              : Promise.resolve(),
            artistsNeedingImages.length > 0
              ? theAudioDb.batchGetArtistImages(artistsNeedingImages)
              : Promise.resolve(),
          ]);
        });
      }

      const albumsWithArt = dedupedAlbumResults.map((album) => {
        const posterPath =
          coverArtByAlbumId[normalizeMusicBrainzId(album.id)] ?? undefined;

        return {
          ...album,
          media_type: 'album' as const,
          posterPath,
          needsCoverArt: !posterPath,
          score: album.score || 0,
        };
      });

      const artistsWithArt = artistResults
        .map((artist) => {
          const artistId = normalizeMusicBrainzId(artist.id);
          const metadata = artistsMetadataMap.get(artistId);
          const hasTmdbPersonId = !!metadata?.tmdbPersonId;

          if (artist.type === 'Person' && hasTmdbPersonId) {
            return null;
          }

          const artistThumb = metadata?.tadbThumb ?? null;

          const artistBackdrop = metadata?.tadbCover ?? null;

          return {
            ...artist,
            media_type: 'artist' as const,
            artistThumb,
            artistBackdrop,
            score: artist.score || 0,
          };
        })
        .filter(
          (artist): artist is NonNullable<typeof artist> => artist !== null
        );

      const filteredArtists = artistsWithArt.filter((artist) => {
        const tmdbPersonId = existingMappingsMap.get(
          normalizeMusicBrainzId(artist.id)
        );
        return !tmdbPersonId || !tmdbPersonIds.includes(tmdbPersonId);
      });

      const musicResults = [...albumsWithArt, ...filteredArtists].sort(
        (a, b) => (b.score || 0) - (a.score || 0)
      );

      const musicTotalResults = Math.max(
        musicResults.length,
        rawAlbumResults.totalResults + rawArtistResults.totalResults
      );
      const bookshelfBookResults = rawBookshelfResults.filter(
        (book) =>
          (!hardcoverCatalogSelected || isHardcoverBookId(book.id)) &&
          bookListingVisible(book, listedBookLanguages, queryString)
      );
      const totalItems =
        tmdbResults.total_results +
        musicTotalResults +
        bookResults.numFound +
        bookshelfBookResults.length +
        rawAuthorResults.numFound +
        rawBookshelfAuthorResults.length +
        rawComicResults.number_of_total_results +
        rawMagazineResults.totalResults;
      const totalPages = Math.max(
        tmdbResults.total_pages,
        Math.ceil(totalItems / 20)
      );

      const bookMediaMap = await findBookMediaForSearchDocs(
        dedupedBookDocs,
        req.user
      );
      const mappedBookResults = dedupedBookDocs.map((doc) => {
        const book = mapOpenLibrarySearchDoc(
          doc,
          bookMediaMap.get(normalizeOpenLibraryWorkId(doc.key))
        );
        if (useOpenLibraryForAudiobooks) book.bookFormat = 'audiobook';
        return book;
      });

      const comicMediaMap = await findComicMediaByComicVineIds(
        comicVolumes.map((volume) => volume.id),
        req.user
      );
      const mappedComicResults = comicVolumes.map((volume) =>
        mapComicVineVolumeResult(volume, comicMediaMap.get(volume.id))
      );
      const magazineMediaMap = await findMagazineMediaByTitles(
        rawMagazineResults.results.map((magazine) => magazine.title),
        req.user
      );
      const mappedMagazineResults = rawMagazineResults.results.map((magazine) =>
        mapLazyLibrarianMagazine(
          magazine,
          [],
          magazineMediaMap.get(normalizeMagazineTitle(magazine.title)),
          magazine.serviceId
        )
      );

      const combinedResults = [
        ...tmdbResults.results,
        ...musicResults,
        ...mappedBookResults,
        ...bookshelfBookResults,
        ...authorResults,
        ...mappedComicResults,
        ...mappedMagazineResults,
      ];

      results = {
        page: tmdbResults.page,
        total_pages: totalPages,
        total_results: totalItems,
        results: combinedResults,
      };
    }

    results.results = results.results.filter(
      (result) =>
        !('mediaType' in result && result.mediaType === 'book') ||
        bookLanguageAllowed(
          'languages' in result ? result.languages : undefined
        )
    );

    results.results = capSearchProviderResults<
      (typeof results.results)[number]
    >(results.results, MAX_COMBINED_SEARCH_RESULTS);

    const movieTvIds = results.results
      .filter(
        (result) =>
          'media_type' in result &&
          (result.media_type === 'movie' || result.media_type === 'tv')
      )
      .map((result) => Number(result.id));

    const musicIds = results.results
      .filter(
        (result) =>
          'media_type' in result &&
          (result.media_type === 'album' || result.media_type === 'artist')
      )
      .map((result) => normalizeMusicBrainzId(result.id.toString()));

    const bookResults = results.results.filter(
      (result): result is ReturnType<typeof mapOpenLibrarySearchDoc> =>
        'mediaType' in result && result.mediaType === 'book'
    );
    const bookIds = bookResults
      .filter(
        (result) =>
          result.mediaInfo === undefined && result.provider !== 'bookshelf'
      )
      .map((result) => normalizeOpenLibraryWorkId(result.id));

    const [movieTvMedia, musicMedia, bookMediaMap] = await Promise.all([
      movieTvIds.length > 0 ? Media.getRelatedMedia(req.user, movieTvIds) : [],
      musicIds.length > 0 ? Media.getRelatedMedia(req.user, musicIds) : [],
      bookIds.length > 0
        ? findBookMediaForBookResults(bookResults, req.user)
        : new Map<string, Media>(),
    ]);

    const media = [...movieTvMedia, ...musicMedia];
    results.results = results.results.map((result) =>
      'mediaType' in result && result.mediaType === 'book'
        ? {
            ...result,
            mediaInfo:
              result.mediaInfo ??
              bookMediaMap.get(normalizeOpenLibraryWorkId(result.id)),
          }
        : result
    );

    const musicServices = [...getSettings().lidarr, ...getSettings().aurral];
    const mappedResults = await mapSearchResults(results.results, media);
    // albums the music library holds (all or part of) say so, as on Music
    // the albums shown are checked against the library itself (fresh counts)
    const shownAlbumIds = mappedResults.flatMap((result) =>
      result.mediaType === 'album' && typeof result.id === 'string'
        ? [result.id]
        : []
    );
    const ownedAlbums = shownAlbumIds.length
      ? await loadDefaultCheckedAlbums(shownAlbumIds)
      : null;
    const qualityEnrichedResults = markOwnedAlbumResults(
      mappedResults,
      ownedAlbums
    ).map((result) =>
      result.mediaType === 'album'
        ? {
            ...result,
            availableQualities: getAvailableMusicQualities(
              result.mediaInfo,
              result.mediaInfo?.requests ?? [],
              musicServices
            ),
            qualityStatuses: getMusicQualityStatuses(
              result.mediaInfo,
              result.mediaInfo?.requests ?? [],
              musicServices
            ),
          }
        : result
    );
    const creditEnrichedResults =
      req.query.includeCredits !== 'false' &&
      (typeFilter === 'movie' || typeFilter === 'tv')
        ? await enrichSearchCredits(
            tmdb,
            qualityEnrichedResults,
            typeFilter,
            language
          )
        : qualityEnrichedResults;

    const hasVideoResults = qualityEnrichedResults.some(
      (result) => result.mediaType === 'movie' || result.mediaType === 'tv'
    );
    const hasCollectionResults = qualityEnrichedResults.some(
      (result) => result.mediaType === 'collection'
    );
    const maturityPolicy =
      req.user && (hasVideoResults || hasCollectionResults)
        ? (maturityPolicyForSearch ??
          (await getUserVideoMaturityPolicy(req.user.id)))
        : { movie: null, tv: null };
    const [allowedMovieResults, allowedTvResults] = await Promise.all([
      filterVideoResultsByMaturityPolicy(
        tmdb,
        maturityPolicy,
        MediaType.MOVIE,
        qualityEnrichedResults.filter((result) => result.mediaType === 'movie'),
        language
      ),
      filterVideoResultsByMaturityPolicy(
        tmdb,
        maturityPolicy,
        MediaType.TV,
        qualityEnrichedResults.filter((result) => result.mediaType === 'tv'),
        language
      ),
    ]);
    const allowedVideoKeys = new Set([
      ...allowedMovieResults.map((result) => `${MediaType.MOVIE}:${result.id}`),
      ...allowedTvResults.map((result) => `${MediaType.TV}:${result.id}`),
    ]);
    const capabilityResults = creditEnrichedResults.filter(
      (result) =>
        !('mediaType' in result) ||
        ((result.mediaType !== 'person' || moviesEnabled || seriesEnabled) &&
          ((result.mediaType !== 'album' && result.mediaType !== 'artist') ||
            musicEnabled) &&
          (result.mediaType !== 'movie' || moviesEnabled) &&
          (result.mediaType !== 'tv' || seriesEnabled) &&
          (result.mediaType !== 'collection' || moviesEnabled) &&
          (result.mediaType !== 'book' || booksEnabled) &&
          (result.mediaType !== 'comic' || comicsEnabled) &&
          (result.mediaType !== 'magazine' || magazinesEnabled))
    );

    const maturityFilteredResults = capabilityResults.filter(
      (result) =>
        (result.mediaType !== 'collection' || maturityPolicy.movie === null) &&
        ((result.mediaType !== 'movie' && result.mediaType !== 'tv') ||
          allowedVideoKeys.has(`${result.mediaType}:${result.id}`))
    );

    const filteredResults = typeFilter
      ? maturityFilteredResults.filter(
          (result) =>
            'mediaType' in result &&
            (typeFilter === 'music'
              ? result.mediaType === 'album' || result.mediaType === 'artist'
              : result.mediaType === typeFilter)
        )
      : maturityFilteredResults;

    const capabilityFiltered =
      capabilityResults.length !== creditEnrichedResults.length ||
      maturityFilteredResults.length !== capabilityResults.length;

    // Results the intent lookup found keep that mark through mapping, so the
    // ranking can lift them ("nate standup" → his specials first).
    const intentKeys = new Set(videoIntentKeys);
    const rankingInput = filteredResults.map((result) =>
      intentKeys.has(`${result.mediaType}:${result.id}`)
        ? { ...result, intentMatch: true }
        : result
    );
    const rankedResults = (hasMusicFilters || resultFilter
      ? rankingInput.map((result) => ({ ...result, matchScore: 0 }))
      : rankSearchResults(rankingInput as RankableResult[], {
          query: queryString,
          correctedQuery,
          entity: intent.entity,
          mediaTypes: mediaTypesForHint(intent.mediaType),
          genreIds: [
            intent.genre?.movieGenreId,
            intent.genre?.tvGenreId,
          ].filter((id): id is number => typeof id === 'number'),
          year: intent.year,
          decade: intent.decade,
        })) as unknown as RankedResult[];
    const musicAllowed = viewerHasMusicAccess(req);
    // a plain name that turned out to be an author or a band leads with
    // their books or music ("penn cole", "radiohead"); a title with its
    // author leads with that book ("saga brian k vaughan")
    const publicIntent = publicSearchIntent(intent);
    const foundLeading =
      intent.kind === 'title' &&
      !intent.mediaType &&
      !intent.format &&
      !intent.role &&
      !hasMusicFilters &&
      !resultFilter
        ? leadingSectionsForResults(rankedResults, queryString)
        : [];
    // music the viewer can't request doesn't lead
    const leading =
      musicAllowed || !foundLeading.some((type) => MUSIC_RESULT_TYPES.has(type))
        ? foundLeading
        : [];
    const topResult =
      page === 1 && !hasMusicFilters && !resultFilter
        ? buildTopResult(
            rankedResults,
            intent,
            videoIntentTop,
            queryString,
            correctedQuery,
            { leading, musicAllowed }
          )
        : undefined;
    if (leading.length)
      publicIntent.sections = [
        ...leading,
        ...publicIntent.sections.filter((type) => !leading.includes(type)),
      ];
    publicIntent.sections = demoteMusicSections(
      publicIntent.sections,
      musicAllowed
    );
    // what was found becomes suggestable and correctable
    learnSearchResults(rankedResults as unknown as Record<string, unknown>[]);

    return {
      status: 200,
      noStore: partial,
      body: {
        page: results.page,
        totalPages: typeSpecificTotalPages ?? results.total_pages,
        totalResults:
          typeSpecificTotalResults ??
          ((typeFilter || capabilityFiltered) && !hasMusicFilters
            ? filteredResults.length
            : results.total_results),
        results: rankedResults,
        ...(partial && { partial: true, failedSources }),
        intent: publicIntent,
        ...(topResult && { topResult }),
        // the typed name found its author or band: no "showing results for"
        ...(correctedQuery && !leading.length && { correctedQuery }),
      },
    };
  } catch (e) {
    logger.debug('Something went wrong retrieving search results', {
      label: 'API',
      errorMessage: e instanceof Error ? e.message : 'Unknown error',
      query: queryString,
    });
    return errorOutcome({
      status: 500,
      message: 'Unable to retrieve search results.',
    });
  }
};

searchRoutes.get('/', async (req, res, next) => {
  const outcome = await runGlobalSearch(req);
  if ('error' in outcome) return next(outcome.error);
  if (outcome.noStore) res.set('Cache-Control', 'no-store');
  return res.status(outcome.status).json(outcome.body);
});

const AUTHOR_GARBAGE_TAG_PATTERN = /\(\s*artist\s*\)/i;
const PODCAST_QUERY_STOPWORDS = new Set([
  'a',
  'an',
  'and',
  'for',
  'in',
  'of',
  'on',
  'the',
  'to',
  'with',
]);

export const isGarbageAuthorName = (name: unknown): boolean => {
  if (typeof name !== 'string' || !name.trim()) return true;
  if (AUTHOR_GARBAGE_TAG_PATTERN.test(name)) return true;
  const tokens = tokenizeSearchText(name);
  if (!tokens.length) return true;
  if (tokens.length >= 2 && tokens.length % 2 === 0) {
    const mid = tokens.length / 2;
    if (tokens.slice(0, mid).join(' ') === tokens.slice(mid).join(' ')) {
      return true;
    }
  }
  const seen = new Set<string>();
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.length <= 1) continue;
    if (i > 0 && tokens[i - 1] === token) return true;
    if (seen.has(token)) return true;
    seen.add(token);
  }
  return false;
};

export const isRelevantAuthorResult = (
  authorName: unknown,
  query: string
): boolean => {
  if (isGarbageAuthorName(authorName)) return false;
  const queryTokens = tokenizeSearchText(query);
  if (!queryTokens.length) return false;
  const nameTokens = tokenizeSearchText(authorName);
  if (!nameTokens.length) return false;
  // the whole name is in the query ("brandon sanderson mistborn" keeps
  // Brandon Sanderson): a title+author search still lists its author
  if (
    nameTokens.length >= 2 &&
    nameTokens.every((nToken) =>
      queryTokens.some((qToken) => wordMatchScore(qToken, nToken) >= 0.7)
    )
  ) {
    return true;
  }
  const used = new Set<number>();
  return queryTokens.every((qToken) => {
    let bestScore = 0;
    let bestIndex = -1;
    for (let i = 0; i < nameTokens.length; i++) {
      if (used.has(i)) continue;
      const score = wordMatchScore(qToken, nameTokens[i]);
      if (score > bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    }
    if (bestIndex >= 0 && bestScore >= 0.7) {
      used.add(bestIndex);
      return true;
    }
    return false;
  });
};

export const isRelevantPodcastResult = (
  title: unknown,
  author: unknown,
  query: string
): boolean => {
  const queryTokens = tokenizeSearchText(query);
  if (!queryTokens.length) return false;
  const meaningfulTokens = queryTokens.filter(
    (token) => !PODCAST_QUERY_STOPWORDS.has(token)
  );
  const targets = meaningfulTokens.length ? meaningfulTokens : queryTokens;
  const haystackTokens = [
    ...tokenizeSearchText(title),
    ...tokenizeSearchText(author),
  ];
  if (!haystackTokens.length) return false;
  return targets.some((qToken) =>
    haystackTokens.some(
      (cToken) =>
        cToken === qToken || (qToken.length >= 3 && cToken.startsWith(qToken))
    )
  );
};

const MAX_PODCAST_SEARCH_RESULTS = 20;

/**
 * The podcasts group of the streamed search: shows from the podcast
 * directory (cached half an hour; iTunes allows about 20 searches a minute),
 * marked with whether the library has them. Null when podcasts are not set
 * up, and for later pages (the directory has one page).
 */
const searchPodcastGroup = async (
  req: Request,
  query: string
): Promise<SearchOutcome | null> => {
  if (parsePositiveInt(req.query.page, 1, 500) !== 1) return null;
  try {
    const shows = await searchPodcastShows(req.user, query);
    if (!shows) return null;
    const results = shows
      .filter((show) => isRelevantPodcastResult(show.title, show.author, query))
      .slice(0, MAX_PODCAST_SEARCH_RESULTS)
      .map((show) => ({
        ...show,
        mediaType: 'podcast' as const,
        id: show.libraryItemId ?? show.itunesId ?? show.feedUrl ?? show.title,
      }));
    return jsonOutcome(200, {
      page: 1,
      totalPages: 1,
      totalResults: results.length,
      results,
    });
  } catch (error) {
    logger.debug('Podcast directory search failed', {
      label: 'Search',
      ...getHttpErrorDetails(error),
    });
    return errorOutcome({ status: 502, message: 'Podcast search failed.' });
  }
};

/** Deadline for one group of the streamed search. */
const STREAM_GROUP_TIMEOUT_MS = SEARCH_PROVIDER_TIMEOUT_MS + 1_000;

/**
 * Streamed global search (newline-delimited JSON).
 *
 * The provider groups (video, music, books, authors, comics, magazines) are
 * searched side by side, each with its own deadline, and each answers on its
 * own line the moment it is done, so TMDB results show in a few hundred
 * milliseconds while a slow Bookshelf or MusicBrainz fills in later or not at
 * all. Lines, in order of arrival:
 *
 *   {"type":"intent", intent, didYouMean?}                         at once
 *   {"type":"results", group, results, totalPages, totalResults,
 *     topResult?, correctedQuery?, partial?, failedSources?, more?} per group
 *
 * A group may answer more than once: a line with "more": true is an early
 * answer (books: the first of the two catalogs) that the group's next line
 * replaces.
 *   {"type":"error", group, status, message}        a group that failed
 *   {"type":"done", totalPages, failedSources, partial, elapsedMs}  last
 *
 * `groups` (comma separated) limits the search to some groups; Lumen leaves
 * out books and comics, which it reads from their own endpoints. A closed
 * connection stops the stream; lookups still running finish into the
 * provider caches so the next search gets them at once.
 */
searchRoutes.get('/stream', async (req, res) => {
  const parsedQuery = parseSearchQuery(req.query.query);
  if ('error' in parsedQuery) {
    return res.status(400).json({ status: 400, message: parsedQuery.error });
  }
  const requested =
    typeof req.query.groups === 'string' && req.query.groups.trim()
      ? req.query.groups.split(',').map((group) => group.trim())
      : undefined;
  if (
    requested?.some(
      (group) => !(SEARCH_GROUPS as readonly string[]).includes(group)
    )
  ) {
    return res.status(400).json({ status: 400, message: 'Unknown group.' });
  }
  const type = typeof req.query.type === 'string' ? req.query.type : undefined;
  // a provider id ("tmdb:603", an ISBN) is one lookup, not one per group
  const groups: SearchGroup[] = findSearchProvider(
    parsedQuery.value.toLowerCase()
  )
    ? ['video']
    : groupsForType(type).filter(
        (group) => !requested || requested.includes(group)
      );
  const startedAt = Date.now();
  const intent = parseSearchIntent(parsedQuery.value);
  refreshPopularSuggestions();
  void ensureLibraryIndex();
  let closed = false;
  res.on('close', () => {
    closed = true;
  });
  res.status(200);
  res.set({
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    // no-transform keeps compression from buffering the stream
    'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  const send = (event: Record<string, unknown>) => {
    if (closed) return;
    res.write(`${JSON.stringify(event)}\n`);
    (res as unknown as { flush?: () => void }).flush?.();
  };
  const didYouMean = correctSearchQuery(parsedQuery.value);
  const streamIntent = publicSearchIntent(intent);
  streamIntent.sections = demoteMusicSections(
    streamIntent.sections,
    viewerHasMusicAccess(req)
  );
  send({
    type: 'intent',
    query: parsedQuery.value,
    intent: streamIntent,
    ...(didYouMean && { didYouMean }),
  });

  let totalPages = 1;
  const failedSources = new Set<string>();
  const sendResults = (
    group: SearchGroup,
    body: Record<string, unknown>,
    extra: Record<string, unknown> = {}
  ) => {
    totalPages = Math.max(totalPages, Number(body.totalPages) || 1);
    send({
      type: 'results',
      group,
      page: body.page,
      totalPages: body.totalPages,
      totalResults: body.totalResults,
      results: body.results,
      ...(body.topResult ? { topResult: body.topResult } : {}),
      ...(body.correctedQuery ? { correctedQuery: body.correctedQuery } : {}),
      ...(body.partial
        ? { partial: true, failedSources: body.failedSources }
        : {}),
      ...extra,
    });
  };
  await Promise.all(
    groups.map(async (group) => {
      // Books come from two slow catalogs (Open Library and Bookshelf, each
      // 1 to 10 s or more). Each is also asked on its own, so whichever has
      // answered first shows at once ("more": true) and the full answer
      // replaces it. Every lookup is shared, so no catalog is asked twice.
      let finalSent = false;
      let earlySent = false;
      if (group === 'books') {
        for (const bookSource of ['openlibrary', 'bookshelf'] as const) {
          void runGlobalSearch(req, { groups: new Set([group]), bookSource })
            .then((early) => {
              if (
                finalSent ||
                earlySent ||
                'error' in early ||
                early.status !== 200 ||
                !Array.isArray(early.body.results) ||
                !early.body.results.length
              )
                return;
              earlySent = true;
              sendResults(group, early.body, { more: true });
            })
            .catch(() => undefined);
        }
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const outcome = await Promise.race([
        (group === 'podcasts'
          ? searchPodcastGroup(req, parsedQuery.value)
          : runGlobalSearch(req, { groups: new Set([group]) })
        ).catch(() => errorOutcome({ status: 500, message: 'Search failed.' })),
        new Promise<undefined>((resolve) => {
          timer = setTimeout(() => resolve(undefined), STREAM_GROUP_TIMEOUT_MS);
        }),
      ]).finally(() => clearTimeout(timer));
      finalSent = true;
      // podcasts not set up (or a later page): the group stays silent
      if (outcome === null) return;
      if (!outcome) {
        failedSources.add(SEARCH_SOURCE_NAMES[group]);
        send({
          type: 'error',
          group,
          status: 504,
          message: `${SEARCH_SOURCE_NAMES[group]} did not answer in time.`,
        });
        return;
      }
      if ('error' in outcome || outcome.status !== 200) {
        failedSources.add(SEARCH_SOURCE_NAMES[group]);
        const error =
          'error' in outcome
            ? outcome.error
            : {
                status: outcome.status,
                message: String(outcome.body.message ?? 'Search failed.'),
              };
        send({ type: 'error', group, ...error });
        return;
      }
      const body = outcome.body;
      for (const source of (body.failedSources as string[] | undefined) ?? []) {
        failedSources.add(source);
      }
      sendResults(group, body);
    })
  );
  send({
    type: 'done',
    totalPages,
    partial: failedSources.size > 0,
    failedSources: [...failedSources],
    elapsedMs: Date.now() - startedAt,
  });
  res.end();
});

searchRoutes.get('/keyword', async (req, res, next) => {
  const parsedQuery = parseSearchQuery(req.query.query);
  if ('error' in parsedQuery) {
    return res.status(400).json({ status: 400, message: parsedQuery.error });
  }

  const tmdb = new TheMovieDb();

  try {
    const results = await tmdb.searchKeyword({
      query: parsedQuery.value,
      page: parsePositiveInt(req.query.page, 1, 500),
    });

    return res.status(200).json(results);
  } catch (e) {
    logger.debug('Something went wrong retrieving keyword search results', {
      label: 'API',
      errorMessage: e.message,
      query: parsedQuery.value,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve keyword search results.',
    });
  }
});

searchRoutes.get('/company', async (req, res, next) => {
  const parsedQuery = parseSearchQuery(req.query.query);
  if ('error' in parsedQuery) {
    return res.status(400).json({ status: 400, message: parsedQuery.error });
  }

  const tmdb = new TheMovieDb();

  try {
    const results = await tmdb.searchCompany({
      query: parsedQuery.value,
      page: parsePositiveInt(req.query.page, 1, 500),
    });

    return res.status(200).json(results);
  } catch (e) {
    logger.debug('Something went wrong retrieving company search results', {
      label: 'API',
      errorMessage: e.message,
      query: parsedQuery.value,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve company search results.',
    });
  }
});

export default searchRoutes;
