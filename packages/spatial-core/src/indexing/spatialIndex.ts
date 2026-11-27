import type { SpatialIndex, SpatialIndexEntry } from "../types.js";

export function sortSpatialEntries(
  entries: SpatialIndexEntry[],
): SpatialIndexEntry[] {
  return [...entries].sort(
    (left, right) =>
      (left.distance ?? Number.POSITIVE_INFINITY) -
        (right.distance ?? Number.POSITIVE_INFINITY) ||
      left.entityId.localeCompare(right.entityId),
  );
}

export function filterSpatialEntriesByCandidates(
  entries: SpatialIndexEntry[],
  candidateEntityIds?: string[],
): SpatialIndexEntry[] {
  if (!candidateEntityIds || candidateEntityIds.length === 0) {
    return entries;
  }

  const allowed = new Set(candidateEntityIds);
  return entries.filter((entry) => allowed.has(entry.entityId));
}

export type { SpatialIndex };
