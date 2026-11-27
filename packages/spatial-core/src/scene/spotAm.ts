import { appearancePriority } from "./appearancePriority.js";
import {
  extractTranslation,
  identityMatrix,
  multiplyMatrices,
  transformAabb,
} from "../runtime/matrix.js";
import type {
  Aabb3,
  AxisDirections,
  AxisName,
  Matrix4,
  SpatialEntity,
  SpatialPlacement,
  SpatialWorldExtent,
  Vec3Tuple,
} from "../types.js";

export type { AxisDirections, AxisName } from "../types.js";

/**
 * Which end of its axis a boundary point bounds. A plain
 * `spot-am:BoundaryPoint` is a "Point": the space has no extent along that
 * axis, as a section has none across its plane.
 */
export type BoundKind = "Min" | "Max" | "Point";

export interface BoundaryPointDescriptor {
  axisName: AxisName;
  boundKind: BoundKind;
  /** The axis the point lies on, to find its axis mapping. */
  axisId?: string;
}

export interface BoundaryPointMappingDescriptor {
  relationName: string;
  sourcePointId: string;
  targetEntityId: string;
  normalizedCoordinateValue?: number;
}

export interface DerivedSpotAmPlacement {
  appearanceId: string;
  entityId: string;
  aabbInParent: Aabb3;
  centerInParent: Vec3Tuple;
  centeredLocalAabb: Aabb3;
}

export interface SpotAmAxisInterval {
  axisName: AxisName;
  lowerValue: number;
  upperValue: number;
}

export interface SpotAmSceneLike {
  entities: Map<string, SpatialEntity>;
  placements: Map<string, SpatialPlacement>;
  entityPlacementIds: Map<string, string>;
  entityPlacementIdsByEntityId?: Map<string, string[]>;
  entityWorldExtents?: Map<string, SpatialWorldExtent[]>;
}

export const DEFAULT_AXIS_DIRECTIONS: Required<AxisDirections> = {
  X: "Front",
  Y: "Right",
  Z: "Top",
};

export function axisIndex(axisName: AxisName): 0 | 1 | 2 {
  if (axisName === "X") {
    return 0;
  }
  if (axisName === "Y") {
    return 1;
  }
  return 2;
}

export function oppositeDirection(direction: string): string | null {
  switch (direction) {
    case "Front":
      return "Rear";
    case "Rear":
      return "Front";
    case "Left":
      return "Right";
    case "Right":
      return "Left";
    case "Top":
      return "Bottom";
    case "Bottom":
      return "Top";
    default:
      return null;
  }
}

export function frameAxisForDirection(
  frame: AxisDirections,
  direction: string,
): { axisName: AxisName; useMax: boolean } | null {
  for (const axisName of ["X", "Y", "Z"] as const) {
    const configuredDirection = frame[axisName];
    if (!configuredDirection) {
      continue;
    }
    if (configuredDirection === direction) {
      return { axisName, useMax: true };
    }
    if (oppositeDirection(configuredDirection) === direction) {
      return { axisName, useMax: false };
    }
  }
  return null;
}

function relationCoordinate(
  relationName: string,
  targetAabb: Aabb3,
  frame: AxisDirections,
  normalizedCoordinateValue?: number,
): { axisName: AxisName; value: number } | null {
  const directionalMatch = relationName.match(
    /(Front|Rear|Left|Right|Top|Bottom)$/,
  );
  if (directionalMatch) {
    const resolved = frameAxisForDirection(frame, directionalMatch[1]);
    if (!resolved) {
      return null;
    }
    const index = axisIndex(resolved.axisName);
    if (
      normalizedCoordinateValue !== undefined &&
      Number.isFinite(normalizedCoordinateValue)
    ) {
      return {
        axisName: resolved.axisName,
        value:
          targetAabb.min[index] +
          (targetAabb.max[index] - targetAabb.min[index]) *
            normalizedCoordinateValue,
      };
    }
    return {
      axisName: resolved.axisName,
      value: resolved.useMax ? targetAabb.max[index] : targetAabb.min[index],
    };
  }

  const centerAxisName = relationName.endsWith("VerticalCenter")
    ? frameAxisForDirection(frame, "Top")?.axisName
    : relationName.endsWith("TransversalCenter")
      ? frameAxisForDirection(frame, "Right")?.axisName
      : relationName.endsWith("LongitudinalCenter")
        ? frameAxisForDirection(frame, "Front")?.axisName
        : null;
  if (!centerAxisName) {
    return null;
  }

  const index = axisIndex(centerAxisName);
  if (
    normalizedCoordinateValue !== undefined &&
    Number.isFinite(normalizedCoordinateValue)
  ) {
    return {
      axisName: centerAxisName,
      value:
        targetAabb.min[index] +
        (targetAabb.max[index] - targetAabb.min[index]) *
          normalizedCoordinateValue,
    };
  }
  return {
    axisName: centerAxisName,
    value: (targetAabb.min[index] + targetAabb.max[index]) / 2,
  };
}

/**
 * The RELOC relation that names no area of its target: `reloc:containedIn`
 * says only that the point is somewhere in the target. It constrains the
 * axis its boundary point lies along.
 */
const CONTAINED_IN = "containedIn";

/**
 * The axis of the target that a relation constrains. `pointAxis` is the axis
 * the boundary point lies along, in the same frame. Only `containedIn` needs
 * it, because its name gives no direction.
 */
export function relationAxisName(
  relationName: string,
  frame: AxisDirections,
  pointAxis?: AxisName,
): AxisName | null {
  if (relationName === CONTAINED_IN) {
    return pointAxis ?? null;
  }
  const directionalMatch = relationName.match(
    /(Front|Rear|Left|Right|Top|Bottom)$/,
  );
  if (directionalMatch) {
    return frameAxisForDirection(frame, directionalMatch[1])?.axisName ?? null;
  }
  if (relationName.endsWith("VerticalCenter")) {
    return frameAxisForDirection(frame, "Top")?.axisName ?? null;
  }
  if (relationName.endsWith("TransversalCenter")) {
    return frameAxisForDirection(frame, "Right")?.axisName ?? null;
  }
  if (relationName.endsWith("LongitudinalCenter")) {
    return frameAxisForDirection(frame, "Front")?.axisName ?? null;
  }
  return null;
}

export function relationInterval(
  relationName: string,
  targetAabb: Aabb3,
  frame: AxisDirections,
  normalizedCoordinateValue?: number,
  pointAxis?: AxisName,
): SpotAmAxisInterval | null {
  const axisName = relationAxisName(relationName, frame, pointAxis);
  if (!axisName) {
    return null;
  }

  const index = axisIndex(axisName);
  if (
    normalizedCoordinateValue !== undefined &&
    Number.isFinite(normalizedCoordinateValue)
  ) {
    const value =
      targetAabb.min[index] +
      (targetAabb.max[index] - targetAabb.min[index]) *
        normalizedCoordinateValue;
    return {
      axisName,
      lowerValue: value,
      upperValue: value,
    };
  }

  const positiveDirection =
    frame[axisName] ?? DEFAULT_AXIS_DIRECTIONS[axisName];
  const opposite = oppositeDirection(positiveDirection);
  const span = targetAabb.max[index] - targetAabb.min[index];

  let lowerFraction = 0;
  let upperFraction = 1;
  if (relationName.startsWith("containedIn")) {
    if (relationName === CONTAINED_IN) {
      // Anywhere in the target: its whole extent.
    } else if (
      relationName.endsWith("VerticalCenter") ||
      relationName.endsWith("TransversalCenter") ||
      relationName.endsWith("LongitudinalCenter")
    ) {
      lowerFraction = 1 / 3;
      upperFraction = 2 / 3;
    } else {
      const directionalMatch = relationName.match(
        /(Front|Rear|Left|Right|Top|Bottom)$/,
      );
      if (!directionalMatch) {
        return null;
      }
      const direction = directionalMatch[1];
      if (direction === positiveDirection) {
        lowerFraction = 2 / 3;
        upperFraction = 1;
      } else if (direction === opposite) {
        lowerFraction = 0;
        upperFraction = 1 / 3;
      } else {
        return null;
      }
    }
  } else if (relationName.startsWith("meet")) {
    const directionalMatch = relationName.match(
      /(Front|Rear|Left|Right|Top|Bottom)$/,
    );
    if (!directionalMatch) {
      return null;
    }
    const direction = directionalMatch[1];
    if (direction === positiveDirection) {
      lowerFraction = 1;
      upperFraction = 1;
    } else if (direction === opposite) {
      lowerFraction = 0;
      upperFraction = 0;
    } else {
      return null;
    }
  } else if (relationName.startsWith("disjoint")) {
    // Beyond the named face, in a band one third of the target's extent.
    const directionalMatch = relationName.match(
      /(Front|Rear|Left|Right|Top|Bottom)$/,
    );
    if (!directionalMatch) {
      return null;
    }
    const direction = directionalMatch[1];
    if (direction === positiveDirection) {
      lowerFraction = 1;
      upperFraction = 4 / 3;
    } else if (direction === opposite) {
      lowerFraction = -1 / 3;
      upperFraction = 0;
    } else {
      return null;
    }
  } else {
    return null;
  }

  return {
    axisName,
    lowerValue: targetAabb.min[index] + span * lowerFraction,
    upperValue: targetAabb.min[index] + span * upperFraction,
  };
}

export function resolveDirectionalFrame(
  entityId: string,
  axisDirectionsByEntityId: Map<string, AxisDirections>,
  entityPlacementIds: Map<string, string>,
  placements: Map<string, SpatialPlacement>,
): AxisDirections {
  const visited = new Set<string>();
  let currentEntityId: string | undefined = entityId;

  while (currentEntityId && !visited.has(currentEntityId)) {
    visited.add(currentEntityId);
    const frame = axisDirectionsByEntityId.get(currentEntityId);
    if (frame) {
      return { ...DEFAULT_AXIS_DIRECTIONS, ...frame };
    }
    const placementId = entityPlacementIds.get(currentEntityId);
    currentEntityId = placementId
      ? placements.get(placementId)?.parentEntityId
      : undefined;
  }

  return DEFAULT_AXIS_DIRECTIONS;
}

function extentForEntity(
  scene: SpotAmSceneLike,
  entityId: string,
): Aabb3 | null {
  const placementId = scene.entityPlacementIds.get(entityId);
  const placement = placementId ? scene.placements.get(placementId) : undefined;
  if (placement?.worldAabb) {
    return placement.worldAabb;
  }
  return scene.entities.get(entityId)?.localAabb ?? null;
}

function invertAffineMatrix(matrix: Matrix4): Matrix4 | null {
  const a00 = matrix[0];
  const a01 = matrix[4];
  const a02 = matrix[8];
  const a10 = matrix[1];
  const a11 = matrix[5];
  const a12 = matrix[9];
  const a20 = matrix[2];
  const a21 = matrix[6];
  const a22 = matrix[10];

  const determinant =
    a00 * (a11 * a22 - a12 * a21) -
    a01 * (a10 * a22 - a12 * a20) +
    a02 * (a10 * a21 - a11 * a20);

  if (Math.abs(determinant) <= 1e-9) {
    return null;
  }

  const inverse00 = (a11 * a22 - a12 * a21) / determinant;
  const inverse01 = (a02 * a21 - a01 * a22) / determinant;
  const inverse02 = (a01 * a12 - a02 * a11) / determinant;
  const inverse10 = (a12 * a20 - a10 * a22) / determinant;
  const inverse11 = (a00 * a22 - a02 * a20) / determinant;
  const inverse12 = (a02 * a10 - a00 * a12) / determinant;
  const inverse20 = (a10 * a21 - a11 * a20) / determinant;
  const inverse21 = (a01 * a20 - a00 * a21) / determinant;
  const inverse22 = (a00 * a11 - a01 * a10) / determinant;

  const tx = matrix[12];
  const ty = matrix[13];
  const tz = matrix[14];

  return [
    inverse00,
    inverse10,
    inverse20,
    0,
    inverse01,
    inverse11,
    inverse21,
    0,
    inverse02,
    inverse12,
    inverse22,
    0,
    -(inverse00 * tx + inverse01 * ty + inverse02 * tz),
    -(inverse10 * tx + inverse11 * ty + inverse12 * tz),
    -(inverse20 * tx + inverse21 * ty + inverse22 * tz),
    1,
  ];
}

export function extentForEntityInReferenceFrame(
  scene: SpotAmSceneLike,
  entityId: string,
  referenceEntityId?: string,
): Aabb3 | null {
  const entity = scene.entities.get(entityId);
  if (!entity?.localAabb) {
    return null;
  }

  if (!referenceEntityId) {
    return extentForEntity(scene, entityId);
  }

  if (referenceEntityId === entityId) {
    return entity.localAabb;
  }

  const entityPlacementId = scene.entityPlacementIds.get(entityId);
  const entityWorldMatrix = entityPlacementId
    ? scene.placements.get(entityPlacementId)?.worldMatrix
    : undefined;
  const referencePlacementId = scene.entityPlacementIds.get(referenceEntityId);
  const referenceWorldMatrix = referencePlacementId
    ? scene.placements.get(referencePlacementId)?.worldMatrix
    : undefined;
  const referenceFromWorld = referenceWorldMatrix
    ? invertAffineMatrix(referenceWorldMatrix)
    : identityMatrix();
  if (!referenceFromWorld) {
    return null;
  }

  return transformAabb(
    multiplyMatrices(referenceFromWorld, entityWorldMatrix ?? identityMatrix()),
    entity.localAabb,
  );
}

function sameAabb(left: Aabb3 | undefined, right: Aabb3): boolean {
  if (!left) {
    return false;
  }
  return (
    left.min[0] === right.min[0] &&
    left.min[1] === right.min[1] &&
    left.min[2] === right.min[2] &&
    left.max[0] === right.max[0] &&
    left.max[1] === right.max[1] &&
    left.max[2] === right.max[2]
  );
}

export function centerOfAabb(aabb: Aabb3): Vec3Tuple {
  return [
    (aabb.min[0] + aabb.max[0]) / 2,
    (aabb.min[1] + aabb.max[1]) / 2,
    (aabb.min[2] + aabb.max[2]) / 2,
  ];
}

export function centerAabbAroundOrigin(aabb: Aabb3): Aabb3 {
  const center = centerOfAabb(aabb);
  return {
    min: [
      aabb.min[0] - center[0],
      aabb.min[1] - center[1],
      aabb.min[2] - center[2],
    ],
    max: [
      aabb.max[0] - center[0],
      aabb.max[1] - center[1],
      aabb.max[2] - center[2],
    ],
  };
}

export function hydrateSpatialSceneWorldData(scene: SpotAmSceneLike): void {
  const placementByEntityId = scene.entityPlacementIds;
  const visiting = new Set<string>();
  const resolved = new Set<string>();

  function resolvePlacement(entityId: string): Matrix4 {
    const placementId = placementByEntityId.get(entityId);
    if (!placementId) {
      return identityMatrix();
    }

    if (resolved.has(placementId)) {
      return scene.placements.get(placementId)?.worldMatrix ?? identityMatrix();
    }

    if (visiting.has(placementId)) {
      throw new Error(
        `Cycle detected while hydrating placement ${placementId}`,
      );
    }

    visiting.add(placementId);
    const placement = scene.placements.get(placementId);
    if (!placement) {
      visiting.delete(placementId);
      return identityMatrix();
    }

    const parentWorld = placement.parentEntityId
      ? resolvePlacement(placement.parentEntityId)
      : identityMatrix();
    placement.worldMatrix = multiplyMatrices(
      parentWorld,
      placement.localMatrix,
    );
    placement.worldPosition = extractTranslation(placement.worldMatrix);

    const entity = scene.entities.get(entityId);
    if (entity?.localAabb) {
      placement.worldAabb = transformAabb(
        placement.worldMatrix,
        entity.localAabb,
      );
    }

    visiting.delete(placementId);
    resolved.add(placementId);
    return placement.worldMatrix;
  }

  for (const entityId of scene.entities.keys()) {
    resolvePlacement(entityId);
  }

  scene.entityWorldExtents = expandWorldExtents(scene);
}

/** A space placed in many places, inside parents placed in many places,
 *  multiplies its places. Past this count the scene is not usable. */
const MAX_WORLD_EXTENTS_PER_ENTITY = 10_000;

/**
 * The main appearances of an entity: every appearance with the rank of its
 * priority winner, the winner first. A detail that appears six times in its
 * building has six; a plan placed in the building and laid out on a sheet
 * has one, because the sheet ranks lower.
 */
function mainPlacementIds(scene: SpotAmSceneLike, entityId: string): string[] {
  const winnerId = scene.entityPlacementIds.get(entityId);
  if (!winnerId) {
    return [];
  }
  const winner = scene.placements.get(winnerId);
  const winnerRank = appearancePriority(winner?.type);
  const winnerRoot = winner?.parentEntityId
    ? rootThroughWinners(scene, winner.parentEntityId)
    : undefined;
  const others = (
    scene.entityPlacementIdsByEntityId?.get(entityId) ?? []
  ).filter((placementId) => {
    const placement = scene.placements.get(placementId);
    return (
      placementId !== winnerId &&
      placement?.parentEntityId !== undefined &&
      appearancePriority(placement.type) === winnerRank &&
      // Places in another root are not comparable with the main ones.
      rootThroughWinners(scene, placement.parentEntityId) === winnerRoot
    );
  });
  return [winnerId, ...others.sort()];
}

/** The root an entity reaches through the priority winner at each step. */
function rootThroughWinners(scene: SpotAmSceneLike, entityId: string): string {
  const visited = new Set<string>();
  let current = entityId;
  while (!visited.has(current)) {
    visited.add(current);
    const placementId = scene.entityPlacementIds.get(current);
    const parent = placementId
      ? scene.placements.get(placementId)?.parentEntityId
      : undefined;
    if (!parent) {
      return current;
    }
    current = parent;
  }
  throw new Error(`Cycle detected while resolving the root of ${entityId}`);
}

/**
 * Every place of every entity in the frame of its main root: one for each
 * chain of main appearances. The first place of an entity is the chain of
 * priority winners, so it equals the winner's `worldMatrix`. Each further
 * main appearance also gets the world data of its first place, so the index
 * can find it.
 */
function expandWorldExtents(
  scene: SpotAmSceneLike,
): Map<string, SpatialWorldExtent[]> {
  const extents = new Map<string, SpatialWorldExtent[]>();
  const visiting = new Set<string>();

  function expand(entityId: string): SpatialWorldExtent[] {
    const known = extents.get(entityId);
    if (known) {
      return known;
    }
    if (visiting.has(entityId)) {
      throw new Error(
        `Cycle detected while expanding the places of ${entityId}`,
      );
    }
    visiting.add(entityId);

    const result: SpatialWorldExtent[] = [];
    for (const placementId of mainPlacementIds(scene, entityId)) {
      const placement = scene.placements.get(placementId);
      if (!placement) {
        continue;
      }
      const parentExtents = placement.parentEntityId
        ? expand(placement.parentEntityId)
        : [];
      const parents =
        parentExtents.length > 0
          ? parentExtents
          : [{ appearancePath: [], worldMatrix: identityMatrix() }];
      const localAabb =
        placementId === scene.entityPlacementIds.get(entityId)
          ? scene.entities.get(entityId)?.localAabb
          : (placement.localAabb ?? scene.entities.get(entityId)?.localAabb);
      for (const parent of parents) {
        const worldMatrix = multiplyMatrices(
          parent.worldMatrix,
          placement.localMatrix,
        );
        result.push({
          appearancePath: [placementId, ...parent.appearancePath],
          worldMatrix,
          worldPosition: extractTranslation(worldMatrix),
          worldAabb: localAabb
            ? transformAabb(worldMatrix, localAabb)
            : undefined,
        });
        if (result.length > MAX_WORLD_EXTENTS_PER_ENTITY) {
          throw new Error(
            `${entityId} has more than ${MAX_WORLD_EXTENTS_PER_ENTITY} places. ` +
              "A space that appears several times must not sit inside another " +
              "space that appears several times.",
          );
        }
      }
      if (placementId !== scene.entityPlacementIds.get(entityId)) {
        const first = result.find(
          (extent) => extent.appearancePath[0] === placementId,
        );
        if (first) {
          placement.worldMatrix = first.worldMatrix;
          placement.worldPosition = first.worldPosition;
          placement.worldAabb = first.worldAabb;
        }
      }
    }

    visiting.delete(entityId);
    extents.set(entityId, result);
    return result;
  }

  for (const entityId of scene.entities.keys()) {
    expand(entityId);
  }
  return extents;
}

export function deriveSpotAmEntityPlacements(
  scene: SpotAmSceneLike,
  axisDirectionsByEntityId: Map<string, AxisDirections>,
  boundaryPointDescriptors: Map<string, BoundaryPointDescriptor>,
  boundaryPointMappingsByAppearanceId: Map<
    string,
    BoundaryPointMappingDescriptor[]
  >,
): Map<string, DerivedSpotAmPlacement> {
  const derivedPlacements = new Map<string, DerivedSpotAmPlacement>();
  const maxIterations = Math.max(scene.entities.size, 1);

  hydrateSpatialSceneWorldData(scene);

  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    let changed = false;

    for (const [
      appearanceId,
      mappings,
    ] of boundaryPointMappingsByAppearanceId) {
      const placement = scene.placements.get(appearanceId);
      if (!placement) {
        continue;
      }

      const values: Record<AxisName, Partial<Record<BoundKind, number>>> = {
        X: {},
        Y: {},
        Z: {},
      };

      for (const mapping of mappings) {
        const pointDescriptor = boundaryPointDescriptors.get(
          mapping.sourcePointId,
        );
        if (!pointDescriptor) {
          continue;
        }

        const targetAabb = extentForEntityInReferenceFrame(
          scene,
          mapping.targetEntityId,
          placement.parentEntityId,
        );
        if (!targetAabb) {
          continue;
        }

        const frame = resolveDirectionalFrame(
          mapping.targetEntityId,
          axisDirectionsByEntityId,
          scene.entityPlacementIds,
          scene.placements,
        );
        const coordinate = relationCoordinate(
          mapping.relationName,
          targetAabb,
          frame,
          mapping.normalizedCoordinateValue,
        );
        if (!coordinate) {
          continue;
        }

        values[pointDescriptor.axisName][pointDescriptor.boundKind] =
          coordinate.value;
      }

      const xMin = values.X.Min;
      const xMax = values.X.Max;
      const yMin = values.Y.Min;
      const yMax = values.Y.Max;
      const zMin = values.Z.Min;
      const zMax = values.Z.Max;
      if (
        xMin === undefined ||
        xMax === undefined ||
        yMin === undefined ||
        yMax === undefined ||
        zMin === undefined ||
        zMax === undefined
      ) {
        continue;
      }

      const aabbInParent: Aabb3 = {
        min: [Math.min(xMin, xMax), Math.min(yMin, yMax), Math.min(zMin, zMax)],
        max: [Math.max(xMin, xMax), Math.max(yMin, yMax), Math.max(zMin, zMax)],
      };
      const centerInParent = centerOfAabb(aabbInParent);
      derivedPlacements.set(appearanceId, {
        appearanceId,
        entityId: placement.entityId,
        aabbInParent,
        centerInParent,
        centeredLocalAabb: centerAabbAroundOrigin(aabbInParent),
      });

      const entity =
        scene.entities.get(placement.entityId) ??
        ({
          id: placement.entityId,
          types: [],
        } satisfies SpatialEntity);
      if (sameAabb(entity.localAabb, aabbInParent)) {
        continue;
      }

      entity.localAabb = aabbInParent;
      scene.entities.set(entity.id, entity);
      changed = true;
    }

    if (!changed) {
      return derivedPlacements;
    }

    hydrateSpatialSceneWorldData(scene);
  }

  return derivedPlacements;
}

export function deriveSpotAmFuzzyEntityPlacements(
  scene: SpotAmSceneLike,
  axisDirectionsByEntityId: Map<string, AxisDirections>,
  boundaryPointDescriptors: Map<string, BoundaryPointDescriptor>,
  boundaryPointMappingsByAppearanceId: Map<
    string,
    BoundaryPointMappingDescriptor[]
  >,
): Map<string, DerivedSpotAmPlacement> {
  const derivedPlacements = new Map<string, DerivedSpotAmPlacement>();

  hydrateSpatialSceneWorldData(scene);

  for (const [appearanceId, mappings] of boundaryPointMappingsByAppearanceId) {
    const placement = scene.placements.get(appearanceId);
    if (!placement || mappings.length === 0) {
      continue;
    }

    const defaultTargetAabb =
      (placement.parentEntityId
        ? extentForEntityInReferenceFrame(
            scene,
            placement.parentEntityId,
            placement.parentEntityId,
          )
        : null) ?? extentForEntity(scene, mappings[0].targetEntityId);
    if (!defaultTargetAabb) {
      continue;
    }

    const intervalsByAxis: Record<AxisName, SpotAmAxisInterval[]> = {
      X: [],
      Y: [],
      Z: [],
    };

    for (const mapping of mappings) {
      const pointDescriptor = boundaryPointDescriptors.get(
        mapping.sourcePointId,
      );
      if (!pointDescriptor) {
        continue;
      }

      const targetAabb = extentForEntityInReferenceFrame(
        scene,
        mapping.targetEntityId,
        placement.parentEntityId,
      );
      if (!targetAabb) {
        continue;
      }

      const frame = resolveDirectionalFrame(
        mapping.targetEntityId,
        axisDirectionsByEntityId,
        scene.entityPlacementIds,
        scene.placements,
      );
      const interval = relationInterval(
        mapping.relationName,
        targetAabb,
        frame,
        mapping.normalizedCoordinateValue,
        pointDescriptor.axisName,
      );
      if (!interval) {
        continue;
      }

      intervalsByAxis[interval.axisName].push(interval);
    }

    const aabbInParent: Aabb3 = {
      min: [...defaultTargetAabb.min] as Vec3Tuple,
      max: [...defaultTargetAabb.max] as Vec3Tuple,
    };

    let hasAnyInterval = false;
    for (const axisName of ["X", "Y", "Z"] as const) {
      const intervals = intervalsByAxis[axisName];
      if (intervals.length === 0) {
        continue;
      }
      hasAnyInterval = true;
      const index = axisIndex(axisName);
      aabbInParent.min[index] = Math.min(
        ...intervals.map((interval) => interval.lowerValue),
      );
      aabbInParent.max[index] = Math.max(
        ...intervals.map((interval) => interval.upperValue),
      );
    }

    if (!hasAnyInterval) {
      continue;
    }

    const centerInParent = centerOfAabb(aabbInParent);
    derivedPlacements.set(appearanceId, {
      appearanceId,
      entityId: placement.entityId,
      aabbInParent,
      centerInParent,
      centeredLocalAabb: centerAabbAroundOrigin(aabbInParent),
    });
  }

  return derivedPlacements;
}
