export { Viewer, createViewer } from "./viewer.js";
export type {
  ViewerConfig,
  ViewerLifecycleEvent,
  ViewerDiagnostics,
  LightingConfig,
  RendererSettings,
  CameraDiagnostics,
} from "./viewer.js";
export {
  DEFAULT_LIGHTING_CONFIG,
  configureRenderer,
  setupLighting,
  configureShadows,
  createMeshMaterial,
} from "./rendering.js";
export { CameraControls, ORBIT_LIMITS } from "./camera-controls.js";
export type {
  CameraState,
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
