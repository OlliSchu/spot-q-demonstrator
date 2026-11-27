import { identityMatrix } from "../runtime/matrix.js";
import type { Aabb3, AxisDirections, AxisName, Matrix4 } from "../types.js";
import {
  axisIndex,
  centerAabbAroundOrigin,
  centerOfAabb,
  extentForEntityInReferenceFrame,
  frameAxisForDirection,
  hydrateSpatialSceneWorldData,
  relationAxisName,
  relationInterval,
  resolveDirectionalFrame,
  type BoundaryPointDescriptor,
  type BoundaryPointMappingDescriptor,
  type DerivedSpotAmPlacement,
  type SpotAmSceneLike,
} from "./spotAm.js";

/** One `spot-am:AxisMapping` of an appearance. */
export interface SpotAmAxisMapping {
  targetAxisId: string;
  antiparallel: boolean;
}

const LOWER = 0;
const UPPER = 1;
type End = typeof LOWER | typeof UPPER;
const AXES: AxisName[] = ["X", "Y", "Z"];

interface Range {
  lower: number;
  upper: number;
}

/** A boundary point mapping, with what its point bounds on the parent's axes. */
interface ResolvedMapping extends BoundaryPointMappingDescriptor {
  /** The end of the space the point bounds. Unknown for a "Min"/"Max" point
   * without an axis mapping that agrees with the relation. */
  sourceEnd?: { axisName: AxisName; end: End };
  /** A plain boundary point: the space has no extent along this axis. */
  flattensAxis: boolean;
  /** The parent axis the point's axis lies along, from the axis mapping. */
  sourceAxis?: AxisName;
  /** The parent axis the point lies along: from the axis mapping, else the
   * point's own axis. A relation without a direction constrains this axis. */
  pointAxis: AxisName;
}

const endpointKey = (appearanceId: string, axis: AxisName, end: End) =>
  `${appearanceId}\u0000${axis}\u0000${end}`;

/**
 * The ends of sibling spaces along their parent's axes, and what pins them.
 *
 * Ends that meet share a face and become one class. A class is pinned by the
 * regions relations give it; the others are spread evenly along the chains
 * between pinned classes, so spans chained from the front of a bridge to its
 * rear split its length equally. A region taken from a sibling's derived box
 * is dependent: it places its end but never pins the chain the sibling
 * belongs to, which would otherwise feed back on itself.
 */
class EndpointSolver {
  private readonly parents = new Map<string, string>();
  private readonly intervals = new Map<string, Range[]>();
  private readonly dependentIntervals = new Map<string, Range[]>();
  /** The (appearance, axis) pairs whose ends were mentioned. */
  private readonly pairs = new Map<string, [string, string]>();

  find(key: string): string {
    if (!this.parents.has(key)) this.parents.set(key, key);
    let root = key;
    while (this.parents.get(root) !== root) root = this.parents.get(root)!;
    let current = key;
    while (this.parents.get(current) !== root) {
      const next = this.parents.get(current)!;
      this.parents.set(current, root);
      current = next;
    }
    return root;
  }

  touch(appearanceId: string, axis: AxisName, end: End): string {
    const key = endpointKey(appearanceId, axis, end);
    this.find(key);
    this.pairs.set(`${appearanceId}\u0000${axis}`, [
      endpointKey(appearanceId, axis, LOWER),
      endpointKey(appearanceId, axis, UPPER),
    ]);
    return key;
  }

  union(left: string, right: string): void {
    const leftRoot = this.find(left);
    const rightRoot = this.find(right);
    if (leftRoot !== rightRoot) this.parents.set(rightRoot, leftRoot);
  }

  addInterval(key: string, range: Range, dependent: boolean): void {
    this.find(key);
    const store = dependent ? this.dependentIntervals : this.intervals;
    const list = store.get(key) ?? [];
    list.push(range);
    store.set(key, list);
  }

  solve(): Map<string, Range> {
    const members = new Map<string, string[]>();
    for (const key of this.parents.keys()) {
      const root = this.find(key);
      const list = members.get(root) ?? [];
      list.push(key);
      members.set(root, list);
    }
    const ranges = pinnedRanges(members, this.intervals);
    for (const [root, range] of this.interpolate(ranges))
      ranges.set(root, range);
    for (const [root, range] of pinnedRanges(
      members,
      this.dependentIntervals,
    )) {
      if (!ranges.has(root)) ranges.set(root, range);
    }
    const byKey = new Map<string, Range>();
    for (const key of this.parents.keys()) {
      const range = ranges.get(this.find(key));
      if (range) byKey.set(key, range);
    }
    return byKey;
  }

  /** Spread unpinned faces evenly between the pinned faces around them. */
  private interpolate(pinned: Map<string, Range>): Map<string, Range> {
    const successors = new Map<string, Set<string>>();
    const predecessors = new Map<string, Set<string>>();
    for (const [lowerKey, upperKey] of this.pairs.values()) {
      if (!this.parents.has(lowerKey) || !this.parents.has(upperKey)) continue;
      const lower = this.find(lowerKey);
      const upper = this.find(upperKey);
      if (lower === upper) continue;
      if (!successors.has(lower)) successors.set(lower, new Set());
      successors.get(lower)!.add(upper);
      if (!predecessors.has(upper)) predecessors.set(upper, new Set());
      predecessors.get(upper)!.add(lower);
    }
    const nodes = new Set([...successors.keys(), ...predecessors.keys()]);
    const order = topologicalOrder(nodes, successors, predecessors);
    const anchor = (root: string) => {
      const range = pinned.get(root)!;
      return (range.lower + range.upper) / 2;
    };

    const below = new Map<string, [number, number]>();
    for (const root of order) {
      if (pinned.has(root)) {
        below.set(root, [anchor(root), 0]);
        continue;
      }
      let best: [number, number] | undefined;
      for (const previous of predecessors.get(root) ?? []) {
        const candidate = below.get(previous);
        if (!candidate) continue;
        const value: [number, number] = [candidate[0], candidate[1] + 1];
        if (
          !best ||
          value[0] > best[0] ||
          (value[0] === best[0] && value[1] > best[1])
        )
          best = value;
      }
      if (best) below.set(root, best);
    }
    const above = new Map<string, [number, number]>();
    for (const root of [...order].reverse()) {
      if (pinned.has(root)) {
        above.set(root, [anchor(root), 0]);
        continue;
      }
      let best: [number, number] | undefined;
      for (const following of successors.get(root) ?? []) {
        const candidate = above.get(following);
        if (!candidate) continue;
        const value: [number, number] = [candidate[0], candidate[1] + 1];
        if (
          !best ||
          value[0] < best[0] ||
          (value[0] === best[0] && value[1] > best[1])
        )
          best = value;
      }
      if (best) above.set(root, best);
    }

    const interpolated = new Map<string, Range>();
    for (const root of order) {
      if (pinned.has(root)) continue;
      const low = below.get(root);
      const high = above.get(root);
      if (!low || !high) continue;
      const value = low[0] + ((high[0] - low[0]) * low[1]) / (low[1] + high[1]);
      interpolated.set(root, { lower: value, upper: value });
    }
    return interpolated;
  }
}

function pinnedRanges(
  members: Map<string, string[]>,
  intervalsByKey: Map<string, Range[]>,
): Map<string, Range> {
  const ranges = new Map<string, Range>();
  for (const [root, keys] of members) {
    const intervals = keys.flatMap((key) => intervalsByKey.get(key) ?? []);
    if (intervals.length === 0) continue;
    if (keys.length === 1) {
      // A lone end keeps the whole region: one relation only says the end
      // lies somewhere inside it.
      ranges.set(root, {
        lower: Math.min(...intervals.map((range) => range.lower)),
        upper: Math.max(...intervals.map((range) => range.upper)),
      });
      continue;
    }
    // A shared face is one plane: the middle of what its relations allow.
    let lower = Math.max(...intervals.map((range) => range.lower));
    let upper = Math.min(...intervals.map((range) => range.upper));
    if (lower > upper) {
      lower = Math.min(...intervals.map((range) => range.lower));
      upper = Math.max(...intervals.map((range) => range.upper));
    }
    const middle = (lower + upper) / 2;
    ranges.set(root, { lower: middle, upper: middle });
  }
  return ranges;
}

/** Faces ordered so each comes after the faces below it; cycles are left out. */
function topologicalOrder(
  nodes: Set<string>,
  successors: Map<string, Set<string>>,
  predecessors: Map<string, Set<string>>,
): string[] {
  const remaining = new Map(
    [...nodes].map((node) => [node, predecessors.get(node)?.size ?? 0]),
  );
  const ready = [...remaining]
    .filter(([, count]) => count === 0)
    .map(([node]) => node)
    .sort();
  const order: string[] = [];
  while (ready.length > 0) {
    const node = ready.pop()!;
    order.push(node);
    for (const following of [...(successors.get(node) ?? [])].sort()) {
      const count = remaining.get(following)! - 1;
      remaining.set(following, count);
      if (count === 0) ready.push(following);
    }
  }
  return order;
}

function localName(iri: string): string {
  return iri.split(/[\/#]/u).at(-1) ?? iri;
}

/** The axis and end each mapping's point bounds, on the parent's axes. */
function resolveMappings(
  scene: SpotAmSceneLike,
  appearanceId: string,
  mappings: BoundaryPointMappingDescriptor[],
  descriptors: Map<string, BoundaryPointDescriptor>,
  axisMappings: Map<string, SpotAmAxisMapping>,
  directionByAxisId: Map<string, string>,
  axisDirectionsByEntityId: Map<string, AxisDirections>,
): ResolvedMapping[] {
  const placement = scene.placements.get(appearanceId);
  const parentFrame = placement?.parentEntityId
    ? resolveDirectionalFrame(
        placement.parentEntityId,
        axisDirectionsByEntityId,
        scene.entityPlacementIds,
        scene.placements,
      )
    : undefined;
  const resolved: ResolvedMapping[] = [];
  for (const mapping of mappings) {
    const descriptor = descriptors.get(mapping.sourcePointId);
    if (!descriptor) continue;
    // Where an axis mapping carries the point's axis onto the parent. The
    // target axis is matched by the direction it points in.
    let carried: { axisName: AxisName; flipped: boolean } | undefined;
    const axisMapping = descriptor.axisId
      ? axisMappings.get(descriptor.axisId)
      : undefined;
    const direction = axisMapping
      ? directionByAxisId.get(axisMapping.targetAxisId)
      : undefined;
    if (axisMapping && direction && parentFrame) {
      const target = frameAxisForDirection(parentFrame, direction);
      if (target)
        carried = {
          axisName: target.axisName,
          flipped: axisMapping.antiparallel === target.useMax,
        };
    }
    const flattensAxis = descriptor.boundKind === "Point";
    let sourceEnd: ResolvedMapping["sourceEnd"];
    if (!flattensAxis) {
      // Without an axis mapping the source axes are taken to coincide with
      // the parent's, as the exact derivation does.
      const axisName = carried?.axisName ?? descriptor.axisName;
      const flipped = carried?.flipped ?? false;
      const isMin = descriptor.boundKind === "Min";
      sourceEnd = { axisName, end: isMin !== flipped ? LOWER : UPPER };
    }
    resolved.push({
      ...mapping,
      flattensAxis,
      pointAxis: carried?.axisName ?? descriptor.axisName,
      ...(sourceEnd ? { sourceEnd } : {}),
      ...(carried ? { sourceAxis: carried.axisName } : {}),
    });
  }
  return resolved;
}

function solveSiblingGroup(
  scene: SpotAmSceneLike,
  parentEntityId: string,
  group: string[],
  mappingsByAppearanceId: Map<string, ResolvedMapping[]>,
  axisDirectionsByEntityId: Map<string, AxisDirections>,
  conflicts: Set<string>,
): Map<string, Aabb3> {
  const appearanceByEntityId = new Map<string, string>();
  for (const appearanceId of group) {
    const entityId = scene.placements.get(appearanceId)?.entityId;
    if (entityId && !appearanceByEntityId.has(entityId))
      appearanceByEntityId.set(entityId, appearanceId);
  }
  const solver = new EndpointSolver();
  const constrainedAxes = new Map<string, Set<AxisName>>(
    group.map((appearanceId) => [appearanceId, new Set<AxisName>()]),
  );
  const parentAabb = extentForEntityInReferenceFrame(
    scene,
    parentEntityId,
    parentEntityId,
  );

  for (const appearanceId of group) {
    const entityId =
      scene.placements.get(appearanceId)?.entityId ?? appearanceId;
    for (const mapping of mappingsByAppearanceId.get(appearanceId) ?? []) {
      const frame = resolveDirectionalFrame(
        mapping.targetEntityId,
        axisDirectionsByEntityId,
        scene.entityPlacementIds,
        scene.placements,
      );
      const axisName = relationAxisName(
        mapping.relationName,
        frame,
        mapping.pointAxis,
      );
      if (!axisName) continue;

      if (mapping.sourceAxis && mapping.sourceAxis !== axisName) {
        // The point lies on one axis, the relation places it on another.
        // Trusting the relation would turn a horizontal section vertical, so
        // it is dropped; a plane keeps its flatness at its parent's middle.
        conflicts.add(
          `${localName(entityId)}: ${mapping.relationName} constrains ${axisName}, ` +
            `but its boundary point lies along ${mapping.sourceAxis}`,
        );
        if (mapping.flattensAxis && parentAabb) {
          const index = axisIndex(mapping.sourceAxis);
          const middle = (parentAabb.min[index] + parentAabb.max[index]) / 2;
          const lower = solver.touch(appearanceId, mapping.sourceAxis, LOWER);
          const upper = solver.touch(appearanceId, mapping.sourceAxis, UPPER);
          solver.union(lower, upper);
          solver.addInterval(lower, { lower: middle, upper: middle }, false);
          constrainedAxes.get(appearanceId)!.add(mapping.sourceAxis);
        }
        continue;
      }

      const ends: End[] =
        mapping.sourceEnd && mapping.sourceEnd.axisName === axisName
          ? [mapping.sourceEnd.end]
          : [LOWER, UPPER];
      let keys = ends.map((end) => solver.touch(appearanceId, axisName, end));
      if (mapping.flattensAxis) {
        keys = [
          solver.touch(appearanceId, axisName, LOWER),
          solver.touch(appearanceId, axisName, UPPER),
        ];
        solver.union(keys[0]!, keys[1]!);
      }

      const targetAppearanceId = appearanceByEntityId.get(
        mapping.targetEntityId,
      );
      const face =
        targetAppearanceId && mapping.relationName.startsWith("meet")
          ? (() => {
              const direction = mapping.relationName.match(
                /(Front|Rear|Left|Right|Top|Bottom)$/u,
              )?.[1];
              const resolved = direction
                ? frameAxisForDirection(frame, direction)
                : null;
              return resolved
                ? {
                    axisName: resolved.axisName,
                    end: (resolved.useMax ? UPPER : LOWER) as End,
                  }
                : undefined;
            })()
          : undefined;
      if (targetAppearanceId && face) {
        const faceKey = solver.touch(
          targetAppearanceId,
          face.axisName,
          face.end,
        );
        for (const key of keys) solver.union(key, faceKey);
        constrainedAxes.get(appearanceId)!.add(axisName);
        constrainedAxes.get(targetAppearanceId)!.add(face.axisName);
        continue;
      }

      const targetAabb = extentForEntityInReferenceFrame(
        scene,
        mapping.targetEntityId,
        parentEntityId,
      );
      if (!targetAabb) continue;
      const interval = relationInterval(
        mapping.relationName,
        targetAabb,
        frame,
        mapping.normalizedCoordinateValue,
        mapping.pointAxis,
      );
      if (!interval) continue;
      for (const key of keys)
        solver.addInterval(
          key,
          { lower: interval.lowerValue, upper: interval.upperValue },
          targetAppearanceId !== undefined,
        );
      constrainedAxes.get(appearanceId)!.add(axisName);
    }
  }

  const ranges = solver.solve();
  const result = new Map<string, Aabb3>();
  for (const appearanceId of group) {
    const mappings = mappingsByAppearanceId.get(appearanceId) ?? [];
    const fallback =
      parentAabb ??
      (mappings[0]
        ? extentForEntityInReferenceFrame(
            scene,
            mappings[0].targetEntityId,
            parentEntityId,
          )
        : null);
    if (!fallback) continue;
    const aabb: Aabb3 = {
      min: [...fallback.min] as Aabb3["min"],
      max: [...fallback.max] as Aabb3["max"],
    };
    let hasRange = false;
    for (const axisName of AXES) {
      if (!constrainedAxes.get(appearanceId)!.has(axisName)) continue;
      let lowerRange = ranges.get(endpointKey(appearanceId, axisName, LOWER));
      let upperRange = ranges.get(endpointKey(appearanceId, axisName, UPPER));
      if (!lowerRange && !upperRange) continue;
      // With one end unknown, the space spans the region of the other.
      lowerRange = lowerRange ?? upperRange!;
      upperRange = upperRange ?? lowerRange;
      const index = axisIndex(axisName);
      aabb.min[index] = Math.min(lowerRange.lower, upperRange.upper);
      aabb.max[index] = Math.max(lowerRange.lower, upperRange.upper);
      hasRange = true;
    }
    if (hasRange) result.set(appearanceId, aabb);
  }
  return result;
}

function depth(scene: SpotAmSceneLike, entityId: string | undefined): number {
  let count = 0;
  const visited = new Set<string>();
  let current = entityId;
  while (current && !visited.has(current)) {
    visited.add(current);
    count += 1;
    const placementId = scene.entityPlacementIds.get(current);
    current = placementId
      ? scene.placements.get(placementId)?.parentEntityId
      : undefined;
  }
  return count;
}

const signature = (aabbs: Map<string, Aabb3>) =>
  JSON.stringify(
    [...aabbs]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([id, aabb]) => [
        id,
        [...aabb.min, ...aabb.max].map((value) => Math.round(value * 1e9)),
      ]),
  );

function translation(center: [number, number, number]): Matrix4 {
  const matrix = identityMatrix();
  matrix[12] = center[0];
  matrix[13] = center[1];
  matrix[14] = center[2];
  return matrix;
}

/**
 * Places the appearances that SPOT-AM locates, the way the Blender add-on
 * does on import, so both tools show the same regions.
 *
 * Beyond the region rules of the fuzzy derivation:
 * - axis mappings tell which end of a space a min or max point bounds
 * - a plain boundary point flattens its axis to the middle of its region,
 *   so a section stays a plane and a camera a point
 * - siblings that meet share a face, and faces no relation pins are spread
 *   evenly between the pinned ones, so chained spans resolve
 * - `disjoint*` places a point in the band one third beyond the face
 * - a relation constraining another axis than its point lies along is
 *   dropped and reported in `conflicts`
 *
 * Siblings are solved together and re-solved until stable, parents before
 * their children. An appearance with an explicit matrix is left as it is.
 * The scene is updated in place as placements are derived.
 */
export function deriveSpotAmChainedPlacements(
  scene: SpotAmSceneLike,
  axisDirectionsByEntityId: Map<string, AxisDirections>,
  boundaryPointDescriptors: Map<string, BoundaryPointDescriptor>,
  boundaryPointMappingsByAppearanceId: Map<
    string,
    BoundaryPointMappingDescriptor[]
  >,
  axisMappingsByAppearanceId: Map<string, Map<string, SpotAmAxisMapping>>,
  directionByAxisId: Map<string, string>,
  explicitlyPlacedAppearanceIds: ReadonlySet<string> = new Set(),
  conflicts: Set<string> = new Set(),
): Map<string, DerivedSpotAmPlacement> {
  hydrateSpatialSceneWorldData(scene);
  const mappingsByAppearanceId = new Map<string, ResolvedMapping[]>();
  const groups = new Map<string, string[]>();
  for (const [appearanceId, mappings] of boundaryPointMappingsByAppearanceId) {
    const placement = scene.placements.get(appearanceId);
    if (!placement?.parentEntityId || mappings.length === 0) continue;
    // An explicit matrix states the position outright.
    if (explicitlyPlacedAppearanceIds.has(appearanceId)) continue;
    const resolved = resolveMappings(
      scene,
      appearanceId,
      mappings,
      boundaryPointDescriptors,
      axisMappingsByAppearanceId.get(appearanceId) ?? new Map(),
      directionByAxisId,
      axisDirectionsByEntityId,
    );
    if (resolved.length === 0) continue;
    mappingsByAppearanceId.set(appearanceId, resolved);
    const group = groups.get(placement.parentEntityId) ?? [];
    group.push(appearanceId);
    groups.set(placement.parentEntityId, group);
  }

  const derived = new Map<string, DerivedSpotAmPlacement>();
  const parents = [...groups.keys()].sort(
    (left, right) =>
      depth(scene, left) - depth(scene, right) || left.localeCompare(right),
  );
  for (const parentEntityId of parents) {
    const group = groups.get(parentEntityId)!;
    let previous = new Map<string, Aabb3>();
    for (let pass = 0; pass <= group.length; pass += 1) {
      const solved = solveSiblingGroup(
        scene,
        parentEntityId,
        group,
        mappingsByAppearanceId,
        axisDirectionsByEntityId,
        conflicts,
      );
      for (const [appearanceId, aabbInParent] of solved) {
        const placement = scene.placements.get(appearanceId)!;
        const entity = scene.entities.get(placement.entityId);
        const centerInParent = centerOfAabb(aabbInParent);
        const centered = centerAabbAroundOrigin(aabbInParent);
        // The entity's own box is the region of its main appearance. Another
        // appearance, a sheet laying the space out, keeps its region on the
        // placement, as the add-on keeps it on a document proxy; otherwise
        // whichever is derived last would size the space everywhere.
        if (scene.entityPlacementIds.get(placement.entityId) === appearanceId) {
          if (entity) entity.localAabb = centered;
        } else {
          placement.localAabb = centered;
        }
        placement.localMatrix = translation(centerInParent);
        derived.set(appearanceId, {
          appearanceId,
          entityId: placement.entityId,
          aabbInParent,
          centerInParent,
          centeredLocalAabb: centerAabbAroundOrigin(aabbInParent),
        });
      }
      hydrateSpatialSceneWorldData(scene);
      const stable = signature(solved) === signature(previous);
      previous = solved;
      if (stable) break;
    }
  }
  return derived;
}
