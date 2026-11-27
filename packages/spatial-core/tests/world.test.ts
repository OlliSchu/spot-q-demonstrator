import assert from "node:assert/strict";
import test from "node:test";

import {
  extractTranslation,
  identityMatrix,
  matrixToColumnMajorLiteral,
  resolveRelativeMatrix,
  resolveRootSpaces,
  resolveWorldMatrix,
  SPATIAL_EPSILON,
  transformPoint,
  type Matrix4,
  type SpatialGraphAdapter,
} from "../src/index.js";

function translation(x: number, y: number, z: number): Matrix4 {
  const matrix = identityMatrix();
  matrix[12] = x;
  matrix[13] = y;
  matrix[14] = z;
  return matrix;
}

function scale(factor: number): Matrix4 {
  return [factor, 0, 0, 0, 0, factor, 0, 0, 0, 0, factor, 0, 0, 0, 0, 1];
}

interface Placement {
  parent: string;
  matrix: Matrix4;
}

/**
 * Mirrors a scene where `sheet` is a single entity with two appearances: one
 * into `documentRoot` (page space) and one into `assetRoot` (building
 * space) — the document/asset bridge the plan describes. `damage` appears
 * only inside `sheet`'s own local frame.
 */
function bridgeAdapter(): SpatialGraphAdapter {
  const placementsBySpace = new Map<string, Placement[]>([
    [
      "sheet",
      [
        { parent: "documentRoot", matrix: translation(1000, -500, 0) },
        { parent: "assetRoot", matrix: scale(0.00638) },
      ],
    ],
    ["damage", [{ parent: "sheet", matrix: translation(50, 20, 0) }]],
  ]);

  const appearanceIdsBySpace = new Map<string, string[]>();
  const appearanceById = new Map<
    string,
    { spaceId: string; placement: Placement }
  >();
  for (const [spaceId, placements] of placementsBySpace) {
    const ids = placements.map((placement, index) => {
      const appearanceId = `${spaceId}#app${index}`;
      appearanceById.set(appearanceId, { spaceId, placement });
      return appearanceId;
    });
    appearanceIdsBySpace.set(spaceId, ids);
  }

  const allSpaces = [
    "documentRoot",
    "assetRoot",
    "sheet",
    "damage",
    "unrelated",
  ];

  return {
    getAppearanceForSpace: (spaceId) =>
      appearanceIdsBySpace.get(spaceId)?.[0] ?? null,
    getAppearancesForSpace: (spaceId) =>
      appearanceIdsBySpace.get(spaceId) ?? [],
    getParentSpaceForAppearance: (appearanceId) =>
      appearanceById.get(appearanceId)?.placement.parent ?? null,
    getTransformationMatrixForAppearance: (appearanceId) => {
      const entry = appearanceById.get(appearanceId);
      return entry ? matrixToColumnMajorLiteral(entry.placement.matrix) : null;
    },
    getAllSpaces: () => allSpaces,
    getChildrenOfSpace: () => [],
    getType: () => null,
  };
}

test("a bridging space resolves to every root it appears in", () => {
  const graph = bridgeAdapter();
  assert.deepEqual(resolveRootSpaces("sheet", graph), [
    "assetRoot",
    "documentRoot",
  ]);
});

test("the document-root matrix is the document appearance's translation", () => {
  const graph = bridgeAdapter();
  const matrix = resolveWorldMatrix("sheet", graph, "documentRoot");
  assert.deepEqual(extractTranslation(matrix), { x: 1000, y: -500, z: 0 });
});

test("the asset-root matrix carries the bridge scale", () => {
  const graph = bridgeAdapter();
  const matrix = resolveWorldMatrix("sheet", graph, "assetRoot");
  assert.equal(matrix[0], 0.00638);
  assert.equal(matrix[5], 0.00638);
  assert.equal(matrix[10], 0.00638);
});

test("transformationMatrix between a sheet and its document root no longer throws", () => {
  const graph = bridgeAdapter();
  assert.doesNotThrow(() =>
    resolveRelativeMatrix("sheet", "documentRoot", graph, "documentRoot"),
  );
});

test("round-tripping a damage document to asset to document returns the original point", () => {
  const graph = bridgeAdapter();

  const damageToAsset = resolveRelativeMatrix(
    "damage",
    "assetRoot",
    graph,
    "assetRoot",
  );
  const assetPoint = transformPoint(damageToAsset, [0, 0, 0]);

  const assetToDamage = resolveRelativeMatrix(
    "assetRoot",
    "damage",
    graph,
    "assetRoot",
  );
  const roundTripped = transformPoint(assetToDamage, [
    assetPoint.x,
    assetPoint.y,
    assetPoint.z,
  ]);

  assert.ok(Math.abs(roundTripped.x - 0) < SPATIAL_EPSILON);
  assert.ok(Math.abs(roundTripped.y - 0) < SPATIAL_EPSILON);
  assert.ok(Math.abs(roundTripped.z - 0) < SPATIAL_EPSILON);
});

test("genuinely disconnected spaces still throw", () => {
  const graph = bridgeAdapter();
  assert.throws(
    () => resolveRelativeMatrix("sheet", "unrelated", graph),
    /disconnected/u,
  );
  assert.throws(
    () => resolveWorldMatrix("sheet", graph, "unrelated"),
    /disconnected/u,
  );
});
