import type {
  FsFunctionRegistry,
  FsServiceDescription,
  FsServiceDescriptionFunction,
} from "./types.js";

/**
 * Derives a service description from the metadata already declared on the
 * registry's handlers, so functions never have to be described twice.
 *
 * - Scalar/table function handlers publish their `kind`, declared input and
 *   output types, output names, and any human-readable metadata
 *   (`title`, `description`, `documentationIris`, `usage`).
 * - Property-function handlers publish as `form: "magic-predicate"` with
 *   their declared descriptor `parameters`.
 *
 * `overrides` is merged on top: top-level fields replace the derived values,
 * `extensionFunctionIris` are unioned, and `functionDetailsByIri` entries are
 * merged per IRI (override fields win per field).
 */
export function deriveFsServiceDescription<TContext>(
  registry: FsFunctionRegistry<TContext>,
  overrides?: FsServiceDescription,
): FsServiceDescription {
  const functionDetailsByIri: Record<string, FsServiceDescriptionFunction> = {};

  for (const handler of registry.handlers) {
    functionDetailsByIri[handler.iri] = {
      title: handler.title,
      description: handler.description,
      documentationIris: handler.documentationIris,
      kind: handler.kind ?? "scalar",
      inputs: handler.inputTypes,
      outputs: handler.outputTypes,
      outputNames: handler.outputNames,
      form: (handler.kind ?? "scalar") === "table" ? "function-call" : "scalar",
      usage: handler.usage,
    };
  }

  for (const handler of registry.propertyFunctions ?? []) {
    // An IRI may also be registered as a scalar/table function; keep that
    // entry's declared types and merge the magic-predicate details on top.
    const existing = functionDetailsByIri[handler.predicateIri];
    const derived: FsServiceDescriptionFunction = {
      title: handler.title,
      description: handler.description,
      documentationIris: handler.documentationIris,
      kind: "table",
      form: "magic-predicate",
      usage: handler.usage,
      parameters: handler.parameters,
    };
    functionDetailsByIri[handler.predicateIri] = {
      ...existing,
      ...Object.fromEntries(
        Object.entries(derived).filter(([, value]) => value !== undefined),
      ),
    };
  }

  for (const [iri, details] of Object.entries(
    overrides?.functionDetailsByIri ?? {},
  )) {
    const derived = functionDetailsByIri[iri] ?? {};
    functionDetailsByIri[iri] = Object.fromEntries(
      Object.entries({ ...derived, ...details }).filter(
        ([, value]) => value !== undefined,
      ),
    );
  }

  return {
    ...overrides,
    extensionFunctionIris: [
      ...new Set([
        ...Object.keys(functionDetailsByIri),
        ...(overrides?.extensionFunctionIris ?? []),
      ]),
    ].sort(),
    functionDetailsByIri,
  };
}
