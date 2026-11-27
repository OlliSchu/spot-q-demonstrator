import { Parser } from "sparqljs";

import type {
  FsFunctionCallExpression,
  FsFunctionRegistry,
  FsQueryExecutor,
  SolutionBinding,
  SparqlJsonResults,
} from "../types.js";
import type { RdfTerm } from "../rdf.js";
import { bindingsToSparqlJson } from "../sparqlJson.js";
import {
  applyOrdering,
  evaluateBindClause,
  evaluateFilterClause,
  evaluateStaticValueExpression,
  evaluateValuesClause,
  mergeBindings,
  projectVariables,
  termEquals,
  type ValueExpressionEvaluator,
} from "./selectEvaluation.js";
import { parseFsFunctionCall } from "./parseFsFunctionCall.js";

function isDebugEnabled(): boolean {
  return ["1", "true", "yes", "on"].includes(
    (process.env.FS_DEBUG ?? "").toLowerCase(),
  );
}

function logFsExecutor(
  packageLabel: string,
  details: Record<string, unknown>,
): void {
  if (!isDebugEnabled()) {
    return;
  }

  console.log(`[fs-exec:${packageLabel}]`, details);
}

function collectExpressionVariables(
  expression: any,
  variables = new Set<string>(),
): string[] {
  if (!expression) {
    return [...variables].sort();
  }

  if (
    expression.termType === "Variable" &&
    typeof expression.value === "string"
  ) {
    variables.add(expression.value);
    return [...variables].sort();
  }

  if (Array.isArray(expression.args)) {
    for (const argument of expression.args) {
      collectExpressionVariables(argument, variables);
    }
  }

  return [...variables].sort();
}

export function createFsFunctionExecutor<TContext>(options: {
  prefixes: Record<string, string>;
  functionRegistry: FsFunctionRegistry<TContext>;
  packageName?: string;
}): FsQueryExecutor<TContext> {
  const parser = new Parser({ prefixes: options.prefixes });
  const packageLabel = options.packageName ?? "FS package";

  const evaluateValueExpression: ValueExpressionEvaluator<TContext> = (
    expression,
    binding,
    context,
  ) => {
    const staticValue = evaluateStaticValueExpression(
      expression,
      binding,
      context,
    );
    if (staticValue) {
      return staticValue;
    }

    if (expression?.type !== "functionCall") {
      return null;
    }

    const functionIri = expression.function?.value;
    const functionHandler = options.functionRegistry.handlers.find(
      (handler) => handler.iri === functionIri,
    );
    // Table-valued functions cannot be used in scalar BIND/FILTER positions.
    if (!functionHandler || typeof functionHandler.evaluate !== "function") {
      return null;
    }

    const args = Array.isArray(expression.args)
      ? expression.args.map((arg: any) =>
          evaluateValueExpression(arg, binding, context),
        )
      : [];
    if (args.some((arg: RdfTerm | null) => arg === null)) {
      return null;
    }

    return functionHandler.evaluate(args as RdfTerm[], context);
  };

  const evaluateFunctionCall = (
    call: FsFunctionCallExpression,
    context: TContext,
  ): SparqlJsonResults => {
    const handler = options.functionRegistry.handlers.find(
      (candidate) => candidate.iri === call.functionIri,
    );
    if (!handler) {
      throw new Error(
        `${packageLabel}: unknown FS function <${call.functionIri}>`,
      );
    }

    const unresolved = call.args.find((arg) => arg.termType === "Variable");
    if (unresolved) {
      throw new Error(
        `${packageLabel}: unresolved variable ?${unresolved.value} in FS function call; the host must bind input arguments before delegating`,
      );
    }

    const kind = handler.kind ?? "scalar";
    const outputs = call.outputVariables;

    if (kind === "table") {
      if (
        handler.outputNames &&
        handler.outputNames.length !== outputs.length
      ) {
        throw new Error(
          `${packageLabel}: <${call.functionIri}> expects ${handler.outputNames.length} output variables but ${outputs.length} were provided`,
        );
      }
      if (typeof handler.evaluateTable !== "function") {
        throw new Error(
          `${packageLabel}: <${call.functionIri}> is declared table-valued but has no evaluateTable implementation`,
        );
      }

      const rows = handler.evaluateTable(call.args, context) ?? [];
      const bindings: SolutionBinding[] = rows.map((row) => {
        if (row.length !== outputs.length) {
          throw new Error(
            `${packageLabel}: <${call.functionIri}> returned ${row.length} values but ${outputs.length} output variables were requested`,
          );
        }
        const binding: SolutionBinding = {};
        outputs.forEach((name, index) => {
          binding[name] = row[index];
        });
        return binding;
      });

      logFsExecutor(packageLabel, {
        event: "function-call",
        function: call.functionIri,
        kind: "table",
        rowCount: bindings.length,
        variables: outputs,
      });

      return bindingsToSparqlJson(bindings, outputs);
    }

    if (outputs.length !== 1) {
      throw new Error(
        `${packageLabel}: scalar function <${call.functionIri}> must bind exactly one output variable`,
      );
    }
    if (typeof handler.evaluate !== "function") {
      throw new Error(
        `${packageLabel}: <${call.functionIri}> has no scalar evaluate implementation`,
      );
    }

    const value = handler.evaluate(call.args, context);
    const bindings: SolutionBinding[] =
      value === null ? [] : [{ [outputs[0]]: value }];

    logFsExecutor(packageLabel, {
      event: "function-call",
      function: call.functionIri,
      kind: "scalar",
      rowCount: bindings.length,
      variables: outputs,
    });

    return bindingsToSparqlJson(bindings, outputs);
  };

  /**
   * Evaluates the magic-predicate (property-function) patterns of a BGP
   * forwarded inside a SERVICE block, e.g.
   *
   *   ?entity geoq:nearby [ geoq:center ?probePoint ; geoq:radiusMeters 250.0 ;
   *                         geoq:limit 100 ; geoq:distance ?distance ] .
   *
   * A BGP may contain several such patterns; they are evaluated sequentially
   * and their solutions joined (shared variables act as join keys). Returns
   * null when the BGP contains no registered property-function head triple, so
   * the caller can fall back to its normal handling.
   */
  const evaluatePropertyFunctionBgp = (
    triples: any[],
    bindings: SolutionBinding[],
    context: TContext,
  ): SolutionBinding[] | null => {
    const propertyFunctions = options.functionRegistry.propertyFunctions ?? [];
    if (propertyFunctions.length === 0) {
      return null;
    }

    const headIndices = triples.flatMap((triple, index) =>
      triple?.predicate?.termType === "NamedNode" &&
      propertyFunctions.some(
        (candidate) => candidate.predicateIri === triple.predicate.value,
      )
        ? [index]
        : [],
    );
    if (headIndices.length === 0) {
      return null;
    }

    const consumed = new Set<number>(headIndices);
    const matches: Array<{
      handler: (typeof propertyFunctions)[number];
      match: { subject: RdfTerm; descriptor: Record<string, RdfTerm> };
    }> = [];

    for (const headIndex of headIndices) {
      const head = triples[headIndex];
      const handler = propertyFunctions.find(
        (candidate) => candidate.predicateIri === head.predicate.value,
      )!;

      const descriptorNode = head.object;
      if (
        descriptorNode?.termType !== "BlankNode" &&
        descriptorNode?.termType !== "Variable"
      ) {
        throw new Error(
          `${packageLabel}: <${handler.predicateIri}> expects a descriptor block as its object (e.g. '?subject <${handler.predicateIri}> [ ... ]')`,
        );
      }

      const descriptor: Record<string, RdfTerm> = {};
      let descriptorTripleCount = 0;

      triples.forEach((triple, index) => {
        if (
          consumed.has(index) ||
          !termEquals(triple.subject, descriptorNode)
        ) {
          return;
        }
        if (triple.predicate?.termType !== "NamedNode") {
          throw new Error(
            `${packageLabel}: <${handler.predicateIri}> descriptor predicates must be IRIs`,
          );
        }
        descriptor[triple.predicate.value] = triple.object as RdfTerm;
        descriptorTripleCount += 1;
        consumed.add(index);
      });

      // Some host engines (including Comunica 5.3) normalize the anonymous
      // descriptor node to a generated variable. Accept that equivalent form
      // only when the BGP also contains the variable's descriptor triples;
      // a bare object variable is not a descriptor block.
      if (
        descriptorNode.termType === "Variable" &&
        descriptorTripleCount === 0
      ) {
        throw new Error(
          `${packageLabel}: <${handler.predicateIri}> expects descriptor triples for ?${descriptorNode.value}`,
        );
      }

      matches.push({
        handler,
        match: { subject: head.subject as RdfTerm, descriptor },
      });
    }

    if (consumed.size !== triples.length) {
      throw new Error(
        `${packageLabel}: SERVICE block must contain only property-function patterns and their descriptors`,
      );
    }

    let output = bindings;

    for (const { handler, match } of matches) {
      const inputRows = output.length;
      const next: SolutionBinding[] = [];

      for (const binding of output) {
        const rows = handler.evaluate(match, binding, context) ?? [];
        for (const row of rows) {
          const merged = mergeBindings(binding, row);
          if (merged) {
            next.push(merged);
          }
        }
      }

      output = next;

      logFsExecutor(packageLabel, {
        event: "property-function",
        predicate: handler.predicateIri,
        inputRows,
        outputRows: output.length,
      });
    }

    return output;
  };

  const rejectUnsupportedModifiers = (parsedQuery: any): void => {
    if (parsedQuery.distinct) {
      throw new Error(`${packageLabel} does not support SELECT DISTINCT`);
    }
    if (typeof parsedQuery.offset === "number") {
      throw new Error(`${packageLabel} does not support OFFSET`);
    }
  };

  /**
   * Evaluates a nested `SELECT` (sub-select) clause. Per SPARQL semantics the
   * subquery is evaluated on its own, projected, and then joined against the
   * outer bindings.
   */
  const evaluateSubSelect = (
    subquery: any,
    outerBindings: SolutionBinding[],
    context: TContext,
  ): SolutionBinding[] => {
    if (subquery.queryType && subquery.queryType !== "SELECT") {
      throw new Error(
        `${packageLabel} only supports SELECT subqueries inside SERVICE`,
      );
    }
    rejectUnsupportedModifiers(subquery);

    let inner = evaluateWhereClauses(subquery.where ?? [], [{}], context);

    inner = applyOrdering(
      inner,
      subquery.order ?? [],
      context,
      evaluateValueExpression,
    );
    if (typeof subquery.limit === "number") {
      inner = inner.slice(0, subquery.limit);
    }

    // Project to the subquery's variable list (a wildcard keeps everything).
    const projected = projectVariables(subquery, inner);
    const projectedVars = projected.head.vars;
    inner = inner.map((binding) =>
      Object.fromEntries(
        Object.entries(binding).filter(([name]) =>
          projectedVars.includes(name),
        ),
      ),
    );

    const output: SolutionBinding[] = [];
    for (const outer of outerBindings) {
      for (const row of inner) {
        const merged = mergeBindings(outer, row);
        if (merged) {
          output.push(merged);
        }
      }
    }
    return output;
  };

  const evaluateWhereClauses = (
    whereClauses: any[],
    initialBindings: SolutionBinding[],
    context: TContext,
  ): SolutionBinding[] => {
    let bindings = initialBindings;

    for (const clause of whereClauses) {
      if (clause.type === "group") {
        const beforeCount = bindings.length;
        bindings = evaluateWhereClauses(
          clause.patterns ?? [],
          bindings,
          context,
        );
        logFsExecutor(packageLabel, {
          event: "clause",
          clauseType: "group",
          beforeCount,
          afterCount: bindings.length,
        });
        continue;
      }

      if (clause.type === "query") {
        const beforeCount = bindings.length;
        bindings = evaluateSubSelect(clause, bindings, context);
        logFsExecutor(packageLabel, {
          event: "clause",
          clauseType: "query",
          beforeCount,
          afterCount: bindings.length,
        });
        continue;
      }

      if (clause.type === "values") {
        const beforeCount = bindings.length;
        bindings = evaluateValuesClause(bindings, clause);
        const valueVariables = [
          ...new Set(
            (Array.isArray(clause.values) ? clause.values : []).flatMap(
              (row: Record<string, unknown>) => Object.keys(row ?? {}),
            ),
          ),
        ]
          .map((name) => {
            const variableName = String(name);
            return variableName.startsWith("?")
              ? variableName.slice(1)
              : variableName;
          })
          .sort();
        logFsExecutor(packageLabel, {
          event: "clause",
          clauseType: "values",
          beforeCount,
          afterCount: bindings.length,
          variables: valueVariables,
          rowCount: Array.isArray(clause.values) ? clause.values.length : 0,
        });
        continue;
      }

      if (clause.type === "bind") {
        const beforeCount = bindings.length;
        bindings = evaluateBindClause(
          bindings,
          clause,
          context,
          evaluateValueExpression,
        );
        logFsExecutor(packageLabel, {
          event: "clause",
          clauseType: "bind",
          beforeCount,
          afterCount: bindings.length,
          variables: collectExpressionVariables(clause.expression),
        });
        continue;
      }

      if (clause.type === "filter") {
        const beforeCount = bindings.length;
        bindings = evaluateFilterClause(
          bindings,
          clause,
          context,
          evaluateValueExpression,
        );
        logFsExecutor(packageLabel, {
          event: "clause",
          clauseType: "filter",
          beforeCount,
          afterCount: bindings.length,
          variables: collectExpressionVariables(clause.expression),
        });
        continue;
      }

      if (clause.type === "bgp" && clause.triples.length === 0) {
        logFsExecutor(packageLabel, {
          event: "clause",
          clauseType: "bgp",
          beforeCount: bindings.length,
          afterCount: bindings.length,
          note: "empty BGP skipped",
        });
        continue;
      }

      if (clause.type === "bgp") {
        const beforeCount = bindings.length;
        const propertyFunctionBindings = evaluatePropertyFunctionBgp(
          clause.triples,
          bindings,
          context,
        );
        if (propertyFunctionBindings) {
          bindings = propertyFunctionBindings;
          logFsExecutor(packageLabel, {
            event: "clause",
            clauseType: "bgp",
            beforeCount,
            afterCount: bindings.length,
            note: "property-function pattern",
          });
          continue;
        }

        throw new Error(
          `${packageLabel} only supports function-style queries (BIND/FILTER) or magic-predicate property functions inside SERVICE`,
        );
      }

      throw new Error(
        `Unsupported ${packageLabel} query clause type: ${clause.type}`,
      );
    }

    return bindings;
  };

  return {
    execute(queryText: string, context: TContext): SparqlJsonResults {
      const functionCall = parseFsFunctionCall(queryText, options.prefixes);
      if (functionCall) {
        logFsExecutor(packageLabel, {
          event: "execute-start",
          mode: "function-call",
          function: functionCall.functionIri,
          outputForm: functionCall.outputForm,
        });
        return evaluateFunctionCall(functionCall, context);
      }

      const parsedQuery = parser.parse(queryText);
      const whereClauses = (parsedQuery as any).where ?? [];

      logFsExecutor(packageLabel, {
        event: "execute-start",
        queryType: (parsedQuery as any).queryType,
        clauseTypes: whereClauses.map((clause: any) => clause.type),
      });

      if ((parsedQuery as any).queryType !== "SELECT") {
        throw new Error(`${packageLabel} only supports SELECT queries`);
      }
      rejectUnsupportedModifiers(parsedQuery);

      let bindings = evaluateWhereClauses(whereClauses, [{}], context);

      bindings = applyOrdering(
        bindings,
        (parsedQuery as any).order ?? [],
        context,
        evaluateValueExpression,
      );

      if (typeof (parsedQuery as any).limit === "number") {
        bindings = bindings.slice(0, (parsedQuery as any).limit);
      }

      const results = projectVariables(parsedQuery, bindings);

      logFsExecutor(packageLabel, {
        event: "execute-finish",
        rowCount: results.results.bindings.length,
        variables: results.head.vars,
      });

      return results;
    },
  };
}
