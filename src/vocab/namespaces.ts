export const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
export const XSD_BOOLEAN = "http://www.w3.org/2001/XMLSchema#boolean";
export const XSD_DOUBLE = "http://www.w3.org/2001/XMLSchema#double";
export const GEO_WKT_LITERAL =
  "http://www.opengis.net/ont/geosparql#wktLiteral";
export const GOM_COLUMN_MAJOR_ARRAY = "https://w3id.org/gom#columnMajorArray";

/**
 * Pseudo-namespace for the spot-q FS extension functions. All functions this
 * satellite exposes live under this namespace so we never collide with the
 * SPOT vocabulary itself or a host engine's native function handling.
 */
export const SPOTQ_NAMESPACE =
  "https://design-computation-rwth.github.io/spot-demonstrator/spot-q#";

export const PREFIXES = {
  dcat: "http://www.w3.org/ns/dcat#",
  dcterms: "http://purl.org/dc/terms/",
  domhof: "https://example.org/domhof/",
  geo: "http://www.opengis.net/ont/geosparql#",
  gom: "https://w3id.org/gom#",
  rdf: "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
  spot: "https://w3id.org/spot#",
  "spot-q": SPOTQ_NAMESPACE,
  "spot-sg": "https://w3id.org/spot/sg#",
  xsd: "http://www.w3.org/2001/XMLSchema#",
} as const;
