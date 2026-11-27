import { DataFactory } from "rdf-data-factory";

import {
  identityMatrix,
  matrixToColumnMajorLiteral,
  parseBoundingBoxLiteral,
  parseColumnMajorMatrixLiteral,
  transformAabb,
} from "../runtime/matrix.js";
import { appearancePriority } from "./appearancePriority.js";
import { hydrateSpatialSceneWorldData } from "./spotAm.js";
import type {
  Aabb3,
  AxisDirections,
  AxisName,
  SpatialEntity,
  SpatialPlacement,
  SpatialScene,
  TextureCrop,
} from "../types.js";
import type {
  BoundaryPointDescriptor,
  BoundaryPointMappingDescriptor,
} from "./spotAm.js";
import type { QuadStore } from "../store/quadStore.js";
import {
  deriveSpotAmChainedPlacements,
  type SpotAmAxisMapping,
} from "./spotAmChains.js";

const rdfFactory = new DataFactory();

const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const SPOT = {
  appearsIn: "https://w3id.org/spot#appearsIn",
  areaSpace: "https://w3id.org/spot#AreaSpace",
  assetAppearance: "https://w3id.org/spot#AssetAppearance",
  assetSpace: "https://w3id.org/spot#AssetSpace",
  documentAppearance: "https://w3id.org/spot#DocumentAppearance",
  documentSpace: "https://w3id.org/spot#DocumentSpace",
  entityAppearance: "https://w3id.org/spot#EntityAppearance",
  entitySpace: "https://w3id.org/spot#EntitySpace",
  horizontalAreaSpace: "https://w3id.org/spot#HorizontalAreaSpace",
  hasAppearance: "https://w3id.org/spot#hasAppearance",
  hasDirection: "https://w3id.org/spot#hasDirection",
  hasXAxis: "https://w3id.org/spot#hasXAxis",
  hasYAxis: "https://w3id.org/spot#hasYAxis",
  hasZAxis: "https://w3id.org/spot#hasZAxis",
  pointSpace: "https://w3id.org/spot#PointSpace",
  space: "https://w3id.org/spot#Space",
  verticalAreaSpace: "https://w3id.org/spot#VerticalAreaSpace",
  volumeSpace: "https://w3id.org/spot#VolumeSpace",
} as const;
const SPOT_AM = {
  boundaryPointMapping: "https://w3id.org/spot/am#BoundaryPointMapping",
  hasBoundaryPoint: "https://w3id.org/spot/am#hasBoundaryPoint",
  hasBoundaryPointMapping: "https://w3id.org/spot/am#hasBoundaryPointMapping",
  hasNormalizedCoordinateValue:
    "https://w3id.org/spot/am#hasNormalizedCoordinateValue",
  hasSourcePoint: "https://w3id.org/spot/am#hasSourcePoint",
  maxBoundaryPoint: "https://w3id.org/spot/am#MaxBoundaryPoint",
  minBoundaryPoint: "https://w3id.org/spot/am#MinBoundaryPoint",
  boundaryPoint: "https://w3id.org/spot/am#BoundaryPoint",
  hasAxisMapping: "https://w3id.org/spot/am#hasAxisMapping",
  hasSourceAxis: "https://w3id.org/spot/am#hasSourceAxis",
  hasTargetAxis: "https://w3id.org/spot/am#hasTargetAxis",
  hasAxisRelationType: "https://w3id.org/spot/am#hasAxisRelationType",
  antiparallel: "https://w3id.org/spot/am#Antiparallel",
} as const;
const DCAT_DISTRIBUTION = "http://www.w3.org/ns/dcat#distribution";
const DCAT_ACCESS_URL = "http://www.w3.org/ns/dcat#accessURL";
const DCAT_MEDIA_TYPE = "http://www.w3.org/ns/dcat#mediaType";
const GOM_HAS_TRANSFORMATION_MATRIX =
  "https://w3id.org/gom#hasTransformationMatrix";
const QUDT_HAS_UNIT = "http://qudt.org/schema/qudt/hasUnit";
const SPOT_SG_HAS_BOUNDING_BOX = "https://w3id.org/spot/sg#hasBoundingBox";

const SPATIAL_TYPE_SET = new Set<string>([
  SPOT.areaSpace,
  SPOT.assetSpace,
  SPOT.documentSpace,
  SPOT.entitySpace,
  SPOT.horizontalAreaSpace,
  SPOT.pointSpace,
  SPOT.space,
  SPOT.verticalAreaSpace,
  SPOT.volumeSpace,
]);

function preferredType(current: string | undefined, next: string): string {
  if (current === SPOT.assetSpace || next === SPOT.assetSpace) {
    return SPOT.assetSpace;
  }
  if (current === SPOT.documentSpace || next === SPOT.documentSpace) {
    return SPOT.documentSpace;
  }
  if (current === SPOT.entitySpace || next === SPOT.entitySpace) {
    return SPOT.entitySpace;
  }
  if (current === SPOT.volumeSpace || next === SPOT.volumeSpace) {
    return SPOT.volumeSpace;
  }
  if (
    current === SPOT.horizontalAreaSpace ||
    next === SPOT.horizontalAreaSpace
  ) {
    return SPOT.horizontalAreaSpace;
  }
  if (current === SPOT.verticalAreaSpace || next === SPOT.verticalAreaSpace) {
    return SPOT.verticalAreaSpace;
  }
  if (current === SPOT.pointSpace || next === SPOT.pointSpace) {
    return SPOT.pointSpace;
  }
  // A plain AreaSpace yields to its horizontal or vertical subclasses.
  if (current === SPOT.areaSpace || next === SPOT.areaSpace) {
    return SPOT.areaSpace;
  }
  return next;
}

type TextureAxis = "x" | "y" | "z";

/**
 * Whether a file of this media type can be shown as a flat page.
 *
 * A raster image is a page. A PDF is a page too: the viewer rasterizes its
 * first page. Plans are often exported as PDF, and a region cut from one is
 * the same crop as a region cut from a PNG of the same sheet. The bounding box
 * of the document space states the page in its own units, so the size of the
 * raster does not change the crop.
 */
export function isPageMediaType(mediaType: string | undefined): boolean {
  const essence = mediaType?.split(";")[0]?.trim().toLowerCase();
  if (!essence) return false;
  return essence.startsWith("image/") || essence === "application/pdf";
}

function axisExtent(aabb: Aabb3, axis: TextureAxis): number {
  switch (axis) {
    case "x":
      return aabb.max[0] - aabb.min[0];
    case "y":
      return aabb.max[1] - aabb.min[1];
    case "z":
      return aabb.max[2] - aabb.min[2];
  }
}

function axisMin(aabb: Aabb3, axis: TextureAxis): number {
  switch (axis) {
    case "x":
      return aabb.min[0];
    case "y":
      return aabb.min[1];
    case "z":
      return aabb.min[2];
  }
}

function axisMax(aabb: Aabb3, axis: TextureAxis): number {
  switch (axis) {
    case "x":
      return aabb.max[0];
    case "y":
      return aabb.max[1];
    case "z":
      return aabb.max[2];
  }
}

function clampUnitInterval(value: number): number {
  return Math.min(Math.max(value, 0), 1);
}

function textureCropFromAxes(
  documentAabb: Aabb3,
  texturedRegionAabb: Aabb3,
  uRegionAxis: TextureAxis,
  vRegionAxis: TextureAxis,
): TextureCrop | undefined {
  const width = axisExtent(documentAabb, "x");
  const height = axisExtent(documentAabb, "y");
  if (width <= 0 || height <= 0) return undefined;

  const crop = {
    uMin: clampUnitInterval(
      (axisMin(texturedRegionAabb, uRegionAxis) - documentAabb.min[0]) / width,
    ),
    uMax: clampUnitInterval(
      (axisMax(texturedRegionAabb, uRegionAxis) - documentAabb.min[0]) / width,
    ),
    vMin: clampUnitInterval(
      (axisMin(texturedRegionAabb, vRegionAxis) - documentAabb.min[1]) / height,
    ),
    vMax: clampUnitInterval(
      (axisMax(texturedRegionAabb, vRegionAxis) - documentAabb.min[1]) / height,
    ),
  };
  return crop.uMax > crop.uMin && crop.vMax > crop.vMin ? crop : undefined;
}

function textureCropFromAabbs(
  documentAabb: Aabb3,
  texturedRegionAabb: Aabb3,
): TextureCrop | undefined {
  const directCrop = textureCropFromAxes(
    documentAabb,
    texturedRegionAabb,
    "x",
    "y",
  );
  if (directCrop) return directCrop;

  for (const [uAxis, vAxis] of [
    ["x", "z"],
    ["y", "z"],
  ] as const) {
    if (
      axisExtent(texturedRegionAabb, uAxis) <= 1e-9 ||
      axisExtent(texturedRegionAabb, vAxis) <= 1e-9
    ) {
      continue;
    }
    const crop = textureCropFromAxes(
      documentAabb,
      texturedRegionAabb,
      uAxis,
      vAxis,
    );
    if (crop) return crop;
  }

  return undefined;
}

function applyDocumentTextures(
  entities: Map<string, SpatialEntity>,
  placements: Map<string, SpatialPlacement>,
): void {
  const assignedEntityIds = new Set<string>();

  // A document that carries its own extent can show its own content. A page
  // without an extent — a BCF snapshot, say — deliberately gets no texture, so
  // that nothing places it in the scene at a guessed size.
  for (const entity of entities.values()) {
    if (
      entity.localAabb &&
      entity.geometryRef &&
      isPageMediaType(entity.geometryMediaType)
    ) {
      entity.textureRef = entity.geometryRef;
      entity.textureMediaType = entity.geometryMediaType;
    }
  }

  const documentPlacements = [...placements.values()]
    .filter(
      (placement) =>
        placement.type === SPOT.documentAppearance && placement.parentEntityId,
    )
    .sort((left, right) => left.id.localeCompare(right.id));

  for (const placement of documentPlacements) {
    if (assignedEntityIds.has(placement.entityId)) continue;
    const entity = entities.get(placement.entityId);
    const documentEntity = placement.parentEntityId
      ? entities.get(placement.parentEntityId)
      : undefined;
    // A region with its own image keeps it. Cropping the parent document over
    // it would replace content with the page it sits on.
    if (entity?.geometryRef && isPageMediaType(entity.geometryMediaType)) {
      continue;
    }
    if (
      !entity?.localAabb ||
      !documentEntity?.localAabb ||
      !documentEntity.geometryRef ||
      !isPageMediaType(documentEntity.geometryMediaType)
    ) {
      continue;
    }

    // The placement puts the region into the coordinates of the page, and the
    // page box states which pixels those coordinates are. Dividing one by the
    // other is the whole mapping; no assumption about where either box is
    // anchored enters into it.
    const textureCrop = textureCropFromAabbs(
      documentEntity.localAabb,
      transformAabb(placement.localMatrix, entity.localAabb),
    );

    entity.textureRef = documentEntity.geometryRef;
    entity.textureMediaType = documentEntity.geometryMediaType;
    entity.textureCrop = textureCrop;
    assignedEntityIds.add(entity.id);
  }
}

function upsertPlacement(
  placements: Map<string, SpatialPlacement>,
  placementId: string,
  entityId: string,
): SpatialPlacement {
  const existing = placements.get(placementId);
  if (existing) {
    return existing;
  }

  const created: SpatialPlacement = {
    id: placementId,
    entityId,
    localMatrix: identityMatrix(),
    localMatrixLiteral: matrixToColumnMajorLiteral(identityMatrix()),
  };
  placements.set(placementId, created);
  return created;
}

function translationMatrix(x: number, y: number, z: number) {
  const matrix = identityMatrix();
  matrix[12] = x;
  matrix[13] = y;
  matrix[14] = z;
  return matrix;
}

function computeRoots(
  entities: Map<string, SpatialEntity>,
  placements: Map<string, SpatialPlacement>,
): string[] {
  const nonRoots = new Set<string>();

  for (const placement of placements.values()) {
    if (placement.entityId) {
      nonRoots.add(placement.entityId);
    }
  }

  for (const placement of placements.values()) {
    if (placement.parentEntityId) {
      nonRoots.add(placement.entityId);
    }
  }

  // Indexed once. Scanning the placements for each entity is quadratic, and
  // dominates normalization as soon as a scene holds a few thousand spaces.
  const placementByEntityId = new Map<string, SpatialPlacement>();
  for (const placement of placements.values()) {
    if (!placementByEntityId.has(placement.entityId)) {
      placementByEntityId.set(placement.entityId, placement);
    }
  }

  return [...entities.keys()]
    .filter((entityId) => !placementByEntityId.get(entityId)?.parentEntityId)
    .sort();
}

function computeChildren(
  entities: Map<string, SpatialEntity>,
  placements: Map<string, SpatialPlacement>,
): Map<string, string[]> {
  const childrenByEntityId = new Map<string, string[]>();

  for (const entityId of entities.keys()) {
    childrenByEntityId.set(entityId, []);
  }

  for (const placement of placements.values()) {
    if (!placement.parentEntityId) {
      continue;
    }
    const children = childrenByEntityId.get(placement.parentEntityId) ?? [];
    children.push(placement.entityId);
    childrenByEntityId.set(placement.parentEntityId, children);
  }

  for (const [entityId, children] of childrenByEntityId.entries()) {
    childrenByEntityId.set(entityId, [...children].sort());
  }

  return childrenByEntityId;
}

function axisNameFromPredicate(predicateId: string): AxisName | null {
  if (predicateId === SPOT.hasXAxis) {
    return "X";
  }
  if (predicateId === SPOT.hasYAxis) {
    return "Y";
  }
  if (predicateId === SPOT.hasZAxis) {
    return "Z";
  }
  return null;
}

/**
 * By convention the appearance matrix carries the unit conversion into the
 * parent frame (so composed world coordinates are in asset units). When a
 * child declares a different qudt:hasUnit than its parent but the placement
 * matrix has no scale component, that conversion is most likely missing —
 * warn instead of silently producing distances that are off by the unit
 * factor.
 */
function warnOnUnitScaleMismatches(
  entities: Map<string, SpatialEntity>,
  placements: Map<string, SpatialPlacement>,
): void {
  for (const placement of placements.values()) {
    if (!placement.parentEntityId) {
      continue;
    }

    const childUnitId = entities.get(placement.entityId)?.lengthUnitId;
    const parentUnitId = entities.get(placement.parentEntityId)?.lengthUnitId;
    if (!childUnitId || !parentUnitId || childUnitId === parentUnitId) {
      continue;
    }

    const m = placement.localMatrix;
    const determinant3x3 =
      m[0] * (m[5] * m[10] - m[9] * m[6]) -
      m[4] * (m[1] * m[10] - m[9] * m[2]) +
      m[8] * (m[1] * m[6] - m[5] * m[2]);
    const uniformScale = Math.cbrt(Math.abs(determinant3x3));
    if (Math.abs(uniformScale - 1) < 0.01) {
      console.warn(
        `spot-q: placement ${placement.id} maps ${placement.entityId} ` +
          `(${childUnitId}) into ${placement.parentEntityId} ` +
          `(${parentUnitId}) with unit scale ~1; the transformation matrix ` +
          `is expected to carry the unit conversion into the parent frame.`,
      );
    }
  }
}

function fragment(iri: string): string {
  const hashIndex = iri.lastIndexOf("#");
  if (hashIndex >= 0) {
    return iri.slice(hashIndex + 1);
  }
  const slashIndex = iri.lastIndexOf("/");
  return slashIndex >= 0 ? iri.slice(slashIndex + 1) : iri;
}

export function normalizeScene(store: QuadStore): SpatialScene {
  const entities = new Map<string, SpatialEntity>();
  const placements = new Map<string, SpatialPlacement>();
  const entityPlacementIds = new Map<string, string>();
  const entityPlacementIdsByEntityId = new Map<string, string[]>();
  const appearanceTypeById = new Map<string, string>();
  const axisOwnerByAxisId = new Map<
    string,
    { entityId: string; axisName: AxisName }
  >();
  const directionByAxisId = new Map<string, string>();
  const boundaryPointDescriptors = new Map<string, BoundaryPointDescriptor>();
  const boundaryPointMappingsByAppearanceId = new Map<
    string,
    BoundaryPointMappingDescriptor[]
  >();
  const typesBySubjectId = new Map<string, Set<string>>();
  const explicitlyPlacedAppearanceIds = new Set<string>();

  const typeQuads = store.getQuads(
    null,
    rdfFactory.namedNode(RDF_TYPE),
    null,
    null,
  );
  for (const quad of typeQuads) {
    if (
      quad.subject.termType !== "NamedNode" ||
      quad.object.termType !== "NamedNode"
    ) {
      continue;
    }

    const subjectTypes = typesBySubjectId.get(quad.subject.value) ?? new Set();
    subjectTypes.add(quad.object.value);
    typesBySubjectId.set(quad.subject.value, subjectTypes);

    if (!SPATIAL_TYPE_SET.has(quad.object.value)) {
      if (
        quad.object.value === SPOT.assetAppearance ||
        quad.object.value === SPOT.entityAppearance ||
        quad.object.value === SPOT.documentAppearance
      ) {
        const existingType = appearanceTypeById.get(quad.subject.value);
        if (
          !existingType ||
          appearancePriority(quad.object.value) >
            appearancePriority(existingType)
        ) {
          appearanceTypeById.set(quad.subject.value, quad.object.value);
        }
      }

      if (quad.object.value === SPOT_AM.minBoundaryPoint) {
        const existing = boundaryPointDescriptors.get(quad.subject.value);
        boundaryPointDescriptors.set(quad.subject.value, {
          axisName: existing?.axisName ?? "X",
          boundKind: "Min",
        });
      }
      if (quad.object.value === SPOT_AM.maxBoundaryPoint) {
        const existing = boundaryPointDescriptors.get(quad.subject.value);
        boundaryPointDescriptors.set(quad.subject.value, {
          axisName: existing?.axisName ?? "X",
          boundKind: "Max",
        });
      }
      if (quad.object.value === SPOT_AM.boundaryPoint) {
        const existing = boundaryPointDescriptors.get(quad.subject.value);
        boundaryPointDescriptors.set(quad.subject.value, {
          axisName: existing?.axisName ?? "X",
          boundKind: "Point",
        });
      }
      continue;
    }

    const existing = entities.get(quad.subject.value);
    entities.set(quad.subject.value, {
      id: quad.subject.value,
      types: [],
      type: preferredType(existing?.type, quad.object.value),
      localAabb: existing?.localAabb,
      geometryRef: existing?.geometryRef,
      geometryMediaType: existing?.geometryMediaType,
      metadata: existing?.metadata,
    });
  }

  for (const [entityId, entity] of entities) {
    entity.types = [...(typesBySubjectId.get(entityId) ?? [])].sort();
  }

  const axisPredicateQuads = store.getQuads(null, null, null, null);
  for (const quad of axisPredicateQuads) {
    if (
      quad.subject.termType !== "NamedNode" ||
      quad.predicate.termType !== "NamedNode" ||
      quad.object.termType !== "NamedNode"
    ) {
      continue;
    }

    const axisName = axisNameFromPredicate(quad.predicate.value);
    if (axisName) {
      axisOwnerByAxisId.set(quad.object.value, {
        entityId: quad.subject.value,
        axisName,
      });
      continue;
    }

    if (quad.predicate.value === SPOT.hasDirection) {
      directionByAxisId.set(quad.subject.value, fragment(quad.object.value));
      continue;
    }
  }

  for (const quad of axisPredicateQuads) {
    if (
      quad.subject.termType !== "NamedNode" ||
      quad.predicate.termType !== "NamedNode" ||
      quad.object.termType !== "NamedNode" ||
      quad.predicate.value !== SPOT_AM.hasBoundaryPoint
    ) {
      continue;
    }

    const axisOwner = axisOwnerByAxisId.get(quad.subject.value);
    if (!axisOwner) {
      continue;
    }
    const existing = boundaryPointDescriptors.get(quad.object.value);
    boundaryPointDescriptors.set(quad.object.value, {
      axisName: axisOwner.axisName,
      boundKind: existing?.boundKind ?? "Min",
      axisId: quad.subject.value,
    });
  }

  const axisDirectionsByEntityId = new Map<string, AxisDirections>();
  for (const [axisId, owner] of axisOwnerByAxisId) {
    const direction = directionByAxisId.get(axisId);
    if (!direction) {
      continue;
    }
    const frame = axisDirectionsByEntityId.get(owner.entityId) ?? {};
    frame[owner.axisName] = direction;
    axisDirectionsByEntityId.set(owner.entityId, frame);
  }
  for (const [entityId, axisDirections] of axisDirectionsByEntityId) {
    const entity = entities.get(entityId);
    if (entity) entity.axisDirections = { ...axisDirections };
  }

  const distributionByEntityId = new Map<string, string>();
  const hasDistributionQuads = store.getQuads(
    null,
    rdfFactory.namedNode(DCAT_DISTRIBUTION),
    null,
    null,
  );
  for (const quad of hasDistributionQuads) {
    if (
      quad.subject.termType !== "NamedNode" ||
      quad.object.termType !== "NamedNode"
    ) {
      continue;
    }
    distributionByEntityId.set(quad.subject.value, quad.object.value);
  }

  const accessUrlByDistributionId = new Map<string, string>();
  const accessUrlQuads = store.getQuads(
    null,
    rdfFactory.namedNode(DCAT_ACCESS_URL),
    null,
    null,
  );
  for (const quad of accessUrlQuads) {
    if (
      quad.subject.termType !== "NamedNode" ||
      quad.object.termType !== "NamedNode"
    ) {
      continue;
    }
    accessUrlByDistributionId.set(quad.subject.value, quad.object.value);
  }

  const mediaTypeByDistributionId = new Map<string, string>();
  const mediaTypeQuads = store.getQuads(
    null,
    rdfFactory.namedNode(DCAT_MEDIA_TYPE),
    null,
    null,
  );
  for (const quad of mediaTypeQuads) {
    if (
      quad.subject.termType === "NamedNode" &&
      quad.object.termType === "Literal"
    ) {
      mediaTypeByDistributionId.set(quad.subject.value, quad.object.value);
    }
  }

  const boundingBoxQuads = store.getQuads(
    null,
    rdfFactory.namedNode(SPOT_SG_HAS_BOUNDING_BOX),
    null,
    null,
  );
  for (const quad of boundingBoxQuads) {
    if (
      quad.subject.termType !== "NamedNode" ||
      quad.object.termType !== "Literal"
    ) {
      continue;
    }

    // Unlike a distribution, a bounding box *is* a spatial claim, so a subject
    // stating one is admitted even without a declared space class. It gets no
    // invented `type`: `preferredType` never ran for it, and asserting one here
    // would dress an unclassified subject up as a space of a specific kind.
    const entity = entities.get(quad.subject.value) ?? {
      id: quad.subject.value,
      types: [...(typesBySubjectId.get(quad.subject.value) ?? [])].sort(),
    };
    entity.localAabb = parseBoundingBoxLiteral(quad.object.value);
    entities.set(quad.subject.value, entity);
  }

  const unitQuads = store.getQuads(
    null,
    rdfFactory.namedNode(QUDT_HAS_UNIT),
    null,
    null,
  );
  for (const quad of unitQuads) {
    if (
      quad.subject.termType !== "NamedNode" ||
      quad.object.termType !== "NamedNode"
    ) {
      continue;
    }

    // A unit qualifies a measurement; on its own it says nothing about the
    // subject being a space. A budget in euros or a duration in seconds would
    // otherwise enter the scene as an extentless entity at the world origin.
    // It only annotates something already known to be spatial.
    const entity = entities.get(quad.subject.value);
    if (!entity) {
      continue;
    }
    entity.lengthUnitId = quad.object.value;
    entities.set(quad.subject.value, entity);
  }

  // Runs last of the annotation passes, so every subject the earlier passes
  // admitted — by declared class or by stating a bounding box — can still be
  // given its file.
  //
  // A distribution says where an entity's bytes are; it never says that the
  // subject holding it is a space. Minting an entity here admitted anything
  // with a file attached — a `foaf:Image`, a `sosa:Result`, a report — as a
  // space of no declared kind, with no extent and no placement. The extent
  // fallback then pinned it to the world origin, where it tested as spatially
  // related to whatever happened to straddle 0,0,0: a BCF snapshot image
  // surfaced as content of the storey the origin fell in.
  //
  // So the file is only attached to a subject already recognised as spatial.
  // A snapshot keeps its bytes reachable through the PointSpace that cites
  // the same distribution.
  for (const [entityId, distributionId] of distributionByEntityId.entries()) {
    const accessUrl = accessUrlByDistributionId.get(distributionId);
    if (!accessUrl) {
      continue;
    }
    const entity = entities.get(entityId);
    if (!entity) {
      continue;
    }
    entity.geometryRef = accessUrl;
    entity.geometryMediaType = mediaTypeByDistributionId.get(distributionId);
    entities.set(entityId, entity);
  }

  const hasAppearanceQuads = store.getQuads(
    null,
    rdfFactory.namedNode(SPOT.hasAppearance),
    null,
    null,
  );
  for (const quad of hasAppearanceQuads) {
    if (
      quad.subject.termType !== "NamedNode" ||
      quad.object.termType !== "NamedNode"
    ) {
      continue;
    }

    upsertPlacement(placements, quad.object.value, quad.subject.value);

    const appearanceType = appearanceTypeById.get(quad.object.value);
    const placement = placements.get(quad.object.value);
    if (placement) {
      placement.type = appearanceType;
    }

    const placementIdsForEntity =
      entityPlacementIdsByEntityId.get(quad.subject.value) ?? [];
    if (!placementIdsForEntity.includes(quad.object.value)) {
      placementIdsForEntity.push(quad.object.value);
      entityPlacementIdsByEntityId.set(
        quad.subject.value,
        placementIdsForEntity,
      );
    }

    const existingPlacementId = entityPlacementIds.get(quad.subject.value);
    const existingAppearanceType = existingPlacementId
      ? appearanceTypeById.get(existingPlacementId)
      : undefined;

    if (
      !existingPlacementId ||
      appearancePriority(appearanceType) >
        appearancePriority(existingAppearanceType)
    ) {
      entityPlacementIds.set(quad.subject.value, quad.object.value);
    }
  }

  const appearsInQuads = store.getQuads(
    null,
    rdfFactory.namedNode(SPOT.appearsIn),
    null,
    null,
  );
  for (const quad of appearsInQuads) {
    if (
      quad.subject.termType !== "NamedNode" ||
      quad.object.termType !== "NamedNode"
    ) {
      continue;
    }

    const placement = placements.get(quad.subject.value);
    if (placement) {
      placement.parentEntityId = quad.object.value;
    }
  }

  const matrixQuads = store.getQuads(
    null,
    rdfFactory.namedNode(GOM_HAS_TRANSFORMATION_MATRIX),
    null,
    null,
  );
  for (const quad of matrixQuads) {
    if (
      quad.subject.termType !== "NamedNode" ||
      quad.object.termType !== "Literal"
    ) {
      continue;
    }

    const placement = placements.get(quad.subject.value);
    if (placement) {
      // Authored documentation graphs can deliberately carry an abbreviated
      // "[...]" GOM literal. It is not executable spatial data and must not
      // prevent the independently valid central scene from being indexed.
      if (quad.object.value.trim() === "[...]") {
        placements.delete(quad.subject.value);
        const remainingPlacementIds = (
          entityPlacementIdsByEntityId.get(placement.entityId) ?? []
        ).filter((placementId) => placementId !== quad.subject.value);
        if (remainingPlacementIds.length > 0) {
          entityPlacementIdsByEntityId.set(
            placement.entityId,
            remainingPlacementIds,
          );
        } else {
          entityPlacementIdsByEntityId.delete(placement.entityId);
        }
        if (entityPlacementIds.get(placement.entityId) === quad.subject.value) {
          entityPlacementIds.delete(placement.entityId);
          entities.delete(placement.entityId);
        }
        continue;
      }
      placement.localMatrixLiteral = quad.object.value;
      placement.localMatrix = parseColumnMajorMatrixLiteral(quad.object.value);
      explicitlyPlacedAppearanceIds.add(quad.subject.value);
    }
  }

  const hasBoundaryPointMappingQuads = store.getQuads(
    null,
    rdfFactory.namedNode(SPOT_AM.hasBoundaryPointMapping),
    null,
    null,
  );
  for (const quad of hasBoundaryPointMappingQuads) {
    if (
      quad.subject.termType !== "NamedNode" ||
      quad.object.termType !== "NamedNode"
    ) {
      continue;
    }

    const mappingId = quad.object.value;
    const mappingQuads = store.getQuads(
      rdfFactory.namedNode(mappingId),
      null,
      null,
      null,
    );
    let sourcePointId: string | undefined;
    let relationName: string | undefined;
    let targetEntityId: string | undefined;
    let normalizedCoordinateValue: number | undefined;

    for (const mappingQuad of mappingQuads) {
      if (mappingQuad.predicate.termType !== "NamedNode") {
        continue;
      }

      if (
        mappingQuad.predicate.value === SPOT_AM.hasNormalizedCoordinateValue &&
        mappingQuad.object.termType === "Literal"
      ) {
        const parsed = Number(mappingQuad.object.value);
        if (Number.isFinite(parsed)) {
          normalizedCoordinateValue = parsed;
        }
        continue;
      }

      if (mappingQuad.object.termType !== "NamedNode") {
        continue;
      }

      if (mappingQuad.predicate.value === SPOT_AM.hasSourcePoint) {
        sourcePointId = mappingQuad.object.value;
        continue;
      }

      if (mappingQuad.predicate.value.startsWith("https://w3id.org/reloc#")) {
        relationName = fragment(mappingQuad.predicate.value);
        targetEntityId = mappingQuad.object.value;
      }
    }

    if (!sourcePointId || !relationName || !targetEntityId) {
      continue;
    }

    const mappings =
      boundaryPointMappingsByAppearanceId.get(quad.subject.value) ?? [];
    mappings.push({
      relationName,
      sourcePointId,
      targetEntityId,
      normalizedCoordinateValue,
    });
    boundaryPointMappingsByAppearanceId.set(quad.subject.value, mappings);
  }

  const scene: SpatialScene = {
    entities,
    placements,
    entityPlacementIds,
    entityPlacementIdsByEntityId,
    childrenByEntityId: new Map<string, string[]>(),
    rootEntityIds: [],
    version: 1,
  };

  scene.childrenByEntityId = computeChildren(entities, placements);
  scene.rootEntityIds = computeRoots(entities, placements);
  // Where each appearance's axis mappings carry the axes of its space.
  const axisMappingsByAppearanceId = new Map<
    string,
    Map<string, SpotAmAxisMapping>
  >();
  for (const quad of store.getQuads(
    null,
    rdfFactory.namedNode(SPOT_AM.hasAxisMapping),
    null,
    null,
  )) {
    if (
      quad.subject.termType !== "NamedNode" ||
      quad.object.termType !== "NamedNode"
    ) {
      continue;
    }
    const mappingNode = rdfFactory.namedNode(quad.object.value);
    const single = (predicate: string) =>
      store
        .getQuads(mappingNode, rdfFactory.namedNode(predicate), null, null)
        .find((item) => item.object.termType === "NamedNode")?.object.value;
    const sourceAxisId = single(SPOT_AM.hasSourceAxis);
    const targetAxisId = single(SPOT_AM.hasTargetAxis);
    if (!sourceAxisId || !targetAxisId) continue;
    const byAxis =
      axisMappingsByAppearanceId.get(quad.subject.value) ?? new Map();
    byAxis.set(sourceAxisId, {
      targetAxisId,
      antiparallel:
        single(SPOT_AM.hasAxisRelationType) === SPOT_AM.antiparallel,
    });
    axisMappingsByAppearanceId.set(quad.subject.value, byAxis);
  }

  hydrateSpatialSceneWorldData(scene);
  const derivedSpotAmPlacements = deriveSpotAmChainedPlacements(
    scene,
    axisDirectionsByEntityId,
    boundaryPointDescriptors,
    boundaryPointMappingsByAppearanceId,
    axisMappingsByAppearanceId,
    directionByAxisId,
    explicitlyPlacedAppearanceIds,
  );

  for (const derivedPlacement of derivedSpotAmPlacements.values()) {
    const entity = entities.get(derivedPlacement.entityId);
    const placement = placements.get(derivedPlacement.appearanceId);
    if (!entity || !placement) {
      continue;
    }

    // See deriveSpotAmChainedPlacements: only the main appearance sizes
    // the entity.
    if (entityPlacementIds.get(derivedPlacement.entityId) === placement.id) {
      entity.localAabb = derivedPlacement.centeredLocalAabb;
    } else {
      placement.localAabb = derivedPlacement.centeredLocalAabb;
    }
    placement.localMatrix = translationMatrix(
      derivedPlacement.centerInParent[0],
      derivedPlacement.centerInParent[1],
      derivedPlacement.centerInParent[2],
    );
    placement.localMatrixLiteral = matrixToColumnMajorLiteral(
      placement.localMatrix,
    );
  }

  hydrateSpatialSceneWorldData(scene);
  warnOnUnitScaleMismatches(entities, placements);
  applyDocumentTextures(entities, placements);

  return scene;
}
