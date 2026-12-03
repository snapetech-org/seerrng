import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  MediaRequestStatus,
  MediaStatus,
  MediaType,
} from '@server/constants/media';
import { getRepository } from '@server/datasource';
import Media from '@server/entity/Media';
import { MediaRequest } from '@server/entity/MediaRequest';
import { User } from '@server/entity/User';
import { hydrateMediaSummaryRelations } from '@server/lib/mediaSummaryHydration';
import { setupTestDb } from '@server/test/db';

setupTestDb();

describe('viewer failed book requests', () => {
  it('lists only the viewer’s own failed book requests so pages offer Retry', async () => {
    const [viewer, otherUser] = await Promise.all([
      getRepository(User).findOneByOrFail({ email: 'friend@seerr.dev' }),
      getRepository(User).findOneByOrFail({ email: 'admin@seerr.dev' }),
    ]);
    const media = await getRepository(Media).save(
      new Media({
        tmdbId: 0,
        mediaType: MediaType.BOOK,
        status: MediaStatus.UNKNOWN,
        status4k: MediaStatus.UNKNOWN,
      })
    );
    const [mine] = await getRepository(MediaRequest).save([
      new MediaRequest({
        type: MediaType.BOOK,
        status: MediaRequestStatus.FAILED,
        media,
        requestedBy: viewer,
        is4k: false,
        bookFormat: 'audiobook',
        preferredEditionId: 'local:20619',
      }),
      new MediaRequest({
        type: MediaType.BOOK,
        status: MediaRequestStatus.FAILED,
        media,
        requestedBy: otherUser,
        is4k: false,
        bookFormat: 'ebook',
      }),
      new MediaRequest({
        type: MediaType.BOOK,
        status: MediaRequestStatus.COMPLETED,
        media,
        requestedBy: viewer,
        is4k: false,
        bookFormat: 'ebook',
      }),
    ]);

    const [hydrated] = await hydrateMediaSummaryRelations(
      [await getRepository(Media).findOneByOrFail({ id: media.id })],
      viewer
    );

    assert.deepStrictEqual(hydrated.viewerFailedRequests, [
      {
        id: mine.id,
        bookFormat: 'audiobook',
        preferredEditionId: 'local:20619',
      },
    ]);
    // Active request lists stay as they were: failures are not "requested".
    assert.deepStrictEqual(hydrated.requests, []);

    const [anonymous] = await hydrateMediaSummaryRelations(
      [await getRepository(Media).findOneByOrFail({ id: media.id })],
      undefined
    );
    assert.equal(anonymous.viewerFailedRequests, undefined);
  });
});
