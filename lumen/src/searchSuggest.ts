// Search suggestions while typing: GET /search/suggest answers from the server's in-memory
// index (library, recent answers, trending, popular people) in about 100 ms. Music and
// Podcasts suggest from their own catalog searches instead (the same asks their pages make).
import { useEffect, useMemo, useState } from 'react';
import { api } from './api';
import type { AurralAlbum, AurralSearchResponse, AurralTrack } from './extras';
import { cachedApi } from './hooks';
import { albumArt, artistArt } from './musicArt';
import { apiQueryString } from './searchParams';

export type SuggestionItem = {
  mediaType:
    | 'movie'
    | 'tv'
    | 'person'
    | 'collection'
    | 'album'
    | 'artist'
    | 'book'
    | 'author'
    | 'comic'
    | 'track'
    | 'podcast';
  id: number | string;
  title: string;
  year?: string;
  posterPath?: string;
  subtitle?: string;
  owned?: boolean;
  /** A full picture address (music covers, podcast art); posterPath is a TMDB path. */
  image?: string;
  /** Where it opens, when not the usual page for its kind. */
  href?: string;
  /** Searched for when it has no page of its own. */
  query?: string;
};
export type SuggestionQuery = { text: string; kind: 'intent' | 'correction' };
export type SuggestionReply = {
  query: string;
  queries: SuggestionQuery[];
  titles: SuggestionItem[];
  people: SuggestionItem[];
  /** Music only: songs. */
  songs?: SuggestionItem[];
  didYouMean?: string;
};

/**
 * What a search box searches: 'all', or one kind of thing (the section you are in, or the
 * Search page's filter). Music and Podcasts ask their own catalogs; the others narrow the
 * shared suggestions to their kinds.
 */
export type SuggestionScope = string;

// wait this long after the last key before asking; each new key cancels the last ask
export const SUGGEST_DEBOUNCE_MS = 120;
// music and podcast searches ask outside catalogs: wait for the same pause their pages wait
// for, so the page's search and the suggestions share one answer
const MUSIC_SUGGEST_DEBOUNCE_MS = 300;
const PODCAST_SUGGEST_DEBOUNCE_MS = 350;

// One Latin letter finds nothing useful (and costs three catalog lookups); a single
// character of a non-Latin script can be a whole word.
export const isMusicSearchable = (term: string) =>
  term.length >= 2 || /[^ -ɏ]/u.test(term);
/** The Music page's search; the suggestions ask the very same path. */
export const musicSearchPath = (term: string) =>
  `/music/search?q=${encodeURIComponent(term)}&limit=12`;
export const MIN_PODCAST_SEARCH_CHARS = 2;
/** The Podcasts page's search; the suggestions ask the very same path. */
export const podcastSearchPath = (term: string) =>
  `/podcast/search?q=${encodeURIComponent(term).replace(/\+/g, '%20')}`;

/** Where a podcast found by search opens: its library page, or a preview of its feed. */
export const podcastShowHref = (show: {
  inLibrary?: boolean;
  libraryItemId?: string | null;
  feedUrl?: string | null;
}) =>
  show.inLibrary && show.libraryItemId
    ? `/podcasts/${encodeURIComponent(show.libraryItemId)}`
    : show.feedUrl
      ? `/podcasts/preview?feed=${encodeURIComponent(show.feedUrl)}`
      : null;

/** Where a suggestion opens, or null when it has no page of its own. */
export function suggestionHref(item: SuggestionItem): string | null {
  if (item.href) return item.href;
  if (item.query) return null;
  const id = encodeURIComponent(String(item.id));
  switch (item.mediaType) {
    case 'movie':
      return `/movie/${id}`;
    case 'tv':
      return `/tv/${id}`;
    case 'person':
      return `/person/${id}`;
    case 'collection':
      return `/collection/${id}`;
    case 'album':
      return `/music/${id}`;
    case 'artist':
      return `/artist/${id}`;
    case 'book':
      return `/book/${id}`;
    case 'author':
      return `/author/${id}`;
    case 'comic':
      return `/comic/${id}`;
    default:
      return null;
  }
}

// the kinds each section's box suggests from the shared index
const SCOPE_KINDS: Record<string, readonly SuggestionItem['mediaType'][]> = {
  movie: ['movie', 'collection', 'person'],
  tv: ['tv', 'person'],
  person: ['person'],
  ebook: ['book', 'author'],
  audio: ['book', 'author'],
  author: ['author'],
  comic: ['comic'],
  music: ['album', 'artist'],
};

/** The kinds a section's box asks the shared suggestions for, or none for every kind. */
export const scopeKinds = (scope: SuggestionScope) => SCOPE_KINDS[scope];

/** The shared suggestions' address; a section's box names its kinds. */
export const suggestPath = (
  term: string,
  kinds?: readonly SuggestionItem['mediaType'][]
) =>
  `/search/suggest?q=${encodeURIComponent(term.slice(0, 100))}${
    // encoded: SeerrNG's request check refuses a raw comma in a query value
    kinds?.length ? `&types=${encodeURIComponent(kinds.join(','))}` : ''
  }`;

/**
 * The shared suggestions narrowed to one section's kinds. A query suggestion ("Nate Bargatze
 * stand-up specials") stays only while what it is about stays; corrections always stay.
 */
export function scopeSuggestions(
  reply: SuggestionReply | null,
  scope: SuggestionScope
): SuggestionReply | null {
  const kinds = SCOPE_KINDS[scope];
  if (!reply || !kinds) return reply;
  const keep = (item: SuggestionItem) => kinds.includes(item.mediaType);
  const people = reply.people.filter(keep);
  const titles = reply.titles.filter(keep);
  // The shared index may hold nothing of this kind yet (it has no books or comics until a
  // full search teaches it): then the unnarrowed list beats an empty one.
  if (
    !people.length &&
    !titles.length &&
    (reply.people.length || reply.titles.length)
  )
    return reply;
  const names = [...people, ...titles].map((item) =>
    item.title.toLocaleLowerCase()
  );
  return {
    ...reply,
    people,
    titles,
    queries: reply.queries.filter(
      (entry) =>
        entry.kind === 'correction' ||
        names.some((name) =>
          entry.text.toLocaleLowerCase().startsWith(`${name} `)
        )
    ),
  };
}

/**
 * Suggestions for what is being typed. Debounced, and a newer term aborts the
 * request for an older one, so a slow answer never replaces a newer list.
 */
export function useSearchSuggestions(
  term: string,
  enabled: boolean,
  // a section's box (Books: books and authors) asks for its kinds, so other kinds don't
  // take the places in the lists
  kinds?: readonly SuggestionItem['mediaType'][]
) {
  const [reply, setReply] = useState<SuggestionReply | null>(null);
  const trimmed = term.trim();
  const path = suggestPath(trimmed, kinds);
  const narrowed = !!kinds?.length;
  useEffect(() => {
    if (!enabled || trimmed.length < 2) {
      setReply(null);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const ask = (address: string) =>
        api<SuggestionReply>(address, {
          signal: controller.signal,
          invalidateCache: false,
        });
      ask(path)
        // nothing of the section's own kinds (the index may not know them yet): the
        // unnarrowed list beats an empty one
        .then((next) =>
          narrowed && !next.people.length && !next.titles.length
            ? ask(suggestPath(trimmed))
            : next
        )
        .then((next) => {
          if (!controller.signal.aborted) setReply(next);
        })
        .catch(() => {
          // suggestions are optional: a failed ask just shows none
          if (!controller.signal.aborted) setReply(null);
        });
    }, SUGGEST_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [path, trimmed, enabled, narrowed]);
  // an answer for an older term is not shown under a newer one
  return reply && reply.query === trimmed ? reply : null;
}

/**
 * One answer for a page's own search path, asked after a pause in typing. It goes through
 * the shared answer cache, so the page asking the same path gets this answer (or the ask
 * already on its way) instead of searching a second time.
 */
function useSharedSearch<T>(path: string | null, delay: number) {
  const [answer, setAnswer] = useState<{ path: string; data: T } | null>(null);
  useEffect(() => {
    if (!path) return;
    let live = true;
    const timer = window.setTimeout(() => {
      cachedApi<T>(path)
        .then((data) => {
          if (live) setAnswer({ path, data });
        })
        .catch(() => {
          // suggestions are optional: a failed ask just shows none
          if (live) setAnswer(null);
        });
    }, delay);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [path, delay]);
  return answer && answer.path === path ? answer.data : null;
}

const year = (date?: string | null) => date?.match(/^\d{4}/)?.[0];
const nameKey = (value: string) => value.trim().toLocaleLowerCase();
const uniqueBy = <T>(items: T[], key: (item: T) => string) => {
  const seen = new Set<string>();
  return items.filter((item) => {
    const k = key(item);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};
// the top result leads its group
const leadWith = <T>(items: T[], isTop: (item: T) => boolean) => {
  const at = items.findIndex(isTop);
  return at > 0
    ? [items[at], ...items.slice(0, at), ...items.slice(at + 1)]
    : items;
};
const albumKey = (album: AurralAlbum) =>
  album.mbid ?? `${nameKey(album.artistName)}::${nameKey(album.title)}`;
const trackKey = (track: AurralTrack) =>
  `${nameKey(track.artistName)}::${nameKey(track.title)}`;

/** The music search's answer as suggestions: artists, albums and songs, the library first. */
export function musicSuggestions(
  term: string,
  reply: AurralSearchResponse
): SuggestionReply {
  const top = reply.top;
  const artists = leadWith(
    uniqueBy(
      [...(reply.library?.artists ?? []), ...(reply.artists ?? [])],
      (artist) => artist.mbid ?? nameKey(artist.name)
    ),
    (artist) =>
      top?.type === 'artist' &&
      (top.mbid
        ? top.mbid === artist.mbid
        : nameKey(top.name) === nameKey(artist.name))
  ).slice(0, 3);
  const albums = leadWith(
    uniqueBy(
      [...(reply.library?.albums ?? []), ...(reply.albums ?? [])],
      albumKey
    ),
    (album) => top?.type === 'album' && albumKey(top) === albumKey(album)
  ).slice(0, 4);
  const tracks = leadWith(
    uniqueBy(
      [...(reply.library?.tracks ?? []), ...(reply.tracks ?? [])],
      trackKey
    ),
    (track) => top?.type === 'track' && trackKey(top) === trackKey(track)
  ).slice(0, 4);
  const corrected = reply.correctedQuery?.trim();
  return {
    query: term,
    queries:
      corrected && nameKey(corrected) !== nameKey(term)
        ? [{ text: corrected, kind: 'correction' }]
        : [],
    people: artists.map((artist) => ({
      mediaType: 'artist',
      id: artist.mbid ?? artist.name,
      title: artist.name,
      image: artistArt(artist.image, artist.mbid, artist.name),
      owned: artist.inLibrary,
      ...(artist.mbid
        ? { href: `/artist/${encodeURIComponent(artist.mbid)}` }
        : { query: artist.name }),
    })),
    titles: albums.map((album) => ({
      mediaType: 'album',
      id: albumKey(album),
      title: album.title,
      year: year(album.releaseDate),
      subtitle: album.artistName,
      image: albumArt(
        album.coverUrl,
        album.mbid,
        album.artistName,
        album.title
      ),
      owned: album.inLibrary,
      ...(album.mbid
        ? { href: `/music/${encodeURIComponent(album.mbid)}` }
        : {
            query: [album.artistName, album.title].filter(Boolean).join(' '),
          }),
    })),
    // a song opens its album, where it plays; without one it is searched for
    songs: tracks.map((track) => ({
      mediaType: 'track',
      id: trackKey(track),
      title: track.title,
      subtitle: [track.artistName, track.albumTitle]
        .filter(Boolean)
        .join(' · '),
      image: albumArt(
        track.coverUrl,
        track.albumMbid,
        track.artistName,
        track.albumTitle
      ),
      owned: track.inLibrary,
      ...(track.albumMbid
        ? { href: `/music/${encodeURIComponent(track.albumMbid)}` }
        : {
            query: [track.artistName, track.title].filter(Boolean).join(' '),
          }),
    })),
  };
}

/** Artists, albums and songs from the music search (the Music page's own search). */
export function useMusicSuggestions(term: string, enabled: boolean) {
  const trimmed = term.trim();
  const reply = useSharedSearch<AurralSearchResponse>(
    enabled && isMusicSearchable(trimmed) ? musicSearchPath(trimmed) : null,
    MUSIC_SUGGEST_DEBOUNCE_MS
  );
  // the same object while the answer is the same: a new one would reset the highlighted row
  return useMemo(
    () => (reply && enabled ? musicSuggestions(trimmed, reply) : null),
    [reply, enabled, trimmed]
  );
}

// how well a name fits what was typed: the same name, then names that start with it, then
// names that contain it, then the rest (catalog search can be loose)
const nameFit = (name: string, term: string) => {
  const n = nameKey(name);
  const t = nameKey(term);
  return n === t ? 0 : n.startsWith(t) ? 1 : n.includes(t) ? 2 : 3;
};

type FoundArtist = {
  id: string;
  mediaType: string;
  name: string;
  disambiguation?: string;
  artistThumb?: string | null;
};

/** The catalog filter's artist lookup (MusicBrainz ids) when the music search is not set up. */
export const artistLookupPath = (term: string) =>
  '/search?' +
  apiQueryString(new URLSearchParams({ query: term, type: 'artist' }));

/**
 * Artists for an artist field: from the music search when it is set up (the same answer the
 * Music page uses), otherwise from the artist lookup. Each carries its MusicBrainz id; the
 * closest names come first.
 */
export function useArtistSuggestions(
  term: string,
  enabled: boolean,
  musicSearch: boolean
): SuggestionReply | null {
  const trimmed = term.trim();
  const searchable = enabled && isMusicSearchable(trimmed);
  const music = useSharedSearch<AurralSearchResponse>(
    searchable && musicSearch ? musicSearchPath(trimmed) : null,
    MUSIC_SUGGEST_DEBOUNCE_MS
  );
  const lookup = useSharedSearch<{ results?: FoundArtist[] }>(
    searchable && !musicSearch ? artistLookupPath(trimmed) : null,
    MUSIC_SUGGEST_DEBOUNCE_MS
  );
  return useMemo(() => {
    if (!enabled) return null;
    let people: SuggestionItem[];
    if (musicSearch) {
      if (!music) return null;
      people = uniqueBy(
        [...(music.library?.artists ?? []), ...(music.artists ?? [])].filter(
          (artist) => artist.mbid
        ),
        (artist) => artist.mbid as string
      ).map((artist) => ({
        mediaType: 'artist',
        id: artist.mbid as string,
        title: artist.name,
        image: artistArt(artist.image, artist.mbid, artist.name),
        owned: artist.inLibrary,
      }));
    } else {
      if (!lookup) return null;
      people = (Array.isArray(lookup.results) ? lookup.results : [])
        .filter((artist) => artist.mediaType === 'artist' && artist.id)
        .map((artist) => ({
          mediaType: 'artist',
          id: artist.id,
          title: artist.name,
          subtitle: artist.disambiguation || undefined,
          image: artistArt(artist.artistThumb, artist.id, artist.name),
        }));
    }
    people = people
      .map((item, at) => ({ item, at, fit: nameFit(item.title, trimmed) }))
      .sort((a, b) => a.fit - b.fit || a.at - b.at)
      .map(({ item }) => item)
      .slice(0, 6);
    return { query: trimmed, queries: [], people, titles: [] };
  }, [enabled, musicSearch, music, lookup, trimmed]);
}

type FoundPodcast = {
  itunesId?: number | string | null;
  title: string;
  author?: string | null;
  coverUrl?: string | null;
  feedUrl?: string | null;
  inLibrary?: boolean;
  libraryItemId?: string | null;
};

/** Shows from the podcast search (the Podcasts page's own search), yours first. */
export function usePodcastSuggestions(
  term: string,
  enabled: boolean
): SuggestionReply | null {
  const trimmed = term.trim();
  const reply = useSharedSearch<{ results?: FoundPodcast[] }>(
    enabled && trimmed.length >= MIN_PODCAST_SEARCH_CHARS
      ? podcastSearchPath(trimmed)
      : null,
    PODCAST_SUGGEST_DEBOUNCE_MS
  );
  return useMemo(() => {
    if (!reply || !enabled) return null;
    const found = Array.isArray(reply.results) ? reply.results : [];
    const shows = [
      ...found.filter((show) => show.inLibrary),
      ...found.filter((show) => !show.inLibrary),
    ].slice(0, 6);
    return {
      query: trimmed,
      queries: [],
      people: [],
      titles: shows.map((show): SuggestionItem => {
        const href = podcastShowHref(show);
        return {
          mediaType: 'podcast',
          id: show.libraryItemId ?? show.itunesId ?? show.feedUrl ?? show.title,
          title: show.title,
          subtitle: show.author ?? undefined,
          image: show.coverUrl ?? undefined,
          owned: show.inLibrary,
          ...(href ? { href } : { query: show.title }),
        };
      }),
    };
  }, [reply, enabled, trimmed]);
}
