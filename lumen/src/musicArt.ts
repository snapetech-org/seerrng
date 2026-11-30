// Album covers and artist photos for the music pages and the search suggestions. Kept out of
// the music components so the search box in the top bar can use them without loading those.
import { strictQuery } from './api';

// An artist photo: what the list gave us, or the server's lookup by id and name.
export const artistArt = (
  image: string | null | undefined,
  mbid: string | null | undefined,
  name: string
) =>
  image ||
  (mbid
    ? strictQuery(
        `/api/v1/music/artist-image/${encodeURIComponent(mbid)}?name=${encodeURIComponent(name)}`
      )
    : undefined);

// Album covers from Cover Art Archive are often missing for new or less-known
// releases. SeerrNG's album-art route checks it and falls back to Deezer and
// iTunes, so any album with an id goes through it when its art would come from
// there (or is missing). Other covers (Deezer, the library) are used as they are.
export const albumArt = (
  coverUrl: string | null | undefined,
  mbid: string | null | undefined,
  artist?: string | null,
  title?: string | null
): string | undefined => {
  // CAA hands out archive.org thumbnail links, which 404 for a while after
  // an upload: those go through the album-art route too
  const fromCaa =
    !coverUrl ||
    /^https:\/\/(?:coverartarchive\.org|archive\.org\/download\/mbid-|ia\d+\.us\.archive\.org\/)/.test(
      coverUrl
    );
  if (!fromCaa || !mbid || !/^[0-9a-f-]{36}$/i.test(mbid))
    return coverUrl ?? undefined;
  const query = new URLSearchParams();
  if (artist) query.set('artist', artist.slice(0, 200));
  if (title) query.set('title', title.slice(0, 200));
  const qs = query.toString().replace(/\+/g, '%20');
  return strictQuery(
    `/api/v1/music/album-art/${mbid.toLowerCase()}${qs ? `?${qs}` : ''}`
  );
};
