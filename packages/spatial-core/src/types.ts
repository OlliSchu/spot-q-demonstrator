export type { QuadStore, RdfQuad, RdfTerm } from "./store/quadStore.js";

export type Matrix4 = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export type Vec3Tuple = [number, number, number];

export type AxisName = "X" | "Y" | "Z";

export interface AxisDirections {
  X?: string;
  Y?: string;
  Z?: string;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Aabb3 {
  min: Vec3Tuple;
  max: Vec3Tuple;
}

export interface TextureCrop {
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
}

export interface SpatialEntity {
  id: string;
  /** Every asserted RDF class, in lexical order. */
  types: string[];
  /** Preferred spatial class retained for compatibility. */
  type?: string;
  lengthUnitId?: string;
  localAabb?: Aabb3;
  geometryRef?: string;
  geometryMediaType?: string;
  textureRef?: string;
  textureMediaType?: string;
  textureCrop?: TextureCrop;
  axisDirections?: AxisDirections;
  metadata?: Record<string, unknown>;
}

export interface SpatialPlacement {
  id: string;
  entityId: string;
  type?: string;
  parentEntityId?: string;
  localMatrix: Matrix4;
  localMatrixLiteral?: string;
  /**
   * The entity's box as this appearance lays it out, where it differs from
   * the entity's own. A space SPOT-AM places both in its building and on a
   * sheet occupies a region in each; the entity keeps the region of its
   * main appearance.
   */
  localAabb?: Aabb3;
  worldMatrix?: Matrix4;
  worldPosition?: Vec3;
  worldAabb?: Aabb3;
}

/**
 * One place of a space in the frame of its main root. A space has one per
 * chain of main appearances: a detail that appears six times in its
 * building has six, and a space inside that detail has six too.
 */
export interface SpatialWorldExtent {
  /** The appearances of the chain, from the space up to its root. */
  appearancePath: string[];
  worldMatrix: Matrix4;
  worldPosition: Vec3;
  worldAabb?: Aabb3;
}

export interface SpatialOccurrence {
  id: string;
  entityId: string;
  appearanceId: string;
  appearancePath: string[];
  parentOccurrenceId?: string;
  worldMatrix: Matrix4;
  worldAabb?: Aabb3;
}

export interface SpatialView {
  rootEntityId: string;
  occurrences: SpatialOccurrence[];
}

export interface SpatialScene {
  entities: Map<string, SpatialEntity>;
  placements: Map<string, SpatialPlacement>;
  entityPlacementIds: Map<string, string>;
  /** Every placement of an entity, keyed by entity id. The priority winner
   *  also appears in `entityPlacementIds`; this is what a root-aware walk
   *  needs to consider the other appearances too. */
  entityPlacementIdsByEntityId: Map<string, string[]>;
  /** Each place of an entity in its main root, the priority winner's chain
   *  first. Filled by `hydrateSpatialSceneWorldData`. */
  entityWorldExtents?: Map<string, SpatialWorldExtent[]>;
  childrenByEntityId: Map<string, string[]>;
  rootEntityIds: string[];
  version: number;
}

export interface SpatialIndexEntry {
  entityId: string;
  placementId?: string;
  position?: Vec3;
  aabb?: Aabb3;
  distance?: number;
}

export interface SpatialIndex {
  size: number;
  entries(): SpatialIndexEntry[];
  queryWithinDistance(
    origin: Vec3,
    radius: number,
    options?: { candidateEntityIds?: string[] },
  ): SpatialIndexEntry[];
  nearest(
    origin: Vec3,
    limit: number,
    options?: { candidateEntityIds?: string[] },
  ): SpatialIndexEntry[];
}

export interface NeighborResult {
  spaceId: string;
  distance: number;
  position: Vec3;
  /** The appearances of the nearest place of the space, from the space up
   *  to its root. A space placed more than once has several places. */
  appearancePath?: string[];
}

export interface SpatialGraphAdapter {
  getAppearanceForSpace(spaceId: string): string | null;
  getParentSpaceForAppearance(appearanceId: string): string | null;
  getTransformationMatrixForAppearance(appearanceId: string): string | null;
  getAllSpaces(): string[];
  getChildrenOfSpace(spaceId: string): string[];
  getType(spaceId: string): string | null;
  /**
   * Every appearance of the space, not just the priority winner. Optional so
   * existing adapters keep working; root-aware resolution falls back to
   * `getAppearanceForSpace` (a single appearance) when absent, which means it
   * can only resolve the winner's own root.
   */
  getAppearancesForSpace?(spaceId: string): string[];
}
