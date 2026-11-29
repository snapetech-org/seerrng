import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

// musicPlayback.ts with its imports swapped for small stand-ins: these tests only need the
// link builders
const moduleUrl = (source) =>
  `data:text/javascript,${encodeURIComponent(
    ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
      },
    }).outputText
  )}`;
const stub = (code) => `data:text/javascript,${encodeURIComponent(code)}`;
const source = (
  await readFile(new URL('../src/musicPlayback.ts', import.meta.url), 'utf8')
)
  .replace(
    "'react'",
    JSON.stringify(stub('export const useSyncExternalStore = () => null;'))
  )
  .replace(
    "'./api'",
    JSON.stringify(stub('export const readerServiceUrl = (v) => new URL(v);'))
  )
  .replace(
    "'./sessionState'",
    JSON.stringify(stub('export const onSessionReset = () => {};'))
  );
const music = await import(moduleUrl(source));

const ALBUM = 'b1a9c0e9-d987-4042-ae91-78d6a3267d69';
const ARTIST = '056e4f3e-d505-4dad-8ec1-d04f521cbb56';
const intent = (path, fallback) =>
  `intent://${path}#Intent;scheme=shelf;package=org.ncbudd.abswatch;S.browser_fallback_url=${encodeURIComponent(fallback)};end`;

test('an album with its MusicBrainz id plays the album', () => {
  assert.equal(
    music.hearthPath({
      kind: 'album',
      album: {
        title: 'Discovery & More',
        artistName: 'Daft Punk',
        mbid: ALBUM,
      },
    }),
    `play?album=${ALBUM}&by=Daft%20Punk&name=Discovery%20%26%20More`
  );
});

test('an album without an id falls back to a search', () => {
  assert.equal(
    music.hearthPath({
      kind: 'album',
      album: { title: 'Discovery', artistName: 'Daft Punk' },
    }),
    'search?q=Daft%20Punk%20Discovery'
  );
});

test('a song on a known album plays it on that album', () => {
  assert.equal(
    music.hearthPath({
      kind: 'track',
      track: {
        title: 'One More Time',
        artistName: 'Daft Punk',
        albumTitle: 'Discovery',
        albumMbid: ALBUM,
      },
    }),
    `play?album=${ALBUM}&title=One%20More%20Time&by=Daft%20Punk&name=Discovery`
  );
});

test('a song without an album id plays by title and artist', () => {
  assert.equal(
    music.hearthPath({
      kind: 'track',
      track: { title: 'Digital Love', artistName: 'Daft Punk' },
    }),
    'play?title=Digital%20Love&by=Daft%20Punk'
  );
});

test('an artist with an id plays the artist; without one it is a search', () => {
  assert.equal(
    music.hearthPath({
      kind: 'artist',
      artist: { name: 'Daft Punk', mbid: ARTIST },
    }),
    `play?artist=${ARTIST}&name=Daft%20Punk`
  );
  assert.equal(
    music.hearthPath({ kind: 'artist', artist: { name: 'Daft Punk' } }),
    'search?q=Daft%20Punk'
  );
});

test('the intent carries the encoded fallback page', () => {
  const target = {
    kind: 'track',
    track: { title: 'Digital Love', artistName: 'Daft Punk' },
  };
  const fallback = 'https://music.example.com/search?q=Daft Punk&x=1#frag';
  assert.equal(
    music.hearthLink(target, fallback),
    intent('play?title=Digital%20Love&by=Daft%20Punk', fallback)
  );
  assert.equal(
    music.hearthLink(target, null),
    'intent://play?title=Digital%20Love&by=Daft%20Punk#Intent;scheme=shelf;package=org.ncbudd.abswatch;end'
  );
});

test('playLink sends Hearth to Aurral, or Plex without Aurral, when the app is missing', () => {
  const target = {
    kind: 'track',
    track: { title: 'Digital Love', artistName: 'Daft Punk' },
  };
  const withAurral = music.playLink(
    'hearth',
    target,
    'https://music.example.com'
  );
  assert.ok(withAurral.startsWith('intent://play?'));
  assert.ok(
    withAurral.includes(
      `S.browser_fallback_url=${encodeURIComponent(
        music.aurralLink('https://music.example.com', target)
      )};`
    )
  );
  const withoutAurral = music.playLink('hearth', target, null);
  assert.ok(
    withoutAurral.includes(
      `S.browser_fallback_url=${encodeURIComponent(music.plexLink(target))};`
    )
  );
});

test('the old Shelf name still reads as Hearth and is saved under it', () => {
  assert.equal(music.asMusicPlayer('shelf'), 'hearth');
  assert.equal(music.storedMusicPlayer('hearth'), 'shelf');
  assert.deepEqual(music.allowedMusicPlayers(['plex', 'shelf', 'bogus']), [
    'plex',
    'hearth',
  ]);
  assert.deepEqual(music.allowedMusicPlayers(undefined), [
    'aurral',
    'plex',
    'hearth',
  ]);
});
