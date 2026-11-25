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
  wall: "structure",
  window: "structure",
  door: "structure",
  fence: "structure",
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
