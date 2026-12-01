import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  dedupeSearchResults,
  editDistance,
  leadingSectionsForResults,
  normalizeSearchText,
  rankSearchResults,
  scoreSearchResult,
  textMatchScore,
  titleAndCreatorScore,
  topResultPriority,
  wordMatchScore,
} from '@server/lib/searchRanking';

describe('search text matching', () => {
  it('normalizes accents, apostrophes and punctuation', () => {
    assert.equal(
      normalizeSearchText('  Pokémon: Bargatze’s  Stand-Up! '),
      'pokemon bargatzes stand up'
    );
    assert.equal(normalizeSearchText('Tom & Jerry'), 'tom and jerry');
  });

  it('counts adjacent swaps as one edit and stops early', () => {
    assert.equal(editDistance('bargatze', 'bargatze'), 0);
    assert.equal(editDistance('bergatze', 'bargatze'), 1);
    assert.equal(editDistance('bragatze', 'bargatze'), 1);
    assert.equal(editDistance('nate', 'bargatze', 2), 3);
  });

  it('scores words by exact, prefix and typo matches', () => {
    assert.equal(wordMatchScore('nate', 'nate'), 1);
    assert.equal(wordMatchScore('barg', 'bargatze'), 0.9);
    assert.equal(wordMatchScore('bergatze', 'bargatze'), 0.8);
    assert.equal(wordMatchScore('bergat', 'bargatze'), 0.65);
    assert.equal(wordMatchScore('cat', 'cut'), 0, 'short words need exact');
  });

  it('finds a name from a partial, misspelled or reordered query', () => {
    const name = 'Nate Bargatze';
    for (const query of [
      'bargatze',
      'nate barg',
      'bergatze',
      'Bargatze Nate',
    ]) {
      assert.ok(
        textMatchScore(query, name) >= 0.7,
        `${query} → ${textMatchScore(query, name)}`
      );
    }
    assert.equal(textMatchScore('nate bargatze', name), 1);
    assert.ok(
      textMatchScore('nate barg', name) >
        textMatchScore('nate barg', 'Nate Diaz')
    );
    assert.ok(textMatchScore('bergatze', 'Nate Diaz') < 0.3);
  });

  it('prefers an exact title over a longer one and ignores articles', () => {
    assert.equal(textMatchScore('office', 'The Office'), 0.97);
    assert.ok(
      textMatchScore('the office', 'The Office') >
        textMatchScore('the office', 'The Office Christmas Party')
    );
    assert.ok(textMatchScore('the off', 'The Office') >= 0.9);
  });
});

describe('search result ranking', () => {
  it('puts exact titles first, then owned, then popular', () => {
    const context = { query: 'dune' };
    const exact = scoreSearchResult(
      { mediaType: 'movie', title: 'Dune', popularity: 5 },
      context,
      3
    );
    const popular = scoreSearchResult(
      { mediaType: 'movie', title: 'Dune: Part Two', popularity: 400 },
      context,
      0
    );
    assert.ok(exact > popular, `${exact} vs ${popular}`);

    const owned = scoreSearchResult(
      { mediaType: 'movie', title: 'Dune', mediaInfo: { status: 5 } },
      context,
      1
    );
    const notOwned = scoreSearchResult(
      { mediaType: 'movie', title: 'Dune' },
      context,
      0
    );
    assert.ok(owned > notOwned);
  });

  it('boosts results the intent lookup found and that fit the genre or year', () => {
    const context = {
      query: 'nate standup',
      entity: 'nate',
      genreIds: [35],
    };
    const special = scoreSearchResult(
      {
        mediaType: 'movie',
        title: 'Nate Bargatze: Hello World',
        genreIds: [35],
        intentMatch: true,
      },
      context,
      5
    );
    const other = scoreSearchResult(
      { mediaType: 'movie', title: 'Nate', genreIds: [18] },
      context,
      0
    );
    assert.ok(special > other, `${special} vs ${other}`);
    const horror = { query: 'horror', genreIds: [27], year: 2015 };
    assert.ok(
      scoreSearchResult(
        {
          mediaType: 'movie',
          title: 'It Follows',
          genreIds: [27],
          releaseDate: '2015-02-01',
        },
        horror
      ) >
        scoreSearchResult(
          {
            mediaType: 'movie',
            title: 'It Follows',
            genreIds: [27],
            releaseDate: '2014-02-01',
          },
          horror
        )
    );
  });

  it('sorts within each media type and keeps the type slots', () => {
    const ranked = rankSearchResults(
      [
        { id: 1, mediaType: 'movie', title: 'Dune: Part Two' },
        { id: 2, mediaType: 'person', name: 'Dune Person' },
        { id: 3, mediaType: 'movie', title: 'Dune' },
      ],
      { query: 'dune' }
    );
    assert.deepEqual(
      ranked.map((result) => `${result.mediaType}:${result.id}`),
      ['movie:3', 'person:2', 'movie:1']
    );
    assert.ok(ranked.every((result) => typeof result.matchScore === 'number'));
  });

  it('dedupes across providers and keeps the intent flag', () => {
    const deduped = dedupeSearchResults([
      { id: 1, mediaType: 'movie', title: 'A' },
      { id: 1, mediaType: 'tv', title: 'A show' },
      { id: 1, mediaType: 'movie', title: 'A', intentMatch: true },
    ]);
    assert.equal(deduped.length, 2);
    assert.equal(deduped[0].intentMatch, true);
  });
});

describe('name queries: authors and bands', () => {
  const by = (artist: string) => [{ name: artist, artist: { name: artist } }];
  const pennCole = [
    { mediaType: 'movie', id: 1, title: 'The 3 Penny Opera', popularity: 2 },
    {
      mediaType: 'album',
      id: 'a1',
      title: 'Cole español',
      score: 90,
      'artist-credit': by('Nat King Cole'),
    },
    {
      mediaType: 'album',
      id: 'a2',
      title: 'Penn Hurst',
      score: 90,
      'artist-credit': by('Penn Hurst'),
    },
    { mediaType: 'artist', id: 'r1', name: 'Dan Penn', score: 90 },
    {
      mediaType: 'book',
      id: 'OL1W',
      title: 'A Just Rebuke To One & Twenty Learned and Reverend Divines',
      author: 'William Penn',
      firstPublishYear: 1674,
    },
    {
      mediaType: 'book',
      id: 'OL2W',
      title: 'James M. Cole- the Showman from Penn Yan',
      author: 'Mike Straka',
      firstPublishYear: 2024,
    },
    {
      mediaType: 'book',
      id: 'OL3W',
      title: 'Spark of the Everflame',
      author: 'Penn Cole',
      firstPublishYear: 2021,
    },
    {
      mediaType: 'book',
      id: 'OL4W',
      title: 'Burn of the Everflame',
      author: 'Penn Cole',
      firstPublishYear: 2026,
    },
    { mediaType: 'author', id: 'OL1A', name: 'Penn Cole' },
  ];

  it('leads "penn cole" with the author and her books', () => {
    // TMDB found nothing for "penn cole" and corrected the video search to "penny come"
    const ranked = rankSearchResults(pennCole, {
      query: 'Penn Cole',
      correctedQuery: 'penny come',
    });
    const books = ranked.filter((result) => result.mediaType === 'book');
    assert.deepEqual(
      books.map((book) => book.id),
      ['OL3W', 'OL4W', 'OL2W', 'OL1W']
    );
    const score = (id: string) =>
      ranked.find((result) => result.id === id)?.matchScore ?? 0;
    // her novels beat loosely matching music, and the 1674 pamphlet sinks
    assert.ok(
      score('OL3W') > score('a1'),
      `${score('OL3W')} vs ${score('a1')}`
    );
    assert.ok(score('OL1W') < score('OL2W'));
    assert.ok(score('OL1A') > score('OL3W'));
    assert.deepEqual(leadingSectionsForResults(ranked, 'Penn Cole'), [
      'author',
      'book',
    ]);
  });

  it("leads 'radiohead' with the band's music, not concert films or a namesake album", () => {
    const radiohead = [
      {
        mediaType: 'movie',
        id: 751264,
        title: 'Radiohead: Pinkpop 1996',
        popularity: 0.4,
      },
      {
        mediaType: 'movie',
        id: 751265,
        title: 'Radiohead: Pinkpop 2001',
        popularity: 0.4,
      },
      { mediaType: 'person', id: 6141187, name: 'Radiohead', popularity: 0.1 },
      {
        mediaType: 'album',
        id: 'ww',
        title: 'Radiohead',
        score: 100,
        'first-release-date': '1994-01-01',
        'artist-credit': by('Wesley Willis'),
      },
      {
        mediaType: 'album',
        id: 'ph',
        title: 'Pablo Honey',
        score: 80,
        'artist-credit': by('Radiohead'),
      },
      {
        mediaType: 'album',
        id: 'kida',
        title: 'Kid A',
        score: 80,
        'artist-credit': by('Radiohead'),
      },
      { mediaType: 'artist', id: 'r3', name: 'radiohead 3', score: 98 },
    ];
    const ranked = rankSearchResults(radiohead, { query: 'radiohead' });
    const albums = ranked.filter((result) => result.mediaType === 'album');
    assert.deepEqual(
      albums.map((album) => album.id),
      ['ph', 'kida', 'ww']
    );
    assert.deepEqual(leadingSectionsForResults(ranked, 'radiohead'), [
      'artist',
      'album',
    ]);
  });

  it('keeps film and series titles first when one is called exactly that', () => {
    const results = [
      { mediaType: 'movie', id: 109445, title: 'Frozen', popularity: 80 },
      { mediaType: 'artist', id: 'f', name: 'Frozen', score: 100 },
      {
        mediaType: 'album',
        id: 'f1',
        title: 'Frost',
        'artist-credit': by('Frozen'),
      },
      {
        mediaType: 'album',
        id: 'f2',
        title: 'Ice',
        'artist-credit': by('Frozen'),
      },
    ];
    assert.deepEqual(leadingSectionsForResults(results, 'frozen'), []);
    // a movie title query with no author or band behind it
    assert.deepEqual(
      leadingSectionsForResults(
        [
          { mediaType: 'movie', id: 2, title: 'Lake Mungo' },
          {
            mediaType: 'book',
            id: 'OL9W',
            title: 'Lake Mungo',
            author: 'Someone',
          },
        ],
        'lake mungo'
      ),
      []
    );
  });

  it('still uses the spelling correction for movies and series', () => {
    const corrected = scoreSearchResult(
      { mediaType: 'movie', title: 'Penny Come' },
      { query: 'penn cole', correctedQuery: 'penny come' }
    );
    const typedOnly = scoreSearchResult(
      { mediaType: 'movie', title: 'Penny Come' },
      { query: 'penn cole' }
    );
    assert.ok(corrected > typedOnly);
    // and not for the catalogs that answered the typed query
    assert.equal(
      scoreSearchResult(
        { mediaType: 'album', title: 'Penny Come' },
        { query: 'penn cole', correctedQuery: 'penny come' }
      ),
      scoreSearchResult(
        { mediaType: 'album', title: 'Penny Come' },
        { query: 'penn cole' }
      )
    );
  });
});

describe('top result priority', () => {
  const by = (name: string) => [{ name, artist: { name } }];
  const best = <T extends { matchScore: number }>(
    results: T[],
    query: string,
    leading: string[] = []
  ) =>
    [...results].sort(
      (left, right) =>
        topResultPriority(right, query, leading) -
        topResultPriority(left, query, leading)
    )[0];

  it('"the bear" is the series, not an owned album called The Bear', () => {
    const ranked = rankSearchResults(
      [
        { mediaType: 'tv', id: 136315, name: 'The Bear', popularity: 120 },
        {
          mediaType: 'album',
          id: 'bear',
          title: 'The Bear',
          score: 100,
          owned: true,
          'artist-credit': by('Element Eighty'),
        },
      ],
      { query: 'the bear' }
    );
    const album = ranked.find((result) => result.mediaType === 'album')!;
    const series = ranked.find((result) => result.mediaType === 'tv')!;
    // an owned album with the exact title scores close to the series, but a
    // well-known series with that exact title takes the card
    assert.equal(best(ranked, 'the bear').mediaType, 'tv');
    assert.ok(
      topResultPriority(series, 'the bear') >
        topResultPriority(album, 'the bear')
    );
  });

  it('an obscure film with the exact title does not outrank the named band', () => {
    const results = rankSearchResults(
      [
        {
          mediaType: 'person',
          id: 6141187,
          name: 'Radiohead',
          popularity: 0.1,
        },
        { mediaType: 'artist', id: 'rh', name: 'Radiohead', score: 100 },
      ],
      { query: 'radiohead' }
    );
    assert.equal(
      best(results, 'radiohead', ['artist', 'album']).mediaType,
      'artist'
    );
  });

  it('"frozen" and "dune" stay the films', () => {
    const frozen = rankSearchResults(
      [
        { mediaType: 'movie', id: 109445, title: 'Frozen', popularity: 80 },
        { mediaType: 'artist', id: 'f', name: 'Frozen', score: 100 },
      ],
      { query: 'frozen' }
    );
    assert.equal(
      best(frozen, 'frozen', ['artist', 'album']).mediaType,
      'movie'
    );
    const dune = rankSearchResults(
      [
        { mediaType: 'movie', id: 438631, title: 'Dune', popularity: 90 },
        {
          mediaType: 'book',
          id: 'OL893415W',
          title: 'Dune',
          author: 'Frank Herbert',
        },
      ],
      { query: 'dune' }
    );
    assert.equal(best(dune, 'dune').mediaType, 'movie');
  });

  it('"saga brian k vaughan" leads with the book Saga, not albums', () => {
    const results = rankSearchResults(
      [
        {
          mediaType: 'album',
          id: 'b',
          title: 'Brian',
          score: 90,
          'artist-credit': by('Brian K'),
        },
        {
          mediaType: 'album',
          id: 's',
          title: 'Saga',
          score: 90,
          'artist-credit': by('Saga'),
        },
        {
          mediaType: 'book',
          id: 'OL1W',
          title: 'Saga, Volume 1',
          author: 'Brian K. Vaughan',
        },
        {
          mediaType: 'book',
          id: 'OL2W',
          title: 'Saga',
          author: 'Brian K. Vaughan',
        },
        {
          mediaType: 'book',
          id: 'OL3W',
          title: 'Y: The Last Man',
          author: 'Brian K. Vaughan',
        },
      ],
      { query: 'saga brian k vaughan' }
    );
    assert.ok(
      titleAndCreatorScore('saga brian k vaughan', {
        mediaType: 'book',
        title: 'Saga',
        author: 'Brian K. Vaughan',
      }) >= 0.97
    );
    assert.ok(
      titleAndCreatorScore('saga by brian k vaughan', {
        mediaType: 'book',
        title: 'Saga',
        author: 'Brian K. Vaughan',
      }) >= 0.97
    );
    // the title alone is not a title-and-author match
    assert.equal(
      titleAndCreatorScore('saga', {
        mediaType: 'book',
        title: 'Saga',
        author: 'Brian K. Vaughan',
      }),
      0
    );
    const books = results.filter((result) => result.mediaType === 'book');
    assert.equal(books[0].id, 'OL2W');
    assert.deepEqual(
      leadingSectionsForResults(results, 'saga brian k vaughan'),
      ['book', 'author']
    );
    assert.equal(best(results, 'saga brian k vaughan').id, 'OL2W');
  });
});
