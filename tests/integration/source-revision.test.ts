import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import test from "node:test";

import { Store, defaultGraph } from "oxigraph";

import { createSpotQRuntimeFromSparqlEndpoints } from "../../src/index.js";

test("captures the indexed central dataset revision", async (t) => {
  const input = await readFile(
    path.resolve(import.meta.dirname, "../../data/fixtures/domhof.ttl"),
    "utf8",
  );
  const store = new Store();
  store.load(input, { format: "text/turtle" });
  const ntriples = store.dump({
    format: "application/n-triples",
    from_graph_name: defaultGraph(),
  });

  const upstream = http.createServer((request, response) => {
    if (request.url === "/health") {
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          ok: true,
          datasetId: "central-test",
          sourceDigest: "abc123",
          revision: 7,
        }),
      );
      return;
    }
    if (request.url === "/sparql" && request.method === "POST") {
      response.setHeader("content-type", "application/n-triples");
      response.end(ntriples);
      return;
    }
    response.statusCode = 404;
    response.end();
  });
  await new Promise<void>((resolve) =>
    upstream.listen(0, "127.0.0.1", resolve),
  );
  t.after(
    () =>
      new Promise<void>((resolve, reject) =>
        upstream.close((error) => (error ? reject(error) : resolve())),
      ),
  );
  const address = upstream.address();
  assert.ok(address && typeof address !== "string");

  const runtime = await createSpotQRuntimeFromSparqlEndpoints([
    `http://127.0.0.1:${address.port}/sparql`,
  ]);
  assert.equal(runtime.sourceRevision, 7);
  assert.equal(runtime.sourceDigest, "abc123");
  assert.equal(runtime.sourceDatasetId, "central-test");
  assert.ok(runtime.getAllSpaces().length > 0);
});
