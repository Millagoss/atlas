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
  Point3D,
  Bounds3D,
  VideoSceneObject,
  VideoObjectCollectionAsset,
  SparseReplay,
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
  createVideoObjectCollectionAsset,
  createMeshAsset,
  createSpatialScene,
} from "./factories.js";

export { validateAsset } from "./validation.js";
export { SPARSE_REPLAY } from "./types.js";

export { serializeAsset, deserializeAsset } from "./serialization.js";
