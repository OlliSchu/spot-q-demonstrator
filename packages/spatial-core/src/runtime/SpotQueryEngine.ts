import {
  aabbContains,
  aabbsDisconnected,
  aabbsEqual,
  aabbsIntersect,
  aabbsOverlap,
  aabbsTouch,
  distanceBetweenAabbs,
  distanceBetweenAabbsHorizontally,
  distanceBetweenAabbsVertically,
  distanceBetweenPoints,
  distanceBetweenPointsHorizontally,
  distanceBetweenPointsVertically,
  distanceFromPointToAabb,
  distanceFromPointToAabbHorizontally,
  distanceFromPointToAabbVertically,
  identityMatrix,
  matrixToColumnMajorLiteral,
  transformAabb,
  transformPoint,
} from "./matrix.js";
import {
  resolveRelativeMatrices,
  resolveRelativeMatrix,
  resolveRootSpace,
  resolveRootSpaces,
  resolveWorldMatrices,
} from "./world.js";
import type {
  Aabb3,
  NeighborResult,
  SpatialIndex,
  SpatialScene,
  Vec3,
} from "../types.js";
import { buildNaiveSpatialIndex } from "../indexing/naiveSpatialIndex.js";
import { normalizeScene } from "../scene/normalizeScene.js";
import type { QuadStore } from "../store/quadStore.js";

/** One place of a space: its box in the world, and where its frame is. */
interface SpacePlace {
  aabb: Aabb3;
  position: Vec3;
  appearancePath?: string[];
}

type PointMeasure = (left: Vec3, right: Vec3) => number;
type PointToBoxMeasure = (point: Vec3, aabb: Aabb3) => number;
type BoxMeasure = (left: Aabb3, right: Aabb3) => number;

function aabbCenter(aabb: Aabb3): Vec3 {
  return {
    x: (aabb.min[0] + aabb.max[0]) / 2,
    y: (aabb.min[1] + aabb.max[1]) / 2,
    z: (aabb.min[2] + aabb.max[2]) / 2,
  };
}

export class SpotQueryEngine {
  readonly quadStore: QuadStore;
  readonly sourceFiles: string[];
  readonly sourceRevision?: number;
  readonly sourceDigest?: string;
  readonly sourceDatasetId?: string;
  readonly scene: SpatialScene;
  readonly index: SpatialIndex;

  #pointAabb(point: Vec3): Aabb3 {
    return {
      min: [point.x, point.y, point.z],
      max: [point.x, point.y, point.z],
    };
  }

  #extentForSpace(spaceId: string): Aabb3 {
    const placementId = this.getAppearanceForSpace(spaceId);
    const placement = placementId
      ? this.scene.placements.get(placementId)
      : undefined;

    if (placement?.worldAabb) {
      return placement.worldAabb;
    }

    // A local AABB is only a valid world extent when the space has no
    // placement at all (its local frame is the world frame). A placed space
    // without a world AABB must not leak local-frame coordinates into
    // world-frame comparisons; it degrades to a point at its world position.
    const entity = this.scene.entities.get(spaceId);
    if (!placementId && entity?.localAabb) {
      return entity.localAabb;
    }

    return this.#pointAabb(this.#absolutePositionVector(spaceId));
  }

  /**
   * Every place of the space in its main root. A space that appears
   * several times in its building, such as a standard detail, has one place
   * per appearance; a predicate holds for the space when it holds for one of
   * its places. A space without a placement has its own box as its one
   * place.
   */
  #placesForSpace(spaceId: string): SpacePlace[] {
    const extents = this.scene.entityWorldExtents?.get(spaceId);
    if (extents && extents.length > 0) {
      return extents.map((extent) => ({
        aabb: extent.worldAabb ?? this.#pointAabb(extent.worldPosition),
        position: extent.worldPosition,
        appearancePath: extent.appearancePath,
      }));
    }
    return [
      {
        aabb: this.#extentForSpace(spaceId),
        position: this.#absolutePositionVector(spaceId),
      },
    ];
  }

  /** Whether `test` holds for one pair of places of the two spaces. */
  #anyPlacePair(
    leftSpaceId: string,
    rightSpaceId: string,
    test: (left: Aabb3, right: Aabb3) => boolean,
  ): boolean {
    const rightPlaces = this.#placesForSpace(rightSpaceId);
    return this.#placesForSpace(leftSpaceId).some((left) =>
      rightPlaces.some((right) => test(left.aabb, right.aabb)),
    );
  }

  /** The smallest measure between the nearest places of two operands. */
  #nearestMeasure(
    left: string | Vec3,
    right: string | Vec3,
    betweenPoints: PointMeasure,
    pointToBox: PointToBoxMeasure,
    betweenBoxes: BoxMeasure,
  ): number {
    if (typeof left !== "string" && typeof right !== "string") {
      return betweenPoints(left, right);
    }
    if (typeof left === "string" && typeof right === "string") {
      const rightPlaces = this.#placesForSpace(right);
      let nearest = Number.POSITIVE_INFINITY;
      for (const leftPlace of this.#placesForSpace(left)) {
        for (const rightPlace of rightPlaces) {
          nearest = Math.min(
            nearest,
            betweenBoxes(leftPlace.aabb, rightPlace.aabb),
          );
        }
      }
      return nearest;
    }
    const point = (typeof left === "string" ? right : left) as Vec3;
    const spaceId = (typeof left === "string" ? left : right) as string;
    return Math.min(
      ...this.#placesForSpace(spaceId).map((place) =>
        pointToBox(point, place.aabb),
      ),
    );
  }

  /** The place of `spaceId` nearest to `origin`, and its distance. */
  #nearestPlace(
    origin: string | Vec3,
    spaceId: string,
  ): { place: SpacePlace; distance: number } {
    const originPlaces =
      typeof origin === "string" ? this.#placesForSpace(origin) : null;
    let best: { place: SpacePlace; distance: number } | null = null;
    for (const place of this.#placesForSpace(spaceId)) {
      const distance = originPlaces
        ? Math.min(
            ...originPlaces.map((originPlace) =>
              distanceBetweenAabbs(originPlace.aabb, place.aabb),
            ),
          )
        : distanceFromPointToAabb(origin as Vec3, place.aabb);
      if (!best || distance < best.distance) {
        best = { place, distance };
      }
    }
    return best!;
  }

  /** Every place of the space in `rootSpaceId`'s frame: one per chain of
   *  appearances that reaches that frame. */
  #extentsForSpaceInFrame(spaceId: string, rootSpaceId: string): Aabb3[] {
    if (spaceId === rootSpaceId) {
      return [this.#pointAabb({ x: 0, y: 0, z: 0 })];
    }
    const entity = this.scene.entities.get(spaceId);
    return resolveWorldMatrices(spaceId, this, rootSpaceId).map((matrix) =>
      entity?.localAabb
        ? transformAabb(matrix, entity.localAabb)
        : this.#pointAabb(transformPoint(matrix, [0, 0, 0])),
    );
  }

  #sortedNeighborResults(
    origin: string | Vec3,
    candidateIds?: string[],
  ): NeighborResult[] {
    const allowed = candidateIds ? new Set(candidateIds) : null;
    const originSpaceId = typeof origin === "string" ? origin : null;

    // The index holds one entry per appearance; a result names each space
    // once, at its nearest place.
    const spaceIds = [
      ...new Set(this.index.entries().map((entry) => entry.entityId)),
    ].filter(
      (spaceId) =>
        spaceId !== originSpaceId && (!allowed || allowed.has(spaceId)),
    );
    return spaceIds
      .map((spaceId) => {
        const { place, distance } = this.#nearestPlace(origin, spaceId);
        return {
          spaceId,
          distance,
          position: place.position,
          ...(place.appearancePath
            ? { appearancePath: place.appearancePath }
            : {}),
        };
      })
      .sort(
        (left, right) =>
          left.distance - right.distance ||
          left.spaceId.localeCompare(right.spaceId),
      );
  }

  #absolutePositionVector(spaceId: string): Vec3 {
    const placementId = this.getAppearanceForSpace(spaceId);
    if (!placementId) {
      return { x: 0, y: 0, z: 0 };
    }

    return (
      this.scene.placements.get(placementId)?.worldPosition ?? {
        x: 0,
        y: 0,
        z: 0,
      }
    );
  }

  constructor(options: {
    quadStore: QuadStore;
    sourceFiles?: string[];
    sourceRevision?: number;
    sourceDigest?: string;
    sourceDatasetId?: string;
    scene?: SpatialScene;
    index?: SpatialIndex;
  }) {
    this.quadStore = options.quadStore;
    this.sourceFiles = options.sourceFiles ?? [];
    this.sourceRevision = options.sourceRevision;
    this.sourceDigest = options.sourceDigest;
    this.sourceDatasetId = options.sourceDatasetId;
    this.scene = options.scene ?? normalizeScene(options.quadStore);
    this.index = options.index ?? buildNaiveSpatialIndex(this.scene);
  }

  getAppearanceForSpace(spaceId: string): string | null {
    return this.scene.entityPlacementIds.get(spaceId) ?? null;
  }

  getAppearancesForSpace(spaceId: string): string[] {
    return this.scene.entityPlacementIdsByEntityId.get(spaceId) ?? [];
  }

  getParentSpaceForAppearance(appearanceId: string): string | null {
    return this.scene.placements.get(appearanceId)?.parentEntityId ?? null;
  }

  getTransformationMatrixForAppearance(appearanceId: string): string | null {
    return this.scene.placements.get(appearanceId)?.localMatrixLiteral ?? null;
  }

  getAllSpaces(): string[] {
    return [...this.scene.entities.keys()].sort();
  }

  getChildrenOfSpace(spaceId: string): string[] {
    return [...(this.scene.childrenByEntityId.get(spaceId) ?? [])].sort();
  }

  getType(spaceId: string): string | null {
    return this.scene.entities.get(spaceId)?.type ?? null;
  }

  getWorldMatrix(spaceId: string) {
    const placementId = this.getAppearanceForSpace(spaceId);
    return placementId
      ? (this.scene.placements.get(placementId)?.worldMatrix ??
          identityMatrix())
      : identityMatrix();
  }

  absolutePosition(spaceId: string): string {
    const position = this.#absolutePositionVector(spaceId);
    return `POINT Z (${position.x} ${position.y} ${position.z})`;
  }

  distance(left: string | Vec3, right: string | Vec3): number {
    return this.#nearestMeasure(
      left,
      right,
      distanceBetweenPoints,
      distanceFromPointToAabb,
      distanceBetweenAabbs,
    );
  }

  distanceHorizontally(left: string | Vec3, right: string | Vec3): number {
    return this.#nearestMeasure(
      left,
      right,
      distanceBetweenPointsHorizontally,
      distanceFromPointToAabbHorizontally,
      distanceBetweenAabbsHorizontally,
    );
  }

  distanceVertically(left: string | Vec3, right: string | Vec3): number {
    return this.#nearestMeasure(
      left,
      right,
      distanceBetweenPointsVertically,
      distanceFromPointToAabbVertically,
      distanceBetweenAabbsVertically,
    );
  }

  intersects(leftSpaceId: string, rightSpaceId: string): boolean {
    return this.#anyPlacePair(leftSpaceId, rightSpaceId, aabbsIntersect);
  }

  touches(leftSpaceId: string, rightSpaceId: string): boolean {
    return this.#anyPlacePair(leftSpaceId, rightSpaceId, aabbsTouch);
  }

  overlaps(leftSpaceId: string, rightSpaceId: string): boolean {
    return this.#anyPlacePair(leftSpaceId, rightSpaceId, aabbsOverlap);
  }

  inside(leftSpaceId: string, rightSpaceId: string): boolean {
    return this.#anyPlacePair(leftSpaceId, rightSpaceId, (inner, outer) =>
      aabbContains(outer, inner),
    );
  }

  /**
   * Whether the left space belongs inside the right one: contained, or
   * sharing real volume with it.
   *
   * `inside` alone is too strict for authored building data. A room whose
   * wall is flush with the storey boundary can miss containment by a
   * micrometre of export rounding and vanish, while merely touching the
   * storey above must not count as belonging to it. Requiring containment
   * *or* volumetric overlap keeps flush rooms and still excludes the
   * neighbouring storeys, which only ever touch.
   */
  within(leftSpaceId: string, rightSpaceId: string): boolean {
    return this.#anyPlacePair(
      leftSpaceId,
      rightSpaceId,
      (inner, outer) =>
        aabbContains(outer, inner) || aabbsOverlap(inner, outer),
    );
  }

  contains(leftSpaceId: string, rightSpaceId: string): boolean {
    return this.#anyPlacePair(leftSpaceId, rightSpaceId, aabbContains);
  }

  equals(leftSpaceId: string, rightSpaceId: string): boolean {
    return this.#anyPlacePair(leftSpaceId, rightSpaceId, aabbsEqual);
  }

  /** Disconnected only when no place of one space connects to a place of
   *  the other: the opposite of `intersects`. */
  disconnected(leftSpaceId: string, rightSpaceId: string): boolean {
    return !this.#anyPlacePair(
      leftSpaceId,
      rightSpaceId,
      (left, right) => !aabbsDisconnected(left, right),
    );
  }

  findNeighborsWithin(
    origin: string | Vec3,
    radius: number,
    candidateIds?: string[],
  ): NeighborResult[] {
    return this.#sortedNeighborResults(origin, candidateIds).filter(
      (entry) => entry.distance <= radius,
    );
  }

  findNearestNeighbors(
    origin: string | Vec3,
    limit: number,
    candidateIds?: string[],
  ): NeighborResult[] {
    return this.#sortedNeighborResults(origin, candidateIds).slice(
      0,
      Math.max(limit, 0),
    );
  }

  /**
   * Index-backed neighbor search around a space IRI or an absolute point:
   * returns up to `candidateLimit` nearest spaces within `radius`, ordered by
   * distance. `candidateLimit` is an overfetch budget, not a final LIMIT.
   */
  nearby(
    center: string | Vec3,
    radius: number,
    candidateLimit: number,
  ): NeighborResult[] {
    return this.findNeighborsWithin(center, radius).slice(
      0,
      Math.max(candidateLimit, 0),
    );
  }

  /**
   * Like `nearby`, but the center and every candidate are resolved in
   * `rootSpaceId`'s frame instead of each space's priority-winning root. Use
   * this for a probe against a specific document sheet: two sheets can share
   * the page's coordinate system at different scales, so distances computed
   * in the document root (or worse, the asset root) would be wrong. Spaces
   * that cannot reach `rootSpaceId` are excluded rather than erroring, since
   * a scene mixes many disjoint trees.
   */
  nearbyInFrame(
    center: string | Vec3,
    radius: number,
    candidateLimit: number,
    rootSpaceId: string,
  ): NeighborResult[] {
    const originPoints =
      typeof center === "string"
        ? this.#extentsForSpaceInFrame(center, rootSpaceId).map(aabbCenter)
        : [center];
    if (originPoints.length === 0) {
      return [];
    }
    const originSpaceId = typeof center === "string" ? center : null;

    const results: NeighborResult[] = [];
    for (const spaceId of this.getAllSpaces()) {
      if (spaceId === originSpaceId) {
        continue;
      }
      let nearest: { distance: number; extent: Aabb3 } | null = null;
      for (const extent of this.#extentsForSpaceInFrame(spaceId, rootSpaceId)) {
        for (const originPoint of originPoints) {
          const distance = distanceFromPointToAabb(originPoint, extent);
          if (!nearest || distance < nearest.distance) {
            nearest = { distance, extent };
          }
        }
      }
      if (nearest && nearest.distance <= radius) {
        results.push({
          spaceId,
          distance: nearest.distance,
          position: aabbCenter(nearest.extent),
        });
      }
    }

    return results
      .sort(
        (left, right) =>
          left.distance - right.distance ||
          left.spaceId.localeCompare(right.spaceId),
      )
      .slice(0, Math.max(candidateLimit, 0));
  }

  serializeWorldMatrix(spaceId: string): string {
    return matrixToColumnMajorLiteral(this.getWorldMatrix(spaceId));
  }

  /**
   * `rootSpaceId`, when given, need not be a root at all — it can be any
   * space both `sourceSpaceId` and `targetSpaceId` can reach, such as the
   * document sheet currently on screen. Resolution then walks whichever of a
   * space's several appearances leads there, instead of the priority winner.
   */
  transformationMatrix(
    sourceSpaceId: string,
    targetSpaceId: string,
    rootSpaceId?: string,
  ): string {
    return matrixToColumnMajorLiteral(
      resolveRelativeMatrix(sourceSpaceId, targetSpaceId, this, rootSpaceId),
    );
  }

  transformationMatrices(
    sourceSpaceIds: Iterable<string>,
    targetSpaceId: string,
  ): {
    matrices: Map<string, string>;
    errors: Map<string, Error>;
  } {
    const batch = resolveRelativeMatrices(sourceSpaceIds, targetSpaceId, this);
    return {
      matrices: new Map(
        [...batch.matrices].map(([sourceSpaceId, matrix]) => [
          sourceSpaceId,
          matrixToColumnMajorLiteral(matrix),
        ]),
      ),
      errors: batch.errors,
    };
  }

  rootSpace(sourceSpaceId: string): string {
    if (!this.scene.entities.has(sourceSpaceId)) {
      throw new Error("Cannot resolve the root of an unknown space");
    }
    return resolveRootSpace(sourceSpaceId, this);
  }

  /** Every root `sourceSpaceId` can reach through any of its appearances. */
  rootSpaces(sourceSpaceId: string): string[] {
    if (!this.scene.entities.has(sourceSpaceId)) {
      throw new Error("Cannot resolve the root of an unknown space");
    }
    return resolveRootSpaces(sourceSpaceId, this);
  }
}

export class SpotQRuntime extends SpotQueryEngine {}
