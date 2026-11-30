import { describe, it, expect } from "vitest";
import { sandboxReducer, initialState, type SandboxState, type LogEntry } from "./stores/sandbox";
import {
  createSceneAnalysisAsset,
  createSceneObjectCollectionAsset,
  createSemanticAsset,
  createSpatialScene,
  type SceneAnalysisAsset,
  type SceneObjectCollectionAsset,
  type SemanticAsset,
} from "@atlas/shared";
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

function makeSceneAnalysisAsset(
  regions: SceneAnalysisAsset["regions"] = [
    {
      id: "sem-1:region:1:0",
      classIndex: 1,
      label: "sky",
      componentIndex: 0,
      pixelCount: 16,
      coverage: 1,
      confidence: 0.9,
      bounds: { x: 0, y: 0, width: 1, height: 1 },
      centroid: { x: 0.5, y: 0.5 },
      depth: { min: 0.2, max: 0.8, mean: 0.5 },
    },
  ],
): SceneAnalysisAsset {
  return createSceneAnalysisAsset({
    mimeType: "application/json",
    dimensions: { width: 4, height: 4 },
    sourceImageId: "img-1",
    sourceDepthId: "depth-1",
    sourceSemanticId: "sem-1",
    regions,
    processingTime: 6,
  });
}

function makeSceneObjectsAsset(
  objects: SceneObjectCollectionAsset["objects"] = [
    {
      id: "analysis-1:object:1:0",
      category: "sky",
      label: "sky",
      regionIds: ["sem-1:region:1:0"],
      confidence: 0.9,
      coverage: 1,
      bounds: { x: 0, y: 0, width: 1, height: 1 },
      centroid: { x: 0.5, y: 0.5 },
      depth: { min: 0.2, max: 0.8, mean: 0.5 },
    },
  ],
): SceneObjectCollectionAsset {
  return createSceneObjectCollectionAsset({
    mimeType: "application/json",
    dimensions: { width: 4, height: 4 },
    sourceImageId: "img-1",
    sourceDepthId: "depth-1",
    sourceSemanticId: "sem-1",
    sourceAnalysisId: "analysis-1",
    objects,
    processingTime: 4,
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
    expect(initialState.sceneAnalysisAsset).toBeNull();
    expect(initialState.sceneObjectsAsset).toBeNull();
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

  it("SET_SCENE_ANALYSIS_ASSET updates sceneAnalysisAsset", () => {
    const analysis = makeSceneAnalysisAsset();
    const next = sandboxReducer(initialState, {
      type: "SET_SCENE_ANALYSIS_ASSET",
      payload: analysis,
    });
    expect(next.sceneAnalysisAsset).toBe(analysis);
    expect(next.sceneAnalysisAsset?.regionCount).toBe(1);
  });

  it("SET_SCENE_ANALYSIS_ASSET accepts null (failure/reset)", () => {
    const withAsset = sandboxReducer(initialState, {
      type: "SET_SCENE_ANALYSIS_ASSET",
      payload: makeSceneAnalysisAsset(),
    });
    const next = sandboxReducer(withAsset, { type: "SET_SCENE_ANALYSIS_ASSET", payload: null });
    expect(next.sceneAnalysisAsset).toBeNull();
  });

  it("SET_SCENE_ANALYSIS_ASSET supports empty-region analysis", () => {
    const analysis = makeSceneAnalysisAsset([]);
    const next = sandboxReducer(initialState, {
      type: "SET_SCENE_ANALYSIS_ASSET",
      payload: analysis,
    });
    expect(next.sceneAnalysisAsset?.regionCount).toBe(0);
    expect(next.sceneAnalysisAsset?.regions).toEqual([]);
  });

  it("SET_SCENE_ANALYSIS_ASSET supports populated multi-region analysis", () => {
    const analysis = makeSceneAnalysisAsset([
      {
        id: "sem-1:region:0:0",
        classIndex: 0,
        label: "building",
        componentIndex: 0,
        pixelCount: 4,
        coverage: 0.25,
        confidence: 0.8,
        bounds: { x: 0, y: 0, width: 0.5, height: 0.5 },
        centroid: { x: 0.25, y: 0.25 },
        depth: { min: 0.1, max: 0.3, mean: 0.2 },
      },
      {
        id: "sem-1:region:1:0",
        classIndex: 1,
        label: "sky",
        componentIndex: 0,
        pixelCount: 12,
        coverage: 0.75,
        confidence: 0.9,
        bounds: { x: 0.5, y: 0, width: 0.5, height: 1 },
        centroid: { x: 0.75, y: 0.5 },
        depth: { min: 0.5, max: 0.9, mean: 0.7 },
      },
    ]);
    const next = sandboxReducer(initialState, {
      type: "SET_SCENE_ANALYSIS_ASSET",
      payload: analysis,
    });
    expect(next.sceneAnalysisAsset?.regionCount).toBe(2);
    expect(next.sceneAnalysisAsset?.regions[1]?.label).toBe("sky");
  });

  it("SET_SCENE_OBJECTS_ASSET updates sceneObjectsAsset", () => {
    const collection = makeSceneObjectsAsset();
    const next = sandboxReducer(initialState, {
      type: "SET_SCENE_OBJECTS_ASSET",
      payload: collection,
    });
    expect(next.sceneObjectsAsset).toBe(collection);
    expect(next.sceneObjectsAsset?.objectCount).toBe(1);
  });

  it("SET_SCENE_OBJECTS_ASSET accepts null (failure/reset)", () => {
    const withAsset = sandboxReducer(initialState, {
      type: "SET_SCENE_OBJECTS_ASSET",
      payload: makeSceneObjectsAsset(),
    });
    const next = sandboxReducer(withAsset, { type: "SET_SCENE_OBJECTS_ASSET", payload: null });
    expect(next.sceneObjectsAsset).toBeNull();
  });

  it("SET_SCENE_OBJECTS_ASSET supports empty-object collection", () => {
    const collection = makeSceneObjectsAsset([]);
    const next = sandboxReducer(initialState, {
      type: "SET_SCENE_OBJECTS_ASSET",
      payload: collection,
    });
    expect(next.sceneObjectsAsset?.objectCount).toBe(0);
    expect(next.sceneObjectsAsset?.objects).toEqual([]);
  });

  it("SET_SCENE_OBJECTS_ASSET supports populated multi-object collection", () => {
    const collection = makeSceneObjectsAsset([
      {
        id: "analysis-1:object:0:0",
        category: "structure",
        label: "building",
        regionIds: ["sem-1:region:0:0"],
        confidence: 0.85,
        coverage: 0.3,
        bounds: { x: 0, y: 0, width: 0.5, height: 0.5 },
        centroid: { x: 0.25, y: 0.25 },
        depth: { min: 0.1, max: 0.3, mean: 0.2 },
      },
      {
        id: "analysis-1:object:1:0",
        category: "sky",
        label: "sky",
        regionIds: ["sem-1:region:1:0"],
        confidence: 0.95,
        coverage: 0.7,
        bounds: { x: 0.5, y: 0, width: 0.5, height: 1 },
        centroid: { x: 0.75, y: 0.5 },
        depth: { min: 0.5, max: 0.9, mean: 0.7 },
      },
    ]);
    const next = sandboxReducer(initialState, {
      type: "SET_SCENE_OBJECTS_ASSET",
      payload: collection,
    });
    expect(next.sceneObjectsAsset?.objectCount).toBe(2);
    expect(next.sceneObjectsAsset?.objects[0]?.category).toBe("structure");
    expect(next.sceneObjectsAsset?.objects[1]?.category).toBe("sky");
  });

  it("SET_SPATIAL_SCENE stores scene with semantic scene graph", () => {
    const scene = createSpatialScene({
      mimeType: "application/json",
      dimensions: { width: 4, height: 4 },
      root: {
        id: "root-1",
        name: "root",
        kind: "root",
        children: [
          { id: "mesh-1", name: "depth-field", kind: "mesh", children: [] },
          { id: "cat-1", name: "structure", kind: "category", category: "structure", children: [] },
        ],
      },
      metadata: {
        hasSemanticSceneGraph: true,
        semanticObjectCount: 1,
        semanticCategoryCount: 1,
      },
    });
    const next = sandboxReducer(initialState, {
      type: "SET_SPATIAL_SCENE",
      payload: scene,
    });
    expect(next.spatialScene).toBe(scene);
    expect(next.spatialScene?.metadata["hasSemanticSceneGraph"]).toBe(true);
    expect(next.spatialScene?.metadata["semanticCategoryCount"]).toBe(1);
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
      sceneAnalysisAsset: makeSceneAnalysisAsset(),
      sceneObjectsAsset: makeSceneObjectsAsset(),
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

  it("SELECT_OBJECT updates selectedObjectId and allows deselecting", () => {
    expect(initialState.selectedObjectId).toBeNull();

    const selected = sandboxReducer(initialState, {
      type: "SELECT_OBJECT",
      payload: "analysis-1:object:1:0",
    });
    expect(selected.selectedObjectId).toBe("analysis-1:object:1:0");

    const changed = sandboxReducer(selected, {
      type: "SELECT_OBJECT",
      payload: "analysis-1:object:2:0",
    });
    expect(changed.selectedObjectId).toBe("analysis-1:object:2:0");

    const deselected = sandboxReducer(changed, {
      type: "SELECT_OBJECT",
      payload: null,
    });
    expect(deselected.selectedObjectId).toBeNull();
  });

  it("SET_CATEGORY_FILTER updates activeCategoryFilter", () => {
    expect(initialState.activeCategoryFilter).toBe("all");

    const filtered = sandboxReducer(initialState, {
      type: "SET_CATEGORY_FILTER",
      payload: "structure",
    });
    expect(filtered.activeCategoryFilter).toBe("structure");

    const resetFilter = sandboxReducer(filtered, {
      type: "SET_CATEGORY_FILTER",
      payload: "all",
    });
    expect(resetFilter.activeCategoryFilter).toBe("all");
  });

  it("FOCUS_OBJECT selects object and increments focusObjectRequest nonce", () => {
    expect(initialState.focusObjectRequest).toBeNull();

    const first = sandboxReducer(initialState, {
      type: "FOCUS_OBJECT",
      payload: "analysis-1:object:1:0",
    });
    expect(first.selectedObjectId).toBe("analysis-1:object:1:0");
    expect(first.focusObjectRequest).toEqual({
      objectId: "analysis-1:object:1:0",
      nonce: 1,
    });

    const second = sandboxReducer(first, {
      type: "FOCUS_OBJECT",
      payload: "analysis-1:object:1:0",
    });
    expect(second.focusObjectRequest).toEqual({
      objectId: "analysis-1:object:1:0",
      nonce: 2,
    });
  });

  it("SET_OBJECT_GROUPING_MODE updates objectGroupingMode", () => {
    expect(initialState.objectGroupingMode).toBe("individual");

    const grouped = sandboxReducer(initialState, {
      type: "SET_OBJECT_GROUPING_MODE",
      payload: "grouped",
    });
    expect(grouped.objectGroupingMode).toBe("grouped");

    const reset = sandboxReducer(grouped, { type: "RESET" });
    expect(reset.objectGroupingMode).toBe("individual");
  });

  it("RESET clears selectedObjectId, activeCategoryFilter, and focusObjectRequest", () => {
    const selected = sandboxReducer(initialState, {
      type: "SELECT_OBJECT",
      payload: "analysis-1:object:1:0",
    });
    const filtered = sandboxReducer(selected, {
      type: "SET_CATEGORY_FILTER",
      payload: "vegetation",
    });
    const focused = sandboxReducer(filtered, {
      type: "FOCUS_OBJECT",
      payload: "analysis-1:object:1:0",
    });

    const reset = sandboxReducer(focused, { type: "RESET" });
    expect(reset.selectedObjectId).toBeNull();
    expect(reset.activeCategoryFilter).toBe("all");
    expect(reset.focusObjectRequest).toBeNull();
  });

  it("selects a remote reconstruction backend and defaults to mock after reset", () => {
    expect(initialState.reconstructionBackend).toBe("mock");
    expect(initialState.meshAsset).toBeNull();

    const switched = sandboxReducer(initialState, {
      type: "SET_RECONSTRUCTION_BACKEND",
      payload: "remote",
    });

    expect(switched.reconstructionBackend).toBe("remote");

    const formatSwitched = sandboxReducer(switched, {
      type: "SET_RECONSTRUCTION_FORMAT",
      payload: "glb",
    });
    expect(formatSwitched.reconstructionFormat).toBe("glb");

    const reset = sandboxReducer(formatSwitched, { type: "RESET" });
    expect(reset.reconstructionBackend).toBe("mock");
    expect(reset.reconstructionFormat).toBe("splat");
  });

  it("unknown action returns state unchanged", () => {
    const next = sandboxReducer(initialState, { type: "UNKNOWN" } as never);
    expect(next).toBe(initialState);
  });
});
