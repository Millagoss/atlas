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
  DataTexture,
  RedFormat,
  FloatType,
  LinearFilter,
  Vector2,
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

export interface DepthShaderOptions {
  depthMap?: Texture | null;
  verticalScale?: number;
  edgeThreshold?: number;
  discardEdges?: boolean;
  gpuDisplacement?: boolean;
  wireframe?: boolean;
}

export interface DepthShaderDiagnostics {
  edgeDiscardEnabled: boolean;
  edgeThreshold: number;
  gpuDisplacementEnabled: boolean;
  hasDepthTexture: boolean;
}

export interface ViewerDiagnostics {
  renderer: RendererSettings;
  lighting: LightingConfig;
  shadowsEnabled: boolean;
  camera: CameraDiagnostics | null;
  performance: PerformanceDiagnostics | null;
  depthShader?: DepthShaderDiagnostics | null;
  selectedObjectId?: string | null;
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

function resolveTexelSize(depthMap: Texture | null): Vector2 {
  if (!depthMap) return new Vector2(1 / 512, 1 / 512);
  const img = depthMap.image as { width?: unknown; height?: unknown } | null | undefined;
  const w = typeof img?.width === "number" && img.width > 0 ? img.width : 512;
  const h = typeof img?.height === "number" && img.height > 0 ? img.height : 512;
  return new Vector2(1 / w, 1 / h);
}

/**
 * Create a 32-bit floating-point single-channel depth DataTexture from normalized depth data.
 * Flips vertically so that row 0 (top of image) aligns with WebGL UV (v = 1.0).
 */
export function createDepthDataTexture(
  depthData: Float32Array,
  width: number,
  height: number,
): DataTexture {
  if (depthData.length === 0 || width <= 0 || height <= 0) {
    return new DataTexture(new Float32Array([0.5]), 1, 1, RedFormat, FloatType);
  }

  // ponytail: flip vertically so row 0 (top) maps to WebGL v = 1.0 (standard UV top)
  const flipped = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const srcRow = y * width;
    const dstRow = (height - 1 - y) * width;
    flipped.set(depthData.subarray(srcRow, srcRow + width), dstRow);
  }

  const texture = new DataTexture(flipped, width, height, RedFormat, FloatType);
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

export function createMeshMaterial(
  texture: Texture | null,
  options?: DepthShaderOptions,
): MeshStandardMaterial {
  const mat = new MeshStandardMaterial({
    map: texture,
    color: texture ? new Color(0xffffff) : new Color(0x8b5cf6),
    roughness: 0.92,
    metalness: 0.0,
    flatShading: false,
    side: 2,
    wireframe: options?.wireframe ?? false,
  });

  const depthMap = options?.depthMap ?? null;
  const verticalScale = options?.verticalScale ?? 0.65;
  const edgeThreshold = options?.edgeThreshold ?? 0.05;
  const discardEdges = options?.discardEdges !== false;
  const gpuDisplacement = options?.gpuDisplacement ?? false;

  if (depthMap || discardEdges) {
    const uniforms = {
      uDepthMap: { value: depthMap },
      uVerticalScale: { value: verticalScale },
      uEdgeThreshold: { value: edgeThreshold },
      uEdgeDiscardEnabled: { value: discardEdges ? 1.0 : 0.0 },
      uGpuDisplacementEnabled: { value: gpuDisplacement ? 1.0 : 0.0 },
      uTexelSize: {
        value: resolveTexelSize(depthMap),
      },
    };

    mat.userData["depthUniforms"] = uniforms;

    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      mat.userData["shader"] = shader;

      shader.vertexShader = shader.vertexShader.replace(
        "#include <common>",
        `#include <common>
#ifdef USE_DEPTH_SHADER
uniform sampler2D uDepthMap;
uniform float uVerticalScale;
uniform vec2 uTexelSize;
uniform float uGpuDisplacementEnabled;
varying float vDisplacedDepth;
varying vec2 vDepthUv;
#endif
`,
      );

      shader.vertexShader = shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
#ifdef USE_DEPTH_SHADER
vDepthUv = uv;
#ifdef HAS_DEPTH_MAP
float sampledDepth = texture2D(uDepthMap, uv).r;
vDisplacedDepth = sampledDepth;
if (uGpuDisplacementEnabled > 0.5) {
  transformed.z += (sampledDepth - 0.5) * uVerticalScale;
}
#else
vDisplacedDepth = position.z / max(uVerticalScale, 0.001) + 0.5;
#endif
#endif
`,
      );

      shader.vertexShader = shader.vertexShader.replace(
        "#include <beginnormal_vertex>",
        `#include <beginnormal_vertex>
#ifdef USE_DEPTH_SHADER
#ifdef HAS_DEPTH_MAP
if (uGpuDisplacementEnabled > 0.5) {
  float dR = texture2D(uDepthMap, uv + vec2(uTexelSize.x, 0.0)).r;
  float dL = texture2D(uDepthMap, uv - vec2(uTexelSize.x, 0.0)).r;
  float dU = texture2D(uDepthMap, uv + vec2(0.0, uTexelSize.y)).r;
  float dD = texture2D(uDepthMap, uv - vec2(0.0, uTexelSize.y)).r;
  objectNormal = normalize(vec3(
    (dL - dR) * uVerticalScale,
    (dD - dU) * uVerticalScale,
    2.0 * max(uTexelSize.x, uTexelSize.y)
  ));
}
#endif
#endif
`,
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <common>",
        `#include <common>
#ifdef USE_DEPTH_SHADER
uniform sampler2D uDepthMap;
uniform float uEdgeThreshold;
uniform float uEdgeDiscardEnabled;
uniform vec2 uTexelSize;
varying float vDisplacedDepth;
varying vec2 vDepthUv;
#endif
`,
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <clipping_planes_fragment>",
        `#include <clipping_planes_fragment>
#ifdef USE_DEPTH_SHADER
if (uEdgeDiscardEnabled > 0.5) {
  float dDepth = length(vec2(dFdx(vDisplacedDepth), dFdy(vDisplacedDepth)));
  #ifdef HAS_DEPTH_MAP
  float dR = texture2D(uDepthMap, vDepthUv + vec2(uTexelSize.x, 0.0)).r;
  float dL = texture2D(uDepthMap, vDepthUv - vec2(uTexelSize.x, 0.0)).r;
  float dU = texture2D(uDepthMap, vDepthUv + vec2(0.0, uTexelSize.y)).r;
  float dD = texture2D(uDepthMap, vDepthUv - vec2(0.0, uTexelSize.y)).r;
  float maxTexelDiff = max(max(abs(vDisplacedDepth - dR), abs(vDisplacedDepth - dL)), max(abs(vDisplacedDepth - dU), abs(vDisplacedDepth - dD)));
  if (dDepth > uEdgeThreshold || maxTexelDiff > uEdgeThreshold * 2.0) {
    discard;
  }
  #else
  if (dDepth > uEdgeThreshold) {
    discard;
  }
  #endif
}
#endif
`,
      );
    };

    mat.defines = {
      ...mat.defines,
      USE_DEPTH_SHADER: "",
      ...(depthMap ? { HAS_DEPTH_MAP: "" } : {}),
    };

    mat.customProgramCacheKey = () =>
      `atlas-depth:${depthMap ? "1" : "0"}:${gpuDisplacement ? "1" : "0"}:${discardEdges ? "1" : "0"}`;
  }

  return mat;
}

export function formatToneMapping(toneMapping: ToneMapping): string {
  return TONE_MAPPING_LABELS[toneMapping] ?? "Unknown";
}
