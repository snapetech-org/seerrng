import { it, expect } from 'vitest';
import { readPick, issue, moviePick } from './eveningRules';
const board = {
  schema: 'ng-evening-v1',
  kind: 'board',
  title: 'table',
  seats: 4,
  min: 2,
  minutes: 45,
  setup: 15,
  mode: 'table',
};
it('counts teaching and setup and requires actual runtime', () => {
  const p = readPick(JSON.stringify(board));
  expect(issue(p, 4, 55, [])).toBeTruthy();
  expect(issue(p, 4, 60, [])).toBe('');
  expect(moviePick({ title: 'x', id: 3 }, 2)).toBeNull();
  expect(() => readPick(JSON.stringify({ ...board, min: 6 }))).toThrow();
});
it('one host for couch, separate online ownership, no fuzzy title claims', () => {
  const pc = readPick(
    JSON.stringify({
      ...board,
      mode: 'couch',
      kind: 'pc',
      igdb: 12,
      installed: true,
    })
  );
  expect(issue(pc, 2, 60, [])).toBe('');
  const shared = [
    { title: 'table', catalogId: 34, category: 'game', ownerCount: 4 },
  ];
  expect(issue({ ...pc, mode: 'online' }, 2, 60, shared)).toBeTruthy();
  shared[0].catalogId = 12;
  expect(issue({ ...pc, mode: 'online' }, 2, 60, shared)).toBe('');
});
