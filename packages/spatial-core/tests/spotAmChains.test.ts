import assert from "node:assert/strict";
import test from "node:test";

import { DataFactory } from "rdf-data-factory";

import {
  buildSpatialView,
  normalizeScene,
  type QuadStore,
  type RdfQuad,
  type RdfTerm,
  type SpatialScene,
} from "../src/index.js";

const factory = new DataFactory();
const EX = "http://example.org/";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const SPOT = "https://w3id.org/spot#";
const AM = "https://w3id.org/spot/am#";
const RELOC = "https://w3id.org/reloc#";
const SG = "https://w3id.org/spot/sg#";

class Store implements QuadStore {
  constructor(readonly quads: RdfQuad[]) {}
  get size(): number {
    return this.quads.length;
  }
  getQuads(
    subject: RdfTerm | null,
    predicate: RdfTerm | null,
    object: RdfTerm | null,
    graph: RdfTerm | null,
  ): RdfQuad[] {
    return this.quads.filter(
      (quad) =>
        (!subject || quad.subject.equals(subject)) &&
        (!predicate || quad.predicate.equals(predicate)) &&
        (!object || quad.object.equals(object)) &&
        (!graph || quad.graph.equals(graph)),
    );
  }
}

const node = (value: string) => factory.namedNode(value);
const statements: RdfQuad[] = [];
function say(subject: string, predicate: string, object: string): void {
  statements.push(
    factory.quad(node(subject), node(predicate), node(object)) as RdfQuad,
  );
}
function sayLiteral(
  subject: string,
  predicate: string,
  value: string,
  datatype: string,
): void {
  statements.push(
    factory.quad(
      node(subject),
      node(predicate),
      factory.literal(value, factory.namedNode(datatype)),
    ) as RdfQuad,
  );
}

/** A space placed in the bridge by boundary point mappings. */
function amSpace(
  name: string,
  type: string,
  points: Array<{
    axis: "X" | "Y" | "Z";
    kind: "MinBoundaryPoint" | "MaxBoundaryPoint" | "BoundaryPoint";
    relation: string;
    target: string;
  }>,
  axisMappings: Array<{
    axis: "X" | "Y" | "Z";
    target: "X" | "Y" | "Z";
    antiparallel?: boolean;
  }> = [],
  parent = "Bridge",
): void {
  const space = `${EX}${name}`;
  const appearance = `${EX}${name}_in_${parent}`;
  say(space, RDF_TYPE, `${SPOT}${type}`);
  say(space, `${SPOT}hasAppearance`, appearance);
  say(appearance, RDF_TYPE, `${SPOT}AssetAppearance`);
  say(appearance, `${SPOT}appearsIn`, `${EX}${parent}`);
  for (const mapping of axisMappings) {
    const id = `${EX}${name}_AM_${mapping.axis}`;
    say(appearance, `${AM}hasAxisMapping`, id);
    say(id, `${AM}hasSourceAxis`, `${EX}${name}_Axis_${mapping.axis}`);
    say(id, `${AM}hasTargetAxis`, `${EX}${parent}_Axis_${mapping.target}`);
    say(
      id,
      `${AM}hasAxisRelationType`,
      `${AM}${mapping.antiparallel ? "Antiparallel" : "Codirectional"}`,
    );
  }
  points.forEach((point, index) => {
    const axis = `${EX}${name}_Axis_${point.axis}`;
    const pointId = `${EX}${name}_P${index}`;
    const mapping = `${EX}${name}_BPM${index}`;
    say(space, `${SPOT}has${point.axis}Axis`, axis);
    say(axis, `${AM}hasBoundaryPoint`, pointId);
    say(pointId, RDF_TYPE, `${AM}${point.kind}`);
    say(appearance, `${AM}hasBoundaryPointMapping`, mapping);
    say(mapping, `${AM}hasSourcePoint`, pointId);
    say(mapping, `${RELOC}${point.relation}`, `${EX}${point.target}`);
  });
}

/**
 * A 90 m bridge (X to the rear) with three spans chained by `meet` from its
 * front to its rear, a section meeting the rear of span 1 with a plain point,
 * a detail in the rear third, and a horizontal section whose height relation
 * names a transverse position instead.
 */
function bridgeScene(): SpatialScene {
  statements.length = 0;
  say(`${EX}Bridge`, RDF_TYPE, `${SPOT}AssetSpace`);
  sayLiteral(
    `${EX}Bridge`,
    `${SG}hasBoundingBox`,
    "[0,0,0,90,10,20]",
    `${SG}boundingBoxArray`,
  );
  for (const [axis, direction] of [
    ["X", "Rear"],
    ["Y", "Left"],
    ["Z", "Top"],
  ] as const) {
    say(`${EX}Bridge`, `${SPOT}has${axis}Axis`, `${EX}Bridge_Axis_${axis}`);
    say(
      `${EX}Bridge_Axis_${axis}`,
      `${SPOT}hasDirection`,
      `${SPOT}${direction}`,
    );
  }
  const span = (index: number) => `Span_${index}`;
  for (const index of [1, 2, 3]) {
    amSpace(
      span(index),
      "VolumeSpace",
      [
        {
          axis: "X",
          kind: "MinBoundaryPoint",
          relation: index === 1 ? "meetFront" : "meetRear",
          target: index === 1 ? "Bridge" : span(index - 1),
        },
        {
          axis: "X",
          kind: "MaxBoundaryPoint",
          relation: index === 3 ? "meetRear" : "meetFront",
          target: index === 3 ? "Bridge" : span(index + 1),
        },
      ],
      [{ axis: "X", target: "X" }],
    );
  }
  amSpace(
    "Section",
    "AreaSpace",
    [
      {
        axis: "Z",
        kind: "BoundaryPoint",
        relation: "meetRear",
        target: "Span_1",
      },
    ],
    [{ axis: "Z", target: "X" }],
  );
  amSpace(
    "Detail",
    "VerticalAreaSpace",
    [
      {
        axis: "Z",
        kind: "BoundaryPoint",
        relation: "containedInRear",
        target: "Bridge",
      },
    ],
    [{ axis: "Z", target: "X" }],
  );
  amSpace(
    "Plan",
    "AreaSpace",
    [
      {
        axis: "Z",
        kind: "BoundaryPoint",
        relation: "containedInTransversalCenter",
        target: "Bridge",
      },
    ],
    [{ axis: "Z", target: "Z", antiparallel: true }],
  );
  return normalizeScene(new Store([...statements]));
}

function range(
  scene: SpatialScene,
  name: string,
  axis: 0 | 1 | 2,
): [number, number] {
  const placementId = scene.entityPlacementIds.get(`${EX}${name}`);
  const aabb = placementId
    ? scene.placements.get(placementId)?.worldAabb
    : undefined;
  assert.ok(aabb, `${name} has no placement`);
  return [Number(aabb.min[axis].toFixed(3)), Number(aabb.max[axis].toFixed(3))];
}

test("chained spans split the bridge evenly", () => {
  const scene = bridgeScene();
  assert.deepEqual(range(scene, "Span_1", 0), [0, 30]);
  assert.deepEqual(range(scene, "Span_2", 0), [30, 60]);
  assert.deepEqual(range(scene, "Span_3", 0), [60, 90]);
  // Axes without relations keep the bridge's extent.
  assert.deepEqual(range(scene, "Span_2", 2), [0, 20]);
});

test("a plain boundary point keeps a section flat", () => {
  const scene = bridgeScene();
  assert.deepEqual(range(scene, "Section", 0), [30, 30]);
  // The middle of the rear third, not a slab filling it.
  assert.deepEqual(range(scene, "Detail", 0), [75, 75]);
});

test("a relation contradicting its axis mapping is dropped", () => {
  const scene = bridgeScene();
  // The plan's point lies on the bridge's Z; its relation names Y. The plan
  // stays horizontal, at the middle of the bridge's height.
  assert.deepEqual(range(scene, "Plan", 2), [10, 10]);
  assert.deepEqual(range(scene, "Plan", 1), [0, 10]);
});

test("a space laid out on a sheet keeps its own size in the building", () => {
  bridgeScene();
  // A 1000 x 1000 px sheet. Its IRI sorts after the bridge's, so its
  // placements are derived last: before, the region there sized the
  // detail in the bridge as well.
  const sheet = `${EX}Sheet`;
  say(sheet, RDF_TYPE, `${SPOT}DocumentSpace`);
  sayLiteral(
    sheet,
    `${SG}hasBoundingBox`,
    "[0,-1000,0,1000,0,0]",
    `${SG}boundingBoxArray`,
  );
  for (const [axis, direction] of [
    ["X", "Right"],
    ["Y", "Bottom"],
    ["Z", "Front"],
  ] as const) {
    say(sheet, `${SPOT}has${axis}Axis`, `${sheet}_Axis_${axis}`);
    say(`${sheet}_Axis_${axis}`, `${SPOT}hasDirection`, `${SPOT}${direction}`);
  }
  // The detail is in the rear third of the bridge, flat across X, and in
  // the right third of the sheet.
  const detail = `${EX}Detail`;
  const onSheet = `${EX}Detail_in_Sheet`;
  say(detail, `${SPOT}hasAppearance`, onSheet);
  say(onSheet, RDF_TYPE, `${SPOT}DocumentAppearance`);
  say(onSheet, `${SPOT}appearsIn`, sheet);
  say(onSheet, `${AM}hasAxisMapping`, `${onSheet}_AM_X`);
  say(`${onSheet}_AM_X`, `${AM}hasSourceAxis`, `${detail}_Axis_X`);
  say(`${onSheet}_AM_X`, `${AM}hasTargetAxis`, `${sheet}_Axis_X`);
  say(`${onSheet}_AM_X`, `${AM}hasAxisRelationType`, `${AM}Codirectional`);
  for (const kind of ["Min", "Max"] as const) {
    const point = `${detail}_X_${kind}`;
    const mapping = `${onSheet}_BPM_X_${kind}`;
    say(detail, `${SPOT}hasXAxis`, `${detail}_Axis_X`);
    say(`${detail}_Axis_X`, `${AM}hasBoundaryPoint`, point);
    say(point, RDF_TYPE, `${AM}${kind}BoundaryPoint`);
    say(onSheet, `${AM}hasBoundaryPointMapping`, mapping);
    say(mapping, `${AM}hasSourcePoint`, point);
    say(mapping, `${RELOC}containedInRight`, sheet);
  }
  const scene = normalizeScene(new Store([...statements]));

  // In the bridge: the middle of the rear third, the bridge's height.
  assert.deepEqual(range(scene, "Detail", 0), [75, 75]);
  assert.deepEqual(range(scene, "Detail", 2), [0, 20]);
  // On the sheet: the right third.
  const occurrence = buildSpatialView(scene, sheet).occurrences.find(
    (item) => item.entityId === detail,
  );
  assert.ok(occurrence?.worldAabb, "the detail has no occurrence on the sheet");
  assert.deepEqual(
    [occurrence.worldAabb.min[0], occurrence.worldAabb.max[0]].map((value) =>
      Number(value.toFixed(3)),
    ),
    [666.667, 1000],
  );
});

test("a containedIn without an area places a space anywhere in its target", () => {
  bridgeScene();
  // A room in the rear third and the left third of the bridge.
  const box = (relation: string, axis: "X" | "Y") =>
    (["MinBoundaryPoint", "MaxBoundaryPoint"] as const).map((kind) => ({
      axis,
      kind,
      relation,
      target: "Bridge",
    }));
  amSpace(
    "Room",
    "VolumeSpace",
    [...box("containedInRear", "X"), ...box("containedInLeft", "Y")],
    [{ axis: "X", target: "X" }],
  );
  // A damage known only to be in the room. Its X axis is mapped onto the
  // room's; its Y axis has no mapping and is taken to coincide.
  amSpace(
    "Damage",
    "VolumeSpace",
    (["X", "Y"] as const).flatMap((axis) =>
      (["MinBoundaryPoint", "MaxBoundaryPoint"] as const).map((kind) => ({
        axis,
        kind,
        relation: "containedIn",
        target: "Room",
      })),
    ),
    [{ axis: "X", target: "X" }],
    "Room",
  );
  // The section of a crack: a plain point, carried onto the bridge's X.
  amSpace(
    "Crack",
    "AreaSpace",
    [
      {
        axis: "Z",
        kind: "BoundaryPoint",
        relation: "containedIn",
        target: "Span_3",
      },
    ],
    [{ axis: "Z", target: "X" }],
  );
  const scene = normalizeScene(new Store([...statements]));

  assert.deepEqual(range(scene, "Damage", 0), [60, 90]);
  assert.deepEqual(range(scene, "Damage", 1), [6.667, 10]);
  // The middle of span 3, flat across X.
  assert.deepEqual(range(scene, "Crack", 0), [75, 75]);
});
