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
  type MeshStandardMaterial,
  type Object3D,
  type Texture,
} from "three";
import type { SpatialScene, SpatialSceneNode } from "@atlas/shared";
import {
  CameraControls,
  type CameraState,
  type NavigationMode,
  type NavigationCallback,
} from "./camera-controls.js";
import { validateSceneOrientation, formatOrientationResult } from "./orientation.js";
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

export interface ViewerConfig {
  canvas: HTMLCanvasElement;
  /** Show the original image plane (debug only). Default: false */
  showImagePlane?: boolean;
  /** URL for the source image texture applied to displaced meshes. */
  textureUrl?: string;
  /** Override default lighting values. */
  lighting?: Partial<LightingConfig>;
  /** Enable debug visualisation (world axes, mesh axes, vertex normals). Default: false */
  debug?: boolean;
}

const FPS_SAMPLE_WINDOW = 30;

export class Viewer {
  private renderer: WebGLRenderer | null = null;
  private scene: Scene | null = null;
  private camera: PerspectiveCamera | null = null;
  private sceneGroup: Group | null = null;
  private animationId: number | null = null;
  private disposed = false;
  private controls: CameraControls | null = null;
  private sceneTexture: Texture | null = null;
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

  private readonly onNavigation: NavigationCallback = () => {
    this.requestRender();
  };

  constructor(private readonly config: ViewerConfig) {
    this.lightingConfig = { ...DEFAULT_LIGHTING_CONFIG, ...config.lighting };
    this.debugEnabled = config.debug ?? false;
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

    const { directional } = setupLighting(this.scene, this.lightingConfig);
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

  private setScene(spatialScene: SpatialScene, textureUrl?: string): void {
    this.clearSceneGroup();
    if (!this.sceneGroup) return;
    this.buildSceneGraph(spatialScene, this.sceneGroup);
    this.validateAndLogOrientation(spatialScene);
    this.applyTexture(textureUrl ?? this.config.textureUrl);
    this.requestRender();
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

    this.stopRenderLoop();
    this.clearSceneGroup();
    this.releaseTexture();
    disposeSceneBackground(this.scene);

    if (this.controls) {
      this.controls.removeListener(this.onNavigation);
      this.controls.dispose();
      this.controls = null;
    }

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

  /** Force a render on the next animation frame (e.g. after scene load). */
  requestRender(): void {
    this.needsRender = true;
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

  private updateMeshMaterials(texture: Texture): void {
    if (!this.sceneGroup) return;
    this.sceneGroup.traverse((obj) => {
      if (!(obj instanceof Mesh)) return;
      const mesh = obj as Mesh;
      const nodeName = this.findNodeName(mesh);
      if (nodeName === "image-plane" && !this.config.showImagePlane) return;

      const oldMat = mesh.material;
      mesh.material = createMeshMaterial(texture);
      const disposeMat = (m: MeshStandardMaterial) => {
        m.map = null;
        m.dispose();
      };
      if (Array.isArray(oldMat)) {
        for (const m of oldMat) disposeMat(m as MeshStandardMaterial);
      } else {
        disposeMat(oldMat as MeshStandardMaterial);
      }

      if (this.shadowsEnabled && nodeName !== "image-plane") {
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
      this.controls.resetForScene(this.sceneGroup);
      this.requestRender();
    }
  }

  private clearSceneGroup(): void {
    if (!this.sceneGroup) return;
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
    group.userData = { nodeId: node.id };

    let mesh: Mesh | undefined;

    if (node.name === "image-plane") {
      const geometry = new PlaneGeometry(aspect, 1);
      mesh = new Mesh(geometry, createMeshMaterial(null));
      mesh.position.z = 0;
      group.add(mesh);
    } else if (node.name === "depth-field") {
      const geometry = this.getDepthFieldGeometry(spatialScene) ?? new PlaneGeometry(aspect, 1);
      mesh = new Mesh(geometry, createMeshMaterial(null));
      mesh.position.z = 0;
      if (this.shadowsEnabled) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
      group.add(mesh);
    } else if (node.name.startsWith("depth-layer-")) {
      const layerName = node.name.replace("depth-layer-", "");
      const geometry = this.getLayerGeometry(spatialScene, layerName);
      if (geometry) {
        mesh = new Mesh(geometry, createMeshMaterial(null));
        if (this.shadowsEnabled) {
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        }
        group.add(mesh);
      }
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

  private getLayerGeometry(spatialScene: SpatialScene, layerName: string): BufferGeometry | null {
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

    const geometry = this.buildLayerGeometry(positions, normals, indices, layerData.bounds);
    this.geometryCache.set(cacheKey, geometry);
    return geometry;
  }

  private buildLayerGeometry(
    positions: number[],
    normals: number[],
    indices: number[],
    bounds: { min: { x: number; y: number }; max: { x: number; y: number } } | undefined,
  ): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(new Float32Array(positions), 3));
    geometry.setAttribute("normal", new Float32BufferAttribute(new Float32Array(normals), 3));
    geometry.setIndex(indices);

    const uvs = this.computeLayerUvs(positions, bounds);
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
  ): Float32Array | null {
    if (!bounds) return null;

    const { min, max } = bounds;
    const spanX = max.x - min.x;
    const spanY = max.y - min.y;
    if (spanX <= 0 || spanY <= 0) return null;

    const vertexCount = positions.length / 3;
    const uvs = new Float32Array(vertexCount * 2);

    for (let i = 0; i < vertexCount; i++) {
      const x = positions[i * 3] ?? 0;
      const y = positions[i * 3 + 1] ?? 0;
      uvs[i * 2] = (x - min.x) / spanX;
      uvs[i * 2 + 1] = (y - min.y) / spanY;
    }

    return uvs;
  }

  private getDepthFieldGeometry(spatialScene: SpatialScene): BufferGeometry | null {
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

    const geometry = this.buildDepthFieldGeometry(positions, normals, indices, meta);
    this.geometryCache.set(cacheKey, geometry);
    return geometry;
  }

  private buildDepthFieldGeometry(
    positions: unknown[],
    normals: unknown[],
    indices: unknown[],
    meta: Record<string, unknown>,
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

    const uvs = this.computeMeshUvs(positions, meta);
    if (uvs) {
      geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
    }

    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }

  /** Derive UVs from vertex positions. */
  private computeMeshUvs(positions: unknown[], meta: Record<string, unknown>): Float32Array | null {
    const min = meta["meshBoundsMin"] as { x: number; y: number } | undefined;
    const max = meta["meshBoundsMax"] as { x: number; y: number } | undefined;
    if (!min || !max) return null;

    const spanX = max.x - min.x;
    const spanY = max.y - min.y;
    if (spanX <= 0 || spanY <= 0) return null;

    const vertexCount = positions.length / 3;
    const uvs = new Float32Array(vertexCount * 2);

    for (let i = 0; i < vertexCount; i++) {
      const x = positions[i * 3] as number;
      const y = positions[i * 3 + 1] as number;
      uvs[i * 2] = (x - min.x) / spanX;
      uvs[i * 2 + 1] = (y - min.y) / spanY;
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
    return this.controls.mode !== "idle" || this.controls.isTransitioning;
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
      const shouldRender = this.needsRender || animating;

      if (shouldRender && this.renderer && this.scene && this.camera) {
        this.renderer.render(this.scene, this.camera);
        this.recordFrameTime(delta);
        this.needsRender = false;
      }

      if (animating || this.needsRender) {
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

export type {
  ViewerDiagnostics,
  PerformanceDiagnostics,
  LightingConfig,
  RendererSettings,
  CameraDiagnostics,
} from "./rendering.js";
