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
  titleLooksForeign,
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
it('leaves out titles plainly in another language when a record has no language data', () => {
  const visible = (title: string) => bookListingVisible({ title }, ['eng']);
  // New releases rows showed these (no language data on the records)
  assert.equal(visible("L'héritage de rubis"), false);
  assert.equal(visible("THIRDS l'intégrale collector 4"), false);
  assert.equal(visible("Dette de sang, l'intégrale collector 5"), false);
  assert.equal(visible('Cien años de soledad'), false);
  assert.equal(visible('Die Straße der Ölsardinen'), false);
  // a non-Latin title with a Latin series name or volume number
  assert.equal(visible('ظل الريح Vol. 2'), false);
  // English titles with borrowed words and accents stay
  for (const title of [
    'Café Society',
    'Pokémon Adventures',
    'Naïve Super',
    'The Ω Point',
    'La La Land',
    'Les Misérables',
    'Déjà Dead',
    'Rock n’ Roll Soldiers',
  ])
    assert.equal(visible(title), true, title);
  assert.equal(titleLooksForeign('La neige était sale', ['eng']), true);
  assert.equal(titleLooksForeign('La neige était sale', ['eng', 'fre']), false);
  assert.equal(titleLooksForeign('Dirty Snow', ['eng']), false);
  // 1- and 2-character pure CJK titles count as foreign unless viewer reads them
  assert.equal(titleLooksForeign('雪国', ['eng']), true);
  assert.equal(titleLooksForeign('心', ['eng']), true);
  assert.equal(visible('雪国'), false);
  assert.equal(visible('心'), false);
  assert.equal(titleLooksForeign('雪国', ['jpn']), false);
  assert.equal(titleLooksForeign('心', ['chi']), false);
  // English apostrophes and isolated single-letter elisions without another French marker stay
  for (const title of [
    "Ender's Game",
    "Don't Look Up",
    "It's",
    "S'mores",
    "C'mon!",
    "D'Artagnan",
  ]) {
    assert.equal(titleLooksForeign(title, ['eng']), false, title);
    assert.equal(visible(title), true, title);
  }
  assert.equal(titleLooksForeign("C'est la vie", ['eng']), true);
});

it('foreign titles are still hidden when languages include English while loanwords and bilingual titles stay visible', () => {
  for (const title of [
    'Kimen - Tome 3',
    'Witch & Wizard, les rebelles du nouvel ordre t.1 ; les condamnes',
    'Kan het nog erger?',
  ]) {
    assert.equal(
      bookListingVisible({ title, languages: ['eng'] }, ['eng']),
      false,
      title
    );
    assert.equal(titleLooksForeign(title, ['eng']), true, title);
  }

  for (const title of [
    'El Principito / The Little Prince',
    "Ender's Game",
    'La La Land',
    'Cafe Society',
    'Pokemon',
    'Deja Dead',
    'El Paso',
  ]) {
    assert.equal(
      bookListingVisible({ title, languages: ['eng'] }, ['eng']),
      true,
      title
    );
    assert.equal(titleLooksForeign(title, ['eng']), false, title);
  }
});
