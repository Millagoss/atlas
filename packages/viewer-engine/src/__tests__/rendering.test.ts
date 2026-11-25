import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  setPixelRatio: vi.fn(),
  setSize: vi.fn(),
  sceneAdd: vi.fn(),
  positionSet: vi.fn(),
}));

vi.mock("three", () => ({
  SRGBColorSpace: "srgb",
  ACESFilmicToneMapping: 4,
  PCFSoftShadowMap: 2,
  Texture: vi.fn(),
  Scene: vi.fn().mockImplementation(() => ({ add: mocks.sceneAdd, background: null })),
  WebGLRenderer: vi.fn().mockImplementation(() => ({
    setPixelRatio: mocks.setPixelRatio,
    setSize: mocks.setSize,
    toneMapping: 4,
    toneMappingExposure: 1.0,
    outputColorSpace: "srgb",
    shadowMap: { enabled: false, type: 0 },
    getContext: vi.fn(() => ({
      getExtension: vi.fn(),
      getParameter: () => 4096,
      MAX_TEXTURE_SIZE: 3379,
    })),
  })),
  AmbientLight: vi.fn().mockImplementation((color: number, intensity: number) => ({
    color,
    intensity,
  })),
  DirectionalLight: vi.fn().mockImplementation((color: number, intensity: number) => ({
    color,
    intensity,
    position: { set: mocks.positionSet },
    castShadow: false,
    shadow: {
      mapSize: { width: 0, height: 0 },
      camera: { near: 0, far: 0, left: 0, right: 0, top: 0, bottom: 0 },
      bias: 0,
      normalBias: 0,
    },
  })),
  CanvasTexture: vi.fn().mockImplementation(() => ({ colorSpace: "" })),
  TextureLoader: vi.fn().mockImplementation(() => ({
    loadAsync: vi.fn().mockResolvedValue({ colorSpace: "" }),
  })),
  MeshStandardMaterial: vi.fn().mockImplementation((opts: unknown) => ({
    ...(typeof opts === "object" && opts !== null ? opts : {}),
    userData: {},
    defines: {},
    dispose: vi.fn(),
  })),
  Color: vi.fn().mockImplementation((c: number) => ({ c })),
  DataTexture: vi
    .fn()
    .mockImplementation(
      (data: unknown, width: number, height: number, format: number, type: number) => ({
        image: { data, width, height },
        format,
        type,
        minFilter: 0,
        magFilter: 0,
        generateMipmaps: true,
        needsUpdate: false,
        dispose: vi.fn(),
      }),
    ),
  RedFormat: 1028,
  FloatType: 1015,
  LinearFilter: 1006,
  Vector2: vi.fn().mockImplementation((x?: number, y?: number) => ({ x: x ?? 0, y: y ?? 0 })),
}));

import {
  DEFAULT_LIGHTING_CONFIG,
  resolvePixelRatio,
  detectShadowSupport,
  configureRenderer,
  setupLighting,
  configureShadows,
  createMeshMaterial,
  createDepthDataTexture,
  formatToneMapping,
} from "../rendering.js";
import { Scene, WebGLRenderer, DirectionalLight, ACESFilmicToneMapping } from "three";

describe("rendering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("resolvePixelRatio caps at 2", () => {
    vi.stubGlobal("window", { devicePixelRatio: 3 });
    expect(resolvePixelRatio()).toBe(2);
    vi.unstubAllGlobals();
  });

  it("resolvePixelRatio returns 1 without window", () => {
    vi.stubGlobal("window", undefined);
    expect(resolvePixelRatio()).toBe(1);
    vi.unstubAllGlobals();
  });

  it("detectShadowSupport returns true when max texture size is sufficient", () => {
    const renderer = {
      getContext: () => ({ getParameter: () => 4096, MAX_TEXTURE_SIZE: 3379 }),
    } as unknown as WebGLRenderer;
    expect(detectShadowSupport(renderer)).toBe(true);
  });

  it("detectShadowSupport returns false when max texture size is insufficient", () => {
    const renderer = {
      getContext: () => ({ getParameter: () => 512, MAX_TEXTURE_SIZE: 3379 }),
    } as unknown as WebGLRenderer;
    expect(detectShadowSupport(renderer)).toBe(false);
  });

  it("configureRenderer sets quality options", () => {
    const renderer = new WebGLRenderer();
    const canvas = { clientWidth: 800, clientHeight: 600 } as HTMLCanvasElement;
    const settings = configureRenderer(renderer, canvas);

    expect(mocks.setPixelRatio).toHaveBeenCalled();
    expect(mocks.setSize).toHaveBeenCalledWith(800, 600, false);
    expect(settings.physicallyCorrectLighting).toBe(true);
    expect(settings.toneMapping).toBe("ACES Filmic");
    expect(settings.outputColorSpace).toBe("sRGB");
    expect(settings.powerPreference).toBe("high-performance");
  });

  it("setupLighting creates ambient and directional lights", () => {
    const scene = new Scene();
    const { ambient, directional } = setupLighting(scene, DEFAULT_LIGHTING_CONFIG);

    expect(mocks.sceneAdd).toHaveBeenCalledTimes(2);
    expect(ambient.intensity).toBe(DEFAULT_LIGHTING_CONFIG.ambientIntensity);
    expect(directional.intensity).toBe(DEFAULT_LIGHTING_CONFIG.directionalIntensity);
    expect(mocks.positionSet).toHaveBeenCalledWith(3, 8, 5);
  });

  it("configureShadows enables soft shadows when supported", () => {
    const renderer = new WebGLRenderer();
    const directional = new DirectionalLight(0xffffff, 1);
    const enabled = configureShadows(renderer, directional, true);

    expect(enabled).toBe(true);
    expect(renderer.shadowMap.enabled).toBe(true);
    expect(directional.castShadow).toBe(true);
    expect(directional.shadow.mapSize.width).toBe(1024);
  });

  it("configureShadows disables when not supported", () => {
    const renderer = new WebGLRenderer();
    const directional = new DirectionalLight(0xffffff, 1);
    const enabled = configureShadows(renderer, directional, false);

    expect(enabled).toBe(false);
    expect(renderer.shadowMap.enabled).toBe(false);
    expect(directional.castShadow).toBe(false);
  });

  it("createMeshMaterial uses texture with low metalness", () => {
    const texture = { colorSpace: "" } as never;
    const material = createMeshMaterial(texture);
    expect(material.map).toBe(texture);
    expect(material.metalness).toBe(0);
    expect(material.roughness).toBe(0.92);
  });

  it("createMeshMaterial falls back to color without texture", () => {
    const material = createMeshMaterial(null);
    expect(material.map).toBeNull();
    expect(material.metalness).toBe(0);
  });

  it("createMeshMaterial attaches depth uniforms and onBeforeCompile when depthMap is provided", () => {
    const depthTexture = { image: { width: 256, height: 256 } } as never;
    const material = createMeshMaterial(null, {
      depthMap: depthTexture,
      edgeThreshold: 0.08,
      discardEdges: true,
      gpuDisplacement: true,
      verticalScale: 0.5,
    });
    const depthUniforms = material.userData["depthUniforms"] as Record<string, { value: unknown }>;
    expect(depthUniforms).toBeDefined();
    expect(depthUniforms["uDepthMap"]?.value).toBe(depthTexture);
    expect(depthUniforms["uEdgeThreshold"]?.value).toBe(0.08);
    expect(depthUniforms["uEdgeDiscardEnabled"]?.value).toBe(1.0);
    expect(depthUniforms["uGpuDisplacementEnabled"]?.value).toBe(1.0);
    expect(depthUniforms["uVerticalScale"]?.value).toBe(0.5);
    expect(typeof material.onBeforeCompile).toBe("function");
    expect(material.defines["USE_DEPTH_SHADER"]).toBe("");
    expect(material.defines["HAS_DEPTH_MAP"]).toBe("");
  });

  it("createDepthDataTexture flips Y coordinate and sets linear filtering", () => {
    // 2x2 buffer: top row [0.1, 0.2], bottom row [0.8, 0.9]
    const data = new Float32Array([0.1, 0.2, 0.8, 0.9]);
    const texture = createDepthDataTexture(data, 2, 2);

    expect(texture.image.width).toBe(2);
    expect(texture.image.height).toBe(2);
    expect(texture.minFilter).toBe(1006); // LinearFilter
    expect(texture.magFilter).toBe(1006);
    expect(texture.generateMipmaps).toBe(false);
    expect(texture.needsUpdate).toBe(true);

    // After Y flip, row 0 in WebGL space should be the bottom row from source [0.8, 0.9]
    const flipped = texture.image.data as unknown as Float32Array;
    expect(flipped[0]).toBeCloseTo(0.8);
    expect(flipped[1]).toBeCloseTo(0.9);
    expect(flipped[2]).toBeCloseTo(0.1);
    expect(flipped[3]).toBeCloseTo(0.2);
  });

  it("formatToneMapping labels ACES Filmic", () => {
    expect(formatToneMapping(ACESFilmicToneMapping)).toBe("ACES Filmic");
  });
});
