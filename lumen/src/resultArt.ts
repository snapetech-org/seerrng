// The picture of any search result or suggestion, by kind. A TMDB path ("/abc.jpg") is only
// ever a movie, series, person or collection picture; music, books, comics and podcasts carry
// full addresses or SeerrNG art routes, and artists and albums without one still have a
// picture through SeerrNG's artist-image and album-art lookups (by MusicBrainz id).
import { artUrl, bookArt, tmdbImg } from './api';
import { albumArt, artistArt } from './musicArt';

type Pictured = {
  mediaType: string;
  id: number | string;
  title?: string;
  name?: string;
  subtitle?: string;
  /** A full address or a SeerrNG art route (suggestions). */
  image?: string | null;
  posterPath?: string | null;
  profilePath?: string | null;
  artistThumb?: string | null;
  coverUrl?: string | null;
  'artist-credit'?: { name?: string }[];
};

const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A loadable picture address for the item, or '' when it has none. */
export function resultArt(item: Pictured, tmdbSize = 'w185'): string {
  const name = item.title ?? item.name ?? '';
  const given = item.image ?? undefined;
  switch (item.mediaType) {
    case 'movie':
    case 'tv':
    case 'person':
    case 'collection':
      // TMDB paths, SeerrNG's cover routes and TheAudioDB photos (people who are musicians)
      return tmdbImg(given ?? item.profilePath ?? item.posterPath, tmdbSize);
    case 'artist': {
      const id = String(item.id);
      return (
        artUrl(
          artistArt(
            given ?? item.artistThumb ?? null,
            MBID.test(id) ? id : null,
            name
          )
        ) ?? ''
      );
    }
    case 'album': {
      const id = String(item.id);
      const artist =
        item.subtitle ??
        item['artist-credit']
          ?.map((credit) => credit.name)
          .filter(Boolean)
          .join(', ');
      return (
        artUrl(
          albumArt(
            given ?? item.posterPath ?? null,
            MBID.test(id) ? id : null,
            artist,
            name
          )
        ) ?? ''
      );
    }
    case 'book':
    case 'author':
    case 'comic':
      return bookArt(given ?? item.posterPath) ?? '';
    default:
      return artUrl(given ?? item.coverUrl ?? item.posterPath) ?? '';
  }
}
