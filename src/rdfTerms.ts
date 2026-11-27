import {
  bindingValueToTerm,
  bindingsToSparqlJson,
  literal,
  namedNode,
  sparqlJsonToBindings,
  termToBindingValue,
  type LiteralTerm,
  type NamedNodeTerm,
  type SparqlJsonBindingValue,
  type SparqlJsonResults,
} from "@spot-demonstrator/satellite-protocol";

import {
  GEO_WKT_LITERAL,
  GOM_COLUMN_MAJOR_ARRAY,
  XSD_BOOLEAN,
  XSD_DOUBLE,
} from "./vocab/namespaces.js";

export {
  bindingValueToTerm,
  bindingsToSparqlJson,
  literal,
  namedNode,
  sparqlJsonToBindings,
  termToBindingValue,
  type SparqlJsonBindingValue,
  type SparqlJsonResults,
};

export function namedNodeTerm(value: string): NamedNodeTerm {
  return namedNode(value);
}

export function doubleLiteral(value: number): LiteralTerm {
  return literal(String(value), namedNode(XSD_DOUBLE));
}

export function booleanLiteral(value: boolean): LiteralTerm {
  return literal(value ? "true" : "false", namedNode(XSD_BOOLEAN));
}

export function wktLiteral(value: string): LiteralTerm {
  return literal(value, namedNode(GEO_WKT_LITERAL));
}

export function columnMajorArrayLiteral(value: string): LiteralTerm {
  return literal(value, namedNode(GOM_COLUMN_MAJOR_ARRAY));
}
