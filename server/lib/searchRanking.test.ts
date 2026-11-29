import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  dedupeSearchResults,
  editDistance,
  normalizeSearchText,
  rankSearchResults,
  scoreSearchResult,
  textMatchScore,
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
