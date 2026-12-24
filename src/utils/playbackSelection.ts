export const resolveCanonicalPlaybackSelection = <T extends string | number>(
  availableItemIds: T[],
  selectedItemIds: T[] | undefined
): T[] => {
  // Only the untouched selection defaults to the full catalog.
  if (selectedItemIds === undefined) return [...availableItemIds];
  const selected = new Set(selectedItemIds);
  return availableItemIds.filter((itemId) => selected.has(itemId));
};
