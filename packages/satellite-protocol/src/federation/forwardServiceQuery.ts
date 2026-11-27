import { sparqlJsonToBindings } from "../sparqlJson.js";
import { termToString } from "../rdf.js";
import { mergeBindings } from "../executor/selectEvaluation.js";
import type {
  LocalServiceQueryHandlers,
  SolutionBinding,
  SparqlJsonResults,
} from "../types.js";

const SERVICE_ROW_VARIABLE_BASE = "__fsRowIdx";

function serializeExpression(expression: any): string {
  if (!expression) {
    throw new Error("Missing expression in SERVICE clause");
  }

  if (
    expression.termType === "Variable" ||
    expression.termType === "NamedNode" ||
    expression.termType === "Literal"
  ) {
    return serializeParsedTerm(expression);
  }

  if (expression.type === "functionCall") {
    const args = Array.isArray(expression.args)
      ? expression.args.map((arg: any) => serializeExpression(arg)).join(", ")
      : "";
    return `${serializeParsedTerm(expression.function)}(${args})`;
  }

  if (expression.type === "operation") {
    const args = Array.isArray(expression.args) ? expression.args : [];
    if (args.length === 1) {
      return `${expression.operator}${serializeExpression(args[0])}`;
    }
    if (args.length === 2) {
      return `(${serializeExpression(args[0])} ${expression.operator} ${serializeExpression(args[1])})`;
    }
  }

  throw new Error(
    `Unsupported SERVICE expression: ${JSON.stringify(expression)}`,
  );
}

function serializeParsedTerm(term: any): string {
  if (term?.termType === "Variable") {
    return `?${term.value}`;
  }

  if (term?.termType === "NamedNode" || term?.termType === "Literal") {
    return termToString(term);
  }

  throw new Error(`Unsupported SERVICE term: ${JSON.stringify(term)}`);
}

function collectExpressionVariables(
  expression: any,
  variables = new Set<string>(),
): Set<string> {
  if (!expression) {
    return variables;
  }

  if (
    expression.termType === "Variable" &&
    typeof expression.value === "string"
  ) {
    variables.add(expression.value);
    return variables;
  }

  if (expression.type === "functionCall") {
    if (Array.isArray(expression.args)) {
      for (const argument of expression.args) {
        collectExpressionVariables(argument, variables);
      }
    }
    return variables;
  }

  if (expression.type === "operation" && Array.isArray(expression.args)) {
    for (const argument of expression.args) {
      collectExpressionVariables(argument, variables);
    }
  }

  return variables;
}

function collectPatternInputVariables(patterns: any[]): string[] {
  const variables = new Set<string>();

  for (const pattern of patterns) {
    if (pattern.type === "bgp") {
      for (const triple of pattern.triples ?? []) {
        for (const term of [triple.subject, triple.predicate, triple.object]) {
          if (term?.termType === "Variable" && typeof term.value === "string") {
            variables.add(term.value);
          }
        }
      }
      continue;
    }

    if (pattern.type === "bind" || pattern.type === "filter") {
      collectExpressionVariables(pattern.expression, variables);
      continue;
    }
  }

  return [...variables].sort();
}

function createServiceRowVariable(bindings: SolutionBinding[]): string {
  let candidate = SERVICE_ROW_VARIABLE_BASE;
  let suffix = 1;

  while (bindings.some((binding) => candidate in binding)) {
    candidate = `${SERVICE_ROW_VARIABLE_BASE}${suffix}`;
    suffix += 1;
  }

  return candidate;
}

function serializeValuesClause(
  bindings: SolutionBinding[],
  serviceRowVariable: string,
  inputVariables: string[],
): string {
  const variables = [serviceRowVariable, ...inputVariables];
  const rows = bindings.map((binding, rowIndex) => {
    const entries = [
      String(rowIndex),
      ...inputVariables.map((variable) => {
        const value = binding[variable];
        if (value?.termType === "BlankNode") {
          // Blank nodes are scoped to the local dataset and are not legal in
          // a VALUES clause; they cannot cross the SERVICE boundary.
          throw new Error(
            `Cannot forward blank-node binding ?${variable} to a SERVICE endpoint`,
          );
        }
        return value ? termToString(value) : "UNDEF";
      }),
    ];
    return `(${entries.join(" ")})`;
  });

  return `VALUES (${variables.map((variable) => `?${variable}`).join(" ")}) {\n  ${rows.join("\n  ")}\n}`;
}

function mergeServiceResults(
  payload: SparqlJsonResults,
  bindings: SolutionBinding[],
  serviceRowVariable: string,
): SolutionBinding[] {
  const serviceBindings = sparqlJsonToBindings(payload);

  return serviceBindings.flatMap((serviceBinding) => {
    const rowIndexTerm = serviceBinding[serviceRowVariable];
    const rowIndex = Number.parseInt(rowIndexTerm?.value ?? "", 10);
    if (
      !Number.isInteger(rowIndex) ||
      rowIndex < 0 ||
      rowIndex >= bindings.length
    ) {
      throw new Error(
        `SERVICE response is missing a valid ?${serviceRowVariable} row identifier`,
      );
    }

    const { [serviceRowVariable]: _rowId, ...serviceResult } = serviceBinding;
    const merged = mergeBindings(bindings[rowIndex], serviceResult);
    return merged ? [merged] : [];
  });
}

function serializePatterns(patterns: any[]): string {
  const serializedPatterns: string[] = [];

  for (const pattern of patterns) {
    if (pattern.type === "bgp") {
      serializedPatterns.push(
        ...pattern.triples.map(
          (triple: any) =>
            `${serializeParsedTerm(triple.subject)} ${serializeParsedTerm(triple.predicate)} ${serializeParsedTerm(triple.object)} .`,
        ),
      );
      continue;
    }

    if (pattern.type === "bind") {
      serializedPatterns.push(
        `BIND(${serializeExpression(pattern.expression)} AS ?${pattern.variable.value})`,
      );
      continue;
    }

    if (pattern.type === "filter") {
      serializedPatterns.push(
        `FILTER(${serializeExpression(pattern.expression)})`,
      );
      continue;
    }

    throw new Error(`Unsupported SERVICE pattern type: ${pattern.type}`);
  }

  return serializedPatterns.join("\n");
}

export async function forwardServiceQuery(
  endpointUrl: string,
  patterns: any[],
  bindings: SolutionBinding[],
  localServiceHandlers?: LocalServiceQueryHandlers,
): Promise<SolutionBinding[]> {
  if (bindings.length === 0) {
    return [];
  }

  const inputVariables = collectPatternInputVariables(patterns).filter(
    (variable) => bindings.some((binding) => variable in binding),
  );
  const serviceRowVariable = createServiceRowVariable(bindings);
  const valuesClause = serializeValuesClause(
    bindings,
    serviceRowVariable,
    inputVariables,
  );
  const patternBlock = serializePatterns(patterns);
  const queryText = `SELECT * WHERE {\n${valuesClause}\n${patternBlock}\n}`;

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
    const payload = await localServiceHandler(queryText);
    return mergeServiceResults(payload, bindings, serviceRowVariable);
  }

  const response = await fetch(endpointUrl, {
    method: "POST",
    headers: {
      "content-type": "application/sparql-query",
      accept: "application/sparql-results+json",
    },
    body: queryText,
  });

  if (!response.ok) {
    throw new Error(`SERVICE request failed with status ${response.status}`);
  }

  const payload = (await response.json()) as SparqlJsonResults;
  return mergeServiceResults(payload, bindings, serviceRowVariable);
}
