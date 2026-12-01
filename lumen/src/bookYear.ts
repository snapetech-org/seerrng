// The same rule as the server's plausibleFirstPublishYear: a modern book whose catalog record
// carries an impossible early year (Saga, Volume Two "1868") shows its editions' year instead.
export const plausibleFirstPublishYear = (
  year: number | undefined,
  editionYears: readonly (number | undefined)[]
): number | undefined => {
  if (!year || !Number.isInteger(year) || year >= 1900) return year;
  const known = editionYears.filter(
    (value): value is number => Number.isInteger(value) && (value ?? 0) > 0
  );
  if (known.some((value) => value !== year && Math.abs(value - year) <= 50))
    return year;
  const later = known.filter((value) => value >= 1900);
  return later.length ? Math.min(...later) : year;
};

export const yearOf = (value: unknown): number | undefined => {
  const year = Number(
    typeof value === 'string' ? value.match(/\d{4}/)?.[0] : undefined
  );
  return Number.isInteger(year) && year > 0 ? year : undefined;
};
