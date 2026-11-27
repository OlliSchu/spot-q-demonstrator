import assert from "node:assert/strict";
import test from "node:test";

import {
  hydrateSpatialSceneWorldData,
  identityMatrix,
  matrixToColumnMajorLiteral,
  SpotQRuntime,
  type Matrix4,
  type SpatialPlacement,
  type SpatialScene,
} from "../src/index.js";

const ASSET = "https://w3id.org/spot#AssetAppearance";
const ENTITY = "https://w3id.org/spot#EntityAppearance";
const DOCUMENT = "https://w3id.org/spot#DocumentAppearance";

function translation(x: number, y: number, z: number): Matrix4 {
  const matrix = identityMatrix();
  matrix[12] = x;
  matrix[13] = y;
  matrix[14] = z;
  return matrix;
}

function placement(
  id: string,
  entityId: string,
  parentEntityId: string,
  type: string,
  matrix: Matrix4,
): [string, SpatialPlacement] {
  return [
    id,
    {
      id,
      entityId,
      parentEntityId,
      type,
      localMatrix: matrix,
      localMatrixLiteral: matrixToColumnMajorLiteral(matrix),
    },
  ];
}

/**
 * A building with a standard detail that applies to three windows, at
 * x = 1, 5 and 9. The detail is also laid out once on its sheet. A label
 * on the detail repeats with it. A photograph hangs at the third window, a
 * room spans the whole building, and a bay covers only the third window.
 */
function repeatedDetailScene(): SpatialScene {
  const box = (
    min: [number, number, number],
    max: [number, number, number],
  ) => ({
    min,
    max,
  });
  const entities: SpatialScene["entities"] = new Map([
    ["building", { id: "building", types: ["AssetSpace"] }],
    ["sheet", { id: "sheet", types: ["DocumentSpace"] }],
    [
      "room",
      {
        id: "room",
        types: ["VolumeSpace"],
        localAabb: box([0, 0, 0], [10, 4, 3]),
      },
    ],
    [
      "bay",
      {
        id: "bay",
        types: ["VolumeSpace"],
        localAabb: box([8, 0, 0], [10, 4, 3]),
      },
    ],
    [
      "detail",
      {
        id: "detail",
        types: ["VerticalAreaSpace"],
        localAabb: box([-0.5, 0, 0], [0.5, 0, 1]),
      },
    ],
    ["label", { id: "label", types: ["PointSpace"] }],
    ["photo", { id: "photo", types: ["PointSpace"] }],
  ]);
  const placements: SpatialScene["placements"] = new Map([
    placement("room-in-building", "room", "building", ASSET, identityMatrix()),
    placement("bay-in-building", "bay", "building", ASSET, identityMatrix()),
    placement(
      "detail-occ-1",
      "detail",
      "building",
      ASSET,
      translation(1, 0, 1),
    ),
    placement(
      "detail-occ-2",
      "detail",
      "building",
      ASSET,
      translation(5, 0, 1),
    ),
    placement(
      "detail-occ-3",
      "detail",
      "building",
      ASSET,
      translation(9, 0, 1),
    ),
    placement(
      "detail-on-sheet",
      "detail",
      "sheet",
      DOCUMENT,
      translation(100, 100, 0),
    ),
    placement(
      "label-in-detail",
      "label",
      "detail",
      ENTITY,
      translation(0, 0, 0.5),
    ),
    placement(
      "photo-in-building",
      "photo",
      "building",
      ASSET,
      translation(9, 1, 1.5),
    ),
  ]);
  const byEntity = new Map<string, string[]>();
  for (const item of placements.values()) {
    byEntity.set(item.entityId, [
      ...(byEntity.get(item.entityId) ?? []),
      item.id,
    ]);
  }
  const scene: SpatialScene = {
    entities,
    placements,
    entityPlacementIds: new Map([
      ["room", "room-in-building"],
      ["bay", "bay-in-building"],
      ["detail", "detail-occ-1"],
      ["label", "label-in-detail"],
      ["photo", "photo-in-building"],
    ]),
    entityPlacementIdsByEntityId: byEntity,
    childrenByEntityId: new Map(),
    rootEntityIds: ["building", "sheet"],
    version: 1,
  };
  hydrateSpatialSceneWorldData(scene);
  return scene;
}

function runtime(): SpotQRuntime {
  return new SpotQRuntime({
    quadStore: { getQuads: () => [] },
    scene: repeatedDetailScene(),
  });
}

test("a space with several asset appearances has one place per appearance", () => {
  const scene = repeatedDetailScene();
  const places = scene.entityWorldExtents?.get("detail") ?? [];
  assert.deepEqual(
    places.map((place) => place.appearancePath[0]),
    ["detail-occ-1", "detail-occ-2", "detail-occ-3"],
  );
  assert.deepEqual(
    places.map((place) => place.worldPosition.x),
    [1, 5, 9],
  );
  // The sheet ranks lower than the building, so it adds no place.
  assert.ok(
    places.every((place) => !place.appearancePath.includes("detail-on-sheet")),
  );
  // Each placement has world data, so the index can find it.
  for (const id of ["detail-occ-1", "detail-occ-2", "detail-occ-3"]) {
    assert.ok(scene.placements.get(id)?.worldAabb, id);
  }
});

test("a space inside a repeated space repeats with it", () => {
  const scene = repeatedDetailScene();
  const places = scene.entityWorldExtents?.get("label") ?? [];
  assert.deepEqual(
    places.map((place) => [place.worldPosition.x, place.appearancePath[1]]),
    [
      [1, "detail-occ-1"],
      [5, "detail-occ-2"],
      [9, "detail-occ-3"],
    ],
  );
});

test("a space with one appearance keeps the place of its priority winner", () => {
  const scene = repeatedDetailScene();
  const [place] = scene.entityWorldExtents?.get("photo") ?? [];
  assert.deepEqual(place.worldPosition, { x: 9, y: 1, z: 1.5 });
  assert.deepEqual(scene.placements.get("photo-in-building")?.worldPosition, {
    x: 9,
    y: 1,
    z: 1.5,
  });
});

test("nearby finds a repeated space at each of its places, once", () => {
  const engine = runtime();
  for (const [x, appearance] of [
    [1, "detail-occ-1"],
    [5, "detail-occ-2"],
    [9, "detail-occ-3"],
  ] as const) {
    const hits = engine
      .nearby({ x, y: 0, z: 1.5 }, 0.1, 100)
      .filter((result) => result.spaceId === "detail");
    assert.equal(hits.length, 1, `x = ${x}`);
    assert.equal(hits[0].distance, 0);
    assert.equal(hits[0].appearancePath?.[0], appearance);
  }
});

test("the distance to a repeated space is the distance to its nearest place", () => {
  const engine = runtime();
  // The photo hangs 1 m in front of the third window.
  assert.equal(engine.distance("photo", "detail"), 1);
  assert.equal(engine.distance({ x: 5, y: 0, z: 1.5 }, "detail"), 0);
});

test("a predicate holds for a repeated space when one of its places satisfies it", () => {
  const engine = runtime();
  assert.equal(engine.within("detail", "bay"), true);
  assert.equal(engine.intersects("detail", "bay"), true);
  assert.equal(engine.within("label", "bay"), true);
  // Disconnected needs every place to be apart: the third one is in the bay.
  assert.equal(engine.disconnected("detail", "bay"), false);
  assert.equal(engine.disconnected("photo", "room"), false);
});

test("nearbyInFrame resolves every chain of a repeated space to the frame", () => {
  const engine = runtime();
  const hits = engine
    .nearbyInFrame({ x: 9, y: 0, z: 1.5 }, 0.1, 100, "building")
    .filter((result) => result.spaceId === "detail");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].distance, 0);
});
