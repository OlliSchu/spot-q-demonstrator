import assert from "node:assert/strict";
import test from "node:test";

import { DataFactory } from "rdf-data-factory";

import {
  isPageMediaType,
  normalizeScene,
  type QuadStore,
  type RdfQuad,
} from "../src/index.js";

const factory = new DataFactory();

test("treats raster images and PDF as pages", () => {
  assert.equal(isPageMediaType("image/png"), true);
  assert.equal(isPageMediaType("image/jpeg"), true);
  assert.equal(isPageMediaType("application/pdf"), true);
  assert.equal(isPageMediaType("Application/PDF"), true);
  assert.equal(isPageMediaType("application/pdf; version=1.7"), true);
  assert.equal(isPageMediaType("application/x-step"), false);
  assert.equal(isPageMediaType("application/octet-stream"), false);
  assert.equal(isPageMediaType(""), false);
  assert.equal(isPageMediaType(undefined), false);
});

/**
 * A plan exported as PDF is cropped like the same plan exported as PNG. The
 * crop comes from the two bounding boxes, not from the bytes of the file.
 */
test("crops a region from a PDF DocumentSpace like from an image", () => {
  const rdfType = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
  const spot = "https://w3id.org/spot#";
  const dcat = "http://www.w3.org/ns/dcat#";
  const gom = "https://w3id.org/gom#";
  const sg = "https://w3id.org/spot/sg#";
  const document = "https://example.test/document";
  const plan = "https://example.test/plan";
  const distribution = "https://example.test/distribution";
  const documentAppearance = "https://example.test/plan-in-document";
  const pdf = "/assets/plans/plan.pdf";
  const named = (value: string) => factory.namedNode(value);
  const literal = (value: string) => factory.literal(value);
  const quad = (subject: string, predicate: string, object: string) =>
    factory.quad(named(subject), named(predicate), named(object));
  const quads = [
    quad(document, rdfType, `${spot}DocumentSpace`),
    quad(plan, rdfType, `${spot}HorizontalAreaSpace`),
    quad(documentAppearance, rdfType, `${spot}DocumentAppearance`),
    quad(document, `${dcat}distribution`, distribution),
    quad(distribution, `${dcat}accessURL`, pdf),
    factory.quad(
      named(distribution),
      named(`${dcat}mediaType`),
      literal("application/pdf"),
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
    quad(plan, `${spot}hasAppearance`, documentAppearance),
    quad(documentAppearance, `${spot}appearsIn`, document),
    factory.quad(
      named(documentAppearance),
      named(`${gom}hasTransformationMatrix`),
      literal("[1,0,0,0,0,1,0,0,0,0,1,0,100,-50,0,1]"),
    ),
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
  const region = entities.get(plan);
  assert.equal(region?.textureRef, pdf);
  assert.equal(region?.textureMediaType, "application/pdf");
  assert.deepEqual(region?.textureCrop, {
    uMin: 0.375,
    uMax: 0.625,
    vMin: 0.4,
    vMax: 0.6,
  });
  assert.equal(entities.get(document)?.textureRef, pdf);
  assert.equal(entities.get(document)?.textureCrop, undefined);
});
