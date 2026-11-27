import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";

import { createSpotQObservatoryApp } from "../../src/index.js";

const DATASET_PATH = path.resolve(
  import.meta.dirname,
  "../../data/fixtures/domhof.ttl",
);

const SPACE_A = "https://example.org/domhof/plan-ug";
const SPACE_B = "https://example.org/domhof/assetspace-domhof-6";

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

test("spot-q satellite", async (t) => {
  const { app, runtime } = await createSpotQObservatoryApp({
    datasetPaths: [DATASET_PATH],
  });
  const { server, url } = await startApp(app);
  t.after(() => stopServer(server));

  await t.test("loads the scene and exposes health", async () => {
    assert.ok(runtime.getAllSpaces().length > 0);

    const response = await fetch(`${url}/fs/spot-q/health`);
    assert.equal(response.status, 200);
    const health = (await response.json()) as Record<string, unknown>;
    assert.equal(health.ok, true);
    assert.equal(health.package, "spot-q");
  });

  await t.test(
    "serves a slim service description at the route root",
    async () => {
      const response = await fetch(`${url}/fs/spot-q`, {
        headers: { accept: "text/turtle" },
      });
      assert.equal(response.status, 200);
      const body = await response.text();
      assert.match(body, /spot-q/);
      assert.match(body, /sparql-service-description#Service/);
      assert.match(body, /sparql-service-description#endpoint/);

      // The function IRIs stay listed, so a client sees what is offered...
      assert.match(body, /distanceHorizontally/);
      assert.match(body, /transformationMatrix/);

      // ...but their parameter detail is not inlined into the discovery probe.
      assert.doesNotMatch(body, /fs#parameterPredicate/);
      assert.doesNotMatch(body, /spot-q#value/);

      // The full contract keeps a resolvable link.
      assert.match(body, /rdf-schema#seeAlso/);
      assert.match(body, /contract=1/);
    },
  );

  await t.test("serves the full contract at the linked URL", async () => {
    const response = await fetch(`${url}/fs/spot-q?contract=1`, {
      headers: { accept: "text/turtle" },
    });
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.match(body, /distanceHorizontally/);
    assert.match(body, /distanceVertically/);
    assert.match(body, /transformationMatrix/);
    assert.match(body, /spot-q#value/);
    assert.match(body, /fs#parameterPredicate/);
  });

  await t.test("allows cross-origin browser queries", async () => {
    const response = await fetch(`${url}/fs/spot-q`, {
      method: "OPTIONS",
      headers: {
        origin: "http://localhost:3000",
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type,accept",
      },
    });

    assert.equal(response.status, 204);
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    assert.match(
      response.headers.get("access-control-allow-methods") ?? "",
      /POST/,
    );
    assert.match(
      response.headers.get("access-control-allow-headers") ?? "",
      /content-type/i,
    );
  });

  await t.test("returns actionable SPARQL query errors", async () => {
    const response = await fetch(`${url}/fs/spot-q`, {
      method: "POST",
      headers: {
        "content-type": "application/sparql-query",
        accept: "application/sparql-results+json",
      },
      body: "SELECT * WHERE { ?s ?p ?o ?next ?predicate ?object }",
    });

    assert.equal(response.status, 400);
    const body = (await response.json()) as { error?: string };
    assert.match(body.error ?? "", /parse|expect|unexpected/i);
    assert.notEqual(body.error, "Failed to execute spot-q FS query");
  });

  await t.test("evaluates remaining scalar functions via BIND", async () => {
    const result = await postQuery(
      url,
      `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT ?pos ?inside WHERE {
         BIND(spot-q:absolutePosition(<${SPACE_A}>) AS ?pos)
         BIND(spot-q:inside(<${SPACE_A}>, <${SPACE_B}>) AS ?inside)
       }`,
    );

    assert.equal(result.results.bindings.length, 1);
    const [binding] = result.results.bindings;
    assert.match(binding.pos.value, /^POINT Z \(/);
    assert.match(binding.inside.value, /^(true|false)$/);
  });

  await t.test(
    "evaluates 3D, horizontal, and vertical distance BGPs",
    async () => {
      const result = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT ?distance ?horizontal ?vertical WHERE {
         VALUES (?source ?target) { (<${SPACE_A}> <${SPACE_B}>) }
         ?source spot-q:distance [
           spot-q:target ?target ;
           spot-q:value ?distance
         ] .
         ?source spot-q:distanceHorizontally [
           spot-q:target ?target ;
           spot-q:value ?horizontal
         ] .
         ?source spot-q:distanceVertically [
           spot-q:target ?target ;
           spot-q:value ?vertical
         ] .
       }`,
      );

      assert.equal(result.results.bindings.length, 1);
      const [binding] = result.results.bindings;
      const distance = Number(binding.distance.value);
      const horizontal = Number(binding.horizontal.value);
      const vertical = Number(binding.vertical.value);
      assert.ok(Number.isFinite(distance));
      assert.ok(Number.isFinite(horizontal));
      assert.ok(Number.isFinite(vertical));
      assert.ok(Math.abs(distance - Math.hypot(horizontal, vertical)) < 1e-9);

      const shortForm = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT ?source ?target WHERE {
         VALUES (?source ?target) { (<${SPACE_A}> <${SPACE_B}>) }
         ?source spot-q:distance [ spot-q:target ?target ] .
       }`,
      );
      assert.equal(shortForm.results.bindings.length, 1);
    },
  );

  await t.test(
    "returns a relative column-major transformation matrix",
    async () => {
      const connectedSource = runtime.getChildrenOfSpace(SPACE_B)[0];
      assert.ok(connectedSource);
      const result = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT ?matrix WHERE {
         VALUES (?source ?target) { (<${connectedSource}> <${SPACE_B}>) }
         ?source spot-q:transformationMatrix [
           spot-q:target ?target ;
           spot-q:value ?matrix
         ] .
       }`,
      );
      assert.equal(result.results.bindings.length, 1);
      assert.equal(
        result.results.bindings[0]!.matrix.datatype,
        "https://w3id.org/gom#columnMajorArray",
      );
      assert.equal(
        result.results.bindings[0]!.matrix.value.split(",").length,
        16,
      );
    },
  );

  await t.test(
    "enumerates every space with its matrix to the scene root",
    async () => {
      const result = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT ?source ?target ?matrix WHERE {
         ?source spot-q:transformationMatrix [
           spot-q:target ?target ;
           spot-q:value ?matrix
         ] .
       }`,
      );

      assert.equal(
        result.results.bindings.length,
        runtime.getAllSpaces().length,
      );
      for (const binding of result.results.bindings) {
        assert.equal(binding.source.type, "uri");
        assert.equal(binding.target.type, "uri");
        assert.equal(
          binding.target.value,
          runtime.rootSpace(binding.source.value),
        );
        assert.equal(
          binding.matrix.datatype,
          "https://w3id.org/gom#columnMajorArray",
        );
      }
    },
  );

  await t.test(
    "enumerates spaces inside a target with a result limit",
    async () => {
      const result = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT ?space WHERE {
         ?space spot-q:inside [
           spot-q:target <${SPACE_B}> ;
           spot-q:limit 5
         ] .
       }`,
      );

      assert.ok(result.results.bindings.length > 0);
      assert.ok(result.results.bindings.length <= 5);
      for (const binding of result.results.bindings) {
        assert.equal(binding.space.type, "uri");
        assert.equal(runtime.inside(binding.space.value, SPACE_B), true);
      }
    },
  );

  await t.test("evaluates the nearby magic predicate", async () => {
    const result = await postQuery(
      url,
      `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT ?space ?distance WHERE {
         ?space spot-q:nearby [
           spot-q:center <${SPACE_A}> ;
           spot-q:radius 5.0 ;
           spot-q:limit 5 ;
           spot-q:value ?distance
         ] .
       }`,
    );

    assert.ok(result.results.bindings.length > 0);
    assert.ok(result.results.bindings.length <= 5);
    for (const binding of result.results.bindings) {
      assert.equal(binding.space.type, "uri");
      assert.ok(Number(binding.distance.value) <= 5.0);
    }
  });

  await t.test(
    "takes the nearby radius and limit from bound variables",
    async () => {
      const constant = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT ?space ?distance WHERE {
         ?space spot-q:nearby [
           spot-q:center <${SPACE_A}> ;
           spot-q:radius 5.0 ;
           spot-q:limit 3 ;
           spot-q:value ?distance
         ] .
       }`,
      );
      const bound = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT ?space ?distance WHERE {
         VALUES (?radius ?limit) { (5.0 3) }
         ?space spot-q:nearby [
           spot-q:center <${SPACE_A}> ;
           spot-q:radius ?radius ;
           spot-q:limit ?limit ;
           spot-q:value ?distance
         ] .
       }`,
      );

      assert.ok(constant.results.bindings.length > 0);
      assert.deepEqual(
        bound.results.bindings.map((binding) => binding.space.value),
        constant.results.bindings.map((binding) => binding.space.value),
      );
    },
  );
  await t.test(
    "returns no match for a space the scene does not know",
    async () => {
      const unknown = "https://example.org/domhof/no-such-space";
      const nearby = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT ?space WHERE {
         ?space spot-q:nearby [ spot-q:center <${unknown}> ; spot-q:radius 100.0 ] .
       }`,
      );
      assert.equal(nearby.results.bindings.length, 0);

      const within = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT ?space WHERE {
         ?space spot-q:within [ spot-q:target <${unknown}> ] .
       }`,
      );
      assert.equal(within.results.bindings.length, 0);

      const distance = await postQuery(
        url,
        `PREFIX spot-q: <https://design-computation-rwth.github.io/spot-demonstrator/spot-q#>
       SELECT ?distance WHERE {
         <${unknown}> spot-q:distance [
           spot-q:target <${SPACE_B}> ;
           spot-q:value ?distance
         ] .
       }`,
      );
      assert.equal(distance.results.bindings.length, 0);
    },
  );
});
