import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const compiled = ts.transpileModule(
  await readFile(new URL('../src/searchLead.ts', import.meta.url), 'utf8'),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
    },
  }
).outputText;
const { nameLead, creatorFirst, albumArtists } = await import(
  `data:text/javascript,${encodeURIComponent(compiled)}`
);

const books = [
  { title: 'A Just Rebuke', author: 'William Penn', year: 1674 },
  {
    title: 'James M. Cole- the Showman from Penn Yan',
    author: 'Mike Straka',
    year: 2024,
  },
  { title: 'Burn of the Everflame', author: 'Penn Cole', year: 2026 },
  { title: 'Spark of the Everflame', author: 'Penn Cole', year: 2021 },
];
const byAuthor = (book) => ({ creators: [book.author] });

test('"penn cole" leads with the author and her books, the 1674 pamphlet last', () => {
  assert.deepEqual(
    nameLead({
      query: 'Penn Cole',
      authors: [{ name: 'Penn Cole' }],
      books: books.map(byAuthor),
      artists: [{ name: 'Dan Penn' }],
      albums: [{ creators: ['Nat King Cole'] }],
      videos: [{ title: 'The 3 Penny Opera' }],
    }),
    ['author', 'book']
  );
  assert.deepEqual(
    creatorFirst(
      books,
      'penn cole',
      (book) => [book.author],
      (book) => book.year
    ).map((book) => book.title),
    [
      'Burn of the Everflame',
      'Spark of the Everflame',
      'James M. Cole- the Showman from Penn Yan',
      'A Just Rebuke',
    ]
  );
});

test("'radiohead' leads with the band's music, the namesake album after theirs", () => {
  const albums = [
    { title: 'Radiohead', 'artist-credit': [{ name: 'Wesley Willis' }] },
    { title: 'Pablo Honey', 'artist-credit': [{ name: 'Radiohead' }] },
    { title: 'Kid A', 'artist-credit': [{ name: 'Radiohead' }] },
  ];
  assert.deepEqual(
    nameLead({
      query: 'radiohead',
      authors: [],
      books: [{ creators: ['Martin Clarke'] }],
      artists: [{ name: 'radiohead 3' }],
      albums: albums.map((album) => ({ creators: albumArtists(album) })),
      videos: [{ title: 'Radiohead: Pinkpop 1996' }],
    }),
    ['artist', 'album']
  );
  assert.deepEqual(
    creatorFirst(albums, 'radiohead', albumArtists).map((album) => album.title),
    ['Pablo Honey', 'Kid A', 'Radiohead']
  );
});

test('a film called exactly the query, or no author or band, changes nothing', () => {
  assert.deepEqual(
    nameLead({
      query: 'frozen',
      authors: [],
      books: [],
      artists: [{ name: 'Frozen' }],
      albums: [{ creators: ['Frozen'] }, { creators: ['Frozen'] }],
      videos: [{ title: 'Frozen' }],
    }),
    []
  );
  assert.deepEqual(
    nameLead({
      query: 'lake mungo',
      authors: [],
      books: [{ creators: ['Someone'] }],
      artists: [],
      albums: [],
      videos: [],
    }),
    []
  );
  const plain = [{ author: 'A' }, { author: 'B' }];
  assert.equal(
    creatorFirst(plain, 'lake mungo', (b) => [b.author]),
    plain
  );
});
