import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import type RadarrAPI from '@server/api/servarr/radarr';
import type { RadarrMovie } from '@server/api/servarr/radarr';
import { User } from '@server/entity/User';
import {
  Movie3dRequestError,
  getMovie3dStatus,
  movie3dStatusOf,
  requestMovie3d,
  requesterTagLabel,
} from '@server/lib/movies3d';
import { Permission } from '@server/lib/permissions';
import { defaultMovies3dSettings, getSettings } from '@server/lib/settings';
import { parseMovies3dSettings } from '@server/routes/settings/movies3d';
import { REDACTED_SECRET } from '@server/utils/security';

const movie = (over: Partial<RadarrMovie>): RadarrMovie =>
  ({
    id: 1,
    title: 'Avatar',
    tmdbId: 19995,
    monitored: true,
    hasFile: false,
    isAvailable: true,
    tags: [],
    ...over,
  }) as RadarrMovie;

const fakeRadarr = (movies: RadarrMovie[], queue: number[] = []) => {
  const calls = { added: [] as unknown[], createdTags: [] as string[] };
  const tags = [{ id: 7, label: requesterTagLabel(5) }];
  return {
    calls,
    client: {
      getMovies: async ({ tmdbId }: { tmdbId?: number } = {}) =>
        tmdbId ? movies.filter((m) => m.tmdbId === tmdbId) : [...movies],
      getQueue: async () => queue.map((movieId) => ({ movieId })),
      getTags: async () => tags,
      createTag: async ({ label }: { label: string }) => {
        calls.createdTags.push(label);
        const tag = { id: 8, label };
        tags.push(tag);
        return tag;
      },
      addMovie: async (options: { tmdbId: number; tags: number[] }) => {
        calls.added.push(options);
        const added = movie({
          id: 99,
          tmdbId: options.tmdbId,
          tags: options.tags,
        });
        movies.push(added);
        return added;
      },
    } as never,
  };
};

const member = (permissions = Permission.REQUEST) =>
  new User({ id: 5, permissions });

beforeEach(() => {
  getSettings().movies3d = {
    ...defaultMovies3dSettings(),
    enabled: true,
    hostname: 'radarr3d.local',
    apiKey: 'secret',
    qualityProfileId: 7,
    rootFolder: '/media',
    maxOpenPerUser: 2,
  };
});

describe('3D movie status', () => {
  it('comes only from the 3D Radarr', () => {
    assert.equal(movie3dStatusOf(undefined, new Set()), 'none');
    assert.equal(
      movie3dStatusOf(movie({ hasFile: true }), new Set([1])),
      'available'
    );
    assert.equal(movie3dStatusOf(movie({}), new Set([1])), 'downloading');
    assert.equal(movie3dStatusOf(movie({}), new Set()), 'requested');
    assert.equal(
      movie3dStatusOf(movie({ monitored: false }), new Set()),
      'none'
    );
  });

  it('is none when 3D requests are off', async () => {
    getSettings().movies3d = defaultMovies3dSettings();
    const { client } = fakeRadarr([movie({ hasFile: true })]);
    assert.equal(await getMovie3dStatus(19995, client), 'none');
  });

  it('reads a queued download as downloading', async () => {
    const { client } = fakeRadarr([movie({})], [1]);
    assert.equal(await getMovie3dStatus(19995, client), 'downloading');
  });
});

describe('3D movie requests', () => {
  it('sends a new movie at once, tagged with the member, and searches', async () => {
    const { client, calls } = fakeRadarr([]);
    const status = await requestMovie3d({
      tmdbId: 19995,
      title: 'Avatar',
      year: 2009,
      user: member(),
      client,
    });
    assert.equal(status, 'requested');
    assert.deepEqual(calls.added, [
      {
        title: 'Avatar',
        year: 2009,
        tmdbId: 19995,
        qualityProfileId: 7,
        profileId: 7,
        rootFolderPath: '/media',
        minimumAvailability: 'released',
        tags: [7],
        monitored: true,
        searchNow: true,
      },
    ]);
  });

  it('works for members with only the movie request permission', async () => {
    const { client } = fakeRadarr([]);
    assert.equal(
      await requestMovie3d({
        tmdbId: 19995,
        title: 'Avatar',
        year: 2009,
        user: member(Permission.REQUEST_MOVIE),
        client,
      }),
      'requested'
    );
  });

  it('refuses members who cannot request movies', async () => {
    const { client, calls } = fakeRadarr([]);
    await assert.rejects(
      requestMovie3d({
        tmdbId: 19995,
        title: 'Avatar',
        year: 2009,
        user: member(Permission.REQUEST_TV),
        client,
      }),
      (e: unknown) => e instanceof Movie3dRequestError && e.status === 403
    );
    assert.equal(calls.added.length, 0);
  });

  it('does not add a movie the 3D library already has', async () => {
    const { client, calls } = fakeRadarr([movie({ hasFile: true })]);
    assert.equal(
      await requestMovie3d({
        tmdbId: 19995,
        title: 'Avatar',
        year: 2009,
        user: member(),
        client,
      }),
      'available'
    );
    assert.equal(calls.added.length, 0);
  });

  it('re-monitors a movie the 3D library has without a file', async () => {
    // RadarrAPI.addMovie turns an existing unmonitored movie into a monitored
    // one, merges the tags and searches, so it must be called, not skipped.
    const { client, calls } = fakeRadarr([
      movie({ id: 4, monitored: false, tags: [3] }),
    ]);
    assert.equal(
      await requestMovie3d({
        tmdbId: 19995,
        title: 'Avatar',
        year: 2009,
        user: member(),
        client,
      }),
      'requested'
    );
    assert.equal(calls.added.length, 1);
    assert.deepEqual((calls.added[0] as { tags: number[] }).tags, [7]);
  });

  it('admits only one overlapping request for the last slot', async () => {
    const { client, calls } = fakeRadarr([movie({ tmdbId: 1, tags: [7] })]);
    const results = await Promise.allSettled(
      [2, 3].map((tmdbId) =>
        requestMovie3d({
          tmdbId,
          title: 'Movie',
          year: 2026,
          user: member(),
          client,
        })
      )
    );
    assert.equal(calls.added.length, 1);
    const rejected = results.find((result) => result.status === 'rejected');
    assert.ok(rejected?.reason instanceof Movie3dRequestError);
    assert.equal(rejected.reason.status, 429);
  });

  it('requires a strict inventory and releases admission after a failed read or write', async () => {
    const { client, calls } = fakeRadarr([]);
    const base = client as Pick<
      RadarrAPI,
      'getMovies' | 'getQueue' | 'getTags' | 'createTag' | 'addMovie'
    >;
    const options = { tmdbId: 2, title: 'Movie', year: 2026, user: member() };
    await assert.rejects(
      requestMovie3d({
        ...options,
        client: {
          ...base,
          getMovies: async (query) => {
            if (query?.tmdbId) return [];
            assert.equal(query?.strict, true);
            throw new Error('incomplete inventory');
          },
        },
      }),
      /incomplete inventory/
    );
    assert.equal(calls.added.length, 0);
    await assert.rejects(
      requestMovie3d({
        ...options,
        client: {
          ...base,
          addMovie: async () => {
            throw new Error('write failed');
          },
        },
      }),
      /write failed/
    );
    assert.equal(await requestMovie3d({ ...options, client }), 'requested');
    assert.equal(calls.added.length, 1);
  });

  it('caps open requests per member', async () => {
    const waiting = [
      movie({ id: 2, tmdbId: 1, tags: [7] }),
      movie({ id: 3, tmdbId: 2, tags: [7] }),
      // finished and other members' requests don't count
      movie({ id: 4, tmdbId: 3, tags: [7], hasFile: true }),
      movie({ id: 5, tmdbId: 4, tags: [1] }),
    ];
    const { client, calls } = fakeRadarr(waiting);
    await assert.rejects(
      requestMovie3d({
        tmdbId: 19995,
        title: 'Avatar',
        year: 2009,
        user: member(),
        client,
      }),
      (e: unknown) => e instanceof Movie3dRequestError && e.status === 429
    );
    assert.equal(calls.added.length, 0);
  });

  it('is refused when 3D requests are off', async () => {
    getSettings().movies3d = defaultMovies3dSettings();
    const { client } = fakeRadarr([]);
    await assert.rejects(
      requestMovie3d({
        tmdbId: 19995,
        title: 'Avatar',
        year: 2009,
        user: member(),
        client,
      }),
      (e: unknown) => e instanceof Movie3dRequestError && e.status === 404
    );
  });
});

describe('3D settings', () => {
  const current = defaultMovies3dSettings();

  it('needs every field before it can be turned on', () => {
    const parsed = parseMovies3dSettings(
      { enabled: true, hostname: 'r3d' },
      current
    );
    assert.ok('error' in parsed);
  });

  it('keeps the saved API key when the redacted value comes back', () => {
    const parsed = parseMovies3dSettings(
      { apiKey: REDACTED_SECRET },
      { ...current, apiKey: 'kept' }
    );
    assert.ok('value' in parsed && parsed.value.apiKey === 'kept');
  });

  it('rejects a relative root folder and bad numbers', () => {
    assert.ok(
      'error' in parseMovies3dSettings({ rootFolder: 'media' }, current)
    );
    assert.ok('error' in parseMovies3dSettings({ maxOpenPerUser: 0 }, current));
    assert.ok(
      'error' in parseMovies3dSettings({ minimumAvailability: 'tba' }, current)
    );
  });

  it('accepts a full setup', () => {
    const parsed = parseMovies3dSettings(
      {
        enabled: true,
        hostname: '192.168.1.5',
        port: 7880,
        apiKey: 'abc',
        qualityProfileId: 7,
        rootFolder: '/media',
      },
      current
    );
    assert.ok(
      'value' in parsed && parsed.value.enabled && parsed.value.port === 7880
    );
  });
});
