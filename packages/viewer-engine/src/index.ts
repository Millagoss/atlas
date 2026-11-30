export {
  Viewer,
  createViewer,
  createBoundingBoxLineGeometry,
  findSceneObjectAtNormalizedPoint,
  findSceneObjectById,
} from "./viewer.js";
export type {
  ViewerConfig,
  ViewerLifecycleEvent,
  ViewerDiagnostics,
  PerformanceDiagnostics,
  LightingConfig,
  RendererSettings,
  CameraDiagnostics,
  ObjectSelectionCallback,
  MeasurementResult,
  MeasurementCallback,
  ViewMode,
} from "./viewer.js";
export { exportSceneGroupToGLB } from "./export.js";
export { extractGlbSource, loadGlbModel, resolveGlbViewModeMaterial } from "./glb.js";
export type { GlbSource } from "./glb.js";
export { extractSplatSource, loadSplatModel } from "./splat.js";
export type { SplatSource, SplatBounds, SplatViewerHandle } from "./splat.js";
export {
  DEFAULT_LIGHTING_CONFIG,
  configureRenderer,
  setupLighting,
  configureShadows,
  createMeshMaterial,
  createDepthDataTexture,
} from "./rendering.js";
export type { DepthShaderOptions, DepthShaderDiagnostics } from "./rendering.js";
export {
  GeometryCache,
  TextureCache,
  sharedTextureCache,
  depthFieldCacheKey,
  layerCacheKey,
  hashNumericArray,
  countSceneResources,
  disposeObject3D,
} from "./resources.js";
export type { CacheStats, SceneResourceCounts } from "./resources.js";
export { CameraControls, ORBIT_LIMITS } from "./camera-controls.js";
export type {
  CameraState,
  CameraPreset,
  NavigationMode,
  NavigationEvent,
  NavigationCallback,
  InteractionEvent,
} from "./camera-controls.js";
export {
  computeFitDistance,
  computeFramingParams,
  dimensionsFromBounds,
  centerFromBounds,
  DEFAULT_FRAMING_PHI,
  DEFAULT_FRAMING_THETA,
  FRAMING_PADDING,
} from "./framing.js";
export type { BoundingBoxDimensions, FramingParams, Vec3 } from "./framing.js";
export { validateSceneOrientation, formatOrientationResult } from "./orientation.js";
export type { OrientationIssue, OrientationValidationResult } from "./orientation.js";
