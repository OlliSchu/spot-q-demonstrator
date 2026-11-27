import assert from "node:assert/strict";
import test from "node:test";

import {
  identityMatrix,
  matrixToColumnMajorLiteral,
  resolveRelativeMatrices,
  resolveRelativeMatrix,
  transformLength,
  transformNormal,
  transformPoint,
  transformVector,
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

function adapter(
  placements: Record<
    string,
    { parent?: string; matrix?: Matrix4; appearance?: string }
  >,
): SpatialGraphAdapter {
  return {
    getAppearanceForSpace: (spaceId) =>
      placements[spaceId]?.appearance ??
      (placements[spaceId]?.parent || placements[spaceId]?.matrix
        ? `${spaceId}:appearance`
        : null),
    getParentSpaceForAppearance: (appearanceId) =>
      placements[appearanceId.replace(/:appearance$/u, "")]?.parent ?? null,
    getTransformationMatrixForAppearance: (appearanceId) =>
      matrixToColumnMajorLiteral(
        placements[appearanceId.replace(/:appearance$/u, "")]?.matrix ??
          identityMatrix(),
      ),
    getAllSpaces: () => Object.keys(placements),
    getChildrenOfSpace: () => [],
    getType: () => null,
  };
}

test("resolves identity and direct relative matrices", () => {
  const graph = adapter({
    root: {},
    source: { parent: "root", matrix: translation(2, 3, 4) },
  });
  assert.deepEqual(
    resolveRelativeMatrix("root", "root", graph),
    identityMatrix(),
  );
  assert.deepEqual(
    resolveRelativeMatrix("source", "root", graph),
    translation(2, 3, 4),
  );
});

test("resolves nested, rotated, and scaled relative matrices", () => {
  const rotationAndScale: Matrix4 = [
    0, 2, 0, 0, -3, 0, 0, 0, 0, 0, 4, 0, 0, 0, 0, 1,
  ];
  const graph = adapter({
    root: {},
    parent: { parent: "root", matrix: translation(10, 0, 0) },
    source: { parent: "parent", matrix: rotationAndScale },
  });
  const matrix = resolveRelativeMatrix("source", "root", graph);
  assert.deepEqual(transformPoint(matrix, [1, 0, 0]), { x: 10, y: 2, z: 0 });
  assert.deepEqual(transformVector(matrix, [0, 1, 0]), { x: -3, y: 0, z: 0 });
  assert.deepEqual(transformNormal(matrix, [0, 1, 0]), {
    x: -1 / 3,
    y: 0,
    z: 0,
  });
  assert.equal(transformLength(matrix, 2, [0, 1, 0]), 6);
});

test("rejects disconnected spaces and invalid matrices", () => {
  const disconnected = adapter({ left: {}, right: {} });
  assert.throws(
    () => resolveRelativeMatrix("left", "right", disconnected),
    /disconnected/u,
  );

  const singular: Matrix4 = [0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const graph = adapter({
    root: {},
    source: { parent: "root", matrix: singular },
  });
  assert.throws(
    () => resolveRelativeMatrix("source", "root", graph),
    /invertible/u,
  );
});

test("resolves a matrix batch with isolated source errors", () => {
  const graph = adapter({
    root: {},
    first: { parent: "root", matrix: translation(1, 2, 3) },
    second: { parent: "root", matrix: translation(4, 5, 6) },
    disconnected: {},
  });
  const batch = resolveRelativeMatrices(
    ["first", "second", "missing", "disconnected", "first"],
    "root",
    graph,
  );

  assert.deepEqual(
    batch.matrices.get("first"),
    resolveRelativeMatrix("first", "root", graph),
  );
  assert.deepEqual(
    batch.matrices.get("second"),
    resolveRelativeMatrix("second", "root", graph),
  );
  assert.equal(batch.matrices.size, 2);
  assert.match(batch.errors.get("missing")?.message ?? "", /unknown/u);
  assert.match(
    batch.errors.get("disconnected")?.message ?? "",
    /disconnected/u,
  );
});
