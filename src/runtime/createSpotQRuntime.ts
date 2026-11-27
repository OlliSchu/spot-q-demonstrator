import { SpotQRuntime } from "@spot-demonstrator/spatial-core";

import { loadSparqlEndpointDataset } from "../bootstrap/loadSparqlEndpointDataset.js";
import { loadTurtleDataset } from "../bootstrap/loadTurtleDataset.js";

export async function createSpotQRuntimeFromTurtleFiles(
  filePaths: string[],
): Promise<SpotQRuntime> {
  const dataset = await loadTurtleDataset(filePaths);
  return new SpotQRuntime({
    quadStore: dataset.quadStore,
    sourceFiles: dataset.sourceFiles,
    sourceRevision: dataset.sourceRevision,
    sourceDigest: dataset.sourceDigest,
    sourceDatasetId: dataset.sourceDatasetId,
  });
}

export async function createSpotQRuntimeFromSparqlEndpoints(
  endpointUrls: string[],
): Promise<SpotQRuntime> {
  const dataset = await loadSparqlEndpointDataset(endpointUrls);
  return new SpotQRuntime({
    quadStore: dataset.quadStore,
    sourceFiles: dataset.sourceFiles,
    sourceRevision: dataset.sourceRevision,
    sourceDigest: dataset.sourceDigest,
    sourceDatasetId: dataset.sourceDatasetId,
  });
}
