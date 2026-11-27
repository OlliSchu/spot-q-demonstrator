import { createSpotQObservatoryApp } from "./app.js";

export interface SpotQObservatoryCliOptions {
  datasetPaths?: string[];
  datasetEndpoints?: string[];
  port: number;
}

export async function startSpotQObservatoryServer(
  options: SpotQObservatoryCliOptions,
): Promise<void> {
  const { app } = await createSpotQObservatoryApp({
    datasetPaths: options.datasetPaths,
    datasetEndpoints: options.datasetEndpoints,
    reloadIntervalMs: Number.parseInt(
      process.env.SPOTQ_RELOAD_INTERVAL_MS ?? "0",
      10,
    ),
  });

  await new Promise<void>((resolve, reject) => {
    const server = app.listen(options.port, () => {
      console.log(
        `spot-q observatory listening on http://localhost:${options.port}/fs/spot-q`,
      );
      resolve();
    });

    server.on("error", reject);
  });
}
