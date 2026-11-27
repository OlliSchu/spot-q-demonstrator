import assert from "node:assert/strict";
import test from "node:test";

import { DataFactory } from "rdf-data-factory";

import {
  buildSpatialView,
  identityMatrix,
  normalizeScene,
  type Matrix4,
  type QuadStore,
  type RdfQuad,
  type RdfTerm,
  type SpatialScene,
} from "../src/index.js";

const factory = new DataFactory();

function translation(x: number, y: number, z: number): Matrix4 {
  const matrix = identityMatrix();
  matrix[12] = x;
  matrix[13] = y;
  matrix[14] = z;
  return matrix;
}

function scene(): SpatialScene {
  return {
    entities: new Map([
      ["asset", { id: "asset", types: ["AssetSpace"] }],
      ["document", { id: "document", types: ["DocumentSpace"] }],
      [
        "item",
        {
          id: "item",
          types: ["EntitySpace", "VolumeSpace"],
          localAabb: { min: [-1, -1, -1], max: [1, 1, 1] },
        },
      ],
      ["nested", { id: "nested", types: ["PointSpace"] }],
    ]),
    placements: new Map([
      [
        "item-in-asset",
        {
          id: "item-in-asset",
          entityId: "item",
          parentEntityId: "asset",
          localMatrix: translation(1, 0, 0),
        },
      ],
      [
        "item-again-in-asset",
        {
          id: "item-again-in-asset",
          entityId: "item",
          parentEntityId: "asset",
          localMatrix: translation(3, 0, 0),
        },
      ],
      [
        "item-in-document",
        {
          id: "item-in-document",
          entityId: "item",
          parentEntityId: "document",
          localMatrix: translation(100, 20, 0),
        },
      ],
      [
        "nested-in-item",
        {
          id: "nested-in-item",
          entityId: "nested",
          parentEntityId: "item",
          localMatrix: translation(0, 2, 0),
        },
      ],
    ]),
    entityPlacementIds: new Map(),
    entityPlacementIdsByEntityId: new Map(),
    childrenByEntityId: new Map(),
    rootEntityIds: ["asset", "document"],
    version: 1,
  };
}

test("builds separate deterministic occurrences for every appearance path", () => {
  const spatialScene = scene();
  const asset = buildSpatialView(spatialScene, "asset");
  const document = buildSpatialView(spatialScene, "document");

  assert.equal(asset.occurrences.length, 4);
  assert.equal(document.occurrences.length, 2);
  assert.deepEqual(
    asset.occurrences.map(({ appearanceId }) => appearanceId),
    [
      "item-again-in-asset",
      "nested-in-item",
      "item-in-asset",
      "nested-in-item",
    ],
  );
  assert.notEqual(asset.occurrences[0]?.id, asset.occurrences[2]?.id);
  assert.equal(
    asset.occurrences[1]?.parentOccurrenceId,
    asset.occurrences[0]?.id,
  );
  assert.deepEqual(asset.occurrences[3]?.worldAabb, undefined);
  assert.deepEqual(document.occurrences[0]?.worldAabb, {
    min: [99, 19, -1],
    max: [101, 21, 1],
  });
  assert.deepEqual(
    buildSpatialView(spatialScene, "asset").occurrences.map(({ id }) => id),
    asset.occurrences.map(({ id }) => id),
  );
});

test("rejects an entity cycle in the selected context", () => {
  const spatialScene = scene();
  spatialScene.placements.set("asset-in-item", {
    id: "asset-in-item",
    entityId: "asset",
    parentEntityId: "item",
    localMatrix: identityMatrix(),
  });
  assert.throws(
    () => buildSpatialView(spatialScene, "asset"),
    /Cycle detected/u,
  );
});

test("normalization preserves every RDF class and the compatible type", () => {
  const rdfType = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
  const entity = "https://example.test/item";
  const quads = [
    factory.quad(
      factory.namedNode(entity),
      factory.namedNode(rdfType),
      factory.namedNode("https://w3id.org/spot#EntitySpace"),
    ),
    factory.quad(
      factory.namedNode(entity),
      factory.namedNode(rdfType),
      factory.namedNode("https://w3id.org/spot#VolumeSpace"),
    ),
    factory.quad(
      factory.namedNode(entity),
      factory.namedNode(rdfType),
      factory.namedNode("https://example.test/DomainClass"),
    ),
  ];
  const store: QuadStore = {
    size: quads.length,
    getQuads(subject, predicate, object, graph): RdfQuad[] {
      return quads.filter(
        (quad) =>
          (!subject || quad.subject.equals(subject)) &&
          (!predicate || quad.predicate.equals(predicate)) &&
          (!object || quad.object.equals(object)) &&
          (!graph || quad.graph.equals(graph)),
      );
    },
  };

  const normalized = normalizeScene(store).entities.get(entity);
  assert.equal(normalized?.type, "https://w3id.org/spot#EntitySpace");
  assert.deepEqual(normalized?.types, [
    "https://example.test/DomainClass",
    "https://w3id.org/spot#EntitySpace",
    "https://w3id.org/spot#VolumeSpace",
  ]);
});

test("a file alone never makes its subject a space", () => {
  // A BCF snapshot is `foaf:Image`/`sosa:Result` and carries the same
  // distribution as the PointSpace that observed it. Admitting it as a space
  // gave it no extent and no placement, so it was pinned to the world origin
  // and then answered `spot-q:within` for whichever storey straddles 0,0,0 —
  // surfacing an image as content of a floor plan.
  const rdfType = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
  const spot = "https://w3id.org/spot#";
  const dcat = "http://www.w3.org/ns/dcat#";
  const qudt = "http://qudt.org/schema/qudt/";
  const point = "https://example.test/pointspace-picture";
  const snapshot = "https://example.test/snapshot-picture";
  const distribution = "https://example.test/distribution-picture";
  const named = (value: string) => factory.namedNode(value);
  const literal = (value: string) => factory.literal(value);
  const quad = (s: string, p: string, o: string) =>
    factory.quad(named(s), named(p), named(o));
  const quads = [
    quad(point, rdfType, `${spot}PointSpace`),
    // The snapshot states no space class at all — only what it is as a file.
    quad(snapshot, rdfType, `${dcat}Dataset`),
    quad(snapshot, rdfType, "http://xmlns.com/foaf/0.1/Image"),
    // Both cite the very same distribution, as the exporter writes it.
    quad(point, `${dcat}distribution`, distribution),
    quad(snapshot, `${dcat}distribution`, distribution),
    quad(distribution, `${dcat}accessURL`, "/assets/images/picture.jpg"),
    factory.quad(
      named(distribution),
      named(`${dcat}mediaType`),
      literal("image/jpeg"),
    ),
    // A unit on its own must not conjure an entity either.
    quad(snapshot, `${qudt}hasUnit`, "http://qudt.org/vocab/unit/M"),
  ];
  const store: QuadStore = {
    size: quads.length,
    getQuads(subject, predicate, object, graph): RdfQuad[] {
      return quads.filter(
        (candidate) =>
          (!subject || candidate.subject.equals(subject)) &&
          (!predicate || candidate.predicate.equals(predicate)) &&
          (!object || candidate.object.equals(object)) &&
          (!graph || candidate.graph.equals(graph)),
      );
    },
  };

  const entities = normalizeScene(store).entities;
  assert.equal(entities.has(snapshot), false);
  // The bytes stay reachable through the space that actually has a location.
  assert.equal(entities.get(point)?.geometryRef, "/assets/images/picture.jpg");
  assert.equal(entities.get(point)?.geometryMediaType, "image/jpeg");
});

test("maps an image DocumentSpace distribution onto shared plan entities", () => {
  const rdfType = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
  const spot = "https://w3id.org/spot#";
  const dcat = "http://www.w3.org/ns/dcat#";
  const gom = "https://w3id.org/gom#";
  const sg = "https://w3id.org/spot/sg#";
  const asset = "https://example.test/asset";
  const document = "https://example.test/document";
  const plan = "https://example.test/plan";
  const distribution = "https://example.test/distribution";
  const assetAppearance = "https://example.test/plan-in-asset";
  const documentAppearance = "https://example.test/plan-in-document";
  const named = (value: string) => factory.namedNode(value);
  const literal = (value: string) => factory.literal(value);
  const type = (subject: string, object: string) =>
    factory.quad(named(subject), named(rdfType), named(object));
  const quads = [
    type(asset, `${spot}AssetSpace`),
    type(document, `${spot}DocumentSpace`),
    type(plan, `${spot}HorizontalAreaSpace`),
    type(assetAppearance, `${spot}AssetAppearance`),
    type(documentAppearance, `${spot}DocumentAppearance`),
    factory.quad(
      named(document),
      named(`${dcat}distribution`),
      named(distribution),
    ),
    factory.quad(
      named(distribution),
      named(`${dcat}accessURL`),
      named("http://localhost:4000/assets/plans/plan.png"),
    ),
    factory.quad(
      named(distribution),
      named(`${dcat}mediaType`),
      literal("image/png"),
    ),
    factory.quad(
      named(document),
      named(`${sg}hasBoundingBox`),
      literal("[0,-100,0,200,0,0]"),
    ),
    factory.quad(
      named(plan),
      named(`${sg}hasBoundingBox`),
      literal("[-25,-10,0,25,10,0]"),
    ),
    factory.quad(
      named(plan),
      named(`${spot}hasAppearance`),
      named(assetAppearance),
    ),
    factory.quad(
      named(plan),
      named(`${spot}hasAppearance`),
      named(documentAppearance),
    ),
    factory.quad(
      named(assetAppearance),
      named(`${spot}appearsIn`),
      named(asset),
    ),
    factory.quad(
      named(documentAppearance),
      named(`${spot}appearsIn`),
      named(document),
    ),
    factory.quad(
      named(documentAppearance),
      named(`${gom}hasTransformationMatrix`),
      // The placement centres the region on its own part of the page, so the
      // translation is where the middle of the region sits on the sheet.
      literal("[1,0,0,0,0,1,0,0,0,0,1,0,100,-50,0,1]"),
    ),
  ];
  const store: QuadStore = {
    size: quads.length,
    getQuads(subject, predicate, object, graph): RdfQuad[] {
      return quads.filter(
        (quad) =>
          (!subject || quad.subject.equals(subject)) &&
          (!predicate || quad.predicate.equals(predicate)) &&
          (!object || quad.object.equals(object)) &&
          (!graph || quad.graph.equals(graph)),
      );
    },
  };

  const entities = normalizeScene(store).entities;
  const normalized = entities.get(plan);
  assert.equal(
    normalized?.textureRef,
    "http://localhost:4000/assets/plans/plan.png",
  );
  assert.equal(normalized?.textureMediaType, "image/png");
  // The page is 200 × 100 with its origin at the top-left corner. A 50 × 20
  // region centred at (100, -50) covers x 75..125 and y -60..-40, which is the
  // middle quarter across and the middle fifth down.
  assert.deepEqual(normalized?.textureCrop, {
    uMin: 0.375,
    uMax: 0.625,
    vMin: 0.4,
    vMax: 0.6,
  });

  // The document shows the whole page it distributes. No crop, because there is
  // nothing to cut it out of.
  const normalizedDocument = entities.get(document);
  assert.equal(
    normalizedDocument?.textureRef,
    "http://localhost:4000/assets/plans/plan.png",
  );
  assert.equal(normalizedDocument?.textureCrop, undefined);
});

/**
 * An image with no extent gets no texture.
 *
 * A BCF snapshot is a picture of a viewpoint, not the content of a space. The
 * viewer has no size to draw it at, and a guessed one puts a billboard into the
 * scene at a scale that means nothing. The inspector shows it instead.
 */
test("does not texture an image that states no extent", () => {
  const rdfType = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
  const spot = "https://w3id.org/spot#";
  const dcat = "http://www.w3.org/ns/dcat#";
  const document = "https://example.test/snapshot-document";
  const distribution = "https://example.test/snapshot-distribution";
  const named = (value: string) => factory.namedNode(value);
  const quads = [
    factory.quad(
      named(document),
      named(rdfType),
      named(`${spot}DocumentSpace`),
    ),
    factory.quad(
      named(document),
      named(`${dcat}distribution`),
      named(distribution),
    ),
    factory.quad(
      named(distribution),
      named(`${dcat}accessURL`),
      named("http://localhost:4000/blobs/abc.png"),
    ),
    factory.quad(
      named(distribution),
      named(`${dcat}mediaType`),
      factory.literal("image/png"),
    ),
  ];
  const store: QuadStore = {
    size: quads.length,
    getQuads(subject, predicate, object, graph): RdfQuad[] {
      return quads.filter(
        (quad) =>
          (!subject || quad.subject.equals(subject)) &&
          (!predicate || quad.predicate.equals(predicate)) &&
          (!object || quad.object.equals(object)) &&
          (!graph || quad.graph.equals(graph)),
      );
    },
  };

  const normalized = normalizeScene(store).entities.get(document);
  assert.equal(normalized?.geometryRef, "http://localhost:4000/blobs/abc.png");
  assert.equal(normalized?.textureRef, undefined);
});
