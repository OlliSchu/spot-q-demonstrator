import type { Matrix4, SpatialGraphAdapter, Vec3 } from "../types.js";

import {
  composeTransformationChain,
  extractTranslation,
  identityMatrix,
  invertAffineMatrix,
  multiplyMatrices,
  parseColumnMajorMatrixLiteral,
} from "./matrix.js";

export function resolveRootSpace(
  spaceId: string,
  graphAdapter: SpatialGraphAdapter,
): string {
  const visited = new Set<string>();
  let currentSpaceId = spaceId;
  while (true) {
    if (visited.has(currentSpaceId)) {
      throw new Error(
        `Cycle detected while resolving root space for ${spaceId}`,
      );
    }
    visited.add(currentSpaceId);
    const appearanceId = graphAdapter.getAppearanceForSpace(currentSpaceId);
    if (!appearanceId) return currentSpaceId;
    const parentSpaceId =
      graphAdapter.getParentSpaceForAppearance(appearanceId);
    if (!parentSpaceId) return currentSpaceId;
    currentSpaceId = parentSpaceId;
  }
}

function appearancesForSpace(
  spaceId: string,
  graphAdapter: SpatialGraphAdapter,
): string[] {
  if (graphAdapter.getAppearancesForSpace) {
    return graphAdapter.getAppearancesForSpace(spaceId);
  }
  const appearanceId = graphAdapter.getAppearanceForSpace(spaceId);
  return appearanceId ? [appearanceId] : [];
}

/**
 * Every root a space can reach by following any of its appearances, not just
 * the priority winner. A space with several `spot:hasAppearance` placements
 * (a document/asset bridge, say) reaches one root per placement.
 */
export function resolveRootSpaces(
  spaceId: string,
  graphAdapter: SpatialGraphAdapter,
): string[] {
  const roots = new Set<string>();

  function walk(currentSpaceId: string, visited: Set<string>): void {
    if (visited.has(currentSpaceId)) {
      throw new Error(
        `Cycle detected while resolving root space for ${currentSpaceId}`,
      );
    }
    const nextVisited = new Set(visited).add(currentSpaceId);

    const appearanceIds = appearancesForSpace(currentSpaceId, graphAdapter);
    if (appearanceIds.length === 0) {
      roots.add(currentSpaceId);
      return;
    }

    for (const appearanceId of appearanceIds) {
      const parentSpaceId =
        graphAdapter.getParentSpaceForAppearance(appearanceId);
      if (!parentSpaceId) {
        roots.add(currentSpaceId);
        continue;
      }
      walk(parentSpaceId, nextVisited);
    }
  }

  walk(spaceId, new Set());
  return [...roots].sort();
}

/**
 * Finds the chain of appearance ids from `spaceId` up to `rootSpaceId`,
 * choosing among a space's several appearances whichever one's ancestry
 * terminates at that root. Returns `null` when no such path exists.
 */
function findAppearanceChainToRoot(
  spaceId: string,
  rootSpaceId: string,
  graphAdapter: SpatialGraphAdapter,
  visited: Set<string>,
): string[] | null {
  if (spaceId === rootSpaceId) {
    return [];
  }
  if (visited.has(spaceId)) {
    throw new Error(
      `Cycle detected while resolving world matrix for ${spaceId}`,
    );
  }
  const nextVisited = new Set(visited).add(spaceId);

  for (const appearanceId of appearancesForSpace(spaceId, graphAdapter)) {
    const parentSpaceId =
      graphAdapter.getParentSpaceForAppearance(appearanceId);
    if (!parentSpaceId) {
      continue;
    }
    const parentChain = findAppearanceChainToRoot(
      parentSpaceId,
      rootSpaceId,
      graphAdapter,
      nextVisited,
    );
    if (parentChain) {
      return [appearanceId, ...parentChain];
    }
  }

  return null;
}

/**
 * Every chain of appearance ids from `spaceId` up to `rootSpaceId`. A space
 * that appears several times in the same root, such as a standard detail,
 * reaches it by several chains.
 */
function findAppearanceChainsToRoot(
  spaceId: string,
  rootSpaceId: string,
  graphAdapter: SpatialGraphAdapter,
  visited: Set<string>,
): string[][] {
  if (spaceId === rootSpaceId) {
    return [[]];
  }
  if (visited.has(spaceId)) {
    throw new Error(
      `Cycle detected while resolving world matrices for ${spaceId}`,
    );
  }
  const nextVisited = new Set(visited).add(spaceId);
  const chains: string[][] = [];
  for (const appearanceId of appearancesForSpace(spaceId, graphAdapter)) {
    const parentSpaceId =
      graphAdapter.getParentSpaceForAppearance(appearanceId);
    if (!parentSpaceId) {
      continue;
    }
    for (const parentChain of findAppearanceChainsToRoot(
      parentSpaceId,
      rootSpaceId,
      graphAdapter,
      nextVisited,
    )) {
      chains.push([appearanceId, ...parentChain]);
    }
  }
  return chains;
}

/**
 * The world matrix of every place of `spaceId` in `rootSpaceId`'s frame,
 * one per chain of appearances that reaches it. Empty when no chain does.
 */
export function resolveWorldMatrices(
  spaceId: string,
  graphAdapter: SpatialGraphAdapter,
  rootSpaceId: string,
): Matrix4[] {
  return findAppearanceChainsToRoot(
    spaceId,
    rootSpaceId,
    graphAdapter,
    new Set(),
  ).map((chain) =>
    composeTransformationChain(
      chain
        .map((appearanceId) => {
          const matrixLiteral =
            graphAdapter.getTransformationMatrixForAppearance(appearanceId);
          return matrixLiteral
            ? parseColumnMajorMatrixLiteral(matrixLiteral)
            : identityMatrix();
        })
        .reverse(),
    ),
  );
}

/**
 * Composes the world matrix of `spaceId`. Without `rootSpaceId`, walks the
 * single priority-winning appearance at each step (current behaviour,
 * verbatim). With `rootSpaceId`, chooses at each step whichever appearance's
 * ancestry terminates at that root, so a space that appears in more than one
 * tree (a document/asset bridge) can be resolved against either.
 */
export function resolveWorldMatrix(
  spaceId: string,
  graphAdapter: SpatialGraphAdapter,
  rootSpaceId?: string,
): Matrix4 {
  if (rootSpaceId === undefined) {
    const chain: Matrix4[] = [];
    const visited = new Set<string>();
    let currentSpaceId: string | null = spaceId;

    while (currentSpaceId) {
      if (visited.has(currentSpaceId)) {
        throw new Error(
          `Cycle detected while resolving world matrix for ${currentSpaceId}`,
        );
      }

      visited.add(currentSpaceId);
      const appearanceId = graphAdapter.getAppearanceForSpace(currentSpaceId);
      if (!appearanceId) {
        break;
      }

      const matrixLiteral =
        graphAdapter.getTransformationMatrixForAppearance(appearanceId);
      chain.push(
        matrixLiteral
          ? parseColumnMajorMatrixLiteral(matrixLiteral)
          : identityMatrix(),
      );
      currentSpaceId = graphAdapter.getParentSpaceForAppearance(appearanceId);
    }

    return composeTransformationChain(chain.reverse());
  }

  if (spaceId === rootSpaceId) {
    return identityMatrix();
  }

  const appearanceChain = findAppearanceChainToRoot(
    spaceId,
    rootSpaceId,
    graphAdapter,
    new Set(),
  );
  if (!appearanceChain) {
    throw new Error(`Spaces ${spaceId} and ${rootSpaceId} are disconnected`);
  }

  const chain = appearanceChain.map((appearanceId) => {
    const matrixLiteral =
      graphAdapter.getTransformationMatrixForAppearance(appearanceId);
    return matrixLiteral
      ? parseColumnMajorMatrixLiteral(matrixLiteral)
      : identityMatrix();
  });

  return composeTransformationChain(chain.reverse());
}

export function resolveWorldPosition(
  spaceId: string,
  graphAdapter: SpatialGraphAdapter,
): Vec3 {
  return extractTranslation(resolveWorldMatrix(spaceId, graphAdapter));
}

export function resolveRelativeMatrix(
  sourceSpaceId: string,
  targetSpaceId: string,
  graphAdapter: SpatialGraphAdapter,
  rootSpaceId?: string,
): Matrix4 {
  if (
    !graphAdapter.getAllSpaces().includes(sourceSpaceId) ||
    !graphAdapter.getAllSpaces().includes(targetSpaceId)
  ) {
    throw new Error("Cannot resolve a transformation for an unknown space");
  }

  const root = rootSpaceId ?? resolveRootSpace(targetSpaceId, graphAdapter);
  if (
    rootSpaceId === undefined &&
    resolveRootSpace(sourceSpaceId, graphAdapter) !== root
  ) {
    throw new Error(
      `Spaces ${sourceSpaceId} and ${targetSpaceId} are disconnected`,
    );
  }

  const sourceMatrix = resolveWorldMatrix(
    sourceSpaceId,
    graphAdapter,
    rootSpaceId,
  );
  // Validates invertibility of the source matrix too, matching the target
  // check below; an unplaceable source frame must fail the same way.
  invertAffineMatrix(sourceMatrix);
  return multiplyMatrices(
    invertAffineMatrix(
      resolveWorldMatrix(targetSpaceId, graphAdapter, rootSpaceId),
    ),
    sourceMatrix,
  );
}

export function resolveRelativeMatrices(
  sourceSpaceIds: Iterable<string>,
  targetSpaceId: string,
  graphAdapter: SpatialGraphAdapter,
): {
  matrices: Map<string, Matrix4>;
  errors: Map<string, Error>;
} {
  const spaces = new Set(graphAdapter.getAllSpaces());
  if (!spaces.has(targetSpaceId)) {
    throw new Error(
      "Cannot resolve transformations to an unknown target space",
    );
  }

  const targetRoot = resolveRootSpace(targetSpaceId, graphAdapter);
  const inverseTargetMatrix = invertAffineMatrix(
    resolveWorldMatrix(targetSpaceId, graphAdapter),
  );
  const matrices = new Map<string, Matrix4>();
  const errors = new Map<string, Error>();

  for (const sourceSpaceId of new Set(sourceSpaceIds)) {
    try {
      if (!spaces.has(sourceSpaceId)) {
        throw new Error("Cannot resolve a transformation for an unknown space");
      }
      if (resolveRootSpace(sourceSpaceId, graphAdapter) !== targetRoot) {
        throw new Error(
          `Spaces ${sourceSpaceId} and ${targetSpaceId} are disconnected`,
        );
      }
      matrices.set(
        sourceSpaceId,
        multiplyMatrices(
          inverseTargetMatrix,
          resolveWorldMatrix(sourceSpaceId, graphAdapter),
        ),
      );
    } catch (error) {
      errors.set(
        sourceSpaceId,
        error instanceof Error ? error : new Error(String(error)),
      );
    }
  }

  return { matrices, errors };
}
