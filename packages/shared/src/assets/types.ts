// @atlas/shared/assets/types — Canonical asset type contracts for the Atlas pipeline.
//
// Assets are the lingua franca of the platform. Every pipeline stage consumes
// and produces well-defined assets rather than raw browser objects (File, Blob,
// ImageBitmap, ...). These contracts intentionally describe *data* only: they
// carry no decoding, storage, rendering, or browser-API concerns.
//
// All asset fields are `readonly`. Assets are immutable by contract and are
// deep-frozen by their factories (see `factories.ts`).

/**
 * Discriminator for the different asset kinds.
 *
 * Future stages will extend this union with additional kinds such as
 * `"runtime-scene"`, `"mesh"`, and `"texture"`. Those asset models are
 * intentionally NOT implemented yet.
 */
export type AssetType =
  | "image"
  | "processed-image"
  | "video"
  | "depth"
  | "semantic"
  | "scene-analysis"
  | "scene-objects"
  | "video-objects"
  | "mesh"
  | "spatial-scene";

/**
 * Free-form metadata record. This is the extension point pipeline stages use to
 * attach stage-specific data (processing parameters, lineage, depth statistics,
 * ...) without bloating the base schema.
 */
export type AssetMetadata = Readonly<Record<string, unknown>>;

/**
 * Base contract shared by every Atlas asset.
 *
 * Fields are chosen to be genuinely useful for future pipeline stages without
 * over-designing the schema:
 * - `id` — stable unique identifier (UUID v7 recommended via `generateId`).
 * - `type` — discriminator used by validators and downstream stages.
 * - `createdAt` — creation timestamp in ISO 8601.
 * - `mimeType` — original media type of the underlying data.
 * - `metadata` — open extension point for stage-specific information.
 */
export interface Asset {
  /** Unique identifier (UUID). */
  readonly id: string;
  /** Asset kind discriminator. */
  readonly type: AssetType;
  /** Creation timestamp (ISO 8601). */
  readonly createdAt: string;
  /** Media type of the underlying data, e.g. `image/png`. */
  readonly mimeType: string;
  /** Open extension point for stage-specific metadata. */
  readonly metadata: AssetMetadata;
}

/** Pixel / sample dimensions for image-like assets. */
export interface Dimensions {
  readonly width: number;
  readonly height: number;
}

/**
 * Raw image input — typically the first asset produced in the pipeline
 * (e.g. from an uploaded file). Decoding is deliberately out of scope.
 */
export interface ImageAsset extends Asset {
  readonly type: "image";
  /** Pixel dimensions of the source image. */
  readonly dimensions: Dimensions;
}

/**
 * Normalized / preprocessed image produced by an image-processing stage.
 * Carries the same shape as `ImageAsset` but is semantically a distinct stage
 * output that downstream depth-estimation stages depend on.
 */
export interface ProcessedImageAsset extends Asset {
  readonly type: "processed-image";
  /** Pixel dimensions of the processed image. */
  readonly dimensions: Dimensions;
}

/**
 * Raw video input for multi-view 3D reconstruction (e.g. a room walkthrough).
 * Keyframe data URLs or blob references are carried in `metadata` so the core
 * data contract remains decoding- and transport-agnostic.
 */
export interface VideoAsset extends Asset {
  readonly type: "video";
  /** Pixel dimensions of the source video frames. */
  readonly dimensions: Dimensions;
  /** Video duration in seconds. */
  readonly durationSeconds: number;
  /** Number of sampled keyframes extracted for reconstruction. */
  readonly frameCount: number;
}

/**
 * Per-pixel depth estimate produced by a depth-estimation stage. The depth
 * buffer itself is owned by a future storage/loader layer; this asset describes
 * its shape and metadata only.
 */
export interface DepthAsset extends Asset {
  readonly type: "depth";
  /** Dimensions of the depth map (rows = height, columns = width). */
  readonly dimensions: Dimensions;
}

/**
 * A single connected semantic region detected within a segmentation map.
 *
 * A region corresponds to exactly one class label (index into
 * {@link SemanticAsset.classes}) and carries aggregate statistics derived from
 * the per-pixel class map. Regions are emitted in ascending `classIndex` order.
 */
export interface SemanticRegion {
  /** Index into {@link SemanticAsset.classes}. */
  readonly classIndex: number;
  /** Human-readable class label (mirrors `classes[classIndex]`). */
  readonly label: string;
  /** Number of pixels assigned to this region. */
  readonly pixelCount: number;
  /** Fraction of the source image covered by this region (0–1). */
  readonly coverage: number;
  /** Mean per-pixel confidence for this region (0–1). */
  readonly confidence: number;
}

/**
 * The segmentation payload of a {@link SemanticAsset}.
 *
 * `classMap` is the canonical per-pixel labelling: a `Uint8Array` of length
 * `width * height` where each element is the index into the asset's `classes`
 * array. `regions` is the derived, aggregate view consumed by the Sandbox and
 * the debug overlay.
 */
export interface SemanticMask {
  /** Per-pixel class index map (length = width * height). */
  readonly classMap: Uint8Array;
  /** Distinct regions detected, one per unique class index present. */
  readonly regions: readonly SemanticRegion[];
  /** Number of distinct regions (i.e. `regions.length`). */
  readonly regionCount: number;
}

/**
 * Semantic segmentation produced by a segmentation stage. Classifies each
 * pixel of the source image into a semantic category. The scene builder does
 * NOT consume this asset (segmentation is informational only); it is stored as
 * a first-class asset for the Sandbox and future downstream stages.
 */
export interface SemanticAsset extends Asset {
  readonly type: "semantic";
  /** Dimensions of the segmentation map (matches the source image). */
  readonly dimensions: Dimensions;
  /** Id of the source image this segmentation was derived from. */
  readonly sourceImageId: string;
  /** Model / provider identifier that produced the segmentation (e.g. `"mock"`). */
  readonly model: string;
  /** Semantic class labels, indexed by the values in {@link SemanticMask.classMap}. */
  readonly classes: readonly string[];
  /** Per-pixel class map plus derived region statistics. */
  readonly masks: SemanticMask;
  /** Overall confidence of the segmentation (0–1). */
  readonly confidence: number;
  /** Wall-clock processing time in milliseconds. */
  readonly processingTime: number;
}

/** Normalized image-space point with coordinates in [0, 1]. */
export interface NormalizedPoint2D {
  /** Horizontal position, 0 at image left to 1 at image right. */
  readonly x: number;
  /** Vertical position, 0 at image top to 1 at image bottom. */
  readonly y: number;
}

/** Normalized image-space axis-aligned bounds. */
export interface NormalizedBounds2D extends NormalizedPoint2D {
  /** Width as a fraction of image width (0–1). */
  readonly width: number;
  /** Height as a fraction of image height (0–1). */
  readonly height: number;
}

/** Aggregate normalized-depth statistics for one connected semantic region. */
export interface RegionDepthStatistics {
  /** Minimum normalized depth in the region (0–1). */
  readonly min: number;
  /** Maximum normalized depth in the region (0–1). */
  readonly max: number;
  /** Mean normalized depth in the region (0–1). */
  readonly mean: number;
}

/**
 * A connected component of equal-class pixels derived from a {@link SemanticAsset}.
 *
 * Unlike {@link SemanticRegion} (class-level aggregates), this is one spatially
 * contiguous blob. Identifiers are deterministic within a semantic asset.
 */
export interface AnalyzedSemanticRegion {
  /** Deterministic id: `${sourceSemanticId}:region:${classIndex}:${componentIndex}`. */
  readonly id: string;
  /** Index into the source semantic asset's `classes` array. */
  readonly classIndex: number;
  /** Human-readable class label. */
  readonly label: string;
  /** Zero-based discovery order within this class (row-major). */
  readonly componentIndex: number;
  /** Number of pixels in this connected component. */
  readonly pixelCount: number;
  /** Fraction of the source image covered by this region (0–1). */
  readonly coverage: number;
  /** Inherited semantic confidence for this class (0–1). */
  readonly confidence: number;
  /** Normalized axis-aligned bounds of the region. */
  readonly bounds: NormalizedBounds2D;
  /** Normalized centroid of the region. */
  readonly centroid: NormalizedPoint2D;
  /** Normalized depth statistics fused from the depth asset. */
  readonly depth: RegionDepthStatistics;
}

/**
 * Connected-region scene analysis produced from image + depth + semantic
 * assets. Evidence for later scene-object assembly; not a scene graph.
 */
export interface SceneAnalysisAsset extends Asset {
  readonly type: "scene-analysis";
  /** Dimensions matching the source image / semantic / depth maps. */
  readonly dimensions: Dimensions;
  /** Id of the source image. */
  readonly sourceImageId: string;
  /** Id of the source depth asset. */
  readonly sourceDepthId: string;
  /** Id of the source semantic asset. */
  readonly sourceSemanticId: string;
  /** Connected semantic regions, sorted by classIndex then componentIndex. */
  readonly regions: readonly AnalyzedSemanticRegion[];
  /** Number of regions (must equal `regions.length`). */
  readonly regionCount: number;
  /** Wall-clock processing time in milliseconds. */
  readonly processingTime: number;
}

/** Stable model-independent Atlas category for logical scene objects. */
export type SceneObjectCategory =
  | "structure"
  | "terrain"
  | "vegetation"
  | "water"
  | "infrastructure"
  | "furniture"
  | "sky"
  | "unknown";

/**
 * Product-facing logical entity referencing one or more analyzed regions.
 *
 * Captures model-independent classification, geometry, confidence, and depth
 * statistics without any rendering or scene graph concerns.
 */
export interface SceneObject {
  /** Deterministic object identifier. */
  readonly id: string;
  /** Normalized Atlas category. */
  readonly category: SceneObjectCategory;
  /** Human-readable class label. */
  readonly label: string;
  /** Source region ids referenced by this object. */
  readonly regionIds: readonly string[];
  /** Overall confidence (0–1). */
  readonly confidence: number;
  /** Fraction of the source image covered by this object (0–1). */
  readonly coverage: number;
  /** Normalized axis-aligned bounds of the object. */
  readonly bounds: NormalizedBounds2D;
  /** Normalized centroid of the object. */
  readonly centroid: NormalizedPoint2D;
  /** Normalized depth statistics fused from the source regions. */
  readonly depth: RegionDepthStatistics;
}

/**
 * Canonical Scene Object model collection produced by object assembly.
 *
 * Logical layer between analyzed semantic regions and spatial-scene construction.
 */
export interface SceneObjectCollectionAsset extends Asset {
  readonly type: "scene-objects";
  /** Dimensions matching the source image / semantic / depth maps. */
  readonly dimensions: Dimensions;
  /** Id of the source image. */
  readonly sourceImageId: string;
  /** Id of the source depth asset. */
  readonly sourceDepthId: string;
  /** Id of the source semantic asset. */
  readonly sourceSemanticId: string;
  /** Id of the source scene-analysis asset. */
  readonly sourceAnalysisId: string;
  /** Assembled scene objects. */
  readonly objects: readonly SceneObject[];
  /** Number of objects (must equal `objects.length`). */
  readonly objectCount: number;
  /** Wall-clock processing time in milliseconds. */
  readonly processingTime: number;
}

/** Classification of a node's structural role in the scene graph. */
export type SpatialSceneNodeKind = "root" | "mesh" | "category" | "object" | "group";

export type Point3D = Readonly<{ x: number; y: number; z: number }>;
export type Bounds3D = Readonly<{ min: Point3D; max: Point3D }>;

export interface VideoSceneObject {
  readonly id: string;
  readonly label: string;
  readonly category: SceneObjectCategory;
  readonly kind: "instance" | "surface";
  readonly bounds3D: Bounds3D;
  readonly centroid3D: Point3D;
  readonly memberCount: number;
  /** Fraction of retained votes supporting the winning class. */
  readonly agreement: number;
  /** Source frame numbers, in ascending order. */
  readonly frames: readonly number[];
}

export interface VideoObjectCollectionAsset extends Asset {
  readonly type: "video-objects";
  readonly sourceVideoId: string;
  readonly meshAssetId: string;
  readonly geometryHash: string;
  readonly format: MeshFormat;
  readonly algorithm: string;
  readonly model: string;
  readonly coordinateSpace: "scene";
  readonly status: "ready" | "partial" | "empty";
  readonly frames: readonly number[];
  /** Presentation times in frames order. Older replays only carry frame numbers. */
  readonly timestampsMs?: readonly number[];
  readonly objects: readonly VideoSceneObject[];
  readonly processingTime: number;
}

/** Runtime buffers only. JSON serialization deliberately omits symbol properties. */
export const SPARSE_REPLAY = Symbol("atlas.sparse-replay");
export interface SparseReplay {
  readonly splatBytes: Uint8Array;
  /** One-based object ordinals in file order. Zero is unassigned. */
  readonly membership: Uint16Array;
}

/** A single node in a {@link SpatialScene} scene graph. */
export interface SpatialSceneNode {
  readonly bounds3D?: Bounds3D;
  readonly centroid3D?: Point3D;
  /** Stable node identifier (UUID). */
  readonly id: string;
  /** Human-readable label for the node. */
  readonly name: string;
  /** Child nodes, in render order. */
  readonly children: readonly SpatialSceneNode[];
  /** Structural role of this node. */
  readonly kind?: SpatialSceneNodeKind;
  /** Normalized Atlas category if this node represents or groups an object category. */
  readonly category?: SceneObjectCategory;
  /** Associated SceneObject identifier if this node represents a logical object. */
  readonly objectId?: string;
  /** Human-readable class or object label. */
  readonly label?: string;
  /** Normalized axis-aligned bounds of the object in image space. */
  readonly bounds?: NormalizedBounds2D;
  /** Normalized centroid of the object. */
  readonly centroid?: NormalizedPoint2D;
  /** Depth statistics for the region/object. */
  readonly depth?: RegionDepthStatistics;
  /** Detection or classification confidence (0–1). */
  readonly confidence?: number;
  /** Area coverage fraction (0–1). */
  readonly coverage?: number;
  /** Referenced semantic region ids. */
  readonly regionIds?: readonly string[];
}

/** Supported reconstructed 3D scene container formats. */
export type MeshFormat = "glb" | "splat";

/**
 * Reconstructed 3D asset (typically a binary `.glb` mesh or `.splat` 3D
 * Gaussian Splat produced by a multi-view video-to-3D worker). Binary bytes or
 * a browser object URL are carried in `metadata`.
 */
export interface MeshAsset extends Asset {
  readonly type: "mesh";
  /** Container format of the reconstructed 3D asset. */
  readonly format: MeshFormat;
  /** Id of the source video or image asset used to reconstruct this asset. */
  readonly sourceAssetId: string;
  /** Model / provider identifier that produced the asset (e.g. `"vggt-1b-tsdf"` or `"vggt-gsplat-3dgs"`). */
  readonly model: string;
  /** Vertex count (for `"glb"`) or splat count (for `"splat"`), or 0 if unknown. */
  readonly vertexCount: number;
  /** Triangle count of the reconstructed mesh (0 for `"splat"` or if unknown). */
  readonly triangleCount: number;
  /** Wall-clock processing time in milliseconds. */
  readonly processingTime: number;
}

/**
 * The canonical scene representation consumed by the viewer. Produced by a
 * scene builder from an {@link ImageAsset} and a {@link DepthAsset} (whether
 * real or mock).
 *
 * The scene carries a lightweight scene-graph root plus the source image
 * dimensions. Lineage (source asset ids), processing time, and node counts are
 * stored in `metadata` so the contract stays flat while remaining extensible.
 */
export interface SpatialScene extends Asset {
  readonly videoObjects?: VideoObjectCollectionAsset;
  readonly [SPARSE_REPLAY]?: SparseReplay;
  readonly type: "spatial-scene";
  /** Dimensions of the source image the scene was built from. */
  readonly dimensions: Dimensions;
  /** Root scene-graph node. */
  readonly root: SpatialSceneNode;
}

/**
 * Union of all currently implemented asset kinds. Downstream stages typing their
 * inputs/outputs should prefer this union (or a specific member) so the
 * compiler tracks the full set of supported assets.
 */
export type AnyAsset =
  | ImageAsset
  | ProcessedImageAsset
  | VideoAsset
  | DepthAsset
  | SemanticAsset
  | SceneAnalysisAsset
  | SceneObjectCollectionAsset
  | VideoObjectCollectionAsset
  | MeshAsset
  | SpatialScene;

/**
 * Shared input options for asset factories. `id` and `createdAt` default to a
 * freshly generated UUID and the current time respectively when omitted.
 */
export interface AssetInitOptions {
  /** Override the auto-generated id. */
  readonly id?: string;
  /** Override the auto-generated ISO 8601 timestamp. */
  readonly createdAt?: string;
  /** Media type of the underlying data. */
  readonly mimeType: string;
  /** Stage-specific metadata. Defaults to an empty record. */
  readonly metadata?: AssetMetadata;
}

/** Input options for image-like assets that carry pixel dimensions. */
export interface DimensionedAssetInitOptions extends AssetInitOptions {
  /** Pixel dimensions. */
  readonly dimensions: Dimensions;
}

/** Input options for {@link SemanticAsset}. */
export interface SemanticAssetInitOptions extends DimensionedAssetInitOptions {
  /** Id of the source image this segmentation was derived from. */
  readonly sourceImageId: string;
  /** Model / provider identifier that produced the segmentation. */
  readonly model: string;
  /** Semantic class labels, indexed by the values in `masks.classMap`. */
  readonly classes: readonly string[];
  /** Per-pixel class map plus derived region statistics. */
  readonly masks: SemanticMask;
  /** Overall confidence of the segmentation (0–1). */
  readonly confidence: number;
  /** Wall-clock processing time in milliseconds. */
  readonly processingTime: number;
}

/** Input options for {@link SceneAnalysisAsset}. */
export interface SceneAnalysisAssetInitOptions extends DimensionedAssetInitOptions {
  /** Id of the source image. */
  readonly sourceImageId: string;
  /** Id of the source depth asset. */
  readonly sourceDepthId: string;
  /** Id of the source semantic asset. */
  readonly sourceSemanticId: string;
  /** Connected semantic regions. */
  readonly regions: readonly AnalyzedSemanticRegion[];
  /** Wall-clock processing time in milliseconds. */
  readonly processingTime: number;
}

/** Input options for {@link SceneObjectCollectionAsset}. */
export interface SceneObjectCollectionAssetInitOptions extends Omit<
  DimensionedAssetInitOptions,
  "mimeType"
> {
  /** Media type of the underlying data. Defaults to `"application/json"`. */
  readonly mimeType?: string;
  /** Id of the source image. */
  readonly sourceImageId: string;
  /** Id of the source depth asset. */
  readonly sourceDepthId: string;
  /** Id of the source semantic asset. */
  readonly sourceSemanticId: string;
  /** Id of the source scene-analysis asset. */
  readonly sourceAnalysisId: string;
  /** Assembled scene objects. */
  readonly objects: readonly SceneObject[];
  /** Wall-clock processing time in milliseconds. */
  readonly processingTime: number;
}

/** Input options for {@link VideoAsset}. */
export interface VideoAssetInitOptions extends DimensionedAssetInitOptions {
  /** Video duration in seconds. */
  readonly durationSeconds: number;
  /** Number of sampled keyframes extracted for reconstruction. */
  readonly frameCount: number;
}

/** Input options for {@link MeshAsset}. */
export interface MeshAssetInitOptions extends AssetInitOptions {
  /** Container format of the reconstructed asset (defaults to `"glb"`). */
  readonly format?: MeshFormat;
  /** Id of the source video or image asset. */
  readonly sourceAssetId: string;
  /** Model / provider identifier that produced the asset. */
  readonly model: string;
  /** Vertex count (`"glb"`) or splat count (`"splat"`). */
  readonly vertexCount: number;
  /** Triangle count (`0` for `"splat"`). */
  readonly triangleCount: number;
  /** Wall-clock processing time in milliseconds. */
  readonly processingTime: number;
}

/** Input options for spatial-scene assets that carry a scene graph. */
export interface SpatialSceneInitOptions extends DimensionedAssetInitOptions {
  readonly videoObjects?: VideoObjectCollectionAsset;
  readonly [SPARSE_REPLAY]?: SparseReplay;
  /** Root scene-graph node. */
  readonly root: SpatialSceneNode;
}
