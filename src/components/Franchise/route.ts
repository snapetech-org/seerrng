// Match the franchise API's two anchor kinds and ten-digit ID limit.
// Use one canonical identity for requests, follows and reading progress.
export function franchiseAnchor(kind: unknown, value: unknown) {
  const mediaType =
    kind === 'tv' ? 'tv' : kind === 'anime' ? 'anime' : undefined;
  if (!mediaType || typeof value !== 'string' || !/^\d{1,10}$/.test(value))
    return undefined;
  const id = Number(value);
  return id > 0 ? { mediaType, id: String(id) } : undefined;
}
