import { describe, it, expect, vi, beforeEach } from "vitest";

const sceneChildren: unknown[] = [];
let mockRaycastHits: unknown[] = [];

function resetState() {
  sceneChildren.length = 0;
  mockRaycastHits = [];
}

function mkEventTarget(): Record<string, unknown> {
  const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
  return {
    addEventListener: vi.fn((type: string, fn: (...args: unknown[]) => void) => {
      listeners[type] ??= [];
      listeners[type].push(fn);
    }),
    removeEventListener: vi.fn((type: string, fn: (...args: unknown[]) => void) => {
      if (listeners[type]) {
        listeners[type] = listeners[type].filter((l) => l !== fn);
      }
    }),
    getBoundingClientRect: vi.fn(() => ({ width: 800, height: 600, left: 0, top: 0 })),
    _listeners: listeners,
  };
}

function makeCanvas(): Record<string, unknown> {
  return {
    clientWidth: 800,
    clientHeight: 600,
    ...mkEventTarget(),
  };
}

function noop(): void {
  /* no-op */
}

function mkDispose() {
  return vi.fn(() => {
    // no-op
  });
}

function makeMockGroup(): Record<string, unknown> {
  const children: unknown[] = [];
  return {
    add: vi.fn((obj: unknown) => {
      children.push(obj);
    }),
    remove: vi.fn(() => {
      children.length = 0;
    }),
    children,
    name: "",
    userData: {},
    scale: { x: 1, y: 1, z: 1, set: vi.fn() },
    traverse: vi.fn(),
  };
}

vi.mock("three", () => {
  const makeVec3Like = (ax = 0, ay = 0, az = 0): Record<string, unknown> => ({
    x: ax,
    y: ay,
    z: az,
    set: vi.fn(function (this: Record<string, unknown>, nx: number, ny: number, nz: number) {
      this["x"] = nx;
      this["y"] = ny;
      this["z"] = nz;
      return this;
    }),
    copy: vi.fn(function (this: Record<string, unknown>, src: Record<string, unknown>) {
      this["x"] = src["x"];
      this["y"] = src["y"];
      this["z"] = src["z"];
      return this;
    }),
    clone: vi.fn(function (this: Record<string, unknown>) {
      return makeVec3Like(this["x"] as number, this["y"] as number, this["z"] as number);
    }),
    add: vi.fn(function (this: Record<string, unknown>) {
      return this;
    }),
    distanceTo: vi.fn(() => 5),
    subVectors: vi.fn(() => makeVec3Like()),
    normalize: vi.fn(function (this: Record<string, unknown>) {
      return this;
    }),
    crossVectors: vi.fn(() => makeVec3Like()),
    addScaledVector: vi.fn(function (this: Record<string, unknown>) {
      return this;
    }),
    multiplyScalar: vi.fn(function (this: Record<string, unknown>) {
      return this;
    }),
    setFromSpherical: vi.fn(function (this: Record<string, unknown>) {
      return this;
    }),
  });

  const makeVec3 = vi
    .fn()
    .mockImplementation((x?: number, y?: number, z?: number) => makeVec3Like(x, y, z));
  const makeVec2 = vi.fn().mockImplementation(() => ({
    x: 0,
    y: 0,
    set: vi.fn(),
    copy: vi.fn(function (this: Record<string, unknown>) {
      return this;
    }),
    subVectors: vi.fn(() => ({ x: 0, y: 0, lengthSq: vi.fn(() => 0) })),
    multiplyScalar: vi.fn(() => ({ x: 0, y: 0 })),
    lengthSq: vi.fn(() => 0),
  }));

  const MockMesh = vi.fn().mockImplementation(() => ({
    isMesh: true,
    geometry: { dispose: mkDispose() },
    material: { dispose: mkDispose() },
    position: Object.assign(makeVec3Like(), { z: 0 }),
    children: [],
    traverse: vi.fn((cb: (n: unknown) => void) => {
      cb({
        geometry: { dispose: mkDispose() },
        material: { dispose: mkDispose() },
      });
    }),
  }));
  (MockMesh as unknown as Record<string, unknown>)["prototype"] = {};

  const cameraObj = (): Record<string, unknown> => ({
    position: Object.assign(makeVec3Like(), { x: 0, y: 0, z: 5 }),
    lookAt: vi.fn(),
    fov: 50,
    up: { x: 0, y: 1, z: 0 },
  });

  const sphereObj = (): Record<string, unknown> => {
    const s: Record<string, unknown> = {
      radius: 5,
      phi: Math.PI / 4,
      theta: Math.PI / 4,
      set: vi.fn(function (this: Record<string, unknown>, r: number, p: number, t: number) {
        this["radius"] = r;
        this["phi"] = p;
        this["theta"] = t;
      }),
      setFromVector3: vi.fn(),
    };
    return s;
  };

  const boxObj = (): Record<string, unknown> => ({
    isEmpty: vi.fn(() => false),
    min: { x: -0.667, y: -0.5, z: -0.175 },
    max: { x: 0.667, y: 0.5, z: 0.175 },
    setFromObject: vi.fn(function (this: Record<string, unknown>) {
      return this;
    }),
    getCenter: vi.fn((v: Record<string, unknown>) => {
      (v["set"] as (...args: number[]) => void)(0, 0, 0);
    }),
    getSize: vi.fn((v: Record<string, unknown>) => {
      (v["set"] as (...args: number[]) => void)(1, 1, 1);
    }),
  });

  return {
    Scene: vi.fn().mockImplementation(() => ({
      add: vi.fn((obj: unknown) => {
        sceneChildren.push(obj);
      }),
      remove: vi.fn((obj: unknown) => {
        const idx = sceneChildren.indexOf(obj);
        if (idx >= 0) sceneChildren.splice(idx, 1);
      }),
      children: sceneChildren,
      traverse: vi.fn(),
    })),
    PerspectiveCamera: vi.fn().mockImplementation(cameraObj),
    WebGLRenderer: vi.fn().mockImplementation(() => ({
      dispose: vi.fn(),
      setPixelRatio: vi.fn(),
      setSize: vi.fn(),
      setClearColor: vi.fn(),
      render: vi.fn(),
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
    AmbientLight: vi.fn(),
    DirectionalLight: vi.fn().mockImplementation(() => ({
      position: { set: vi.fn() },
      castShadow: false,
      shadow: {
        mapSize: { width: 0, height: 0 },
        camera: { near: 0, far: 0, left: 0, right: 0, top: 0, bottom: 0 },
        bias: 0,
        normalBias: 0,
      },
    })),
    TextureLoader: vi.fn().mockImplementation(() => ({
      loadAsync: vi.fn().mockResolvedValue({ dispose: vi.fn(), colorSpace: "" }),
    })),
    CanvasTexture: vi.fn().mockImplementation(() => ({ dispose: vi.fn(), colorSpace: "" })),
    Texture: vi.fn(),
    SRGBColorSpace: "srgb",
    ACESFilmicToneMapping: 4,
    PCFSoftShadowMap: 2,
    Mesh: MockMesh,
    PlaneGeometry: vi.fn().mockImplementation(() => ({ dispose: vi.fn() })),
    BufferGeometry: vi.fn().mockImplementation(() => ({
      dispose: vi.fn(),
      setAttribute: vi.fn(),
      setIndex: vi.fn(),
      computeBoundingBox: vi.fn(),
      computeBoundingSphere: vi.fn(),
    })),
    Float32BufferAttribute: vi.fn(),
    BoxGeometry: vi.fn().mockImplementation(() => ({ dispose: vi.fn() })),
    MeshStandardMaterial: vi.fn().mockImplementation(() => ({
      userData: {},
      dispose: vi.fn(),
    })),
    Color: vi.fn(),
    Group: vi.fn().mockImplementation(() => makeMockGroup()),
    Vector2: makeVec2,
    Vector3: makeVec3,
    Spherical: vi.fn().mockImplementation(sphereObj),
    Box3: vi.fn().mockImplementation(boxObj),
    MathUtils: {
      clamp: (value: number, min: number, max: number) => Math.min(Math.max(value, min), max),
      DEG2RAD: Math.PI / 180,
      degToRad: (deg: number) => (deg * Math.PI) / 180,
    },
    AxesHelper: vi.fn(),
    LineBasicMaterial: vi.fn().mockImplementation(() => ({
      dispose: vi.fn(),
    })),
    LineSegments: vi.fn().mockImplementation((geometry: unknown, material: unknown) => ({
      name: "",
      renderOrder: 0,
      geometry: (geometry as { dispose?: () => void } | undefined) ?? { dispose: vi.fn() },
      material: (material as { dispose?: () => void } | undefined) ?? { dispose: vi.fn() },
    })),
    Raycaster: vi.fn().mockImplementation(() => ({
      setFromCamera: vi.fn(),
      intersectObjects: vi.fn(() => mockRaycastHits),
    })),
  };
});

import type { SpatialScene, SpatialSceneNode } from "@atlas/shared";

function makeSceneNode(overrides: Partial<SpatialSceneNode> = {}): SpatialSceneNode {
  return {
    id: "node-1",
    name: "test-node",
    children: [],
    ...overrides,
  };
}

function makeScene(overrides: Partial<SpatialScene> = {}): SpatialScene {
  return {
    id: "scene-1",
    type: "spatial-scene",
    createdAt: "2025-06-30T12:00:00.000Z",
    mimeType: "application/json",
    dimensions: { width: 800, height: 600 },
    root: makeSceneNode({
      id: "root-1",
      name: "root",
      children: [
        makeSceneNode({ id: "ip-1", name: "image-plane" }),
        makeSceneNode({ id: "df-1", name: "depth-field" }),
      ],
    }),
    metadata: {
      meshBoundsMin: { x: -0.667, y: -0.5, z: -0.175 },
      meshBoundsMax: { x: 0.667, y: 0.5, z: 0.175 },
      meshNormals: [0, 0, 1],
    },
    ...overrides,
  };
}

describe("Viewer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetState();
    const winListeners: Record<string, ((...args: unknown[]) => void)[]> = {};
    vi.stubGlobal("window", {
      addEventListener: vi.fn((type: string, fn: (...args: unknown[]) => void) => {
        winListeners[type] ??= [];
        winListeners[type].push(fn);
      }),
      removeEventListener: vi.fn((type: string, fn: (...args: unknown[]) => void) => {
        if (winListeners[type]) {
          winListeners[type] = winListeners[type].filter((l) => l !== fn);
        }
      }),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
  });

  it("initializes successfully", async () => {
    const { Viewer } = await import("../viewer.js");
    const canvas = makeCanvas() as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });

    expect(() => {
      viewer.initialize();
    }).not.toThrow();
    viewer.dispose();
  });

  it("calls console.log for lifecycle events", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(noop);

    const { Viewer } = await import("../viewer.js");
    const canvas = makeCanvas() as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });

    viewer.initialize();
    expect(logSpy).toHaveBeenCalledWith("[Atlas Viewer] Renderer Initialized");
    expect(logSpy).toHaveBeenCalledWith("[Atlas Viewer] Lighting Configured");

    const scene = makeScene();
    viewer.loadScene(scene);
    expect(logSpy).toHaveBeenCalledWith("[Atlas Viewer] Scene Loaded");

    viewer.replaceScene(makeScene({ id: "scene-2" }));
    expect(logSpy).toHaveBeenCalledWith("[Atlas Viewer] Scene Updated");

    viewer.dispose();
    expect(logSpy).toHaveBeenCalledWith("[Atlas Viewer] Scene Disposed");

    logSpy.mockRestore();
  });

  it("getDiagnostics returns renderer settings and camera info after init", async () => {
    const { Viewer } = await import("../viewer.js");
    const canvas = makeCanvas() as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });

    expect(viewer.getDiagnostics()).toBeNull();

    viewer.initialize();
    const diag = viewer.getDiagnostics();
    expect(diag).not.toBeNull();
    expect(diag?.renderer.toneMapping).toBe("ACES Filmic");
    expect(diag?.renderer.outputColorSpace).toBe("sRGB");
    expect(diag?.lighting.ambientIntensity).toBeGreaterThan(0);
    expect(typeof diag?.shadowsEnabled).toBe("boolean");
    expect(diag?.camera).not.toBeNull();
    expect(diag?.camera?.fov).toBe(50);
    expect(typeof diag?.camera?.distance).toBe("number");
    expect(typeof diag?.camera?.isTransitioning).toBe("boolean");
    expect(diag?.performance).not.toBeNull();
    expect(typeof diag?.performance?.fps).toBe("number");
    expect(typeof diag?.performance?.renderLoopActive).toBe("boolean");

    viewer.dispose();
  });

  it("logs shadow support status on init", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(noop);

    const { Viewer } = await import("../viewer.js");
    const canvas = makeCanvas() as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });

    viewer.initialize();
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringMatching(/\[Atlas Viewer\] Shadow Support (Enabled|Disabled)/),
    );

    viewer.dispose();
    logSpy.mockRestore();
  });

  it("marks as disposed after dispose", async () => {
    const { Viewer } = await import("../viewer.js");
    const canvas = makeCanvas() as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });

    expect(viewer.isDisposed()).toBe(false);

    viewer.initialize();
    viewer.dispose();

    expect(viewer.isDisposed()).toBe(true);
  });

  it("initialize after dispose is a no-op", async () => {
    const { Viewer } = await import("../viewer.js");
    const canvas = makeCanvas() as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });

    viewer.initialize();
    viewer.dispose();
    expect(viewer.isDisposed()).toBe(true);

    viewer.initialize();
    expect(viewer.isDisposed()).toBe(true);
  });

  it("loadScene is a no-op after dispose", async () => {
    const { Viewer } = await import("../viewer.js");
    const canvas = makeCanvas() as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });

    viewer.initialize();
    viewer.dispose();

    const scene = makeScene();
    expect(() => {
      viewer.loadScene(scene);
    }).not.toThrow();
    expect(() => {
      viewer.replaceScene(scene);
    }).not.toThrow();
  });

  it("handles scene replacement with different scene ids", async () => {
    const { Viewer } = await import("../viewer.js");
    const canvas = makeCanvas() as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });

    viewer.initialize();

    const scene1 = makeScene({ id: "scene-1" });
    viewer.loadScene(scene1);

    const scene2 = makeScene({ id: "scene-2" });
    expect(() => {
      viewer.replaceScene(scene2);
    }).not.toThrow();

    viewer.dispose();
  });

  it("handles empty scene graph gracefully", async () => {
    const { Viewer } = await import("../viewer.js");
    const canvas = makeCanvas() as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });

    viewer.initialize();

    const emptyScene = makeScene({
      root: makeSceneNode({ id: "root", name: "root", children: [] }),
    });
    expect(() => {
      viewer.loadScene(emptyScene);
    }).not.toThrow();

    viewer.dispose();
  });

  it("exposes canvas getter", async () => {
    const { Viewer } = await import("../viewer.js");
    const canvas = {
      clientWidth: 400,
      clientHeight: 300,
      ...mkEventTarget(),
    } as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });
    expect(viewer.canvas).toBe(canvas);
  });

  it("initializes camera controls and logs Camera Initialized", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(noop);

    const { Viewer } = await import("../viewer.js");
    const canvas = {
      clientWidth: 800,
      clientHeight: 600,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });

    viewer.initialize();

    expect(logSpy).toHaveBeenCalledWith("[Atlas Viewer] Camera Initialized");

    viewer.dispose();
    logSpy.mockRestore();
  });

  it("logs orientation validation on scene load", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(noop);

    const { Viewer } = await import("../viewer.js");
    const canvas = makeCanvas() as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });

    viewer.initialize();
    logSpy.mockClear();

    viewer.loadScene(makeScene());
    expect(logSpy).toHaveBeenCalledWith(
      "[Atlas Viewer] Orientation Validation Result:",
      expect.any(String),
    );

    viewer.dispose();
    logSpy.mockRestore();
  });

  it("logs scene framing and transition events on scene load", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(noop);

    const { Viewer } = await import("../viewer.js");
    const canvas = makeCanvas() as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });

    viewer.initialize();
    logSpy.mockClear();

    viewer.loadScene(makeScene());
    expect(logSpy).toHaveBeenCalledWith("[Atlas Viewer] Scene Framed");
    expect(logSpy).toHaveBeenCalledWith("[Atlas Viewer] Orbit Target Updated");
    expect(logSpy).toHaveBeenCalledWith("[Atlas Viewer] Camera Transition Started");

    viewer.dispose();
    logSpy.mockRestore();
  });

  it("returns camera state after initialization", async () => {
    const { Viewer } = await import("../viewer.js");
    const canvas = {
      clientWidth: 800,
      clientHeight: 600,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });

    viewer.initialize();

    const state = viewer.getCameraState();
    expect(state).not.toBeNull();
    expect(state?.position.z).toBeGreaterThan(0);
    expect(state?.target.x).toBe(0);
    expect(state?.target.y).toBe(0);
    expect(state?.target.z).toBe(0);
    expect(state?.distance).toBeGreaterThan(0);
    expect(state?.fov).toBe(50);
    expect(typeof state?.isTransitioning).toBe("boolean");

    viewer.dispose();
  });

  it("returns navigation mode after initialization", async () => {
    const { Viewer } = await import("../viewer.js");
    const canvas = {
      clientWidth: 800,
      clientHeight: 600,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });

    viewer.initialize();

    const mode = viewer.getNavigationMode();
    expect(mode).toBe("idle");

    viewer.dispose();
  });

  it("resetCamera logs Camera Reset", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(noop);

    const { Viewer } = await import("../viewer.js");
    const canvas = {
      clientWidth: 800,
      clientHeight: 600,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });

    viewer.initialize();
    logSpy.mockClear();

    viewer.resetCamera();
    expect(logSpy).toHaveBeenCalledWith("[Atlas Viewer] Camera Reset");

    viewer.dispose();
    logSpy.mockRestore();
  });

  it("resetCamera after loadScene starts a transition", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(noop);

    const { Viewer } = await import("../viewer.js");
    const canvas = makeCanvas() as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });

    viewer.initialize();
    viewer.loadScene(makeScene());
    logSpy.mockClear();

    viewer.resetCamera();
    expect(logSpy).toHaveBeenCalledWith("[Atlas Viewer] Camera Transition Started");
    expect(logSpy).toHaveBeenCalledWith("[Atlas Viewer] Camera Reset");

    viewer.dispose();
    logSpy.mockRestore();
  });

  it("returns null camera state before initialization", async () => {
    const { Viewer } = await import("../viewer.js");
    const canvas = makeCanvas() as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });

    expect(viewer.getCameraState()).toBeNull();
    expect(viewer.getNavigationMode()).toBeNull();
  });

  it("returns null camera state after dispose", async () => {
    const { Viewer } = await import("../viewer.js");
    const canvas = {
      clientWidth: 800,
      clientHeight: 600,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });

    viewer.initialize();
    viewer.dispose();

    expect(viewer.getCameraState()).toBeNull();
    expect(viewer.getNavigationMode()).toBeNull();
  });

  it("cleanup removes event listeners on dispose", async () => {
    const { Viewer } = await import("../viewer.js");
    const removeSpy = vi.fn();
    const canvas = {
      clientWidth: 800,
      clientHeight: 600,
      addEventListener: vi.fn(),
      removeEventListener: removeSpy,
    } as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });

    viewer.initialize();
    viewer.dispose();

    expect(removeSpy).toHaveBeenCalled();
  });

  it("hides image-plane by default", async () => {
    const { Viewer } = await import("../viewer.js");
    const { Group } = await import("three");
    const canvas = makeCanvas() as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });

    viewer.initialize();
    viewer.loadScene(makeScene());

    interface MockGroupValue {
      name: string;
      children: { name: string }[];
    }
    interface MockGroup {
      mock: { results: { value: MockGroupValue }[] };
    }
    const groupCalls = (Group as unknown as MockGroup).mock.results;
    const sceneRoot = groupCalls.find((r) => r.value.name === "root");
    const childNames = sceneRoot?.value.children.map((c) => c.name) ?? [];

    expect(childNames).not.toContain("image-plane");
    expect(childNames).toContain("depth-field");

    viewer.dispose();
  });

  it("shows image-plane when showImagePlane is true", async () => {
    const { Viewer } = await import("../viewer.js");
    const { Group } = await import("three");
    const canvas = makeCanvas() as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas, showImagePlane: true });

    viewer.initialize();
    viewer.loadScene(makeScene());

    interface MockGroupValue {
      name: string;
      children: { name: string }[];
    }
    interface MockGroup {
      mock: { results: { value: MockGroupValue }[] };
    }
    const groupCalls = (Group as unknown as MockGroup).mock.results;
    const sceneRoot = groupCalls.find((r) => r.value.name === "root");
    const childNames = sceneRoot?.value.children.map((c) => c.name) ?? [];

    expect(childNames).toContain("image-plane");
    expect(childNames).toContain("depth-field");

    viewer.dispose();
  });

  it("diagnostics camera is null after dispose", async () => {
    const { Viewer } = await import("../viewer.js");
    const canvas = makeCanvas() as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });

    viewer.initialize();
    viewer.dispose();

    expect(viewer.getDiagnostics()).toBeNull();
  });

  it("reuses geometry cache when reloading scene with same mesh data", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(noop);

    const { Viewer } = await import("../viewer.js");
    const canvas = makeCanvas() as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });
    viewer.initialize();

    const meshPositions = [0, 0, 0, 1, 0, 0, 0, 1, 0];
    const meshNormals = [0, 0, 1, 0, 0, 1, 0, 0, 1];
    const meshIndices = [0, 1, 2];
    const baseMeta = {
      meshPositions,
      meshNormals,
      meshIndices,
      meshBoundsMin: { x: 0, y: 0 },
      meshBoundsMax: { x: 1, y: 1 },
    };

    viewer.loadScene(makeScene({ id: "scene-a", metadata: baseMeta }));
    logSpy.mockClear();

    viewer.replaceScene(makeScene({ id: "scene-b", metadata: baseMeta }));
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringMatching(/\[Atlas Viewer\] Geometry cache hit:/),
    );

    viewer.dispose();
    logSpy.mockRestore();
  });

  it("builds Three.js scene graph with semantic hierarchy and attaches userData without fallback BoxGeometry", async () => {
    const { Viewer } = await import("../viewer.js");
    const { BoxGeometry } = await import("three");
    const canvas = makeCanvas() as unknown as HTMLCanvasElement;
    const viewer = new Viewer({ canvas });
    viewer.initialize();

    (BoxGeometry as unknown as ReturnType<typeof vi.fn>).mockClear();

    const semanticScene = makeScene({
      root: makeSceneNode({
        id: "root-1",
        name: "root",
        kind: "root",
        children: [
          makeSceneNode({ id: "ip-1", name: "image-plane", kind: "mesh" }),
          makeSceneNode({ id: "df-1", name: "depth-field", kind: "mesh" }),
          makeSceneNode({
            id: "cat-structure",
            name: "structure",
            kind: "category",
            category: "structure",
            children: [
              makeSceneNode({
                id: "obj-building",
                name: "building",
                kind: "object",
                category: "structure",
                objectId: "analysis-001:object:0:0",
                label: "building",
                children: [],
              }),
            ],
          }),
        ],
      }),
    });

    viewer.loadScene(semanticScene);

    // BoxGeometry should NOT be called for semantic nodes (category or object)
    expect(BoxGeometry).not.toHaveBeenCalled();

    viewer.dispose();
  });

  describe("Interactive Object Selection & Spatial Picking", () => {
    it("createBoundingBoxLineGeometry constructs 12-edge wireframe geometry", async () => {
      const { createBoundingBoxLineGeometry } = await import("../viewer.js");
      const { Float32BufferAttribute } = await import("three");
      (Float32BufferAttribute as unknown as ReturnType<typeof vi.fn>).mockClear();

      const geo = createBoundingBoxLineGeometry(-0.5, -0.5, -0.2, 0.5, 0.5, 0.2);
      expect(geo).toBeDefined();
      expect(Float32BufferAttribute).toHaveBeenCalledWith(expect.any(Float32Array), 3);
      const passedArray = (Float32BufferAttribute as unknown as ReturnType<typeof vi.fn>).mock
        .calls[0]?.[0] as Float32Array;
      expect(passedArray.length).toBe(72); // 12 edges * 2 vertices * 3 coords = 72
    });

    it("findSceneObjectAtNormalizedPoint resolves scene object and handles overlapping bounds by coverage", async () => {
      const { findSceneObjectAtNormalizedPoint } = await import("../viewer.js");

      const scene = makeScene({
        root: makeSceneNode({
          id: "root-1",
          name: "root",
          kind: "root",
          children: [
            makeSceneNode({
              id: "cat-furniture",
              kind: "category",
              children: [
                makeSceneNode({
                  id: "obj-sofa",
                  kind: "object",
                  objectId: "analysis:sofa:1",
                  bounds: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 }, // Large area: 0.64, coverage 0.64
                  centroid: { x: 0.5, y: 0.5 },
                  coverage: 0.64,
                }),
                makeSceneNode({
                  id: "obj-cushion",
                  kind: "object",
                  objectId: "analysis:cushion:2",
                  bounds: { x: 0.3, y: 0.3, width: 0.2, height: 0.2 }, // Smaller area: 0.04, coverage 0.04
                  centroid: { x: 0.4, y: 0.4 },
                  coverage: 0.04,
                }),
              ],
            }),
          ],
        }),
      });

      // Point at (0.35, 0.35) is inside BOTH sofa and cushion -> should pick cushion (smaller coverage)
      const hitBoth = findSceneObjectAtNormalizedPoint(scene, 0.35, 0.35);
      expect(hitBoth?.objectId).toBe("analysis:cushion:2");

      // Point at (0.15, 0.15) is ONLY inside sofa
      const hitSofa = findSceneObjectAtNormalizedPoint(scene, 0.15, 0.15);
      expect(hitSofa?.objectId).toBe("analysis:sofa:1");

      // Point at (0.95, 0.95) is outside all objects
      const hitNone = findSceneObjectAtNormalizedPoint(scene, 0.95, 0.95);
      expect(hitNone).toBeNull();
    });

    it("findSceneObjectById finds object node by objectId or node id", async () => {
      const { findSceneObjectById } = await import("../viewer.js");

      const scene = makeScene({
        root: makeSceneNode({
          id: "root-1",
          name: "root",
          kind: "root",
          children: [
            makeSceneNode({
              id: "node-pillow",
              kind: "object",
              objectId: "obj-pillow-123",
            }),
          ],
        }),
      });

      expect(findSceneObjectById(scene, "obj-pillow-123")?.id).toBe("node-pillow");
      expect(findSceneObjectById(scene, "node-pillow")?.id).toBe("node-pillow");
      expect(findSceneObjectById(scene, "unknown-id")).toBeNull();
    });

    it("supports selectObject, selection listeners, diagnostics, and visual highlight lifecycle", async () => {
      const { Viewer } = await import("../viewer.js");
      const { LineSegments } = await import("three");
      (LineSegments as unknown as ReturnType<typeof vi.fn>).mockClear();

      const canvas = makeCanvas() as unknown as HTMLCanvasElement;
      const viewer = new Viewer({ canvas });
      viewer.initialize();

      const semanticScene = makeScene({
        dimensions: { width: 800, height: 600 },
        root: makeSceneNode({
          id: "root-1",
          name: "root",
          kind: "root",
          children: [
            makeSceneNode({
              id: "cat-props",
              kind: "category",
              children: [
                makeSceneNode({
                  id: "obj-chair",
                  kind: "object",
                  objectId: "analysis:chair:1",
                  bounds: { x: 0.2, y: 0.3, width: 0.4, height: 0.5 },
                  centroid: { x: 0.4, y: 0.55 },
                  depth: { min: 0.1, max: 0.6, mean: 0.35 },
                }),
              ],
            }),
          ],
        }),
      });

      viewer.loadScene(semanticScene);

      const listenerEvents: (string | null)[] = [];
      const unsubscribe = viewer.addObjectSelectionListener((id) => {
        listenerEvents.push(id);
      });

      expect(viewer.getSelectedObjectId()).toBeNull();
      expect(viewer.getSelectedObject()).toBeNull();
      expect(viewer.getDiagnostics()?.selectedObjectId).toBeNull();

      // Select chair
      viewer.selectObject("analysis:chair:1");
      expect(viewer.getSelectedObjectId()).toBe("analysis:chair:1");
      expect(viewer.getSelectedObject()?.id).toBe("obj-chair");
      expect(viewer.getDiagnostics()?.selectedObjectId).toBe("analysis:chair:1");
      expect(listenerEvents).toEqual(["analysis:chair:1"]);
      expect(LineSegments).toHaveBeenCalled();

      // Deselect chair
      viewer.selectObject(null);
      expect(viewer.getSelectedObjectId()).toBeNull();
      expect(viewer.getSelectedObject()).toBeNull();
      expect(viewer.getDiagnostics()?.selectedObjectId).toBeNull();
      expect(listenerEvents).toEqual(["analysis:chair:1", null]);

      // Unsubscribe
      unsubscribe();
      viewer.selectObject("analysis:chair:1");
      expect(listenerEvents.length).toBe(2); // no new events delivered

      viewer.dispose();
    });

    it("raycast picks object at pointer and updates selection on click", async () => {
      const { Viewer } = await import("../viewer.js");

      const canvas = makeCanvas() as unknown as HTMLCanvasElement;
      const viewer = new Viewer({ canvas });
      viewer.initialize();

      const semanticScene = makeScene({
        dimensions: { width: 800, height: 600 },
        root: makeSceneNode({
          id: "root-1",
          name: "root",
          kind: "root",
          children: [
            makeSceneNode({
              id: "df-1",
              name: "depth-field",
              kind: "mesh",
            }),
            makeSceneNode({
              id: "cat-decor",
              kind: "category",
              children: [
                makeSceneNode({
                  id: "obj-painting",
                  kind: "object",
                  objectId: "analysis:painting:1",
                  bounds: { x: 0.2, y: 0.2, width: 0.3, height: 0.3 }, // [0.2..0.5] x [0.2..0.5]
                  centroid: { x: 0.35, y: 0.35 },
                  coverage: 0.09,
                }),
              ],
            }),
          ],
        }),
      });

      viewer.loadScene(semanticScene);

      // Simulate a raycast hit on the mesh at UV (0.3, 0.7) -> image coords (0.3, 0.3), inside painting
      const mockMeshObj = {
        name: "depth-field",
        isMesh: true,
      };
      mockRaycastHits = [
        {
          object: mockMeshObj,
          point: { x: 0, y: 0, z: 0 },
          uv: { x: 0.3, y: 0.7 }, // UV v=0.7 -> imgY = 1 - 0.7 = 0.3
        },
      ];

      const picked = viewer.pickObjectAtNdc(0, 0);
      expect(picked?.objectId).toBe("analysis:painting:1");

      // Simulate click event on canvas (pointerdown -> pointerup at same spot)
      const listeners = (
        canvas as unknown as { _listeners: Record<string, ((e: unknown) => void)[]> }
      )._listeners;
      const pointerDown = listeners["pointerdown"]?.[0];
      const pointerUp = listeners["pointerup"]?.[0];

      expect(pointerDown).toBeDefined();
      expect(pointerUp).toBeDefined();

      // Click: delta < 5px
      pointerDown?.({ button: 0, clientX: 400, clientY: 300 });
      pointerUp?.({ button: 0, clientX: 401, clientY: 301 });
      expect(viewer.getSelectedObjectId()).toBe("analysis:painting:1");

      // Drag: delta >= 5px should NOT trigger selection
      pointerDown?.({ button: 0, clientX: 100, clientY: 100 });
      pointerUp?.({ button: 0, clientX: 200, clientY: 200 });
      expect(viewer.getSelectedObjectId()).toBe("analysis:painting:1"); // unchanged

      mockRaycastHits = [];
      viewer.dispose();
    });

    it("focusObject selects object and frames camera onto its 3D bounds", async () => {
      const { Viewer } = await import("../viewer.js");

      const canvas = makeCanvas() as unknown as HTMLCanvasElement;
      const viewer = new Viewer({ canvas });
      viewer.initialize();

      expect(viewer.focusObject("analysis:chair:1")).toBe(false);

      const semanticScene = makeScene({
        dimensions: { width: 800, height: 600 },
        root: makeSceneNode({
          id: "root-1",
          name: "root",
          kind: "root",
          children: [
            makeSceneNode({
              id: "cat-structure",
              kind: "category",
              children: [
                makeSceneNode({
                  id: "obj-chair",
                  kind: "object",
                  objectId: "analysis:chair:1",
                  label: "chair",
                  category: "structure",
                  bounds: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 },
                  centroid: { x: 0.5, y: 0.5 },
                  depth: { min: 0.2, max: 0.4, mean: 0.3 },
                  confidence: 0.9,
                  coverage: 0.25,
                  regionIds: ["r1"],
                }),
              ],
            }),
          ],
        }),
      });

      viewer.loadScene(semanticScene);
      expect(viewer.focusObject("non-existent")).toBe(false);

      const focused = viewer.focusObject("analysis:chair:1");
      expect(focused).toBe(true);
      expect(viewer.getSelectedObjectId()).toBe("analysis:chair:1");

      const camState = viewer.getCameraState();
      expect(camState?.isTransitioning).toBe(true);

      viewer.dispose();
    });

    it("measures 3D distance between two surface clicks in measurementMode and clears cleanly", async () => {
      const { Viewer } = await import("../viewer.js");

      const canvas = makeCanvas() as unknown as HTMLCanvasElement;
      const viewer = new Viewer({ canvas });
      viewer.initialize();

      await expect(viewer.exportToGLB()).rejects.toThrow("No active scene to export.");

      viewer.loadScene(makeScene());

      const events: (number | null)[] = [];
      const unsubscribe = viewer.addMeasurementListener((res) => {
        events.push(res ? res.distance3D : null);
      });

      expect(viewer.isMeasurementMode()).toBe(false);
      viewer.setMeasurementMode(true);
      expect(viewer.isMeasurementMode()).toBe(true);

      const listeners = (
        canvas as unknown as { _listeners: Record<string, ((e: unknown) => void)[]> }
      )._listeners;
      const pointerDown = listeners["pointerdown"]?.[0];
      const pointerUp = listeners["pointerup"]?.[0];

      const mockMeshObj = { name: "depth-field", isMesh: true };

      // First click at (0, 0, 0)
      mockRaycastHits = [
        { object: mockMeshObj, point: { x: 0, y: 0, z: 0 }, uv: { x: 0.5, y: 0.5 } },
      ];
      pointerDown?.({ button: 0, clientX: 200, clientY: 200 });
      pointerUp?.({ button: 0, clientX: 200, clientY: 200 });
      expect(viewer.getMeasurement()).toBeNull();

      // Second click at (3, 4, 0) -> distance3D = 5
      mockRaycastHits = [
        { object: mockMeshObj, point: { x: 3, y: 4, z: 0 }, uv: { x: 0.6, y: 0.6 } },
      ];
      pointerDown?.({ button: 0, clientX: 250, clientY: 250 });
      pointerUp?.({ button: 0, clientX: 250, clientY: 250 });

      const result = viewer.getMeasurement();
      expect(result).not.toBeNull();
      expect(result?.distance3D).toBeCloseTo(5);
      expect(result?.deltaZ).toBeCloseTo(0);
      expect(events).toEqual([null, 5]);

      viewer.clearMeasurement();
      expect(viewer.getMeasurement()).toBeNull();
      expect(events).toEqual([null, 5, null]);

      unsubscribe();
      mockRaycastHits = [];
      viewer.dispose();
    });
  });

  describe("3D Controls, Depth Extrusion & View Modes", () => {
    it("supports setting view modes: textured, wireframe, and normals", async () => {
      const { Viewer } = await import("../viewer.js");
      const canvas = makeCanvas() as unknown as HTMLCanvasElement;
      const viewer = new Viewer({ canvas });
      viewer.initialize();

      expect(viewer.getViewMode()).toBe("textured");

      viewer.setViewMode("wireframe");
      expect(viewer.getViewMode()).toBe("wireframe");

      viewer.setViewMode("normals");
      expect(viewer.getViewMode()).toBe("normals");

      viewer.setViewMode("textured");
      expect(viewer.getViewMode()).toBe("textured");

      viewer.dispose();
    });

    it("supports dynamic depth scaling on scene group", async () => {
      const { Viewer } = await import("../viewer.js");
      const canvas = makeCanvas() as unknown as HTMLCanvasElement;
      const viewer = new Viewer({ canvas });
      viewer.initialize();

      expect(viewer.getDepthScale()).toBe(1.0);

      viewer.setDepthScale(2.5);
      expect(viewer.getDepthScale()).toBe(2.5);

      // Clamps to min/max range [0.1, 5.0]
      viewer.setDepthScale(0.01);
      expect(viewer.getDepthScale()).toBe(0.1);

      viewer.setDepthScale(10.0);
      expect(viewer.getDepthScale()).toBe(5.0);

      viewer.dispose();
    });

    it("supports camera presets and auto-rotate controls", async () => {
      const { Viewer } = await import("../viewer.js");
      const canvas = makeCanvas() as unknown as HTMLCanvasElement;
      const viewer = new Viewer({ canvas });
      viewer.initialize();

      expect(viewer.isAutoRotating()).toBe(false);
      viewer.setAutoRotate(true, 0.5);
      expect(viewer.isAutoRotating()).toBe(true);

      viewer.setAutoRotate(false);
      expect(viewer.isAutoRotating()).toBe(false);

      expect(() => {
        viewer.setCameraPreset("isometric");
        viewer.setCameraPreset("side");
        viewer.setCameraPreset("front");
        viewer.setCameraPreset("top");
      }).not.toThrow();

      viewer.dispose();
    });
  });
});
