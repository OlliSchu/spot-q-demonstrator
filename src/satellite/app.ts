import express from "express";
import cors from "cors";
import { mountFsSatellites } from "@spot-demonstrator/satellite-protocol";

import {
  createSpotQRuntimeFromSparqlEndpoints,
  createSpotQRuntimeFromTurtleFiles,
} from "../runtime/createSpotQRuntime.js";
import { createSpotQSatellite } from "./registry.js";
import type { SpotQRuntime } from "@spot-demonstrator/spatial-core";

/**
 * Builds the deployable Express app: bootstraps the spot-q runtime from
 * local Turtle files or from SPARQL endpoints (e.g. a GraphDB repository),
 * then mounts the spot-q satellite at /fs/spot-q (query endpoint, service
 * description, and health).
 */
export async function createSpotQObservatoryApp(options: {
  datasetPaths?: string[];
  datasetEndpoints?: string[];
  /**
   * How often to compare the dataset digest of the first endpoint with the
   * loaded one, in milliseconds. When it changes, as when the graph gateway
   * switches projects, the runtime is rebuilt from the endpoints. Zero, the
   * default, never reloads.
   */
  reloadIntervalMs?: number;
}) {
  const datasetPaths = options.datasetPaths ?? [];
  const datasetEndpoints = options.datasetEndpoints ?? [];

  if (datasetPaths.length === 0 && datasetEndpoints.length === 0) {
    throw new Error(
      "No dataset source configured: provide datasetPaths or datasetEndpoints.",
    );
  }
  if (datasetPaths.length > 0 && datasetEndpoints.length > 0) {
    throw new Error(
      "Configure either datasetPaths or datasetEndpoints, not both.",
    );
  }

  const runtime =
    datasetEndpoints.length > 0
      ? await createSpotQRuntimeFromSparqlEndpoints(datasetEndpoints)
      : await createSpotQRuntimeFromTurtleFiles(datasetPaths);
  // The satellite and its routes are built per runtime and swapped whole on
  // a reload, so a request is always answered from one consistent dataset.
  const mounted = (current: SpotQRuntime) => {
    const currentSatellite = createSpotQSatellite(current);
    const router = express();
    mountFsSatellites(router, [currentSatellite]);
    return { runtime: current, satellite: currentSatellite, router };
  };
  let active = mounted(runtime);
  const satellite = active.satellite;
  const app = express();

  // The observatory is a read-only query service intended to be callable
  // from browser applications on other origins. This also handles the
  // OPTIONS preflight triggered by application/sparql-query requests.
  app.use(cors());

  // Deployment-level health at the root, in addition to the satellite's own
  // /fs/spot-q/health.
  app.get("/health", (_request, response) => {
    response.json({
      ok: true,
      deployment: "observatory",
      package: active.satellite.packageName,
      spaces: active.runtime.getAllSpaces().length,
      indexed: active.runtime.index.size,
      sourceFiles: active.runtime.sourceFiles,
      sourceRevision: active.runtime.sourceRevision,
      sourceDigest: active.runtime.sourceDigest,
      sourceDatasetId: active.runtime.sourceDatasetId,
    });
  });

  app.use((request, response, next) => active.router(request, response, next));

  const reloadIntervalMs = options.reloadIntervalMs ?? 0;
  let stopReloading = () => {};
  if (reloadIntervalMs > 0 && datasetEndpoints.length > 0) {
    let reloading = false;
    const timer = setInterval(async () => {
      if (reloading) return;
      reloading = true;
      try {
        const response = await fetch(new URL("/health", datasetEndpoints[0]));
        if (!response.ok) {
          throw new Error(`health check returned ${response.status}`);
        }
        const health = (await response.json()) as {
          sourceDigest?: unknown;
          datasetDigest?: unknown;
        };
        // Read the digest in the same order as loadSparqlEndpointDataset.
        const digest =
          typeof health.sourceDigest === "string"
            ? health.sourceDigest
            : health.datasetDigest;
        if (
          typeof digest === "string" &&
          digest !== active.runtime.sourceDigest
        ) {
          const next =
            await createSpotQRuntimeFromSparqlEndpoints(datasetEndpoints);
          active = mounted(next);
          console.log(
            `spot-q reloaded ${next.sourceDatasetId ?? "the dataset"}: ` +
              `${next.getAllSpaces().length} spaces`,
          );
        }
      } catch (error) {
        console.error(
          `spot-q reload check failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        reloading = false;
      }
    }, reloadIntervalMs);
    timer.unref();
    stopReloading = () => clearInterval(timer);
  }

  return {
    app,
    get runtime() {
      return active.runtime;
    },
    satellite,
    stopReloading,
  };
}
