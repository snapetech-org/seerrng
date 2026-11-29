import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';

import MusicBrainz from '@server/api/musicbrainz';
import type { NavidromeAlbum } from '@server/api/navidrome';
import { MediaStatus, MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { setupTestDb } from '@server/test/db';
import { navidromeScanner } from './index';

setupTestDb();
afterEach(() => mock.restoreAll());

const releaseId = '9162580e-5df4-32de-80cc-f45a8d8a9b1d';
const releaseGroupId = '6b9a9e04-abd9-4666-86ba-bb220ef4c3b2';
const album: NavidromeAlbum = {
  id: 'navidrome-album',
  name: 'Requested album',
  musicBrainzId: releaseId,
};
const scanner = navidromeScanner as unknown as {
  processItem: (album: NavidromeAlbum) => Promise<void>;
};

describe('Navidrome canonical album identity', () => {
  it('marks the existing release-group request row available without creating a release row', async () => {
    const repository = getRepository(Media);
    const existing = await repository.save(
      new Media({
        tmdbId: 0,
        mbId: releaseGroupId,
        mediaType: MediaType.MUSIC,
        status: MediaStatus.PROCESSING,
        serviceId: 7,
        externalServiceId: 42,
        musicServiceType: 'lidarr',
      })
    );
    const resolve = mock.method(
      MusicBrainz.prototype,
      'getReleaseGroup',
      async (query: { releaseId: string }) => {
        assert.equal(query.releaseId, releaseId);
        return releaseGroupId.toUpperCase();
      }
    );

    await scanner.processItem({
      ...album,
      musicBrainzId: ` ${releaseId.toUpperCase()} `,
    });

    assert.equal(resolve.mock.callCount(), 1);
    const updated = await repository.findOneByOrFail({ id: existing.id });
    assert.equal(updated.status, MediaStatus.AVAILABLE);
    assert.equal(updated.mbId, releaseGroupId);
    assert.equal(updated.serviceId, 7);
    assert.equal(updated.externalServiceId, 42);
    assert.equal(await repository.countBy({ mediaType: MediaType.MUSIC }), 1);
    assert.equal(await repository.countBy({ mbId: releaseId }), 0);
  });

  it('creates newly discovered music using its release-group ID', async () => {
    mock.method(
      MusicBrainz.prototype,
      'getReleaseGroup',
      async () => releaseGroupId
    );
    await scanner.processItem(album);
    const rows = await getRepository(Media).findBy({
      mediaType: MediaType.MUSIC,
    });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].mbId, releaseGroupId);
    assert.equal(rows[0].status, MediaStatus.AVAILABLE);
  });

  it('does not guess an album identity when resolution is empty or malformed', async () => {
    let result: string | null = null;
    mock.method(MusicBrainz.prototype, 'getReleaseGroup', async () => result);
    await scanner.processItem(album);
    result = '../../release-group';
    await scanner.processItem(album);
    assert.equal(
      await getRepository(Media).countBy({ mediaType: MediaType.MUSIC }),
      0
    );
  });

  it('skips a failed lookup and continues to the next album', async () => {
    let failed = false;
    mock.method(MusicBrainz.prototype, 'getReleaseGroup', async () => {
      if (!failed) {
        failed = true;
        throw new Error('MusicBrainz temporarily unavailable');
      }
      return releaseGroupId;
    });
    await scanner.processItem(album);
    assert.equal(
      await getRepository(Media).countBy({ mediaType: MediaType.MUSIC }),
      0
    );
    await scanner.processItem({ ...album, id: 'next-album' });
    assert.equal(
      await getRepository(Media).countBy({ mbId: releaseGroupId }),
      1
    );
  });

  it('does not call MusicBrainz for absent or malformed release identifiers', async () => {
    const resolve = mock.method(
      MusicBrainz.prototype,
      'getReleaseGroup',
      async () => releaseGroupId
    );
    await scanner.processItem({ ...album, musicBrainzId: undefined });
    await scanner.processItem({ ...album, musicBrainzId: '../release' });
    assert.equal(resolve.mock.callCount(), 0);
  });
});
