import { sparqlJsonToBindings } from "../sparqlJson.js";
import { termToString } from "../rdf.js";
import { mergeBindings } from "../executor/selectEvaluation.js";
import type { RdfTerm } from "../rdf.js";
import type {
  FsFunctionCallExpression,
  LocalServiceQueryHandlers,
  SolutionBinding,
  SparqlJsonResults,
} from "../types.js";

// Unambiguous join separator: cannot occur inside a serialized SPARQL term.
const ARG_GROUP_SEPARATOR = "\u0001";

function resolveArguments(
  call: FsFunctionCallExpression,
  binding: SolutionBinding,
): RdfTerm[] | null {
  const resolved: RdfTerm[] = [];

  for (const arg of call.args) {
    if (arg.termType === "Variable") {
      const value = binding[arg.value];
      // Unbound rows cannot join; blank nodes are scoped to the local dataset
      // and cannot legally appear in the serialized call sent to the endpoint.
      if (!value || value.termType === "BlankNode") {
        return null;
      }
      resolved.push(value);
      continue;
    }
    resolved.push(arg);
  }

  return resolved;
}

function serializeFunctionCallBody(
  call: FsFunctionCallExpression,
  resolvedArgs: RdfTerm[],
): string {
  const args = resolvedArgs.map((arg) => termToString(arg)).join(", ");
  const outputs =
    call.outputForm === "table"
      ? `(${call.outputVariables.map((variable) => `?${variable}`).join(" ")})`
      : `?${call.outputVariables[0]}`;
  return `<${call.functionIri}>(${args}) AS ${outputs}`;
}

async function requestFunctionRows(
  endpointUrl: string,
  body: string,
  localServiceHandlers?: LocalServiceQueryHandlers,
): Promise<SolutionBinding[]> {
  const endpointPath = (() => {
    try {
      return new URL(endpointUrl).pathname;
    } catch {
      return null;
    }
  })();

  const localServiceHandler = endpointPath
    ? localServiceHandlers?.get(endpointPath)
    : undefined;
  if (localServiceHandler) {
    const payload = await localServiceHandler(body);
    return sparqlJsonToBindings(payload);
  }

  const response = await fetch(endpointUrl, {
    method: "POST",
    headers: {
      "content-type": "application/sparql-query",
      accept: "application/sparql-results+json",
    },
    body,
  });

  if (!response.ok) {
    throw new Error(`SERVICE request failed with status ${response.status}`);
  }

  const payload = (await response.json()) as SparqlJsonResults;
  return sparqlJsonToBindings(payload);
}

/**
 * Host-side execution of an FS pseudo-SPARQL function call
 * (`FunctionCall AS Variable` or `FunctionCall AS (Variable+)`) delegated to an
 * FS SERVICE endpoint.
 *
 * Variable arguments are resolved from the current input bindings before the
 * call, so the FS layer receives a single concrete invocation per distinct
 * argument tuple (never once per candidate triple). Each returned row is joined
 * back against its originating input binding, giving normal SPARQL solution
 * mappings — scalar calls yield one row per input, table-valued calls yield
 * zero or more rows per input.
 */
export async function forwardFsFunctionCall(options: {
  endpointUrl: string;
  call: FsFunctionCallExpression;
  bindings: SolutionBinding[];
  localServiceHandlers?: LocalServiceQueryHandlers;
}): Promise<SolutionBinding[]> {
  const { endpointUrl, call, bindings, localServiceHandlers } = options;
  if (bindings.length === 0) {
    return [];
  }

  // Group input bindings by their resolved argument tuple so the FS layer is
  // invoked once per distinct input (and exactly once for constant arguments).
  const groups = new Map<
    string,
    { resolvedArgs: RdfTerm[]; bindings: SolutionBinding[] }
  >();

  for (const binding of bindings) {
    const resolvedArgs = resolveArguments(call, binding);
    if (!resolvedArgs) {
      // A required input variable is unbound for this row: it cannot join.
      continue;
    }

    const key = resolvedArgs
      .map((arg) => termToString(arg))
      .join(ARG_GROUP_SEPARATOR);
    const existing = groups.get(key);
    if (existing) {
      existing.bindings.push(binding);
    } else {
      groups.set(key, { resolvedArgs, bindings: [binding] });
    }
  }

  const output: SolutionBinding[] = [];

  for (const group of groups.values()) {
    const body = serializeFunctionCallBody(call, group.resolvedArgs);
    const rows = await requestFunctionRows(
      endpointUrl,
      body,
      localServiceHandlers,
    );

    for (const inputBinding of group.bindings) {
      for (const row of rows) {
        const merged = mergeBindings(inputBinding, row);
        if (merged) {
          output.push(merged);
        }
      }
    }
  }

  return output;
}
