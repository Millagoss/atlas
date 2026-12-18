// @atlas/scene-engine — Spatial scene construction and graph management.
//
// C05 ships the SpatialSceneBuilder which transforms an ImageAsset + DepthAsset
// pair into the canonical SpatialScene consumed by the viewer.

export const ENGINE_NAME = "@atlas/scene-engine" as const;

/** Legacy scene-graph placeholder (replaced by SpatialSceneNode in @atlas/shared). */
export interface SceneNode {
  id: string;
  name: string;
  children: SceneNode[];
}

export function createSceneGraph(): { root: SceneNode } {
  return { root: { id: "root", name: "Root", children: [] } };
}

export type { SpatialSceneBuilder, SceneBuilderOptions } from "./builder.js";
export {
  DefaultSceneBuilder,
  createSceneBuilder,
  computeBoundingBox,
  computeMeshResolution,
  generateAdaptiveMesh,
  selectMaxMeshSegments,
  generateMultiLayerMesh,
  classifyDepthToLayer,
  DEFAULT_LAYER_THRESHOLDS,
  DEFAULT_VERTICAL_SCALE,
  DEFAULT_LAYER_SPACING,
} from "./builder.js";
export type {
  BoundingBox,
  MeshGeometryData,
  MeshResolution,
  LayerThresholds,
  LayerName,
  LayerGeometryData,
  MultiLayerMeshOptions,
  MultiLayerMeshResult,
} from "./builder.js";

export type { SceneAnalyzer } from "./analysis.js";
export { DefaultSceneAnalyzer, createSceneAnalyzer } from "./analysis.js";

export type { SceneObjectAssembler, ObjectGroupingOptions } from "./objects.js";
export {
  categorizeSemanticLabel,
  DefaultSceneObjectAssembler,
  createSceneObjectAssembler,
  GroupedSceneObjectAssembler,
  createGroupedSceneObjectAssembler,
} from "./objects.js";

export type { NormalizedBounds, SceneObjectQuery, SceneObjectSource } from "./queries.js";
export {
  querySceneObjects,
  findObjectsByCategory,
  findObjectsAtPoint,
  findNearestObject,
} from "./queries.js";
export { assembleVideoObjects, queryVideoObjects, nearestVideoObject } from "./video-objects.js";
export { openSparseReplay, MAX_REPLAY_BYTES } from "./replay.js";
export { encodeSparseMembership, readSparseMembership } from "./membership.js";
export type { VideoInstance, VideoMask } from "./video-objects.js";
