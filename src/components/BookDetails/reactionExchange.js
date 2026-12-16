export function code(value) {
  return value.trim().toLowerCase().replace(/[\s-]/g, '');
}
export function receive(raw, book) {
  if (!book || raw.length > 100000) throw Error();
  const pack = JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(
      Uint8Array.from(atob(raw.trim()), (c) => c.charCodeAt(0))
    )
  );
  if (
    pack?.schema !== 'ng-buddy-v1' ||
    pack.book !== book ||
    !Array.isArray(pack.notes) ||
    pack.notes.length > 100 ||
    !pack.notes.length
  )
    throw Error();
  return pack.notes.map(({ name, text, chapter }) => {
    if (
      !Number.isSafeInteger(chapter) ||
      chapter < 1 ||
      chapter > 100000 ||
      typeof text !== 'string' ||
      !text.trim() ||
      text.length > 500 ||
      typeof name !== 'string' ||
      !name.trim() ||
      name.length > 40
    )
      throw Error();
    return { name, text, chapter };
  });
}
export function send(book, notes) {
  const payload = JSON.stringify({
    schema: 'ng-buddy-v1',
    book,
    notes: notes.map(({ name, text, chapter }) => ({ name, text, chapter })),
  });
  const bytes = new TextEncoder().encode(payload);
  if (bytes.length > 74000) throw Error();
  return btoa(Array.from(bytes, (x) => String.fromCharCode(x)).join(''));
}
export function merge(existing, incoming) {
  const result = existing.slice();
  for (const n of incoming) {
    if (
      !result.some(
        (r) => r.name === n.name && r.text === n.text && r.chapter === n.chapter
      )
    )
      result.push(n);
  }
  if (result.length > 250) throw Error();
  return result;
}
export function unlocked(notes, through) {
  return notes
    .filter((n) => n.chapter <= through)
    .sort((a, b) => a.chapter - b.chapter);
}
