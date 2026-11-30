// @atlas/scene-engine/objects — Deterministic Scene Object Assembly.
//
// P3.3 creates a stable logical-object layer between analyzed semantic regions
// and spatial-scene construction. An analyzed semantic region is evidence; a
// Scene Object is a product-facing logical entity referencing one or more
// regions and assigning them a model-independent category.

import {
  createSceneObjectCollectionAsset,
  type AnalyzedSemanticRegion,
  type SceneAnalysisAsset,
  type SceneObject,
  type SceneObjectCategory,
  type SceneObjectCollectionAsset,
} from "@atlas/shared";

/**
 * Canonical mapping from semantic class labels to Atlas scene object categories.
 *
 * Kept as static readonly data in code without configuration, regex, or external ontologies.
 */
const LABEL_TO_CATEGORY: Readonly<Record<string, SceneObjectCategory>> = {
  // structure
  building: "structure",
  house: "structure",
  garage: "structure",
  roof: "structure",
  ceiling: "structure",
  wall: "structure",
  floor: "structure",
  window: "structure",
  door: "structure",
  fence: "structure",
  // furniture
  furniture: "furniture",
  bed: "furniture",
  chair: "furniture",
  table: "furniture",
  sofa: "furniture",
  couch: "furniture",
  desk: "furniture",
  cabinet: "furniture",
  // terrain
  ground: "terrain",
  grass: "terrain",
  soil: "terrain",
  sand: "terrain",
  // vegetation
  vegetation: "vegetation",
  tree: "vegetation",
  trees: "vegetation",
  bush: "vegetation",
  shrub: "vegetation",
  plant: "vegetation",
  // water
  water: "water",
  pool: "water",
  "swimming pool": "water",
  // infrastructure
  road: "infrastructure",
  driveway: "infrastructure",
  sidewalk: "infrastructure",
  path: "infrastructure",
  // sky
  sky: "sky",
};

/**
 * Normalize provider-specific semantic labels into stable Atlas categories.
 *
 * Normalizes input with `trim().toLowerCase()` before lookup.
 * Unrecognized or empty labels map to `"unknown"`.
 */
export function categorizeSemanticLabel(label: string): SceneObjectCategory {
  const normalized = label.trim().toLowerCase();
  return LABEL_TO_CATEGORY[normalized] ?? "unknown";
}

/**
 * Public contract for scene object assembly.
 */
export interface SceneObjectAssembler {
  assemble(analysis: SceneAnalysisAsset): Promise<SceneObjectCollectionAsset>;
}

/**
 * Default Scene Object Assembler.
 *
 * Maps analyzed semantic regions into canonical Scene Objects with normalized
 * categories and deterministic identifiers while preserving full lineage.
 */
export class DefaultSceneObjectAssembler implements SceneObjectAssembler {
  assemble(analysis: SceneAnalysisAsset): Promise<SceneObjectCollectionAsset> {
    const start = Date.now();

    // ponytail: P3.3 intentionally maps one analyzed region to one Scene Object.
    // Multi-region grouping belongs in a later assembler strategy after real
    // segmentation data exists.
    const objects: SceneObject[] = analysis.regions.map(
      (region: AnalyzedSemanticRegion): SceneObject => ({
        id: `${analysis.id}:object:${String(region.classIndex)}:${String(region.componentIndex)}`,
        category: categorizeSemanticLabel(region.label),
        label: region.label,
        regionIds: [region.id],
        confidence: region.confidence,
        coverage: region.coverage,
        bounds: { ...region.bounds },
        centroid: { ...region.centroid },
        depth: { ...region.depth },
      }),
    );

    const collection = createSceneObjectCollectionAsset({
      dimensions: analysis.dimensions,
      sourceImageId: analysis.sourceImageId,
      sourceDepthId: analysis.sourceDepthId,
      sourceSemanticId: analysis.sourceSemanticId,
      sourceAnalysisId: analysis.id,
      objects,
      processingTime: Date.now() - start,
    });

    return Promise.resolve(collection);
  }
}

/**
 * Factory: create the default {@link SceneObjectAssembler}.
 */
export function createSceneObjectAssembler(): SceneObjectAssembler {
  return new DefaultSceneObjectAssembler();
}

/**
 * Configuration options for {@link GroupedSceneObjectAssembler}.
 */
export interface ObjectGroupingOptions {
  /** Maximum normalized 2D bounding-box gap to consider two regions adjacent (default: 0.05). */
  readonly maxGap?: number;
  /** Maximum difference in mean depth to group two regions (default: 0.2). */
  readonly maxDepthDelta?: number;
  /** Whether to group by canonical category or normalized label (default: "category"). */
  readonly matchMode?: "category" | "label";
}

function boxesWithinGap(
  a: AnalyzedSemanticRegion["bounds"],
  b: AnalyzedSemanticRegion["bounds"],
  gap: number,
): boolean {
  const aRight = a.x + a.width;
  const aBottom = a.y + a.height;
  const bRight = b.x + b.width;
  const bBottom = b.y + b.height;

  return !(aRight + gap < b.x || bRight + gap < a.x || aBottom + gap < b.y || bBottom + gap < a.y);
}

function mergeRegionCluster(
  analysisId: string,
  cluster: readonly AnalyzedSemanticRegion[],
  groupIndex: number,
): SceneObject {
  const first = cluster[0];
  if (!first) {
    throw new Error("Cannot merge an empty region cluster.");
  }
  const primary = cluster.reduce((best, r) => (r.coverage > best.coverage ? r : best), first);
  const category = categorizeSemanticLabel(primary.label);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let minDepth = Infinity;
  let maxDepth = -Infinity;

  let totalWeight = 0;
  let weightedConf = 0;
  let weightedCx = 0;
  let weightedCy = 0;
  let weightedDepthMean = 0;
  let totalCoverage = 0;

  for (const r of cluster) {
    minX = Math.min(minX, r.bounds.x);
    minY = Math.min(minY, r.bounds.y);
    maxX = Math.max(maxX, r.bounds.x + r.bounds.width);
    maxY = Math.max(maxY, r.bounds.y + r.bounds.height);
    minDepth = Math.min(minDepth, r.depth.min);
    maxDepth = Math.max(maxDepth, r.depth.max);

    const w = r.pixelCount > 0 ? r.pixelCount : Math.max(r.coverage, 1e-6);
    totalWeight += w;
    weightedConf += r.confidence * w;
    weightedCx += r.centroid.x * w;
    weightedCy += r.centroid.y * w;
    weightedDepthMean += r.depth.mean * w;
    totalCoverage += r.coverage;
  }

  return {
    id: `${analysisId}:group:${category}:${String(groupIndex)}`,
    category,
    label: primary.label,
    regionIds: cluster.map((r) => r.id),
    confidence: Math.min(1, Math.max(0, weightedConf / totalWeight)),
    coverage: Math.min(1, totalCoverage),
    bounds: {
      x: minX,
      y: minY,
      width: maxX - minX,
      height: maxY - minY,
    },
    centroid: {
      x: weightedCx / totalWeight,
      y: weightedCy / totalWeight,
    },
    depth: {
      min: minDepth,
      max: maxDepth,
      mean: weightedDepthMean / totalWeight,
    },
  };
}

/**
 * Multi-Region Scene Object Assembler (P3.7).
 *
 * Groups spatially adjacent semantic regions with compatible category/label
 * and depth into composite {@link SceneObject} entities while preserving full
 * `regionIds` lineage.
 */
export class GroupedSceneObjectAssembler implements SceneObjectAssembler {
  private readonly maxGap: number;
  private readonly maxDepthDelta: number;
  private readonly matchMode: "category" | "label";

  constructor(options: ObjectGroupingOptions = {}) {
    this.maxGap = options.maxGap ?? 0.05;
    this.maxDepthDelta = options.maxDepthDelta ?? 0.2;
    this.matchMode = options.matchMode ?? "category";
  }

  assemble(analysis: SceneAnalysisAsset): Promise<SceneObjectCollectionAsset> {
    const start = Date.now();
    const regions = analysis.regions;
    const n = regions.length;
    const visited = new Array<boolean>(n).fill(false);

    const keyOf = (r: AnalyzedSemanticRegion): string =>
      this.matchMode === "label" ? r.label.trim().toLowerCase() : categorizeSemanticLabel(r.label);

    const objects: SceneObject[] = [];

    for (let i = 0; i < n; i++) {
      if (visited[i]) continue;
      const seed = regions[i];
      if (!seed) continue;
      visited[i] = true;

      const cluster: AnalyzedSemanticRegion[] = [seed];
      const baseKey = keyOf(seed);

      // BFS to find all transitively adjacent, depth-compatible regions with the same key
      let head = 0;
      while (head < cluster.length) {
        const current = cluster[head++];
        if (!current) break;
        for (let j = 0; j < n; j++) {
          if (visited[j]) continue;
          const candidate = regions[j];
          if (!candidate) continue;
          if (keyOf(candidate) !== baseKey) continue;
          if (Math.abs(current.depth.mean - candidate.depth.mean) > this.maxDepthDelta) continue;
          if (!boxesWithinGap(current.bounds, candidate.bounds, this.maxGap)) continue;

          visited[j] = true;
          cluster.push(candidate);
        }
      }

      objects.push(mergeRegionCluster(analysis.id, cluster, objects.length));
    }

    const collection = createSceneObjectCollectionAsset({
      dimensions: analysis.dimensions,
      sourceImageId: analysis.sourceImageId,
      sourceDepthId: analysis.sourceDepthId,
      sourceSemanticId: analysis.sourceSemanticId,
      sourceAnalysisId: analysis.id,
      objects,
      processingTime: Date.now() - start,
    });

    return Promise.resolve(collection);
  }
}

/**
 * Factory: create a multi-region {@link GroupedSceneObjectAssembler}.
 */
export function createGroupedSceneObjectAssembler(
  options?: ObjectGroupingOptions,
): SceneObjectAssembler {
  return new GroupedSceneObjectAssembler(options);
}
