import CoverArtArchive from '@server/api/coverartarchive';
import ListenBrainzAPI from '@server/api/listenbrainz';
import type { LbReleaseGroupExtended } from '@server/api/listenbrainz/interfaces';
import MusicBrainz from '@server/api/musicbrainz';
import TheAudioDb from '@server/api/theaudiodb';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import MetadataArtist from '@server/entity/MetadataArtist';
import { getAssociations } from '@server/lib/associations';
import {
  isValidMusicBrainzResourceId,
  normalizeMusicBrainzId,
} from '@server/lib/externalIds';
import logger from '@server/logger';
import { parsePositiveInt } from '@server/utils/pagination';
import {
  parseBoundedString,
  parseOptionalBoundedString,
} from '@server/utils/validation';
import { Router } from 'express';

const artistRoutes = Router();
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const MAX_PAGE = 500;
const MAX_MUSICBRAINZ_ID_LENGTH = 128;
const MAX_ALBUM_TYPE_LENGTH = 128;
const ALL_ALBUM_TYPES = 'All';
export const MAX_ARTIST_RELEASE_GROUP_TYPES = 32;
export const MAX_DEFAULT_ARTIST_RELEASE_GROUPS = 100;
export const MAX_ARTIST_PROVIDER_RELEASE_GROUPS = 2_000;
const MAX_ARTIST_PROVIDER_TEXT_LENGTH = 512;

const parseMusicBrainzId = (value: unknown, fieldName = 'Artist ID') =>
  parseBoundedString(value, {
    fieldName,
    maxLength: MAX_MUSICBRAINZ_ID_LENGTH,
  });

const normalizeParsedMusicBrainzId = (
  parsed: ReturnType<typeof parseMusicBrainzId>
) => {
  if ('error' in parsed) {
    return parsed;
  }

  const value = normalizeMusicBrainzId(parsed.value);
  return isValidMusicBrainzResourceId(value)
    ? { value }
    : { error: 'MusicBrainz ID is invalid.' };
};

const normalizeReleaseGroupTitle = (title: string) =>
  title
    .toLocaleLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const dedupeReleaseGroups = (value: unknown): LbReleaseGroupExtended[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  const seenIds = new Set<string>();
  const seenTitles = new Set<string>();
  const releaseGroups: LbReleaseGroupExtended[] = [];

  for (const rawReleaseGroup of value.slice(
    0,
    MAX_ARTIST_PROVIDER_RELEASE_GROUPS
  )) {
    if (!rawReleaseGroup || typeof rawReleaseGroup !== 'object') {
      continue;
    }
    const raw = rawReleaseGroup as Record<string, unknown>;
    if (
      typeof raw.mbid !== 'string' ||
      !raw.mbid ||
      raw.mbid.length > 128 ||
      typeof raw.name !== 'string' ||
      !raw.name ||
      raw.name.length > MAX_ARTIST_PROVIDER_TEXT_LENGTH ||
      typeof raw.artist_credit_name !== 'string' ||
      raw.artist_credit_name.length > MAX_ARTIST_PROVIDER_TEXT_LENGTH
    ) {
      continue;
    }
    const secondaryTypes = Array.isArray(raw.secondary_types)
      ? raw.secondary_types
          .filter(
            (type): type is string =>
              typeof type === 'string' && type.length > 0 && type.length <= 128
          )
          .slice(0, 10)
      : undefined;
    const type =
      typeof raw.type === 'string'
        ? raw.type.slice(0, MAX_ALBUM_TYPE_LENGTH)
        : '';
    const date = typeof raw.date === 'string' ? raw.date.slice(0, 128) : '';
    const idKey = normalizeMusicBrainzId(raw.mbid);
    const candidateType = (secondaryTypes?.[0] ?? type) || 'Other';
    const titleKey = [
      normalizeReleaseGroupTitle(raw.name),
      raw.artist_credit_name.toLocaleLowerCase(),
      date.slice(0, 4),
      candidateType.toLocaleLowerCase(),
    ].join('|');

    if (seenIds.has(idKey) || seenTitles.has(titleKey)) {
      continue;
    }

    seenIds.add(idKey);
    seenTitles.add(titleKey);
    releaseGroups.push({
      mbid: raw.mbid,
      name: raw.name,
      artist_credit_name: raw.artist_credit_name,
      date,
      type,
      secondary_types: secondaryTypes,
      total_listen_count:
        typeof raw.total_listen_count === 'number' &&
        Number.isFinite(raw.total_listen_count)
          ? raw.total_listen_count
          : 0,
    } as LbReleaseGroupExtended);
  }

  return releaseGroups;
};

const ARTIST_EXTRAS_WAIT_MS = 3_000;
const settleWithin = <T>(
  work: Promise<T>,
  fallback: T,
  ms = ARTIST_EXTRAS_WAIT_MS
): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    work.catch(() => fallback),
    new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
      timer.unref?.();
    }),
  ]).finally(() => clearTimeout(timer));
};

artistRoutes.get('/:id/similar', async (req, res, next) => {
  const parsedArtistId = normalizeParsedMusicBrainzId(
    parseMusicBrainzId(req.params.id)
  );
  if ('error' in parsedArtistId) {
    return res.status(404).json({ status: 404, message: 'Artist not found' });
  }

  const artistId = parsedArtistId.value;
  const page = parsePositiveInt(req.query.page, 1, MAX_PAGE);
  const pageSize = parsePositiveInt(
    req.query.pageSize,
    DEFAULT_PAGE_SIZE,
    MAX_PAGE_SIZE
  );

  try {
    const graph = await getAssociations('artist', artistId, req.user, {
      includeWeak: true,
      limit: 60,
    });
    const results = graph.edges
      .filter(
        (edge) =>
          (edge.type === 'similar' || edge.type === 'shared-genre') &&
          edge.node.mediaType === 'artist'
      )
      .map((edge) => edge.node);
    const totalResults = results.length;
    const totalPages = Math.max(Math.ceil(totalResults / pageSize), 1);

    return res.status(200).json({
      page,
      pageSize,
      totalPages,
      totalResults,
      results: results.slice((page - 1) * pageSize, page * pageSize),
    });
  } catch (e) {
    logger.error('Something went wrong retrieving similar artists', {
      label: 'Artist API',
      errorMessage: e.message,
      artistId,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve similar artists.',
    });
  }
});

artistRoutes.get('/:id', async (req, res, next) => {
  const parsedArtistId = normalizeParsedMusicBrainzId(
    parseMusicBrainzId(req.params.id)
  );
  if ('error' in parsedArtistId) {
    return res.status(404).json({ status: 404, message: 'Artist not found' });
  }

  const parsedAlbumType = parseOptionalBoundedString(req.query.albumType, {
    fieldName: 'Album type',
    maxLength: MAX_ALBUM_TYPE_LENGTH,
  });
  if ('error' in parsedAlbumType) {
    return res
      .status(400)
      .json({ status: 400, message: parsedAlbumType.error });
  }

  const artistId = parsedArtistId.value;
  const listenbrainz = new ListenBrainzAPI();
  const musicbrainz = new MusicBrainz();
  const theAudioDb = new TheAudioDb();
  const coverArtArchive = new CoverArtArchive();

  const page = parsePositiveInt(req.query.page, 1, MAX_PAGE);
  const pageSize = parsePositiveInt(
    req.query.pageSize,
    DEFAULT_PAGE_SIZE,
    MAX_PAGE_SIZE
  );
  const initialItemsPerType = 20;
  const albumType = parsedAlbumType.value;

  try {
    const [artistData, metadataArtist] = await Promise.all([
      listenbrainz.getArtist(artistId),
      getRepository(MetadataArtist).findOne({
        where: { mbArtistId: artistId },
        select: {
          mbArtistId: true,
          tadbThumb: true,
          tadbCover: true,
          tmdbThumb: true,
        },
      }),
    ]);

    if (!artistData) {
      throw new Error('Artist not found');
    }

    const releaseGroups = dedupeReleaseGroups(artistData.releaseGroups);
    const groupedReleaseGroups = new Map<
      string,
      typeof artistData.releaseGroups
    >();
    for (const releaseGroup of releaseGroups) {
      const candidateType = releaseGroup.secondary_types?.length
        ? releaseGroup.secondary_types[0]
        : releaseGroup.type || 'Other';
      const type =
        groupedReleaseGroups.has(candidateType) ||
        groupedReleaseGroups.size < MAX_ARTIST_RELEASE_GROUP_TYPES - 1
          ? candidateType
          : 'Other';
      const group = groupedReleaseGroups.get(type) ?? [];
      group.push(releaseGroup);
      groupedReleaseGroups.set(type, group);
    }

    for (const releases of groupedReleaseGroups.values()) {
      releases.sort((a, b) => {
        const dateA = a.date ? new Date(a.date).getTime() : 0;
        const dateB = b.date ? new Date(b.date).getTime() : 0;
        return dateB - dateA;
      });
    }

    let releaseGroupsToProcess: LbReleaseGroupExtended[];
    let totalCount;
    let totalPages;

    if (albumType === ALL_ALBUM_TYPES) {
      const allReleaseGroups = [...groupedReleaseGroups.values()].flat();
      allReleaseGroups.sort((a, b) => {
        const dateA = a.date ? new Date(a.date).getTime() : 0;
        const dateB = b.date ? new Date(b.date).getTime() : 0;
        return dateB - dateA;
      });

      totalCount = allReleaseGroups.length;
      totalPages = Math.max(Math.ceil(totalCount / pageSize), 1);

      releaseGroupsToProcess = allReleaseGroups.slice(
        (page - 1) * pageSize,
        page * pageSize
      );
    } else if (albumType) {
      const filteredReleaseGroups = groupedReleaseGroups.get(albumType) || [];
      totalCount = filteredReleaseGroups.length;
      totalPages = Math.max(Math.ceil(totalCount / pageSize), 1);

      releaseGroupsToProcess = filteredReleaseGroups.slice(
        (page - 1) * pageSize,
        page * pageSize
      );
    } else {
      releaseGroupsToProcess = [];
      for (const releases of groupedReleaseGroups.values()) {
        releaseGroupsToProcess.push(...releases.slice(0, initialItemsPerType));
      }
      releaseGroupsToProcess = releaseGroupsToProcess.slice(
        0,
        MAX_DEFAULT_ARTIST_RELEASE_GROUPS
      );

      totalCount = [...groupedReleaseGroups.values()].reduce(
        (sum, releases) => sum + releases.length,
        0
      );
      totalPages = 1;
    }

    const mbIds = [
      ...new Set(
        releaseGroupsToProcess.map((rg) => normalizeMusicBrainzId(rg.mbid))
      ),
    ];

    // The biography, photos and covers are extras: the page answers once the
    // release list is ready and waits only briefly for them. Lookups that take
    // longer keep running and are cached for the next visit; an album without a
    // cover here gets it from the album-art route on the page.
    const responses = await Promise.allSettled([
      settleWithin(
        musicbrainz.getArtistWikipediaExtract({ artistMbid: artistId }),
        null
      ),
      settleWithin<Awaited<
        ReturnType<TheAudioDb['getArtistImagesFromCache']>
      > | null>(
        !metadataArtist?.tadbThumb && !metadataArtist?.tadbCover
          ? theAudioDb.getArtistImages(artistId)
          : theAudioDb.getArtistImagesFromCache(artistId),
        null
      ),
      Media.getRelatedMedia(req.user, mbIds),
      settleWithin<Record<string, string | null>>(
        coverArtArchive.batchGetCoverArt(mbIds),
        {}
      ),
    ]);

    const artistWikipedia =
      responses[0].status === 'fulfilled' ? responses[0].value : null;
    const artistImages =
      responses[1].status === 'fulfilled' ? responses[1].value : null;
    const relatedMedia =
      responses[2].status === 'fulfilled' ? responses[2].value : [];
    const coverArtByAlbumId =
      responses[3].status === 'fulfilled' ? responses[3].value : {};

    const mediaMap = new Map(
      relatedMedia
        .filter((media) => media.mbId)
        .map((media) => [normalizeMusicBrainzId(media.mbId as string), media])
    );

    const mappedReleaseGroups = releaseGroupsToProcess.map((releaseGroup) => {
      const releaseGroupId = normalizeMusicBrainzId(releaseGroup.mbid);
      const coverArtUrl = coverArtByAlbumId[releaseGroupId] ?? null;

      return {
        id: releaseGroupId,
        mediaType: 'album',
        title: releaseGroup.name,
        'first-release-date': releaseGroup.date,
        'artist-credit': [{ name: releaseGroup.artist_credit_name }],
        'primary-type': releaseGroup.type || 'Other',
        secondary_types: releaseGroup.secondary_types || [],
        total_listen_count: releaseGroup.total_listen_count || 0,
        posterPath: coverArtUrl,
        needsCoverArt: !coverArtUrl,
        mediaInfo: mediaMap.get(releaseGroupId),
      };
    });

    const typeCounts = Object.fromEntries(
      [...groupedReleaseGroups.entries()].map(([type, releases]) => [
        type,
        releases.length,
      ])
    );

    return res.status(200).json({
      artist: {
        name:
          typeof artistData.artist?.name === 'string'
            ? artistData.artist.name.slice(0, 512)
            : '',
        area:
          typeof artistData.artist?.area === 'string'
            ? artistData.artist.area.slice(0, 512)
            : undefined,
      },
      wikipedia: artistWikipedia,
      artistThumb:
        metadataArtist?.tmdbThumb ??
        metadataArtist?.tadbThumb ??
        artistImages?.artistThumb ??
        null,
      artistBackdrop:
        metadataArtist?.tadbCover ?? artistImages?.artistBackground ?? null,
      releaseGroups: mappedReleaseGroups,
      pagination: {
        page,
        pageSize,
        totalItems: totalCount,
        totalPages,
        albumType,
      },
      typeCounts,
    });
  } catch (e) {
    logger.error('Something went wrong retrieving artist details', {
      label: 'Artist API',
      errorMessage: e.message,
      artistId,
    });
    return next({
      status: 500,
      message: 'Unable to retrieve artist.',
    });
  }
});

export default artistRoutes;
