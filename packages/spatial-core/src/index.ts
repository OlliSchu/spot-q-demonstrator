export { SpotQRuntime, SpotQueryEngine } from "./runtime/SpotQueryEngine.js";
export { isPageMediaType, normalizeScene } from "./scene/normalizeScene.js";
export { buildSpatialView } from "./scene/buildSpatialView.js";
export {
  deriveSpotAmEntityPlacements,
  hydrateSpatialSceneWorldData,
} from "./scene/spotAm.js";
export {
  deriveSpotAmChainedPlacements,
  type SpotAmAxisMapping,
} from "./scene/spotAmChains.js";
export { buildNaiveSpatialIndex } from "./indexing/naiveSpatialIndex.js";
export {
  aabbContains,
  assertAffineMatrix,
  aabbsDisconnected,
  aabbsEqual,
  aabbsIntersect,
  aabbsOverlap,
  aabbsTouch,
  composeTransformationChain,
  distanceBetweenAabbs,
  distanceBetweenAabbsHorizontally,
  distanceBetweenAabbsVertically,
  distanceBetweenPoints,
  distanceBetweenPointsHorizontally,
  distanceBetweenPointsVertically,
  distanceFromPointToAabb,
  distanceFromPointToAabbHorizontally,
  distanceFromPointToAabbVertically,
  extractTranslation,
  identityMatrix,
  invertAffineMatrix,
  matrixToColumnMajorLiteral,
  multiplyMatrices,
  normalizeVector,
  parseBoundingBoxLiteral,
  parseColumnMajorMatrixLiteral,
  pointInsideAabb,
  SPATIAL_EPSILON,
  transformAabb,
  transformLength,
  transformNormal,
  transformPoint,
  transformVector,
} from "./runtime/matrix.js";
export { findNeighborsWithin } from "./runtime/neighbors.js";
export {
  resolveRelativeMatrices,
  resolveRelativeMatrix,
  resolveRootSpace,
  resolveRootSpaces,
  resolveWorldMatrices,
  resolveWorldMatrix,
  resolveWorldPosition,
} from "./runtime/world.js";
export type {
  Aabb3,
  AxisDirections,
  AxisName,
  Matrix4,
  NeighborResult,
  QuadStore,
  RdfQuad,
  RdfTerm,
  SpatialEntity,
  SpatialGraphAdapter,
  SpatialIndex,
  SpatialIndexEntry,
  SpatialPlacement,
  SpatialOccurrence,
  SpatialWorldExtent,
  SpatialScene,
  SpatialView,
  TextureCrop,
  Vec3,
  Vec3Tuple,
} from "./types.js";
export type {
  BoundaryPointDescriptor,
  BoundaryPointMappingDescriptor,
  DerivedSpotAmPlacement,
} from "./scene/spotAm.js";
