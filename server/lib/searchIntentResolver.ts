/**
 * Turns a parsed search intent into extra TMDB results.
 *
 *   person-works  "nate standup": find the person the entity names (ranking
 *                 comedians higher for stand-up), then their credits that fit
 *                 the intent. For stand-up that is their comedy credits where
 *                 they play themselves, plus TMDB's "stand-up comedy" keyword
 *                 (9716) films they are credited in, plus comedy titles that
 *                 carry their name. When no person fits, the entity is
 *                 searched as a title and filtered by the intent instead.
 *   show-season   "the bear season 3": the best matching series, with the
 *                 season the client should open.
 *   discover      "2015 horror", "80s action movies", "anime": TMDB discover
 *                 by genre, keyword, language, year or decade.
 *
 * Every lookup is cached by ExternalAPI, and the whole resolver runs inside
 * the TMDB provider's own deadline, so it can only add results, never delay
 * or remove the plain search.
 */
import type TheMovieDb from '@server/api/themoviedb';
import type {
  TmdbMovieResult,
  TmdbPersonCredit,
  TmdbPersonResult,
  TmdbTvResult,
} from '@server/api/themoviedb/interfaces';
import type { SearchIntent } from '@server/lib/searchIntent';
import {
  normalizeSearchText,
  textMatchScore,
  tokenizeSearchText,
} from '@server/lib/searchRanking';

export type IntentVideoResult = (TmdbMovieResult | TmdbTvResult) & {
  intentMatch: true;
};

export type IntentTopResult =
  | {
      kind: 'person';
      label?: string;
      person: TmdbPersonResult;
      /** Keys ("movie:123") of the person's works that fit the intent. */
      works: string[];
    }
  | {
      kind: 'title';
      label?: string;
      mediaType: 'movie' | 'tv';
      id: number;
      season?: number;
      episode?: number;
    };

export type IntentResolution = {
  results: IntentVideoResult[];
  people: TmdbPersonResult[];
  topResult?: IntentTopResult;
};

const SELF_CHARACTER = /\b(?:him|her|them)?self\b|\bthemselves\b|^narrator$/i;

/**
 * Whether a title carries the person's whole name ("Nate Bargatze: Hello
 * World" for Nate Bargatze). The surname alone is not enough: a relative's
 * special ("Stephen Bargatze: Out in a Minute") shares it.
 */
const titleNamesPerson = (title: string | undefined, name: string) => {
  const words = new Set(tokenizeSearchText(title ?? ''));
  const parts = tokenizeSearchText(name).filter((part) => part.length > 1);
  return parts.length > 0 && parts.every((part) => words.has(part));
};
const MIN_PERSON_MATCH = 0.6;
const MAX_WORKS = 20;

const keyOf = (result: { media_type?: string; id: number }) =>
  `${result.media_type}:${result.id}`;

const yearOf = (value?: string) => {
  const year = Number(String(value ?? '').slice(0, 4));
  return Number.isInteger(year) && year > 1800 ? year : undefined;
};

const fitsYear = (intent: SearchIntent, date?: string) => {
  if (intent.year === undefined && !intent.decade) return true;
  const year = yearOf(date);
  if (!year) return false;
  return intent.year !== undefined
    ? year === intent.year
    : year >= (intent.decade as { start: number }).start &&
        year <= (intent.decade as { end: number }).end;
};

const genreIdsFor = (intent: SearchIntent) =>
  [intent.genre?.movieGenreId, intent.genre?.tvGenreId].filter(
    (id): id is number => typeof id === 'number'
  );

const creditToResult = (
  credit: TmdbPersonCredit
): IntentVideoResult | undefined => {
  if (credit.media_type === 'movie') {
    return {
      id: credit.id,
      media_type: 'movie',
      title: credit.title,
      original_title: credit.original_title ?? credit.title,
      release_date: credit.release_date,
      overview: credit.overview ?? '',
      poster_path: credit.poster_path,
      backdrop_path: credit.backdrop_path,
      genre_ids: credit.genre_ids ?? [],
      popularity: credit.popularity ?? 0,
      vote_average: credit.vote_average ?? 0,
      vote_count: credit.vote_count ?? 0,
      original_language: credit.original_language ?? '',
      adult: credit.adult === true,
      video: credit.video === true,
      intentMatch: true,
    } as IntentVideoResult;
  }
  if (credit.media_type === 'tv') {
    return {
      id: credit.id,
      media_type: 'tv',
      name: credit.name,
      original_name: credit.original_name ?? credit.name,
      first_air_date: credit.first_air_date,
      origin_country: credit.origin_country ?? [],
      overview: credit.overview ?? '',
      poster_path: credit.poster_path,
      backdrop_path: credit.backdrop_path,
      genre_ids: credit.genre_ids ?? [],
      popularity: credit.popularity ?? 0,
      vote_average: credit.vote_average ?? 0,
      vote_count: credit.vote_count ?? 0,
      original_language: credit.original_language ?? '',
      intentMatch: true,
    } as IntentVideoResult;
  }
  return undefined;
};

const looksLikeComedian = (person: TmdbPersonResult) =>
  (person.known_for ?? []).some(
    (work) =>
      work.genre_ids?.includes(35) ||
      /stand.?up|special/i.test(
        ('title' in work ? work.title : work.name) ?? ''
      )
  );

/**
 * Picks the person the entity most likely names.
 *
 *   name fit      textMatchScore of the entity against the name, 0..1; must
 *                 reach 0.6 ("nate" fits "Nate Bargatze" at 0.875)
 *   comedian      +0.25 for stand-up searches when their known-for titles
 *                 include comedy or stand-up specials
 *   named titles  +0.25 when comedy titles found for the entity carry the
 *                 person's surname ("Nate Bargatze: Hello World")
 *   role          +0.1 when their department fits the asked role
 *   fame          up to +0.15 for TMDB popularity (log scale)
 */
export const pickIntentPerson = (
  entity: string,
  people: readonly TmdbPersonResult[],
  intent: SearchIntent,
  namedTitles: readonly string[] = []
): TmdbPersonResult | undefined => {
  let best: { person: TmdbPersonResult; score: number } | undefined;
  const titleWords = new Set(namedTitles.flatMap(tokenizeSearchText));
  for (const person of people) {
    const nameFit = textMatchScore(entity, person.name);
    if (nameFit < MIN_PERSON_MATCH) continue;
    let score = nameFit;
    if (
      (intent.format === 'standup' || intent.role === 'comedian') &&
      looksLikeComedian(person)
    ) {
      score += 0.25;
    }
    const surname = tokenizeSearchText(person.name).slice(-1)[0];
    if (surname && surname.length > 2 && titleWords.has(surname)) score += 0.25;
    const department = person.known_for_department?.toLowerCase();
    if (
      (intent.role === 'director' && department === 'directing') ||
      ((intent.role === 'actor' || intent.role === 'comedian') &&
        department === 'acting') ||
      (intent.role === 'author' && department === 'writing')
    ) {
      score += 0.1;
    }
    score += Math.min(0.15, Math.log10(1 + (person.popularity ?? 0)) * 0.075);
    if (!best || score > best.score) best = { person, score };
  }
  return best?.person;
};

const filterCreditsForIntent = (
  intent: SearchIntent,
  person: TmdbPersonResult,
  credits: Awaited<ReturnType<TheMovieDb['getPersonCombinedCredits']>>
): IntentVideoResult[] => {
  const genres = genreIdsFor(intent);
  const isStandup = intent.format === 'standup';
  const crewJobs =
    intent.role === 'director'
      ? /^director$/i
      : intent.role === 'author'
        ? /writer|screenplay|novel|author/i
        : undefined;
  const pool: TmdbPersonCredit[] = [
    ...(crewJobs ? [] : credits.cast),
    ...credits.crew.filter((credit) =>
      crewJobs
        ? crewJobs.test(credit.job)
        : isStandup && /writer/i.test(credit.job)
    ),
  ];
  const results: IntentVideoResult[] = [];
  for (const credit of pool) {
    if (credit.media_type !== 'movie' && credit.media_type !== 'tv') continue;
    if (intent.mediaType === 'movie' && credit.media_type !== 'movie') continue;
    if (intent.mediaType === 'tv' && credit.media_type !== 'tv') continue;
    const date =
      credit.media_type === 'movie'
        ? credit.release_date
        : credit.first_air_date;
    if (!fitsYear(intent, date)) continue;
    if (genres.length && !credit.genre_ids?.some((id) => genres.includes(id)))
      continue;
    if (isStandup) {
      const title = normalizeSearchText(credit.title ?? credit.name);
      const character =
        'character' in credit ? String(credit.character ?? '') : '';
      const order =
        'order' in credit ? (credit as { order?: number }).order : undefined;
      const named = titleNamesPerson(title, person.name);
      // their own special: the name is in the title, or they play themselves
      // and are billed first. A guest spot in someone else's special ("Self",
      // billed lower), or one they only wrote, is not theirs. A long-running
      // sitcom they appear in as "Self" once is not a special either, so TV
      // needs the name in the title.
      const headlines = SELF_CHARACTER.test(character) && order === 0;
      if (
        credit.media_type === 'tv' || !('character' in credit)
          ? !named
          : !(named || headlines)
      )
        continue;
    }
    const result = creditToResult(credit);
    if (result) results.push(result);
  }
  return results;
};

const byNewest = (left: IntentVideoResult, right: IntentVideoResult) => {
  const leftDate =
    'release_date' in left ? left.release_date : left.first_air_date;
  const rightDate =
    'release_date' in right ? right.release_date : right.first_air_date;
  return String(rightDate ?? '').localeCompare(String(leftDate ?? ''));
};

const byPopularity = (left: IntentVideoResult, right: IntentVideoResult) =>
  (right.popularity ?? 0) - (left.popularity ?? 0);

const dedupe = (results: IntentVideoResult[]) => {
  const seen = new Set<string>();
  return results.filter((result) => {
    const key = keyOf(result);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const settle = async <T>(promise: Promise<T>, fallback: T): Promise<T> => {
  try {
    return await promise;
  } catch {
    return fallback;
  }
};

const emptyPage = { page: 1, total_pages: 1, total_results: 0, results: [] };

type ResolveOptions = {
  language?: string;
  moviesEnabled: boolean;
  seriesEnabled: boolean;
};

const resolvePersonWorks = async (
  tmdb: TheMovieDb,
  intent: SearchIntent,
  { language, moviesEnabled, seriesEnabled }: ResolveOptions
): Promise<IntentResolution> => {
  const name = intent.creator ?? intent.entity;
  const isStandup = intent.format === 'standup';
  const [people, titleSearch] = await Promise.all([
    settle(tmdb.searchPeople({ query: name, language }), emptyPage),
    // for stand-up the specials usually carry the comedian's name, so a
    // title search for the entity finds them even when the person search
    // ranks someone else first
    isStandup && moviesEnabled
      ? settle(tmdb.searchMovies({ query: name, language }), emptyPage)
      : intent.creator
        ? Promise.resolve(emptyPage)
        : settle(
            tmdb.searchMulti({ query: intent.entity, language }),
            emptyPage
          ),
  ]);
  const genres = genreIdsFor(intent);
  const namedComedy = isStandup
    ? (titleSearch.results as TmdbMovieResult[]).filter(
        (movie) =>
          movie.genre_ids?.includes(35) &&
          textMatchScore(name, movie.title) >= 0.5
      )
    : [];
  const person = pickIntentPerson(
    name,
    people.results,
    intent,
    namedComedy.map((movie) => movie.title)
  );

  if (!person) {
    // no person fits: search the entity as a title and keep what fits
    const titles = (
      titleSearch.results as (TmdbMovieResult | TmdbTvResult)[]
    ).filter(
      (result) =>
        (result.media_type === 'movie' ||
          result.media_type === 'tv' ||
          isStandup) &&
        (!genres.length ||
          result.genre_ids?.some((id) => genres.includes(id))) &&
        fitsYear(
          intent,
          'release_date' in result ? result.release_date : result.first_air_date
        )
    );
    return {
      results: titles.map(
        (result) =>
          ({
            ...result,
            media_type: result.media_type ?? 'movie',
            intentMatch: true,
          }) as IntentVideoResult
      ),
      people: [],
    };
  }

  const [credits, keywordFilms] = await Promise.all([
    settle(tmdb.getPersonCombinedCredits({ personId: person.id, language }), {
      id: person.id,
      cast: [],
      crew: [],
    }),
    isStandup && moviesEnabled && intent.keywordId
      ? settle(
          tmdb.getDiscoverMovies({
            keywords: String(intent.keywordId),
            people: String(person.id),
            language,
          }),
          emptyPage
        )
      : Promise.resolve(emptyPage),
  ]);
  const works = dedupe([
    ...filterCreditsForIntent(intent, person, credits),
    // TMDB's people filter also matches crew (a special they produced for
    // another comedian), so keyword films need their name in the title
    ...(keywordFilms.results as TmdbMovieResult[])
      .filter((movie) => titleNamesPerson(movie.title, person.name))
      .map(
        (movie) =>
          ({
            ...movie,
            media_type: 'movie',
            intentMatch: true,
          }) as IntentVideoResult
      ),
    ...namedComedy
      .filter((movie) => titleNamesPerson(movie.title, person.name))
      .map(
        (movie) =>
          ({
            ...movie,
            media_type: 'movie',
            intentMatch: true,
          }) as IntentVideoResult
      ),
  ])
    .filter(
      (result) =>
        (result.media_type !== 'movie' || moviesEnabled) &&
        (result.media_type !== 'tv' || seriesEnabled)
    )
    .sort(isStandup ? byNewest : byPopularity)
    .slice(0, MAX_WORKS);

  return {
    results: works,
    people: [person],
    topResult: {
      kind: 'person',
      label: intent.label,
      person,
      works: works.map(keyOf),
    },
  };
};

const resolveShowSeason = async (
  tmdb: TheMovieDb,
  intent: SearchIntent,
  { language }: ResolveOptions
): Promise<IntentResolution> => {
  const shows = await settle(
    tmdb.searchTvShows({ query: intent.entity, language }),
    emptyPage
  );
  const show = [...(shows.results as TmdbTvResult[])]
    .map((result, index) => ({
      result,
      score:
        textMatchScore(intent.entity, result.name) * 10 +
        Math.log10(1 + (result.popularity ?? 0)) -
        index * 0.1,
    }))
    .sort((left, right) => right.score - left.score)[0]?.result;
  if (!show || textMatchScore(intent.entity, show.name) < 0.6) {
    return { results: [], people: [] };
  }
  return {
    results: [{ ...show, media_type: 'tv', intentMatch: true }],
    people: [],
    topResult: {
      kind: 'title',
      label:
        intent.season !== undefined ? `Season ${intent.season}` : undefined,
      mediaType: 'tv',
      id: show.id,
      season: intent.season,
      episode: intent.episode,
    },
  };
};

const resolveDiscover = async (
  tmdb: TheMovieDb,
  intent: SearchIntent,
  { language, moviesEnabled, seriesEnabled }: ResolveOptions
): Promise<IntentResolution> => {
  const yearStart = intent.year ?? intent.decade?.start;
  const yearEnd = intent.year ?? intent.decade?.end;
  const wantsMovies =
    moviesEnabled &&
    intent.mediaType !== 'tv' &&
    !!(intent.genre?.movieGenreId || intent.keywordId || yearStart);
  const wantsTv =
    seriesEnabled &&
    intent.mediaType !== 'movie' &&
    intent.format !== 'standup' &&
    !!intent.genre?.tvGenreId;
  if (!wantsMovies && !wantsTv) return { results: [], people: [] };
  const [movies, shows] = await Promise.all([
    wantsMovies
      ? settle(
          tmdb.getDiscoverMovies({
            genre: intent.genre?.movieGenreId
              ? String(intent.genre.movieGenreId)
              : undefined,
            keywords: intent.keywordId ? String(intent.keywordId) : undefined,
            originalLanguage: intent.originalLanguage,
            primaryReleaseDateGte: yearStart ? `${yearStart}-01-01` : undefined,
            primaryReleaseDateLte: yearEnd ? `${yearEnd}-12-31` : undefined,
            voteCountGte: '20',
            language,
          }),
          emptyPage
        )
      : Promise.resolve(emptyPage),
    wantsTv
      ? settle(
          tmdb.getDiscoverTv({
            genre: String(intent.genre?.tvGenreId),
            originalLanguage: intent.originalLanguage,
            firstAirDateGte: yearStart ? `${yearStart}-01-01` : undefined,
            firstAirDateLte: yearEnd ? `${yearEnd}-12-31` : undefined,
            voteCountGte: '20',
            language,
          }),
          emptyPage
        )
      : Promise.resolve(emptyPage),
  ]);
  return {
    results: [
      ...(movies.results as TmdbMovieResult[]).map(
        (movie) =>
          ({
            ...movie,
            media_type: 'movie',
            intentMatch: true,
          }) as IntentVideoResult
      ),
      ...(shows.results as TmdbTvResult[]).map(
        (show) =>
          ({
            ...show,
            media_type: 'tv',
            intentMatch: true,
          }) as IntentVideoResult
      ),
    ]
      .sort(byPopularity)
      .slice(0, MAX_WORKS),
    people: [],
  };
};

/** Whether the intent needs any TMDB lookups beyond the plain search. */
export const intentNeedsVideoLookup = (intent: SearchIntent) =>
  (intent.kind === 'person-works' &&
    intent.format !== 'live' &&
    intent.format !== 'audiobook' &&
    intent.format !== 'ebook' &&
    intent.format !== 'soundtrack' &&
    intent.format !== 'album' &&
    intent.role !== 'author' &&
    intent.role !== 'narrator' &&
    intent.role !== 'artist' &&
    intent.mediaType !== 'book' &&
    intent.mediaType !== 'music' &&
    intent.mediaType !== 'comic' &&
    intent.mediaType !== 'podcast') ||
  intent.kind === 'show-season' ||
  (intent.kind === 'discover' &&
    intent.mediaType !== 'book' &&
    intent.mediaType !== 'music' &&
    intent.mediaType !== 'comic' &&
    intent.mediaType !== 'podcast');

export const resolveVideoIntent = async (
  tmdb: TheMovieDb,
  intent: SearchIntent,
  options: ResolveOptions
): Promise<IntentResolution> => {
  if (!intentNeedsVideoLookup(intent)) return { results: [], people: [] };
  if (intent.kind === 'show-season') {
    return options.seriesEnabled
      ? resolveShowSeason(tmdb, intent, options)
      : { results: [], people: [] };
  }
  if (intent.kind === 'discover') return resolveDiscover(tmdb, intent, options);
  return resolvePersonWorks(tmdb, intent, options);
};
