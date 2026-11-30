import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';

import AurralAPI from '@server/api/aurral';
import MusicBrainz from '@server/api/musicbrainz';
import {
  AURRAL_CATALOG_SEARCH_TIMEOUT_MS,
  mapAurralAlbumToMusicBrainz,
  mapAurralArtistToMusicBrainz,
  resetAurralCatalogSearchBackoff,
  searchAlbumsPreferAurral,
  searchArtistsPreferAurral,
} from '@server/lib/aurralCatalogSearch';
import { getSettings, type AurralSettings } from '@server/lib/settings';

const ALBUM_ID = 'b1a9c0e9-d987-4042-ae91-78d6a3267d69';
const ARTIST_ID = '65f4f0c5-ef9e-490c-aee3-909e7ae6b2ab';

const aurralAlbum = {
  type: 'album',
  id: ALBUM_ID,
  title: 'Master of Puppets',
  artistName: 'Metallica',
  artistMbid: ARTIST_ID,
  releaseDate: '1986-03-03',
  primaryType: 'Album',
  secondaryTypes: [],
  coverUrl: '/api/cover/x.jpg',
  inLibrary: false,
  status: 'missing',
  score: 98,
};

const aurralArtist = {
  type: 'artist',
  id: ARTIST_ID,
  name: 'Metallica',
  sortName: 'Metallica',
  image: null,
  imageUrl: null,
  artistType: 'Group',
  disambiguation: 'US metal band',
  genres: ['thrash metal'],
  inLibrary: false,
  score: 0,
};

// The same entities as musicbrainz.org search returns them, limited to the
// fields Aurral's catalog search also carries.
const musicBrainzReleaseGroup = {
  id: ALBUM_ID,
  score: 100,
  title: 'Master of Puppets',
  'primary-type': 'Album',
  'secondary-types': [],
  'first-release-date': '1986-03-03',
  'artist-credit': [
    {
      name: 'Metallica',
      artist: { id: ARTIST_ID, name: 'Metallica', 'sort-name': 'Metallica' },
    },
  ],
};

const musicBrainzArtist = {
  id: ARTIST_ID,
  score: 100,
  name: 'Metallica',
  type: 'Group',
  'sort-name': 'Metallica',
  disambiguation: 'US metal band',
  tags: [{ name: 'thrash metal', count: 0 }],
};

const mockMusicBrainzGet = (response: unknown) =>
  (
    mock.method as (
      object: object,
      methodName: string,
      implementation: (...args: unknown[]) => Promise<unknown>
    ) => unknown
  )(MusicBrainz.prototype, 'get', async () => response);

const useAurral = () => {
  getSettings().aurral = [
    {
      id: 1,
      name: 'Aurral',
      hostname: 'aurral.test',
      port: 3001,
      useSsl: false,
      apiKey: 'key',
      isDefault: true,
      syncEnabled: false,
    } as AurralSettings,
  ];
};

describe('Aurral catalog search for global search', () => {
  beforeEach(() => {
    resetAurralCatalogSearchBackoff();
  });

  afterEach(() => {
    mock.restoreAll();
    getSettings().aurral = [];
    resetAurralCatalogSearchBackoff();
  });

  it('maps Aurral items to the exact MusicBrainz search result shape', async () => {
    mockMusicBrainzGet({
      count: 1,
      offset: 0,
      'release-groups': [musicBrainzReleaseGroup],
    });
    const viaMusicBrainz = await new MusicBrainz().searchAlbumWithTotal({
      query: 'master of puppets',
      limit: 20,
    });
    mock.restoreAll();
    mockMusicBrainzGet({ count: 1, offset: 0, artists: [musicBrainzArtist] });
    const artistsViaMusicBrainz = await new MusicBrainz().searchArtistWithTotal(
      { query: 'metallica', limit: 20 }
    );

    assert.deepStrictEqual(
      mapAurralAlbumToMusicBrainz(aurralAlbum, 0),
      viaMusicBrainz.results[0]
    );
    assert.deepStrictEqual(
      mapAurralArtistToMusicBrainz(aurralArtist, 0),
      artistsViaMusicBrainz.results[0]
    );
  });

  it('drops items without a MusicBrainz id and scores by position', () => {
    assert.strictEqual(
      mapAurralAlbumToMusicBrainz({ ...aurralAlbum, id: 'deezer:1' }, 0),
      undefined
    );
    assert.strictEqual(
      mapAurralArtistToMusicBrainz(aurralArtist, 25)?.score,
      75
    );
  });

  it('uses Aurral when it is configured', async () => {
    useAurral();
    const catalog = mock.method(
      AurralAPI.prototype,
      'searchCatalog',
      async () => ({ count: 31, offset: 20, items: [aurralAlbum] })
    );
    const mbSearch = mock.method(
      MusicBrainz.prototype,
      'searchAlbumWithTotal',
      async () => {
        throw new Error('MusicBrainz should not be asked');
      }
    );

    const page = await searchAlbumsPreferAurral({
      musicbrainz: new MusicBrainz(),
      aurralQuery: 'star wars',
      releaseTypes: ['Soundtrack'],
      mbQuery: 'releasegroup:(star wars) AND secondarytype:soundtrack',
      limit: 20,
      offset: 20,
    });

    assert.strictEqual(mbSearch.mock.callCount(), 0);
    assert.deepStrictEqual(catalog.mock.calls[0]?.arguments[0], {
      scope: 'album',
      query: 'star wars',
      limit: 20,
      offset: 20,
      releaseTypes: ['Soundtrack'],
      timeoutMs: AURRAL_CATALOG_SEARCH_TIMEOUT_MS,
    });
    assert.strictEqual(page.totalResults, 31);
    assert.strictEqual(page.results[0]?.id, ALBUM_ID);
    assert.strictEqual(page.results[0]?.score, 80);
  });

  it('falls back to MusicBrainz when Aurral fails or times out, then skips Aurral for a while', async () => {
    useAurral();
    const catalog = mock.method(
      AurralAPI.prototype,
      'searchCatalog',
      async () => {
        throw Object.assign(new Error('timeout of 2500ms exceeded'), {
          code: 'ECONNABORTED',
        });
      }
    );
    const mbSearch = mock.method(
      MusicBrainz.prototype,
      'searchArtistWithTotal',
      async () => ({ results: [], totalResults: 0 })
    );

    for (let i = 0; i < 2; i++) {
      await searchArtistsPreferAurral({
        musicbrainz: new MusicBrainz(),
        aurralQuery: 'metallica',
        mbQuery: 'metallica',
        limit: 20,
        offset: 0,
      });
    }

    assert.strictEqual(catalog.mock.callCount(), 1);
    assert.strictEqual(mbSearch.mock.callCount(), 2);
    assert.deepStrictEqual(mbSearch.mock.calls[0]?.arguments[0], {
      query: 'metallica',
      limit: 20,
      offset: 0,
    });
  });

  it('falls back on an empty first page and keeps MusicBrainz for fielded queries and deep pages', async () => {
    useAurral();
    const catalog = mock.method(
      AurralAPI.prototype,
      'searchCatalog',
      async () => ({ count: 0, offset: 0, items: [] })
    );
    const mbSearch = mock.method(
      MusicBrainz.prototype,
      'searchAlbumWithTotal',
      async () => ({ results: [], totalResults: 0 })
    );
    const musicbrainz = new MusicBrainz();

    await searchAlbumsPreferAurral({
      musicbrainz,
      aurralQuery: 'zzqx',
      mbQuery: 'zzqx',
      limit: 20,
      offset: 0,
    });
    await searchAlbumsPreferAurral({
      musicbrainz,
      aurralQuery: undefined,
      mbQuery: 'artist:x AND secondarytype:live',
      limit: 20,
      offset: 0,
    });
    await searchAlbumsPreferAurral({
      musicbrainz,
      aurralQuery: 'metallica',
      mbQuery: 'metallica',
      limit: 20,
      offset: 60,
    });

    assert.strictEqual(catalog.mock.callCount(), 1);
    assert.strictEqual(mbSearch.mock.callCount(), 3);
  });

  it('does not use Aurral when none is configured', async () => {
    const catalog = mock.method(AurralAPI.prototype, 'searchCatalog');
    mock.method(MusicBrainz.prototype, 'searchAlbumWithTotal', async () => ({
      results: [],
      totalResults: 0,
    }));
    await searchAlbumsPreferAurral({
      musicbrainz: new MusicBrainz(),
      aurralQuery: 'metallica',
      mbQuery: 'metallica',
      limit: 20,
      offset: 0,
    });
    assert.strictEqual(catalog.mock.callCount(), 0);
  });
});
