import { Store as OxigraphStore } from "oxigraph";

import type {
  QuadStore,
  RdfQuad,
  RdfTerm,
} from "@spot-demonstrator/spatial-core";

export function createOxigraphQuadStore(store: OxigraphStore): QuadStore {
  return {
    get size() {
      return store.match().length;
    },
    getQuads(subject, predicate, object, graph) {
      return store.match(
        subject as any,
        predicate as any,
        object as any,
        graph as any,
      ) as unknown as RdfQuad[];
    },
  };
}

export type { OxigraphStore, RdfQuad, RdfTerm };
