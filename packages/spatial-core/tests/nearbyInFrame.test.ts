import assert from "node:assert/strict";
import test from "node:test";

import {
  hydrateSpatialSceneWorldData,
  identityMatrix,
  matrixToColumnMajorLiteral,
  SpotQRuntime,
  type Matrix4,
  type SpatialScene,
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

/**
 * A sheet bridging a document page and an asset building, carrying two
 * damages placed directly in the sheet's own local frame — mirroring
 * GC_030's Untergeschoss sheet with damage-2/damage-3 pinned on it.
 */
function bridgeScene(): SpatialScene {
  const entities: SpatialScene["entities"] = new Map([
    ["documentRoot", { id: "documentRoot", types: ["DocumentSpace"] }],
    ["assetRoot", { id: "assetRoot", types: ["AssetSpace"] }],
    ["sheet", { id: "sheet", types: ["HorizontalAreaSpace"] }],
    ["damage-near", { id: "damage-near", types: ["EntitySpace"] }],
    ["damage-far", { id: "damage-far", types: ["EntitySpace"] }],
  ]);

  const placements: SpatialScene["placements"] = new Map([
    [
      "sheet-in-document",
      {
        id: "sheet-in-document",
        entityId: "sheet",
        parentEntityId: "documentRoot",
        localMatrix: translation(1000, -500, 0),
        localMatrixLiteral: matrixToColumnMajorLiteral(
          translation(1000, -500, 0),
        ),
      },
    ],
    [
      "sheet-in-asset",
      {
        id: "sheet-in-asset",
        entityId: "sheet",
        parentEntityId: "assetRoot",
        localMatrix: scale(0.00638),
        localMatrixLiteral: matrixToColumnMajorLiteral(scale(0.00638)),
      },
    ],
    [
      "damage-near-in-sheet",
      {
        id: "damage-near-in-sheet",
        entityId: "damage-near",
        parentEntityId: "sheet",
        localMatrix: translation(1, 1, 0),
        localMatrixLiteral: matrixToColumnMajorLiteral(translation(1, 1, 0)),
      },
    ],
    [
      "damage-far-in-sheet",
      {
        id: "damage-far-in-sheet",
        entityId: "damage-far",
        parentEntityId: "sheet",
        localMatrix: translation(100, 100, 0),
        localMatrixLiteral: matrixToColumnMajorLiteral(
          translation(100, 100, 0),
        ),
      },
    ],
  ]);

  // Priority winner is arbitrary here (the asset placement, alphabetically
  // first) — nearbyInFrame must not depend on it.
  const entityPlacementIds = new Map([
    ["sheet", "sheet-in-asset"],
    ["damage-near", "damage-near-in-sheet"],
    ["damage-far", "damage-far-in-sheet"],
  ]);
  const entityPlacementIdsByEntityId = new Map([
    ["sheet", ["sheet-in-document", "sheet-in-asset"]],
    ["damage-near", ["damage-near-in-sheet"]],
    ["damage-far", ["damage-far-in-sheet"]],
  ]);

  const scene: SpatialScene = {
    entities,
    placements,
    entityPlacementIds,
    entityPlacementIdsByEntityId,
    childrenByEntityId: new Map([
      ["documentRoot", ["sheet"]],
      ["assetRoot", ["sheet"]],
      ["sheet", ["damage-near", "damage-far"]],
    ]),
    rootEntityIds: ["documentRoot", "assetRoot"],
    version: 1,
  };

  hydrateSpatialSceneWorldData(scene);
  return scene;
}

test("nearbyInFrame finds a probe's neighbours in the sheet's own frame", () => {
  const runtime = new SpotQRuntime({
    quadStore: { getQuads: () => [] },
    scene: bridgeScene(),
  });

  const results = runtime.nearbyInFrame({ x: 0, y: 0, z: 0 }, 5, 10, "sheet");

  // The probe sits at the sheet's own origin, so the sheet itself (distance
  // 0) and the near damage are both within radius; the far one is not.
  assert.deepEqual(results.map((result) => result.spaceId).sort(), [
    "damage-near",
    "sheet",
  ]);
});

test("nearbyInFrame excludes candidates that cannot reach the given frame", () => {
  const runtime = new SpotQRuntime({
    quadStore: { getQuads: () => [] },
    scene: bridgeScene(),
  });

  const results = runtime.nearbyInFrame(
    { x: 0, y: 0, z: 0 },
    1000,
    10,
    "sheet",
  );

  // documentRoot and assetRoot cannot resolve into the sheet's own frame
  // (the walk only goes from a space up to a root, never sideways), so they
  // must not appear as candidates even within a huge radius.
  assert.ok(!results.some((result) => result.spaceId === "documentRoot"));
  assert.ok(!results.some((result) => result.spaceId === "assetRoot"));
});
