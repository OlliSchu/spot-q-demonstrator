import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { Store as OxigraphStore } from "oxigraph";
import type { QuadStore } from "@spot-demonstrator/spatial-core";

import { createOxigraphQuadStore } from "../store/createOxigraphQuadStore.js";

export interface LoadedDataset {
  store: OxigraphStore;
  quadStore: QuadStore;
  sourceFiles: string[];
  sourceRevision?: number;
  sourceDigest?: string;
  sourceDatasetId?: string;
}

export async function loadTurtleDataset(
  filePaths: string[],
): Promise<LoadedDataset> {
  const store = new OxigraphStore();

  for (const filePath of filePaths) {
    const contents = await readFile(filePath, "utf8");
    store.load(contents, {
      format: "text/turtle",
      base_iri: pathToFileURL(filePath).href,
    });
  }

  return {
    store,
    quadStore: createOxigraphQuadStore(store),
    sourceFiles: [...filePaths],
  };
}
