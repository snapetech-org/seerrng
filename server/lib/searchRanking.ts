/**
 * Text matching and result ranking for global search.
 *
 * Providers (TMDB, MusicBrainz, Open Library, Bookshelf, ComicVine) each rank
 * their own answers, but they disagree about what a good match is and none of
 * them knows what the household already owns. This module gives every result
 * one comparable score so the server can order each section and pick a "Top
 * result" card.
 *
 * Everything here is synchronous and allocation-light: it runs on every search
 * response and on every autocomplete keystroke.
 */

/** Lowercase, strip accents and punctuation, collapse whitespace. */
export const normalizeSearchText = (value: unknown): string =>
  typeof value !== 'string' && typeof value !== 'number'
    ? ''
    : String(value)
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .toLocaleLowerCase()
        // "Bargatze's" and "Bargatze’s" both become "bargatzes"
        .replace(/['‘’ʼ]/gu, '')
        .replace(/&/g, ' and ')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();

export const tokenizeSearchText = (value: unknown): string[] => {
  const normalized = normalizeSearchText(value);
  return normalized ? normalized.split(' ') : [];
};

const LEADING_ARTICLE = /^(?:the|a|an) /;

/**
 * Optimal string alignment distance (Levenshtein plus adjacent swaps, so
 * "bragatze" is one edit from "bargatze"). Stops early and returns
 * `max + 1` once the distance is known to exceed `max`.
 */
export const editDistance = (left: string, right: string, max = 2): number => {
  if (left === right) return 0;
  if (Math.abs(left.length - right.length) > max) return max + 1;
  if (!left.length) return right.length;
  if (!right.length) return left.length;
  let previousPrevious: number[] = [];
  let previous = Array.from({ length: right.length + 1 }, (_, i) => i);
  for (let i = 1; i <= left.length; i++) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= right.length; j++) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      let value = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + cost
      );
      if (
        i > 1 &&
        j > 1 &&
        left[i - 1] === right[j - 2] &&
        left[i - 2] === right[j - 1]
      ) {
        value = Math.min(value, previousPrevious[j - 2] + 1);
      }
      current[j] = value;
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > max) return max + 1;
    previousPrevious = previous;
    previous = current;
  }
  return previous[right.length];
};

/** How many typos a word of this length may carry and still count. */
export const allowedTypos = (length: number): number =>
  length <= 3 ? 0 : length <= 6 ? 1 : 2;

/**
 * Scores one query word against one candidate word, 0..1.
 *
 * - 1.00 the same word
 * - 0.90 the candidate starts with the query word ("barg" → "bargatze"), so a
 *   name can be found while it is still being typed
 * - 0.80 / 0.70 one or two typos ("bergatze" → "bargatze")
 * - 0.65 a typo inside a prefix ("bergat" → "bargatze")
 * - 0 otherwise
 */
export const wordMatchScore = (query: string, candidate: string): number => {
  if (!query || !candidate) return 0;
  if (query === candidate) return 1;
  if (query.length >= 2 && candidate.startsWith(query)) return 0.9;
  // a short query word may also be a plural or possessive of the candidate
  if (
    candidate.length >= 3 &&
    query.startsWith(candidate) &&
    query.length - candidate.length <= 2
  ) {
    return 0.85;
  }
  const typos = allowedTypos(query.length);
  if (!typos) return 0;
  const distance = editDistance(query, candidate, typos);
  if (distance <= typos) return distance === 1 ? 0.8 : 0.7;
  if (query.length >= 5 && candidate.length > query.length) {
    const prefix = candidate.slice(0, query.length);
    if (editDistance(query, prefix, 1) <= 1) return 0.65;
  }
  return 0;
};

/**
 * Scores how well a candidate title or name answers a query, 0..1.
 *
 * - 1.00 exact (after normalization)
 * - 0.97 exact once a leading "The/A/An" is ignored on either side
 * - 0.92 the title starts with the whole query ("the off" → "The Office")
 * - 0.50–0.90 every query word is found in the title (exactly, as a prefix,
 *   or with a typo); the average word score drives it, a small bonus is given
 *   when the words appear in order, and a small penalty for each title word
 *   the query did not mention ("nate" fits "Nate Bargatze" better than
 *   "Nate Bargatze: The Tennessee Kid")
 * - up to 0.45 only some query words are found
 * - 0.60 the query appears inside the title without word boundaries
 */
export const textMatchScore = (query: unknown, candidate: unknown): number => {
  const q = normalizeSearchText(query);
  const c = normalizeSearchText(candidate);
  if (!q || !c) return 0;
  if (q === c) return 1;
  const qBare = q.replace(LEADING_ARTICLE, '');
  const cBare = c.replace(LEADING_ARTICLE, '');
  if (qBare && qBare === cBare) return 0.97;
  let best = 0;
  if (c.startsWith(q) || (qBare.length >= 3 && cBare.startsWith(qBare))) {
    best = 0.92;
  }

  const queryWords = q.split(' ');
  const candidateWords = c.split(' ');
  const used = new Set<number>();
  let total = 0;
  let matched = 0;
  let inOrder = true;
  let lastIndex = -1;
  for (const word of queryWords) {
    let wordBest = 0;
    let wordIndex = -1;
    for (let index = 0; index < candidateWords.length; index++) {
      if (used.has(index)) continue;
      const score = wordMatchScore(word, candidateWords[index]);
      if (score > wordBest) {
        wordBest = score;
        wordIndex = index;
        if (score === 1) break;
      }
    }
    if (wordIndex >= 0) {
      used.add(wordIndex);
      matched++;
      total += wordBest;
      if (wordIndex < lastIndex) inOrder = false;
      lastIndex = wordIndex;
    }
  }
  if (matched === queryWords.length) {
    const average = total / queryWords.length;
    const extraWords = Math.max(0, candidateWords.length - queryWords.length);
    const score =
      0.5 +
      0.4 * average +
      (inOrder && queryWords.length > 1 ? 0.03 : 0) -
      Math.min(0.12, 0.03 * extraWords);
    best = Math.max(best, Math.min(0.9, score));
  } else if (matched > 0) {
    best = Math.max(
      best,
      0.45 * (matched / queryWords.length) * (total / matched)
    );
  }
  if (q.length >= 3 && c.includes(q)) best = Math.max(best, 0.6);
  return best;
};

/** Best score of the query against any of the candidate's names. */
export const bestTextMatch = (
  queries: readonly string[],
  names: readonly unknown[]
): number => {
  let best = 0;
  for (const query of queries) {
    if (!query) continue;
    for (const name of names) {
      const score = textMatchScore(query, name);
      if (score > best) best = score;
      if (best === 1) return 1;
    }
  }
  return best;
};

/** Fields every ranked result may carry (search results are loosely typed). */
export type RankableResult = {
  id?: string | number;
  mediaType?: string;
  title?: string;
  name?: string;
  originalTitle?: string;
  originalName?: string;
  author?: string;
  'artist-credit'?: { name?: string; artist?: { name?: string } }[];
  releaseDate?: string;
  firstAirDate?: string;
  'first-release-date'?: string;
  firstPublishYear?: number;
  genreIds?: number[];
  popularity?: number;
  score?: number;
  mediaInfo?: { status?: number; status4k?: number } | null;
  ownedTrackCount?: number;
  owned?: boolean;
  intentMatch?: boolean;
};

export type RankingContext = {
  /** The query as typed. */
  query: string;
  /** The query without its intent words ("nate" for "nate standup"). */
  entity?: string;
  /** Media type the query asked for, as a result mediaType list. */
  mediaTypes?: readonly string[];
  /** TMDB genre ids the query asked for (movie and TV ids). */
  genreIds?: readonly number[];
  year?: number;
  decade?: { start: number; end: number };
  /**
   * A spelling correction the video search used ("penny come" for "penn
   * cole" when TMDB found nothing). It scores movies, series and people
   * only: the other catalogs answered the query as typed.
   */
  correctedQuery?: string;
  /**
   * Media types where some result's creator (an album's artist, a book's
   * author) is exactly the query: the query names that artist or author, so
   * that type's results by anyone else only matched loosely.
   */
  creatorTypes?: ReadonlySet<string>;
};

/** Result types the TMDB video search (and its spelling correction) found. */
const VIDEO_TYPES = new Set(['movie', 'tv', 'person', 'collection']);
/** A query that names its creator exactly (after normalization). */
const EXACT_FIT = 0.97;

/** The people a result is by: an album's artists, a book's author. */
export const resultCreators = (result: RankableResult): string[] => [
  ...(typeof result.author === 'string' ? [result.author] : []),
  ...(Array.isArray(result['artist-credit'])
    ? result['artist-credit'].flatMap((credit) =>
        [credit?.name, credit?.artist?.name].filter(
          (name): name is string => typeof name === 'string'
        )
      )
    : []),
];

/** How well the query names the result's creator, 0..1. */
export const creatorMatchScore = (
  query: string,
  result: RankableResult
): number => {
  const creators = resultCreators(result);
  return creators.length ? bestTextMatch([query], creators) : 0;
};

/**
 * How well the query is the result's title plus its creator, 0..1: "saga
 * brian k vaughan" (or "brian k vaughan saga", "saga by brian k vaughan") for
 * Saga by Brian K. Vaughan. Such a query names one work exactly.
 */
export const titleAndCreatorScore = (
  query: string,
  result: RankableResult
): number => {
  if (VIDEO_TYPES.has(result.mediaType ?? '')) return 0;
  const title = result.title ?? result.name;
  if (typeof title !== 'string' || !normalizeSearchText(title)) return 0;
  const typed = normalizeSearchText(query);
  const creators = resultCreators(result).filter(
    (creator) =>
      normalizeSearchText(creator) && normalizeSearchText(creator) !== typed
  );
  // the title alone (or the creator alone) is not this kind of match
  if (!creators.length || textMatchScore(typed, title) >= 0.9) return 0;
  return Math.max(
    0,
    ...creators.flatMap((creator) =>
      [
        `${title} ${creator}`,
        `${creator} ${title}`,
        `${title} by ${creator}`,
      ].map((candidate) => textMatchScore(typed, candidate))
    )
  );
};

// MediaStatus values, repeated here so this module stays dependency free
const STATUS_AVAILABLE = 5;
const STATUS_PARTIALLY_AVAILABLE = 4;
const STATUS_PROCESSING = 3;
const STATUS_PENDING = 2;

const resultNames = (result: RankableResult): unknown[] => [
  result.title,
  result.name,
  result.originalTitle,
  result.originalName,
];

const resultYear = (result: RankableResult): number | undefined => {
  const raw =
    result.releaseDate ??
    result.firstAirDate ??
    result['first-release-date'] ??
    result.firstPublishYear;
  const year = Number(String(raw ?? '').slice(0, 4));
  return Number.isInteger(year) && year > 1800 ? year : undefined;
};

const availabilityScore = (result: RankableResult): number => {
  const status = Math.max(
    result.mediaInfo?.status ?? 0,
    result.mediaInfo?.status4k ?? 0
  );
  if (status === STATUS_AVAILABLE || result.owned) return 1;
  if (
    status === STATUS_PARTIALLY_AVAILABLE ||
    (result.ownedTrackCount ?? 0) > 0
  )
    return 0.7;
  if (status === STATUS_PROCESSING || status === STATUS_PENDING) return 0.3;
  return 0;
};

const popularityScore = (result: RankableResult): number => {
  if (typeof result.popularity === 'number' && result.popularity > 0) {
    // TMDB popularity is open ended: 1 is obscure, 10 known, 100+ a hit.
    return Math.min(1, Math.log10(1 + result.popularity) / 2);
  }
  if (typeof result.score === 'number' && result.score > 0) {
    // MusicBrainz search score, 0..100; it measures text fit, not fame, so
    // it counts for half.
    return Math.min(1, result.score / 100) * 0.5;
  }
  return 0;
};

const intentFitScore = (
  result: RankableResult,
  context: RankingContext
): number => {
  let fit = result.intentMatch ? 1 : 0;
  if (context.mediaTypes?.length && result.mediaType) {
    if (context.mediaTypes.includes(result.mediaType)) fit += 0.4;
  }
  if (context.genreIds?.length && result.genreIds?.length) {
    if (result.genreIds.some((id) => context.genreIds?.includes(id)))
      fit += 0.4;
  }
  if (context.year || context.decade) {
    const year = resultYear(result);
    if (
      year &&
      (year === context.year ||
        (context.decade &&
          year >= context.decade.start &&
          year <= context.decade.end))
    ) {
      fit += 0.4;
    }
  }
  return Math.min(1, fit);
};

/**
 * One comparable score per result, 0..100.
 *
 *   text fit    55 points (45 when the query carries intent words): best of
 *               the typed query and the intent-free entity against title /
 *               name / original title. It dominates so a good title match
 *               beats a merely popular one.
 *   exact       8 bonus points when the title is exactly what was typed, so
 *               "dune" puts Dune above the more popular Dune: Part Two.
 *   intent fit  15 points (25 with intent words): the result came from the
 *               intent lookup (a comedian's stand-up specials for "nate
 *               standup"), or matches the media type, genre, year or decade
 *               the query asked for. With intent words the typed query fits
 *               nothing well, so fitting the intent has to count for more
 *               than a title that happens to equal the entity ("Nate").
 *   owned       10 points: already in the library (available > partly
 *               available > requested), so what can be played now rises.
 *   popularity  7 points: TMDB popularity on a log scale, or half the
 *               MusicBrainz score when that is all there is.
 *   provider    5 points: the provider's own order, as a tie breaker;
 *               position 0 earns all 5, position 40 and later nothing.
 */
export const scoreSearchResult = (
  result: RankableResult,
  context: RankingContext,
  providerPosition = 0
): number => {
  const typed = normalizeSearchText(context.query);
  const hasIntentWords = !!context.entity && context.entity !== typed;
  const names = resultNames(result);
  const video = VIDEO_TYPES.has(result.mediaType ?? '');
  const typedFit = Math.max(
    bestTextMatch([typed], names),
    video && context.correctedQuery
      ? bestTextMatch([context.correctedQuery], names)
      : 0
  );
  let text = hasIntentWords
    ? Math.max(typedFit, bestTextMatch([context.entity as string], names))
    : typedFit;
  let exactBonus = typedFit >= EXACT_FIT ? 8 : 0;
  let penalty = 0;
  const creatorFit = video ? 0 : creatorMatchScore(typed, result);
  if (!video && titleAndCreatorScore(typed, result) >= EXACT_FIT) {
    // "saga brian k vaughan": the query names this very work
    text = 1;
    exactBonus = 8;
  } else if (creatorFit >= EXACT_FIT) {
    // "penn cole": her novels answer the query as well as a near-exact title
    text = Math.max(text, 0.85);
  } else if (context.creatorTypes?.has(result.mediaType ?? '')) {
    // the query names an artist or author: the album "Radiohead" by Wesley
    // Willis, or a book that only mentions "Penn" and "Cole", fits loosely
    text *= 0.75;
    exactBonus = 0;
    // and a centuries-old catalog record (a 1674 pamphlet) fits not at all
    const year = Number(String(result.firstPublishYear ?? '').slice(0, 4));
    if (Number.isInteger(year) && year > 0 && year < 1900) penalty = 20;
  }
  const prior = Math.max(0, 1 - providerPosition / 40);
  return (
    (hasIntentWords ? 45 : 55) * text +
    exactBonus -
    penalty +
    (hasIntentWords ? 25 : 15) * intentFitScore(result, context) +
    10 * availabilityScore(result) +
    7 * popularityScore(result) +
    5 * prior
  );
};

const resultKey = (result: RankableResult) =>
  `${result.mediaType ?? ''}:${String(result.id ?? '')}`;

/**
 * Removes repeated results (the same TMDB title found by the plain search and
 * by the intent lookup, for example). The first copy wins, but it inherits
 * `intentMatch` from a later copy.
 */
export const dedupeSearchResults = <T extends RankableResult>(
  results: readonly T[]
): T[] => {
  const byKey = new Map<string, T>();
  const ordered: T[] = [];
  for (const result of results) {
    const key = resultKey(result);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, result);
      ordered.push(result);
    } else if (result.intentMatch && !existing.intentMatch) {
      existing.intentMatch = true;
    }
  }
  return ordered;
};

/**
 * Orders each media type's results by score while keeping the slots each type
 * occupies, so clients that render the list in order see the same mix of
 * types as before but the best movie first among movies, the best album first
 * among albums, and so on. Adds `matchScore` (0..100, rounded) to each result.
 */
export const rankSearchResults = <T extends RankableResult>(
  results: readonly T[],
  rankingContext: RankingContext
): (T & { matchScore: number })[] => {
  const typed = normalizeSearchText(rankingContext.query);
  const context: RankingContext = {
    ...rankingContext,
    creatorTypes:
      rankingContext.creatorTypes ??
      new Set(
        results
          .filter(
            (result) =>
              !VIDEO_TYPES.has(result.mediaType ?? '') &&
              creatorMatchScore(typed, result) >= EXACT_FIT
          )
          .map((result) => result.mediaType ?? '')
      ),
  };
  const positions = new Map<string, number>();
  const scored = results.map((result) => {
    const type = result.mediaType ?? '';
    const position = positions.get(type) ?? 0;
    positions.set(type, position + 1);
    return {
      ...result,
      matchScore: Math.round(scoreSearchResult(result, context, position)),
    };
  });
  const byType = new Map<string, (T & { matchScore: number })[]>();
  for (const result of scored) {
    const type = result.mediaType ?? '';
    const list = byType.get(type) ?? [];
    list.push(result);
    byType.set(type, list);
  }
  for (const list of byType.values()) {
    // Array.prototype.sort is stable: equal scores keep the provider order
    list.sort((left, right) => right.matchScore - left.matchScore);
  }
  const cursor = new Map<string, number>();
  return scored.map((result) => {
    const type = result.mediaType ?? '';
    const index = cursor.get(type) ?? 0;
    cursor.set(type, index + 1);
    return (byType.get(type) as (T & { matchScore: number })[])[index];
  });
};

/**
 * The sections a plain name query should lead with, from what was found:
 * ['author', 'book'] when it names an author ("penn cole"), ['artist',
 * 'album'] when it names a band or musician ("radiohead"); empty when it
 * doesn't, or when a movie or series has exactly that title (so "frozen"
 * stays a film even if a band is called Frozen). An author or artist counts
 * when one is found by that exact name, or when two or more of the books or
 * albums found are by them.
 */
export const leadingSectionsForResults = (
  results: readonly RankableResult[],
  query: string
): string[] => {
  const typed = normalizeSearchText(query);
  if (!typed) return [];
  // a title with its author or artist names one work: that work's section
  // leads, and nothing reads the query as a misspelling
  const namesWork = (type: string) =>
    results.some(
      (result) =>
        result.mediaType === type &&
        titleAndCreatorScore(typed, result) >= EXACT_FIT
    );
  if (namesWork('book')) return ['book', 'author'];
  if (namesWork('album')) return ['album', 'artist'];
  const exactName = (result: RankableResult) =>
    bestTextMatch([typed], resultNames(result)) >= EXACT_FIT;
  if (
    results.some(
      (result) =>
        (result.mediaType === 'movie' ||
          result.mediaType === 'tv' ||
          result.mediaType === 'collection') &&
        exactName(result)
    )
  )
    return [];
  const evidence = (nameType: string, workType: string) => {
    const named = results.some(
      (result) => result.mediaType === nameType && exactName(result)
    );
    const works = results.filter(
      (result) =>
        result.mediaType === workType &&
        creatorMatchScore(typed, result) >= EXACT_FIT
    ).length;
    return named || works >= 2 ? works + (named ? 1 : 0) : 0;
  };
  const author = evidence('author', 'book');
  const artist = evidence('artist', 'album');
  if (!author && !artist) return [];
  return author >= artist ? ['author', 'book'] : ['artist', 'album'];
};

/** Music result types, which only viewers with music access are offered. */
export const MUSIC_RESULT_TYPES: ReadonlySet<string> = new Set([
  'album',
  'artist',
]);
const TOP_VIDEO_TITLE_TYPES = new Set(['movie', 'tv', 'collection']);
/** TMDB popularity a film or series needs to count as well known. */
export const TOP_VIDEO_MIN_POPULARITY = 5;

/**
 * Which result deserves the Top result card when several fit the query, as a
 * number to compare across result groups (the streamed search sends each
 * group's own top result; Lumen keeps the highest):
 *
 *   3  the query is this work's title and its author or artist
 *   2  a well-known film or series with exactly that title ("the bear" is
 *      the series, not an obscure album called The Bear; "frozen" the film)
 *   1  the author or artist the query names, or their work ("radiohead"
 *      the band rather than the TMDB person called Radiohead)
 *   0  anything else that fits
 *
 * matchScore breaks ties within a level.
 */
export const topResultPriority = (
  result: RankableResult & { matchScore?: number },
  query: string,
  leading: readonly string[] = []
): number => {
  const typed = normalizeSearchText(query);
  const type = result.mediaType ?? '';
  let level = 0;
  if (titleAndCreatorScore(typed, result) >= EXACT_FIT) level = 3;
  else if (
    TOP_VIDEO_TITLE_TYPES.has(type) &&
    bestTextMatch([typed], resultNames(result)) >= EXACT_FIT &&
    (result.popularity ?? 0) >= TOP_VIDEO_MIN_POPULARITY
  )
    level = 2;
  else if (leading.includes(type)) level = 1;
  return level * 1000 + Math.max(0, Math.min(999, result.matchScore ?? 0));
};
