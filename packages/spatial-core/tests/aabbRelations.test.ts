import assert from "node:assert/strict";
import test from "node:test";

import {
  aabbsDisconnected,
  aabbsIntersect,
  aabbsOverlap,
  aabbsTouch,
  type Aabb3,
} from "../src/index.js";

const box = (
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): Aabb3 => ({ min: [minX, minY, minZ], max: [maxX, maxY, maxZ] });

const room = box(0, 0, 0, 10, 10, 10);

test("a zero-thickness plane cutting through a volume intersects it", () => {
  // A section plane at x = 5, spanning the room in Y and Z.
  const section = box(5, -1, -1, 5, 11, 11);
  assert.equal(aabbsIntersect(section, room), true);
  // Its interior meets the room's interior, so this is not mere contact.
  assert.equal(aabbsTouch(section, room), false);
  // The shared region is a rectangle, not a volume.
  assert.equal(aabbsOverlap(section, room), false);
  assert.equal(aabbsDisconnected(section, room), false);
});

test("a zero-thickness plane lying on a face touches without intersecting the interior", () => {
  const flush = box(0, -1, -1, 0, 11, 11);
  assert.equal(aabbsIntersect(flush, room), true);
  assert.equal(aabbsTouch(flush, room), true);
  assert.equal(aabbsOverlap(flush, room), false);
});

test("a floor plan lying inside a storey intersects it rather than touching it", () => {
  // A horizontal area space partway up the storey, overhanging it in plan.
  const plan = box(-2, -2, 4, 12, 12, 4);
  assert.equal(aabbsIntersect(plan, room), true);
  assert.equal(aabbsTouch(plan, room), false);
});

test("boxes sharing a wall touch but do not overlap", () => {
  const neighbour = box(10, 0, 0, 20, 10, 10);
  assert.equal(aabbsIntersect(neighbour, room), true);
  assert.equal(aabbsTouch(neighbour, room), true);
  assert.equal(aabbsOverlap(neighbour, room), false);
  assert.equal(aabbsDisconnected(neighbour, room), false);
});

test("boxes sharing volume overlap and do not touch", () => {
  const overlapping = box(5, 5, 5, 15, 15, 15);
  assert.equal(aabbsIntersect(overlapping, room), true);
  assert.equal(aabbsTouch(overlapping, room), false);
  assert.equal(aabbsOverlap(overlapping, room), true);
});

test("a contained box intersects but does not overlap its container", () => {
  const inner = box(2, 2, 2, 4, 4, 4);
  assert.equal(aabbsIntersect(inner, room), true);
  assert.equal(aabbsTouch(inner, room), false);
  // overlaps deliberately excludes containment: one does not partially
  // overlap the other, it is inside it.
  assert.equal(aabbsOverlap(inner, room), false);
});

test("separated boxes are disconnected and share no relation", () => {
  const far = box(20, 20, 20, 30, 30, 30);
  assert.equal(aabbsDisconnected(far, room), true);
  assert.equal(aabbsIntersect(far, room), false);
  assert.equal(aabbsTouch(far, room), false);
  assert.equal(aabbsOverlap(far, room), false);
});

test("an elevation standing off the building intersects nothing", () => {
  // Mirrors Domhof-Ansicht: a plane just outside the envelope in Y.
  const elevation = box(-2, -1, -2, 12, -1, 12);
  assert.equal(aabbsIntersect(elevation, room), false);
  assert.equal(aabbsDisconnected(elevation, room), true);
});
