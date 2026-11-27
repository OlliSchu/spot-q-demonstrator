import type {
  SolutionBinding,
  SparqlJsonBindingValue,
  SparqlJsonResults,
} from "./types.js";
import {
  blankNode,
  literal,
  namedNode,
  type LiteralTerm,
  type RdfTerm,
} from "./rdf.js";

export function termToBindingValue(term: RdfTerm): SparqlJsonBindingValue {
  if (term.termType === "NamedNode") {
    return {
      type: "uri",
      value: term.value,
    };
  }

  if (term.termType === "BlankNode") {
    return {
      type: "bnode",
      value: term.value,
    };
  }

  if (term.termType !== "Literal") {
    throw new TypeError(
      `SPARQL JSON serialization does not support ${term.termType} values.`,
    );
  }

  const literalTerm: LiteralTerm = term;
  if (literalTerm.direction) {
    throw new TypeError(
      "SPARQL JSON serialization does not support directional literals.",
    );
  }

  return {
    type: "literal",
    value: literalTerm.value,
    datatype: literalTerm.datatype?.value,
    ...(literalTerm.language ? { "xml:lang": literalTerm.language } : {}),
  };
}

export function bindingValueToTerm(value: SparqlJsonBindingValue): RdfTerm {
  if (value.type === "uri") {
    return namedNode(value.value);
  }

  if (value.type === "bnode") {
    return blankNode(value.value);
  }

  if (value["xml:lang"]) {
    return literal(value.value, value["xml:lang"]);
  }

  if (value.datatype) {
    return literal(value.value, namedNode(value.datatype));
  }

  return literal(value.value);
}

export function bindingsToSparqlJson(
  bindings: SolutionBinding[],
  vars: string[],
): SparqlJsonResults {
  return {
    head: { vars },
    results: {
      bindings: bindings.map((binding) => {
        const row: Record<string, SparqlJsonBindingValue> = {};
        for (const variable of vars) {
          const value = binding[variable];
          if (value) {
            row[variable] = termToBindingValue(value);
          }
        }
        return row;
      }),
    },
  };
}

export function sparqlJsonToBindings(
  payload: SparqlJsonResults,
): SolutionBinding[] {
  return payload.results.bindings.map((row) => {
    const binding: SolutionBinding = {};
    for (const [variable, value] of Object.entries(row)) {
      binding[variable] = bindingValueToTerm(value);
    }
    return binding;
  });
}
