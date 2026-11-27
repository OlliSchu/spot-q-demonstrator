import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";

import { createSpotQObservatoryApp } from "../../src/index.js";

const DATASET_PATH = path.resolve(
  import.meta.dirname,
  "../../data/fixtures/domhof.ttl",
);

const EX = "https://example.org/domhof/";
const DOCUMENT_ROOT = `${EX}sheet-gc-030`;
const ASSET_ROOT = `${EX}assetspace-domhof-6`;
// The sheet bridging both trees: one appearance in the document page, one in
// the asset building. damage-2/damage-3 are pinned directly on it.
const SHEET = `${EX}plan-ug`;
const DAMAGE_2 = `${EX}damage-2`;
const DAMAGE_3 = `${EX}damage-3`;

interface SparqlJsonResponse {
  head: { vars: string[] };
  results: {
    bindings: Array<
      Record<
        string,
        {
          type: "uri" | "literal" | "bnode";
          value: string;
          datatype?: string;
        }
      >
    >;
  };
}

async function startApp(
  app: unknown,
): Promise<{ server: http.Server; url: string }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app as never);
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("Failed to resolve server address"));
        return;
      }

      resolve({ server, url: `http://127.0.0.1:${address.port}` });
    });
  });
}

async function stopServer(server: http.Server): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

async function postQuery(
  url: string,
  query: string,
): Promise<SparqlJsonResponse> {
  const response = await fetch(`${url}/fs/spot-q`, {
    method: "POST",
    headers: {
      "content-type": "application/sparql-query",
      accept: "application/sparql-results+json",
    },
    body: query,
  });
  assert.equal(response.status, 200, await response.clone().text());
  return (await response.json()) as SparqlJsonResponse;
}

test("spot-q reveal-by-location: root-aware frames", async (t) => {
  const { app } = await createSpotQObservatoryApp({
    datasetPaths: [DATASET_PATH],
  });
  const { server, url } = await startApp(app);
  t.after(() => stopServer(server));

  await t.test(
    "a bridging sheet's matrix differs per requested root",
    async () => {
      const result = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT ?root ?matrix WHERE {
         VALUES ?root { <${DOCUMENT_ROOT}> <${ASSET_ROOT}> }
         <${SHEET}> spot-q:transformationMatrix [
           spot-q:target ?root ;
           spot-q:root ?root ;
           spot-q:value ?matrix
         ] .
       }`,
      );

      assert.equal(result.results.bindings.length, 2);
      const matricesByRoot = new Map(
        result.results.bindings.map((binding) => [
          binding.root.value,
          binding.matrix.value,
        ]),
      );
      assert.notEqual(
        matricesByRoot.get(DOCUMENT_ROOT),
        matricesByRoot.get(ASSET_ROOT),
      );
    },
  );

  await t.test(
    "transformationMatrix between the sheet and the document root no longer throws",
    async () => {
      const result = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT ?matrix WHERE {
         <${SHEET}> spot-q:transformationMatrix [
           spot-q:target <${DOCUMENT_ROOT}> ;
           spot-q:root <${DOCUMENT_ROOT}> ;
           spot-q:value ?matrix
         ] .
       }`,
      );

      assert.equal(result.results.bindings.length, 1);
      assert.equal(
        result.results.bindings[0]!.matrix.value.split(",").length,
        16,
      );
    },
  );

  await t.test(
    "without spot-q:root the same query yields no row, since the sheet's priority root is the asset space",
    async () => {
      const result = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT ?matrix WHERE {
         <${SHEET}> spot-q:transformationMatrix [
           spot-q:target <${DOCUMENT_ROOT}> ;
           spot-q:value ?matrix
         ] .
       }`,
      );

      assert.equal(result.results.bindings.length, 0);
    },
  );

  await t.test(
    "spot-q:root naming a space genuinely unreachable from the source yields no row rather than erroring",
    async () => {
      // picture-1 lives only in the asset tree; it cannot reach sheet-gc-030
      // through any of its appearances.
      const UNRELATED_ASSET_SPACE = `${EX}picture-1`;
      const result = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT ?matrix WHERE {
         <${UNRELATED_ASSET_SPACE}> spot-q:transformationMatrix [
           spot-q:target <${DOCUMENT_ROOT}> ;
           spot-q:root <${DOCUMENT_ROOT}> ;
           spot-q:value ?matrix
         ] .
       }`,
      );

      assert.equal(result.results.bindings.length, 0);
    },
  );

  await t.test(
    "nearby with spot-q:root finds damages pinned on the sheet, in the sheet's own frame",
    async () => {
      const result = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       PREFIX geo: <http://www.opengis.net/ont/geosparql#>
       SELECT ?space ?distance WHERE {
         ?space spot-q:nearby [
           spot-q:center "POINT Z (0 0 0)"^^geo:wktLiteral ;
           spot-q:radius 1500 ;
           spot-q:limit 20 ;
           spot-q:root <${SHEET}> ;
           spot-q:value ?distance
         ] .
       }`,
      );

      const spaceIds = result.results.bindings.map(
        (binding) => binding.space.value,
      );
      assert.ok(spaceIds.includes(DAMAGE_2));
      assert.ok(spaceIds.includes(DAMAGE_3));
      for (const binding of result.results.bindings) {
        assert.ok(Number(binding.distance.value) <= 1500);
      }
    },
  );

  await t.test(
    "nearby with a WKT centre returns distances within the requested radius",
    async () => {
      const result = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       PREFIX geo: <http://www.opengis.net/ont/geosparql#>
       SELECT ?space ?distance WHERE {
         ?space spot-q:nearby [
           spot-q:center "POINT Z (0 0 0)"^^geo:wktLiteral ;
           spot-q:radius 3 ;
           spot-q:limit 50 ;
           spot-q:value ?distance
         ] .
       }`,
      );

      assert.ok(result.results.bindings.length > 0);
      for (const binding of result.results.bindings) {
        assert.ok(Number(binding.distance.value) <= 3);
      }
    },
  );
});
