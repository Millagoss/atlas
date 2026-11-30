// @atlas/ai-engine — AI inference, model management, and depth estimation.

export const ENGINE_NAME = "@atlas/ai-engine" as const;

export interface AiEngineConfig {
  /** Model identifier for inference. */
  model: string;
}

export function createAiEngine(_config: AiEngineConfig): void {
  // Future: Initialize AI models and inference pipelines.
}

export type { DepthProvider } from "./depth.js";
export { MockDepthProvider, createMockDepthProvider } from "./depth.js";

export type { SegmentationProvider } from "./segmentation.js";
export {
  MockSegmentationProvider,
  createMockSegmentationProvider,
  DEFAULT_SEMANTIC_CLASSES,
  SEMANTIC_CLASS_BUILDING,
  SEMANTIC_CLASS_SKY,
  SEMANTIC_CLASS_GROUND,
  SEMANTIC_CLASS_VEGETATION,
  SEMANTIC_OVERLAY_COLORS,
  SEMANTIC_OVERLAY_FALLBACK_COLOR,
  getSemanticClassColor,
  renderSemanticOverlayRgba,
} from "./segmentation.js";
export type { SemanticOverlayImage } from "./segmentation.js";

export type {
  DepthAnythingProviderOptions,
  DepthAnythingProviderState,
  ModelStatus,
} from "./depth-anything/provider.js";
export { DepthAnythingProvider, createDepthAnythingProvider } from "./depth-anything/provider.js";
export { DEFAULT_DEPTH_MODEL, IMAGE_PREVIEW_URL_METADATA_KEY } from "./depth-anything/constants.js";
export type { DepthModelConfig } from "./depth-anything/session.js";
export { getDefaultModelConfig } from "./depth-anything/session.js";

export type { SegFormerProviderOptions, SegFormerProviderState } from "./segformer/provider.js";
export {
  SegFormerSegmentationProvider,
  createSegFormerSegmentationProvider,
} from "./segformer/provider.js";
export {
  DEFAULT_SEGMENTATION_MODEL,
  SEGFORMER_ATLAS_CLASSES,
  mapAde20kToAtlasClassIndex,
} from "./segformer/constants.js";
export type { SegmentationModelConfig } from "./segformer/session.js";

export type {
  ReconstructionFrameInput,
  ReconstructionRequest,
  ReconstructionProvider,
  RemoteReconstructionResult,
  RemoteReconstructionTransport,
  RemoteGlbReconstructionOptions,
} from "./reconstruction.js";
export {
  buildSampleRoomGlb,
  buildSampleRoomSplat,
  MockRoomGlbProvider,
  MockRoomSplatProvider,
  RemoteGlbReconstructionProvider,
  createMockReconstructionProvider,
  createMockSplatReconstructionProvider,
  createRemoteReconstructionProvider,
} from "./reconstruction.js";
