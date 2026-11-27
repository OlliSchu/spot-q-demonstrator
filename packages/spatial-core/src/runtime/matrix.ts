import type { Aabb3, Matrix4, Vec3, Vec3Tuple } from "../types.js";

export const SPATIAL_EPSILON = 1e-6;

function toVec3Tuple(point: Vec3 | Vec3Tuple): Vec3Tuple {
  return Array.isArray(point) ? point : [point.x, point.y, point.z];
}

function axisGap(
  leftMin: number,
  leftMax: number,
  rightMin: number,
  rightMax: number,
  epsilon: number,
): number {
  if (leftMax < rightMin - epsilon) {
    return rightMin - leftMax;
  }

  if (rightMax < leftMin - epsilon) {
    return leftMin - rightMax;
  }

  return 0;
}

function axisOverlap(
  leftMin: number,
  leftMax: number,
  rightMin: number,
  rightMax: number,
): number {
  return Math.min(leftMax, rightMax) - Math.max(leftMin, rightMin);
}

function aabbsContactOrOverlap(
  left: Aabb3,
  right: Aabb3,
  epsilon: number,
): boolean {
  return (
    left.max[0] >= right.min[0] - epsilon &&
    right.max[0] >= left.min[0] - epsilon &&
    left.max[1] >= right.min[1] - epsilon &&
    right.max[1] >= left.min[1] - epsilon &&
    left.max[2] >= right.min[2] - epsilon &&
    right.max[2] >= left.min[2] - epsilon
  );
}

export function identityMatrix(): Matrix4 {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
}

export function parseColumnMajorMatrixLiteral(literal: string): Matrix4 {
  const trimmed = literal.trim();
  const inner =
    trimmed.startsWith("[") && trimmed.endsWith("]")
      ? trimmed.slice(1, -1)
      : trimmed;
  const values = inner
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => Number(part));

  if (values.length !== 16 || values.some((value) => !Number.isFinite(value))) {
    throw new Error(
      `Expected 16 numeric values in column-major matrix literal, received: ${literal}`,
    );
  }

  return values as Matrix4;
}

export function assertAffineMatrix(matrix: Matrix4): void {
  if (matrix.some((value) => !Number.isFinite(value))) {
    throw new Error("Expected a matrix with 16 finite values");
  }
  if (
    Math.abs(matrix[3]) > SPATIAL_EPSILON ||
    Math.abs(matrix[7]) > SPATIAL_EPSILON ||
    Math.abs(matrix[11]) > SPATIAL_EPSILON ||
    Math.abs(matrix[15] - 1) > SPATIAL_EPSILON
  ) {
    throw new Error("Expected an affine column-major transformation matrix");
  }
}

export function invertAffineMatrix(matrix: Matrix4): Matrix4 {
  assertAffineMatrix(matrix);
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
  const maximumLinearValue = Math.max(
    Math.abs(a00),
    Math.abs(a01),
    Math.abs(a02),
    Math.abs(a10),
    Math.abs(a11),
    Math.abs(a12),
    Math.abs(a20),
    Math.abs(a21),
    Math.abs(a22),
  );
  const determinantTolerance = Number.EPSILON * maximumLinearValue ** 3 * 16;
  if (
    !Number.isFinite(determinant) ||
    maximumLinearValue === 0 ||
    Math.abs(determinant) <= determinantTolerance
  ) {
    throw new Error("Expected an invertible affine transformation matrix");
  }

  const inverseDeterminant = 1 / determinant;
  const b00 = (a11 * a22 - a12 * a21) * inverseDeterminant;
  const b01 = (a02 * a21 - a01 * a22) * inverseDeterminant;
  const b02 = (a01 * a12 - a02 * a11) * inverseDeterminant;
  const b10 = (a12 * a20 - a10 * a22) * inverseDeterminant;
  const b11 = (a00 * a22 - a02 * a20) * inverseDeterminant;
  const b12 = (a02 * a10 - a00 * a12) * inverseDeterminant;
  const b20 = (a10 * a21 - a11 * a20) * inverseDeterminant;
  const b21 = (a01 * a20 - a00 * a21) * inverseDeterminant;
  const b22 = (a00 * a11 - a01 * a10) * inverseDeterminant;
  const tx = matrix[12];
  const ty = matrix[13];
  const tz = matrix[14];

  return [
    b00,
    b10,
    b20,
    0,
    b01,
    b11,
    b21,
    0,
    b02,
    b12,
    b22,
    0,
    -(b00 * tx + b01 * ty + b02 * tz),
    -(b10 * tx + b11 * ty + b12 * tz),
    -(b20 * tx + b21 * ty + b22 * tz),
    1,
  ];
}

export function matrixToColumnMajorLiteral(matrix: Matrix4): string {
  return `[${matrix.join(",")}]`;
}

export function parseBoundingBoxLiteral(literal: string): Aabb3 {
  const trimmed = literal.trim();
  const inner =
    trimmed.startsWith("[") && trimmed.endsWith("]")
      ? trimmed.slice(1, -1)
      : trimmed;
  const values = inner
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => Number.parseFloat(part));

  if (values.length !== 6 || values.some((value) => Number.isNaN(value))) {
    throw new Error(
      `Expected 6 numeric values in bounding box literal, received: ${literal}`,
    );
  }

  return {
    min: [values[0], values[1], values[2]],
    max: [values[3], values[4], values[5]],
  };
}

export function multiplyMatrices(left: Matrix4, right: Matrix4): Matrix4 {
  const result = new Array<number>(16).fill(0);

  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      let sum = 0;
      for (let index = 0; index < 4; index += 1) {
        sum += left[index * 4 + row] * right[column * 4 + index];
      }
      result[column * 4 + row] = sum;
    }
  }

  return result as Matrix4;
}

export function composeTransformationChain(chain: Matrix4[]): Matrix4 {
  return chain.reduce<Matrix4>(
    (accumulator, matrix) => multiplyMatrices(accumulator, matrix),
    identityMatrix(),
  );
}

export function extractTranslation(matrix: Matrix4): Vec3 {
  return {
    x: matrix[12],
    y: matrix[13],
    z: matrix[14],
  };
}

export function transformPoint(matrix: Matrix4, point: Vec3 | Vec3Tuple): Vec3 {
  assertAffineMatrix(matrix);
  const x = Array.isArray(point) ? point[0] : point.x;
  const y = Array.isArray(point) ? point[1] : point.y;
  const z = Array.isArray(point) ? point[2] : point.z;

  return {
    x: matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12],
    y: matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13],
    z: matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14],
  };
}

function requireNonZeroVector(vector: Vec3, operation: string): Vec3 {
  const length = Math.hypot(vector.x, vector.y, vector.z);
  if (!Number.isFinite(length) || length === 0) {
    throw new Error(`${operation} produced a zero-length vector`);
  }
  return vector;
}

export function normalizeVector(vector: Vec3 | Vec3Tuple): Vec3 {
  const [x, y, z] = toVec3Tuple(vector);
  const result = requireNonZeroVector({ x, y, z }, "Vector normalization");
  const length = Math.hypot(result.x, result.y, result.z);
  const normalized = [result.x / length, result.y / length, result.z / length];
  return {
    x: Object.is(normalized[0], -0) ? 0 : normalized[0],
    y: Object.is(normalized[1], -0) ? 0 : normalized[1],
    z: Object.is(normalized[2], -0) ? 0 : normalized[2],
  };
}

export function transformVector(
  matrix: Matrix4,
  vector: Vec3 | Vec3Tuple,
): Vec3 {
  assertAffineMatrix(matrix);
  const [x, y, z] = toVec3Tuple(vector);
  return requireNonZeroVector(
    {
      x: matrix[0] * x + matrix[4] * y + matrix[8] * z,
      y: matrix[1] * x + matrix[5] * y + matrix[9] * z,
      z: matrix[2] * x + matrix[6] * y + matrix[10] * z,
    },
    "Vector transformation",
  );
}

export function transformNormal(
  matrix: Matrix4,
  normal: Vec3 | Vec3Tuple,
): Vec3 {
  const inverse = invertAffineMatrix(matrix);
  const [x, y, z] = toVec3Tuple(normal);
  return requireNonZeroVector(
    {
      x: inverse[0] * x + inverse[1] * y + inverse[2] * z,
      y: inverse[4] * x + inverse[5] * y + inverse[6] * z,
      z: inverse[8] * x + inverse[9] * y + inverse[10] * z,
    },
    "Normal transformation",
  );
}

export function transformLength(
  matrix: Matrix4,
  length: number,
  direction: Vec3 | Vec3Tuple,
): number {
  if (!Number.isFinite(length) || length < 0) {
    throw new Error("Expected a finite, non-negative length");
  }
  const unitDirection = normalizeVector(direction);
  const transformedDirection = transformVector(matrix, unitDirection);
  return (
    length *
    Math.hypot(
      transformedDirection.x,
      transformedDirection.y,
      transformedDirection.z,
    )
  );
}

export function transformAabb(matrix: Matrix4, aabb: Aabb3): Aabb3 {
  const corners: Vec3[] = [
    transformPoint(matrix, [aabb.min[0], aabb.min[1], aabb.min[2]]),
    transformPoint(matrix, [aabb.min[0], aabb.min[1], aabb.max[2]]),
    transformPoint(matrix, [aabb.min[0], aabb.max[1], aabb.min[2]]),
    transformPoint(matrix, [aabb.min[0], aabb.max[1], aabb.max[2]]),
    transformPoint(matrix, [aabb.max[0], aabb.min[1], aabb.min[2]]),
    transformPoint(matrix, [aabb.max[0], aabb.min[1], aabb.max[2]]),
    transformPoint(matrix, [aabb.max[0], aabb.max[1], aabb.min[2]]),
    transformPoint(matrix, [aabb.max[0], aabb.max[1], aabb.max[2]]),
  ];

  return {
    min: [
      Math.min(...corners.map((corner) => corner.x)),
      Math.min(...corners.map((corner) => corner.y)),
      Math.min(...corners.map((corner) => corner.z)),
    ],
    max: [
      Math.max(...corners.map((corner) => corner.x)),
      Math.max(...corners.map((corner) => corner.y)),
      Math.max(...corners.map((corner) => corner.z)),
    ],
  };
}

export function distanceBetweenPoints(left: Vec3, right: Vec3): number {
  const dx = left.x - right.x;
  const dy = left.y - right.y;
  const dz = left.z - right.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

export function distanceBetweenPointsHorizontally(
  left: Vec3,
  right: Vec3,
): number {
  const dx = left.x - right.x;
  const dy = left.y - right.y;
  return Math.sqrt(dx * dx + dy * dy);
}

export function distanceBetweenPointsVertically(
  left: Vec3,
  right: Vec3,
): number {
  return Math.abs(left.z - right.z);
}

export function pointInsideAabb(
  point: Vec3 | Vec3Tuple,
  aabb: Aabb3,
  epsilon = SPATIAL_EPSILON,
): boolean {
  const [x, y, z] = toVec3Tuple(point);
  return (
    x >= aabb.min[0] - epsilon &&
    x <= aabb.max[0] + epsilon &&
    y >= aabb.min[1] - epsilon &&
    y <= aabb.max[1] + epsilon &&
    z >= aabb.min[2] - epsilon &&
    z <= aabb.max[2] + epsilon
  );
}

export function distanceFromPointToAabb(
  point: Vec3 | Vec3Tuple,
  aabb: Aabb3,
  epsilon = SPATIAL_EPSILON,
): number {
  const [x, y, z] = toVec3Tuple(point);
  const dx = axisGap(x, x, aabb.min[0], aabb.max[0], epsilon);
  const dy = axisGap(y, y, aabb.min[1], aabb.max[1], epsilon);
  const dz = axisGap(z, z, aabb.min[2], aabb.max[2], epsilon);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

export function distanceFromPointToAabbHorizontally(
  point: Vec3 | Vec3Tuple,
  aabb: Aabb3,
  epsilon = SPATIAL_EPSILON,
): number {
  const [x, y] = toVec3Tuple(point);
  const dx = axisGap(x, x, aabb.min[0], aabb.max[0], epsilon);
  const dy = axisGap(y, y, aabb.min[1], aabb.max[1], epsilon);
  return Math.sqrt(dx * dx + dy * dy);
}

export function distanceFromPointToAabbVertically(
  point: Vec3 | Vec3Tuple,
  aabb: Aabb3,
  epsilon = SPATIAL_EPSILON,
): number {
  const [, , z] = toVec3Tuple(point);
  return axisGap(z, z, aabb.min[2], aabb.max[2], epsilon);
}

export function distanceBetweenAabbs(
  left: Aabb3,
  right: Aabb3,
  epsilon = SPATIAL_EPSILON,
): number {
  const dx = axisGap(
    left.min[0],
    left.max[0],
    right.min[0],
    right.max[0],
    epsilon,
  );
  const dy = axisGap(
    left.min[1],
    left.max[1],
    right.min[1],
    right.max[1],
    epsilon,
  );
  const dz = axisGap(
    left.min[2],
    left.max[2],
    right.min[2],
    right.max[2],
    epsilon,
  );
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

export function distanceBetweenAabbsHorizontally(
  left: Aabb3,
  right: Aabb3,
  epsilon = SPATIAL_EPSILON,
): number {
  const dx = axisGap(
    left.min[0],
    left.max[0],
    right.min[0],
    right.max[0],
    epsilon,
  );
  const dy = axisGap(
    left.min[1],
    left.max[1],
    right.min[1],
    right.max[1],
    epsilon,
  );
  return Math.sqrt(dx * dx + dy * dy);
}

export function distanceBetweenAabbsVertically(
  left: Aabb3,
  right: Aabb3,
  epsilon = SPATIAL_EPSILON,
): number {
  return axisGap(left.min[2], left.max[2], right.min[2], right.max[2], epsilon);
}

export function aabbsEqual(
  left: Aabb3,
  right: Aabb3,
  epsilon = SPATIAL_EPSILON,
): boolean {
  return (
    Math.abs(left.min[0] - right.min[0]) <= epsilon &&
    Math.abs(left.min[1] - right.min[1]) <= epsilon &&
    Math.abs(left.min[2] - right.min[2]) <= epsilon &&
    Math.abs(left.max[0] - right.max[0]) <= epsilon &&
    Math.abs(left.max[1] - right.max[1]) <= epsilon &&
    Math.abs(left.max[2] - right.max[2]) <= epsilon
  );
}

export function aabbContains(
  outer: Aabb3,
  inner: Aabb3,
  epsilon = SPATIAL_EPSILON,
): boolean {
  return (
    inner.min[0] >= outer.min[0] - epsilon &&
    inner.max[0] <= outer.max[0] + epsilon &&
    inner.min[1] >= outer.min[1] - epsilon &&
    inner.max[1] <= outer.max[1] + epsilon &&
    inner.min[2] >= outer.min[2] - epsilon &&
    inner.max[2] <= outer.max[2] + epsilon
  );
}

/**
 * Whether the two boxes share any point at all, whatever the dimensionality
 * of the result.
 *
 * A plan sheet is a zero-thickness area space. Requiring positive overlap on
 * every axis would say a section plane cutting straight through a room does
 * not intersect it, which is false: their intersection is a rectangle, not a
 * volume, but it is not empty. A degenerate axis therefore counts as long as
 * it falls inside the other box's range on that axis.
 *
 * Use `aabbsOverlap` when what is wanted is specifically shared *volume*.
 */
export function aabbsIntersect(
  left: Aabb3,
  right: Aabb3,
  epsilon = SPATIAL_EPSILON,
): boolean {
  return aabbsContactOrOverlap(left, right, epsilon);
}

export function aabbsDisconnected(
  left: Aabb3,
  right: Aabb3,
  epsilon = SPATIAL_EPSILON,
): boolean {
  return !aabbsContactOrOverlap(left, right, epsilon);
}

/**
 * Boundary-only contact: the boxes meet, but their interiors do not.
 *
 * Two rooms sharing a wall touch. A section plane passing through the middle
 * of a room does not — it intersects it. The two are told apart by whether
 * every axis that *can* overlap does so with room to spare: an axis where
 * one box is degenerate is shared boundary by definition, so it only counts
 * as contact when the degenerate value sits strictly inside the other range.
 */
export function aabbsTouch(
  left: Aabb3,
  right: Aabb3,
  epsilon = SPATIAL_EPSILON,
): boolean {
  if (!aabbsContactOrOverlap(left, right, epsilon)) {
    return false;
  }

  // Interiors meet only where every axis overlaps by more than epsilon, or
  // is degenerate and strictly interior to the other box on that axis.
  for (const axis of [0, 1, 2] as const) {
    const leftMin = left.min[axis];
    const leftMax = left.max[axis];
    const rightMin = right.min[axis];
    const rightMax = right.max[axis];
    const overlap = axisOverlap(leftMin, leftMax, rightMin, rightMax);
    if (overlap > epsilon) {
      continue;
    }
    const leftDegenerate = leftMax - leftMin <= epsilon;
    const rightDegenerate = rightMax - rightMin <= epsilon;
    // A degenerate axis strictly inside the other range still leaves the
    // interiors meeting; flush against a face is genuine boundary contact.
    if (
      leftDegenerate &&
      leftMin > rightMin + epsilon &&
      leftMax < rightMax - epsilon
    ) {
      continue;
    }
    if (
      rightDegenerate &&
      rightMin > leftMin + epsilon &&
      rightMax < leftMax - epsilon
    ) {
      continue;
    }
    return true;
  }

  return false;
}

export function aabbsOverlap(
  left: Aabb3,
  right: Aabb3,
  epsilon = SPATIAL_EPSILON,
): boolean {
  const overlaps = [
    axisOverlap(left.min[0], left.max[0], right.min[0], right.max[0]),
    axisOverlap(left.min[1], left.max[1], right.min[1], right.max[1]),
    axisOverlap(left.min[2], left.max[2], right.min[2], right.max[2]),
  ];

  return (
    overlaps.every((overlap) => overlap > epsilon) &&
    !aabbContains(left, right, epsilon) &&
    !aabbContains(right, left, epsilon)
  );
}
