import { Store as OxigraphStore } from "oxigraph";

import { createOxigraphQuadStore } from "../store/createOxigraphQuadStore.js";
import type { LoadedDataset } from "./loadTurtleDataset.js";

const EXPORT_QUERY = "CONSTRUCT { ?s ?p ?o } WHERE { ?s ?p ?o }";

/**
 * Bootstraps the dataset from a SPARQL endpoint (e.g. a GraphDB repository)
 * instead of local Turtle files: exports every triple via CONSTRUCT and loads
 * the result into an in-memory Oxigraph store.
 */
export async function loadSparqlEndpointDataset(
  endpointUrls: string[],
): Promise<LoadedDataset> {
  const store = new OxigraphStore();
  let sourceRevision: number | undefined;
  let sourceDigest: string | undefined;
  let sourceDatasetId: string | undefined;

  for (const endpointUrl of endpointUrls) {
    try {
      const healthUrl = new URL("/health", endpointUrl);
      const healthResponse = await fetch(healthUrl);
      if (healthResponse.ok) {
        const health = (await healthResponse.json()) as Record<string, unknown>;
        if (typeof health.revision === "number")
          sourceRevision = health.revision;
        // The graph gateway reports its digest as datasetDigest.
        if (typeof health.sourceDigest === "string")
          sourceDigest = health.sourceDigest;
        else if (typeof health.datasetDigest === "string")
          sourceDigest = health.datasetDigest;
        if (typeof health.datasetId === "string")
          sourceDatasetId = health.datasetId;
      }
    } catch {
      // Generic SPARQL endpoints need not expose the central dataset health
      // contract; indexing still proceeds without revision metadata.
    }
    const response = await fetch(endpointUrl, {
      method: "POST",
      headers: {
        "content-type": "application/sparql-query",
        accept: "application/n-triples",
      },
      body: EXPORT_QUERY,
    });

    if (!response.ok) {
      throw new Error(
        `Failed to fetch dataset from ${endpointUrl}: ` +
          `${response.status} ${response.statusText}`,
      );
    }

    store.load(await response.text(), {
      format: "application/n-triples",
      base_iri: endpointUrl,
    });
  }

  return {
    store,
    quadStore: createOxigraphQuadStore(store),
    sourceFiles: [...endpointUrls],
    sourceRevision,
    sourceDigest,
    sourceDatasetId,
  };
}
