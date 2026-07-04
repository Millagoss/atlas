import { describe, it, expect } from "vitest";
import { sandboxReducer, initialState, type SandboxState, type LogEntry } from "./stores/sandbox";
import { createSemanticAsset, type SemanticAsset } from "@atlas/shared";
import type { PerformanceDiagnostics } from "@atlas/viewer-engine";

function log(message: string, level: LogEntry["level"] = "info"): LogEntry {
  return { timestamp: "2025-06-29T12:00:00.000Z", level, message };
}

function makeSemanticAsset(): SemanticAsset {
  const width = 4;
  const height = 4;
  const classMap = new Uint8Array(width * height);
  classMap.fill(1);
  return createSemanticAsset({
    mimeType: "application/octet-stream",
    dimensions: { width, height },
    sourceImageId: "img-1",
    model: "mock",
    classes: ["building", "sky", "ground", "vegetation"],
    masks: {
      classMap,
      regions: [
        { classIndex: 1, label: "sky", pixelCount: width * height, coverage: 1, confidence: 0.9 },
      ],
      regionCount: 1,
    },
    confidence: 0.9,
    processingTime: 12,
    metadata: { provider: "mock" },
  });
}

const mockPerformance: PerformanceDiagnostics = {
  fps: 60,
  frameTimeMs: 16.7,
  gpuMemoryMb: null,
  geometryCount: 1,
  textureCount: 1,
  activeMeshes: 1,
  cachedGeometries: 0,
  cachedTextures: 0,
  geometryCacheHits: 0,
  geometryCacheMisses: 0,
  textureCacheHits: 0,
  textureCacheMisses: 0,
  renderLoopActive: false,
};

describe("sandbox state store", () => {
  it("initial state has null/empty defaults", () => {
    expect(initialState.originalImage).toBeNull();
    expect(initialState.processedImage).toBeNull();
    expect(initialState.depthMap).toBeNull();
    expect(initialState.depthAsset).toBeNull();
    expect(initialState.semanticAsset).toBeNull();
    expect(initialState.spatialScene).toBeNull();
    expect(initialState.runtimeScene).toBeNull();
    expect(initialState.logs).toEqual([]);
    expect(initialState.currentAsset).toBeNull();
    expect(initialState.assetId).toBeNull();
    expect(initialState.registryCount).toBe(0);
    expect(initialState.pipelineStatus).toBe("idle");
    expect(initialState.pipelineError).toBeNull();
    expect(initialState.ingestionError).toBeNull();
    expect(initialState.isProcessing).toBe(false);
    expect(initialState.cameraState).toBeNull();
    expect(initialState.navigationMode).toBeNull();
    expect(initialState.viewerDiagnostics).toBeNull();
  });

  it("SET_ORIGINAL_IMAGE updates originalImage", () => {
    const next = sandboxReducer(initialState, {
      type: "SET_ORIGINAL_IMAGE",
      payload: "blob:test.png",
    });
    expect(next.originalImage).toBe("blob:test.png");
  });

  it("SET_SEMANTIC_ASSET updates semanticAsset", () => {
    const semantic = makeSemanticAsset();
    const next = sandboxReducer(initialState, {
      type: "SET_SEMANTIC_ASSET",
      payload: semantic,
    });
    expect(next.semanticAsset).toBe(semantic);
  });

  it("SET_SEMANTIC_ASSET accepts null", () => {
    const withAsset = sandboxReducer(initialState, {
      type: "SET_SEMANTIC_ASSET",
      payload: makeSemanticAsset(),
    });
    const next = sandboxReducer(withAsset, { type: "SET_SEMANTIC_ASSET", payload: null });
    expect(next.semanticAsset).toBeNull();
  });

  it("APPEND_LOG adds structured entries in order", () => {
    let state = sandboxReducer(initialState, {
      type: "APPEND_LOG",
      payload: log("pipeline started"),
    });
    state = sandboxReducer(state, {
      type: "APPEND_LOG",
      payload: log("depth computed"),
    });
    expect(state.logs).toEqual([log("pipeline started"), log("depth computed")]);
  });

  it("CLEAR_LOGS removes all log entries", () => {
    const withLogs: SandboxState = {
      ...initialState,
      logs: [log("msg 1"), log("msg 2")],
    };
    const next = sandboxReducer(withLogs, { type: "CLEAR_LOGS" });
    expect(next.logs).toEqual([]);
  });

  it("SET_REGISTRY_COUNT updates the registry count", () => {
    const next = sandboxReducer(initialState, { type: "SET_REGISTRY_COUNT", payload: 3 });
    expect(next.registryCount).toBe(3);
  });

  it("SET_PIPELINE_STATUS updates the pipeline status", () => {
    const next = sandboxReducer(initialState, { type: "SET_PIPELINE_STATUS", payload: "running" });
    expect(next.pipelineStatus).toBe("running");
  });

  it("SET_INGESTION_ERROR updates the ingestion error", () => {
    const next = sandboxReducer(initialState, {
      type: "SET_INGESTION_ERROR",
      payload: "Unsupported file type",
    });
    expect(next.ingestionError).toBe("Unsupported file type");
  });

  it("RESET returns state to initial values", () => {
    const dirty: SandboxState = {
      ...initialState,
      originalImage: "img.png",
      logs: [log("entry")],
      currentAsset: null,
      assetId: "abc",
      registryCount: 1,
      pipelineStatus: "completed",
    };
    const next = sandboxReducer(dirty, { type: "RESET" });
    expect(next).toEqual(initialState);
  });

  it("SET_CAMERA_STATE updates camera state", () => {
    const state = {
      position: { x: 1.5, y: 2.5, z: 3.5 },
      target: { x: 0, y: 0, z: 0 },
      distance: 5.0,
      fov: 50,
      boundingRadius: 1.05,
      boundingBox: { width: 1.78, height: 1.0, depth: 0.35 },
      isTransitioning: false,
    };
    const next = sandboxReducer(initialState, { type: "SET_CAMERA_STATE", payload: state });
    expect(next.cameraState).toEqual(state);
  });

  it("SET_CAMERA_STATE accepts null", () => {
    const withState = sandboxReducer(initialState, {
      type: "SET_CAMERA_STATE",
      payload: {
        position: { x: 1, y: 1, z: 1 },
        target: { x: 0, y: 0, z: 0 },
        distance: 3,
        fov: 50,
        boundingRadius: null,
        boundingBox: null,
        isTransitioning: false,
      },
    });
    const next = sandboxReducer(withState, { type: "SET_CAMERA_STATE", payload: null });
    expect(next.cameraState).toBeNull();
  });

  it("SET_NAVIGATION_MODE updates navigation mode", () => {
    const next = sandboxReducer(initialState, { type: "SET_NAVIGATION_MODE", payload: "orbiting" });
    expect(next.navigationMode).toBe("orbiting");
  });

  it("SET_NAVIGATION_MODE accepts null", () => {
    const withMode = sandboxReducer(initialState, {
      type: "SET_NAVIGATION_MODE",
      payload: "orbiting",
    });
    const next = sandboxReducer(withMode, { type: "SET_NAVIGATION_MODE", payload: null });
    expect(next.navigationMode).toBeNull();
  });

  it("SET_VIEWER_DIAGNOSTICS updates renderer diagnostics", () => {
    const diagnostics = {
      renderer: {
        physicallyCorrectLighting: true,
        toneMapping: "ACES Filmic",
        toneMappingExposure: 1.0,
        outputColorSpace: "sRGB",
        pixelRatio: 2,
        powerPreference: "high-performance",
        antialias: true,
      },
      lighting: {
        ambientColor: 0xf5f5f0,
        ambientIntensity: 0.45,
        directionalColor: 0xfff8f0,
        directionalIntensity: 0.85,
        directionalPosition: { x: 3, y: 8, z: 5 },
      },
      shadowsEnabled: true,
      camera: null,
      performance: mockPerformance,
    };
    const next = sandboxReducer(initialState, {
      type: "SET_VIEWER_DIAGNOSTICS",
      payload: diagnostics,
    });
    expect(next.viewerDiagnostics).toEqual(diagnostics);
  });

  it("SET_VIEWER_DIAGNOSTICS accepts null", () => {
    const withDiag = sandboxReducer(initialState, {
      type: "SET_VIEWER_DIAGNOSTICS",
      payload: {
        renderer: {
          physicallyCorrectLighting: true,
          toneMapping: "ACES Filmic",
          toneMappingExposure: 1,
          outputColorSpace: "sRGB",
          pixelRatio: 1,
          powerPreference: "high-performance",
          antialias: true,
        },
        lighting: {
          ambientColor: 0xffffff,
          ambientIntensity: 0.5,
          directionalColor: 0xffffff,
          directionalIntensity: 0.8,
          directionalPosition: { x: 1, y: 2, z: 3 },
        },
        shadowsEnabled: false,
        camera: null,
        performance: mockPerformance,
      },
    });
    const next = sandboxReducer(withDiag, { type: "SET_VIEWER_DIAGNOSTICS", payload: null });
    expect(next.viewerDiagnostics).toBeNull();
  });

  it("unknown action returns state unchanged", () => {
    const next = sandboxReducer(initialState, { type: "UNKNOWN" } as never);
    expect(next).toBe(initialState);
  });
});
