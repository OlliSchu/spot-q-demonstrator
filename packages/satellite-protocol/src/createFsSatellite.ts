import type express from "express";

import { createFsFunctionExecutor } from "./executor/createFsFunctionExecutor.js";
import { createFsRouter } from "./http/createFsRouter.js";
import { deriveFsServiceDescription } from "./deriveFsServiceDescription.js";
import type {
  FsFunctionHandler,
  FsFunctionRegistry,
  FsPackageDefinition,
  FsPropertyFunctionHandler,
  FsQueryExecutor,
  FsServiceDescription,
} from "./types.js";

export interface FsSatelliteOptions<TContext = void> {
  /** Short package name, used in logs, errors, and the default route path. */
  packageName: string;
  /** Mount path for `mountFsSatellites`. Defaults to `/fs/<packageName>`. */
  routePath?: string;
  /** SPARQL prefixes accepted in incoming queries. */
  prefixes?: Record<string, string>;
  /** Scalar and table-valued function handlers. */
  handlers?: ReadonlyArray<FsFunctionHandler<TContext>>;
  /** Magic-predicate (property-function) handlers. */
  propertyFunctions?: ReadonlyArray<FsPropertyFunctionHandler<TContext>>;
  /** Shared context passed to every handler invocation. */
  context: TContext;
  /**
   * Optional service-description overrides (title, description, feature
   * IRIs, per-function detail overrides). Everything else is derived from
   * the handlers themselves.
   */
  serviceDescription?: FsServiceDescription;
  /** See FsRouteDefinition.errorBehavior. Defaults to "error". */
  errorBehavior?: "error" | "empty-bindings";
  /** See FsRouteDefinition.routeErrorMessage. */
  routeErrorMessage?: string;
  /** Extra fields for the `/health` response. */
  getHealth?(context: TContext): Record<string, unknown>;
}

export interface FsSatellite<TContext = void> {
  packageName: string;
  routePath: string;
  /** Express router serving `/` (query + service description) and `/health`. */
  router: express.Router;
  /** The underlying query executor, for direct/in-process evaluation. */
  executor: FsQueryExecutor<TContext>;
  /** The full package definition, for lower-level composition. */
  definition: FsPackageDefinition<TContext>;
  /** The derived (handler metadata + overrides) service description. */
  serviceDescription: FsServiceDescription;
}

/**
 * Uniqueness is enforced per invocation form: the same IRI may be registered
 * once as a scalar/table function AND once as a magic predicate (they live in
 * separate registries and are dispatched by syntax), but not twice within the
 * same form.
 */
function assertUniqueIris(kind: string, iris: string[]): void {
  const seen = new Set<string>();
  for (const iri of iris) {
    if (seen.has(iri)) {
      throw new Error(`Duplicate FS ${kind} registration for <${iri}>`);
    }
    seen.add(iri);
  }
}

/**
 * One-call setup for an FS satellite endpoint: builds the function registry,
 * executor, derived service description, route definition, and Express
 * router from a single options object.
 *
 * ```ts
 * const satellite = createFsSatellite({
 *   packageName: "geo",
 *   prefixes: { geoq: "https://example.org/geoq#" },
 *   handlers: [distanceHandler],
 *   context: {},
 * });
 * app.use(satellite.routePath, satellite.router);
 * ```
 */
export function createFsSatellite<TContext = void>(
  options: FsSatelliteOptions<TContext>,
): FsSatellite<TContext> {
  const registry: FsFunctionRegistry<TContext> = {
    handlers: options.handlers ?? [],
    propertyFunctions: options.propertyFunctions,
  };

  assertUniqueIris(
    "function",
    registry.handlers.map((handler) => handler.iri),
  );
  assertUniqueIris(
    "property-function",
    (registry.propertyFunctions ?? []).map((handler) => handler.predicateIri),
  );

  const executor = createFsFunctionExecutor({
    prefixes: options.prefixes ?? {},
    functionRegistry: registry,
    packageName: options.packageName,
  });

  const serviceDescription = deriveFsServiceDescription(
    registry,
    options.serviceDescription,
  );

  const definition: FsPackageDefinition<TContext> = {
    packageName: options.packageName,
    routePath: options.routePath ?? `/fs/${options.packageName}`,
    executeQuery: (queryText, context) => executor.execute(queryText, context),
    getServiceDescription: () => serviceDescription,
    getHealth: options.getHealth,
    errorBehavior: options.errorBehavior,
    routeErrorMessage: options.routeErrorMessage,
  };

  return {
    packageName: definition.packageName,
    routePath: definition.routePath,
    router: createFsRouter(definition, options.context),
    executor,
    definition,
    serviceDescription,
  };
}

/**
 * Mounts each satellite's router at its `routePath` on an Express app (or
 * parent router).
 */
export function mountFsSatellites(
  app: Pick<express.Application, "use">,
  satellites: ReadonlyArray<FsSatellite<any>>,
): void {
  for (const satellite of satellites) {
    app.use(satellite.routePath, satellite.router);
  }
}
