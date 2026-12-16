export type Shelf = { session: string; games: string[] };
export type Pick = { from: string; to: string; index: number; salt: string };
export const nonce = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
    n.toString(16).padStart(2, '0')
  ).join('');
export function shelf(raw: string): Shelf {
  if (raw.length > 30000) throw Error();
  const { session, games } = JSON.parse(raw);
  if (
    typeof session !== 'string' ||
    !/^[0-9a-f]{32}$/.test(session) ||
    !Array.isArray(games) ||
    !games.length ||
    games.length > 100 ||
    games.some((t) => typeof t !== 'string' || !t.trim() || t.length > 200) ||
    new Set(games).size !== games.length
  )
    throw Error();
  return { session, games };
}
export async function seal(p: Pick, forShelf: Shelf) {
  if (
    !Number.isInteger(p.index) ||
    p.index < 0 ||
    !forShelf.games[p.index] ||
    p.to !== forShelf.session ||
    p.from === p.to ||
    !/^[a-f0-9]{32}$/.test(p.salt)
  )
    throw Error();
  const data = JSON.stringify([
    'ng-swap-v1',
    p.from,
    p.to,
    forShelf.games,
    p.index,
    p.salt,
  ]);
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(data)
  );
  return Array.from(new Uint8Array(hash), (n) =>
    n.toString(16).padStart(2, '0')
  ).join('');
}
export async function reveal(
  code: string,
  digest: string,
  mine: Shelf,
  theirs: Shelf
) {
  if (code.length > 500) throw Error();
  const p: Pick = JSON.parse(code);
  if (
    p.from !== theirs.session ||
    typeof p.salt !== 'string' ||
    (await seal(p, mine)) !== digest
  )
    throw Error();
  return mine.games[p.index];
}
