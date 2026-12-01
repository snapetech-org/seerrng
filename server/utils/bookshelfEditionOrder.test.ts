import assert from 'node:assert/strict';
import { it } from 'node:test';

import { orderEditionsByLanguage } from '@server/utils/bookshelfCatalog';

it('describes a book by its English edition before a translation', () => {
  // Saga, Volume Two listed the French Urban Comics edition first.
  const editions = [
    { publisher: 'Urban Comics', language: 'fre' },
    { publisher: 'Unknown Press' },
    { publisher: 'Image Comics', language: 'eng' },
    { publisher: 'Planeta', language: 'spa' },
  ];
  assert.deepEqual(
    orderEditionsByLanguage(editions, ['eng']).map((e) => e.publisher),
    ['Image Comics', 'Unknown Press', 'Urban Comics', 'Planeta']
  );
  // A French interface prefers English, then French, before other languages.
  assert.deepEqual(
    orderEditionsByLanguage(editions, ['eng', 'fre']).map((e) => e.publisher),
    ['Image Comics', 'Urban Comics', 'Unknown Press', 'Planeta']
  );
  // No preference falls back to English.
  assert.equal(
    orderEditionsByLanguage(editions, [])[0].publisher,
    'Image Comics'
  );
});
