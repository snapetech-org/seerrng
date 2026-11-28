import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  STANDUP_KEYWORD_ID,
  parseSearchIntent,
  publicSearchIntent,
  sectionOrderForIntent,
} from '@server/lib/searchIntent';

describe('parseSearchIntent', () => {
  it('splits a person from stand-up intent words', () => {
    for (const query of [
      'nate standup',
      'Nate stand-up',
      'nate stand up',
      'nate stand up comedy',
      'nate comedy specials',
      'Nate Bargatze stand-up specials',
    ]) {
      const intent = parseSearchIntent(query);
      assert.equal(intent.format, 'standup', query);
      assert.equal(intent.kind, 'person-works', query);
      assert.equal(intent.keywordId, STANDUP_KEYWORD_ID, query);
      assert.equal(intent.genre?.movieGenreId, 35, query);
      assert.match(intent.entity, /^nate( bargatze)?$/, query);
      assert.equal(intent.label, 'Stand-up specials');
    }
  });

  it('treats a trailing "specials" after a name as stand-up', () => {
    const intent = parseSearchIntent('nate bargatze specials');
    assert.equal(intent.format, 'standup');
    assert.equal(intent.entity, 'nate bargatze');
  });

  it('keeps a bare intent phrase searchable as typed', () => {
    for (const query of ['standup', 'stand up', 'horror']) {
      const intent = parseSearchIntent(query);
      assert.equal(intent.kind, 'discover', query);
      assert.equal(intent.entity, intent.normalized, query);
    }
    assert.equal(parseSearchIntent('specials').format, undefined);
  });

  it('recognizes live albums, audiobooks and seasons', () => {
    const live = parseSearchIntent('metallica live');
    assert.deepEqual(
      [live.entity, live.format, live.mediaType, live.kind],
      ['metallica', 'live', 'music', 'person-works']
    );

    const audiobook = parseSearchIntent('Brandon Sanderson audiobook');
    assert.deepEqual(
      [audiobook.entity, audiobook.format, audiobook.mediaType],
      ['brandon sanderson', 'audiobook', 'book']
    );

    for (const query of [
      'the bear season 3',
      'the bear s3',
      'The Bear S03E02',
    ]) {
      const season = parseSearchIntent(query);
      assert.equal(season.kind, 'show-season', query);
      assert.equal(season.entity, 'the bear', query);
      assert.equal(season.season, 3, query);
      assert.equal(season.mediaType, 'tv', query);
    }
    assert.equal(parseSearchIntent('The Bear S03E02').episode, 2);
  });

  it('turns a year or decade plus genre into a discover search', () => {
    const horror = parseSearchIntent('2015 horror');
    assert.deepEqual(
      [horror.kind, horror.year, horror.genre?.movieGenreId, horror.entity],
      ['discover', 2015, 27, '']
    );
    const eighties = parseSearchIntent("80's action movies");
    assert.equal(eighties.kind, 'discover');
    assert.deepEqual(eighties.decade, { start: 1980, end: 1989 });
    assert.equal(eighties.genre?.name, 'Action');
    assert.equal(eighties.mediaType, 'movie');
    assert.deepEqual(parseSearchIntent('1990s sci-fi').decade, {
      start: 1990,
      end: 1999,
    });
  });

  it('leaves titles that merely contain intent words alone', () => {
    // a lone year is a title ("1917"), genre words inside a title stay
    assert.equal(parseSearchIntent('1917').year, undefined);
    assert.equal(parseSearchIntent('1917').kind, 'title');
    const comedy = parseSearchIntent('the comedy of errors');
    assert.equal(comedy.genre, undefined);
    assert.equal(comedy.entity, 'the comedy of errors');
    const standBy = parseSearchIntent('stand by me');
    assert.equal(standBy.creator, undefined);
    assert.equal(standBy.kind, 'title');
    const liveFree = parseSearchIntent('live free or die hard');
    assert.equal(liveFree.format, undefined);
  });

  it('reads creators and roles', () => {
    const dune = parseSearchIntent('dune by frank herbert');
    assert.equal(dune.entity, 'dune');
    assert.equal(dune.creator, 'frank herbert');
    const directed = parseSearchIntent('movies directed by greta gerwig');
    assert.equal(directed.role, 'director');
    assert.equal(directed.creator, 'greta gerwig');
    assert.equal(directed.mediaType, 'movie');
    const narrated = parseSearchIntent('narrated by Michael Kramer');
    assert.equal(narrated.format, 'audiobook');
    assert.equal(narrated.role, 'narrator');
  });

  it('orders result sections by what was asked for', () => {
    assert.deepEqual(
      sectionOrderForIntent(parseSearchIntent('nate standup')).slice(0, 3),
      ['movie', 'tv', 'person']
    );
    assert.deepEqual(
      sectionOrderForIntent(parseSearchIntent('metallica live')).slice(0, 2),
      ['album', 'artist']
    );
    assert.deepEqual(
      sectionOrderForIntent(parseSearchIntent('sanderson audiobooks')).slice(
        0,
        2
      ),
      ['book', 'author']
    );
    const all = sectionOrderForIntent(parseSearchIntent('dune'));
    assert.equal(new Set(all).size, all.length);
    assert.equal(all[0], 'movie');
  });

  it('exposes only client-facing fields', () => {
    const intent = publicSearchIntent(parseSearchIntent('nate standup'));
    assert.equal(intent.kind, 'person-works');
    assert.equal(intent.format, 'standup');
    assert.equal(intent.genre, 'Comedy');
    assert.equal('keywordId' in intent, false);
    assert.ok(Array.isArray(intent.sections));
  });
});
