import type { RdfTerm } from "./rdf.js";

export type BindingValue = RdfTerm;
export type SolutionBinding = Record<string, BindingValue>;

export type LocalServiceQueryHandler = (
  queryText: string,
) => Promise<SparqlJsonResults> | SparqlJsonResults;

export type LocalServiceQueryHandlers = ReadonlyMap<
  string,
  LocalServiceQueryHandler
>;

export interface SparqlJsonBindingValue {
  type: "uri" | "literal" | "bnode";
  value: string;
  datatype?: string;
  "xml:lang"?: string;
}

export interface SparqlJsonResults {
  head: {
    vars: string[];
  };
  results: {
    bindings: Array<Record<string, SparqlJsonBindingValue>>;
  };
}

export interface SparqlJsonBooleanResult {
  head: {
    vars: string[];
  };
  boolean: boolean;
}

export type SparqlJsonResult = SparqlJsonResults | SparqlJsonBooleanResult;

export type FsFunctionKind = "scalar" | "table";

export interface FsFunctionHandler<TContext> {
  iri: string;
  /** Defaults to "scalar" when omitted. */
  kind?: FsFunctionKind;
  /** Human-readable name, published in the service description. */
  title?: string;
  /** Human-readable summary, published in the service description. */
  description?: string;
  /** Documentation links, published in the service description. */
  documentationIris?: ReadonlyArray<string>;
  /** Copy-pasteable SERVICE usage template, published in the service description. */
  usage?: string;
  /** Declared output names for table-valued functions (used for validation). */
  outputNames?: ReadonlyArray<string>;
  /** Declared input datatypes/term kinds, for service-description metadata. */
  inputTypes?: ReadonlyArray<string>;
  /** Declared output datatypes/term kinds, for service-description metadata. */
  outputTypes?: ReadonlyArray<string>;
  /** Scalar evaluation: one result term per call (or null when inapplicable). */
  evaluate?(args: RdfTerm[], context: TContext): RdfTerm | null;
  /**
   * Table-valued evaluation: zero or more rows, each an ordered tuple aligned
   * with the function's declared outputs.
   */
  evaluateTable?(args: RdfTerm[], context: TContext): RdfTerm[][] | null;
}

export type FsFunctionCallOutputForm = "scalar" | "table";

/**
 * Parsed representation of the FS pseudo-SPARQL function-call grammar:
 *
 *   FunctionCall "AS" Variable
 *   FunctionCall "AS" "(" Variable+ ")"
 */
export interface FsFunctionCallExpression {
  functionIri: string;
  args: RdfTerm[];
  outputVariables: string[];
  outputForm: FsFunctionCallOutputForm;
}

/**
 * A matched magic-predicate (property-function) pattern inside a SERVICE BGP:
 *
 *   ?subject <predicateIri> [ <descriptorPredicate> <object> ; ... ] .
 *
 * `subject` is the head triple's subject term (typically an output variable).
 * `descriptor` maps each descriptor predicate IRI to its object term; descriptor
 * objects may be variables (to bind as outputs) or bound/literal inputs. The
 * descriptor node itself may arrive as a generated variable when a host engine
 * normalizes the anonymous blank node before SERVICE delegation.
 */
export interface FsPropertyFunctionMatch {
  subject: RdfTerm;
  descriptor: Record<string, RdfTerm>;
}

/**
 * Handler for a table-valued function exposed as a standard-SPARQL magic
 * predicate. This is the GraphDB-compatible delegation form: the host engine
 * parses and forwards the BGP unchanged, and the handler returns zero or more
 * solution rows that the host joins against the rest of the graph.
 */
export interface FsPropertyFunctionHandler<TContext> {
  predicateIri: string;
  /** Human-readable name, published in the service description. */
  title?: string;
  /** Human-readable summary, published in the service description. */
  description?: string;
  /** Documentation links, published in the service description. */
  documentationIris?: ReadonlyArray<string>;
  /** Copy-pasteable SERVICE usage template, published in the service description. */
  usage?: string;
  /** Descriptor parameters, published in the service description. */
  parameters?: ReadonlyArray<FsServiceDescriptionParameter>;
  evaluate(
    match: FsPropertyFunctionMatch,
    binding: SolutionBinding,
    context: TContext,
  ): SolutionBinding[] | null;
}

export interface FsFunctionRegistry<TContext> {
  handlers: ReadonlyArray<FsFunctionHandler<TContext>>;
  propertyFunctions?: ReadonlyArray<FsPropertyFunctionHandler<TContext>>;
}

export interface FsQueryExecutor<TContext> {
  execute(
    queryText: string,
    context: TContext,
  ): SparqlJsonResult | Promise<SparqlJsonResult>;
}

/** How a function is invoked inside an FS SERVICE block. */
export type FsServiceDescriptionForm =
  "scalar" | "function-call" | "magic-predicate";

/**
 * A named parameter of a magic-predicate function: a descriptor predicate IRI
 * plus its role/datatype/whether it is required, so consumers can discover how
 * to write the SERVICE pattern.
 */
export interface FsServiceDescriptionParameter {
  predicate: string;
  role: "input" | "output";
  datatype?: string;
  required?: boolean;
  description?: string;
}

export interface FsServiceDescriptionFunction {
  title?: string;
  description?: string;
  documentationIris?: ReadonlyArray<string>;
  kind?: FsFunctionKind;
  inputs?: ReadonlyArray<string>;
  outputs?: ReadonlyArray<string>;
  outputNames?: ReadonlyArray<string>;
  /** Invocation form (e.g. "magic-predicate" for the GraphDB-native nearby). */
  form?: FsServiceDescriptionForm;
  /** A copy-pasteable usage template for the SERVICE block. */
  usage?: string;
  /** Descriptor parameters for the magic-predicate form. */
  parameters?: ReadonlyArray<FsServiceDescriptionParameter>;
}

export interface FsServiceDescription {
  title?: string;
  description?: string;
  documentationIris?: ReadonlyArray<string>;
  extensionFunctionIris?: ReadonlyArray<string>;
  featureIris?: ReadonlyArray<string>;
  functionDetailsByIri?: Readonly<Record<string, FsServiceDescriptionFunction>>;
  resultFormatIris?: ReadonlyArray<string>;
}

export interface FsRouteDefinition<TContext> {
  packageName: string;
  executeQuery(
    queryText: string,
    context: TContext,
  ): SparqlJsonResult | Promise<SparqlJsonResult>;
  getHealth?(context: TContext): Record<string, unknown>;
  getServiceDescription?(context: TContext): FsServiceDescription;
  /** When set, replaces the thrown error's message in HTTP error responses. */
  routeErrorMessage?: string;
  /**
   * Failure behaviour for query execution errors (FS contract):
   * - "error" (default): respond with HTTP 400 and an error message. Some
   *   stores abort the whole outer query when a SERVICE call fails.
   * - "empty-bindings": respond with HTTP 200 and an empty result set, so the
   *   outer query continues with no solutions from this satellite (mirrors
   *   SERVICE SILENT semantics regardless of store behaviour).
   */
  errorBehavior?: "error" | "empty-bindings";
}

export interface FsPackageDefinition<
  TContext,
> extends FsRouteDefinition<TContext> {
  routePath: string;
}
