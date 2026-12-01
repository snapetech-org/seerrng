// What a plain name search turned out to name, so Search can lead with it: "penn cole" is an
// author (her books first), "radiohead" a band (their music first, not concert films). The
// server orders the classic /search the same way (leadingSectionsForResults); the streamed
// search sends its intent before any results, so the page works it out from what arrived.

/** Lowercase, no accents or punctuation: "Penn  Colé!" and "penn cole" are the same name. */
export const foldName = (value: unknown): string =>
  typeof value !== 'string'
    ? ''
    : value
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .toLocaleLowerCase()
        .replace(/['‘’ʼ]/gu, '')
        .replace(/&/g, ' and ')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();

const sameName = (query: string, name: unknown) => {
  const folded = foldName(name);
  return (
    !!folded &&
    (folded === query ||
      folded.replace(/^the /, '') === query.replace(/^the /, ''))
  );
};

type Named = { name?: string; title?: string };
type ByCreator = { creators: (string | undefined)[] };

export function nameLead({
  query,
  authors,
  books,
  artists,
  albums,
  videos,
}: {
  query: string;
  authors: Named[];
  books: ByCreator[];
  artists: Named[];
  albums: ByCreator[];
  /** movies, series and collections: one called exactly the query keeps video first */
  videos: Named[];
}): string[] {
  const asked = foldName(query);
  if (!asked) return [];
  if (videos.some((video) => sameName(asked, video.title ?? video.name)))
    return [];
  const evidence = (names: Named[], works: ByCreator[]) => {
    const named = names.some((item) => sameName(asked, item.name));
    const count = works.filter((work) =>
      work.creators.some((creator) => sameName(asked, creator))
    ).length;
    return named || count >= 2 ? count + (named ? 1 : 0) : 0;
  };
  const author = evidence(authors, books);
  const artist = evidence(artists, albums);
  if (!author && !artist) return [];
  return author >= artist ? ['author', 'book'] : ['artist', 'album'];
}

/**
 * Puts the works by the named author or artist first (in their order), then the rest, with
 * centuries-old catalog records last. Unchanged when nothing is by them.
 */
export function creatorFirst<T>(
  items: T[],
  query: string,
  creators: (item: T) => (string | undefined)[],
  year?: (item: T) => number | undefined
): T[] {
  const asked = foldName(query);
  if (!asked) return items;
  const isBy = (item: T) =>
    creators(item).some((creator) => sameName(asked, creator));
  if (!items.some(isBy)) return items;
  const old = (item: T) => {
    const value = year?.(item);
    return typeof value === 'number' && value > 0 && value < 1900;
  };
  return [
    ...items.filter(isBy),
    ...items.filter((item) => !isBy(item) && !old(item)),
    ...items.filter((item) => !isBy(item) && old(item)),
  ];
}

/** An album's credited artists. */
export const albumArtists = (album: {
  'artist-credit'?: { name?: string; artist?: { name?: string } }[];
}) =>
  (album['artist-credit'] ?? []).flatMap((credit) => [
    credit.name,
    credit.artist?.name,
  ]);
