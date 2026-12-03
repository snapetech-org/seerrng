import assert from 'node:assert/strict';
import { it } from 'node:test';
import { plausibleFirstPublishYear, yearOf } from './bookYear';

it('replaces an impossible early year of a modern work with its editions’ year', () => {
  // Saga, Volume Two: one record dated 1868, the editions 2013 and later
  assert.equal(plausibleFirstPublishYear(1868, [1868, 2013, 2014, 2019]), 2013);
  assert.equal(plausibleFirstPublishYear(1868, [2014, 2013]), 2013);
});

it('keeps a classic’s early year and years that need no help', () => {
  // Pride and Prejudice: old editions back up 1813
  assert.equal(plausibleFirstPublishYear(1813, [1813, 1817, 1853, 2003]), 1813);
  assert.equal(plausibleFirstPublishYear(1813, []), 1813);
  assert.equal(plausibleFirstPublishYear(2013, [1868]), 2013);
  assert.equal(plausibleFirstPublishYear(undefined, [2013]), undefined);
});

it('reads the year out of provider dates', () => {
  assert.equal(yearOf('2013-07-02T00:00:00Z'), 2013);
  assert.equal(yearOf('July 2013'), 2013);
  assert.equal(yearOf(undefined), undefined);
  assert.equal(yearOf('soon'), undefined);
});
