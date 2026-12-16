import { it, expect } from 'vitest';
import { readingGaps } from './readingGaps';
it('keeps exact missing works only, ignoring duplicates, renamed, ambiguous and owned works', () => {
  const work = { title: 'One', id: 'gr:1' };
  const hidden = { title: 'Two', id: 'gr:2' };
  const owned = { title: 'Three', id: 'gr:3' };
  const text = JSON.stringify({
    schema: 'ng-books-v1',
    format: 'ebook',
    language: 'en',
    works: [work, work, hidden, owned, { ...work, title: 'old' }],
  });
  expect(
    readingGaps(text, [work, hidden, hidden, owned], (i) => i !== owned)
      ?.selected
  ).toEqual([work]);
  expect(readingGaps('foo', [], () => true)).toBeUndefined();
});
