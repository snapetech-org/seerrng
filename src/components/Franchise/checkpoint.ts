type Step = {
  verified: boolean;
  confidence: string;
  year?: number;
  href: string;
};
export function documented<T extends Step>(items: T[]) {
  return items
    .filter((i) => (i.verified || i.confidence === 'high') && i.year && i.href)
    .sort(
      (a, b) => Number(a.year) - Number(b.year) || a.href.localeCompare(b.href)
    );
}
export function nextStep<T extends Step>(
  items: T[],
  finished: string[],
  group?: number
) {
  const order = documented(items);
  let cursor = 0;
  while (cursor < order.length && finished.includes(order[cursor].href))
    cursor++;
  const position =
    group === undefined
      ? cursor
      : Math.min(cursor, Math.max(0, Math.floor(group)));
  return { cursor, position, next: order[position], total: order.length };
}
