import {
  Scene,
  PerspectiveCamera,
  WebGLRenderer,
  AmbientLight,
  DirectionalLight,
  Mesh,
  PlaneGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  MeshStandardMaterial,
  BoxGeometry,
  Color,
  Group,
  type Object3D,
} from "three";
import type { SpatialScene, SpatialSceneNode } from "@atlas/shared";
import {
  CameraControls,
  type CameraState,
  type NavigationMode,
  type NavigationCallback,
} from "./camera-controls.js";
import { validateSceneOrientation, formatOrientationResult } from "./orientation.js";

export type ViewerLifecycleEvent =
  "viewer:initialized" | "viewer:scene-loaded" | "viewer:scene-updated" | "viewer:disposed";

export interface ViewerConfig {
  canvas: HTMLCanvasElement;
  /** Show the original image plane (debug only). Default: false */
  showImagePlane?: boolean;
}

export class Viewer {
  private renderer: WebGLRenderer | null = null;
  private scene: Scene | null = null;
  private camera: PerspectiveCamera | null = null;
  private sceneGroup: Group | null = null;
  private animationId: number | null = null;
  private disposed = false;
  private controls: CameraControls | null = null;

  constructor(private readonly config: ViewerConfig) {}

  get canvas(): HTMLCanvasElement {
    return this.config.canvas;
  }

  initialize(): void {
    if (this.disposed) return;

    this.renderer = new WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
    });
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio : 1;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(this.canvas.clientWidth, this.canvas.clientHeight, false);
    this.renderer.setClearColor(new Color(0x1a1a2e));

    this.scene = new Scene();

    this.camera = new PerspectiveCamera(
      50,
      this.canvas.clientWidth / Math.max(this.canvas.clientHeight, 1),
      0.1,
      1000,
    );
    this.camera.position.set(0, 0, 5);
    this.camera.lookAt(0, 0, 0);

    const ambient = new AmbientLight(0xffffff, 0.6);
    this.scene.add(ambient);

    const directional = new DirectionalLight(0xffffff, 0.8);
    directional.position.set(2, 3, 4);
    this.scene.add(directional);

    this.sceneGroup = new Group();
    this.scene.add(this.sceneGroup);

    this.controls = new CameraControls(this.camera, this.canvas);
    this.controls.enable();

    this.startRenderLoop();
    console.log("[Atlas Viewer] Viewer Initialized");
  }

  loadScene(spatialScene: SpatialScene): void {
    if (this.disposed || !this.scene || !this.sceneGroup) return;

    this.clearSceneGroup();
    this.buildSceneGraph(spatialScene, this.sceneGroup);
    this.validateAndLogOrientation(spatialScene);

    const isUpdate = this.sceneGroup.children.length > 0;
    if (isUpdate) {
      this.frameScene();
      console.log("[Atlas Viewer] Scene Loaded");
    }
  }

  replaceScene(spatialScene: SpatialScene): void {
    if (this.disposed || !this.scene || !this.sceneGroup) return;

    this.clearSceneGroup();
    this.buildSceneGraph(spatialScene, this.sceneGroup);
    this.validateAndLogOrientation(spatialScene);
    this.frameScene();
    console.log("[Atlas Viewer] Scene Updated");
  }

  dispose(): void {
    if (this.disposed) return;

    this.stopRenderLoop();
    this.clearSceneGroup();

    if (this.controls) {
      this.controls.dispose();
      this.controls = null;
    }

    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }

    this.scene = null;
    this.camera = null;
    this.sceneGroup = null;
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
  }

  private validateAndLogOrientation(spatialScene: SpatialScene): void {
    const result = validateSceneOrientation(spatialScene);
    console.log("[Atlas Viewer] Orientation Validation Result:", formatOrientationResult(result));
  }

  private frameScene(): void {
    if (this.controls && this.sceneGroup) {
      this.controls.resetForScene(this.sceneGroup);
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
    const collectAndDispose = (obj: Object3D): void => {
      if (obj instanceof Mesh) {
        const meshObj = obj as Mesh;
        meshObj.geometry.dispose();
        const mat = meshObj.material;
        if (Array.isArray(mat)) {
          for (const m of mat) {
            m.dispose();
          }
        } else {
          mat.dispose();
        }
      }
      for (const child of obj.children) {
        collectAndDispose(child);
      }
    };
    collectAndDispose(object);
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

    let mesh: Mesh;

    if (node.name === "image-plane") {
      const geometry = new PlaneGeometry(aspect, 1);
      const material = new MeshStandardMaterial({
        color: new Color(0x4a6fa5),
        roughness: 0.5,
        metalness: 0.1,
        side: 2,
      });
      mesh = new Mesh(geometry, material);
      mesh.position.z = 0;
      group.add(mesh);
    } else if (node.name === "depth-field") {
      const geometry = this.createDepthFieldGeometry(spatialScene) ?? new PlaneGeometry(aspect, 1);
      const material = new MeshStandardMaterial({
        color: new Color(0x8b5cf6),
        roughness: 0.7,
        metalness: 0.05,
        flatShading: false,
        side: 2,
      });
      mesh = new Mesh(geometry, material);
      mesh.position.z = 0;
      group.add(mesh);
    } else if (node.name.startsWith("depth-layer-")) {
      const layerName = node.name.replace("depth-layer-", "");
      const geometry = this.createLayerGeometry(spatialScene, layerName);
      if (geometry) {
        const color = this.getLayerColor(layerName);
        const material = new MeshStandardMaterial({
          color,
          roughness: 0.7,
          metalness: 0.05,
          flatShading: false,
          side: 2,
        });
        mesh = new Mesh(geometry, material);
        group.add(mesh);
      }
    } else {
      const geometry = new BoxGeometry(0.3, 0.3, 0.3);
      const material = new MeshStandardMaterial({
        color: new Color(0xffffff),
        roughness: 0.5,
        metalness: 0.1,
      });
      mesh = new Mesh(geometry, material);
      group.add(mesh);
    }

    for (const child of node.children) {
      const childGroup = this.createNodeMesh(child, maxDim, aspect, spatialScene);
      group.add(childGroup);
    }

    return group;
  }

  private getLayerColor(layerName: string): Color {
    switch (layerName) {
      case "foreground":
        return new Color(0xa855f7);
      case "midground":
        return new Color(0x8b5cf6);
      case "background":
        return new Color(0x6366f1);
      default:
        return new Color(0x8b5cf6);
    }
  }

  private createLayerGeometry(
    spatialScene: SpatialScene,
    layerName: string,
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

    if (!Array.isArray(layers)) {
      return null;
    }

    const layerData = layers.find((l) => l.layerName === layerName);
    if (!layerData) {
      return null;
    }

    const { positions, normals, indices } = layerData;
    if (positions.length === 0 || normals.length === 0 || indices.length === 0) {
      return null;
    }

    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(new Float32Array(positions), 3));
    geometry.setAttribute("normal", new Float32BufferAttribute(new Float32Array(normals), 3));
    geometry.setIndex(indices);

    const uvs = this.computeLayerUvs(positions, layerData.bounds);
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
      uvs[i * 2 + 1] = 1 - (y - min.y) / spanY;
    }

    return uvs;
  }

  private createDepthFieldGeometry(spatialScene: SpatialScene): BufferGeometry | null {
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

    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(new Float32Array(positions), 3));
    geometry.setAttribute("normal", new Float32BufferAttribute(new Float32Array(normals), 3));
    geometry.setIndex(indices);

    const uvs = this.computeMeshUvs(positions, meta);
    if (uvs) {
      geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
    }

    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();

    return geometry;
  }

  /** Derive UVs from vertex positions with vertical flip to match image orientation. */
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
      uvs[i * 2 + 1] = 1 - (y - min.y) / spanY;
    }

    return uvs;
  }

  private startRenderLoop(): void {
    if (!this.renderer || !this.scene || !this.camera) return;
    if (typeof requestAnimationFrame === "undefined") return;

    const animate = () => {
      if (this.disposed) return;
      if (this.renderer && this.scene && this.camera) {
        this.renderer.render(this.scene, this.camera);
      }
      this.animationId = requestAnimationFrame(animate);
    };

    this.animationId = requestAnimationFrame(animate);
  }

  private stopRenderLoop(): void {
    if (this.animationId !== null && typeof cancelAnimationFrame !== "undefined") {
      cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }
  }
}

export function createViewer(config: ViewerConfig): Viewer {
  return new Viewer(config);
}
