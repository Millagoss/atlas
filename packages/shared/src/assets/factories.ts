// @atlas/shared/assets/factories — Immutable asset factories.
//
// Factories are the *only* supported way to construct assets. They fill in
// defaults (id, timestamp), normalize the metadata record, and deep-freeze the
// resulting object so callers cannot mutate it afterwards. Pipeline stages then
// produce *new* assets through these factories instead of mutating existing
// ones.

import { generateId } from "../utils/index.js";
import { SPARSE_REPLAY, type Asset, type VideoObjectCollectionAsset } from "./types.js";
import { validateAsset } from "./validation.js";
import type {
  AnalyzedSemanticRegion,
  AssetInitOptions,
  AssetMetadata,
  DepthAsset,
  Dimensions,
  DimensionedAssetInitOptions,
  ImageAsset,
  MeshAsset,
  MeshAssetInitOptions,
  ProcessedImageAsset,
  SceneAnalysisAsset,
  SceneAnalysisAssetInitOptions,
  SceneObject,
  SceneObjectCollectionAsset,
  SceneObjectCollectionAssetInitOptions,
  SemanticAsset,
  SemanticAssetInitOptions,
  SemanticMask,
  SpatialScene,
  SpatialSceneInitOptions,
  SpatialSceneNode,
  VideoAsset,
  VideoAssetInitOptions,
} from "./types.js";

/** Timestamp helper kept central so tests can override behavior predictably. */
function nowIso(): string {
  return new Date().toISOString();
}

/**
 * Deep-freeze an asset and its metadata record.
 *
 * `Object.freeze` is shallow on its own; because `metadata` is the only nested
 * object on an asset we freeze it explicitly to genuinely enforce immutability
 * without pulling in a deep-freeze library.
 */
function freezeAsset<T extends object>(asset: T): Readonly<T> {
  const obj = asset as unknown as {
    metadata?: AssetMetadata;
    dimensions?: Dimensions;
    root?: SpatialSceneNode;
    masks?: SemanticMask;
    regions?: readonly AnalyzedSemanticRegion[];
    objects?: readonly SceneObject[];
  };
  const meta = obj.metadata;
  if (meta && typeof meta === "object") {
    Object.freeze(meta);
  }
  const dims = obj.dimensions;
  if (dims && typeof dims === "object") {
    Object.freeze(dims);
  }
  const root = obj.root;
  if (root && typeof root === "object") {
    freezeSceneNode(root);
  }
  const masks = obj.masks;
  if (masks && typeof masks === "object") {
    freezeSemanticMask(masks);
  }
  const regions = obj.regions;
  if (regions && Array.isArray(regions)) {
    freezeAnalyzedRegions(regions);
  }
  const objects = obj.objects;
  if (objects && Array.isArray(objects)) {
    freezeSceneObjects(objects);
  }
  return Object.freeze(asset);
}

/** Deep-freeze scene objects and every nested regionIds/bounds/centroid/depth record. */
function freezeSceneObjects(objects: readonly SceneObject[]): void {
  for (const obj of objects) {
    Object.freeze(obj.regionIds);
    Object.freeze(obj.bounds);
    Object.freeze(obj.centroid);
    Object.freeze(obj.depth);
    Object.freeze(obj);
  }
  Object.freeze(objects);
}

/** Deep-freeze analyzed regions and every nested bounds/centroid/depth record. */
function freezeAnalyzedRegions(regions: readonly AnalyzedSemanticRegion[]): void {
  for (const region of regions) {
    Object.freeze(region.bounds);
    Object.freeze(region.centroid);
    Object.freeze(region.depth);
    Object.freeze(region);
  }
  Object.freeze(regions);
}

/** Deep-freeze a semantic mask and all its regions, enforcing immutability. */
function freezeSemanticMask(masks: SemanticMask): void {
  for (const region of masks.regions) {
    Object.freeze(region);
  }
  Object.freeze(masks.regions);
  Object.freeze(masks);
}

/** Normalize caller-supplied metadata into a non-null frozen record. */
function normalizeMetadata(metadata?: AssetMetadata): AssetMetadata {
  const copy: Record<string, unknown> = { ...(metadata ?? {}) };
  return Object.freeze(copy);
}

/** Build the shared base fields, applying defaults for `id` / `createdAt`. */
function buildBaseFields(options: AssetInitOptions): {
  readonly id: string;
  readonly createdAt: string;
  readonly mimeType: string;
  readonly metadata: AssetMetadata;
} {
  return {
    id: options.id ?? generateId(),
    createdAt: options.createdAt ?? nowIso(),
    mimeType: options.mimeType,
    metadata: normalizeMetadata(options.metadata),
  };
}

/**
 * Create an immutable {@link ImageAsset}.
 *
 * @example
 * ```ts
 * const image = createImageAsset({
 *   mimeType: "image/png",
 *   dimensions: { width: 1920, height: 1080 },
 * });
 * ```
 */
export function createImageAsset(options: DimensionedAssetInitOptions): ImageAsset {
  const base = buildBaseFields(options);
  return freezeAsset<ImageAsset>({
    ...base,
    type: "image",
    dimensions: options.dimensions,
  });
}

/**
 * Create an immutable {@link ProcessedImageAsset}.
 *
 * Semantically distinct from {@link createImageAsset}: a processed image is the
 * normalized output of an image-processing stage, not a raw input.
 */
export function createProcessedImageAsset(
  options: DimensionedAssetInitOptions,
): ProcessedImageAsset {
  const base = buildBaseFields(options);
  return freezeAsset<ProcessedImageAsset>({
    ...base,
    type: "processed-image",
    dimensions: options.dimensions,
  });
}

/**
 * Create an immutable {@link VideoAsset}.
 */
export function createVideoAsset(options: VideoAssetInitOptions): VideoAsset {
  const base = buildBaseFields(options);
  return freezeAsset<VideoAsset>({
    ...base,
    type: "video",
    dimensions: options.dimensions,
    durationSeconds: options.durationSeconds,
    frameCount: options.frameCount,
  });
}

/**
 * Create an immutable {@link MeshAsset} for a reconstructed 3D asset (e.g. `.glb` or `.splat`).
 */
export function createMeshAsset(options: MeshAssetInitOptions): MeshAsset {
  const format = options.format ?? "glb";
  const base = buildBaseFields({
    ...options,
    mimeType:
      options.mimeType || (format === "splat" ? "application/octet-stream" : "model/gltf-binary"),
  });
  return freezeAsset<MeshAsset>({
    ...base,
    type: "mesh",
    format,
    sourceAssetId: options.sourceAssetId,
    model: options.model,
    vertexCount: options.vertexCount,
    triangleCount: options.triangleCount,
    processingTime: options.processingTime,
  });
}

/**
 * Create an immutable {@link DepthAsset}.
 *
 * A depth asset describes a per-pixel depth map. The depth buffer itself is
 * owned by a future storage/loader layer; this factory describes the map's
 * shape and metadata only.
 */
export function createDepthAsset(options: DimensionedAssetInitOptions): DepthAsset {
  const base = buildBaseFields(options);
  return freezeAsset<DepthAsset>({
    ...base,
    type: "depth",
    dimensions: options.dimensions,
  });
}

/**
 * Create an immutable {@link SemanticAsset}.
 *
 * A semantic asset describes a per-pixel class labelling of the source image.
 * The factory owns the structural fields (`sourceImageId`, `model`, `classes`,
 * `masks`, `confidence`, `processingTime`); lineage and provider-specific
 * diagnostics can be attached via `metadata`.
 */
export function createSemanticAsset(options: SemanticAssetInitOptions): SemanticAsset {
  const base = buildBaseFields(options);
  return freezeAsset<SemanticAsset>({
    ...base,
    type: "semantic",
    dimensions: options.dimensions,
    sourceImageId: options.sourceImageId,
    model: options.model,
    classes: Object.freeze([...options.classes]),
    masks: options.masks,
    confidence: options.confidence,
    processingTime: options.processingTime,
  });
}

/**
 * Create an immutable {@link SceneAnalysisAsset}.
 *
 * Regions are deep-frozen (including nested bounds, centroid, and depth).
 * `regionCount` is derived from `regions.length`.
 */
export function createSceneAnalysisAsset(
  options: SceneAnalysisAssetInitOptions,
): SceneAnalysisAsset {
  const base = buildBaseFields(options);
  const regions = Object.freeze([...options.regions]);
  return freezeAsset<SceneAnalysisAsset>({
    ...base,
    type: "scene-analysis",
    dimensions: options.dimensions,
    sourceImageId: options.sourceImageId,
    sourceDepthId: options.sourceDepthId,
    sourceSemanticId: options.sourceSemanticId,
    regions,
    regionCount: regions.length,
    processingTime: options.processingTime,
  });
}

/**
 * Create an immutable {@link SceneObjectCollectionAsset}.
 *
 * Independent copies of objects, regionIds, bounds, centroid, and depth are
 * made and deep-frozen. `objectCount` is derived from `objects.length`.
 */
export function createSceneObjectCollectionAsset(
  options: SceneObjectCollectionAssetInitOptions,
): SceneObjectCollectionAsset {
  const base = buildBaseFields({
    ...options,
    mimeType: options.mimeType ?? "application/json",
  });
  const objects = Object.freeze(
    options.objects.map((obj) =>
      Object.freeze({
        id: obj.id,
        category: obj.category,
        label: obj.label,
        regionIds: Object.freeze([...obj.regionIds]),
        confidence: obj.confidence,
        coverage: obj.coverage,
        bounds: Object.freeze({ ...obj.bounds }),
        centroid: Object.freeze({ ...obj.centroid }),
        depth: Object.freeze({ ...obj.depth }),
      }),
    ),
  );
  return freezeAsset<SceneObjectCollectionAsset>({
    ...base,
    type: "scene-objects",
    dimensions: Object.freeze({ ...options.dimensions }),
    sourceImageId: options.sourceImageId,
    sourceDepthId: options.sourceDepthId,
    sourceSemanticId: options.sourceSemanticId,
    sourceAnalysisId: options.sourceAnalysisId,
    objects,
    objectCount: objects.length,
    processingTime: options.processingTime,
  });
}

/**
 * Deep-freeze a scene-graph node and all its descendants, enforcing the
 * immutability contract of {@link SpatialScene} without a deep-freeze library.
 */
function freezeSceneNode(node: SpatialSceneNode): void {
  if (node.bounds3D) {
    Object.freeze(node.bounds3D.min);
    Object.freeze(node.bounds3D.max);
    Object.freeze(node.bounds3D);
  }
  if (node.centroid3D) Object.freeze(node.centroid3D);
  for (const child of node.children) {
    freezeSceneNode(child);
  }
  if (Array.isArray(node.children)) {
    Object.freeze(node.children);
  }
  if (node.bounds) {
    Object.freeze(node.bounds);
  }
  if (node.centroid) {
    Object.freeze(node.centroid);
  }
  if (node.depth) {
    Object.freeze(node.depth);
  }
  if (node.regionIds && Array.isArray(node.regionIds)) {
    Object.freeze(node.regionIds);
  }
  Object.freeze(node);
}

/**
 * Create an immutable {@link SpatialScene}, the canonical scene representation
 * produced by a scene builder.
 *
 * Lineage (source asset ids), processing time, and node counts should be
 * injected via `metadata`; the factory itself only owns the structural fields.
 */
export function createSpatialScene(options: SpatialSceneInitOptions): SpatialScene {
  const base = buildBaseFields(options);
  const runtime = options[SPARSE_REPLAY];
  return freezeAsset<SpatialScene>({
    ...base,
    ...(options.videoObjects && { videoObjects: options.videoObjects }),
    ...(runtime && { [SPARSE_REPLAY]: Object.freeze(runtime) }),
    type: "spatial-scene",
    dimensions: options.dimensions,
    root: options.root,
  });
}

export function createVideoObjectCollectionAsset(
  options: Omit<VideoObjectCollectionAsset, keyof Asset> & Omit<AssetInitOptions, "mimeType">,
): VideoObjectCollectionAsset {
  const result = validateAsset({
    ...options,
    ...buildBaseFields({ ...options, mimeType: "application/json" }),
    type: "video-objects",
  });
  if (!result.ok) throw new Error(result.error.message);
  if (result.data.type !== "video-objects") throw new Error("Invalid video object collection");
  return result.data;
}
