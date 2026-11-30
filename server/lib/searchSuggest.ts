/**
 * In-memory index behind search suggestions (autocomplete) and "did you
 * mean" corrections. Answers come from memory only, so they are fast enough
 * to run on every keystroke.
 *
 * Sources, best first:
 *   library   titles the household has (MediaSearchMetadata joined to Media):
 *             their titles, creators, artists and authors. Loaded on first
 *             use and refreshed every 15 minutes in the background.
 *   learned   titles and people seen in recent search answers (TMDB,
 *             MusicBrainz, books, authors). What anyone searched for recently
 *             becomes suggestable, typos included. Capped, oldest dropped.
 *   popular   TMDB trending titles and people, refreshed hourly.
 *   dictionary  TMDB popular people and popular stand-up specials (keyword
 *             9716; their titles carry the comedians' names), refreshed
 *             daily. Library people (creators, directors, artists, authors)
 *             are part of the library entries' words.
 *
 * The vocabulary of every indexed word doubles as the dictionary for "did
 * you mean": a query word the index does not know is replaced by the closest
 * known word within the allowed typos ("bergatze" → "bargatze").
 */
import { MediaStatus, MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import { MediaSearchMetadata } from '@server/entity/MediaSearchMetadata';
import {
  allowedTypos,
  editDistance,
  normalizeSearchText,
  textMatchScore,
  tokenizeSearchText,
} from '@server/lib/searchRanking';
import logger from '@server/logger';

export const SUGGEST_MEDIA_TYPES = [
  'movie',
  'tv',
  'person',
  'collection',
  'album',
  'artist',
  'book',
  'author',
  'comic',
] as const;
export type SuggestMediaType = (typeof SUGGEST_MEDIA_TYPES)[number];

export type SuggestEntry = {
  mediaType: SuggestMediaType;
  id: string | number;
  title: string;
  year?: string;
  /** A TMDB image path ("/abc.jpg"). */
  posterPath?: string;
  /** A full picture address or a local art route (book covers, music art). */
  image?: string;
  subtitle?: string;
  popularity: number;
  owned: boolean;
  source: 'library' | 'learned' | 'popular';
  /** People: their department ("Acting") and whether they do comedy. */
  department?: string;
  comedian?: boolean;
  /** TMDB maturity: never suggested. */
  adult?: boolean;
};

type IndexedEntry = SuggestEntry & {
  key: string;
  norm: string;
  words: string[];
  seenAt: number;
};

const LIBRARY_REFRESH_MS = 15 * 60 * 1000;
const POPULAR_REFRESH_MS = 60 * 60 * 1000;
const DICTIONARY_REFRESH_MS = 24 * 60 * 60 * 1000;
const MAX_LEARNED = 5_000;
const MAX_LIBRARY = 25_000;

const library = new Map<string, IndexedEntry>();
const learned = new Map<string, IndexedEntry>();
const popular = new Map<string, IndexedEntry>();
// popular people and stand-up specials, seeded daily for "did you mean"
const dictionary = new Map<string, IndexedEntry>();
let dictionaryLoadedAt = 0;
// first letter of each word → entries, so a lookup scores a few hundred
// entries instead of every one
const buckets = new Map<string, Set<IndexedEntry>>();
const vocabulary = new Map<string, number>();
let libraryLoadedAt = 0;
let libraryLoading: Promise<void> | undefined;
let popularLoadedAt = 0;

const keyOf = (entry: Pick<SuggestEntry, 'mediaType' | 'id'>) =>
  `${entry.mediaType}:${entry.id}`;

const addToBuckets = (entry: IndexedEntry) => {
  for (const word of new Set(entry.words)) {
    const letter = word[0];
    if (!letter) continue;
    let bucket = buckets.get(letter);
    if (!bucket) {
      bucket = new Set();
      buckets.set(letter, bucket);
    }
    bucket.add(entry);
    vocabulary.set(word, (vocabulary.get(word) ?? 0) + 1);
  }
};

const removeFromBuckets = (entry: IndexedEntry) => {
  for (const word of new Set(entry.words)) {
    buckets.get(word[0])?.delete(entry);
    const count = (vocabulary.get(word) ?? 1) - 1;
    if (count <= 0) vocabulary.delete(word);
    else vocabulary.set(word, count);
  }
};

const index = (
  store: Map<string, IndexedEntry>,
  entry: SuggestEntry,
  extraWords: string[] = []
) => {
  const title = entry.title?.trim();
  if (!title || entry.adult) return;
  const key = keyOf(entry);
  const existing = store.get(key);
  if (existing) removeFromBuckets(existing);
  const norm = normalizeSearchText(title);
  if (!norm) return;
  const indexed: IndexedEntry = {
    ...entry,
    title,
    key,
    norm,
    words: [...norm.split(' '), ...extraWords.flatMap(tokenizeSearchText)],
    seenAt: Date.now(),
    // keep what an earlier sighting knew
    owned: entry.owned || !!existing?.owned,
    comedian: entry.comedian || existing?.comedian,
    posterPath: entry.posterPath ?? existing?.posterPath,
    image: entry.image ?? existing?.image,
    subtitle: entry.subtitle ?? existing?.subtitle,
  };
  store.delete(key);
  store.set(key, indexed);
  addToBuckets(indexed);
};

const trimLearned = () => {
  while (learned.size > MAX_LEARNED) {
    const oldest = learned.values().next().value;
    if (!oldest) break;
    learned.delete(oldest.key);
    removeFromBuckets(oldest);
  }
};

// a book's author and an album's artist find it too ("brandon sanderson"
// suggests The Final Empire), as library entries' creators do
const creatorWords = (entry: Pick<SuggestEntry, 'mediaType' | 'subtitle'>) =>
  entry.subtitle &&
  (entry.mediaType === 'book' ||
    entry.mediaType === 'album' ||
    entry.mediaType === 'comic')
    ? [entry.subtitle]
    : [];

/** Remembers entries a live catalog lookup found (Aurral, Open Library). */
export const learnSuggestEntries = (entries: readonly SuggestEntry[]) => {
  for (const entry of entries)
    index(learned, { ...entry, source: 'learned' }, creatorWords(entry));
  trimLearned();
};

const pictureOf = (result: Record<string, unknown>) => {
  for (const value of [
    result.posterPath,
    result.profilePath,
    result.artistThumb,
  ]) {
    if (typeof value !== 'string' || !value) continue;
    return value.startsWith('/') && !value.startsWith('/api/')
      ? { posterPath: value }
      : { image: value };
  }
  return {};
};

/** Remembers titles and people from a search answer. */
export const learnSearchResults = (
  results: readonly Record<string, unknown>[]
) => {
  for (const result of results) {
    const mediaType = result.mediaType as SuggestMediaType | undefined;
    if (!mediaType || result.adult === true) continue;
    const id = result.id as string | number | undefined;
    if (id === undefined || id === null || id === '') continue;
    const title = String(result.title ?? result.name ?? '');
    if (!title) continue;
    const date = String(
      result.releaseDate ??
        result.firstAirDate ??
        result['first-release-date'] ??
        result.firstPublishYear ??
        result.startYear ??
        ''
    );
    const mediaInfo = result.mediaInfo as { status?: number } | undefined;
    const knownFor = Array.isArray(result.knownFor)
      ? (result.knownFor as {
          genreIds?: number[];
          title?: string;
          name?: string;
        }[])
      : [];
    const artistCredit = Array.isArray(result['artist-credit'])
      ? (result['artist-credit'] as { name?: string }[])
          .map((credit) => credit.name)
          .filter(Boolean)
          .join(', ')
      : undefined;
    const subtitle =
      mediaType === 'person'
        ? knownFor
            .slice(0, 2)
            .map((work) => work.title ?? work.name)
            .filter(Boolean)
            .join(', ') || undefined
        : typeof result.author === 'string' && result.author
          ? result.author
          : artistCredit;
    index(
      learned,
      {
        mediaType,
        id,
        title,
        year: /^\d{4}/.test(date) ? date.slice(0, 4) : undefined,
        ...pictureOf(result),
        subtitle,
        popularity: Number(result.popularity ?? 0) || 0,
        owned:
          mediaInfo?.status === MediaStatus.AVAILABLE ||
          mediaInfo?.status === MediaStatus.PARTIALLY_AVAILABLE ||
          result.owned === true,
        source: 'learned',
        department: result.knownForDepartment as string | undefined,
        comedian:
          mediaType === 'person' &&
          knownFor.some(
            (work) =>
              work.genreIds?.includes(35) ||
              /stand.?up|special/i.test(work.title ?? work.name ?? '')
          ),
      },
      creatorWords({ mediaType, subtitle })
    );
  }
  trimLearned();
};

/** Seeds trending titles and people (called with TMDB trending results). */
export const setPopularEntries = (entries: readonly SuggestEntry[]) => {
  for (const entry of popular.values()) removeFromBuckets(entry);
  popular.clear();
  for (const entry of entries) index(popular, { ...entry, source: 'popular' });
  popularLoadedAt = Date.now();
};

export const popularEntriesStale = () =>
  Date.now() - popularLoadedAt > POPULAR_REFRESH_MS;

/** Seeds the "did you mean" dictionary (popular people, specials). */
export const setDictionaryEntries = (entries: readonly SuggestEntry[]) => {
  for (const entry of dictionary.values()) removeFromBuckets(entry);
  dictionary.clear();
  for (const entry of entries)
    index(dictionary, { ...entry, source: 'popular' });
  dictionaryLoadedAt = Date.now();
};

export const dictionaryEntriesStale = () =>
  Date.now() - dictionaryLoadedAt > DICTIONARY_REFRESH_MS;

const MEDIA_TYPE_NAMES: Partial<Record<MediaType, SuggestMediaType>> = {
  [MediaType.MOVIE]: 'movie',
  [MediaType.TV]: 'tv',
  [MediaType.MUSIC]: 'album',
  [MediaType.BOOK]: 'book',
  [MediaType.COMIC]: 'comic',
};

/**
 * The id a book page opens by, from a library book's identifiers (book pages
 * store "<id> <edition> <isbn>"): an Open Library work or a Bookshelf book.
 */
export const bookPageId = (externalIds?: string | null) =>
  externalIds
    ?.split(/\s+/)
    .find(
      (token) => /^OL[1-9]\d*W$/.test(token) || /^bookshelf:\d+:/.test(token)
    );

const loadLibrary = async () => {
  const rows = await getRepository(MediaSearchMetadata)
    .createQueryBuilder('metadata')
    .innerJoin('metadata.media', 'media')
    .select([
      'metadata.mediaId',
      'metadata.title',
      'metadata.alternateTitle',
      'metadata.releaseDate',
      'metadata.posterPath',
      'metadata.creator',
      'metadata.director',
      'metadata.artist',
      'metadata.author',
      'metadata.externalIds',
      'media.id',
      'media.mediaType',
      'media.tmdbId',
      'media.mbId',
      'media.status',
    ])
    .where('metadata.title IS NOT NULL')
    .orderBy('metadata.refreshedAt', 'DESC')
    .take(MAX_LIBRARY)
    .getMany();
  for (const entry of library.values()) removeFromBuckets(entry);
  library.clear();
  for (const row of rows) {
    const media = row.media;
    const mediaType = media ? MEDIA_TYPE_NAMES[media.mediaType] : undefined;
    if (!media || !mediaType || !row.title) continue;
    const id =
      mediaType === 'movie' || mediaType === 'tv'
        ? media.tmdbId
        : mediaType === 'album'
          ? media.mbId
          : mediaType === 'book'
            ? bookPageId(row.externalIds)
            : undefined;
    // comics, and books without an Open Library or Bookshelf id, have no
    // page id here; they still feed the vocabulary for corrections through
    // their words
    const people = [row.creator, row.director, row.artist, row.author].filter(
      (value): value is string => !!value
    );
    index(
      library,
      {
        mediaType,
        id: id ?? `media-${media.id}`,
        title: row.title,
        year: row.releaseDate?.slice(0, 4),
        ...pictureOf({ posterPath: row.posterPath }),
        subtitle: row.artist ?? row.author ?? row.creator ?? undefined,
        popularity: 0,
        owned:
          media.status === MediaStatus.AVAILABLE ||
          media.status === MediaStatus.PARTIALLY_AVAILABLE,
        source: 'library',
      },
      [row.alternateTitle ?? '', ...people]
    );
  }
  libraryLoadedAt = Date.now();
};

/**
 * Loads the library index when it is missing or stale. Never throws; the
 * first caller may await it, later refreshes happen in the background.
 */
export const ensureLibraryIndex = (): Promise<void> => {
  if (libraryLoading) return libraryLoading;
  if (libraryLoadedAt && Date.now() - libraryLoadedAt < LIBRARY_REFRESH_MS) {
    return Promise.resolve();
  }
  libraryLoading = loadLibrary()
    .catch((error: unknown) => {
      logger.debug('Search suggestion library index failed to load', {
        label: 'Search',
        errorMessage: error instanceof Error ? error.message : String(error),
      });
      // try again on a later request, not on every keystroke
      libraryLoadedAt = Date.now() - LIBRARY_REFRESH_MS + 60_000;
    })
    .finally(() => {
      libraryLoading = undefined;
    });
  return libraryLoading;
};

/**
 * "Did you mean": replaces each query word the index does not know with the
 * most common known word within the allowed typos. Returns undefined when
 * nothing changes.
 */
export const correctSearchQuery = (query: string): string | undefined => {
  const words = tokenizeSearchText(query);
  if (!words.length) return undefined;
  let changed = false;
  const corrected = words.map((word) => {
    if (word.length < 4 || vocabulary.has(word) || /^\d+$/.test(word))
      return word;
    const typos = allowedTypos(word.length);
    let best: { word: string; distance: number; count: number } | undefined;
    // typos rarely hit the first letter; check its bucket and the second
    // letter's so a swapped first pair is still found
    const letters = new Set([word[0], word[1]]);
    for (const [candidate, count] of vocabulary) {
      if (!letters.has(candidate[0]) || candidate.length < 3) continue;
      if (Math.abs(candidate.length - word.length) > typos) continue;
      const distance = editDistance(word, candidate, typos);
      if (distance > typos) continue;
      if (
        !best ||
        distance < best.distance ||
        (distance === best.distance && count > best.count)
      ) {
        best = { word: candidate, distance, count };
      }
    }
    if (best) {
      changed = true;
      return best.word;
    }
    return word;
  });
  return changed ? corrected.join(' ') : undefined;
};

export type SuggestionMatch = SuggestEntry & { score: number };

/**
 * Index entries matching a partial query, best first.
 *
 *   text      textMatchScore, where the last word counts as a prefix (it is
 *             still being typed); must reach 0.55
 *   source    library +0.08 (owned +0.07 more), popular +0.03
 *   fame      up to +0.08 for popularity (log scale)
 */
export const matchSuggestions = (
  query: string,
  {
    limit = 8,
    allow = () => true,
  }: { limit?: number; allow?: (entry: SuggestEntry) => boolean } = {}
): SuggestionMatch[] => {
  const words = tokenizeSearchText(query);
  if (!words.length) return [];
  const candidates = new Set<IndexedEntry>();
  for (const word of words) {
    for (const entry of buckets.get(word[0]) ?? []) candidates.add(entry);
  }
  const best = new Map<string, SuggestionMatch>();
  for (const entry of candidates) {
    if (!allow(entry)) continue;
    const text = Math.max(
      textMatchScore(query, entry.title),
      // "nate standup" still finds Nate Bargatze through his words
      entry.words.length > entry.norm.split(' ').length
        ? textMatchScore(query, entry.words.join(' ')) * 0.9
        : 0
    );
    if (text < 0.55) continue;
    const score =
      text +
      (entry.source === 'library'
        ? 0.08
        : entry.source === 'popular'
          ? 0.03
          : 0) +
      (entry.owned ? 0.07 : 0) +
      Math.min(0.08, Math.log10(1 + entry.popularity) * 0.04);
    const existing = best.get(entry.key);
    if (!existing || existing.score < score) {
      best.set(entry.key, {
        mediaType: entry.mediaType,
        id: entry.id,
        title: entry.title,
        year: entry.year,
        posterPath: entry.posterPath,
        image: entry.image,
        subtitle: entry.subtitle,
        popularity: entry.popularity,
        owned: entry.owned,
        source: entry.source,
        department: entry.department,
        comedian: entry.comedian,
        score,
      });
    }
  }
  return [...best.values()]
    .sort((left, right) => right.score - left.score)
    .slice(0, limit);
};

/** For tests. */
export const resetSearchSuggestIndex = () => {
  library.clear();
  learned.clear();
  popular.clear();
  dictionary.clear();
  buckets.clear();
  vocabulary.clear();
  libraryLoadedAt = 0;
  popularLoadedAt = 0;
  dictionaryLoadedAt = 0;
  libraryLoading = undefined;
};
