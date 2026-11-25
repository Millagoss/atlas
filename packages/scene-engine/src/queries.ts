// @atlas/scene-engine/queries — Spatial & Semantic Queries over Scene Objects.
//
// P3.7 exposes deterministic query helpers over SceneObjectCollectionAsset
// and SceneObject arrays without coupling callers to raw segmentation masks.

import type { SceneObject, SceneObjectCategory, SceneObjectCollectionAsset } from "@atlas/shared";

/** Normalized 2D rectangle in [0..1] image space. */
export interface NormalizedBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Filter criteria for {@link querySceneObjects}.
 * All specified predicates are combined with logical AND.
 */
export interface SceneObjectQuery {
  readonly category?: SceneObjectCategory;
  readonly minConfidence?: number;
  readonly minCoverage?: number;
  readonly depthRange?: {
    readonly min?: number;
    readonly max?: number;
  };
  readonly intersectsBounds?: NormalizedBounds;
}

export type SceneObjectSource = SceneObjectCollectionAsset | readonly SceneObject[];

function resolveObjects(source: SceneObjectSource): readonly SceneObject[] {
  return Array.isArray(source) ? source : (source as SceneObjectCollectionAsset).objects;
}

function boundsIntersect(a: NormalizedBounds, b: NormalizedBounds): boolean {
  return !(
    a.x + a.width < b.x ||
    b.x + b.width < a.x ||
    a.y + a.height < b.y ||
    b.y + b.height < a.y
  );
}

function pointInBounds(x: number, y: number, b: NormalizedBounds): boolean {
  return x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height;
}

/**
 * Query scene objects matching all specified criteria.
 */
export function querySceneObjects(
  source: SceneObjectSource,
  query: SceneObjectQuery = {},
): SceneObject[] {
  const objects = resolveObjects(source);

  return objects.filter((obj) => {
    if (query.category !== undefined && obj.category !== query.category) {
      return false;
    }
    if (query.minConfidence !== undefined && obj.confidence < query.minConfidence) {
      return false;
    }
    if (query.minCoverage !== undefined && obj.coverage < query.minCoverage) {
      return false;
    }
    if (query.depthRange !== undefined) {
      if (query.depthRange.min !== undefined && obj.depth.max < query.depthRange.min) {
        return false;
      }
      if (query.depthRange.max !== undefined && obj.depth.min > query.depthRange.max) {
        return false;
      }
    }
    if (
      query.intersectsBounds !== undefined &&
      !boundsIntersect(obj.bounds, query.intersectsBounds)
    ) {
      return false;
    }
    return true;
  });
}

/**
 * Find all scene objects belonging to a canonical category.
 */
export function findObjectsByCategory(
  source: SceneObjectSource,
  category: SceneObjectCategory,
): SceneObject[] {
  return querySceneObjects(source, { category });
}

/**
 * Find all scene objects whose 2D bounds contain `(x, y)` in normalized [0..1] space,
 * ordered from smallest bounding-box area to largest (most specific first).
 */
export function findObjectsAtPoint(source: SceneObjectSource, x: number, y: number): SceneObject[] {
  const matches = resolveObjects(source).filter((obj) => pointInBounds(x, y, obj.bounds));
  return matches.sort((a, b) => {
    const areaA = a.bounds.width * a.bounds.height;
    const areaB = b.bounds.width * b.bounds.height;
    return areaA - areaB;
  });
}

/**
 * Find the scene object whose 2D centroid is closest to `(x, y)` in normalized [0..1] space.
 * Returns `null` if the collection is empty.
 */
export function findNearestObject(
  source: SceneObjectSource,
  x: number,
  y: number,
): SceneObject | null {
  const objects = resolveObjects(source);
  if (objects.length === 0) return null;

  let nearest: SceneObject | null = null;
  let bestDistSq = Infinity;

  for (const obj of objects) {
    const dx = obj.centroid.x - x;
    const dy = obj.centroid.y - y;
    const distSq = dx * dx + dy * dy;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      nearest = obj;
    }
  }

  return nearest;
}
