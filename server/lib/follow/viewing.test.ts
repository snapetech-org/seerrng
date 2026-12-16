import ExternalAPI from '@server/api/externalapi';
import { getRepository } from '@server/datasource';
import Follow from '@server/entity/Follow';
import FollowEvent from '@server/entity/FollowEvent';
import { User } from '@server/entity/User';
import type { EpisodeAvailabilityForEpisode } from '@server/lib/episodeAvailability';
import { setupTestDb } from '@server/test/db';
import assert from 'node:assert/strict';
import { afterEach, it, mock } from 'node:test';
import { evaluateFollow } from './index';
import { episodeSelection, episodesReady, movieReview } from './viewing';
setupTestDb();
afterEach(() => mock.restoreAll());
it('requires a complete catalogue and a visible copy of each selected episode', () => {
  const picked = episodeSelection('tv:42:2:2:3:hd')!;
  const all = episodeSelection('tv:42:2:0:0:either')!;
  const available = new Map<number, EpisodeAvailabilityForEpisode>();
  const first = { sourceType: 'plex' as const, hd: true, fourK: false };
  available.set(2, { sources: [first] });
  available.set(3, { sources: [{ ...first, sourceType: 'sonarr' }] });
  assert.equal(episodesReady(picked, 3, [1, 2, 3], available), false);
  available.set(3, { sources: [first] });
  assert.equal(episodesReady(picked, 3, [1, 2, 3], available), true);
  assert.equal(
    episodesReady({ ...picked, quality: '4k' }, 3, [1, 2, 3], available),
    false
  );
  assert.equal(episodesReady(picked, 3, [2, 3], available), false);
  assert.equal(episodesReady(picked, 3, [2, 3, 3], available), false);
  assert.equal(episodesReady(all, 3, [1, 2, 3], available), false);
  available.set(1, { sources: [{ ...first, hd: false, fourK: true }] });
  assert.equal(episodesReady(all, 3, [1, 2, 3], available), true);
  assert.equal(episodeSelection('tv:42:2:3:2:hd'), undefined);
  assert.equal(episodeSelection('tv:42:2:0:3:hd'), undefined);
  assert.equal(movieReview('movie:42:tomorrow'), undefined);
});
it('leaves future reviews alone, rechecks title restrictions and creates only one event across retries', async () => {
  const user = await getRepository(User).findOneByOrFail({
    email: 'admin@seerr.dev',
  });
  const follow = await getRepository(Follow).save(
    new Follow({
      user,
      kind: 'movie-review',
      subjectKey: 'movie:42:' + (Date.now() + 1000000),
      subjectLabel: 'Movie review',
    })
  );
  let blocked = true;
  const metadata = mock.method(
    ExternalAPI.prototype as unknown as {
      get: (...args: unknown[]) => Promise<unknown>;
    },
    'get',
    async () => ({
      id: 42,
      title: 'Evening film',
      adult: blocked,
      genres: [],
      keywords: { keywords: [] },
      release_dates: { results: [] },
      videos: { results: [] },
    })
  );
  assert.equal(await evaluateFollow(follow), 0);
  assert.equal(metadata.mock.callCount(), 0);
  follow.subjectKey = 'movie:42:' + (Date.now() - 1000);
  assert.equal(await evaluateFollow(follow), 0);
  blocked = false;
  assert.equal(await evaluateFollow(follow), 1);
  follow.cursor = null;
  assert.equal(await evaluateFollow(follow), 0);
  assert.equal(await getRepository(FollowEvent).count(), 1);
});
