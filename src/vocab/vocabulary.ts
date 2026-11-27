import { SPOTQ_NAMESPACE } from "./namespaces.js";

export const SPOTQ_PREFIX = "spot-q";
export { SPOTQ_NAMESPACE };

export const SPOT_QUERY_FUNCTIONS = {
  distance: `${SPOTQ_NAMESPACE}distance`,
  distanceHorizontally: `${SPOTQ_NAMESPACE}distanceHorizontally`,
  distanceVertically: `${SPOTQ_NAMESPACE}distanceVertically`,
  absolutePosition: `${SPOTQ_NAMESPACE}absolutePosition`,
  intersects: `${SPOTQ_NAMESPACE}intersects`,
  touches: `${SPOTQ_NAMESPACE}touches`,
  overlaps: `${SPOTQ_NAMESPACE}overlaps`,
  inside: `${SPOTQ_NAMESPACE}inside`,
  within: `${SPOTQ_NAMESPACE}within`,
  contains: `${SPOTQ_NAMESPACE}contains`,
  equals: `${SPOTQ_NAMESPACE}equals`,
  disconnected: `${SPOTQ_NAMESPACE}disconnected`,
  nearby: `${SPOTQ_NAMESPACE}nearby`,
  transformationMatrix: `${SPOTQ_NAMESPACE}transformationMatrix`,
} as const;

/** Descriptor predicates shared by the distance magic-predicate forms. */
export const SPOTQ_DISTANCE_PROPERTIES = {
  target: `${SPOTQ_NAMESPACE}target`,
  value: `${SPOTQ_NAMESPACE}value`,
} as const;

/**
 * Descriptor predicates for `spot-q:transformationMatrix`.
 *
 * `spot-q:root`, which `spot-q:nearby` also accepts, names the frame that the
 * result is resolved in. It need not be a scene root: a space that appears in
 * more than one tree, such as a sheet in a document and in the asset, can be
 * named directly. Without it, each space uses its placement with the highest
 * priority.
 */
export const SPOTQ_TRANSFORMATION_MATRIX_PROPERTIES = {
  target: `${SPOTQ_NAMESPACE}target`,
  value: `${SPOTQ_NAMESPACE}value`,
  root: `${SPOTQ_NAMESPACE}root`,
} as const;

/** Descriptor predicates shared by the relation property functions. */
export const SPOTQ_INSIDE_PROPERTIES = {
  target: `${SPOTQ_NAMESPACE}target`,
  limit: `${SPOTQ_NAMESPACE}limit`,
} as const;

export const SPOTQ_INSIDE_DEFAULT_RESULT_LIMIT = 100;

/** Default overfetch candidate limit for table-valued nearby searches. */
export const SPOTQ_NEARBY_DEFAULT_CANDIDATE_LIMIT = 100;

/**
 * Descriptor predicates for the `spot-q:nearby` magic-predicate form:
 *
 *   ?space spot-q:nearby [ spot-q:center ?origin ; spot-q:radius 2.5 ;
 *                          spot-q:limit 100 ; spot-q:value ?distance ] .
 */
export const SPOTQ_NEARBY_PROPERTIES = {
  center: `${SPOTQ_NAMESPACE}center`,
  radius: `${SPOTQ_NAMESPACE}radius`,
  limit: `${SPOTQ_NAMESPACE}limit`,
  value: `${SPOTQ_NAMESPACE}value`,
  root: `${SPOTQ_NAMESPACE}root`,
} as const;

export const SPOT_QUERY_PATTERNS = [
  "Relative transformations and bulk source-to-root matrices via ?source spot-q:transformationMatrix [ spot-q:target ?target ; spot-q:value ?matrix ]",
  "Shortest 3D AABB clearance via ?source spot-q:distance [ spot-q:target ?target ; spot-q:value ?distance ]",
  "Horizontal XY AABB clearance via ?source spot-q:distanceHorizontally [ spot-q:target ?target ; spot-q:value ?distance ]",
  "Vertical Z AABB clearance via ?source spot-q:distanceVertically [ spot-q:target ?target ; spot-q:value ?distance ]",
  "Contained-space search via ?space spot-q:inside [ spot-q:target ?container ; spot-q:limit 100 ]",
  "Range queries via BIND + FILTER inside SERVICE with ORDER BY outside",
  "Nearest-neighbor and k-nearest via BIND + ORDER BY + LIMIT",
  "Absolute-position debugging via BIND(spot-q:absolutePosition(...)) inside SERVICE",
  "AABB relation checks via BIND(spot-q:intersects(...)) and related RCC-style predicates inside SERVICE",
  "Index-backed neighbor search via table-valued spot-q:nearby(?center, radius, limit) AS (?space ?distance)",
  "Index-backed neighbor search via the standard-SPARQL magic predicate ?space spot-q:nearby [ spot-q:center ... ; spot-q:value ?distance ]",
] as const;
