import type {
  FsRouteDefinition,
  FsServiceDescription,
  FsServiceDescriptionFunction,
} from "../types.js";
import { blankNode, literal, namedNode, termToString } from "../rdf.js";

const RDF_NAMESPACE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
const RDFS_NAMESPACE = "http://www.w3.org/2000/01/rdf-schema#";
const SD_NAMESPACE = "http://www.w3.org/ns/sparql-service-description#";
const FORMATS_NAMESPACE = "http://www.w3.org/ns/formats/";
const FS_NAMESPACE = "https://w3id.org/fs#";

const RDF_TYPE = namedNode(`${RDF_NAMESPACE}type`);
const RDFS_COMMENT = namedNode(`${RDFS_NAMESPACE}comment`);
const RDFS_LABEL = namedNode(`${RDFS_NAMESPACE}label`);
const RDFS_SEE_ALSO = namedNode(`${RDFS_NAMESPACE}seeAlso`);
const SD_ENDPOINT = namedNode(`${SD_NAMESPACE}endpoint`);
const SD_EXTENSION_FUNCTION = namedNode(`${SD_NAMESPACE}extensionFunction`);
const SD_FEATURE = namedNode(`${SD_NAMESPACE}feature`);
const SD_FUNCTION = namedNode(`${SD_NAMESPACE}Function`);
const SD_RESULT_FORMAT = namedNode(`${SD_NAMESPACE}resultFormat`);
const SD_SERVICE = namedNode(`${SD_NAMESPACE}Service`);
const FS_FUNCTION_KIND = namedNode(`${FS_NAMESPACE}functionKind`);
const FS_INPUT_TYPE = namedNode(`${FS_NAMESPACE}inputType`);
const FS_OUTPUT_TYPE = namedNode(`${FS_NAMESPACE}outputType`);
const FS_OUTPUT_NAME = namedNode(`${FS_NAMESPACE}outputName`);
const FS_FORM = namedNode(`${FS_NAMESPACE}form`);
const FS_USAGE = namedNode(`${FS_NAMESPACE}usage`);
const FS_PARAMETER = namedNode(`${FS_NAMESPACE}parameter`);
const FS_PARAMETER_PREDICATE = namedNode(`${FS_NAMESPACE}parameterPredicate`);
const FS_ROLE = namedNode(`${FS_NAMESPACE}role`);
const FS_DATATYPE = namedNode(`${FS_NAMESPACE}datatype`);
const FS_REQUIRED = namedNode(`${FS_NAMESPACE}required`);

const XSD_BOOLEAN = "http://www.w3.org/2001/XMLSchema#boolean";

const SPARQL_RESULTS_JSON_FORMAT = `${FORMATS_NAMESPACE}SPARQL_Results_JSON`;
const SPARQL_RESULTS_XML_FORMAT = `${FORMATS_NAMESPACE}SPARQL_Results_XML`;

type ServiceNode = ReturnType<typeof namedNode> | ReturnType<typeof blankNode>;
type ServiceObject = ServiceNode | ReturnType<typeof literal>;
type TripleLine = readonly [
  ServiceNode,
  ReturnType<typeof namedNode>,
  ServiceObject,
];

function uniqueIris(values: ReadonlyArray<string> | undefined): string[] {
  return [...new Set((values ?? []).filter(Boolean))].sort();
}

function mergeFunctionDetails(
  functionDetailsByIri:
    Readonly<Record<string, FsServiceDescriptionFunction>> | undefined,
): Record<
  string,
  FsServiceDescriptionFunction & { documentationIris?: string[] }
> {
  return Object.fromEntries(
    Object.entries(functionDetailsByIri ?? {}).map(([iri, details]) => [
      iri,
      {
        ...details,
        documentationIris: uniqueIris(details.documentationIris),
      },
    ]),
  );
}

function mergeServiceDescription(
  definition: FsRouteDefinition<unknown>,
  serviceDescription: FsServiceDescription | undefined,
): Required<Pick<FsServiceDescription, "resultFormatIris">> &
  Omit<FsServiceDescription, "resultFormatIris"> {
  return {
    title: serviceDescription?.title ?? `${definition.packageName} FS service`,
    description: serviceDescription?.description,
    documentationIris: uniqueIris(serviceDescription?.documentationIris),
    extensionFunctionIris: uniqueIris(
      serviceDescription?.extensionFunctionIris,
    ),
    featureIris: uniqueIris(serviceDescription?.featureIris),
    functionDetailsByIri: mergeFunctionDetails(
      serviceDescription?.functionDetailsByIri,
    ),
    resultFormatIris: uniqueIris([
      SPARQL_RESULTS_JSON_FORMAT,
      SPARQL_RESULTS_XML_FORMAT,
      ...(serviceDescription?.resultFormatIris ?? []),
    ]),
  };
}

/**
 * Query-string flag that requests the full contract (every extension function
 * with its parameters) rather than the slim endpoint description.
 */
export const FS_FULL_DESCRIPTION_PARAM = "contract";

/**
 * Path segment, relative to the endpoint, that serves the full contract.
 */
export const FS_CONTRACT_PATH = `?${FS_FULL_DESCRIPTION_PARAM}=1`;

export async function serializeFsServiceDescription<TContext>(options: {
  definition: FsRouteDefinition<TContext>;
  context: TContext;
  endpointUrl: string;
  /**
   * When false, only the service-level triples are emitted and the extension
   * functions are linked with `rdfs:seeAlso` instead of being inlined.
   *
   * A federation client dereferences the endpoint IRI only to learn *that* it
   * is a SPARQL service. Inlining every function turns that probe into a
   * kilobyte-scale parse on each federated query, so the default stays slim
   * and the full contract keeps its own URL.
   */
  includeExtensionFunctions?: boolean;
}): Promise<string> {
  const serviceDescription = mergeServiceDescription(
    options.definition,
    options.definition.getServiceDescription?.(options.context),
  );
  const includeExtensionFunctions = options.includeExtensionFunctions ?? false;
  const triples: TripleLine[] = [];
  const serviceNode = blankNode("service");

  triples.push([serviceNode, RDF_TYPE, SD_SERVICE]);
  triples.push([serviceNode, SD_ENDPOINT, namedNode(options.endpointUrl)]);

  if (!includeExtensionFunctions) {
    // The contract stays discoverable: one link to the document that lists
    // every extension function, plus the bare function IRIs so a client can
    // tell what this service offers without a second request.
    triples.push([
      serviceNode,
      RDFS_SEE_ALSO,
      namedNode(`${options.endpointUrl}${FS_CONTRACT_PATH}`),
    ]);
  }

  if (serviceDescription.title) {
    triples.push([serviceNode, RDFS_LABEL, literal(serviceDescription.title)]);
  }

  if (serviceDescription.description) {
    triples.push([
      serviceNode,
      RDFS_COMMENT,
      literal(serviceDescription.description),
    ]);
  }

  for (const iri of serviceDescription.documentationIris ?? []) {
    triples.push([serviceNode, RDFS_SEE_ALSO, namedNode(iri)]);
  }

  for (const iri of serviceDescription.resultFormatIris) {
    triples.push([serviceNode, SD_RESULT_FORMAT, namedNode(iri)]);
  }

  for (const iri of serviceDescription.featureIris ?? []) {
    triples.push([serviceNode, SD_FEATURE, namedNode(iri)]);
  }

  (serviceDescription.extensionFunctionIris ?? []).forEach(
    (iri, functionIndex) => {
      const functionNode = namedNode(iri);
      const functionDetails = serviceDescription.functionDetailsByIri?.[iri];
      triples.push([serviceNode, SD_EXTENSION_FUNCTION, functionNode]);

      if (!includeExtensionFunctions) {
        return;
      }

      triples.push([functionNode, RDF_TYPE, SD_FUNCTION]);

      if (functionDetails?.title) {
        triples.push([
          functionNode,
          RDFS_LABEL,
          literal(functionDetails.title),
        ]);
      }

      if (functionDetails?.description) {
        triples.push([
          functionNode,
          RDFS_COMMENT,
          literal(functionDetails.description),
        ]);
      }

      for (const documentationIri of functionDetails?.documentationIris ?? []) {
        triples.push([
          functionNode,
          RDFS_SEE_ALSO,
          namedNode(documentationIri),
        ]);
      }

      if (functionDetails?.kind) {
        triples.push([
          functionNode,
          FS_FUNCTION_KIND,
          literal(functionDetails.kind),
        ]);
      }

      for (const inputType of functionDetails?.inputs ?? []) {
        triples.push([functionNode, FS_INPUT_TYPE, literal(inputType)]);
      }

      for (const outputType of functionDetails?.outputs ?? []) {
        triples.push([functionNode, FS_OUTPUT_TYPE, literal(outputType)]);
      }

      for (const outputName of functionDetails?.outputNames ?? []) {
        triples.push([functionNode, FS_OUTPUT_NAME, literal(outputName)]);
      }

      if (functionDetails?.form) {
        triples.push([functionNode, FS_FORM, literal(functionDetails.form)]);
      }

      if (functionDetails?.usage) {
        triples.push([functionNode, FS_USAGE, literal(functionDetails.usage)]);
      }

      (functionDetails?.parameters ?? []).forEach(
        (parameter, parameterIndex) => {
          const parameterNode = blankNode(
            `param_${functionIndex}_${parameterIndex}`,
          );
          triples.push([functionNode, FS_PARAMETER, parameterNode]);
          triples.push([
            parameterNode,
            FS_PARAMETER_PREDICATE,
            namedNode(parameter.predicate),
          ]);
          triples.push([parameterNode, FS_ROLE, literal(parameter.role)]);
          if (parameter.datatype) {
            triples.push([
              parameterNode,
              FS_DATATYPE,
              literal(parameter.datatype),
            ]);
          }
          if (typeof parameter.required === "boolean") {
            triples.push([
              parameterNode,
              FS_REQUIRED,
              literal(
                parameter.required ? "true" : "false",
                namedNode(XSD_BOOLEAN),
              ),
            ]);
          }
          if (parameter.description) {
            triples.push([
              parameterNode,
              RDFS_COMMENT,
              literal(parameter.description),
            ]);
          }
        },
      );
    },
  );

  return `${triples
    .map(
      ([subject, predicate, object]) =>
        `${termToString(subject)} ${termToString(predicate)} ${termToString(object)} .`,
    )
    .join("\n")}\n`;
}
