import {
  getMetadataProvider,
  isTheMovieDbProvider,
} from '@server/api/metadata';
import TheMovieDb from '@server/api/themoviedb';
import { ANIME_KEYWORD_ID } from '@server/api/themoviedb/constants';
import { MediaType } from '@server/constants/media';
import { MetadataProviderType } from '@server/constants/metadata';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import {
  getActiveEpisodeAvailabilitySources,
  getEpisodeAvailability,
  type EpisodeAvailabilityForEpisode,
} from '@server/lib/episodeAvailability';
import {
  getMediaServerAccessContext,
  restrictEpisodeAvailabilityForUser,
} from '@server/lib/mediaServerAvailability';
import { Permission } from '@server/lib/permissions';
import { getSettings } from '@server/lib/settings';
import type { FollowAdapter } from './types';
import { filterFollowVideoItems } from './videoPolicy';

export function episodeSelection(key: string) {
  const m =
    /^tv:([1-9]\d{0,9}):(0|[1-9]\d{0,3}):(0|[1-9]\d{0,4}):(0|[1-9]\d{0,4}):(either|hd|4k)$/.exec(
      key
    );
  if (!m) return;
  const [tvId, season, first, last] = m.slice(1, 5).map(Number);
  if (
    tvId > 1e9 ||
    first > last ||
    (first === 0 && last !== 0) ||
    last - first >= 2000
  )
    return;
  return { tvId, season, first, last, quality: m[5] };
}
export function movieReview(key: string) {
  const m = /^movie:([1-9]\d{0,9}):(\d{13})$/.exec(key);
  if (!m || Number(m[1]) > 1e9) return;
  return { movieId: Number(m[1]), due: Number(m[2]) };
}

export function episodesReady(
  selection: NonNullable<ReturnType<typeof episodeSelection>>,
  expected: number,
  numbers: number[],
  available: Map<number, EpisodeAvailabilityForEpisode>
) {
  const { first, last, quality } = selection;
  // A truncated metadata response must never turn a missing episode into a match.
  const listed = new Set(numbers);
  if (
    !Number.isSafeInteger(expected) ||
    expected < 1 ||
    expected > 2000 ||
    numbers.length !== expected ||
    listed.size !== expected ||
    last > expected
  )
    return false;
  for (let n = 1; n <= expected; n++) {
    if (!listed.has(n)) return false;
    if (first && (n < first || n > last)) continue;
    if (
      !available
        .get(n)
        ?.sources.some(
          (source) =>
            source.sourceType !== 'sonarr' &&
            ((quality !== 'hd' && source.fourK) ||
              (quality !== '4k' && source.hd))
        )
    )
      return false;
  }
  return true;
}

export const viewing: FollowAdapter = async (follow) => {
  const quiet = { events: [], cursor: follow.cursor ?? {} };
  if (
    follow.cursor?.sent ||
    !follow.user?.hasPermission(
      [
        Permission.REQUEST,
        follow.kind === 'movie-review'
          ? Permission.REQUEST_MOVIE
          : Permission.REQUEST_TV,
      ],
      { type: 'or' }
    )
  )
    return quiet;
  const tmdb = new TheMovieDb();
  if (follow.kind === 'movie-review') {
    const m = movieReview(follow.subjectKey);
    if (!m || m.due > Date.now()) return quiet;
    const visible = await filterFollowVideoItems(tmdb, follow.user, [
      { id: m.movieId, mediaType: MediaType.MOVIE },
    ]);
    if (!visible.length) return quiet;
    const movie = await tmdb.getMovie({ movieId: m.movieId });
    if (movie.id !== m.movieId) return quiet;
    return {
      events: [
        {
          dedupeKey: follow.subjectKey,
          reasonKey: 'reviewMovieFallback',
          title: movie.title,
          target: { mediaType: 'movie', id: String(m.movieId) },
        },
      ],
      cursor: { sent: true },
    };
  }
  const s = episodeSelection(follow.subjectKey);
  const settings = getSettings();
  if (
    !s ||
    !settings.main.trackEpisodeAvailability ||
    (s.season === 0 && !settings.main.enableSpecialEpisodes) ||
    (s.quality === '4k' && !settings.main.enable4k)
  )
    return quiet;
  const { tvId, season } = s;
  const media = await getRepository(Media).findOneBy({
    tmdbId: tvId,
    mediaType: MediaType.TV,
  });
  if (!media) return quiet;
  const context = await getMediaServerAccessContext(follow.user);
  if (!context?.credential) return quiet;
  const visible = await filterFollowVideoItems(tmdb, follow.user, [
    { id: tvId, mediaType: MediaType.TV },
  ]);
  if (!visible.length) return quiet;
  const show = await tmdb.getTvShow({ tvId });
  if (show.id !== tvId) return quiet;
  const kind = show.keywords.results.some((k) => k.id === ANIME_KEYWORD_ID)
    ? 'anime'
    : 'tv';
  const order = settings.metadataSettings[kind];
  const sources = getActiveEpisodeAvailabilitySources(
    order,
    {
      sonarr: [],
      plex: settings.plex,
      jellyfin: settings.jellyfin,
      mediaServerType: settings.main.mediaServerType,
    },
    settings.main.enable4k
  );
  if (!sources.length) return quiet;
  const available = await getEpisodeAvailability(
    tvId,
    season,
    order,
    sources,
    settings.main.enable4k
  );
  if (!available.size) return quiet;
  const provider = await getMetadataProvider(kind);
  if ((order === MetadataProviderType.TMDB) !== isTheMovieDbProvider(provider))
    return quiet;
  const catalog =
    order === MetadataProviderType.TMDB
      ? show
      : await provider.getTvShow({ tvId });
  const entry = catalog.seasons.find((row) => row.season_number === season);
  if (!entry?.episode_count) return quiet;
  const details = await provider.getTvSeason({ tvId, seasonNumber: season });
  if (
    details.season_number !== season ||
    details.episodes.some((e) => e.season_number !== season)
  )
    return quiet;
  const numbers = details.episodes.map((e) => e.episode_number);
  if (!episodesReady(s, entry.episode_count, numbers, available)) return quiet;
  await restrictEpisodeAvailabilityForUser(available, media, context, season);
  if (!episodesReady(s, entry.episode_count, numbers, available)) return quiet;
  const chosen = s.first
    ? 'episodes ' + s.first + '–' + s.last
    : 'all ' + entry.episode_count + ' listed episodes';
  return {
    events: [
      {
        dedupeKey: follow.subjectKey,
        reasonKey: 'episodesReady',
        reasonValues: {
          selection:
            'Season ' +
            season +
            ', ' +
            chosen +
            (s.quality === 'either' ? '' : ' · ' + s.quality.toUpperCase()),
        },
        title: show.name,
        target: { mediaType: 'tv', id: String(tvId) },
      },
    ],
    cursor: { sent: true },
  };
};
