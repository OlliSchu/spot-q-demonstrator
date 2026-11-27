import type * as RDF from "@rdfjs/types";

export type RdfTerm = RDF.Term;
export type RdfQuad = RDF.Quad;

export interface QuadStore {
  readonly size: number;
  getQuads(
    subject: RdfTerm | null,
    predicate: RdfTerm | null,
    object: RdfTerm | null,
    graph: RdfTerm | null,
  ): RdfQuad[];
}
