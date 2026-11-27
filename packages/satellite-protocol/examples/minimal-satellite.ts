/**
 * Minimal FS satellite exposing one scalar function and one magic predicate.
 *
 * Run:    npx tsx examples/minimal-satellite.ts
 * Try:    curl 'http://localhost:4100/fs/demo'              # service description
 *         curl 'http://localhost:4100/fs/demo/health'
 *         curl -G 'http://localhost:4100/fs/demo' --data-urlencode \
 *           'query=SELECT ?len WHERE { BIND(<https://example.org/fs/demo#stringLength>("hello") AS ?len) }'
 */
import express from "express";

import {
  createFsSatellite,
  literal,
  mountFsSatellites,
  namedNode,
  type FsFunctionHandler,
  type FsPropertyFunctionHandler,
} from "../src/index.js";

const DEMO = "https://example.org/fs/demo#";
const XSD = "http://www.w3.org/2001/XMLSchema#";

// No shared state needed for this satellite. A real satellite that serves
// functions over an observed graph builds its context at startup instead:
// read the store endpoint from .env, run a CONSTRUCT/SELECT bootstrap query
// against it, build an in-memory structure (index, lookup table, ...) from
// the results, and pass that structure as `context` below. See the
// "Loading data from an observed graph" section in the README.
type Context = Record<string, never>;

const stringLength: FsFunctionHandler<Context> = {
  iri: `${DEMO}stringLength`,
  title: "String length",
  description: "Returns the length of a literal as xsd:integer.",
  inputTypes: [`${XSD}string`],
  outputTypes: [`${XSD}integer`],
  usage: `BIND(demo:stringLength("hello") AS ?len)`,
  evaluate: (args) =>
    args[0]?.termType === "Literal"
      ? literal(String(args[0].value.length), namedNode(`${XSD}integer`))
      : null,
};

const chars: FsPropertyFunctionHandler<Context> = {
  predicateIri: `${DEMO}chars`,
  title: "Characters",
  description: "Enumerates the characters of an input string, one row each.",
  usage: `?char demo:chars [ demo:input "abc" ] .`,
  parameters: [
    {
      predicate: `${DEMO}input`,
      role: "input",
      datatype: `${XSD}string`,
      required: true,
    },
  ],
  evaluate: (match, _binding) => {
    const input = match.descriptor[`${DEMO}input`];
    if (input?.termType !== "Literal") {
      return null;
    }
    if (match.subject.termType !== "Variable") {
      return null;
    }
    const outputVariable = match.subject.value;
    return [...input.value].map((character) => ({
      [outputVariable]: literal(character),
    }));
  },
};

const satellite = createFsSatellite<Context>({
  packageName: "demo",
  prefixes: { demo: DEMO },
  handlers: [stringLength],
  propertyFunctions: [chars],
  context: {},
  serviceDescription: {
    title: "Demo FS satellite",
    description: "Example satellite built on satellite-protocol.",
  },
});

const app = express();
mountFsSatellites(app, [satellite]);

const port = Number(process.env.PORT ?? 4100);
app.listen(port, () => {
  console.log(
    `demo satellite listening on http://localhost:${port}${satellite.routePath}`,
  );
});
