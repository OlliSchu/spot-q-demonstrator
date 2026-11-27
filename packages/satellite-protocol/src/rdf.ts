import type * as RDF from "@rdfjs/types";
import { DataFactory } from "rdf-data-factory";

export type RdfTerm = RDF.Term;
export type NamedNodeTerm = RDF.NamedNode;
export type LiteralTerm = RDF.Literal;

export const rdfFactory: RDF.DataFactory = new DataFactory();

export const namedNode: RDF.DataFactory["namedNode"] =
  rdfFactory.namedNode.bind(rdfFactory);
export const blankNode: RDF.DataFactory["blankNode"] =
  rdfFactory.blankNode.bind(rdfFactory);
export const variable: NonNullable<RDF.DataFactory["variable"]> =
  rdfFactory.variable!.bind(rdfFactory);
export const literal: RDF.DataFactory["literal"] =
  rdfFactory.literal.bind(rdfFactory);

function escapeLiteral(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t");
}

export function termToString(term: RDF.Term): string {
  switch (term.termType) {
    case "NamedNode":
      return `<${term.value}>`;
    case "Literal": {
      const serialized = `"${escapeLiteral(term.value)}"`;
      if (term.language) {
        const direction = term.direction ? `--${term.direction}` : "";
        return `${serialized}@${term.language}${direction}`;
      }
      if (term.datatype.value !== "http://www.w3.org/2001/XMLSchema#string") {
        return `${serialized}^^<${term.datatype.value}>`;
      }
      return serialized;
    }
    case "BlankNode":
      return `_:${term.value}`;
    case "Variable":
      return `?${term.value}`;
    case "DefaultGraph":
      throw new TypeError("The default graph is not an RDF term value.");
    case "Quad":
      if (term.graph.termType !== "DefaultGraph") {
        throw new TypeError("An RDF triple term cannot contain a named graph.");
      }
      return `<<( ${termToString(term.subject)} ${termToString(term.predicate)} ${termToString(term.object)} ))`;
  }
}
