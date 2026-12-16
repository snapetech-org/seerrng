type Item = { id: number };
export function resolveSelection<T extends Item>(
  raw: string,
  collection: number,
  parts: T[]
) {
  if (!raw || raw.length > 32000) return;
  try {
    const list = JSON.parse(raw);
    if (
      list.schema !== 'ng-collection-v1' ||
      list.collection !== collection ||
      !Array.isArray(list.ids) ||
      !list.ids.length ||
      list.ids.length > 500 ||
      typeof list.note !== 'string' ||
      list.note.length > 500 ||
      !['hd', '4k'].includes(list.quality)
    )
      return;
    const index = new Map(parts.map((p) => [p.id, p]));
    const selected: T[] = [];
    for (const id of list.ids) {
      if (!Number.isSafeInteger(id) || id <= 0) return;
      const part = index.get(id);
      if (part && !selected.includes(part)) selected.push(part);
    }
    return {
      selected,
      note: list.note as string,
      quality: list.quality as 'hd' | '4k',
      skipped: list.ids.length - selected.length,
    };
  } catch {
    return;
  }
}
