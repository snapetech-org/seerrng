import { getSettings } from '@server/lib/settings';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  bookLanguageAllowed,
  bookListingLanguageAllowed,
  listingBookLanguages,
  normalizeBookLanguage,
  parseAllowedBookLanguages,
} from './bookLanguagePolicy';
it('normalizes provider names, ISO aliases and Open Library keys', () => {
  for (const language of ['en', 'ENG', 'English', '/languages/eng'])
    assert.equal(normalizeBookLanguage(language), 'eng');
  assert.deepEqual(
    parseAllowedBookLanguages(['fra', 'fr', 'fre', 'German', 'deu']),
    ['fre', 'ger']
  );
});
it('rejects malformed, unknown, oversized and executable query inputs', () => {
  for (const value of [
    null,
    'eng',
    {},
    ['zzz'],
    ['eng OR *:*'],
    Array(51).fill('eng'),
    [null],
    ['eng,fre'],
  ])
    assert.equal(parseAllowedBookLanguages(value), undefined);
});
it('keeps unrestricted defaults and rejects unknown/disallowed restricted metadata', () => {
  assert.equal(bookLanguageAllowed(undefined, []), true);
  for (const value of [undefined, [], ['spa'], ['unknown'], ['eng OR *:*']])
    assert.equal(bookLanguageAllowed(value, ['eng']), false);
  assert.equal(bookLanguageAllowed(['English'], ['eng']), true);
});
it('lists the interface language plus English when no languages are allowed', (t) => {
  const settings = getSettings();
  const previous = { ...settings.metadataSettings };
  const previousLocale = settings.main.locale;
  t.after(() => {
    settings.metadataSettings = previous;
    settings.main.locale = previousLocale;
  });
  settings.metadataSettings = {
    ...previous,
    allowedBookLanguages: [],
    bookListingLanguageFallback: undefined,
  };
  settings.main.locale = 'en';
  assert.deepEqual(listingBookLanguages(), ['eng']);
  assert.deepEqual(listingBookLanguages('fr'), ['eng', 'fre']);
  assert.deepEqual(listingBookLanguages('pt-BR'), ['eng', 'por']);
  const listed = listingBookLanguages('en');
  // The Russian Everflame edition is not another book for an English viewer.
  assert.equal(bookListingLanguageAllowed(['rus'], listed), false);
  assert.equal(bookListingLanguageAllowed(['eng', 'ger'], listed), true);
  // Works without language data stay listed.
  assert.equal(bookListingLanguageAllowed(undefined, listed), true);
  assert.equal(bookListingLanguageAllowed([], listed), true);
  assert.equal(bookListingLanguageAllowed(['unknown'], listed), true);

  settings.metadataSettings = {
    ...settings.metadataSettings,
    bookListingLanguageFallback: 'all',
  };
  assert.deepEqual(listingBookLanguages('en'), []);
  assert.equal(bookListingLanguageAllowed(['rus'], []), true);

  settings.metadataSettings = {
    ...settings.metadataSettings,
    allowedBookLanguages: ['spa'],
  };
  assert.deepEqual(listingBookLanguages('en'), ['spa']);
});
