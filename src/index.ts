export { loadSparqlEndpointDataset } from "./bootstrap/loadSparqlEndpointDataset.js";
export {
  loadTurtleDataset,
  type LoadedDataset,
} from "./bootstrap/loadTurtleDataset.js";
export {
  createSpotQRuntimeFromSparqlEndpoints,
  createSpotQRuntimeFromTurtleFiles,
} from "./runtime/createSpotQRuntime.js";
export { createOxigraphQuadStore } from "./store/createOxigraphQuadStore.js";
export {
  createSpotQObservatoryApp,
  createSpotQSatellite,
  SPOT_Q_FS_ROUTE_PATH,
  startSpotQObservatoryServer,
} from "./satellite/index.js";
export {
  SPOT_QUERY_FUNCTIONS,
  SPOT_QUERY_PATTERNS,
  SPOTQ_DISTANCE_PROPERTIES,
  SPOTQ_INSIDE_DEFAULT_RESULT_LIMIT,
  SPOTQ_INSIDE_PROPERTIES,
  SPOTQ_NAMESPACE,
  SPOTQ_NEARBY_DEFAULT_CANDIDATE_LIMIT,
  SPOTQ_NEARBY_PROPERTIES,
  SPOTQ_TRANSFORMATION_MATRIX_PROPERTIES,
  SPOTQ_PREFIX,
} from "./vocab/vocabulary.js";
