// @atlas/shared/assets — Core Asset System: the canonical data model for every
// Atlas pipeline stage.

export type {
  Asset,
  AssetType,
  AssetMetadata,
  Dimensions,
  ImageAsset,
  ProcessedImageAsset,
  DepthAsset,
  SemanticAsset,
  SemanticMask,
  SemanticRegion,
  NormalizedPoint2D,
  NormalizedBounds2D,
  RegionDepthStatistics,
  AnalyzedSemanticRegion,
  SceneAnalysisAsset,
  SceneObjectCategory,
  SceneObject,
  SceneObjectCollectionAsset,
  SpatialScene,
  SpatialSceneNode,
  SpatialSceneNodeKind,
  SpatialSceneInitOptions,
  AnyAsset,
  AssetInitOptions,
  DimensionedAssetInitOptions,
  SemanticAssetInitOptions,
  SceneAnalysisAssetInitOptions,
  SceneObjectCollectionAssetInitOptions,
} from "./types.js";

export {
  createImageAsset,
  createProcessedImageAsset,
  createDepthAsset,
  createSemanticAsset,
  createSceneAnalysisAsset,
  createSceneObjectCollectionAsset,
  createSpatialScene,
} from "./factories.js";

export { validateAsset } from "./validation.js";

export { serializeAsset, deserializeAsset } from "./serialization.js";
