// app/ingestion — Image ingestion workflow:
// File → ImageAsset → DepthAsset → SpatialScene → Registry → Pipeline.

export {
  SUPPORTED_IMAGE_TYPES,
  MAX_IMAGE_FILE_SIZE,
  SUPPORTED_VIDEO_TYPES,
  MAX_VIDEO_FILE_SIZE,
  DEFAULT_VIDEO_KEYFRAMES,
  DEFAULT_VIDEO_FRAME_MAX_DIM,
  DEFAULT_SPLAT_VIDEO_KEYFRAMES,
  DEFAULT_SPLAT_VIDEO_FRAME_MAX_DIM,
  IMAGE_ASSET_CONTEXT_KEY,
  VIDEO_ASSET_CONTEXT_KEY,
  VIDEO_FRAMES_CONTEXT_KEY,
  MESH_ASSET_CONTEXT_KEY,
  DEPTH_ASSET_CONTEXT_KEY,
  SEMANTIC_ASSET_CONTEXT_KEY,
  SCENE_ANALYSIS_CONTEXT_KEY,
  SCENE_OBJECTS_CONTEXT_KEY,
  SPATIAL_SCENE_CONTEXT_KEY,
} from "./constants.js";
export type { SupportedImageType, SupportedVideoType } from "./constants.js";

export { validateImageFile, validateVideoFile } from "./validate.js";
export type { MediaFileInput, ImageFileInput, VideoFileInput, ImageFileError } from "./validate.js";

export { createBrowserImageExtractor } from "./extract.js";
export type { ExtractedImageMeta, ImageMetadataExtractor } from "./extract.js";

export {
  createBrowserVideoExtractor,
  computeKeyframeTimestamps,
  computeScaledDimensions,
} from "./extract-video.js";
export type {
  ExtractedVideoMeta,
  VideoMetadataExtractor,
  BrowserVideoExtractorOptions,
} from "./extract-video.js";

export {
  createIngestionPipeline,
  createVideoIngestionPipeline,
  createGenerateDepthStage,
  createGenerateSemanticsStage,
  createAnalyzeSceneStage,
  createAssembleSceneObjectsStage,
  createBuildSpatialSceneStage,
  createReconstructMeshStage,
  buildMeshSpatialSceneStage,
  ingestImageStage,
  ingestVideoStage,
} from "./stages.js";
export type { IngestionPipelineDeps, VideoIngestionPipelineDeps } from "./stages.js";

export { ingestImage } from "./ingest.js";
export type {
  IngestionLogger,
  IngestionLogLevel,
  IngestionDeps,
  IngestionSuccess,
  IngestionOutcome,
} from "./ingest.js";

export { ingestVideo } from "./ingest-video.js";
export type {
  VideoIngestionDeps,
  VideoIngestionSuccess,
  VideoIngestionOutcome,
} from "./ingest-video.js";
