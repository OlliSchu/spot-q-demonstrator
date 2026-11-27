import type {
  SpatialScene,
  SpatialIndex,
  SpatialIndexEntry,
  Vec3,
} from "../types.js";

import { distanceBetweenPoints } from "../runtime/matrix.js";
import {
  filterSpatialEntriesByCandidates,
  sortSpatialEntries,
} from "./spatialIndex.js";

export class NaiveSpatialIndex implements SpatialIndex {
  readonly #entries: SpatialIndexEntry[];

  constructor(entries: SpatialIndexEntry[]) {
    this.#entries = entries;
  }

  get size(): number {
    return this.#entries.length;
  }

  entries(): SpatialIndexEntry[] {
    return [...this.#entries];
  }

  queryWithinDistance(
    origin: Vec3,
    radius: number,
    options?: { candidateEntityIds?: string[] },
  ): SpatialIndexEntry[] {
    const filtered = filterSpatialEntriesByCandidates(
      this.#entries,
      options?.candidateEntityIds,
    )
      .filter((entry) => entry.position)
      .map((entry) => ({
        ...entry,
        distance: distanceBetweenPoints(origin, entry.position as Vec3),
      }))
      .filter((entry) => entry.distance <= radius);

    return sortSpatialEntries(filtered);
  }

  nearest(
    origin: Vec3,
    limit: number,
    options?: { candidateEntityIds?: string[] },
  ): SpatialIndexEntry[] {
    const filtered = filterSpatialEntriesByCandidates(
      this.#entries,
      options?.candidateEntityIds,
    )
      .filter((entry) => entry.position)
      .map((entry) => ({
        ...entry,
        distance: distanceBetweenPoints(origin, entry.position as Vec3),
      }));

    return sortSpatialEntries(filtered).slice(0, Math.max(limit, 0));
  }
}

export function buildNaiveSpatialIndex(scene: SpatialScene): NaiveSpatialIndex {
  const entries: SpatialIndexEntry[] = [];

  for (const placement of scene.placements.values()) {
    entries.push({
      entityId: placement.entityId,
      placementId: placement.id,
      position: placement.worldPosition,
      aabb: placement.worldAabb,
    });
  }

  return new NaiveSpatialIndex(entries);
}
