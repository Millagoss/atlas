// @atlas/shared/assets — Core Asset System: the canonical data model for every
// Atlas pipeline stage.

export type {
  Asset,
  AssetType,
  AssetMetadata,
  Dimensions,
  ImageAsset,
  ProcessedImageAsset,
  VideoAsset,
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
  MeshFormat,
  MeshAsset,
  SpatialScene,
  SpatialSceneNode,
  SpatialSceneNodeKind,
  SpatialSceneInitOptions,
  AnyAsset,
  AssetInitOptions,
  DimensionedAssetInitOptions,
  VideoAssetInitOptions,
  MeshAssetInitOptions,
  SemanticAssetInitOptions,
  SceneAnalysisAssetInitOptions,
  SceneObjectCollectionAssetInitOptions,
} from "./types.js";

export {
  createImageAsset,
  createProcessedImageAsset,
  createVideoAsset,
  createDepthAsset,
  createSemanticAsset,
  createSceneAnalysisAsset,
  createSceneObjectCollectionAsset,
  createMeshAsset,
  createSpatialScene,
} from "./factories.js";

export { validateAsset } from "./validation.js";

export { serializeAsset, deserializeAsset } from "./serialization.js";
