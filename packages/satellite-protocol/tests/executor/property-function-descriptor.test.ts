import assert from "node:assert/strict";
import test from "node:test";

import {
  createFsFunctionExecutor,
  literal,
  namedNode,
  type FsPropertyFunctionHandler,
} from "../../src/index.js";

const EX = "https://example.org/test#";
const XSD_DOUBLE = "http://www.w3.org/2001/XMLSchema#double";

const nearbyHandler: FsPropertyFunctionHandler<void> = {
  predicateIri: `${EX}nearby`,
  evaluate(match) {
    const center = match.descriptor[`${EX}center`];
    const distance = match.descriptor[`${EX}distance`];

    if (
      match.subject.termType !== "Variable" ||
      center?.termType !== "NamedNode" ||
      distance?.termType !== "Variable"
    ) {
      return null;
    }

    return [
      {
        [match.subject.value]: namedNode(`${EX}result`),
        [distance.value]: literal("1.5", namedNode(XSD_DOUBLE)),
      },
    ];
  },
};

const executor = createFsFunctionExecutor({
  packageName: "test-satellite",
  prefixes: { ex: EX },
  functionRegistry: {
    handlers: [],
    propertyFunctions: [nearbyHandler],
  },
});

function assertNearbyResult(
  result: Awaited<ReturnType<typeof executor.execute>>,
) {
  assert.ok("results" in result);
  assert.deepEqual(result.head.vars, ["space", "distance"]);
  assert.deepEqual(result.results.bindings, [
    {
      space: { type: "uri", value: `${EX}result` },
      distance: {
        type: "literal",
        value: "1.5",
        datatype: XSD_DOUBLE,
      },
    },
  ]);
}

test("evaluates a property-function descriptor written as a blank-node block", async () => {
  const result = await executor.execute(
    `PREFIX ex: <${EX}>
     SELECT ?space ?distance WHERE {
       ?space ex:nearby [
         ex:center ex:origin ;
         ex:distance ?distance
       ] .
     }`,
    undefined,
  );

  assertNearbyResult(result);
});

test("evaluates a Comunica-normalized property-function descriptor variable", async () => {
  const result = await executor.execute(
    `PREFIX ex: <${EX}>
     SELECT ?space ?distance WHERE {
       ?space ex:nearby ?g_0 .
       ?g_0 ex:center ex:origin .
       ?g_0 ex:distance ?distance .
     }`,
    undefined,
  );

  assertNearbyResult(result);
});

test("rejects a bare descriptor variable without descriptor triples", () => {
  assert.throws(
    () =>
      executor.execute(
        `PREFIX ex: <${EX}>
         SELECT ?space WHERE {
           ?space ex:nearby ?descriptor .
         }`,
        undefined,
      ),
    /expects descriptor triples for \?descriptor/,
  );
});
