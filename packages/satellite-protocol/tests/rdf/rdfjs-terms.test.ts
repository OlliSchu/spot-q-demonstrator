import assert from "node:assert/strict";
import test from "node:test";

import { namedNode, termToBindingValue, variable } from "../../src/index.js";

test("creates RDF/JS terms with standard equality behavior", () => {
  const first = namedNode("https://example.org/resource");
  const second = namedNode("https://example.org/resource");

  assert.equal(first.equals(second), true);
});

test("rejects variables as SPARQL JSON result values", () => {
  assert.throws(
    () => termToBindingValue(variable("value")),
    /does not support Variable values/,
  );
});
