import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createSpatialScene } from "@atlas/shared";
import { validateSceneOrientation } from "../orientation.js";

const mockAddSplatScene = vi.fn().mockResolvedValue(undefined);
const mockDispose = vi.fn().mockResolvedValue(undefined);
let lastCtorOptions: unknown = null;

vi.mock("@mkkellogg/gaussian-splats-3d", async () => {
  const { Box3, Group, Vector3 } = await import("three");
  const mockComputeBoundingBox = vi.fn(
    () => new Box3(new Vector3(-1.2, -0.7, -1.0), new Vector3(1.2, 0.9, 1.0)),
  );

  class MockDropInViewer extends Group {
    readonly viewer = { sortRunning: false, dispose: mockDispose };
    splatMesh = {
      getSplatCount: () => 512,
      computeBoundingBox: mockComputeBoundingBox,
    };
    constructor(options: unknown) {
      super();
      lastCtorOptions = options;
    }
    addSplatScene = mockAddSplatScene;
    dispose = mockDispose;
  }

  return {
    DropInViewer: MockDropInViewer,
    SceneFormat: { Splat: 0, KSplat: 1, Ply: 2, Spz: 3 },
    SceneRevealMode: { Default: 0, Gradual: 1, Instant: 2 },
  };
});

describe("Gaussian Splat loader and orientation helpers", () => {
  const originalCreateObjectURL = URL.createObjectURL.bind(URL);
  const originalRevokeObjectURL = URL.revokeObjectURL.bind(URL);
  const mockCreateObjectURL = vi.fn(() => "blob:mock-splat-url");
  const mockRevokeObjectURL = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    lastCtorOptions = null;
    URL.createObjectURL = mockCreateObjectURL;
    URL.revokeObjectURL = mockRevokeObjectURL;
  });

  afterEach(() => {
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it("extractSplatSource detects splatBytes or splatUrl", async () => {
    const { extractSplatSource } = await import("../splat.js");
    expect(extractSplatSource({})).toBeNull();
    expect(extractSplatSource({ splatUrl: "blob:room-splat" })).toEqual({
      splatBytes: null,
      splatUrl: "blob:room-splat",
    });

    const bytes = new Uint8Array(64);
    expect(extractSplatSource({ splatBytes: bytes })).toEqual({
      splatBytes: bytes,
      splatUrl: null,
    });
  });

  it("loadSplatModel instantiates DropInViewer without SharedArrayBuffer and computes bounds", async () => {
    const { loadSplatModel } = await import("../splat.js");
    const bytes = new Uint8Array(64);
    const handle = await loadSplatModel({ splatBytes: bytes });

    expect(lastCtorOptions).toEqual({
      sharedMemoryForWorkers: false,
      gpuAcceleratedSort: false,
      showLoadingUI: false,
      sceneRevealMode: 2,
    });
    expect(mockAddSplatScene).toHaveBeenCalledWith("blob:mock-splat-url", {
      format: 0,
      showLoadingUI: false,
      splatAlphaRemovalThreshold: 1,
    });
    expect(mockRevokeObjectURL).toHaveBeenCalledWith("blob:mock-splat-url");
    expect(handle.bounds).toEqual({
      min: { x: -1.2, y: -0.7, z: -1.0 },
      max: { x: 1.2, y: 0.9, z: 1.0 },
    });
    expect(handle.isSortRunning()).toBe(false);

    await handle.dispose();
    expect(mockDispose).toHaveBeenCalledTimes(1);
  });

  it("validateSceneOrientation passes for reconstructed splat scenes", () => {
    const scene = createSpatialScene({
      mimeType: "application/json",
      dimensions: { width: 720, height: 1280 },
      root: { id: "root", name: "root", kind: "root", children: [] },
      metadata: {
        splatUrl: "blob:room-splat",
        meshBoundsMin: { x: -1.2, y: -0.7, z: -1.0 },
        meshBoundsMax: { x: 1.2, y: 0.9, z: 1.0 },
      },
    });

    const result = validateSceneOrientation(scene);
    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([]);
  });
});
