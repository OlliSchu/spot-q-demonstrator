import assert from "node:assert/strict";
import test from "node:test";
import { Store as OxigraphStore } from "oxigraph";
import { normalizeScene } from "@spot-demonstrator/spatial-core";

import { createOxigraphQuadStore } from "../../src/store/createOxigraphQuadStore.js";

test("documentation placeholder matrices do not prevent scene indexing", () => {
  const store = new OxigraphStore();
  store.load(
    `
    @prefix spot: <https://w3id.org/spot#> .
    @prefix gom: <https://w3id.org/gom#> .
    <urn:valid> a spot:AssetSpace .
    <urn:placeholder> a spot:PointSpace ; spot:hasAppearance <urn:appearance> .
    <urn:appearance> a spot:EntityAppearance ;
      spot:appearsIn <urn:valid> ;
      gom:hasTransformationMatrix "[...]"^^gom:columnMajorArray .
  `,
    { format: "text/turtle" },
  );

  const scene = normalizeScene(createOxigraphQuadStore(store));
  assert(scene.entities.has("urn:valid"));
  assert.equal(scene.entities.has("urn:placeholder"), false);
  assert.equal(scene.placements.has("urn:appearance"), false);
});
