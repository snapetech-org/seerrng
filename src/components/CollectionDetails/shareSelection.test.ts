import { it, expect } from 'vitest';
import { resolveSelection } from './shareSelection';
it('uses only local collection parts, preserving order and eliminating duplicate or unrelated titles', () => {
  const raw = JSON.stringify({
    schema: 'ng-collection-v1',
    collection: 3,
    quality: '4k',
    note: 'Start here',
    ids: [2, 2, 4, 1],
  });
  expect(resolveSelection(raw, 3, [{ id: 1 }, { id: 2 }])?.selected).toEqual([
    { id: 2 },
    { id: 1 },
  ]);
  expect(resolveSelection(raw, 4, [{ id: 1 }])).toBeUndefined();
});
