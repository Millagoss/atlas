import {
  type Scene,
  type WebGLRenderer,
  AmbientLight,
  DirectionalLight,
  MeshStandardMaterial,
  TextureLoader,
  CanvasTexture,
  Color,
  SRGBColorSpace,
  ACESFilmicToneMapping,
  PCFSoftShadowMap,
  Texture,
  type ToneMapping,
} from "three";

export interface LightingConfig {
  ambientColor: number;
  ambientIntensity: number;
  directionalColor: number;
  directionalIntensity: number;
  directionalPosition: { x: number; y: number; z: number };
}

export interface RendererSettings {
  physicallyCorrectLighting: boolean;
  toneMapping: string;
  toneMappingExposure: number;
  outputColorSpace: string;
  pixelRatio: number;
  powerPreference: string;
  antialias: boolean;
}

export interface CameraDiagnostics {
  position: { x: number; y: number; z: number };
  target: { x: number; y: number; z: number };
  distance: number;
  fov: number;
  boundingRadius: number | null;
  isTransitioning: boolean;
}

export interface PerformanceDiagnostics {
  fps: number;
  frameTimeMs: number;
  gpuMemoryMb: number | null;
  geometryCount: number;
  textureCount: number;
  activeMeshes: number;
  cachedGeometries: number;
  cachedTextures: number;
  geometryCacheHits: number;
  geometryCacheMisses: number;
  textureCacheHits: number;
  textureCacheMisses: number;
  renderLoopActive: boolean;
}

export interface ViewerDiagnostics {
  renderer: RendererSettings;
  lighting: LightingConfig;
  shadowsEnabled: boolean;
  camera: CameraDiagnostics | null;
  performance: PerformanceDiagnostics | null;
}

export const DEFAULT_LIGHTING_CONFIG: LightingConfig = {
  ambientColor: 0xf5f5f0,
  ambientIntensity: 0.45,
  directionalColor: 0xfff8f0,
  directionalIntensity: 0.85,
  directionalPosition: { x: 3, y: 8, z: 5 },
};

const MAX_PIXEL_RATIO = 2;
const SHADOW_MAP_SIZE = 1024;

const TONE_MAPPING_LABELS: Record<number, string> = {
  [ACESFilmicToneMapping]: "ACES Filmic",
};

export function resolvePixelRatio(): number {
  if (typeof window === "undefined") return 1;
  return Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO);
}

export function detectShadowSupport(renderer: WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    return maxTextureSize >= SHADOW_MAP_SIZE;
  } catch {
    return false;
  }
}

export function configureRenderer(
  renderer: WebGLRenderer,
  canvas: HTMLCanvasElement,
): RendererSettings {
  const pixelRatio = resolvePixelRatio();

  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);

  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = SRGBColorSpace;

  return {
    physicallyCorrectLighting: true,
    toneMapping: TONE_MAPPING_LABELS[ACESFilmicToneMapping] ?? "ACES Filmic",
    toneMappingExposure: renderer.toneMappingExposure,
    outputColorSpace: "sRGB",
    pixelRatio,
    powerPreference: "high-performance",
    antialias: true,
  };
}

export function setupLighting(
  scene: Scene,
  config: LightingConfig = DEFAULT_LIGHTING_CONFIG,
): { ambient: AmbientLight; directional: DirectionalLight } {
  const ambient = new AmbientLight(config.ambientColor, config.ambientIntensity);
  scene.add(ambient);

  const directional = new DirectionalLight(config.directionalColor, config.directionalIntensity);
  directional.position.set(
    config.directionalPosition.x,
    config.directionalPosition.y,
    config.directionalPosition.z,
  );
  scene.add(directional);

  return { ambient, directional };
}

export function configureShadows(
  renderer: WebGLRenderer,
  directional: DirectionalLight,
  enabled: boolean,
): boolean {
  if (!enabled) {
    renderer.shadowMap.enabled = false;
    directional.castShadow = false;
    return false;
  }

  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;

  directional.castShadow = true;
  directional.shadow.mapSize.width = SHADOW_MAP_SIZE;
  directional.shadow.mapSize.height = SHADOW_MAP_SIZE;
  directional.shadow.camera.near = 0.5;
  directional.shadow.camera.far = 50;
  directional.shadow.camera.left = -5;
  directional.shadow.camera.right = 5;
  directional.shadow.camera.top = 5;
  directional.shadow.camera.bottom = -5;
  directional.shadow.bias = -0.0005;
  directional.shadow.normalBias = 0.02;

  return true;
}

export function createGradientBackground(): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 2;
  canvas.height = 256;

  const ctx = canvas.getContext("2d");
  if (ctx) {
    const gradient = ctx.createLinearGradient(0, 0, 0, 256);
    gradient.addColorStop(0, "#2a2d35");
    gradient.addColorStop(0.5, "#1e2028");
    gradient.addColorStop(1, "#14161c");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 2, 256);
  }

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

export function applyGradientBackground(scene: Scene): void {
  if (typeof document === "undefined") {
    scene.background = new Color(0x1e2028);
    return;
  }
  scene.background = createGradientBackground();
}

export function disposeSceneBackground(scene: Scene | null): void {
  if (!scene) return;
  const bg = scene.background;
  if (bg instanceof Texture) {
    bg.dispose();
  }
}

export function estimateGpuMemoryMb(renderer: WebGLRenderer): number | null {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension("WEBGL_debug_renderer_info") as {
      GPU_MEMORY_INFO_CURRENT_AVAILABLE_VIDMEM_NVX?: number;
    } | null;
    if (!ext?.GPU_MEMORY_INFO_CURRENT_AVAILABLE_VIDMEM_NVX) return null;
    const mem = gl.getParameter(ext.GPU_MEMORY_INFO_CURRENT_AVAILABLE_VIDMEM_NVX) as number;
    if (typeof mem === "number" && mem > 0) return Math.round(mem / (1024 * 1024));
  } catch {
    /* unavailable */
  }
  return null;
}

export function loadSceneTexture(url: string): Promise<Texture> {
  const loader = new TextureLoader();
  return loader.loadAsync(url).then((texture) => {
    texture.colorSpace = SRGBColorSpace;
    return texture;
  });
}

export function createMeshMaterial(texture: Texture | null): MeshStandardMaterial {
  return new MeshStandardMaterial({
    map: texture,
    color: texture ? new Color(0xffffff) : new Color(0x8b5cf6),
    roughness: 0.92,
    metalness: 0.0,
    flatShading: false,
    side: 2,
  });
}

export function formatToneMapping(toneMapping: ToneMapping): string {
  return TONE_MAPPING_LABELS[toneMapping] ?? "Unknown";
}
