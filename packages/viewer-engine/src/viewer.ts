import {
  Scene,
  PerspectiveCamera,
  WebGLRenderer,
  Mesh,
  PlaneGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  BoxGeometry,
  Group,
  AxesHelper,
  LineBasicMaterial,
  LineSegments,
  Raycaster,
  Vector2,
  MeshNormalMaterial,
  type AmbientLight,
  type DirectionalLight,
  type Material,
  type Object3D,
  type Texture,
} from "three";
import type { SpatialScene, SpatialSceneNode } from "@atlas/shared";
import { SPARSE_REPLAY } from "@atlas/shared";
import { buildSparseCloud, pickSparsePoint } from "./sparse.js";
import {
  CameraControls,
  type CameraPreset,
  type CameraState,
  type NavigationMode,
  type NavigationCallback,
} from "./camera-controls.js";
import { validateSceneOrientation, formatOrientationResult } from "./orientation.js";
import {
  GLB_ORIGINAL_MATERIAL_KEY,
  extractGlbSource,
  loadGlbModel,
  resolveGlbViewModeMaterial,
} from "./glb.js";
import {
  extractSplatSource,
  loadSplatModel,
  type SplatBounds,
  type SplatViewerHandle,
} from "./splat.js";
import { exportSceneGroupToGLB } from "./export.js";
import type { Vec3 } from "./framing.js";
import {
  type LightingConfig,
  type ViewerDiagnostics,
  type PerformanceDiagnostics,
  type RendererSettings,
  DEFAULT_LIGHTING_CONFIG,
  configureRenderer,
  setupLighting,
  configureShadows,
  detectShadowSupport,
  applyGradientBackground,
  disposeSceneBackground,
  loadSceneTexture,
  createMeshMaterial,
  createDepthDataTexture,
  estimateGpuMemoryMb,
} from "./rendering.js";
import {
  GeometryCache,
  sharedTextureCache,
  depthFieldCacheKey,
  layerCacheKey,
  countSceneResources,
  disposeObject3D,
} from "./resources.js";

export type ViewerLifecycleEvent =
  "viewer:initialized" | "viewer:scene-loaded" | "viewer:scene-updated" | "viewer:disposed";

export type ViewMode = "textured" | "wireframe" | "normals";

export type ObjectSelectionCallback = (
  objectId: string | null,
  node: SpatialSceneNode | null,
) => void;

export interface MeasurementResult {
  readonly start: Vec3;
  readonly end: Vec3;
  readonly distance3D: number;
  readonly deltaZ: number;
}

export type MeasurementCallback = (result: MeasurementResult | null) => void;

export interface ViewerConfig {
  canvas: HTMLCanvasElement;
  /** Show the original image plane (debug only). Default: false */
  showImagePlane?: boolean;
  /** URL for the source image texture applied to displaced meshes. */
  textureUrl?: string;
  /** Depth texture or raw depth map. */
  depthTexture?: Texture | null;
  depthData?: Float32Array | null;
  /** Override default lighting values. */
  lighting?: Partial<LightingConfig>;
  /** Enable debug visualisation (world axes, mesh axes, vertex normals). Default: false */
  debug?: boolean;
  /** Edge-stretching gradient threshold. Default: 0.05 */
  edgeThreshold?: number;
  /** Enable shader-based edge tear discarding. Default: true */
  discardEdges?: boolean;
  /** Enable GPU vertex displacement. Default: false */
  gpuDisplacement?: boolean;
}

const FPS_SAMPLE_WINDOW = 30;

export class Viewer {
  private renderer: WebGLRenderer | null = null;
  private scene: Scene | null = null;
  private camera: PerspectiveCamera | null = null;
  private sceneGroup: Group | null = null;
  private ambientLight: AmbientLight | null = null;
  private directionalLight: DirectionalLight | null = null;
  private animationId: number | null = null;
  private disposed = false;
  private controls: CameraControls | null = null;
  private sceneTexture: Texture | null = null;
  private depthTexture: Texture | null = null;
  private depthData: Float32Array | null = null;
  private edgeThreshold: number;
  private discardEdges: boolean;
  private gpuDisplacement: boolean;
  private activeTextureUrl: string | undefined;
  private shadowsEnabled = false;
  private rendererSettings: RendererSettings | null = null;
  private lightingConfig: LightingConfig;
  private debugEnabled: boolean;
  private lastFrameTime = 0;
  private needsRender = true;
  private renderLoopActive = false;
  private readonly geometryCache = new GeometryCache();
  private readonly frameTimes: number[] = [];
  private lastFps = 0;
  private lastFrameTimeMs = 0;
  private currentSpatialScene: SpatialScene | null = null;
  private selectedObjectId: string | null = null;
  private selectionHelper: LineSegments | null = null;
  private readonly selectionListeners = new Set<ObjectSelectionCallback>();
  private measurementMode = false;
  private measureStart: Vec3 | null = null;
  private measureResult: MeasurementResult | null = null;
  private measurementHelper: LineSegments | null = null;
  private readonly measurementListeners = new Set<MeasurementCallback>();
  private pointerDownPos: { x: number; y: number } | null = null;
  private viewMode: ViewMode = "textured";
  private depthScale = 1.0;
  private verticalScale = 0.65;
  private isGlbScene = false;
  private isSplatScene = false;
  private splatViewerHandle: SplatViewerHandle | null = null;
  private splatBounds: SplatBounds | null = null;
  private sparseCloud: ReturnType<typeof buildSparseCloud>["cloud"] | null = null;
  private splatSettlingFrames = 0;

  private readonly onNavigation: NavigationCallback = () => {
    this.requestRender();
  };

  constructor(private readonly config: ViewerConfig) {
    this.lightingConfig = { ...DEFAULT_LIGHTING_CONFIG, ...config.lighting };
    this.debugEnabled = config.debug ?? false;
    this.edgeThreshold = config.edgeThreshold ?? 0.05;
    this.discardEdges = config.discardEdges !== false;
    this.gpuDisplacement = config.gpuDisplacement ?? false;
    this.depthTexture = config.depthTexture ?? null;
    this.depthData = config.depthData ?? null;
  }

  get canvas(): HTMLCanvasElement {
    return this.config.canvas;
  }

  initialize(): void {
    if (this.disposed) return;

    this.renderer = new WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });

    this.rendererSettings = configureRenderer(this.renderer, this.canvas);

    this.scene = new Scene();
    applyGradientBackground(this.scene);

    this.camera = new PerspectiveCamera(
      50,
      this.canvas.clientWidth / Math.max(this.canvas.clientHeight, 1),
      0.1,
      1000,
    );
    this.camera.position.set(0, 0, 5);
    this.camera.lookAt(0, 0, 0);

    const { ambient, directional } = setupLighting(this.scene, this.lightingConfig);
    this.ambientLight = ambient;
    this.directionalLight = directional;
    console.log("[Atlas Viewer] Lighting Configured");

    const shadowSupported = detectShadowSupport(this.renderer);
    this.shadowsEnabled = configureShadows(this.renderer, directional, shadowSupported);
    console.log(`[Atlas Viewer] Shadow Support ${this.shadowsEnabled ? "Enabled" : "Disabled"}`);

    this.sceneGroup = new Group();
    this.scene.add(this.sceneGroup);

    if (this.debugEnabled) {
      this.scene.add(new AxesHelper(2));
      console.log("[Atlas Viewer] Debug Visualisation Enabled");
    }

    this.controls = new CameraControls(this.camera, this.canvas);
    this.controls.addListener(this.onNavigation);
    this.controls.enable();

    this.canvas.addEventListener("pointerdown", this.onPointerDown as EventListener);
    this.canvas.addEventListener("pointerup", this.onPointerUp as EventListener);

    this.lastFrameTime = 0;
    this.requestRender();
    console.log("[Atlas Viewer] Renderer Initialized");
  }

  loadScene(spatialScene: SpatialScene, textureUrl?: string): void {
    if (this.disposed || !this.scene || !this.sceneGroup) return;

    this.setScene(spatialScene, textureUrl);
    this.frameScene();
    console.log("[Atlas Viewer] Scene Loaded");
  }

  replaceScene(spatialScene: SpatialScene, textureUrl?: string): void {
    if (this.disposed || !this.scene || !this.sceneGroup) return;

    this.setScene(spatialScene, textureUrl);
    this.frameScene();
    console.log("[Atlas Viewer] Scene Updated");
  }

  private isReconstructedScene(): boolean {
    return this.isGlbScene || this.isSplatScene;
  }

  clearScene(): void {
    this.currentSpatialScene = null;
    this.selectedObjectId = null;
    this.clearSceneGroup();
    this.releaseTexture();
    this.isGlbScene = false;
    this.isSplatScene = false;
    this.requestRender();
  }

  private setScene(spatialScene: SpatialScene, textureUrl?: string): void {
    this.currentSpatialScene = spatialScene;
    this.isGlbScene = extractGlbSource(spatialScene.metadata) !== null;
    const sparse = spatialScene[SPARSE_REPLAY] !== undefined;
    if (this.camera && (sparse || this.camera.near === 0.001)) {
      this.camera.near = sparse ? 0.001 : 0.1;
      this.camera.updateProjectionMatrix();
    }
    this.isSplatScene = sparse || extractSplatSource(spatialScene.metadata) !== null;
    const reconstructed = this.isReconstructedScene();
    if (this.ambientLight) {
      this.ambientLight.intensity = reconstructed ? 1.85 : this.lightingConfig.ambientIntensity;
    }
    if (this.directionalLight) {
      this.directionalLight.intensity = reconstructed
        ? 0.75
        : this.lightingConfig.directionalIntensity;
    }
    this.clearSceneGroup();
    if (!this.sceneGroup) return;

    const normDepth = spatialScene.metadata["normalizedDepth"];
    if (normDepth instanceof Float32Array) {
      this.initDepthTexture(
        normDepth,
        spatialScene.dimensions.width,
        spatialScene.dimensions.height,
      );
    } else if (Array.isArray(normDepth) && normDepth.length > 0) {
      this.initDepthTexture(
        new Float32Array(normDepth as number[]),
        spatialScene.dimensions.width,
        spatialScene.dimensions.height,
      );
    } else if (this.config.depthData) {
      this.initDepthTexture(
        this.config.depthData,
        spatialScene.dimensions.width,
        spatialScene.dimensions.height,
      );
    }

    this.buildSceneGraph(spatialScene, this.sceneGroup);
    this.sceneGroup.scale.z = reconstructed ? 1.0 : this.depthScale;
    this.validateAndLogOrientation(spatialScene);
    if (!reconstructed) {
      this.applyTexture(textureUrl ?? this.config.textureUrl);
    }

    if (this.selectedObjectId) {
      const node = findSceneObjectById(spatialScene, this.selectedObjectId);
      if (node) {
        this.updateSelectionHighlight(node);
      } else {
        this.clearSelectionHighlight();
      }
    }

    this.requestRender();
  }

  private initDepthTexture(data: Float32Array, width: number, height: number): void {
    if (this.depthTexture) {
      this.depthTexture.dispose();
      this.depthTexture = null;
    }
    this.depthData = data;
    this.depthTexture = createDepthDataTexture(data, width, height);
  }

  getDiagnostics(): ViewerDiagnostics | null {
    if (!this.rendererSettings) return null;

    const camState = this.controls?.cameraState ?? null;
    const geoStats = this.geometryCache.getStats();
    const texStats = sharedTextureCache.getStats();
    const resourceCounts = countSceneResources(this.sceneGroup);

    return {
      renderer: this.rendererSettings,
      lighting: this.lightingConfig,
      shadowsEnabled: this.shadowsEnabled,
      selectedObjectId: this.selectedObjectId,
      camera: camState
        ? {
            position: { ...camState.position },
            target: { ...camState.target },
            distance: camState.distance,
            fov: camState.fov,
            boundingRadius: camState.boundingRadius,
            isTransitioning: camState.isTransitioning,
          }
        : null,
      performance: this.buildPerformanceDiagnostics(resourceCounts, geoStats, texStats),
      depthShader: {
        edgeDiscardEnabled: this.discardEdges,
        edgeThreshold: this.edgeThreshold,
        gpuDisplacementEnabled: this.gpuDisplacement,
        hasDepthTexture: this.depthTexture !== null,
      },
    };
  }

  private buildPerformanceDiagnostics(
    resourceCounts: ReturnType<typeof countSceneResources>,
    geoStats: ReturnType<GeometryCache["getStats"]>,
    texStats: ReturnType<typeof sharedTextureCache.getStats>,
  ): PerformanceDiagnostics {
    return {
      fps: this.lastFps,
      frameTimeMs: this.lastFrameTimeMs,
      gpuMemoryMb: this.renderer ? estimateGpuMemoryMb(this.renderer) : null,
      geometryCount: resourceCounts.geometryCount,
      textureCount: resourceCounts.textureCount,
      activeMeshes: resourceCounts.activeMeshes,
      cachedGeometries: geoStats.size,
      cachedTextures: texStats.size,
      geometryCacheHits: geoStats.hits,
      geometryCacheMisses: geoStats.misses,
      textureCacheHits: texStats.hits,
      textureCacheMisses: texStats.misses,
      renderLoopActive: this.renderLoopActive,
    };
  }

  dispose(): void {
    if (this.disposed) return;

    this.canvas.removeEventListener("pointerdown", this.onPointerDown as EventListener);
    this.canvas.removeEventListener("pointerup", this.onPointerUp as EventListener);

    this.stopRenderLoop();
    this.clearSelectionHighlight();
    this.clearSceneGroup();
    this.releaseTexture();
    this.releaseDepthTexture();
    disposeSceneBackground(this.scene);

    if (this.controls) {
      this.controls.removeListener(this.onNavigation);
      this.controls.dispose();
      this.controls = null;
    }

    this.selectionListeners.clear();
    this.currentSpatialScene = null;
    this.selectedObjectId = null;
    this.pointerDownPos = null;

    this.geometryCache.clear();

    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }

    this.scene = null;
    this.camera = null;
    this.sceneGroup = null;
    this.rendererSettings = null;
    this.disposed = true;

    console.log("[Atlas Viewer] Scene Disposed");
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  getCameraState(): CameraState | null {
    if (!this.controls) return null;
    return this.controls.cameraState;
  }

  getNavigationMode(): NavigationMode | null {
    if (!this.controls) return null;
    return this.controls.mode;
  }

  addNavigationListener(cb: NavigationCallback): void {
    this.controls?.addListener(cb);
  }

  removeNavigationListener(cb: NavigationCallback): void {
    this.controls?.removeListener(cb);
  }

  resetCamera(): void {
    this.controls?.resetCamera();
    this.requestRender();
  }

  setCameraPreset(preset: CameraPreset): void {
    this.controls?.setPreset(preset);
    this.requestRender();
  }

  setAutoRotate(enabled: boolean, speed?: number): void {
    this.controls?.setAutoRotate(enabled, speed);
    this.requestRender();
  }

  isAutoRotating(): boolean {
    return this.controls?.isAutoRotating() ?? false;
  }

  setViewMode(mode: ViewMode): void {
    if (this.viewMode === mode) return;
    this.viewMode = mode;
    this.updateMeshMaterials(this.sceneTexture);
    this.requestRender();
  }

  getViewMode(): ViewMode {
    return this.viewMode;
  }

  setDepthScale(scale: number): void {
    this.depthScale = Math.max(0.1, Math.min(5.0, scale));
    if (this.sceneGroup?.scale && !this.isReconstructedScene()) {
      this.sceneGroup.scale.z = this.depthScale;
    }
    this.requestRender();
  }

  getDepthScale(): number {
    return this.depthScale;
  }

  selectObject(objectId: string | null): void {
    if (this.selectedObjectId === objectId) return;

    this.selectedObjectId = objectId;
    if (!objectId || !this.currentSpatialScene) {
      this.clearSelectionHighlight();
      for (const listener of this.selectionListeners) {
        try {
          listener(null, null);
        } catch (err) {
          console.error("[Atlas Viewer] Error in selection listener:", err);
        }
      }
      this.requestRender();
      return;
    }

    const node = findSceneObjectById(this.currentSpatialScene, objectId);
    if (node) {
      this.updateSelectionHighlight(node);
    } else {
      this.clearSelectionHighlight();
    }

    for (const listener of this.selectionListeners) {
      try {
        listener(objectId, node ?? null);
      } catch (err) {
        console.error("[Atlas Viewer] Error in selection listener:", err);
      }
    }

    this.requestRender();
  }

  getSelectedObjectId(): string | null {
    return this.selectedObjectId;
  }

  getSelectedObject(): SpatialSceneNode | null {
    if (!this.selectedObjectId || !this.currentSpatialScene) return null;
    return findSceneObjectById(this.currentSpatialScene, this.selectedObjectId);
  }

  /**
   * Select a semantic scene object by ID and smoothly frame the camera onto its 3D bounds.
   * Returns true if the object was found and focused, false otherwise.
   */
  focusObject(objectId: string): boolean {
    if (this.disposed || !this.currentSpatialScene || !this.controls) {
      return false;
    }

    const node = findSceneObjectById(this.currentSpatialScene, objectId);
    if (!node) return false;

    const bounds = this.computeNodeLocalBounds(node);
    if (!bounds) return false;

    this.selectObject(objectId);
    const scale = this.isReconstructedScene() ? 1 : this.depthScale;
    this.controls.focusBounds(
      { x: bounds.xMin, y: bounds.yMin, z: bounds.zMin * scale },
      { x: bounds.xMax, y: bounds.yMax, z: bounds.zMax * scale },
      this.sparseCloud !== null,
    );
    this.requestRender();
    return true;
  }

  addObjectSelectionListener(callback: ObjectSelectionCallback): () => void {
    this.selectionListeners.add(callback);
    return () => {
      this.selectionListeners.delete(callback);
    };
  }

  /**
   * Export the current 3D scene group as a binary GLTF (`.glb`) buffer.
   * Rejects if the viewer is disposed or no scene is loaded.
   */
  exportToGLB(): Promise<ArrayBuffer> {
    if (this.disposed || !this.sceneGroup || !this.currentSpatialScene) {
      return Promise.reject(new Error("No active scene to export."));
    }
    return exportSceneGroupToGLB(this.sceneGroup);
  }

  setMeasurementMode(enabled: boolean): void {
    this.measurementMode = enabled;
    if (!enabled) {
      this.measureStart = null;
    }
  }

  isMeasurementMode(): boolean {
    return this.measurementMode;
  }

  getMeasurement(): MeasurementResult | null {
    return this.measureResult;
  }

  clearMeasurement(): void {
    this.measureStart = null;
    this.measureResult = null;
    this.clearMeasurementHelper();
    this.notifyMeasurementListeners();
    this.requestRender();
  }

  addMeasurementListener(callback: MeasurementCallback): () => void {
    this.measurementListeners.add(callback);
    return () => {
      this.measurementListeners.delete(callback);
    };
  }

  private notifyMeasurementListeners(): void {
    for (const listener of this.measurementListeners) {
      try {
        listener(this.measureResult);
      } catch (err) {
        console.error("[Atlas Viewer] Error in measurement listener:", err);
      }
    }
  }

  removeObjectSelectionListener(callback: ObjectSelectionCallback): void {
    this.selectionListeners.delete(callback);
  }

  private raycastFirstMeshAtNdc(ndcX: number, ndcY: number) {
    if (!this.camera || !this.sceneGroup) return null;
    const raycaster = new Raycaster();
    raycaster.setFromCamera(new Vector2(ndcX, ndcY), this.camera);
    const intersects = raycaster.intersectObjects(this.sceneGroup.children, true);
    return (
      intersects.find((i) => {
        const isMesh =
          i.object instanceof Mesh || Boolean((i.object as { isMesh?: boolean }).isMesh);
        return (
          isMesh && i.object.name !== "selection-helper" && i.object.name !== "measurement-helper"
        );
      }) ?? null
    );
  }

  pickSurfacePointAtNdc(ndcX: number, ndcY: number): Vec3 | null {
    const hit = this.raycastFirstMeshAtNdc(ndcX, ndcY);
    if (!hit) return null;
    return { x: hit.point.x, y: hit.point.y, z: hit.point.z };
  }

  pickObjectAtNdc(ndcX: number, ndcY: number): SpatialSceneNode | null {
    if (!this.currentSpatialScene) return null;
    if (this.isReconstructedScene()) {
      const scene = this.currentSpatialScene;
      if (!this.sparseCloud || !this.camera) return null;
      const i = pickSparsePoint(
        this.sparseCloud,
        this.camera,
        ndcX,
        ndcY,
        this.canvas.clientWidth,
        this.canvas.clientHeight,
      );
      const ordinal = i === null ? 0 : scene[SPARSE_REPLAY]?.membership[i];
      const obj = ordinal ? scene.videoObjects?.objects[ordinal - 1] : null;
      return obj ? findSceneObjectById(scene, obj.id) : null;
    }
    const hit = this.raycastFirstMeshAtNdc(ndcX, ndcY);
    if (!hit) return null;

    const { width, height } = this.currentSpatialScene.dimensions;
    const aspect = width / Math.max(height, 1);

    let imgX: number;
    let imgY: number;

    if (hit.uv) {
      imgX = Math.max(0, Math.min(1, hit.uv.x));
      imgY = Math.max(0, Math.min(1, 1.0 - hit.uv.y));
    } else {
      imgX = Math.max(0, Math.min(1, hit.point.x / aspect + 0.5));
      imgY = Math.max(0, Math.min(1, 0.5 - hit.point.y));
    }

    return findSceneObjectAtNormalizedPoint(this.currentSpatialScene, imgX, imgY);
  }

  private pointerToNdc(clientX: number, clientY: number): { ndcX: number; ndcY: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -(((clientY - rect.top) / rect.height) * 2 - 1);
    return { ndcX, ndcY };
  }

  pickObjectAtPointer(clientX: number, clientY: number): SpatialSceneNode | null {
    const ndc = this.pointerToNdc(clientX, clientY);
    if (!ndc) return null;
    return this.pickObjectAtNdc(ndc.ndcX, ndc.ndcY);
  }

  private computeNodeLocalBounds(node: SpatialSceneNode): {
    xMin: number;
    xMax: number;
    yMin: number;
    yMax: number;
    zMin: number;
    zMax: number;
  } | null {
    if (node.bounds3D) {
      const { min, max } = node.bounds3D;
      return { xMin: min.x, xMax: max.x, yMin: min.y, yMax: max.y, zMin: min.z, zMax: max.z };
    }
    if (!this.currentSpatialScene || !node.bounds) return null;

    const { width, height } = this.currentSpatialScene.dimensions;
    const aspect = width / Math.max(height, 1);
    const { x: bx, y: by, width: bw, height: bh } = node.bounds;

    const xMin = (bx - 0.5) * aspect;
    const xMax = (bx + bw - 0.5) * aspect;
    const yMin = 0.5 - (by + bh);
    const yMax = 0.5 - by;

    const verticalScale = this.verticalScale;
    const zMin = node.depth ? (node.depth.min - 0.5) * verticalScale - 0.01 : -0.5 * verticalScale;
    const zMax = node.depth ? (node.depth.max - 0.5) * verticalScale + 0.01 : 0.5 * verticalScale;

    return { xMin, xMax, yMin, yMax, zMin, zMax };
  }

  private updateSelectionHighlight(node: SpatialSceneNode): void {
    this.clearSelectionHighlight();
    if (!this.sceneGroup) return;

    const bounds = this.computeNodeLocalBounds(node);
    if (!bounds) return;

    const geometry = createBoundingBoxLineGeometry(
      bounds.xMin,
      bounds.yMin,
      bounds.zMin,
      bounds.xMax,
      bounds.yMax,
      bounds.zMax,
    );
    const material = new LineBasicMaterial({
      color: 0x00e5ff,
      depthTest: false,
      transparent: true,
      opacity: 0.9,
    });
    const helper = new LineSegments(geometry, material);
    helper.name = "selection-helper";
    helper.renderOrder = 999;
    this.sceneGroup.add(helper);
    this.selectionHelper = helper;
  }

  private disposeLineHelper(helper: LineSegments | null, parent: Group | Scene | null): void {
    if (!helper) return;
    if (parent) {
      parent.remove(helper);
    }
    helper.geometry.dispose();
    if (Array.isArray(helper.material)) {
      for (const m of helper.material) m.dispose();
    } else {
      helper.material.dispose();
    }
  }

  private clearSelectionHighlight(): void {
    this.disposeLineHelper(this.selectionHelper, this.sceneGroup);
    this.selectionHelper = null;
  }

  private clearMeasurementHelper(): void {
    this.disposeLineHelper(this.measurementHelper, this.scene);
    this.measurementHelper = null;
  }

  private updateMeasurementHelper(start: Vec3, end: Vec3): void {
    this.clearMeasurementHelper();
    if (!this.scene) return;

    const geometry = new BufferGeometry();
    geometry.setAttribute(
      "position",
      new Float32BufferAttribute([start.x, start.y, start.z, end.x, end.y, end.z], 3),
    );
    const material = new LineBasicMaterial({
      color: 0xffab00,
      depthTest: false,
      transparent: true,
      opacity: 0.95,
    });
    const helper = new LineSegments(geometry, material);
    helper.name = "measurement-helper";
    helper.renderOrder = 999;
    this.scene.add(helper);
    this.measurementHelper = helper;
  }

  private handleMeasurementClick(clientX: number, clientY: number): void {
    const ndc = this.pointerToNdc(clientX, clientY);
    if (!ndc) return;
    const point = this.pickSurfacePointAtNdc(ndc.ndcX, ndc.ndcY);
    if (!point) return;

    if (!this.measureStart) {
      this.measureStart = point;
      this.measureResult = null;
      this.clearMeasurementHelper();
      this.notifyMeasurementListeners();
      this.requestRender();
      return;
    }

    const start = this.measureStart;
    const end = point;
    const distance3D = Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z);
    const deltaZ = end.z - start.z;
    this.measureStart = null;
    this.measureResult = { start, end, distance3D, deltaZ };
    this.updateMeasurementHelper(start, end);
    this.notifyMeasurementListeners();
    this.requestRender();
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.button === 0) {
      this.pointerDownPos = { x: event.clientX, y: event.clientY };
    }
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (event.button !== 0 || !this.pointerDownPos) return;

    const dx = event.clientX - this.pointerDownPos.x;
    const dy = event.clientY - this.pointerDownPos.y;
    this.pointerDownPos = null;

    if (Math.hypot(dx, dy) < 5) {
      if (this.measurementMode) {
        this.handleMeasurementClick(event.clientX, event.clientY);
        return;
      }
      const picked = this.pickObjectAtPointer(event.clientX, event.clientY);
      this.selectObject(picked ? (picked.objectId ?? picked.id) : null);
    }
  };

  setEdgeThreshold(threshold: number): void {
    this.edgeThreshold = threshold;
    this.updateUniforms();
    this.requestRender();
  }

  setDiscardEdges(enabled: boolean): void {
    this.discardEdges = enabled;
    this.updateUniforms();
    this.requestRender();
  }

  setGpuDisplacement(enabled: boolean): void {
    this.gpuDisplacement = enabled;
    this.updateMeshMaterials(this.sceneTexture);
    this.requestRender();
  }

  setDepthTexture(texture: Texture | null): void {
    if (this.depthTexture && this.depthTexture !== texture) {
      this.depthTexture.dispose();
    }
    this.depthTexture = texture;
    this.updateMeshMaterials(this.sceneTexture);
    this.requestRender();
  }

  setDepthData(data: Float32Array, width: number, height: number): void {
    this.initDepthTexture(data, width, height);
    this.updateMeshMaterials(this.sceneTexture);
    this.requestRender();
  }

  private releaseDepthTexture(): void {
    if (this.depthTexture) {
      this.depthTexture.dispose();
      this.depthTexture = null;
    }
    this.depthData = null;
  }

  private createMaterialForMesh(texture: Texture | null = this.sceneTexture): Material {
    if (this.viewMode === "normals") {
      return new MeshNormalMaterial({ side: 2 });
    }
    return createMeshMaterial(texture, {
      depthMap: this.depthTexture,
      verticalScale: this.verticalScale,
      edgeThreshold: this.edgeThreshold,
      discardEdges: this.discardEdges,
      gpuDisplacement: this.gpuDisplacement,
      wireframe: this.viewMode === "wireframe",
    });
  }

  private updateUniforms(): void {
    if (!this.sceneGroup) return;
    this.sceneGroup.traverse((obj) => {
      if (obj instanceof Mesh && obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          const uniforms = (
            mat as unknown as { userData?: { depthUniforms?: Record<string, { value: unknown }> } }
          ).userData?.depthUniforms;
          if (uniforms) {
            if (uniforms["uEdgeThreshold"]) uniforms["uEdgeThreshold"].value = this.edgeThreshold;
            if (uniforms["uEdgeDiscardEnabled"]) {
              uniforms["uEdgeDiscardEnabled"].value = this.discardEdges ? 1.0 : 0.0;
            }
            if (uniforms["uGpuDisplacementEnabled"]) {
              uniforms["uGpuDisplacementEnabled"].value = this.gpuDisplacement ? 1.0 : 0.0;
            }
          }
        }
      }
    });
  }

  /** Force a render on the next animation frame (e.g. after scene load). */
  requestRender(): void {
    this.needsRender = true;
    if (this.splatViewerHandle) {
      this.splatSettlingFrames = 4;
    }
    if (!this.renderLoopActive && !this.disposed) {
      this.startRenderLoop();
    }
  }

  private applyTexture(url: string | undefined): void {
    if (!url || !this.sceneGroup) return;
    if (url === this.activeTextureUrl && this.sceneTexture) return;

    void loadSceneTexture(url)
      .then((loaded) => {
        if (this.disposed) {
          loaded.dispose();
          return;
        }

        const texture = sharedTextureCache.acquire(url, loaded);
        this.releaseTexture();
        this.activeTextureUrl = url;
        this.sceneTexture = texture;
        this.updateMeshMaterials(texture);
        this.requestRender();
        console.log("[Atlas Viewer] Materials Applied");
      })
      .catch(() => {
        console.log("[Atlas Viewer] Materials Applied (fallback color)");
      });
  }

  private updateMeshMaterials(texture: Texture | null): void {
    if (!this.sceneGroup || this.isSplatScene) return;
    const disposeMat = (m: Material) => {
      if ("map" in m && m.map) {
        (m as { map: unknown }).map = null;
      }
      m.dispose();
    };
    const disposeMaterialEntry = (mat: Material | Material[]) => {
      if (Array.isArray(mat)) {
        for (const m of mat) disposeMat(m);
      } else {
        disposeMat(mat);
      }
    };

    this.sceneGroup.traverse((obj) => {
      if (!(obj instanceof Mesh)) return;
      const mesh = obj as Mesh;
      const nodeName = this.findNodeName(mesh);
      if (nodeName === "image-plane" && !this.config.showImagePlane) return;

      const oldMat = mesh.material;
      const glbOriginalMat = mesh.userData[GLB_ORIGINAL_MATERIAL_KEY] as
        Material | Material[] | undefined;
      if (glbOriginalMat) {
        if (oldMat !== glbOriginalMat) {
          disposeMaterialEntry(oldMat);
        }
        mesh.material = resolveGlbViewModeMaterial(glbOriginalMat, this.viewMode);
      } else {
        mesh.material = this.createMaterialForMesh(texture);
        disposeMaterialEntry(oldMat);
      }

      if (this.shadowsEnabled && nodeName !== "image-plane" && !this.isReconstructedScene()) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });
  }

  private findNodeName(mesh: Mesh): string | undefined {
    let current: Object3D | null = mesh;
    while (current) {
      if (current.name && current.name !== "") return current.name;
      current = current.parent;
    }
    return undefined;
  }

  private releaseTexture(): void {
    if (this.activeTextureUrl) {
      sharedTextureCache.release(this.activeTextureUrl);
      this.activeTextureUrl = undefined;
    }
    this.sceneTexture = null;
  }

  private validateAndLogOrientation(spatialScene: SpatialScene): void {
    const result = validateSceneOrientation(spatialScene);
    console.log("[Atlas Viewer] Orientation Validation Result:", formatOrientationResult(result));
  }

  private frameScene(): void {
    if (this.controls && this.sceneGroup) {
      this.controls.resetForScene(this.sceneGroup, this.splatBounds, this.sparseCloud !== null);
      this.requestRender();
    }
  }

  private clearSceneGroup(): void {
    this.clearSelectionHighlight();
    this.clearMeasurementHelper();
    this.measureStart = null;
    this.measureResult = null;
    this.splatBounds = null;
    this.sparseCloud = null;
    this.splatSettlingFrames = 0;
    if (this.splatViewerHandle) {
      const handle = this.splatViewerHandle;
      this.splatViewerHandle = null;
      handle.group.parent?.remove(handle.group);
      void handle.dispose().catch(() => {
        /* ignore splat viewer disposal errors during teardown */
      });
    }
    if (!this.sceneGroup) return;

    this.sceneGroup.traverse((obj) => {
      if (!(obj instanceof Mesh)) return;
      const mesh = obj as Mesh;
      const originalMat = mesh.userData[GLB_ORIGINAL_MATERIAL_KEY] as
        Material | Material[] | undefined;
      if (originalMat) {
        if (mesh.material !== originalMat) {
          const mats: Material[] = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) {
            if ("map" in m && m.map) {
              (m as { map: unknown }).map = null;
            }
            m.dispose();
          }
          mesh.material = originalMat;
        }
        mesh.userData[GLB_ORIGINAL_MATERIAL_KEY] = undefined;
      }
    });

    while (this.sceneGroup.children.length > 0) {
      const child = this.sceneGroup.children[0];
      if (child) {
        this.disposeObject(child);
        this.sceneGroup.remove(child);
      }
    }
  }

  private disposeObject(object: Object3D): void {
    disposeObject3D(object, (geo) => this.geometryCache.isCached(geo));
  }

  private buildSceneGraph(spatialScene: SpatialScene, parent: Group): void {
    const { width, height } = spatialScene.dimensions;
    const maxDim = Math.max(width, height);
    const aspect = maxDim > 0 ? width / height : 1;

    const sceneRoot = new Group();
    sceneRoot.name = spatialScene.root.name;
    sceneRoot.userData = { nodeId: spatialScene.root.id };

    for (const childNode of spatialScene.root.children) {
      if (childNode.name === "image-plane" && !this.config.showImagePlane) {
        continue;
      }
      const childGroup = this.createNodeMesh(childNode, maxDim, aspect, spatialScene);
      sceneRoot.add(childGroup);
    }

    parent.add(sceneRoot);
  }

  private createNodeMesh(
    node: SpatialSceneNode,
    maxDim: number,
    aspect: number,
    spatialScene: SpatialScene,
  ): Group {
    const group = new Group();
    group.name = node.name;
    group.userData = {
      nodeId: node.id,
      kind: node.kind ?? null,
      category: node.category ?? null,
      objectId: node.objectId ?? null,
    };

    let mesh: Mesh | undefined;

    if (node.name === "image-plane") {
      const geometry = new PlaneGeometry(aspect, 1);
      mesh = new Mesh(geometry, createMeshMaterial(null));
      mesh.position.z = 0;
      group.add(mesh);
    } else if (node.name === "depth-field") {
      const geometry =
        this.getDepthFieldGeometry(spatialScene, aspect) ?? new PlaneGeometry(aspect, 1);
      mesh = new Mesh(geometry, this.createMaterialForMesh(this.sceneTexture));
      mesh.position.z = 0;
      if (this.shadowsEnabled) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
      group.add(mesh);
    } else if (node.name.startsWith("depth-layer-")) {
      const layerName = node.name.replace("depth-layer-", "");
      const geometry = this.getLayerGeometry(spatialScene, layerName, aspect);
      if (geometry) {
        mesh = new Mesh(geometry, this.createMaterialForMesh(this.sceneTexture));
        if (this.shadowsEnabled) {
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        }
        group.add(mesh);
      }
    } else if (node.name === "reconstructed-glb") {
      void this.attachGlbToGroup(group, spatialScene);
    } else if (node.name === "reconstructed-splat") {
      const replay = spatialScene[SPARSE_REPLAY];
      if (replay) {
        const { cloud, bounds } = buildSparseCloud(replay);
        this.sparseCloud = cloud;
        this.splatBounds = bounds;
        group.add(cloud);
      } else void this.attachSplatToGroup(group, spatialScene);
    } else if (
      node.kind === "category" ||
      node.kind === "object" ||
      node.kind === "group" ||
      node.category !== undefined ||
      node.objectId !== undefined
    ) {
      // Semantic or organizational hierarchy node:
      // do not construct placeholder mesh geometry.
    } else {
      const geometry = new BoxGeometry(0.3, 0.3, 0.3);
      mesh = new Mesh(geometry, createMeshMaterial(null));
      group.add(mesh);
    }

    if (this.debugEnabled && mesh) {
      group.add(new AxesHelper(0.5));
      this.addNormalHelpers(group, mesh.geometry);
    }

    for (const child of node.children) {
      const childGroup = this.createNodeMesh(child, maxDim, aspect, spatialScene);
      group.add(childGroup);
    }

    return group;
  }

  private async attachGlbToGroup(targetGroup: Group, spatialScene: SpatialScene): Promise<void> {
    const source = extractGlbSource(spatialScene.metadata);
    if (!source) return;

    try {
      const loadedScene = await loadGlbModel(source);
      if (this.disposed || this.currentSpatialScene?.id !== spatialScene.id) {
        this.disposeObject(loadedScene);
        return;
      }

      // Interior room GLB ceilings block overhead directional lights if castShadow is enabled.
      loadedScene.traverse((obj) => {
        if (obj instanceof Mesh) {
          obj.castShadow = false;
          obj.receiveShadow = false;
        }
      });

      targetGroup.add(loadedScene);
      if (this.viewMode !== "textured") {
        this.updateMeshMaterials(this.sceneTexture);
      }
      this.frameScene();
      this.requestRender();
      console.log("[Atlas Viewer] GLB Scene Loaded");
    } catch (err) {
      console.error("[Atlas Viewer] Failed to load GLB scene:", err);
    }
  }

  private async attachSplatToGroup(targetGroup: Group, spatialScene: SpatialScene): Promise<void> {
    const source = extractSplatSource(spatialScene.metadata);
    if (!source) return;

    try {
      const handle = await loadSplatModel(source);
      if (this.disposed || this.currentSpatialScene?.id !== spatialScene.id) {
        void handle.dispose().catch(() => {
          /* ignore cancelled splat load cleanup */
        });
        return;
      }

      this.splatViewerHandle = handle;
      this.splatBounds = handle.bounds;
      targetGroup.add(handle.group);
      this.frameScene();
      this.requestRender();
      console.log("[Atlas Viewer] Splat Scene Loaded");
    } catch (err) {
      console.error("[Atlas Viewer] Failed to load Gaussian Splat scene:", err);
    }
  }

  private getLayerGeometry(
    spatialScene: SpatialScene,
    layerName: string,
    aspect = 1,
  ): BufferGeometry | null {
    const meta = spatialScene.metadata;
    const layers = meta["layers"] as
      | {
          layerName: string;
          positions: number[];
          normals: number[];
          indices: number[];
          bounds: { min: { x: number; y: number }; max: { x: number; y: number } };
        }[]
      | undefined;

    if (!Array.isArray(layers)) return null;

    const layerData = layers.find((l) => l.layerName === layerName);
    if (!layerData) return null;

    const { positions, normals, indices } = layerData;
    if (positions.length === 0 || normals.length === 0 || indices.length === 0) return null;

    const cacheKey = layerCacheKey(layerName, positions, normals, indices);
    const cached = this.geometryCache.get(cacheKey);
    if (cached) return cached;

    const geometry = this.buildLayerGeometry(positions, normals, indices, layerData.bounds, aspect);
    this.geometryCache.set(cacheKey, geometry);
    return geometry;
  }

  private buildLayerGeometry(
    positions: number[],
    normals: number[],
    indices: number[],
    bounds: { min: { x: number; y: number }; max: { x: number; y: number } } | undefined,
    aspect = 1,
  ): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(new Float32Array(positions), 3));
    geometry.setAttribute("normal", new Float32BufferAttribute(new Float32Array(normals), 3));
    geometry.setIndex(indices);

    const uvs = this.computeLayerUvs(positions, bounds, aspect);
    if (uvs) {
      geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
    }

    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }

  private computeLayerUvs(
    positions: number[],
    bounds: { min: { x: number; y: number }; max: { x: number; y: number } } | undefined,
    aspect = 1,
  ): Float32Array | null {
    const vertexCount = positions.length / 3;
    if (vertexCount === 0) return null;
    const uvs = new Float32Array(vertexCount * 2);

    // ponytail: map UVs to the full aspect ratio plane [-aspect/2, aspect/2] x [-0.5, 0.5]
    const planeWidth = Math.max(aspect, 0.001);
    const planeHeight = 1.0;

    for (let i = 0; i < vertexCount; i++) {
      const x = positions[i * 3] ?? 0;
      const y = positions[i * 3 + 1] ?? 0;
      uvs[i * 2] = x / planeWidth + 0.5;
      uvs[i * 2 + 1] = y / planeHeight + 0.5;
    }

    return uvs;
  }

  private getDepthFieldGeometry(spatialScene: SpatialScene, aspect = 1): BufferGeometry | null {
    const meta = spatialScene.metadata;
    const positions = meta["meshPositions"];
    const normals = meta["meshNormals"];
    const indices = meta["meshIndices"];

    if (!Array.isArray(positions) || !Array.isArray(normals) || !Array.isArray(indices)) {
      return null;
    }
    if (positions.length === 0 || normals.length === 0 || indices.length === 0) {
      return null;
    }

    const cacheKey = depthFieldCacheKey(meta);
    const cached = this.geometryCache.get(cacheKey);
    if (cached) return cached;

    const geometry = this.buildDepthFieldGeometry(positions, normals, indices, meta, aspect);
    this.geometryCache.set(cacheKey, geometry);
    return geometry;
  }

  private buildDepthFieldGeometry(
    positions: unknown[],
    normals: unknown[],
    indices: unknown[],
    meta: Record<string, unknown>,
    aspect = 1,
  ): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      "position",
      new Float32BufferAttribute(new Float32Array(positions as number[]), 3),
    );
    geometry.setAttribute(
      "normal",
      new Float32BufferAttribute(new Float32Array(normals as number[]), 3),
    );
    geometry.setIndex(indices as number[]);

    const uvs = this.computeMeshUvs(positions, meta, aspect);
    if (uvs) {
      geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
    }

    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }

  /** Derive UVs from vertex positions. */
  private computeMeshUvs(
    positions: unknown[],
    meta: Record<string, unknown>,
    aspect = 1,
  ): Float32Array | null {
    const vertexCount = positions.length / 3;
    if (vertexCount === 0) return null;
    const uvs = new Float32Array(vertexCount * 2);

    const planeWidth = Math.max(aspect, 0.001);
    const planeHeight = 1.0;

    for (let i = 0; i < vertexCount; i++) {
      const x = Number(positions[i * 3]) || 0;
      const y = Number(positions[i * 3 + 1]) || 0;
      uvs[i * 2] = x / planeWidth + 0.5;
      uvs[i * 2 + 1] = y / planeHeight + 0.5;
    }

    return uvs;
  }

  private addNormalHelpers(group: Group, geometry: BufferGeometry): void {
    const posAttr = geometry.getAttribute("position");
    const normAttr = geometry.getAttribute("normal");

    const positions = posAttr.array as Float32Array;
    const normals = normAttr.array as Float32Array;
    const vertexCount = posAttr.count;
    if (vertexCount === 0) return;

    const stride = Math.max(1, Math.floor(vertexCount / 200));
    const lineVertices: number[] = [];

    for (let i = 0; i < vertexCount; i += stride) {
      const px = positions[i * 3] ?? 0;
      const py = positions[i * 3 + 1] ?? 0;
      const pz = positions[i * 3 + 2] ?? 0;
      const nx = normals[i * 3] ?? 0;
      const ny = normals[i * 3 + 1] ?? 0;
      const nz = normals[i * 3 + 2] ?? 0;

      const len = 0.05;
      lineVertices.push(px, py, pz, px + nx * len, py + ny * len, pz + nz * len);
    }

    if (lineVertices.length < 6) return;

    const lineGeo = new BufferGeometry();
    lineGeo.setAttribute("position", new Float32BufferAttribute(new Float32Array(lineVertices), 3));
    const lineMat = new LineBasicMaterial({ color: 0x00ff00, depthTest: true });
    const lines = new LineSegments(lineGeo, lineMat);
    group.add(lines);
  }

  private isAnimating(): boolean {
    if (!this.controls) return false;
    return (
      this.controls.mode !== "idle" ||
      this.controls.isTransitioning ||
      this.controls.isAutoRotating()
    );
  }

  private recordFrameTime(deltaMs: number): void {
    if (deltaMs <= 0) return;
    this.lastFrameTimeMs = Math.round(deltaMs * 10) / 10;
    this.frameTimes.push(deltaMs);
    if (this.frameTimes.length > FPS_SAMPLE_WINDOW) {
      this.frameTimes.shift();
    }
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    this.lastFps = Math.round(1000 / avg);
  }

  private startRenderLoop(): void {
    if (!this.renderer || !this.scene || !this.camera) return;
    if (typeof requestAnimationFrame === "undefined") return;
    if (this.renderLoopActive) return;

    this.renderLoopActive = true;

    const animate = (time: number) => {
      if (this.disposed) {
        this.renderLoopActive = false;
        return;
      }

      const delta = this.lastFrameTime > 0 ? time - this.lastFrameTime : 0;
      this.lastFrameTime = time;

      const transitioning = this.controls?.update(delta) ?? false;
      const animating = this.isAnimating() || transitioning;
      const splatActive = Boolean(
        this.splatViewerHandle &&
        (this.splatSettlingFrames > 0 || this.splatViewerHandle.isSortRunning()),
      );
      const shouldRender = this.needsRender || animating || splatActive;

      if (shouldRender && this.renderer && this.scene && this.camera) {
        this.renderer.render(this.scene, this.camera);
        this.recordFrameTime(delta);
        this.needsRender = false;
        if (this.splatSettlingFrames > 0) {
          this.splatSettlingFrames--;
        }
      }

      if (animating || this.needsRender || splatActive) {
        this.animationId = requestAnimationFrame(animate);
      } else {
        this.animationId = null;
        this.renderLoopActive = false;
      }
    };

    this.animationId = requestAnimationFrame(animate);
  }

  private stopRenderLoop(): void {
    if (this.animationId !== null && typeof cancelAnimationFrame !== "undefined") {
      cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }
    this.renderLoopActive = false;
  }
}

export function createViewer(config: ViewerConfig): Viewer {
  return new Viewer(config);
}

export function createBoundingBoxLineGeometry(
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): BufferGeometry {
  const positions = new Float32Array([
    // Bottom 4 edges (at minZ)
    minX,
    minY,
    minZ,
    maxX,
    minY,
    minZ,
    maxX,
    minY,
    minZ,
    maxX,
    maxY,
    minZ,
    maxX,
    maxY,
    minZ,
    minX,
    maxY,
    minZ,
    minX,
    maxY,
    minZ,
    minX,
    minY,
    minZ,

    // Top 4 edges (at maxZ)
    minX,
    minY,
    maxZ,
    maxX,
    minY,
    maxZ,
    maxX,
    minY,
    maxZ,
    maxX,
    maxY,
    maxZ,
    maxX,
    maxY,
    maxZ,
    minX,
    maxY,
    maxZ,
    minX,
    maxY,
    maxZ,
    minX,
    minY,
    maxZ,

    // Vertical 4 edges
    minX,
    minY,
    minZ,
    minX,
    minY,
    maxZ,
    maxX,
    minY,
    minZ,
    maxX,
    minY,
    maxZ,
    maxX,
    maxY,
    minZ,
    maxX,
    maxY,
    maxZ,
    minX,
    maxY,
    minZ,
    minX,
    maxY,
    maxZ,
  ]);

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  return geometry;
}

export function findSceneObjectAtNormalizedPoint(
  scene: SpatialScene | null,
  imgX: number,
  imgY: number,
): SpatialSceneNode | null {
  if (!scene) return null;

  const matching: SpatialSceneNode[] = [];

  function traverse(node: SpatialSceneNode): void {
    if (node.bounds && (node.objectId || node.kind === "object")) {
      const { x: bx, y: by, width: bw, height: bh } = node.bounds;
      if (imgX >= bx && imgX <= bx + bw && imgY >= by && imgY <= by + bh) {
        matching.push(node);
      }
    }
    for (const child of node.children) {
      traverse(child);
    }
  }

  traverse(scene.root);

  if (matching.length === 0) return null;
  if (matching.length === 1) return matching[0] ?? null;

  // Ambiguity resolution:
  // 1. Smallest coverage fraction (most specific object)
  // 2. Smallest area (bw * bh)
  // 3. Closest centroid to clicked point
  matching.sort((a, b) => {
    const covA = a.coverage ?? 1.0;
    const covB = b.coverage ?? 1.0;
    if (Math.abs(covA - covB) > 0.0001) {
      return covA - covB;
    }
    const areaA = (a.bounds?.width ?? 1) * (a.bounds?.height ?? 1);
    const areaB = (b.bounds?.width ?? 1) * (b.bounds?.height ?? 1);
    if (Math.abs(areaA - areaB) > 0.0001) {
      return areaA - areaB;
    }
    if (a.centroid && b.centroid) {
      const distA = Math.hypot(imgX - a.centroid.x, imgY - a.centroid.y);
      const distB = Math.hypot(imgX - b.centroid.x, imgY - b.centroid.y);
      return distA - distB;
    }
    return 0;
  });

  return matching[0] ?? null;
}

export function findSceneObjectById(
  scene: SpatialScene | null,
  objectId: string,
): SpatialSceneNode | null {
  if (!scene) return null;

  let found: SpatialSceneNode | null = null;
  function traverse(node: SpatialSceneNode): void {
    if (found) return;
    if (node.objectId === objectId || (node.kind === "object" && node.id === objectId)) {
      found = node;
      return;
    }
    for (const child of node.children) {
      traverse(child);
    }
  }

  traverse(scene.root);
  return found;
}

export type {
  ViewerDiagnostics,
  PerformanceDiagnostics,
  LightingConfig,
  RendererSettings,
  CameraDiagnostics,
} from "./rendering.js";
