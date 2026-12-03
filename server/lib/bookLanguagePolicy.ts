import { getSettings } from '@server/lib/settings';

// Normalize the names and ISO aliases used by Open Library and book companions.
const groups = [
  ['eng', 'en', 'English'],
  ['spa', 'es', 'Spanish'],
  ['fre', 'fra', 'fr', 'French'],
  ['ger', 'deu', 'de', 'German'],
  ['ita', 'it', 'Italian'],
  ['por', 'pt', 'Portuguese'],
  ['dut', 'nld', 'nl', 'Dutch'],
  ['rus', 'ru', 'Russian'],
  ['chi', 'zho', 'zh', 'Chinese'],
  ['jpn', 'ja', 'Japanese'],
  ['kor', 'ko', 'Korean'],
  ['ara', 'ar', 'Arabic'],
  ['hin', 'hi', 'Hindi'],
  ['pol', 'pl', 'Polish'],
  ['swe', 'sv', 'Swedish'],
  ['nor', 'no', 'Norwegian'],
  ['dan', 'da', 'Danish'],
  ['fin', 'fi', 'Finnish'],
  ['gre', 'ell', 'el', 'Greek'],
  ['heb', 'he', 'Hebrew'],
  ['tur', 'tr', 'Turkish'],
  ['cze', 'ces', 'cs', 'Czech'],
  ['hun', 'hu', 'Hungarian'],
  ['rum', 'ron', 'ro', 'Romanian'],
  ['ukr', 'uk', 'Ukrainian'],
];
const aliases = new Map(
  groups.flatMap(([canonical, ...values]) =>
    [canonical, ...values].map(
      (value) => [value.toLowerCase(), canonical] as const
    )
  )
);
export const normalizeBookLanguage = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || value.length > 128) return undefined;
  const raw = value
    .trim()
    .toLowerCase()
    .replace(/^\/?languages\//, '');
  const alias = aliases.get(raw);
  if (alias) return alias;
  if (!/^[a-z]{3}$/.test(raw)) return undefined;
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(raw) !== raw
      ? raw
      : undefined;
  } catch {
    return undefined;
  }
};
export const parseAllowedBookLanguages = (
  value: unknown
): string[] | undefined => {
  if (!Array.isArray(value) || value.length > 50) return undefined;
  const normalized = value.map(normalizeBookLanguage);
  if (normalized.some((value) => !value)) return undefined;
  return [...new Set(normalized as string[])];
};
export const allowedBookLanguages = (): string[] =>
  getSettings().metadataSettings.allowedBookLanguages ?? [];
export const bookLanguageAllowed = (
  languages: unknown,
  allowed = allowedBookLanguages()
): boolean =>
  !allowed.length ||
  (Array.isArray(languages) &&
    languages.some((language) => {
      const normalized = normalizeBookLanguage(language);
      return !!normalized && allowed.includes(normalized);
    }));
export type BookListingLanguageFallback = 'interface' | 'all';
export const parseBookListingLanguageFallback = (
  value: unknown
): BookListingLanguageFallback | undefined =>
  value === 'interface' || value === 'all' ? value : undefined;
export const bookListingLanguageFallback = (): BookListingLanguageFallback =>
  getSettings().metadataSettings.bookListingLanguageFallback ?? 'interface';
/**
 * Languages an author, series, or bulk-request list shows. The admin's
 * allowed languages win; without them, lists show the viewer's interface
 * language plus English instead of every translation the catalog knows
 * (a Russian edition listed as its own book). Admins who want every language
 * set the fallback to 'all'.
 */
export const listingBookLanguages = (locale?: string | null): string[] => {
  const allowed = allowedBookLanguages();
  if (allowed.length) return allowed;
  if (bookListingLanguageFallback() === 'all') return [];
  const settings = getSettings();
  const languages = [locale, settings.main.locale]
    .map((value) =>
      normalizeBookLanguage(
        typeof value === 'string' ? value.split(/[-_]/)[0] : undefined
      )
    )
    .filter((value): value is string => !!value);
  return [...new Set(['eng', ...languages])];
};
/** Like bookLanguageAllowed, but works without language data stay listed. */
export const bookListingLanguageAllowed = (
  languages: unknown,
  allowed: string[]
): boolean => {
  if (!allowed.length || !Array.isArray(languages)) return true;
  const known = languages
    .map(normalizeBookLanguage)
    .filter((value): value is string => !!value);
  return !known.length || known.some((language) => allowed.includes(language));
};
/** The two-letter code Open Library's `lang` search parameter takes. */
export const bookLanguageIso6391 = (value: unknown): string | undefined => {
  const canonical = normalizeBookLanguage(value);
  return groups
    .find(([code]) => code === canonical)
    ?.slice(1)
    .find((alias) => /^[a-z]{2}$/.test(alias));
};
/**
 * The language Open Library picks each work's shown edition in: the viewer's
 * interface language when the list shows it, else the first listed language.
 */
export const listingSearchLanguage = (
  allowed: string[],
  locale?: string | null
): string | undefined => {
  if (!allowed.length) return undefined;
  const own = normalizeBookLanguage(
    typeof locale === 'string' ? locale.split(/[-_]/)[0] : undefined
  );
  return bookLanguageIso6391(own && allowed.includes(own) ? own : allowed[0]);
};

// Scripts a title can be written in, with the languages that use them.
const titleScripts: [RegExp, string[]][] = [
  [/\p{Script=Cyrillic}/u, ['rus', 'ukr', 'bul', 'srp', 'bel', 'mac', 'kaz']],
  [/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u, ['chi', 'jpn']],
  [/\p{Script=Hangul}/u, ['kor']],
  [/\p{Script=Arabic}/u, ['ara', 'per', 'urd']],
  [/\p{Script=Hebrew}/u, ['heb', 'yid']],
  [/\p{Script=Greek}/u, ['gre']],
  [/\p{Script=Devanagari}/u, ['hin', 'mar', 'nep']],
  [/\p{Script=Thai}/u, ['tha']],
];
// A title is in another script when that script carries a good part of it:
// an Arabic title with a Latin series name or numbers still counts, a single
// Greek letter in an English title ("The Ω Point") does not.
const foreignScript = (title: string, allowed: string[]): boolean => {
  const letters = [...title].filter((char) => /\p{L}/u.test(char));
  if (!letters.length) return false;
  return titleScripts.some(([script, languages]) => {
    if (languages.some((language) => allowed.includes(language))) return false;
    const count = letters.filter((char) => script.test(char)).length;
    return (
      count === letters.length ||
      (count >= 3 && count * 10 >= letters.length * 3)
    );
  });
};
// Short words that mark a title's language. Words English shares ("die",
// "no", "do") are left out; an English one keeps the title English.
const englishTitleWords = new Set(
  'the of and an to for with from my your our how what who when why is are this that at by on as be it'.split(
    ' '
  )
);
const titleWords: [string, Set<string>][] = Object.entries({
  fre: 'le la les de du des et une un était etait est au aux sur dans pour qui avec sans ce cette mon ma mes son sa ses leur leurs nous vous ou où pas plus tome intégrale integrale nouvel ordre rebelles condamnés condamnes',
  spa: 'el la los las de del y una un en con por para al lo mi su sus sin es como tomo',
  ger: 'der die das und ein eine einer des dem den mit von zu im ist auf für fur nicht ich band',
  ita: 'il lo gli la le della del delle dei di e una un nel nella per che con non',
  por: 'o os de da dos das um uma e em na nos com para que não nao',
  dut: 'de het een van en op met voor niet ik nog erger kan dat die zijn haar naar uit maar als ook',
}).map(([language, words]) => [language, new Set(words.split(' '))]);

const STRONG_SINGLE_TITLE_WORDS: [string, Set<string>][] = Object.entries({
  fre: 'tome intégrale integrale',
  spa: 'tomo',
  dut: 'het nog erger',
}).map(([language, words]) => [language, new Set(words.split(' '))]);

const FOREIGN_EDITION_MARKERS: [string, RegExp][] = [
  ['fre', /\btome\s*(?:\d+|[ivxlcdm]+)\b/i],
  ['fre', /\bt\.\s*\d+\b/i],
  ['dut', /\bdeel\s*(?:\d+|[ivxlcdm]+)\b/i],
  ['ger', /\b(?:band|bd\.?)\s+(?:\d+|[ivxlcdm]+)\b/i],
  ['spa', /\btomo\s*(?:\d+|[ivxlcdm]+)\b/i],
];

const hasEnglishBilingualSegment = (title: string): boolean => {
  const parts = title.split(/\s*[/|]\s*/);
  if (parts.length < 2) return false;
  return parts.some((part) => {
    if (FOREIGN_EDITION_MARKERS.some(([, pattern]) => pattern.test(part))) {
      return false;
    }
    const partWords = part
      .toLowerCase()
      .split(/[^\p{L}]+/u)
      .filter(Boolean);
    return (
      partWords.some((word) => englishTitleWords.has(word)) &&
      !titleWords.some(([, set]) => partWords.some((word) => set.has(word)))
    );
  });
};
// Marks that point to a language beyond its short words: elided articles
// ("l'héritage", "d'un", "qu'il", Italian "dell'anno") and letters English
// doesn't use. An accent alone counts for little: English titles borrow
// "café", "Pokémon" and "naïve".
const titleMarks: [string, RegExp, number][] = [
  [
    'fre',
    /(?:^|[^\p{L}])(?:l|d|qu|j|n|s|c)['’][aeiouyàâäéèêëîïôöùûüÿœæh]/iu,
    1,
  ],
  [
    'fre',
    /(?:^|[^\p{L}])(?:jusqu|lorsqu|puisqu)['’][aeiouyàâäéèêëîïôöùûüÿœæh]/iu,
    2,
  ],
  [
    'ita',
    /(?:^|[^\p{L}])(?:dell|nell|dall|sull|all|quest|quell|un)['’]\p{L}/iu,
    2,
  ],
  ['ita', /(?:^|[^\p{L}])l['’]\p{L}/iu, 1],
  ['fre', /[àâçèêëîïôûùœ]/iu, 1],
  ['spa', /[ñ¿¡]/iu, 2],
  ['spa', /[áíóú]/iu, 1],
  ['por', /[ãõ]/iu, 2],
  ['por', /[áíóúâêôç]/iu, 1],
  ['ger', /ß/u, 2],
  ['ger', /[äöü]/iu, 1],
  ['ita', /[ìò]/iu, 1],
];
/** The languages a title's short words and marks point to most. */
const titleWordLanguages = (
  title: string,
  requireStrongEvidence = false
): string[] => {
  if (hasEnglishBilingualSegment(title)) return [];
  const editionLanguages = FOREIGN_EDITION_MARKERS.filter(([, pattern]) =>
    pattern.test(title)
  ).map(([language]) => language);
  if (editionLanguages.length) return [...new Set(editionLanguages)];
  const words = [
    ...new Set(
      title
        .toLowerCase()
        .split(/[^\p{L}]+/u)
        .filter(Boolean)
    ),
  ];
  if (words.some((word) => englishTitleWords.has(word))) return [];
  const strongLanguages = STRONG_SINGLE_TITLE_WORDS.filter(([, set]) =>
    words.some((word) => set.has(word))
  ).map(([language]) => language);
  if (strongLanguages.length) return strongLanguages;
  // a work the catalog lists in an allowed language is hidden only on a
  // strong marker above ("Tome 3", "t.1", Dutch "het"): a translated
  // classic keeps its original title here until its English one is looked up
  if (requireStrongEvidence) return [];
  const scores = titleWords.map(([language, markers]) => {
    const marks = titleMarks
      .filter(
        ([markLanguage, pattern]) =>
          markLanguage === language && pattern.test(title)
      )
      .reduce((total, [, , weight]) => total + weight, 0);
    const wordMatches = words.filter((word) => markers.has(word)).length;
    return [language, wordMatches + marks, wordMatches] as const;
  });
  const top = Math.max(...scores.map(([, score]) => score));
  if (top < 2) return [];
  return scores
    .filter(
      ([, score, wordMatches]) =>
        score === top &&
        (!requireStrongEvidence || score >= 3 || wordMatches >= 2)
    )
    .map(([language]) => language);
};

/**
 * Whether a title, by its script or its words, reads as written in a language
 * the viewer doesn't read (no language data needed).
 */
export const titleLooksForeign = (
  title: string,
  allowed: string[]
): boolean => {
  if (!allowed.length || !title) return false;
  if (foreignScript(title, allowed)) return true;
  const languages = titleWordLanguages(title);
  return (
    languages.length > 0 &&
    !languages.some((language) => allowed.includes(language))
  );
};
const foldTitle = (value: string) =>
  value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
export interface BookListingCandidate {
  title?: string;
  languages?: unknown;
  /** Open Library's edition for the asked `lang`, when it was asked */
  editionTitle?: string;
  editionLanguages?: unknown;
}
const knownLanguages = (value: unknown): string[] =>
  Array.isArray(value)
    ? value
        .map(normalizeBookLanguage)
        .filter((language): language is string => !!language)
    : [];
/** The listed-language edition's title Open Library chose, if there is one. */
export const localizedBookTitle = (
  book: BookListingCandidate,
  allowed: string[]
): string | undefined =>
  book.editionTitle &&
  knownLanguages(book.editionLanguages).some((language) =>
    allowed.includes(language)
  )
    ? book.editionTitle
    : undefined;
/**
 * Whether a book belongs in a list for a viewer reading `allowed` languages
 * (a discover row, book search, global search). Works written in another
 * language (the catalog's original-language record of a translated classic,
 * a foreign edition listed as its own work) are left out; works without any
 * language data stay unless their title is plainly in another language. A
 * title the viewer searched for always stays.
 */
export const bookListingVisible = (
  book: BookListingCandidate,
  allowed: string[],
  query?: string
): boolean => {
  if (!allowed.length) return true;
  const title = book.title ?? '';
  const asked = query ? foldTitle(query) : '';
  if (
    asked &&
    [title, book.editionTitle].some(
      (value) => !!value && foldTitle(value).includes(asked)
    )
  )
    return true;
  if (!bookListingLanguageAllowed(book.languages, allowed)) return false;
  const edition = knownLanguages(book.editionLanguages);
  if (edition.length) {
    // Open Library picks the edition in the asked language when there is one
    if (!edition.some((language) => allowed.includes(language))) return false;
    return !foreignScript(localizedBookTitle(book, allowed) ?? title, allowed);
  }
  // a title shown in the viewer's language ("Dirty snow" for "La neige était
  // sale") is what the viewer reads
  const shownTitle = localizedBookTitle(book, allowed) ?? title;
  if (foreignScript(shownTitle, allowed)) return false;
  const hasAllowedLanguage = knownLanguages(book.languages).some((language) =>
    allowed.includes(language)
  );
  const wordLanguages = titleWordLanguages(shownTitle, hasAllowedLanguage);
  if (
    wordLanguages.length &&
    !wordLanguages.some((language) => allowed.includes(language))
  )
    return false;
  if (hasAllowedLanguage) return true;
  return (
    !wordLanguages.length ||
    wordLanguages.some((language) => allowed.includes(language))
  );
};
export const bookLanguageQuery = (): string | undefined => {
  const allowed = allowedBookLanguages();
  return allowed.length
    ? `(${allowed.map((code) => `language:${code}`).join(' OR ')})`
    : undefined;
};
