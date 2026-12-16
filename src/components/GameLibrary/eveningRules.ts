export type PickForTonight = {
  kind: 'pc' | 'board' | 'retro' | 'movie';
  title: string;
  minutes: number;
  setup: number;
  mode: 'couch' | 'online' | 'table' | 'movie';
  seats: number;
  min: number;
  igdb?: number;
  steam?: number;
  build?: string;
  id?: number;
};
export type SharedCopy = {
  title: string;
  category: string;
  catalogId: number | null;
  steamAppId?: number | null;
  ownerCount: number;
};
const integer = (n: unknown, min = 1, max = 1440): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max;
export function readPick(raw: string): PickForTonight {
  if (raw.length > 4096) throw Error();
  const p = JSON.parse(raw);
  if (
    p?.schema !== 'ng-evening-v1' ||
    typeof p.title !== 'string' ||
    !p.title.trim() ||
    p.title.length > 512 ||
    !integer(p.minutes) ||
    !integer(p.setup, 0) ||
    !integer(p.seats, 1, 99) ||
    !integer(p.min ?? 1, 1, p.seats)
  )
    throw Error();
  if (
    p.kind === 'board'
      ? p.mode !== 'table'
      : !['pc', 'retro'].includes(p.kind) ||
        !['online', 'couch'].includes(p.mode) ||
        p.installed !== true
  )
    throw Error();
  return {
    kind: p.kind,
    title: p.title.trim(),
    minutes: p.minutes,
    setup: p.setup,
    seats: p.seats,
    min: p.min ?? 1,
    mode: p.mode,
    ...(integer(p.igdb, 1, 2147483647) ? { igdb: p.igdb } : {}),
    ...(integer(p.steam, 1, 2147483647) ? { steam: p.steam } : {}),
    ...(typeof p.build === 'string' ? { build: p.build.slice(0, 100) } : {}),
  };
}
export function issue(
  p: PickForTonight,
  people: number,
  available: number,
  shared: SharedCopy[]
) {
  if (!integer(people, 1, 99) || !integer(available))
    return 'Enter a group size and duration';
  if (p.minutes + p.setup > available) return 'Over time';
  if (people < p.min || people > p.seats) return 'Wrong player count';
  if (p.mode === 'online') {
    const copy = shared.find(
      (x) =>
        x.category === 'game' &&
        p.kind === 'pc' &&
        ((p.igdb && x.catalogId === p.igdb) ||
          (p.steam && x.steamAppId === p.steam)) &&
        !(p.igdb && x.catalogId && p.igdb !== x.catalogId) &&
        !(p.steam && x.steamAppId && p.steam !== x.steamAppId)
    );
    if (!copy || copy.ownerCount < people)
      return 'Need more matching shared copies on this page';
  }
  return '';
}
export function moviePick(
  m: { id: number; title: string; runtime?: number },
  members: number
): PickForTonight | null {
  if (
    !integer(m.runtime) ||
    !integer(m.id, 1, 2147483647) ||
    !integer(members, 1, 99)
  )
    return null;
  return {
    title: m.title,
    kind: 'movie',
    mode: 'movie',
    id: m.id,
    seats: members,
    min: members,
    minutes: m.runtime,
    setup: 0,
  };
}
