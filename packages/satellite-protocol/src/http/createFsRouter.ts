import express from "express";

import {
  FS_FULL_DESCRIPTION_PARAM,
  serializeFsServiceDescription,
} from "./serializeFsServiceDescription.js";
import { serializeSparqlXmlResults } from "./serializeSparqlXmlResults.js";
import type {
  FsRouteDefinition,
  SparqlJsonBooleanResult,
  SparqlJsonResult,
  SparqlJsonResults,
} from "../types.js";

// Federated clients push their bindings into the query body. Comunica sends
// one VALUES block per bind-join block, which passes the 100kB Express default
// for a few thousand bindings. A rejected body makes the client retry with
// smaller blocks, which turns one request into hundreds.
const FS_BODY_LIMIT = "32mb";

function isDebugEnabled(): boolean {
  return ["1", "true", "yes", "on"].includes(
    (process.env.FS_DEBUG ?? "").toLowerCase(),
  );
}

function isFullQueryDebugEnabled(): boolean {
  return ["1", "true", "yes", "on"].includes(
    (process.env.FS_DEBUG_FULL_QUERY ?? "").toLowerCase(),
  );
}

function getFirstString(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }

  if (Array.isArray(value)) {
    const first = value.find((entry) => typeof entry === "string");
    return typeof first === "string" ? first : undefined;
  }

  return undefined;
}

export function extractQuery(request: express.Request): {
  queryText: string;
  source:
    "query-param" | "form-body" | "raw-form-body" | "raw-body" | "missing";
} {
  const queryParam = getFirstString(request.query.query);
  if (queryParam) {
    return { queryText: queryParam, source: "query-param" };
  }

  if (typeof request.body === "string" && request.body.trim()) {
    const contentType = (request.headers["content-type"] ?? "").toLowerCase();
    if (contentType.includes("application/x-www-form-urlencoded")) {
      const params = new URLSearchParams(request.body);
      const formQuery = params.get("query");
      if (formQuery) {
        return { queryText: formQuery, source: "raw-form-body" };
      }
    }

    return { queryText: request.body, source: "raw-body" };
  }

  if (request.body && typeof request.body === "object") {
    const formQuery = getFirstString(
      (request.body as Record<string, unknown>).query,
    );
    if (formQuery) {
      return { queryText: formQuery, source: "form-body" };
    }
  }

  return { queryText: "", source: "missing" };
}

function logFsRequest(
  definition: FsRouteDefinition<unknown>,
  details: Record<string, unknown>,
): void {
  if (!isDebugEnabled()) {
    return;
  }

  console.log(`[fs:${definition.packageName}]`, details);
}

function getEndpointUrl(request: express.Request): string {
  const protocol = request.protocol;
  const host = request.get("host");
  const requestPath =
    request.originalUrl.split("?")[0] || request.baseUrl || "/";
  return host ? `${protocol}://${host}${requestPath}` : requestPath;
}

function isBooleanResult(
  result: SparqlJsonResult,
): result is SparqlJsonBooleanResult {
  return "boolean" in result;
}

function isSelectResult(result: SparqlJsonResult): result is SparqlJsonResults {
  return "results" in result;
}

const SPARQL_RESULTS_JSON = "application/sparql-results+json";
const SPARQL_RESULTS_XML = "application/sparql-results+xml";

function negotiateResultFormat(
  request: express.Request,
): typeof SPARQL_RESULTS_JSON | typeof SPARQL_RESULTS_XML {
  const preferred = request.accepts([SPARQL_RESULTS_JSON, SPARQL_RESULTS_XML]);
  return preferred === SPARQL_RESULTS_XML
    ? SPARQL_RESULTS_XML
    : SPARQL_RESULTS_JSON;
}

function sendResults(
  response: express.Response,
  results: SparqlJsonResult,
  format: typeof SPARQL_RESULTS_JSON | typeof SPARQL_RESULTS_XML,
): void {
  if (format === SPARQL_RESULTS_XML) {
    response.type(SPARQL_RESULTS_XML).send(serializeSparqlXmlResults(results));
    return;
  }
  response.type(SPARQL_RESULTS_JSON).json(results);
}

const EMPTY_RESULTS: SparqlJsonResults = {
  head: { vars: [] },
  results: { bindings: [] },
};

export function createFsRouter<TContext>(
  definition: FsRouteDefinition<TContext>,
  context: TContext,
) {
  const router = express.Router();

  router.use(express.urlencoded({ extended: false, limit: FS_BODY_LIMIT }));
  router.use(
    express.text({
      limit: FS_BODY_LIMIT,
      type: ["application/sparql-query", "text/*"],
    }),
  );

  router.get("/health", (_request, response) => {
    response.json({
      ok: true,
      package: definition.packageName,
      ...(definition.getHealth ? definition.getHealth(context) : {}),
    });
  });

  // The service description only changes with the endpoint URL and the
  // requested form, so it is serialized once per combination instead of on
  // every federated query that dereferences this endpoint.
  const serviceDescriptionCache = new Map<string, string>();

  router.get("/", async (request, response, next) => {
    const { queryText } = extractQuery(request);
    if (queryText) {
      next();
      return;
    }

    const endpointUrl = getEndpointUrl(request);
    const includeExtensionFunctions =
      request.query[FS_FULL_DESCRIPTION_PARAM] !== undefined;
    const cacheKey = `${includeExtensionFunctions ? "full" : "slim"} ${endpointUrl}`;

    let turtle = serviceDescriptionCache.get(cacheKey);
    if (turtle === undefined) {
      turtle = await serializeFsServiceDescription({
        definition,
        context,
        endpointUrl,
        includeExtensionFunctions,
      });
      serviceDescriptionCache.set(cacheKey, turtle);
    }

    logFsRequest(definition, {
      event: "service-description",
      method: request.method,
      path: request.originalUrl,
      endpointUrl,
      form: includeExtensionFunctions ? "full" : "slim",
    });

    response.type("text/turtle").send(turtle);
  });

  router.all("/", async (request, response) => {
    const { queryText, source } = extractQuery(request);

    logFsRequest(definition, {
      event: "request",
      method: request.method,
      path: request.originalUrl,
      contentType: request.headers["content-type"] ?? null,
      querySource: source,
      queryPreview: queryText.slice(0, 200),
      queryLength: queryText.length,
      ...(isFullQueryDebugEnabled() ? { queryText } : {}),
    });

    if (!queryText) {
      response.status(400).json({ error: "Missing SPARQL query" });
      return;
    }

    const resultFormat = negotiateResultFormat(request);

    try {
      const results = await definition.executeQuery(queryText, context);
      logFsRequest(definition, {
        event: "response",
        method: request.method,
        path: request.originalUrl,
        resultType: isBooleanResult(results) ? "boolean" : "bindings",
        resultFormat,
        rowCount: isSelectResult(results)
          ? results.results.bindings.length
          : null,
        variables: results.head.vars,
        boolean: isBooleanResult(results) ? results.boolean : null,
      });
      sendResults(response, results, resultFormat);
    } catch (error) {
      logFsRequest(definition, {
        event: "error",
        method: request.method,
        path: request.originalUrl,
        contentType: request.headers["content-type"] ?? null,
        querySource: source,
        queryPreview: queryText.slice(0, 200),
        queryLength: queryText.length,
        ...(isFullQueryDebugEnabled() ? { queryText } : {}),
        error: error instanceof Error ? error.message : String(error),
        errorBehavior: definition.errorBehavior ?? "error",
      });

      if (definition.errorBehavior === "empty-bindings") {
        sendResults(response, EMPTY_RESULTS, resultFormat);
        return;
      }

      response.status(400).json({
        error:
          definition.routeErrorMessage ??
          (error instanceof Error
            ? error.message
            : `Failed to execute ${definition.packageName} FS query`),
      });
    }
  });

  return router;
}
