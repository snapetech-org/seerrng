/**
 * Query understanding for global search.
 *
 * Splits what was typed into the thing being looked for (the "entity": a
 * title, a person, an artist) and the words that only describe it (intent
 * words: a format such as "standup" or "audiobook", a genre, a media type,
 * a season, a year or decade, a role such as "director").
 *
 *   "nate standup"           entity "nate", format standup
 *   "metallica live"         entity "metallica", format live (music)
 *   "brandon sanderson audiobook"  entity "brandon sanderson", format audiobook
 *   "the bear season 3"      entity "the bear", season 3
 *   "2015 horror"            no entity, year 2015, genre Horror
 *   "80s action movies"      no entity, decade 1980s, genre Action, movies
 *
 * The parse is a hint, never a filter: global search still runs the query
 * exactly as typed, and adds what the intent finds on top. A wrong guess
 * ("live" in a title) therefore costs nothing but a slightly different order.
 */
import { normalizeSearchText } from '@server/lib/searchRanking';

export type SearchFormat =
  | 'standup'
  | 'documentary'
  | 'anime'
  | 'live'
  | 'audiobook'
  | 'ebook'
  | 'album'
  | 'soundtrack'
  | 'manga';

export type SearchMediaHint =
  'movie' | 'tv' | 'book' | 'music' | 'podcast' | 'comic' | 'person';

export type SearchPersonRole =
  'actor' | 'director' | 'author' | 'artist' | 'comedian' | 'narrator';

export type SearchGenre = {
  /** English display name, e.g. "Horror". */
  name: string;
  movieGenreId?: number;
  tvGenreId?: number;
};

export type SearchIntentKind =
  /** A plain title or name search. */
  | 'title'
  /** Find a person, then the works of theirs that fit ("nate standup"). */
  | 'person-works'
  /** No entity: browse by genre, format, year or decade ("2015 horror"). */
  | 'discover'
  /** A series and a season ("the bear season 3"). */
  | 'show-season';

export type SearchIntent = {
  query: string;
  normalized: string;
  /** Query words that are not intent words, in normalized form. */
  entity: string;
  entityWords: string[];
  /** The intent phrases that were recognized, in normalized form. */
  matched: string[];
  kind: SearchIntentKind;
  format?: SearchFormat;
  mediaType?: SearchMediaHint;
  genre?: SearchGenre;
  /** TMDB keyword to look for, e.g. 9716 "stand-up comedy". */
  keywordId?: number;
  /** Original language, e.g. "ja" for anime. */
  originalLanguage?: string;
  year?: number;
  decade?: { start: number; end: number };
  season?: number;
  episode?: number;
  role?: SearchPersonRole;
  /** "dune by frank herbert": the part after "by". */
  creator?: string;
  /** Short English label for the intent, e.g. "Stand-up specials". */
  label?: string;
};

/** TMDB keyword "stand-up comedy". */
export const STANDUP_KEYWORD_ID = 9716;
const COMEDY: SearchGenre = { name: 'Comedy', movieGenreId: 35, tvGenreId: 35 };
const DOCUMENTARY: SearchGenre = {
  name: 'Documentary',
  movieGenreId: 99,
  tvGenreId: 99,
};
const ANIMATION: SearchGenre = {
  name: 'Animation',
  movieGenreId: 16,
  tvGenreId: 16,
};

type Rule = {
  words: string[];
  /** Only at the start or end of the query, where descriptors usually go. */
  edge?: boolean;
  /** Only at the very end of the query. */
  end?: boolean;
  /** Only when other words remain to search for. */
  needsEntity?: boolean;
  apply: (intent: SearchIntent) => void;
};

const genre =
  (name: string, movieGenreId?: number, tvGenreId?: number) =>
  (intent: SearchIntent) => {
    intent.genre ??= { name, movieGenreId, tvGenreId };
  };
const media = (type: SearchMediaHint) => (intent: SearchIntent) => {
  intent.mediaType ??= type;
};
const role = (value: SearchPersonRole) => (intent: SearchIntent) => {
  intent.role ??= value;
};
const standup = (intent: SearchIntent) => {
  intent.format = 'standup';
  intent.genre = COMEDY;
  intent.keywordId = STANDUP_KEYWORD_ID;
};

const forms = (...words: string[]) => words.map((word) => word.split(' '));
const rules: Rule[] = [
  // stand-up comedy ("stand-up" and "stand up" normalize to the same words)
  ...forms(
    'stand up comedy specials',
    'stand up comedy special',
    'stand up specials',
    'stand up special',
    'standup specials',
    'standup special',
    'stand up comedy',
    'standup comedy',
    'comedy specials',
    'comedy special',
    'stand up',
    'standup',
    'standups'
  ).map((words) => ({ words, apply: standup })),
  { words: ['comedian'], edge: true, apply: role('comedian') },
  { words: ['comedians'], edge: true, apply: role('comedian') },
  // "nate bargatze specials": a trailing "special(s)" after a name
  { words: ['specials'], end: true, needsEntity: true, apply: standup },
  { words: ['special'], end: true, needsEntity: true, apply: standup },

  // formats
  ...forms('documentary', 'documentaries', 'docuseries', 'docu series').map(
    (words) => ({
      words,
      edge: true,
      apply: (intent: SearchIntent) => {
        intent.format = 'documentary';
        intent.genre = DOCUMENTARY;
      },
    })
  ),
  {
    words: ['doc'],
    end: true,
    needsEntity: true,
    apply: (intent) => {
      intent.format = 'documentary';
      intent.genre = DOCUMENTARY;
    },
  },
  {
    words: ['anime'],
    edge: true,
    apply: (intent) => {
      intent.format = 'anime';
      intent.genre = ANIMATION;
      intent.originalLanguage = 'ja';
    },
  },
  ...forms('live albums', 'live album', 'in concert', 'live').map((words) => ({
    words,
    end: true,
    needsEntity: true,
    apply: (intent: SearchIntent) => {
      intent.format = 'live';
      intent.mediaType ??= 'music';
    },
  })),
  ...forms('audiobooks', 'audiobook', 'audio books', 'audio book').map(
    (words) => ({
      words,
      edge: true,
      apply: (intent: SearchIntent) => {
        intent.format = 'audiobook';
        intent.mediaType = 'book';
      },
    })
  ),
  ...forms('ebooks', 'ebook', 'e books', 'e book').map((words) => ({
    words,
    edge: true,
    apply: (intent: SearchIntent) => {
      intent.format = 'ebook';
      intent.mediaType = 'book';
    },
  })),
  ...forms('soundtrack', 'original soundtrack', 'ost', 'score').map(
    (words) => ({
      words,
      end: true,
      needsEntity: true,
      apply: (intent: SearchIntent) => {
        intent.format = 'soundtrack';
        intent.mediaType = 'music';
      },
    })
  ),
  ...forms('albums', 'album', 'discography', 'lp').map((words) => ({
    words,
    edge: true,
    apply: (intent: SearchIntent) => {
      intent.format ??= 'album';
      intent.mediaType = 'music';
    },
  })),
  ...forms('manga', 'manhwa', 'manhua').map((words) => ({
    words,
    edge: true,
    apply: (intent: SearchIntent) => {
      intent.format = 'manga';
      intent.mediaType = 'comic';
    },
  })),

  // media types
  ...forms(
    'tv shows',
    'tv show',
    'tv series',
    'miniseries',
    'series',
    'shows',
    'show',
    'tv'
  ).map((words) => ({ words, edge: true, apply: media('tv') })),
  ...forms('movies', 'movie', 'films', 'film').map((words) => ({
    words,
    edge: true,
    apply: media('movie'),
  })),
  ...forms('books', 'book', 'novels', 'novel').map((words) => ({
    words,
    edge: true,
    apply: media('book'),
  })),
  ...forms('songs', 'song', 'tracks', 'music').map((words) => ({
    words,
    edge: true,
    apply: media('music'),
  })),
  ...forms('podcasts', 'podcast').map((words) => ({
    words,
    edge: true,
    apply: media('podcast'),
  })),
  ...forms('graphic novels', 'graphic novel', 'comics', 'comic').map(
    (words) => ({ words, edge: true, apply: media('comic') })
  ),

  // roles
  ...forms('actor', 'actress').map((words) => ({
    words,
    edge: true,
    apply: role('actor'),
  })),
  { words: ['director'], edge: true, apply: role('director') },
  { words: ['author'], edge: true, apply: role('author') },
  { words: ['narrator'], edge: true, apply: role('narrator') },
  ...forms('band', 'artist', 'singer', 'rapper').map((words) => ({
    words,
    edge: true,
    apply: role('artist'),
  })),

  // genres: only at the edges ("the comedy of errors" stays a title)
  ...forms('action').map((words) => ({
    words,
    edge: true,
    apply: genre('Action', 28, 10759),
  })),
  ...forms('adventure').map((words) => ({
    words,
    edge: true,
    apply: genre('Adventure', 12, 10759),
  })),
  ...forms('animated', 'animation', 'cartoon', 'cartoons').map((words) => ({
    words,
    edge: true,
    apply: genre('Animation', 16, 16),
  })),
  ...forms('comedy', 'comedies').map((words) => ({
    words,
    edge: true,
    apply: genre('Comedy', 35, 35),
  })),
  ...forms('true crime').map((words) => ({
    words,
    edge: true,
    apply: (intent: SearchIntent) => {
      intent.genre ??= DOCUMENTARY;
      intent.format ??= 'documentary';
    },
  })),
  ...forms('crime').map((words) => ({
    words,
    edge: true,
    apply: genre('Crime', 80, 80),
  })),
  ...forms('drama', 'dramas').map((words) => ({
    words,
    edge: true,
    apply: genre('Drama', 18, 18),
  })),
  ...forms('family', 'kids').map((words) => ({
    words,
    edge: true,
    apply: genre('Family', 10751, 10751),
  })),
  ...forms('fantasy').map((words) => ({
    words,
    edge: true,
    apply: genre('Fantasy', 14, 10765),
  })),
  ...forms('historical').map((words) => ({
    words,
    edge: true,
    apply: genre('History', 36),
  })),
  ...forms('horror', 'scary').map((words) => ({
    words,
    edge: true,
    apply: genre('Horror', 27),
  })),
  ...forms('musical', 'musicals').map((words) => ({
    words,
    edge: true,
    apply: genre('Music', 10402),
  })),
  ...forms('mystery', 'mysteries').map((words) => ({
    words,
    edge: true,
    apply: genre('Mystery', 9648, 9648),
  })),
  ...forms('romance', 'romantic', 'romcom', 'rom com').map((words) => ({
    words,
    edge: true,
    apply: genre('Romance', 10749),
  })),
  ...forms('science fiction', 'sci fi', 'scifi').map((words) => ({
    words,
    edge: true,
    apply: genre('Science Fiction', 878, 10765),
  })),
  ...forms('thriller', 'thrillers').map((words) => ({
    words,
    edge: true,
    apply: genre('Thriller', 53),
  })),
  ...forms('war').map((words) => ({
    words,
    edge: true,
    apply: genre('War', 10752, 10768),
  })),
  ...forms('western', 'westerns').map((words) => ({
    words,
    edge: true,
    apply: genre('Western', 37, 37),
  })),
];
// longest phrases first so "stand up comedy" wins over "stand up"
rules.sort((left, right) => right.words.length - left.words.length);

const DECADE_WORDS: Record<string, number> = {
  twenties: 1920,
  thirties: 1930,
  forties: 1940,
  fifties: 1950,
  sixties: 1960,
  seventies: 1970,
  eighties: 1980,
  nineties: 1990,
};

const parseDecade = (word: string): number | undefined => {
  if (DECADE_WORDS[word]) return DECADE_WORDS[word];
  const full = /^(19|20)(\d)0s$/.exec(word);
  if (full) return Number(`${full[1]}${full[2]}0`);
  const short = /^(\d)0s$/.exec(word);
  if (short) {
    const digit = Number(short[1]);
    return digit <= 2 ? 2000 + digit * 10 : 1900 + digit * 10;
  }
  return undefined;
};

const LABELS: Record<SearchFormat, string> = {
  standup: 'Stand-up specials',
  documentary: 'Documentaries',
  anime: 'Anime',
  live: 'Live albums',
  audiobook: 'Audiobooks',
  ebook: 'Books',
  album: 'Albums',
  soundtrack: 'Soundtracks',
  manga: 'Manga',
};

/** Parses a search query into an entity and intent hints. Pure and fast. */
export const parseSearchIntent = (query: string): SearchIntent => {
  const normalized = normalizeSearchText(query);
  const words = normalized ? normalized.split(' ') : [];
  const intent: SearchIntent = {
    query,
    normalized,
    entity: normalized,
    entityWords: words,
    matched: [],
    kind: 'title',
  };
  if (words.length < 2) {
    // A single word is always a title or a name: "horror" and "anime" are
    // still searched as typed, and only hint the genre.
    const rule = rules.find(
      (candidate) =>
        candidate.words.length === 1 &&
        candidate.words[0] === words[0] &&
        !candidate.needsEntity
    );
    if (rule) {
      rule.apply(intent);
      intent.matched.push(words[0]);
      if (intent.format || intent.genre) intent.kind = 'discover';
    }
    intent.label = intent.format ? LABELS[intent.format] : intent.genre?.name;
    return intent;
  }

  const removed = new Array<boolean>(words.length).fill(false);
  const currentYear = new Date().getFullYear();

  // "dune by frank herbert", "movies directed by greta gerwig"
  const byIndex = words.indexOf('by');
  const before = byIndex > 0 ? words[byIndex - 1] : '';
  const creatorWords = byIndex > 0 ? words.slice(byIndex + 1) : [];
  // "stand by me" is a title: a bare "by" needs a two-word name after it
  if (
    byIndex > 0 &&
    creatorWords.length > 0 &&
    (creatorWords.length >= 2 ||
      before === 'directed' ||
      before === 'narrated' ||
      before === 'written')
  ) {
    if (before === 'directed') {
      intent.role = 'director';
      removed[byIndex - 1] = true;
    } else if (before === 'narrated' || before === 'read') {
      intent.role = 'narrator';
      intent.format ??= 'audiobook';
      intent.mediaType ??= 'book';
      removed[byIndex - 1] = true;
    } else if (before === 'written') {
      intent.role = 'author';
      removed[byIndex - 1] = true;
    }
    intent.creator = creatorWords.join(' ');
    for (let index = byIndex; index < words.length; index++) {
      removed[index] = true;
    }
    intent.matched.push('by');
  }

  // seasons and episodes: "season 3", "s3", "s03e04", "episode 2"
  for (let index = 0; index < words.length; index++) {
    if (removed[index]) continue;
    const word = words[index];
    const next = words[index + 1];
    const compact = /^s(\d{1,2})(?:e(\d{1,3}))?$/.exec(word);
    if (compact && index > 0) {
      intent.season = Number(compact[1]);
      if (compact[2]) intent.episode = Number(compact[2]);
      removed[index] = true;
      intent.matched.push(word);
    } else if (
      (word === 'season' || word === 'series') &&
      next &&
      /^\d{1,2}$/.test(next) &&
      index > 0
    ) {
      intent.season = Number(next);
      removed[index] = removed[index + 1] = true;
      intent.matched.push(`${word} ${next}`);
    } else if (
      (word === 'episode' || word === 'ep') &&
      next &&
      /^\d{1,3}$/.test(next) &&
      index > 0
    ) {
      intent.episode = Number(next);
      removed[index] = removed[index + 1] = true;
      intent.matched.push(`${word} ${next}`);
    }
  }
  if (intent.season !== undefined || intent.episode !== undefined) {
    intent.mediaType = 'tv';
  }

  // years and decades (a lone year stays a title: "1917")
  for (let index = 0; index < words.length; index++) {
    if (removed[index]) continue;
    const word = words[index];
    const year = /^(19|20)\d{2}$/.test(word) ? Number(word) : undefined;
    if (year && year <= currentYear + 2 && intent.year === undefined) {
      intent.year = year;
      removed[index] = true;
      intent.matched.push(word);
      continue;
    }
    const decade = parseDecade(word);
    if (decade && !intent.decade) {
      intent.decade = { start: decade, end: decade + 9 };
      removed[index] = true;
      intent.matched.push(word);
    }
  }

  // phrase rules, longest first, on the words still left
  const remaining = () => removed.filter((value) => !value).length;
  const isEdge = (start: number, length: number) => {
    const live = words
      .map((_, index) => index)
      .filter((index) => !removed[index]);
    return live[0] === start || live[live.length - 1] === start + length - 1;
  };
  const isEnd = (start: number, length: number) => {
    const live = words
      .map((_, index) => index)
      .filter((index) => !removed[index]);
    return live[live.length - 1] === start + length - 1;
  };
  let changed = true;
  let hintOnly = false;
  while (changed && !hintOnly) {
    changed = false;
    for (const rule of rules) {
      const length = rule.words.length;
      for (let start = 0; start + length <= words.length; start++) {
        let fits = true;
        for (let offset = 0; offset < length; offset++) {
          if (
            removed[start + offset] ||
            words[start + offset] !== rule.words[offset]
          ) {
            fits = false;
            break;
          }
        }
        if (!fits) continue;
        // never strip every word: something must be left, or a year/decade
        // or another intent must already describe the search
        const leftAfter = remaining() - length;
        const describedElsewhere =
          intent.year !== undefined ||
          intent.decade !== undefined ||
          intent.matched.length > 0;
        if (rule.needsEntity && leftAfter <= 0) continue;
        if (leftAfter <= 0 && !describedElsewhere) {
          // the whole query is an intent phrase ("stand up", "sci fi"):
          // use it as a hint and still search the words as typed
          rule.apply(intent);
          intent.matched.push(rule.words.join(' '));
          hintOnly = true;
          break;
        }
        if (rule.edge && !isEdge(start, length)) continue;
        if (rule.end && !isEnd(start, length)) continue;
        rule.apply(intent);
        for (let offset = 0; offset < length; offset++) {
          removed[start + offset] = true;
        }
        intent.matched.push(rule.words.join(' '));
        changed = true;
        break;
      }
      if (changed || hintOnly) break;
    }
  }

  intent.entityWords = words.filter((_, index) => !removed[index]);
  intent.entity = intent.entityWords.join(' ');

  const hasEntity = intent.entity.length > 0 || !!intent.creator;
  if (hintOnly) {
    intent.kind = intent.format || intent.genre ? 'discover' : 'title';
  } else if (intent.season !== undefined && intent.entity) {
    intent.kind = 'show-season';
  } else if (
    hasEntity &&
    (intent.format === 'standup' ||
      intent.format === 'live' ||
      intent.format === 'audiobook' ||
      intent.format === 'documentary' ||
      intent.role !== undefined ||
      intent.creator !== undefined ||
      (intent.genre !== undefined && intent.mediaType === undefined))
  ) {
    intent.kind = 'person-works';
  } else if (
    !hasEntity &&
    (intent.genre !== undefined ||
      intent.format !== undefined ||
      intent.year !== undefined ||
      intent.decade !== undefined)
  ) {
    intent.kind = 'discover';
  }
  intent.label = intent.format
    ? LABELS[intent.format]
    : intent.genre
      ? intent.genre.name
      : undefined;
  return intent;
};

/** Result mediaTypes that answer a media hint. */
export const mediaTypesForHint = (
  hint?: SearchMediaHint
): string[] | undefined => {
  switch (hint) {
    case 'movie':
      return ['movie', 'collection'];
    case 'tv':
      return ['tv'];
    case 'book':
      return ['book', 'author'];
    case 'music':
      return ['album', 'artist'];
    case 'comic':
      return ['comic'];
    case 'person':
      return ['person'];
    default:
      return undefined;
  }
};

const DEFAULT_SECTION_ORDER = [
  'movie',
  'tv',
  'person',
  'collection',
  'album',
  'artist',
  'book',
  'author',
  'comic',
  'magazine',
];

/**
 * The order result sections should be shown in. What the query asked for
 * comes first; everything else keeps the usual order.
 */
export const sectionOrderForIntent = (intent: SearchIntent): string[] => {
  const first: string[] = [];
  if (intent.format === 'standup') first.push('movie', 'tv', 'person');
  else if (intent.format === 'live' || intent.format === 'soundtrack')
    first.push('album', 'artist');
  else if (intent.format === 'audiobook' || intent.format === 'ebook')
    first.push('book', 'author');
  else if (intent.format === 'manga') first.push('comic');
  if (intent.role === 'author' || intent.role === 'narrator')
    first.push('author', 'book');
  if (intent.role === 'artist') first.push('artist', 'album');
  if (
    intent.role === 'actor' ||
    intent.role === 'director' ||
    intent.role === 'comedian'
  )
    first.push('person');
  first.push(...(mediaTypesForHint(intent.mediaType) ?? []));
  if (intent.mediaType === 'podcast') first.push('podcast');
  const seen = new Set<string>();
  return [...first, ...DEFAULT_SECTION_ORDER].filter((type) => {
    if (seen.has(type)) return false;
    seen.add(type);
    return true;
  });
};

/** The parts of an intent clients need, without internal fields. */
export const publicSearchIntent = (intent: SearchIntent) => ({
  kind: intent.kind,
  entity: intent.entity,
  ...(intent.format && { format: intent.format }),
  ...(intent.mediaType && { mediaType: intent.mediaType }),
  ...(intent.genre && { genre: intent.genre.name }),
  ...(intent.year !== undefined && { year: intent.year }),
  ...(intent.decade && { decade: intent.decade }),
  ...(intent.season !== undefined && { season: intent.season }),
  ...(intent.episode !== undefined && { episode: intent.episode }),
  ...(intent.role && { role: intent.role }),
  ...(intent.creator && { creator: intent.creator }),
  ...(intent.label && { label: intent.label }),
  matched: intent.matched,
  sections: sectionOrderForIntent(intent),
});
export type PublicSearchIntent = ReturnType<typeof publicSearchIntent>;
