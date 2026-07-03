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
  MeshStandardMaterial: vi.fn().mockImplementation((opts: unknown) => opts),
  Color: vi.fn().mockImplementation((c: number) => ({ c })),
}));

import {
  DEFAULT_LIGHTING_CONFIG,
  resolvePixelRatio,
  detectShadowSupport,
  configureRenderer,
  setupLighting,
  configureShadows,
  createMeshMaterial,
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

  it("formatToneMapping labels ACES Filmic", () => {
    expect(formatToneMapping(ACESFilmicToneMapping)).toBe("ACES Filmic");
  });
});
