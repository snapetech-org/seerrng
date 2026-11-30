/**
 * Live catalog lookups behind search suggestions, for what the in-memory
 * index (searchSuggest) does not know yet: an artist or book nobody has
 * searched for. Only catalogs that answer within a suggestion's time budget
 * are asked (measured against the live services, 2026-11):
 *
 *   music    Aurral's catalog search (artists and albums), 2 to 100 ms and
 *            cached for 60 s by Aurral's client.
 *   books    Open Library's search with a few fields and results, about 100
 *            to 300 ms (a cold first call can take a second), plus its author
 *            search; cached for 12 hours.
 *
 * Not asked: Bookshelf (Chaptarr's lookup takes 3 to 20 s) and ComicVine or
 * Metron (rate limited per hour, and seconds per call). Their results reach
 * suggestions through what full searches learn.
 *
 * Every answer, also one that arrives after the budget, is learned by the
 * index, so the next keystroke finds it in memory.
 */
import type {
  MbAlbumDetails,
  MbArtistDetails,
} from '@server/api/musicbrainz/interfaces';
import OpenLibraryAPI from '@server/api/openlibrary';
import { searchAurralCatalogOnly } from '@server/lib/aurralCatalogSearch';
import { bookLanguageAllowed } from '@server/lib/bookLanguagePolicy';
import {
  normalizeOpenLibraryAuthorId,
  normalizeOpenLibraryWorkId,
} from '@server/lib/externalIds';
import {
  learnSuggestEntries,
  type SuggestEntry,
} from '@server/lib/searchSuggest';

/** How long a suggestion waits for the live catalogs. */
export const SUGGEST_LIVE_BUDGET_MS = 300;
const LIVE_RESULTS = 5;
/**
 * Open Library allows a few requests a second for the whole server (shared
 * with full searches); at most this many suggestion lookups run at once and
 * further keystrokes skip it until one finishes.
 */
const MAX_OPEN_LIBRARY_LOOKUPS = 2;
let openLibraryLookups = 0;

const year = (value?: string | number) => {
  const text = String(value ?? '');
  return /^\d{4}/.test(text) ? text.slice(0, 4) : undefined;
};

export const artistSuggestEntry = (artist: MbArtistDetails): SuggestEntry => ({
  mediaType: 'artist',
  id: artist.id,
  title: artist.name,
  subtitle: artist.disambiguation || undefined,
  image: `/api/v1/music/artist-image/${artist.id}`,
  popularity: 0,
  owned: false,
  source: 'learned',
});

export const albumSuggestEntry = (album: MbAlbumDetails): SuggestEntry => ({
  mediaType: 'album',
  id: album.id,
  title: album.title,
  year: year(album['first-release-date']),
  subtitle:
    album['artist-credit']
      ?.map((credit) => credit.name)
      .filter(Boolean)
      .join(', ') || undefined,
  image: `/api/v1/music/album-art/${album.id}`,
  popularity: 0,
  owned: false,
  source: 'learned',
});

/** Artists and albums from Aurral's catalog, learned by the index. */
export const suggestFromAurral = async (query: string): Promise<number> => {
  const { artists, albums } = await searchAurralCatalogOnly(
    query,
    LIVE_RESULTS
  );
  const entries = [
    ...artists.filter((artist) => artist.name).map(artistSuggestEntry),
    ...albums.filter((album) => album.title).map(albumSuggestEntry),
  ];
  learnSuggestEntries(entries);
  return entries.length;
};

/**
 * Books and authors from Open Library, learned by the index. Resolves 0 at
 * once when enough lookups are already running.
 */
export const suggestFromOpenLibrary = async (
  query: string
): Promise<number> => {
  if (openLibraryLookups >= MAX_OPEN_LIBRARY_LOOKUPS) return 0;
  openLibraryLookups++;
  try {
    const openLibrary = new OpenLibraryAPI();
    const [books, authors] = await Promise.all([
      openLibrary.suggestBooks(query, LIVE_RESULTS).catch(() => []),
      openLibrary
        .searchAuthors({ query, limit: LIVE_RESULTS })
        .then((response) => response.docs)
        .catch(() => []),
    ]);
    const entries: SuggestEntry[] = [
      ...books
        .filter((doc) => bookLanguageAllowed(doc.language))
        .map((doc): SuggestEntry => ({
          mediaType: 'book',
          id: normalizeOpenLibraryWorkId(doc.key),
          title: doc.title,
          year: year(doc.first_publish_year),
          subtitle: doc.author_name?.[0],
          ...(doc.cover_i && {
            image: `https://covers.openlibrary.org/b/id/${doc.cover_i}-S.jpg`,
          }),
          popularity: 0,
          owned: false,
          source: 'learned',
        })),
      ...authors.map((doc): SuggestEntry => {
        const id = normalizeOpenLibraryAuthorId(doc.key);
        return {
          mediaType: 'author',
          id,
          title: doc.name,
          subtitle: doc.top_work,
          image: `https://covers.openlibrary.org/a/olid/${encodeURIComponent(id)}-S.jpg`,
          // the author with the most works first among namesakes
          popularity: doc.work_count ?? 0,
          owned: false,
          source: 'learned',
        };
      }),
    ].filter((entry) => /^OL[1-9]\d*[WA]$/.test(String(entry.id)));
    learnSuggestEntries(entries);
    return entries.length;
  } finally {
    openLibraryLookups--;
  }
};

/** For tests. */
export const resetSuggestLiveLookups = () => {
  openLibraryLookups = 0;
};
