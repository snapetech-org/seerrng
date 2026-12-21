import DroppedNeedleAPI from '@server/api/droppedneedle';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ALBUM_MBID = '11111111-2222-3333-4444-555555555555';
const ARTIST_MBID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const RECORDING_MBID = '99999999-8888-7777-6666-555555555555';

describe('DroppedNeedleAPI', () => {
  let api: DroppedNeedleAPI;
  let getSpy: ReturnType<typeof vi.spyOn>;
  let postSpy: ReturnType<typeof vi.spyOn>;
  let deleteSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    api = new DroppedNeedleAPI({
      url: 'http://127.0.0.1:3000',
      apiKey: 'dnk_test_key_123',
    });
    const internal = api as unknown as {
      get: (...args: unknown[]) => Promise<unknown>;
      post: (...args: unknown[]) => Promise<unknown>;
      axios: { delete: (...args: unknown[]) => Promise<unknown> };
    };
    getSpy = vi.spyOn(internal, 'get');
    postSpy = vi.spyOn(internal, 'post');
    deleteSpy = vi.spyOn(internal.axios, 'delete');
  });

  it('builds service URLs with protocol, port, and baseUrl', () => {
    expect(
      DroppedNeedleAPI.buildUrl({
        hostname: 'music.local',
        port: 3000,
        useSsl: false,
      })
    ).toBe('http://music.local:3000');

    expect(
      DroppedNeedleAPI.buildUrl(
        {
          hostname: 'music.example.com',
          port: 443,
          useSsl: true,
          baseUrl: '/dn',
        },
        `/album/${ALBUM_MBID}`
      )
    ).toBe(`https://music.example.com:443/dn/album/${ALBUM_MBID}`);
  });

  it('tests connection using /api/v3/version and authenticated /api/v3/library/stats', async () => {
    getSpy
      .mockResolvedValueOnce({ version: '3.4.0', channel: 'stable' })
      .mockResolvedValueOnce({
        total_albums: 420,
        total_artists: 120,
        total_tracks: 5100,
        total_size_bytes: 999999,
      });

    const health = await api.testConnection();

    expect(health).toEqual({
      version: '3.4.0',
      channel: 'stable',
      totalAlbums: 420,
      totalArtists: 120,
      totalTracks: 5100,
    });
    expect(getSpy).toHaveBeenCalledWith('/api/v3/version', {}, 0);
    expect(getSpy).toHaveBeenCalledWith('/api/v3/library/stats', {}, 0);
  });

  it('submits album requests to POST /api/v3/requests/albums', async () => {
    postSpy.mockResolvedValueOnce({
      success: true,
      message: 'Queued album request',
      musicbrainz_id: ALBUM_MBID,
      status: 'queued',
      place: 'waiting',
      task_id: 'task-abc',
    });

    const result = await api.requestAlbum({
      albumMbid: ALBUM_MBID.toUpperCase(),
      albumName: 'OK Computer',
      artistName: 'Radiohead',
      artistMbid: ARTIST_MBID,
    });

    expect(postSpy).toHaveBeenCalledWith('/api/v3/requests/albums', {
      musicbrainz_id: ALBUM_MBID,
      album: 'OK Computer',
      artist: 'Radiohead',
      artist_mbid: ARTIST_MBID,
    });
    expect(result).toEqual({
      success: true,
      message: 'Queued album request',
      musicbrainzId: ALBUM_MBID,
      status: 'queued',
      place: 'waiting',
      taskId: 'task-abc',
      alreadyOwned: false,
    });
  });

  it('treats 409 Conflict on album request as alreadyOwned', async () => {
    postSpy.mockRejectedValueOnce({ response: { status: 409 } });

    const result = await api.requestAlbum({ albumMbid: ALBUM_MBID });

    expect(result.alreadyOwned).toBe(true);
    expect(result.status).toBe('imported');
    expect(result.place).toBe('yours');
  });

  it('rejects invalid album MBID before making a network call', async () => {
    await expect(api.requestAlbum({ albumMbid: 'not-a-uuid' })).rejects.toThrow(
      /Invalid album MusicBrainz ID/
    );
    expect(postSpy).not.toHaveBeenCalled();
  });

  it('submits track requests to POST /api/v3/requests/tracks and handles 409', async () => {
    postSpy.mockResolvedValueOnce({
      status: 'queued',
      place: 'waiting',
      task_id: 'track-task-1',
    });

    const queued = await api.requestTrack({
      recordingMbid: RECORDING_MBID,
      artistName: 'Radiohead',
      trackTitle: 'Paranoid Android',
      albumTitle: 'OK Computer',
      releaseGroupMbid: ALBUM_MBID,
      durationSeconds: 383,
    });

    expect(postSpy).toHaveBeenCalledWith('/api/v3/requests/tracks', {
      recording_mbid: RECORDING_MBID,
      artist_name: 'Radiohead',
      track_title: 'Paranoid Android',
      album_title: 'OK Computer',
      release_group_mbid: ALBUM_MBID,
      duration_seconds: 383,
    });
    expect(queued.alreadyOwned).toBe(false);
    expect(queued.taskId).toBe('track-task-1');

    postSpy.mockRejectedValueOnce({ response: { status: 409 } });
    const owned = await api.requestTrack({
      recordingMbid: RECORDING_MBID,
      artistName: 'Radiohead',
      trackTitle: 'Paranoid Android',
    });
    expect(owned.alreadyOwned).toBe(true);
    expect(owned.status).toBe('imported');
  });

  it('fetches cursor-paginated library albums from GET /api/v3/library/albums', async () => {
    getSpy.mockResolvedValueOnce({
      total: 2,
      next: 'cursor-page-2',
      items: [
        {
          id: 'alb-1',
          title: 'OK Computer',
          artist_id: 'art-1',
          artist_name: 'Radiohead',
          artist_mbid: ARTIST_MBID,
          release_group_mbid: ALBUM_MBID,
          release_mbid: null,
          track_count: 12,
          expected_track_count: 12,
          total_size_bytes: 500000000,
          place: 'yours',
          date_added: 1700000000,
        },
      ],
    });

    const page = await api.getLibraryAlbumsPage(null, 100);
    expect(getSpy).toHaveBeenCalledWith(
      '/api/v3/library/albums',
      { params: { limit: 100 } },
      0
    );
    expect(page.total).toBe(2);
    expect(page.next).toBe('cursor-page-2');
    expect(page.hasMore).toBe(true);
    expect(page.items[0]).toMatchObject({
      id: 'alb-1',
      title: 'OK Computer',
      releaseGroupMbid: ALBUM_MBID,
      trackCount: 12,
      expectedTrackCount: 12,
      place: 'yours',
    });
  });

  it('returns null on 404 for getAlbumMatchByMbid and parses tracks on 200', async () => {
    getSpy.mockRejectedValueOnce({ response: { status: 404 } });
    expect(await api.getAlbumMatchByMbid(ALBUM_MBID)).toBeNull();

    getSpy.mockResolvedValueOnce({
      total: 1,
      offset: 0,
      limit: 200,
      verified_track_ids: ['t-1'],
      items: [{ id: 't-1', recording_mbid: RECORDING_MBID }],
    });
    const match = await api.getAlbumMatchByMbid(ALBUM_MBID);
    expect(match).toEqual({
      total: 1,
      trackCount: 1,
      verifiedTrackIds: ['t-1'],
      recordingMbids: [RECORDING_MBID],
    });
  });

  it('lists and cancels active requests cleanly', async () => {
    getSpy.mockResolvedValueOnce({
      count: 1,
      items: [
        {
          musicbrainz_id: ALBUM_MBID,
          album_title: 'OK Computer',
          artist_name: 'Radiohead',
          artist_mbid: ARTIST_MBID,
          release_mbid: null,
          request_kind: 'album',
          progress: 45,
          size: 1000,
          size_remaining: 550,
          eta: 30,
          in_library: false,
          error_message: null,
          requested_at: 1700000000,
        },
      ],
    });

    const active = await api.getActiveRequests();
    expect(active).toHaveLength(1);
    expect(active[0].musicbrainzId).toBe(ALBUM_MBID);
    expect(active[0].progress).toBe(45);

    deleteSpy.mockResolvedValueOnce({});
    await api.cancelActiveRequest(ALBUM_MBID);
    expect(deleteSpy).toHaveBeenCalledWith(
      `/api/v3/requests/active/${ALBUM_MBID}`
    );

    deleteSpy.mockRejectedValueOnce({ response: { status: 404 } });
    await expect(api.cancelActiveRequest(ALBUM_MBID)).resolves.toBeUndefined();
  });
});
