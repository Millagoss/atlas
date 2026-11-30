// app/ingestion/constants — Shared constants for the image ingestion workflow.

/**
 * MIME types accepted by the ingestion workflow.
 *
 * Kept as a readonly tuple so it is both exhaustive (for type narrowing) and
 * iterable (for building lookup sets).
 */
export const SUPPORTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export type SupportedImageType = (typeof SUPPORTED_IMAGE_TYPES)[number];

/** Lookup set for O(1) membership checks. */
export const SUPPORTED_IMAGE_TYPE_SET: ReadonlySet<string> = new Set(SUPPORTED_IMAGE_TYPES);

/**
 * Maximum accepted file size. 25 MiB is a reasonable default for source images
 * and keeps ingestion responsive without streaming support.
 */
export const MAX_IMAGE_FILE_SIZE = 25 * 1024 * 1024;

/** MIME types accepted by the video ingestion workflow. */
export const SUPPORTED_VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime"] as const;

export type SupportedVideoType = (typeof SUPPORTED_VIDEO_TYPES)[number];

/** Lookup set for O(1) video MIME checks. */
export const SUPPORTED_VIDEO_TYPE_SET: ReadonlySet<string> = new Set(SUPPORTED_VIDEO_TYPES);

/** Maximum accepted video file size (200 MiB). */
export const MAX_VIDEO_FILE_SIZE = 200 * 1024 * 1024;

/** Default number of evenly spaced keyframes sampled from a video. */
export const DEFAULT_VIDEO_KEYFRAMES = 16;

/** Longest frame edge (px) sampled in the browser to match VGGT-1B input scale. */
export const DEFAULT_VIDEO_FRAME_MAX_DIM = 518;

/** Keyframes sampled for VGGT + 3D Gaussian Splatting optimization. */
export const DEFAULT_SPLAT_VIDEO_KEYFRAMES = 28;

/** Longest frame edge (px) sampled for crisp 3D Gaussian Splatting supervision. */
export const DEFAULT_SPLAT_VIDEO_FRAME_MAX_DIM = 720;

/** Key under which the ingested {@link VideoAsset} is stored in the pipeline context. */
export const VIDEO_ASSET_CONTEXT_KEY = "videoAsset";

/** Key under which sampled video frames are stored in the pipeline context. */
export const VIDEO_FRAMES_CONTEXT_KEY = "videoFrames";

/** Key under which the reconstructed {@link MeshAsset} is stored in the pipeline context. */
export const MESH_ASSET_CONTEXT_KEY = "meshAsset";

/**
 * Key under which the ingested {@link ImageAsset} is stored in the
 * {@link PipelineContext} so downstream stages can retrieve it.
 */
export const IMAGE_ASSET_CONTEXT_KEY = "imageAsset";

/** Key under which the {@link DepthAsset} produced by the depth stage is stored. */
export const DEPTH_ASSET_CONTEXT_KEY = "depthAsset";

/** Key under which the {@link SemanticAsset} produced by the semantics stage is stored. */
export const SEMANTIC_ASSET_CONTEXT_KEY = "semanticAsset";

/** Key under which the {@link SceneAnalysisAsset} produced by the analyze-scene stage is stored. */
export const SCENE_ANALYSIS_CONTEXT_KEY = "sceneAnalysis";

/** Key under which the {@link SceneObjectCollectionAsset} produced by the assemble-scene-objects stage is stored. */
export const SCENE_OBJECTS_CONTEXT_KEY = "sceneObjects";

/** Key under which the {@link SpatialScene} produced by the scene stage is stored. */
export const SPATIAL_SCENE_CONTEXT_KEY = "spatialScene";
