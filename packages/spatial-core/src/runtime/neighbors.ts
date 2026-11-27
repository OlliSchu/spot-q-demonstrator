import type { NeighborResult, SpatialGraphAdapter } from "../types.js";

import { distanceBetweenPoints } from "./matrix.js";
import { resolveWorldPosition } from "./world.js";

export function findNeighborsWithin(
  spaceId: string,
  radius: number,
  candidateIds: string[],
  graphAdapter: SpatialGraphAdapter,
): NeighborResult[] {
  const origin = resolveWorldPosition(spaceId, graphAdapter);
  const results: NeighborResult[] = [];

  for (const candidateId of candidateIds) {
    if (candidateId === spaceId) {
      continue;
    }

    const position = resolveWorldPosition(candidateId, graphAdapter);
    const distance = distanceBetweenPoints(origin, position);
    if (distance <= radius) {
      results.push({
        spaceId: candidateId,
        distance,
        position,
      });
    }
  }

  return results.sort(
    (left, right) =>
      left.distance - right.distance ||
      left.spaceId.localeCompare(right.spaceId),
  );
}
