import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';

import type AurralAPI from '@server/api/aurral';
import type { AurralLibraryTrackPage } from '@server/api/aurral';
import type { MusicProvider } from '@server/lib/musicProviders';
import logger from '@server/logger';
import {
  OWNED_ALBUM_CHECK_TTL_MS,
  OWNED_SONGS_DELTA_REFRESH_MS,
  OWNED_SONGS_FULL_REFRESH_MS,
  getOwnedAlbums,
  getOwnedSongKeys,
  isOwnedArtist,
  markOwnedSongs,
  ownedAlbumState,
  ownedSongKey,
  ownedSongKeysFor,
  ownedSongKeysOfHits,
  resetOwnedSongIndexes,
  withCheckedAlbums,
  type OwnedAlbumLookup,
} from './musicOwnedSongs';

type PageLoader = (
  page: number,
  pageSize: number,
  sort: 'name' | 'newest'
) => Promise<AurralLibraryTrackPage>;

const fakeAurral = (loader: PageLoader) => {
  const calls: { page: number; sort: string }[] = [];
  const aurral = {
    getLibraryTrackPage: async (
      page: number,
      pageSize: number,
      sort: 'name' | 'newest'
    ) => {
      calls.push({ page, sort });
      return loader(page, pageSize, sort);
    },
  } as unknown as AurralAPI;
  return { aurral, calls };
};

const page = (
  items: { title: string; artistName: string }[],
  total: number,
  pageNumber = 1
): AurralLibraryTrackPage => ({
  page: pageNumber,
  total,
  hasMore: false,
  items,
});

const song = (title: string, artistName: string, inLibrary = false) => ({
  title,
  artistName,
  inLibrary,
});

describe('owned songs by artist and title', () => {
  afterEach(() => {
    mock.restoreAll();
    resetOwnedSongIndexes();
  });

  it('matches across "feat." parts, remaster suffixes, case and punctuation, never across artists', () => {
    const key = ownedSongKey('STELLA LEFTY', 'Boston');
    assert.ok(key);
    assert.strictEqual(
      ownedSongKey('Stella Lefty', 'Boston (feat. Nobody)'),
      key
    );
    assert.strictEqual(
      ownedSongKey('stella lefty feat. Someone', 'Boston - Remastered 2011'),
      key
    );
    assert.notStrictEqual(ownedSongKey('Augustana', 'Boston'), key);
    assert.notStrictEqual(ownedSongKey('STELLA LEFTY', 'Slow Dancin'), key);
    assert.strictEqual(
      ownedSongKey('AC/DC', 'T.N.T.'),
      ownedSongKey('ACDC', 'TNT')
    );
    assert.strictEqual(ownedSongKey('', 'Boston'), '');
  });

  it('reads every library page once, marks owned songs, and answers from the index meanwhile', async () => {
    let now = 1_000_000;
    mock.method(Date, 'now', () => now);
    const { aurral, calls } = fakeAurral(async (pageNumber, _size, sort) => {
      if (sort === 'newest') {
        return page([{ title: 'Fresh Song', artistName: 'New Artist' }], 1);
      }
      return pageNumber === 1
        ? page([{ title: 'Boston', artistName: 'STELLA LEFTY' }], 150)
        : page([{ title: 'Other Song', artistName: 'Someone' }], 150, 2);
    });

    const keys = await getOwnedSongKeys(aurral, 'server-a');
    assert.ok(keys);
    assert.deepStrictEqual(
      calls.map((call) => call.page),
      [1, 2]
    );
    const marked = markOwnedSongs(
      [
        song('Boston', 'STELLA LEFTY'),
        song('Boston', 'Augustana'),
        song('Other Song (Radio Edit)', 'Someone'),
      ],
      keys
    );
    assert.deepStrictEqual(
      marked.map((track) => track.inLibrary),
      [true, false, true]
    );

    // within a minute: no upstream call at all
    now += 30_000;
    await getOwnedSongKeys(aurral, 'server-a');
    assert.strictEqual(calls.length, 2);

    // after a minute: one call for the newest songs
    now += OWNED_SONGS_DELTA_REFRESH_MS;
    const refreshed = await getOwnedSongKeys(aurral, 'server-a');
    assert.strictEqual(calls.length, 3);
    assert.strictEqual(calls[2].sort, 'newest');
    assert.ok(refreshed?.has(ownedSongKey('New Artist', 'Fresh Song')));

    // past the full refresh the old index answers while the new one is read
    now += OWNED_SONGS_FULL_REFRESH_MS;
    const stale = await getOwnedSongKeys(aurral, 'server-a');
    assert.ok(stale?.has(ownedSongKey('STELLA LEFTY', 'Boston')));
  });

  it('a refresh with a page it could not read keeps the songs it missed', async () => {
    let now = 5_000_000;
    mock.method(Date, 'now', () => now);
    let failPage2 = false;
    let refreshes = 0;
    const { aurral } = fakeAurral(async (pageNumber, _size, sort) => {
      if (sort === 'newest') return page([], 101);
      if (pageNumber === 1) {
        refreshes += 1;
        return page([{ title: 'First', artistName: 'Artist A' }], 101);
      }
      if (failPage2) throw new Error('Aurral busy');
      return page([{ title: 'Second', artistName: 'Artist B' }], 101, 2);
    });

    const first = await getOwnedSongKeys(aurral, 'server-refresh');
    assert.ok(first?.has(ownedSongKey('Artist B', 'Second')));

    failPage2 = true;
    now += OWNED_SONGS_FULL_REFRESH_MS + 1;
    await getOwnedSongKeys(aurral, 'server-refresh');
    for (let i = 0; i < 50 && refreshes < 2; i++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    await new Promise((resolve) => setTimeout(resolve, 50));

    const after = await getOwnedSongKeys(aurral, 'server-refresh');
    assert.strictEqual(refreshes, 2);
    assert.ok(after?.has(ownedSongKey('Artist A', 'First')));
    assert.ok(after?.has(ownedSongKey('Artist B', 'Second')));
  });

  it('marks nothing when the library cannot be read, and keeps pages that were read', async () => {
    const failing = fakeAurral(async () => {
      throw new Error('Aurral is down');
    });
    const keys = await getOwnedSongKeys(failing.aurral, 'server-b');
    assert.strictEqual(keys, null);
    const tracks = [song('Boston', 'STELLA LEFTY')];
    assert.strictEqual(markOwnedSongs(tracks, keys), tracks);

    const partial = fakeAurral(async (pageNumber) => {
      if (pageNumber === 2) throw new Error('page 2 failed');
      return page([{ title: 'Boston', artistName: 'STELLA LEFTY' }], 200);
    });
    const partialKeys = await getOwnedSongKeys(partial.aurral, 'server-c');
    assert.ok(partialKeys?.has(ownedSongKey('STELLA LEFTY', 'Boston')));
  });

  it('reads a library far past 50,000 songs to the end, so late titles stay owned', async () => {
    const total = 60_050;
    const { aurral, calls } = fakeAurral(async (pageNumber) =>
      page(
        Array.from(
          { length: Math.min(100, total - (pageNumber - 1) * 100) },
          (_, i) => ({
            title: `Song ${pageNumber}-${i}`,
            artistName: 'Big Library',
          })
        ),
        total,
        pageNumber
      )
    );
    const warn = mock.method(logger, 'warn', () => logger);
    const keys = await getOwnedSongKeys(aurral, 'server-big', {
      firstBuildWaitMs: 30_000,
    });
    assert.strictEqual(calls.length, 601);
    assert.ok(keys?.has(ownedSongKey('Big Library', 'Song 601-0')));
    assert.strictEqual(warn.mock.callCount(), 0);
  });

  it('warns when the index cannot cover the whole library', async () => {
    const partial = fakeAurral(async (pageNumber) => {
      if (pageNumber === 2) throw new Error('page 2 failed');
      return page([{ title: 'Boston', artistName: 'STELLA LEFTY' }], 200);
    });
    const warn = mock.method(logger, 'warn', () => logger);
    await getOwnedSongKeys(partial.aurral, 'server-warn');
    assert.strictEqual(warn.mock.callCount(), 1);
    const meta = (warn.mock.calls[0].arguments as unknown[])[1] as Record<
      string,
      unknown
    >;
    assert.strictEqual(meta.librarySongs, 200);
    assert.strictEqual(meta.pagesFailed, 1);
  });

  it('preserves positive matches during gaps and resumes planning after a full read', async () => {
    let now = 1000000;
    mock.method(Date, 'now', () => now);
    let fail = true;
    const { aurral } = fakeAurral(async (number) => {
      if (number === 2 && fail) throw new Error('busy');
      return page(
        Array.from({ length: number === 1 ? 100 : 1 }, (_, i) =>
          song('Track ' + number + ' ' + i, 'Band')
        ),
        101,
        number
      );
    });
    const strict = () =>
      getOwnedSongKeys(aurral, 'partial', { requireComplete: true });
    assert.equal(await strict(), null);
    assert.ok(
      (await getOwnedSongKeys(aurral, 'partial'))?.has(
        ownedSongKey('Band', 'Track 1 0')
      )
    );
    fail = false;
    now += OWNED_SONGS_DELTA_REFRESH_MS + 1;
    assert.ok((await strict())?.has(ownedSongKey('Band', 'Track 2 0')));
    now += OWNED_SONGS_FULL_REFRESH_MS + 1;
    fail = true;
    assert.equal(await strict(), null);
  });

  it('defers planning after a short page, a timeout or a failed newest-page check', async () => {
    const options = { requireComplete: true, firstBuildWaitMs: 25 };
    const short = fakeAurral(async () => page([], 1));
    assert.equal(await getOwnedSongKeys(short.aurral, 'short', options), null);
    const slow = fakeAurral(() => new Promise(() => undefined));
    assert.equal(await getOwnedSongKeys(slow.aurral, 'slow', options), null);
    let now = 1000000;
    mock.method(Date, 'now', () => now);
    const { aurral } = fakeAurral(async (_number, _size, sort) => {
      if (sort === 'newest') throw new Error('busy');
      return page([], 0);
    });
    assert.ok(await getOwnedSongKeys(aurral, 'delta', options));
    now += OWNED_SONGS_DELTA_REFRESH_MS + 1;
    assert.equal(await getOwnedSongKeys(aurral, 'delta', options), null);
    assert.equal(await getOwnedSongKeys(aurral, 'delta', options), null);
  });

  describe('songs the library counts but does not list', () => {
    // 150 songs on two pages, the second one short by `missing`
    const library = (missing: () => number, newest = 100) =>
      fakeAurral(async (number, _size, sort) => {
        const count =
          sort === 'newest' ? newest : number === 1 ? 100 : 50 - missing();
        return page(
          Array.from({ length: count }, (_, i) =>
            song('Track ' + number + ' ' + i, 'Band')
          ),
          150,
          number
        );
      });
    const strict = (aurral: MusicProvider, key: string) =>
      getOwnedSongKeys(aurral, key, { requireComplete: true });

    it('plans once a second read of the short page misses the same songs', async () => {
      let now = 1000000;
      mock.method(Date, 'now', () => now);
      const warn = mock.method(logger, 'warn', () => logger);
      const { aurral, calls } = library(() => 2, 98);
      assert.ok(
        (await strict(aurral, 'unlisted'))?.has(
          ownedSongKey('Band', 'Track 2 47')
        )
      );
      assert.deepEqual(
        calls.map((call) => call.page),
        [1, 2, 2]
      );
      assert.equal(warn.mock.callCount(), 0);
      // the newest page may miss them too, and nothing is read again
      now += OWNED_SONGS_DELTA_REFRESH_MS + 1;
      assert.ok(await strict(aurral, 'unlisted'));
      assert.equal(calls.length, 4);
    });

    it('fills in a page that was cut short once', async () => {
      let reads = 0;
      const { aurral } = library(() => (reads++ ? 0 : 2));
      assert.ok(
        (await strict(aurral, 'once'))?.has(ownedSongKey('Band', 'Track 2 49'))
      );
    });

    it('defers planning when every read differs or too much is missing', async () => {
      let reads = 0;
      const changing = library(() => (reads++ % 2) + 1);
      assert.equal(await strict(changing.aurral, 'changing'), null);
      assert.equal(changing.calls.length, 6);
      const many = library(() => 8);
      assert.equal(await strict(many.aurral, 'many'), null);
      assert.equal(many.calls.length, 2);
    });

    describe('while the library changes', () => {
      // a library of songs in title order that `change` edits before a read
      const live = (
        size: number,
        change: (songs: string[], page: number, read: number) => void
      ) => {
        const songs = Array.from(
          { length: size },
          (_, i) => 'Song ' + String(i).padStart(4, '0')
        );
        const added: string[] = [];
        let read = 0;
        const { aurral, calls } = fakeAurral(async (number, size, sort) => {
          if (sort === 'name') {
            const before = new Set(songs);
            change(songs, number, (read += 1));
            added.unshift(...songs.filter((title) => !before.has(title)));
            songs.sort();
          }
          const titles =
            sort === 'newest'
              ? [...added, ...songs.filter((title) => !added.includes(title))]
              : songs;
          return {
            page: number,
            total: songs.length,
            hasMore: number * size < songs.length,
            items: titles
              .slice((number - 1) * size, number * size)
              .map((title) => song(title, 'Band')),
          };
        });
        return { aurral, calls, songs };
      };
      const missingFrom = (keys: ReadonlySet<string> | null, songs: string[]) =>
        songs.filter((title) => !keys?.has(ownedSongKey('Band', title)));

      it('keeps a song that moved to a page already read', async () => {
        const { aurral, calls, songs } = live(1000, (list, _page, read) => {
          if (read === 6) list.splice(10, 3);
        });
        const keys = await strict(aurral, 'removed');
        assert.ok(keys);
        assert.deepEqual(missingFrom(keys, songs), []);
        assert.ok(calls.length < 20);
      });

      it('finds songs added in front of the read, and a new last page', async () => {
        const { aurral, songs } = live(1000, (list, _page, read) => {
          if (read === 6) list.push('Song 0001 b', 'Song 0002 b');
        });
        const keys = await strict(aurral, 'added');
        assert.ok(keys);
        assert.equal(songs.length, 1002);
        assert.deepEqual(missingFrom(keys, songs), []);
      });

      it('settles after changes during the second read too', async () => {
        const { aurral, songs } = live(1000, (list, _page, read) => {
          if (read === 6 || read === 11) list.splice(20, 1);
        });
        const keys = await strict(aurral, 'twice');
        assert.ok(keys);
        assert.deepEqual(missingFrom(keys, songs), []);
      });

      it('keeps the last songs when it grows a page and shrinks again', async () => {
        const { aurral, songs } = live(1000, (list, _page, read) => {
          if (read === 3) list.push('Song 0001 b', 'Song 0002 b');
          if (read === 11) list.splice(20, 4);
        });
        const keys = await strict(aurral, 'grown');
        assert.ok(keys);
        assert.equal(songs.length, 998);
        assert.deepEqual(missingFrom(keys, songs), []);
      });

      it('defers planning when it changes on every read or by more than a page', async () => {
        const busy = live(1000, (list) => list.splice(20, 1));
        assert.equal(await strict(busy.aurral, 'busy'), null);
        const large = live(1000, (list, _page, read) => {
          if (read === 6) list.splice(0, 101);
        });
        assert.equal(await strict(large.aurral, 'large'), null);
        assert.equal(large.calls.length, 10);
      });
    });

    it('defers planning when the newest page misses more than that', async () => {
      let now = 1000000;
      mock.method(Date, 'now', () => now);
      const { aurral } = library(() => 2, 97);
      assert.ok(await strict(aurral, 'newest'));
      now += OWNED_SONGS_DELTA_REFRESH_MS + 1;
      assert.equal(await strict(aurral, 'newest'), null);
    });
  });

  it('requires a new scan when the newest page cannot cover a gap', async () => {
    let now = 1000000;
    mock.method(Date, 'now', () => now);
    const { aurral } = fakeAurral(async (_number, _size, sort) =>
      sort === 'name'
        ? page([], 0)
        : page(
            Array.from({ length: 100 }, (_, i) => song('Track ' + i, 'Band')),
            101
          )
    );
    const strict = () =>
      getOwnedSongKeys(aurral, 'gap', { requireComplete: true });
    assert.ok(await strict());
    now += OWNED_SONGS_DELTA_REFRESH_MS + 1;
    assert.equal(await strict(), null);
  });

  it('counts the library tracks a search found as owned', () => {
    const hits = ownedSongKeysOfHits([
      { title: 'White Christmas', artistName: 'Dean Martin' },
    ]);
    const marked = markOwnedSongs(
      [
        song('White Christmas (Remastered 2004)', 'Dean Martin'),
        song('White Christmas (Live)', 'Dean Martin'),
        song('White Christmas', 'Bing Crosby'),
      ],
      hits
    );
    assert.deepStrictEqual(
      marked.map((track) => track.inLibrary),
      [true, false, false]
    );
  });

  it('does not wait long for a slow first read', async () => {
    const slow = fakeAurral(
      () => new Promise<AurralLibraryTrackPage>(() => undefined)
    );
    const started = Date.now();
    const keys = await getOwnedSongKeys(slow.aurral, 'server-d');
    assert.strictEqual(keys, null);
    assert.ok(Date.now() - started < 3_000);
  });
});

describe('owned albums by release group', () => {
  afterEach(() => {
    mock.restoreAll();
    resetOwnedSongIndexes();
  });

  const album = (
    id: number,
    releaseGroupMbid: string | null,
    trackCount: number,
    availableTrackCount: number,
    title = `Album ${id}`,
    artistName = 'Artist'
  ) => ({
    id,
    title,
    artistName,
    mbid: null,
    releaseGroupMbid,
    releaseDate: null,
    addedAt: null,
    trackCount,
    availableTrackCount,
    coverUrl: '',
  });
  const RG_FULL = '11111111-1111-4111-8111-111111111111';
  const RG_PART = '22222222-2222-4222-8222-222222222222';
  const RG_TWO = '33333333-3333-4333-8333-333333333333';

  it('says owned or partly owned with the library counts, merging two editions, and knows the artists', async () => {
    const aurral = {
      getLibraryAlbumPage: async () => ({
        kind: 'albums' as const,
        page: 1,
        pageSize: 60,
        total: 5,
        hasMore: false,
        items: [
          album(1, RG_FULL, 12, 12),
          album(2, RG_PART, 10, 1, 'My Finest Work Yet', 'Andrew Bird'),
          // two editions of one release group: the complete one wins
          album(3, RG_TWO, 16, 8),
          album(4, RG_TWO, 22, 22),
          album(5, null, 1, 1, 'Iris', 'Gareth'),
        ],
      }),
    } as unknown as AurralAPI;

    const lookup = await getOwnedAlbums(aurral, 'server-a');
    assert.ok(lookup);
    assert.deepEqual(ownedAlbumState(lookup, { mbid: RG_FULL }), {
      status: 'owned',
      trackCount: 12,
      availableTrackCount: 12,
    });
    assert.deepEqual(ownedAlbumState(lookup, { mbid: RG_PART.toUpperCase() }), {
      status: 'partial',
      trackCount: 10,
      availableTrackCount: 1,
    });
    assert.equal(ownedAlbumState(lookup, { mbid: RG_TWO })?.status, 'owned');
    // an album without an MBID is found by artist and title only
    assert.equal(
      ownedAlbumState(lookup, { artistName: 'Gareth', title: 'Iris' })?.status,
      'owned'
    );
    assert.equal(
      ownedAlbumState(lookup, { mbid: RG_PART.replace('2', '9') }),
      null
    );
    assert.equal(isOwnedArtist(lookup, 'ANDREW BIRD'), true);
    assert.equal(isOwnedArtist(lookup, 'Andrew Bird feat. Someone'), true);
    assert.equal(isOwnedArtist(lookup, 'Phoebe Bridgers'), false);
  });

  for (const total of [23999, 24000, 24001]) {
    it('checks album coverage at ' + total + ' records', async () => {
      let calls = 0;
      const provider = {
        getLibraryAlbumPage: async (number: number, size: number) => {
          calls++;
          const start = (number - 1) * size;
          return {
            page: number,
            pageSize: size,
            total,
            hasMore: start + size < total,
            items: Array.from(
              { length: Math.min(size, total - start) },
              (_, i) => album(start + i + 1, null, 1, 1)
            ),
          };
        },
      } as unknown as MusicProvider;
      const lookup = await getOwnedAlbums(provider, 'cap', {
        firstBuildWaitMs: 15000,
      });
      assert.equal(calls, 400);
      assert.equal(lookup?.complete, total <= 24000);
      assert.equal(lookup?.byName.size, Math.min(24000, total));
    });
  }

  it('uses provider page sizes and detects overlapping, short and interrupted pages', async () => {
    for (const mode of ['ok', 'overlap', 'short', 'interrupted']) {
      const provider = {
        getLibraryAlbumPage: async (number: number, size: number) => {
          if (number === 2 && mode === 'interrupted') throw new Error('busy');
          if (number === 2) assert.equal(size, 1);
          return {
            page: number,
            pageSize: 1,
            total: 2,
            hasMore: number === 1,
            items:
              number === 2 && mode === 'short'
                ? []
                : [album(mode === 'overlap' ? 1 : number, null, 1, 1)],
          };
        },
      } as unknown as MusicProvider;
      const lookup = await getOwnedAlbums(provider, mode);
      assert.equal(lookup?.complete, mode === 'ok');
    }
  });

  it('keeps the best edition across deltas until a complete scan confirms removal', async () => {
    let now = 1000000;
    mock.method(Date, 'now', () => now);
    const full = album(1, RG_FULL, 10, 10);
    const partial = album(2, RG_FULL, 15, 2);
    let items = [full, partial];
    const provider = {
      getLibraryAlbumPage: async () => ({
        page: 1,
        pageSize: 60,
        total: items.length,
        items,
        hasMore: false,
      }),
    } as unknown as MusicProvider;
    const status = async () =>
      ownedAlbumState(await getOwnedAlbums(provider, 'editions'), {
        mbid: RG_FULL,
      })?.status;
    assert.equal(await status(), 'owned');
    for (const delta of [[full, partial], [partial, full], [partial]]) {
      items = delta;
      now += OWNED_SONGS_DELTA_REFRESH_MS + 1;
      assert.equal(await status(), 'owned');
    }
    now += OWNED_SONGS_FULL_REFRESH_MS + 1;
    await status();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(await status(), 'partial');
  });

  it('retains prior edition evidence across an interrupted refresh', async () => {
    let now = 1000000;
    mock.method(Date, 'now', () => now);
    let interrupted = false;
    const provider = {
      getLibraryAlbumPage: async (number: number) => {
        if (interrupted && number === 2) throw new Error('busy');
        return {
          page: number,
          pageSize: 1,
          total: 2,
          items: [
            number === 1 ? album(1, RG_FULL, 15, 2) : album(2, RG_FULL, 10, 10),
          ],
          hasMore: number === 1,
        };
      },
    } as unknown as MusicProvider;
    const load = () => getOwnedAlbums(provider, 'interrupted');
    assert.equal((await load())?.complete, true);
    interrupted = true;
    now += OWNED_SONGS_FULL_REFRESH_MS + 1;
    await load();
    await new Promise((resolve) => setImmediate(resolve));
    const lookup = await load();
    assert.equal(lookup?.complete, false);
    assert.equal(ownedAlbumState(lookup, { mbid: RG_FULL })?.status, 'owned');
  });

  it('marks nothing when the library album pages cannot be read', async () => {
    const aurral = {
      getLibraryAlbumPage: async () => {
        throw new Error('Aurral is down');
      },
    } as unknown as AurralAPI;
    assert.equal(await getOwnedAlbums(aurral, 'server-b'), null);
    assert.equal(ownedAlbumState(null, { mbid: RG_FULL }), null);
    assert.equal(isOwnedArtist(null, 'Andrew Bird'), false);
  });
});

describe('withCheckedAlbums', () => {
  afterEach(() => {
    mock.restoreAll();
    resetOwnedSongIndexes();
  });

  const RG_STALE = '11111111-1111-4111-8111-111111111111';
  const RG_MISSING = '22222222-2222-4222-8222-222222222222';
  const RG_NAME_ONLY = '33333333-3333-4333-8333-333333333333';
  const RG_ABSENT = '44444444-4444-4444-8444-444444444444';

  const makeIndexLookup = (): OwnedAlbumLookup => ({
    byId: new Map([
      [RG_STALE, { trackCount: 10, availableTrackCount: 3 }],
      [RG_NAME_ONLY, { trackCount: 10, availableTrackCount: 1 }],
    ]),
    byName: new Map([
      [
        ownedSongKey('Gareth', 'Iris'),
        { trackCount: 1, availableTrackCount: 1 },
      ],
    ]),
    artistNames: new Set(['gareth']),
  });

  it('corrects stale index entries, finds missing albums, and keeps the index or the name on a miss', async () => {
    const base = makeIndexLookup();
    const aurral = {
      lookupLibraryAlbumCounts: async () =>
        new Map([
          [RG_STALE, { trackCount: 10, availableTrackCount: 10 }],
          [RG_MISSING, { trackCount: 8, availableTrackCount: 4 }],
        ]),
    } as unknown as MusicProvider;

    const checked = await withCheckedAlbums(aurral, 'server-a', base, [
      RG_STALE.toUpperCase(),
      RG_MISSING,
      RG_NAME_ONLY,
      RG_ABSENT,
      'not-a-uuid',
    ]);

    assert.ok(checked);
    assert.notStrictEqual(checked, base);
    assert.strictEqual(base.checked, undefined);
    assert.deepEqual(ownedAlbumState(checked, { mbid: RG_STALE }), {
      status: 'owned',
      trackCount: 10,
      availableTrackCount: 10,
    });
    assert.deepEqual(ownedAlbumState(checked, { mbid: RG_MISSING }), {
      status: 'partial',
      trackCount: 8,
      availableTrackCount: 4,
    });
    // The batch found nothing for RG_NAME_ONLY (cached as null): a miss can be
    // an id the batch does not match, so the index entry still answers.
    assert.deepEqual(ownedAlbumState(checked, { mbid: RG_NAME_ONLY }), {
      status: 'partial',
      trackCount: 10,
      availableTrackCount: 1,
    });
    // An id neither the batch nor the index knows falls back to the name.
    assert.deepEqual(
      ownedAlbumState(checked, {
        mbid: RG_ABSENT,
        artistName: 'Gareth',
        title: 'Iris',
      }),
      { status: 'owned', trackCount: 1, availableTrackCount: 1 }
    );
    assert.equal(ownedAlbumState(checked, { mbid: RG_ABSENT }), null);
    // Original index was not mutated.
    assert.equal(ownedAlbumState(base, { mbid: RG_STALE })?.status, 'partial');
  });

  it('caches checked results for OWNED_ALBUM_CHECK_TTL_MS and re-fetches after expiry', async () => {
    let now = 1_000_000;
    mock.method(Date, 'now', () => now);
    let calls = 0;
    let available = 2;
    const aurral = {
      lookupLibraryAlbumCounts: async () => {
        calls += 1;
        return new Map([
          [RG_MISSING, { trackCount: 10, availableTrackCount: available }],
        ]);
      },
    } as unknown as MusicProvider;

    const base = makeIndexLookup();
    const first = await withCheckedAlbums(aurral, 'server-ttl', base, [
      RG_MISSING,
      RG_ABSENT,
    ]);
    assert.equal(calls, 1);
    assert.equal(
      ownedAlbumState(first, { mbid: RG_MISSING })?.status,
      'partial'
    );

    // Within TTL: no new request, including for ids cached as null.
    now += OWNED_ALBUM_CHECK_TTL_MS - 1;
    available = 10;
    const second = await withCheckedAlbums(aurral, 'server-ttl', base, [
      RG_MISSING,
      RG_ABSENT,
    ]);
    assert.equal(calls, 1);
    assert.equal(
      ownedAlbumState(second, { mbid: RG_MISSING })?.availableTrackCount,
      2
    );

    // At/after TTL: fetches again.
    now += 1;
    const third = await withCheckedAlbums(aurral, 'server-ttl', base, [
      RG_MISSING,
    ]);
    assert.equal(calls, 2);
    assert.equal(ownedAlbumState(third, { mbid: RG_MISSING })?.status, 'owned');
  });

  it('chunks missing ids by 100 and caps at 300 unique UUIDs', async () => {
    const batches: string[][] = [];
    const aurral = {
      lookupLibraryAlbumCounts: async (chunk: string[]) => {
        batches.push(chunk);
        return new Map([[chunk[0], { trackCount: 5, availableTrackCount: 5 }]]);
      },
    } as unknown as MusicProvider;

    const ids = Array.from(
      { length: 320 },
      (_, i) => `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`
    );
    const checked = await withCheckedAlbums(aurral, 'server-chunk', null, [
      ...ids,
      ids[0],
      'bad-id',
    ]);

    assert.deepEqual(
      batches.map((b) => b.length),
      [100, 100, 100]
    );
    assert.ok(checked);
    assert.equal(ownedAlbumState(checked, { mbid: ids[0] })?.status, 'owned');
    assert.equal(ownedAlbumState(checked, { mbid: ids[100] })?.status, 'owned');
    assert.equal(ownedAlbumState(checked, { mbid: ids[200] })?.status, 'owned');
    assert.equal(checked.checked?.has(ids[300]), false);
  });

  it('returns the index unchanged on failure or missing method, and builds a usable lookup when null', async () => {
    const base = makeIndexLookup();
    const debugMock = mock.method(logger, 'debug', () => logger);

    const failing = {
      lookupLibraryAlbumCounts: async () => {
        throw new Error('Aurral timed out');
      },
    } as unknown as MusicProvider;
    const failedResult = await withCheckedAlbums(failing, 'server-fail', base, [
      RG_MISSING,
    ]);
    assert.strictEqual(failedResult, base);
    assert.equal(debugMock.mock.callCount(), 1);

    const lidarr = {} as unknown as MusicProvider;
    const lidarrResult = await withCheckedAlbums(
      lidarr,
      'server-lidarr',
      base,
      [RG_MISSING]
    );
    assert.strictEqual(lidarrResult, base);

    const aurral = {
      lookupLibraryAlbumCounts: async () =>
        new Map([[RG_MISSING, { trackCount: 6, availableTrackCount: 6 }]]),
    } as unknown as MusicProvider;
    const fromNull = await withCheckedAlbums(aurral, 'server-null', null, [
      RG_MISSING,
    ]);
    assert.ok(fromNull);
    assert.equal(fromNull.byId.size, 0);
    assert.equal(fromNull.byName.size, 0);
    assert.equal(fromNull.artistNames.size, 0);
    assert.deepEqual(ownedAlbumState(fromNull, { mbid: RG_MISSING }), {
      status: 'owned',
      trackCount: 6,
      availableTrackCount: 6,
    });
  });

  it('lets a lookup running past waitMs finish and fill the cache', async () => {
    const base = makeIndexLookup();
    let resolveSlow!: (
      value: Map<string, { trackCount: number; availableTrackCount: number }>
    ) => void;
    const slow = {
      lookupLibraryAlbumCounts: () =>
        new Promise<
          Map<string, { trackCount: number; availableTrackCount: number }>
        >((resolve) => {
          resolveSlow = resolve;
        }),
    } as unknown as MusicProvider;

    const first = await withCheckedAlbums(
      slow,
      'server-slow',
      base,
      [RG_MISSING],
      { waitMs: 10 }
    );
    assert.strictEqual(first, base);

    resolveSlow(
      new Map([[RG_MISSING, { trackCount: 9, availableTrackCount: 9 }]])
    );
    await new Promise((resolve) => setTimeout(resolve, 10));

    const second = await withCheckedAlbums(
      slow,
      'server-slow',
      base,
      [RG_MISSING],
      { waitMs: 10 }
    );
    assert.deepEqual(ownedAlbumState(second, { mbid: RG_MISSING }), {
      status: 'owned',
      trackCount: 9,
      availableTrackCount: 9,
    });
  });
});

describe('ownedSongKeysFor', () => {
  it('also files a shared credit under the first artist', () => {
    assert.deepEqual(
      ownedSongKeysFor('Noah Kahan with Post Malone', 'Dial Drunk'),
      [
        ownedSongKey('Noah Kahan with Post Malone', 'Dial Drunk'),
        ownedSongKey('Noah Kahan', 'Dial Drunk'),
      ]
    );
    assert.ok(
      ownedSongKeysFor('Noah Kahan & Lizzy McAlpine', 'Call Your Mom').includes(
        ownedSongKey('Noah Kahan', 'Call Your Mom')
      )
    );
    assert.ok(
      ownedSongKeysFor('Sabrina Carpenter, Kali Uchis', 'Song').includes(
        ownedSongKey('Sabrina Carpenter', 'Song')
      )
    );
  });

  it('keeps a single-artist credit as one key', () => {
    assert.deepEqual(ownedSongKeysFor('Noah Kahan', 'Stick Season'), [
      ownedSongKey('Noah Kahan', 'Stick Season'),
    ]);
    assert.deepEqual(
      ownedSongKeysFor('Noah Kahan feat. Kacey Musgraves', 'She Calls Me Back'),
      [ownedSongKey('Noah Kahan', 'She Calls Me Back')]
    );
    assert.deepEqual(ownedSongKeysFor('', 'x'), []);
  });
});

describe('owned-song index after a quiet hour', () => {
  afterEach(() => {
    mock.restoreAll();
    resetOwnedSongIndexes();
  });

  it('keeps answering from the old index while a slow new read runs', async () => {
    let now = 5_000_000;
    mock.method(Date, 'now', () => now);
    let slow = false;
    const { aurral } = fakeAurral(async (_page, _size, sort) => {
      if (slow && sort === 'name') {
        await new Promise((resolve) => setTimeout(resolve, 3_000));
      }
      return page([{ title: 'Dial Drunk', artistName: 'Noah Kahan' }], 1);
    });
    const first = await getOwnedSongKeys(aurral, 'server-quiet');
    assert.ok(first?.has(ownedSongKey('Noah Kahan', 'Dial Drunk')));

    // an hour with no visits, and the library is slow to read again
    now += 60 * 60_000;
    slow = true;
    const later = await getOwnedSongKeys(aurral, 'server-quiet');
    assert.ok(later?.has(ownedSongKey('Noah Kahan', 'Dial Drunk')));
  });
});
