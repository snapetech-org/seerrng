import { getSettings } from '@server/lib/settings';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import {
  bookLanguageAllowed,
  bookLanguageIso6391,
  bookListingLanguageAllowed,
  bookListingVisible,
  listingBookLanguages,
  listingSearchLanguage,
  localizedBookTitle,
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
it('leaves foreign-language records out of book lists and keeps works without language data', () => {
  const listed = ['eng'];
  const visible = (
    book: Parameters<typeof bookListingVisible>[0],
    q?: string
  ) => bookListingVisible(book, listed, q);
  // Open Library's original-language record of a translated classic, with
  // the English edition Open Library chose for lang=en
  const poorFolk = {
    title: 'Бедные люди',
    languages: ['rus', 'eng'],
    editionTitle: 'Poor Folk',
    editionLanguages: ['eng'],
  };
  assert.equal(visible(poorFolk), true);
  assert.equal(localizedBookTitle(poorFolk, listed), 'Poor Folk');
  // no English edition at all
  assert.equal(
    visible({
      title: 'Бедные люди',
      languages: ['rus', 'eng'],
      editionTitle: 'Bednye lyudi',
      editionLanguages: ['rus'],
    }),
    false
  );
  // without edition data: script and short words decide
  assert.equal(visible({ title: 'Бедные люди', languages: ['eng'] }), false);
  assert.equal(visible({ title: '暁のヨナ 47', languages: ['eng'] }), false);
  assert.equal(visible({ title: 'El despertar del fuegoeterno' }), false);
  assert.equal(visible({ title: 'La neige était sale' }), false);
  assert.equal(
    visible({ title: 'Искра вечного пламени', languages: ['rus'] }),
    false
  );
  // works without language data stay
  assert.equal(visible({ title: 'Burn of the Everflame' }), true);
  assert.equal(visible({ title: 'Dungeon Crawler Carl' }), true);
  assert.equal(visible({ title: 'La La Land' }), true);
  assert.equal(visible({ title: 'Die Hard' }), true);
  assert.equal(visible({ title: 'The Death of Ivan Ilyich' }), true);
  // an English-listed work keeps its title, even one in French words
  assert.equal(
    visible({ title: "Le Morte d'Arthur", languages: ['eng'] }),
    true
  );
  // a searched title always stays
  assert.equal(
    visible({ title: 'Бедные люди', languages: ['rus'] }, 'бедные люди'),
    true
  );
  // listed languages that include the title's language
  assert.equal(
    bookListingVisible({ title: 'El despertar del fuegoeterno' }, [
      'eng',
      'spa',
    ]),
    true
  );
  assert.equal(
    bookListingVisible({ title: 'Бесы', languages: ['rus'] }, ['eng', 'rus']),
    true
  );
  // every language listed
  assert.equal(
    bookListingVisible({ title: 'Бесы', languages: ['rus'] }, []),
    true
  );
});
it("asks Open Library for the edition in the viewer's language", () => {
  assert.equal(bookLanguageIso6391('eng'), 'en');
  assert.equal(bookLanguageIso6391('fre'), 'fr');
  assert.equal(listingSearchLanguage(['eng', 'fre'], 'fr-CA'), 'fr');
  assert.equal(listingSearchLanguage(['eng'], 'de'), 'en');
  assert.equal(listingSearchLanguage(['spa'], 'en'), 'es');
  assert.equal(listingSearchLanguage([], 'en'), undefined);
});
