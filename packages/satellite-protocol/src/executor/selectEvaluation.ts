import { bindingsToSparqlJson } from "../sparqlJson.js";
import type { SolutionBinding, SparqlJsonResults } from "../types.js";
import type { RdfTerm } from "../rdf.js";

export type ValueExpressionEvaluator<TContext> = (
  expression: any,
  binding: SolutionBinding,
  context: TContext,
) => RdfTerm | null;

type GroupPatternExpressionEvaluator = (
  expression: any,
  binding: SolutionBinding,
) => boolean;

function resolveGroupPatternExpressionEvaluator(
  context: unknown,
): GroupPatternExpressionEvaluator | null {
  if (!context || typeof context !== "object") {
    return null;
  }

  const candidate = (context as { evaluateGroupPatternExpression?: unknown })
    .evaluateGroupPatternExpression;

  return typeof candidate === "function"
    ? (candidate as GroupPatternExpressionEvaluator)
    : null;
}

function isNamedNode(term: any): boolean {
  return term?.termType === "NamedNode";
}

function isVariable(term: any): boolean {
  return term?.termType === "Variable";
}

function isLiteral(term: any): boolean {
  return term?.termType === "Literal";
}

export function termEquals(left: any, right: any): boolean {
  return (
    left?.termType === right?.termType &&
    left?.value === right?.value &&
    left?.language === right?.language &&
    left?.datatype?.value === right?.datatype?.value
  );
}

export function bindTerm(
  binding: SolutionBinding,
  target: any,
  value: RdfTerm,
): SolutionBinding | null {
  if (isVariable(target)) {
    const existing = binding[target.value];
    if (existing && !termEquals(existing, value)) {
      return null;
    }
    return { ...binding, [target.value]: value };
  }

  if (isNamedNode(target) || isLiteral(target)) {
    return termEquals(target, value) ? binding : null;
  }

  return null;
}

export function mergeBindings(
  left: SolutionBinding,
  right: SolutionBinding,
): SolutionBinding | null {
  const merged: SolutionBinding = { ...left };

  for (const [variable, value] of Object.entries(right)) {
    const existing = merged[variable];
    if (existing && !termEquals(existing, value)) {
      return null;
    }
    merged[variable] = value;
  }

  return merged;
}

export function evaluateValuesClause(
  initialBindings: SolutionBinding[],
  valuesClause: any,
): SolutionBinding[] {
  const rows = Array.isArray(valuesClause?.values) ? valuesClause.values : [];
  if (rows.length === 0) {
    return initialBindings;
  }

  const output: SolutionBinding[] = [];

  for (const binding of initialBindings) {
    for (const row of rows) {
      if (!row || typeof row !== "object") {
        continue;
      }

      const rowBinding: SolutionBinding = {};
      let isCompatible = true;

      for (const [variableKey, term] of Object.entries(row)) {
        if (!term) {
          continue;
        }

        const variableName = variableKey.startsWith("?")
          ? variableKey.slice(1)
          : variableKey;
        const merged = bindTerm(
          rowBinding,
          { termType: "Variable", value: variableName },
          term as RdfTerm,
        );
        if (!merged) {
          isCompatible = false;
          break;
        }
        Object.assign(rowBinding, merged);
      }

      if (!isCompatible) {
        continue;
      }

      const merged = mergeBindings(binding, rowBinding);
      if (merged) {
        output.push(merged);
      }
    }
  }

  return output;
}

const XSD_NAMESPACE = "http://www.w3.org/2001/XMLSchema#";

const NUMERIC_XSD_TYPES = new Set(
  [
    "integer",
    "decimal",
    "double",
    "float",
    "long",
    "int",
    "short",
    "byte",
    "nonNegativeInteger",
    "nonPositiveInteger",
    "negativeInteger",
    "positiveInteger",
    "unsignedLong",
    "unsignedInt",
    "unsignedShort",
    "unsignedByte",
  ].map((local) => `${XSD_NAMESPACE}${local}`),
);

export function parseNumericLiteral(term: any): number | null {
  if (!isLiteral(term) || !NUMERIC_XSD_TYPES.has(term.datatype?.value)) {
    return null;
  }

  // Number() rejects trailing garbage ("5abc"), unlike parseFloat.
  const parsed = Number(term.value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function evaluateStaticValueExpression<TContext>(
  expression: any,
  binding: SolutionBinding,
  _context: TContext,
): RdfTerm | null {
  if (!expression) {
    return null;
  }

  if (isVariable(expression)) {
    return binding[expression.value] ?? null;
  }

  if (isNamedNode(expression) || isLiteral(expression)) {
    return expression as RdfTerm;
  }

  return null;
}

export function evaluateBooleanExpression<TContext>(
  expression: any,
  binding: SolutionBinding,
  context: TContext,
  evaluateValueExpression: ValueExpressionEvaluator<TContext>,
): boolean {
  if (!expression) {
    return false;
  }

  if (expression.type === "operation") {
    const args = Array.isArray(expression.args) ? expression.args : [];

    if (
      expression.operator === "exists" ||
      expression.operator === "notexists"
    ) {
      if (args.length !== 1) {
        return false;
      }

      const evaluateGroupPatternExpression =
        resolveGroupPatternExpressionEvaluator(context);
      if (!evaluateGroupPatternExpression) {
        return false;
      }

      const exists = evaluateGroupPatternExpression(args[0], binding);
      return expression.operator === "exists" ? exists : !exists;
    }

    if (expression.operator === "&&") {
      return args.every((arg: any) =>
        evaluateBooleanExpression(
          arg,
          binding,
          context,
          evaluateValueExpression,
        ),
      );
    }

    if (expression.operator === "||") {
      return args.some((arg: any) =>
        evaluateBooleanExpression(
          arg,
          binding,
          context,
          evaluateValueExpression,
        ),
      );
    }

    if (args.length !== 2) {
      return false;
    }

    const left = evaluateValueExpression(args[0], binding, context);
    const right = evaluateValueExpression(args[1], binding, context);
    if (!left || !right) {
      return false;
    }

    const leftNumber = parseNumericLiteral(left);
    const rightNumber = parseNumericLiteral(right);

    if (leftNumber !== null && rightNumber !== null) {
      if (expression.operator === "=") {
        return leftNumber === rightNumber;
      }
      if (expression.operator === "!=") {
        return leftNumber !== rightNumber;
      }
      if (expression.operator === "<") {
        return leftNumber < rightNumber;
      }
      if (expression.operator === "<=") {
        return leftNumber <= rightNumber;
      }
      if (expression.operator === ">") {
        return leftNumber > rightNumber;
      }
      if (expression.operator === ">=") {
        return leftNumber >= rightNumber;
      }
    }

    if (expression.operator === "=") {
      return termEquals(left, right);
    }

    if (expression.operator === "!=") {
      return !termEquals(left, right);
    }
  }

  return false;
}

export function evaluateBindClause<TContext>(
  initialBindings: SolutionBinding[],
  bindClause: any,
  context: TContext,
  evaluateValueExpression: ValueExpressionEvaluator<TContext>,
): SolutionBinding[] {
  const output: SolutionBinding[] = [];

  for (const binding of initialBindings) {
    const value = evaluateValueExpression(
      bindClause.expression,
      binding,
      context,
    );

    // Per SPARQL semantics, an erroring BIND expression leaves the variable
    // unbound but keeps the row (same for a rebinding conflict).
    const extended = value
      ? bindTerm(binding, bindClause.variable, value)
      : null;
    output.push(extended ?? binding);
  }

  return output;
}

export function evaluateFilterClause<TContext>(
  initialBindings: SolutionBinding[],
  filterClause: any,
  context: TContext,
  evaluateValueExpression: ValueExpressionEvaluator<TContext>,
): SolutionBinding[] {
  return initialBindings.filter((binding) =>
    evaluateBooleanExpression(
      filterClause.expression,
      binding,
      context,
      evaluateValueExpression,
    ),
  );
}

export function applyOrdering<TContext>(
  bindings: SolutionBinding[],
  orderClauses: any[],
  context: TContext,
  evaluateValueExpression: ValueExpressionEvaluator<TContext>,
): SolutionBinding[] {
  if (!Array.isArray(orderClauses) || orderClauses.length === 0) {
    return bindings;
  }

  return [...bindings].sort((left, right) => {
    for (const clause of orderClauses) {
      const leftValue = evaluateValueExpression(
        clause.expression,
        left,
        context,
      );
      const rightValue = evaluateValueExpression(
        clause.expression,
        right,
        context,
      );
      const leftNumber = leftValue ? parseNumericLiteral(leftValue) : null;
      const rightNumber = rightValue ? parseNumericLiteral(rightValue) : null;

      let comparison = 0;
      if (leftNumber !== null && rightNumber !== null) {
        comparison = leftNumber - rightNumber;
      } else {
        const leftText = leftValue?.value ?? "";
        const rightText = rightValue?.value ?? "";
        comparison = leftText.localeCompare(rightText);
      }

      if (comparison !== 0) {
        return clause.descending ? -comparison : comparison;
      }
    }

    return 0;
  });
}

export function projectVariables(
  parsedQuery: any,
  bindings: SolutionBinding[],
): SparqlJsonResults {
  if (
    Array.isArray(parsedQuery.variables) &&
    parsedQuery.variables.some((term: any) => term?.expression)
  ) {
    throw new Error(
      "SELECT expression projections (expr AS ?var) are not supported; use BIND inside the WHERE clause",
    );
  }

  const variables = Array.isArray(parsedQuery.variables)
    ? parsedQuery.variables
        .filter(
          (term: any) =>
            typeof term !== "string" && term?.termType === "Variable",
        )
        .map((term: any) => term.value)
    : [];

  const projectedVars =
    variables.length > 0
      ? variables
      : [
          ...new Set(bindings.flatMap((binding) => Object.keys(binding))),
        ].sort();
  return bindingsToSparqlJson(bindings, projectedVars);
}
