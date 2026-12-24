import RadarrAPI, { type RadarrMovie } from '@server/api/servarr/radarr';
import dataSource from '@server/datasource';
import type { User } from '@server/entity/User';
import { Permission } from '@server/lib/permissions';
import { getSettings, type Movies3dSettings } from '@server/lib/settings';
import { withSettingsFileLock } from '@server/lib/settings/fileSecurity';
import logger from '@server/logger';
import { appDataPath } from '@server/utils/appDataVolume';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

/**
 * 3D copies come from their own Radarr and land in their own library. The
 * status is read from that Radarr, never from the movie's 2D/4K media status,
 * so the two can't affect each other.
 */
export type Movie3dStatus = 'none' | 'requested' | 'downloading' | 'available';

export class Movie3dRequestError extends Error {
  public constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
  }
}

export const isMovies3dConfigured = (
  settings: Movies3dSettings = getSettings().movies3d
) =>
  Boolean(
    settings.enabled &&
    settings.hostname &&
    settings.apiKey &&
    settings.qualityProfileId > 0 &&
    settings.rootFolder
  );

export const canRequestMovie3d = (user: User) =>
  user.hasPermission([Permission.REQUEST, Permission.REQUEST_MOVIE], {
    type: 'or',
  });

type Movies3dRadarr = Pick<
  RadarrAPI,
  'getMovies' | 'getQueue' | 'getTags' | 'createTag' | 'addMovie'
>;

const radarrFor = (settings: Movies3dSettings): Movies3dRadarr =>
  new RadarrAPI({
    url: RadarrAPI.buildUrl(settings, '/api/v3'),
    apiKey: settings.apiKey,
  });

/** The Radarr tag that records who asked for a 3D copy. */
export const requesterTagLabel = (userId: number) => `seerr-3d-user-${userId}`;

export const movie3dStatusOf = (
  movie: RadarrMovie | undefined,
  queuedMovieIds: ReadonlySet<number>
): Movie3dStatus => {
  if (!movie?.id) return 'none';
  if (movie.hasFile) return 'available';
  if (queuedMovieIds.has(movie.id)) return 'downloading';
  return movie.monitored ? 'requested' : 'none';
};

const findMovie = async (radarr: Movies3dRadarr, tmdbId: number) =>
  (await radarr.getMovies({ tmdbId })).find((movie) => movie.tmdbId === tmdbId);

const queuedIds = async (radarr: Movies3dRadarr) =>
  new Set(
    (await radarr.getQueue())
      .map((item) => item.movieId)
      .filter((id): id is number => typeof id === 'number')
  );

export const getMovie3dStatus = async (
  tmdbId: number,
  client?: Movies3dRadarr
): Promise<Movie3dStatus> => {
  const settings = getSettings().movies3d;
  if (!isMovies3dConfigured(settings)) return 'none';
  const radarr = client ?? radarrFor(settings);
  const movie = await findMovie(radarr, tmdbId);
  if (!movie?.id || movie.hasFile) return movie3dStatusOf(movie, new Set());
  return movie3dStatusOf(movie, await queuedIds(radarr));
};

const tagIdFor = async (radarr: Movies3dRadarr, label: string) => {
  const existing = (await radarr.getTags()).find(
    (tag) => tag.label.toLowerCase() === label
  );
  return existing ? existing.id : (await radarr.createTag({ label })).id;
};

// The quota lives in Radarr. Keep the inventory read and the write together
// across workers, without taking a SQLite write transaction during network I/O.
const withMemberAdmission = async (
  userId: number,
  admit: () => Promise<Movie3dStatus>
): Promise<Movie3dStatus> => {
  const key = requesterTagLabel(userId);
  if (dataSource.options.type === 'postgres') {
    return dataSource.transaction(async (manager) => {
      const [row] = await manager.query(
        'SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS acquired',
        [key]
      );
      if (!row.acquired)
        throw new Movie3dRequestError(
          'Another 3D request is in progress. Please try again.',
          409
        );
      return admit();
    });
  }
  const directory = path.join(appDataPath(), 'request-locks');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  return withSettingsFileLock(path.join(directory, key), admit);
};

/**
 * Sends one movie to the 3D Radarr and starts a search. Every member who may
 * request movies may ask for a 3D copy, and it's sent without approval; the
 * number of open 3D requests per member is capped.
 */
export const requestMovie3d = async ({
  tmdbId,
  title,
  year,
  user,
  client,
}: {
  tmdbId: number;
  title: string;
  year: number;
  user: User;
  /** For tests; the configured 3D Radarr by default. */
  client?: Movies3dRadarr;
}): Promise<Movie3dStatus> => {
  const settings = getSettings().movies3d;
  if (!isMovies3dConfigured(settings)) {
    throw new Movie3dRequestError('3D requests are turned off.', 404);
  }
  if (!canRequestMovie3d(user)) {
    throw new Movie3dRequestError('You can’t request movies.', 403);
  }
  return withMemberAdmission(user.id, async () => {
    if (settings !== getSettings().movies3d)
      throw new Movie3dRequestError(
        '3D settings changed. Please try again.',
        409
      );
    const radarr = client ?? radarrFor(settings);
    const existing = await findMovie(radarr, tmdbId);
    if (existing?.hasFile) return 'available';
    if (existing?.monitored)
      return movie3dStatusOf(existing, await queuedIds(radarr));

    const label = requesterTagLabel(user.id);
    const tagId = await tagIdFor(radarr, label);
    const open = (await radarr.getMovies({ strict: true })).filter(
      (movie) => movie.monitored && !movie.hasFile && movie.tags.includes(tagId)
    ).length;
    if (open >= settings.maxOpenPerUser) {
      throw new Movie3dRequestError(
        `You already have ${open} 3D requests waiting. Try again when one is in.`,
        429
      );
    }

    const added = await radarr.addMovie({
      title,
      year,
      tmdbId,
      qualityProfileId: settings.qualityProfileId,
      profileId: settings.qualityProfileId,
      rootFolderPath: settings.rootFolder,
      minimumAvailability: settings.minimumAvailability,
      tags: [tagId],
      monitored: true,
      searchNow: true,
    });
    logger.info('Sent a 3D movie request', {
      label: 'Movies 3D',
      tmdbId,
      userId: user.id,
      radarrMovieId: added.id,
    });
    return movie3dStatusOf(added, new Set());
  });
};
