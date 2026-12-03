/**
 * A work's first-publication year as a reader should see it. Catalogs
 * sometimes carry an impossible early date for a modern book (Saga, Volume
 * Two "1868"): when the year is before 1900, nothing else about the work
 * dates from within fifty years of it, and its editions came out later, the
 * earliest of those later years is shown instead. A classic keeps its early
 * year, because its old editions back it up.
 */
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

/** The four-digit year in a provider date ("2013-07-02", "July 2013"). */
export const yearOf = (value: unknown): number | undefined => {
  const year = Number(
    typeof value === 'string' ? value.match(/\d{4}/)?.[0] : undefined
  );
  return Number.isInteger(year) && year > 0 ? year : undefined;
};
