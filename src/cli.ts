#!/usr/bin/env node

import path from "node:path";

import { startSpotQObservatoryServer } from "./satellite/server.js";

interface ParsedCliArgs {
  command: string | null;
  datasetPaths: string[];
  datasetEndpoints: string[];
  port: number;
}

function printUsage(): void {
  console.error(
    "Usage: tsx src/cli.ts observatory [<sparql-url>] [<port>] [--path <ttl>] [--endpoint <sparql-url>] [--port <number>]",
  );
}

function assertHttpUrl(endpoint: URL, argument: string): string {
  if (endpoint.protocol !== "http:" && endpoint.protocol !== "https:") {
    throw new Error(`Invalid SPARQL endpoint URL: ${argument}`);
  }
  return argument;
}

function parseCliArgs(argv: string[], cwd: string): ParsedCliArgs {
  const [command, ...rest] = argv;
  const datasetPaths: string[] = [];
  const datasetEndpoints: string[] = [];
  let port = Number.parseInt(process.env.SPOTQ_OBSERVATORY_PORT ?? "4001", 10);

  for (let index = 0; index < rest.length; index += 1) {
    const argument = rest[index];

    if (!argument.startsWith("-")) {
      if (/^\d+$/.test(argument)) {
        const parsedPort = Number.parseInt(argument, 10);
        if (parsedPort <= 0) {
          throw new Error(`Invalid port: ${argument}`);
        }
        port = parsedPort;
        continue;
      }

      let endpoint: URL;
      try {
        endpoint = new URL(argument);
      } catch {
        throw new Error(`Unknown argument: ${argument}`);
      }
      datasetEndpoints.push(assertHttpUrl(endpoint, argument));
      continue;
    }

    if (argument === "--path") {
      const value = rest[index + 1];
      if (!value) {
        throw new Error("Missing value for --path");
      }
      datasetPaths.push(path.resolve(cwd, value));
      index += 1;
      continue;
    }

    if (argument === "--endpoint") {
      const value = rest[index + 1];
      if (!value) {
        throw new Error("Missing value for --endpoint");
      }
      let endpoint: URL;
      try {
        endpoint = new URL(value);
      } catch {
        throw new Error(`Invalid SPARQL endpoint URL: ${value}`);
      }
      datasetEndpoints.push(assertHttpUrl(endpoint, value));
      index += 1;
      continue;
    }

    if (argument === "--port") {
      const value = rest[index + 1];
      if (!value) {
        throw new Error("Missing value for --port");
      }
      const parsedPort = Number.parseInt(value, 10);
      if (!Number.isInteger(parsedPort) || parsedPort <= 0) {
        throw new Error(`Invalid port: ${value}`);
      }
      port = parsedPort;
      index += 1;
      continue;
    }

    throw new Error(`Unknown argument: ${argument}`);
  }

  const envDatasetPaths = process.env.SPOTQ_DATASET_PATHS
    ? process.env.SPOTQ_DATASET_PATHS.split(",")
        .map((value) => path.resolve(cwd, value.trim()))
        .filter(Boolean)
    : [];

  const envDatasetEndpoints = process.env.SPOTQ_DATASET_ENDPOINTS
    ? process.env.SPOTQ_DATASET_ENDPOINTS.split(",")
        .map((value) => value.trim())
        .filter(Boolean)
    : [];

  return {
    command: command ?? null,
    datasetPaths: datasetPaths.length > 0 ? datasetPaths : envDatasetPaths,
    datasetEndpoints:
      datasetEndpoints.length > 0 ? datasetEndpoints : envDatasetEndpoints,
    port,
  };
}

async function main(): Promise<void> {
  const invocationCwd = process.env.INIT_CWD ?? process.cwd();
  const parsedArgs = parseCliArgs(process.argv.slice(2), invocationCwd);

  if (parsedArgs.command !== "observatory") {
    printUsage();
    process.exitCode = 1;
    return;
  }

  if (
    parsedArgs.datasetPaths.length === 0 &&
    parsedArgs.datasetEndpoints.length === 0
  ) {
    throw new Error(
      "Missing dataset source. Provide --path <ttl> / SPOTQ_DATASET_PATHS " +
        "or <sparql-url> / --endpoint <sparql-url> / SPOTQ_DATASET_ENDPOINTS.",
    );
  }

  await startSpotQObservatoryServer({
    datasetPaths: parsedArgs.datasetPaths,
    datasetEndpoints: parsedArgs.datasetEndpoints,
    port: parsedArgs.port,
  });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
