import {
  createFsSatellite,
  type FsFunctionHandler,
  type FsFunctionRegistry,
  type FsPropertyFunctionMatch,
  type FsPropertyFunctionHandler,
  type FsSatellite,
  type LiteralTerm,
  type NamedNodeTerm,
  type RdfTerm,
  type SolutionBinding,
} from "@spot-demonstrator/satellite-protocol";

import { SpotQRuntime, type Vec3 } from "@spot-demonstrator/spatial-core";
import { GEO_WKT_LITERAL, PREFIXES } from "../vocab/namespaces.js";
import {
  booleanLiteral,
  columnMajorArrayLiteral,
  doubleLiteral,
  namedNodeTerm,
  wktLiteral,
} from "../rdfTerms.js";
import {
  SPOT_QUERY_FUNCTIONS,
  SPOTQ_DISTANCE_PROPERTIES,
  SPOTQ_INSIDE_DEFAULT_RESULT_LIMIT,
  SPOTQ_INSIDE_PROPERTIES,
  SPOTQ_NEARBY_DEFAULT_CANDIDATE_LIMIT,
  SPOTQ_NEARBY_PROPERTIES,
  SPOTQ_TRANSFORMATION_MATRIX_PROPERTIES,
} from "../vocab/vocabulary.js";

const SPOT_DOC_IRI = "https://w3id.org/spot";

export const SPOT_Q_FS_ROUTE_PATH = "/fs/spot-q";
const SPOT_Q_SERVICE_TITLE = "spot-q FS service";
const SPOT_Q_SERVICE_DESCRIPTION =
  "Restricted delegated spatial extension-function service over normalized SPOT scene data (AABB clearances, RCC-style relations, and index-backed neighbor search).";

function isNamedNode(term: RdfTerm): term is NamedNodeTerm {
  return term.termType === "NamedNode";
}

function isLiteral(term: RdfTerm): term is LiteralTerm {
  return term.termType === "Literal";
}

function parseSpaceId(term: RdfTerm): string | null {
  return isNamedNode(term) ? term.value : null;
}

function parseWktPoint(term: RdfTerm): Vec3 | null {
  if (!isLiteral(term) || term.datatype?.value !== GEO_WKT_LITERAL) {
    return null;
  }

  const match = term.value.match(
    /^POINT(?:\s+Z)?\s*\(([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\)$/i,
  );
  if (!match) {
    return null;
  }

  const [, xValue, yValue, zValue] = match;
  const x = Number.parseFloat(xValue);
  const y = Number.parseFloat(yValue);
  const z = Number.parseFloat(zValue);

  if (![x, y, z].every((value) => Number.isFinite(value))) {
    return null;
  }

  return { x, y, z };
}

/** A spatial operand is either a space IRI or a WKT POINT (Z) literal. */
function parseSpatialOperand(term: RdfTerm): string | Vec3 | null {
  return parseSpaceId(term) ?? parseWktPoint(term);
}

/**
 * Whether an operand names a space that the scene does not know. The engine
 * places an unknown space at the origin, so a typo or an IRI from another
 * dataset would give plausible but wrong results. The satellite treats such
 * an operand as having no extent: no relation holds and no distance exists.
 */
function isUnknownSpace(
  runtime: SpotQRuntime,
  operand: string | Vec3 | null,
): boolean {
  return typeof operand === "string" && !runtime.scene.entities.has(operand);
}

function parseNumericArgument(term: RdfTerm): number | null {
  if (!isLiteral(term)) {
    return null;
  }

  const parsed = Number.parseFloat(term.value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Resolves a descriptor term against the current solution: variables are looked
 * up in the binding (the host pushes inputs such as ?origin via VALUES),
 * everything else is taken as-is.
 */
function resolveBoundTerm(
  term: RdfTerm | undefined,
  binding: SolutionBinding,
): RdfTerm | null {
  if (!term) {
    return null;
  }
  if (term.termType === "Variable") {
    return binding[term.value] ?? null;
  }
  return term;
}

function createBinarySpacePredicateHandler(
  iri: string,
  title: string,
  description: string,
  evaluate: (
    runtime: SpotQRuntime,
    leftSpaceId: string,
    rightSpaceId: string,
  ) => boolean,
): FsFunctionHandler<SpotQRuntime> {
  return {
    iri,
    kind: "scalar",
    title,
    description,
    documentationIris: [SPOT_DOC_IRI],
    inputTypes: ["iri", "iri"],
    outputTypes: ["xsd:boolean"],
    evaluate(args, runtime) {
      if (args.length !== 2) {
        return null;
      }

      const leftSpaceId = parseSpaceId(args[0]);
      const rightSpaceId = parseSpaceId(args[1]);
      if (
        !leftSpaceId ||
        !rightSpaceId ||
        isUnknownSpace(runtime, leftSpaceId) ||
        isUnknownSpace(runtime, rightSpaceId)
      ) {
        return null;
      }

      return booleanLiteral(evaluate(runtime, leftSpaceId, rightSpaceId));
    },
  };
}

function createDistancePropertyFunctionHandler(
  predicateIri: string,
  title: string,
  description: string,
  evaluate: (
    runtime: SpotQRuntime,
    source: string | Vec3,
    target: string | Vec3,
  ) => number,
): FsPropertyFunctionHandler<SpotQRuntime> {
  return {
    predicateIri,
    title,
    description,
    documentationIris: [SPOT_DOC_IRI],
    usage: `?source <${predicateIri}> [ spot-q:target ?target ; spot-q:value ?distance ] .`,
    parameters: [
      {
        predicate: SPOTQ_DISTANCE_PROPERTIES.target,
        role: "input",
        datatype: "iri | geo:wktLiteral",
        required: true,
        description: "Target space IRI or world-space WKT POINT (Z) literal.",
      },
      {
        predicate: SPOTQ_DISTANCE_PROPERTIES.value,
        role: "output",
        datatype: "xsd:double",
        required: false,
        description: "Computed clearance distance in scene length units.",
      },
    ],
    evaluate(match, binding, runtime) {
      const sourceTerm = resolveBoundTerm(match.subject, binding);
      const targetTerm = resolveBoundTerm(
        match.descriptor[SPOTQ_DISTANCE_PROPERTIES.target],
        binding,
      );
      const source = sourceTerm ? parseSpatialOperand(sourceTerm) : null;
      const target = targetTerm ? parseSpatialOperand(targetTerm) : null;
      if (source === null || target === null) {
        throw new Error(
          `${title} requires a bound source and spot-q:target (space IRI or WKT point)`,
        );
      }

      const valueTerm = match.descriptor[SPOTQ_DISTANCE_PROPERTIES.value];
      if (valueTerm && valueTerm.termType !== "Variable") {
        throw new Error(`${title} spot-q:value output must be a variable`);
      }
      if (isUnknownSpace(runtime, source) || isUnknownSpace(runtime, target)) {
        return [];
      }

      return [
        valueTerm
          ? {
              [valueTerm.value]: doubleLiteral(
                evaluate(runtime, source, target),
              ),
            }
          : {},
      ];
    },
  };
}

/**
 * The magic-predicate form of a binary spatial relation.
 *
 * The scalar `BIND(spot-q:intersects(?a, ?b))` form cannot be evaluated by a
 * federating host: Comunica refuses to resolve an extension function inside a
 * SERVICE block, so every relation also needs this shape to be usable from a
 * federated query at all. A bound subject is filtered; an unbound one
 * enumerates, which is what makes "?space spot-q:intersects [ target ... ]"
 * answer "which spaces meet this one".
 */
function createRelationPropertyFunctionHandler(
  predicateIri: string,
  title: string,
  description: string,
  evaluate: (
    runtime: SpotQRuntime,
    sourceSpaceId: string,
    targetSpaceId: string,
  ) => boolean,
): FsPropertyFunctionHandler<SpotQRuntime> {
  const shortName = title.split(" ")[0];
  return {
    predicateIri,
    title,
    description,
    documentationIris: [SPOT_DOC_IRI],
    usage: `?space spot-q:${shortName} [ spot-q:target ?other ; spot-q:limit 100 ] .`,
    parameters: [
      {
        predicate: SPOTQ_INSIDE_PROPERTIES.target,
        role: "input",
        datatype: "iri",
        required: true,
        description: "The SPOT space IRI to test the subject against.",
      },
      {
        predicate: SPOTQ_INSIDE_PROPERTIES.limit,
        role: "input",
        datatype: "xsd:integer",
        required: false,
        description:
          "Maximum number of related spaces to return when the subject is unbound (default 100).",
      },
    ],
    evaluate(match, binding, runtime) {
      const targetTerm = resolveBoundTerm(
        match.descriptor[SPOTQ_INSIDE_PROPERTIES.target],
        binding,
      );
      const targetSpaceId = targetTerm ? parseSpaceId(targetTerm) : null;
      if (!targetSpaceId) {
        throw new Error(
          `spot-q:${shortName} requires a bound spot-q:target space`,
        );
      }

      const limitTerm = resolveBoundTerm(
        match.descriptor[SPOTQ_INSIDE_PROPERTIES.limit],
        binding,
      );
      const limit = limitTerm
        ? parseNumericArgument(limitTerm)
        : SPOTQ_INSIDE_DEFAULT_RESULT_LIMIT;
      if (limit === null) {
        throw new Error(`spot-q:${shortName} spot-q:limit must be numeric`);
      }
      if (isUnknownSpace(runtime, targetSpaceId)) {
        return [];
      }

      if (match.subject.termType === "NamedNode") {
        return !isUnknownSpace(runtime, match.subject.value) &&
          evaluate(runtime, match.subject.value, targetSpaceId)
          ? [{}]
          : [];
      }
      if (match.subject.termType !== "Variable") {
        throw new Error(
          `spot-q:${shortName} subject must be a space IRI or variable`,
        );
      }

      const boundSource = binding[match.subject.value];
      if (boundSource) {
        const sourceSpaceId = parseSpaceId(boundSource);
        if (!sourceSpaceId) {
          throw new Error(
            `spot-q:${shortName} bound subject must be a space IRI`,
          );
        }
        return !isUnknownSpace(runtime, sourceSpaceId) &&
          evaluate(runtime, sourceSpaceId, targetSpaceId)
          ? [{}]
          : [];
      }

      return runtime
        .getAllSpaces()
        .filter(
          (sourceSpaceId) =>
            sourceSpaceId !== targetSpaceId &&
            evaluate(runtime, sourceSpaceId, targetSpaceId),
        )
        .slice(0, Math.max(0, Math.trunc(limit)))
        .map((sourceSpaceId) => ({
          [match.subject.value]: namedNodeTerm(sourceSpaceId),
        }));
    },
  };
}

function createTransformationMatrixPropertyFunctionHandler(): FsPropertyFunctionHandler<SpotQRuntime> {
  const title = "transformationMatrix";
  return {
    predicateIri: SPOT_QUERY_FUNCTIONS.transformationMatrix,
    title,
    description:
      "Returns the affine column-major matrix that maps coordinates from the source space into the connected target space. With an unbound target, it enumerates source spaces and maps each one to its scene root.",
    documentationIris: [SPOT_DOC_IRI],
    usage:
      "?source spot-q:transformationMatrix [ spot-q:target ?target ; spot-q:value ?matrix ] .",
    parameters: [
      {
        predicate: SPOTQ_TRANSFORMATION_MATRIX_PROPERTIES.target,
        role: "output",
        datatype: "iri",
        required: true,
        description:
          "Target space IRI. If unbound, the function returns the root space for each source.",
      },
      {
        predicate: SPOTQ_TRANSFORMATION_MATRIX_PROPERTIES.value,
        role: "output",
        datatype: "gom:columnMajorArray",
        required: true,
        description:
          "Affine matrix from the source space into the target space.",
      },
      {
        predicate: SPOTQ_TRANSFORMATION_MATRIX_PROPERTIES.root,
        role: "input",
        datatype: "iri",
        required: false,
        description:
          "Frame to resolve source and target in. Need not be an actual scene root: naming a space that appears in more than one tree (a document/asset bridge) resolves both operands through that space specifically, instead of each one's priority-winning placement.",
      },
    ],
    evaluate(match, binding, runtime) {
      const targetPattern =
        match.descriptor[SPOTQ_TRANSFORMATION_MATRIX_PROPERTIES.target];
      const sourceTerm = resolveBoundTerm(match.subject, binding);
      const targetTerm = resolveBoundTerm(targetPattern, binding);
      const sourceSpaceId = sourceTerm ? parseSpaceId(sourceTerm) : null;
      const targetSpaceId = targetTerm ? parseSpaceId(targetTerm) : null;
      if (sourceTerm && !sourceSpaceId) {
        throw new Error(`${title} source must be a space IRI`);
      }
      if (targetTerm && !targetSpaceId) {
        throw new Error(`${title} spot-q:target must be a space IRI`);
      }
      if (!sourceTerm && match.subject.termType !== "Variable") {
        throw new Error(`${title} source must be a space IRI or variable`);
      }
      if (!targetPattern || targetPattern.termType !== "Variable") {
        if (!targetSpaceId) {
          throw new Error(
            `${title} requires a spot-q:target space IRI or variable`,
          );
        }
      }
      const valueTerm =
        match.descriptor[SPOTQ_TRANSFORMATION_MATRIX_PROPERTIES.value];
      if (!valueTerm || valueTerm.termType !== "Variable") {
        throw new Error(`${title} requires a spot-q:value output variable`);
      }

      const rootTerm = resolveBoundTerm(
        match.descriptor[SPOTQ_TRANSFORMATION_MATRIX_PROPERTIES.root],
        binding,
      );
      const rootSpaceId = rootTerm ? parseSpaceId(rootTerm) : null;
      if (rootTerm && !rootSpaceId) {
        throw new Error(`${title} spot-q:root must be a space IRI`);
      }

      const sourceSpaceIds = sourceSpaceId
        ? [sourceSpaceId]
        : runtime.getAllSpaces();
      const targetRootId =
        targetSpaceId && !rootSpaceId ? runtime.rootSpace(targetSpaceId) : null;

      return sourceSpaceIds.flatMap((candidateSourceId) => {
        if (rootSpaceId) {
          if (!runtime.rootSpaces(candidateSourceId).includes(rootSpaceId)) {
            return [];
          }
        } else {
          const candidateRootId = runtime.rootSpace(candidateSourceId);
          if (targetRootId && targetRootId !== candidateRootId) {
            return [];
          }
        }
        const candidateTargetId =
          targetSpaceId ??
          (rootSpaceId ? rootSpaceId : runtime.rootSpace(candidateSourceId));
        return [
          {
            ...(match.subject.termType === "Variable" && !sourceSpaceId
              ? { [match.subject.value]: namedNodeTerm(candidateSourceId) }
              : {}),
            ...(targetPattern?.termType === "Variable" && !targetSpaceId
              ? { [targetPattern.value]: namedNodeTerm(candidateTargetId) }
              : {}),
            [valueTerm.value]: columnMajorArrayLiteral(
              runtime.transformationMatrix(
                candidateSourceId,
                candidateTargetId,
                rootSpaceId ?? undefined,
              ),
            ),
          },
        ];
      });
    },
  };
}

function createSpotQFunctionRegistry(): FsFunctionRegistry<SpotQRuntime> {
  return {
    handlers: [
      {
        iri: SPOT_QUERY_FUNCTIONS.distance,
        kind: "scalar",
        title: "distance",
        description:
          "Returns the shortest AABB clearance between two spaces, or between a space and a WKT point.",
        documentationIris: [SPOT_DOC_IRI],
        evaluate(args, runtime) {
          if (args.length !== 2) {
            return null;
          }

          const left = parseSpatialOperand(args[0]);
          const right = parseSpatialOperand(args[1]);
          if (
            !left ||
            !right ||
            isUnknownSpace(runtime, left) ||
            isUnknownSpace(runtime, right)
          ) {
            return null;
          }

          return doubleLiteral(runtime.distance(left, right));
        },
      },
      {
        iri: SPOT_QUERY_FUNCTIONS.absolutePosition,
        kind: "scalar",
        title: "absolutePosition",
        description:
          "Returns the absolute world position of a space as a GeoSPARQL WKT POINT Z literal.",
        documentationIris: [SPOT_DOC_IRI],
        inputTypes: ["iri"],
        outputTypes: ["geo:wktLiteral"],
        evaluate(args, runtime) {
          if (
            args.length !== 1 ||
            !isNamedNode(args[0]) ||
            isUnknownSpace(runtime, args[0].value)
          ) {
            return null;
          }

          return wktLiteral(runtime.absolutePosition(args[0].value));
        },
      },
      createBinarySpacePredicateHandler(
        SPOT_QUERY_FUNCTIONS.intersects,
        "intersects",
        "Returns true when the two space AABBs share any point. Touching at the boundary counts. Use spot-q:overlaps for shared volume.",
        (runtime, left, right) => runtime.intersects(left, right),
      ),
      createBinarySpacePredicateHandler(
        SPOT_QUERY_FUNCTIONS.touches,
        "touches",
        "Returns true when the two space AABBs touch at the boundary without overlapping in volume.",
        (runtime, left, right) => runtime.touches(left, right),
      ),
      createBinarySpacePredicateHandler(
        SPOT_QUERY_FUNCTIONS.overlaps,
        "overlaps",
        "Returns true when the two space AABBs partially overlap in volume without one fully containing the other.",
        (runtime, left, right) => runtime.overlaps(left, right),
      ),
      createBinarySpacePredicateHandler(
        SPOT_QUERY_FUNCTIONS.inside,
        "inside",
        "Returns true when the first space AABB is fully contained inside the second space AABB.",
        (runtime, left, right) => runtime.inside(left, right),
      ),
      createBinarySpacePredicateHandler(
        SPOT_QUERY_FUNCTIONS.contains,
        "contains",
        "Returns true when the first space AABB fully contains the second space AABB.",
        (runtime, left, right) => runtime.contains(left, right),
      ),
      createBinarySpacePredicateHandler(
        SPOT_QUERY_FUNCTIONS.equals,
        "equals",
        "Returns true when the two space AABBs are equal within the spatial comparison tolerance.",
        (runtime, left, right) => runtime.equals(left, right),
      ),
      createBinarySpacePredicateHandler(
        SPOT_QUERY_FUNCTIONS.disconnected,
        "disconnected",
        "Returns true when the two space AABBs do not intersect or touch at all.",
        (runtime, left, right) => runtime.disconnected(left, right),
      ),
      {
        iri: SPOT_QUERY_FUNCTIONS.nearby,
        kind: "table",
        outputNames: ["space", "distance"],
        inputTypes: ["iri | geo:wktLiteral", "xsd:decimal", "xsd:integer"],
        outputTypes: ["iri", "xsd:double"],
        evaluateTable(args, runtime) {
          if (args.length < 2 || args.length > 3) {
            return null;
          }

          const center = parseSpatialOperand(args[0]);
          const radius = parseNumericArgument(args[1]);
          if (center === null || radius === null) {
            return null;
          }
          if (isUnknownSpace(runtime, center)) {
            return [];
          }

          const candidateLimit =
            args.length === 3
              ? parseNumericArgument(args[2])
              : SPOTQ_NEARBY_DEFAULT_CANDIDATE_LIMIT;
          if (candidateLimit === null) {
            return null;
          }

          return runtime
            .nearby(center, radius, Math.trunc(candidateLimit))
            .map((result) => [
              namedNodeTerm(result.spaceId),
              doubleLiteral(result.distance),
            ]);
        },
      },
    ],
    propertyFunctions: [
      createTransformationMatrixPropertyFunctionHandler(),
      createDistancePropertyFunctionHandler(
        SPOT_QUERY_FUNCTIONS.distance,
        "distance",
        "Returns the shortest three-dimensional AABB clearance between the source and target. The result is zero when their extents touch or overlap.",
        (runtime, source, target) => runtime.distance(source, target),
      ),
      createDistancePropertyFunctionHandler(
        SPOT_QUERY_FUNCTIONS.distanceHorizontally,
        "distanceHorizontally",
        "Returns the shortest AABB clearance in the horizontal XY plane, ignoring vertical separation.",
        (runtime, source, target) =>
          runtime.distanceHorizontally(source, target),
      ),
      createDistancePropertyFunctionHandler(
        SPOT_QUERY_FUNCTIONS.distanceVertically,
        "distanceVertically",
        "Returns the shortest vertical AABB clearance along the Z axis, ignoring horizontal separation.",
        (runtime, source, target) => runtime.distanceVertically(source, target),
      ),
      createRelationPropertyFunctionHandler(
        SPOT_QUERY_FUNCTIONS.inside,
        "inside search",
        "Returns spaces whose AABBs are fully contained by the target space AABB. An already-bound subject is filtered instead of enumerating all spaces.",
        (runtime, source, target) => runtime.inside(source, target),
      ),
      createRelationPropertyFunctionHandler(
        SPOT_QUERY_FUNCTIONS.within,
        "within search",
        "Returns spaces that belong inside the target space: fully contained by it, or sharing real volume with it. Prefer this over spot-q:inside for authored building data, where a room flush with a storey boundary can miss strict containment by rounding, while a merely touching neighbour must not count.",
        (runtime, source, target) => runtime.within(source, target),
      ),
      createRelationPropertyFunctionHandler(
        SPOT_QUERY_FUNCTIONS.intersects,
        "intersects search",
        "Returns spaces whose AABBs share any point with the target space AABB, whatever the dimensionality of the shared region. A zero-thickness area space cutting through or lying inside a volume intersects it; use spot-q:overlaps for shared volume specifically.",
        (runtime, source, target) => runtime.intersects(source, target),
      ),
      createRelationPropertyFunctionHandler(
        SPOT_QUERY_FUNCTIONS.touches,
        "touches search",
        "Returns spaces whose AABBs meet the target space AABB at the boundary without their interiors meeting.",
        (runtime, source, target) => runtime.touches(source, target),
      ),
      createRelationPropertyFunctionHandler(
        SPOT_QUERY_FUNCTIONS.overlaps,
        "overlaps search",
        "Returns spaces whose AABBs share volume with the target space AABB without either fully containing the other.",
        (runtime, source, target) => runtime.overlaps(source, target),
      ),
      createRelationPropertyFunctionHandler(
        SPOT_QUERY_FUNCTIONS.contains,
        "contains search",
        "Returns spaces whose AABBs fully contain the target space AABB.",
        (runtime, source, target) => runtime.contains(source, target),
      ),
      createRelationPropertyFunctionHandler(
        SPOT_QUERY_FUNCTIONS.equals,
        "equals search",
        "Returns spaces whose AABBs equal the target space AABB within the spatial comparison tolerance.",
        (runtime, source, target) => runtime.equals(source, target),
      ),
      createRelationPropertyFunctionHandler(
        SPOT_QUERY_FUNCTIONS.disconnected,
        "disconnected search",
        "Returns spaces whose AABBs neither intersect nor touch the target space AABB.",
        (runtime, source, target) => runtime.disconnected(source, target),
      ),
      {
        // Magic-predicate form of spot-q:nearby:
        //   ?space spot-q:nearby [ spot-q:center ?origin ;
        //                          spot-q:radius 2.5 ;
        //                          spot-q:limit 100 ;
        //                          spot-q:value ?distance ] .
        predicateIri: SPOT_QUERY_FUNCTIONS.nearby,
        title: "nearby",
        description:
          "Table-valued neighbor search. Given a center (space IRI or WKT point), a radius in scene units, and an optional candidate/overfetch limit, returns nearby spaces and their AABB clearance distances via the spatial index, ordered by distance. Use inside an FS SERVICE block as the standard-SPARQL magic predicate '?space spot-q:nearby [ spot-q:center ?c ; spot-q:radius r ; spot-q:limit n ; spot-q:value ?d ]', or as 'spot-q:nearby(?center, radius, limit) AS (?space ?distance)' on FS-aware hosts.",
        documentationIris: [SPOT_DOC_IRI],
        usage:
          "?space spot-q:nearby [ spot-q:center ?center ; spot-q:radius 2.5 ; spot-q:limit 100 ; spot-q:value ?distance ] .",
        parameters: [
          {
            predicate: SPOTQ_NEARBY_PROPERTIES.center,
            role: "input",
            datatype: "iri | geo:wktLiteral",
            required: true,
            description:
              "Search center: a space IRI or a WKT POINT (Z) literal. Usually bound from the outer query.",
          },
          {
            predicate: SPOTQ_NEARBY_PROPERTIES.radius,
            role: "input",
            datatype: "xsd:decimal",
            required: true,
            description: "Search radius in scene length units.",
          },
          {
            predicate: SPOTQ_NEARBY_PROPERTIES.limit,
            role: "input",
            datatype: "xsd:integer",
            required: false,
            description:
              "Candidate/overfetch budget (default 100). NOT the final LIMIT: returns up to this many nearest candidates so outer filters/ORDER BY/LIMIT still have rows.",
          },
          {
            predicate: SPOTQ_NEARBY_PROPERTIES.value,
            role: "output",
            datatype: "xsd:double",
            required: false,
            description:
              "AABB clearance distance from the center to the space. Omit to receive only ?space.",
          },
          {
            predicate: SPOTQ_NEARBY_PROPERTIES.root,
            role: "input",
            datatype: "iri",
            required: false,
            description:
              "Frame to resolve the center and every candidate in. Pass the specific space currently on screen (a document sheet, say) rather than a document or asset root: sheets can share a page's coordinate system at different scales, so distances computed in that shared root would be wrong. Omitting it keeps each candidate's priority-winning placement, unchanged from before spot-q:root existed.",
          },
        ],
        evaluate(
          match: FsPropertyFunctionMatch,
          binding: SolutionBinding,
          runtime: SpotQRuntime,
        ): SolutionBinding[] | null {
          // Required output: the subject ?space.
          const spaceTerm = match.subject;
          if (spaceTerm.termType !== "Variable") {
            throw new Error(
              "spot-q:nearby requires its subject (?space) to be a variable",
            );
          }

          // Optional output: spot-q:value. When present it must be a variable.
          const distanceTerm = match.descriptor[SPOTQ_NEARBY_PROPERTIES.value];
          if (distanceTerm && distanceTerm.termType !== "Variable") {
            throw new Error(
              "spot-q:nearby spot-q:value output must be a variable",
            );
          }

          // Required inputs: spot-q:center and spot-q:radius.
          const centerTerm = resolveBoundTerm(
            match.descriptor[SPOTQ_NEARBY_PROPERTIES.center],
            binding,
          );
          const center = centerTerm ? parseSpatialOperand(centerTerm) : null;
          const radiusTerm = resolveBoundTerm(
            match.descriptor[SPOTQ_NEARBY_PROPERTIES.radius],
            binding,
          );
          const radius = radiusTerm ? parseNumericArgument(radiusTerm) : null;
          if (center === null || radius === null) {
            throw new Error(
              "spot-q:nearby requires a bound spot-q:center (space IRI or WKT point) and a numeric spot-q:radius",
            );
          }

          // Optional input: spot-q:limit (candidate/overfetch budget, default 100).
          const limitTerm = resolveBoundTerm(
            match.descriptor[SPOTQ_NEARBY_PROPERTIES.limit],
            binding,
          );
          const candidateLimit = limitTerm
            ? parseNumericArgument(limitTerm)
            : SPOTQ_NEARBY_DEFAULT_CANDIDATE_LIMIT;
          if (candidateLimit === null) {
            throw new Error("spot-q:nearby spot-q:limit must be numeric");
          }

          // Optional input: spot-q:root (frame to resolve center/candidates in).
          const rootTerm = resolveBoundTerm(
            match.descriptor[SPOTQ_NEARBY_PROPERTIES.root],
            binding,
          );
          const rootSpaceId = rootTerm ? parseSpaceId(rootTerm) : null;
          if (rootTerm && !rootSpaceId) {
            throw new Error("spot-q:nearby spot-q:root must be a space IRI");
          }

          if (
            isUnknownSpace(runtime, center) ||
            isUnknownSpace(runtime, rootSpaceId)
          ) {
            return [];
          }

          const neighbors = rootSpaceId
            ? runtime.nearbyInFrame(
                center,
                radius,
                Math.trunc(candidateLimit),
                rootSpaceId,
              )
            : runtime.nearby(center, radius, Math.trunc(candidateLimit));

          return neighbors.map((result) => {
            const row: SolutionBinding = {
              [spaceTerm.value]: namedNodeTerm(result.spaceId),
            };
            if (distanceTerm) {
              row[distanceTerm.value] = doubleLiteral(result.distance);
            }
            return row;
          });
        },
      },
    ],
  };
}

/**
 * One-call satellite setup (satellite-protocol >= 0.4.1): registry, executor, router,
 * and service description are all built by `createFsSatellite`. The service
 * description is derived from the handler metadata above; only service-level
 * fields need explicit overrides.
 */
export function createSpotQSatellite(
  runtime: SpotQRuntime,
): FsSatellite<SpotQRuntime> {
  const registry = createSpotQFunctionRegistry();

  return createFsSatellite<SpotQRuntime>({
    packageName: "spot-q",
    routePath: SPOT_Q_FS_ROUTE_PATH,
    prefixes: PREFIXES,
    handlers: registry.handlers,
    propertyFunctions: registry.propertyFunctions,
    context: runtime,
    serviceDescription: {
      title: SPOT_Q_SERVICE_TITLE,
      description: SPOT_Q_SERVICE_DESCRIPTION,
      documentationIris: [SPOT_DOC_IRI],
      featureIris: [
        "http://www.w3.org/ns/sparql-service-description#BasicFederatedQuery",
      ],
      resultFormatIris: ["http://www.w3.org/ns/formats/SPARQL_Results_JSON"],
    },
    getHealth: (context) => ({
      spaces: context.getAllSpaces().length,
      indexed: context.index.size,
      sourceFiles: context.sourceFiles,
    }),
  });
}
