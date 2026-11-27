import type { SparqlJsonBindingValue, SparqlJsonResult } from "../types.js";

const SPARQL_RESULTS_XML_NAMESPACE = "http://www.w3.org/2005/sparql-results#";

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function serializeBindingValue(
  name: string,
  value: SparqlJsonBindingValue,
): string {
  if (value.type === "uri") {
    return `<binding name="${escapeXml(name)}"><uri>${escapeXml(value.value)}</uri></binding>`;
  }

  if (value.type === "bnode") {
    return `<binding name="${escapeXml(name)}"><bnode>${escapeXml(value.value)}</bnode></binding>`;
  }

  const attributes = value["xml:lang"]
    ? ` xml:lang="${escapeXml(value["xml:lang"])}"`
    : value.datatype
      ? ` datatype="${escapeXml(value.datatype)}"`
      : "";
  return `<binding name="${escapeXml(name)}"><literal${attributes}>${escapeXml(value.value)}</literal></binding>`;
}

/**
 * Serializes a result in the W3C "SPARQL Query Results XML Format", the
 * counterpart to the SPARQL JSON results format for stores that request
 * `application/sparql-results+xml`.
 */
export function serializeSparqlXmlResults(result: SparqlJsonResult): string {
  const head = result.head.vars
    .map((name) => `<variable name="${escapeXml(name)}"/>`)
    .join("");

  const body =
    "boolean" in result
      ? `<boolean>${result.boolean}</boolean>`
      : `<results>${result.results.bindings
          .map(
            (row) =>
              `<result>${Object.entries(row)
                .map(([name, value]) => serializeBindingValue(name, value))
                .join("")}</result>`,
          )
          .join("")}</results>`;

  return `<?xml version="1.0"?>\n<sparql xmlns="${SPARQL_RESULTS_XML_NAMESPACE}"><head>${head}</head>${body}</sparql>\n`;
}
