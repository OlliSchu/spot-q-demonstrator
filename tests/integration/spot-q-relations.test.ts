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
const PLAN_UG = `${EX}plan-ug`;
const STOREY_EG = `${EX}vs-0-eg`;
const STOREY_DG = `${EX}vs-2-dg`;

interface SparqlJsonResponse {
  results: {
    bindings: Array<Record<string, { type: string; value: string }>>;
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

const values = (result: SparqlJsonResponse, variable: string): string[] =>
  result.results.bindings.map((binding) => binding[variable]!.value).sort();

test("spot-q relation property functions", async (t) => {
  const { app } = await createSpotQObservatoryApp({
    datasetPaths: [DATASET_PATH],
  });
  const { server, url } = await startApp(app);
  t.after(
    () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  );

  await t.test(
    "a floor plan intersects exactly the storey it lies in",
    async () => {
      const result = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT ?storey WHERE {
         VALUES ?storey { <${STOREY_EG}> <${STOREY_DG}> }
         ?storey spot-q:intersects [ spot-q:target <${PLAN_UG}> ] .
       }`,
      );
      assert.deepEqual(values(result, "storey"), [STOREY_EG]);
    },
  );

  await t.test(
    "chained relations resolve the storey and its contents together",
    async () => {
      const result = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT ?space WHERE {
         <${STOREY_EG}> spot-q:intersects [ spot-q:target <${PLAN_UG}> ] .
         ?space spot-q:inside [ spot-q:target <${STOREY_EG}> ; spot-q:limit 100 ] .
       }`,
      );
      const spaces = values(result, "space");
      assert.ok(spaces.includes(`${EX}vs-0-flur`));
      assert.ok(spaces.includes(`${EX}damage-2`));
      assert.ok(spaces.includes(`${EX}damage-3`));
    },
  );

  await t.test(
    "within places a finding on the plan in exactly one room",
    async () => {
      const result = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT ?room WHERE {
         VALUES ?room {
           <${EX}vs-0-flur> <${EX}vs-0-heizung> <${EX}vs-0-magazin>
           <${EX}vs-0-pumpenraum> <${EX}vs-0-vorraete>
         }
         <${EX}damage-2> spot-q:within [ spot-q:target ?room ] .
       }`,
      );
      assert.deepEqual(values(result, "room"), [`${EX}vs-0-pumpenraum`]);
    },
  );

  await t.test(
    "within excludes a neighbouring room that only touches",
    async () => {
      // 0-Heizung and 0-Pumpenraum share a wall. Contact alone does not make
      // one room belong inside the other.
      const result = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT * WHERE {
         <${EX}vs-0-heizung> spot-q:within [ spot-q:target <${EX}vs-0-pumpenraum> ] .
       }`,
      );
      assert.equal(result.results.bindings.length, 0);
    },
  );

  await t.test(
    "a bound subject is filtered rather than enumerated",
    async () => {
      const hit = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT * WHERE {
         <${STOREY_EG}> spot-q:intersects [ spot-q:target <${PLAN_UG}> ] .
       }`,
      );
      assert.equal(hit.results.bindings.length, 1);

      const miss = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT * WHERE {
         <${STOREY_DG}> spot-q:intersects [ spot-q:target <${PLAN_UG}> ] .
       }`,
      );
      assert.equal(miss.results.bindings.length, 0);
    },
  );

  await t.test(
    "touches stays boundary-only and overlaps stays volumetric",
    async () => {
      // Neighbouring rooms share a wall: contact without shared volume.
      const touching = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT * WHERE {
         <${EX}vs-0-flur> spot-q:touches [ spot-q:target <${EX}vs-0-magazin> ] .
       }`,
      );
      assert.equal(touching.results.bindings.length, 1);

      const overlapping = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT * WHERE {
         <${EX}vs-0-flur> spot-q:overlaps [ spot-q:target <${EX}vs-0-magazin> ] .
       }`,
      );
      assert.equal(overlapping.results.bindings.length, 0);
    },
  );
});
