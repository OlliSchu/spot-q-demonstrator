import {
  identityMatrix,
  multiplyMatrices,
  transformAabb,
} from "../runtime/matrix.js";
import type {
  Matrix4,
  SpatialOccurrence,
  SpatialPlacement,
  SpatialScene,
  SpatialView,
} from "../types.js";

function occurrenceId(appearancePath: string[]): string {
  return `occurrence:${appearancePath.map(encodeURIComponent).join("/")}`;
}

/**
 * Builds one context-specific view without selecting a preferred appearance.
 * Every path is independent, so one EntitySpace can occur more than once.
 */
export function buildSpatialView(
  scene: SpatialScene,
  rootEntityId: string,
): SpatialView {
  if (!scene.entities.has(rootEntityId)) {
    throw new Error(
      `Cannot build a spatial view for unknown root ${rootEntityId}`,
    );
  }

  const placementsByParentId = new Map<string, SpatialPlacement[]>();
  for (const placement of scene.placements.values()) {
    if (!placement.parentEntityId) continue;
    const placements = placementsByParentId.get(placement.parentEntityId) ?? [];
    placements.push(placement);
    placementsByParentId.set(placement.parentEntityId, placements);
  }
  for (const placements of placementsByParentId.values()) {
    placements.sort((left, right) => left.id.localeCompare(right.id));
  }

  const occurrences: SpatialOccurrence[] = [];

  function visit(
    parentEntityId: string,
    parentWorldMatrix: Matrix4,
    appearancePath: string[],
    entityPath: string[],
    parentOccurrenceId?: string,
  ): void {
    for (const placement of placementsByParentId.get(parentEntityId) ?? []) {
      if (entityPath.includes(placement.entityId)) {
        throw new Error(
          `Cycle detected while building spatial view ${rootEntityId}: ${[
            ...entityPath,
            placement.entityId,
          ].join(" -> ")}`,
        );
      }

      const path = [...appearancePath, placement.id];
      const id = occurrenceId(path);
      const worldMatrix = multiplyMatrices(
        parentWorldMatrix,
        placement.localMatrix,
      );
      const localAabb =
        placement.localAabb ??
        scene.entities.get(placement.entityId)?.localAabb;
      const occurrence: SpatialOccurrence = {
        id,
        entityId: placement.entityId,
        appearanceId: placement.id,
        appearancePath: path,
        parentOccurrenceId,
        worldMatrix,
        worldAabb: localAabb
          ? transformAabb(worldMatrix, localAabb)
          : undefined,
      };
      occurrences.push(occurrence);
      visit(
        placement.entityId,
        worldMatrix,
        path,
        [...entityPath, placement.entityId],
        id,
      );
    }
  }

  visit(rootEntityId, identityMatrix(), [], [rootEntityId]);
  return { rootEntityId, occurrences };
}
