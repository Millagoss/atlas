import { describe, it, expect } from "vitest";
import {
  createImageAsset,
  createProcessedImageAsset,
  createDepthAsset,
  createSemanticAsset,
  createSceneAnalysisAsset,
  createSpatialScene,
  validateAsset,
  serializeAsset,
  deserializeAsset,
} from "../index.js";
import type {
  AnalyzedSemanticRegion,
  Asset,
  AtlasError,
  AtlasResult,
  SceneAnalysisAsset,
  SemanticAsset,
  SpatialSceneNode,
} from "../index.js";

const PNG = "image/png";
const DIMENSIONS = { width: 640, height: 480 } as const;
const FIXED_ID = "11111111-1111-4111-8111-111111111111";
const FIXED_TIMESTAMP = "2025-06-29T12:00:00.000Z";

const SIMPLE_SCENE_ROOT: SpatialSceneNode = {
  id: "root-001",
  name: "root",
  children: [
    { id: "img-plane", name: "image-plane", children: [] },
    { id: "depth-field", name: "depth-field", children: [] },
  ],
};

const SEMANTIC_CLASSES = ["building", "sky", "ground", "vegetation"] as const;

function makeSemanticClassMap(width = DIMENSIONS.width, height = DIMENSIONS.height): Uint8Array {
  const map = new Uint8Array(width * height);
  for (let i = 0; i < map.length; i++) {
    map[i] = i % SEMANTIC_CLASSES.length;
  }
  return map;
}

function makeSemanticAsset(
  overrides: Partial<{
    id: string;
    createdAt: string;
    sourceImageId: string;
  }> = {},
): SemanticAsset {
  const classMap = makeSemanticClassMap();
  return createSemanticAsset({
    mimeType: "application/octet-stream",
    dimensions: DIMENSIONS,
    id: overrides.id ?? FIXED_ID,
    createdAt: overrides.createdAt ?? FIXED_TIMESTAMP,
    sourceImageId: overrides.sourceImageId ?? FIXED_ID,
    model: "mock",
    classes: [...SEMANTIC_CLASSES],
    masks: {
      classMap,
      regions: [
        { classIndex: 0, label: "building", pixelCount: 1, coverage: 0.25, confidence: 0.9 },
      ],
      regionCount: 1,
    },
    confidence: 0.9,
    processingTime: 12,
    metadata: { provider: "mock" },
  });
}

const SAMPLE_ANALYZED_REGION: AnalyzedSemanticRegion = {
  id: `${FIXED_ID}:region:0:0`,
  classIndex: 0,
  label: "building",
  componentIndex: 0,
  pixelCount: 100,
  coverage: 0.25,
  confidence: 0.9,
  bounds: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
  centroid: { x: 0.25, y: 0.4 },
  depth: { min: 0.1, max: 0.8, mean: 0.45 },
};

function makeSceneAnalysisAsset(
  overrides: Partial<{
    id: string;
    regions: readonly AnalyzedSemanticRegion[];
  }> = {},
): SceneAnalysisAsset {
  return createSceneAnalysisAsset({
    mimeType: "application/json",
    dimensions: DIMENSIONS,
    id: overrides.id ?? FIXED_ID,
    createdAt: FIXED_TIMESTAMP,
    sourceImageId: "img-1",
    sourceDepthId: "depth-1",
    sourceSemanticId: FIXED_ID,
    regions: overrides.regions ?? [SAMPLE_ANALYZED_REGION],
    processingTime: 8,
  });
}

function expectError(result: AtlasResult<unknown>): AtlasError {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error("expected a failed result");
  return result.error;
}

describe("Asset System", () => {
  describe("factory creation", () => {
    it("createImageAsset produces an ImageAsset with defaults", () => {
      const asset = createImageAsset({ mimeType: PNG, dimensions: DIMENSIONS });

      expect(asset.type).toBe("image");
      expect(asset.mimeType).toBe(PNG);
      expect(asset.dimensions).toEqual(DIMENSIONS);
      expect(typeof asset.id).toBe("string");
      expect(asset.id.length).toBeGreaterThan(0);
      expect(asset.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(asset.metadata).toEqual({});
    });

    it("createProcessedImageAsset produces a ProcessedImageAsset", () => {
      const asset = createProcessedImageAsset({
        mimeType: PNG,
        dimensions: DIMENSIONS,
        id: FIXED_ID,
        createdAt: FIXED_TIMESTAMP,
      });

      expect(asset.type).toBe("processed-image");
      expect(asset.id).toBe(FIXED_ID);
      expect(asset.createdAt).toBe(FIXED_TIMESTAMP);
    });

    it("createDepthAsset produces a DepthAsset with metadata", () => {
      const asset = createDepthAsset({
        mimeType: "application/octet-stream",
        dimensions: DIMENSIONS,
        metadata: { sourceAssetId: FIXED_ID, minDepth: 0.1, maxDepth: 42.0 },
      });

      expect(asset.type).toBe("depth");
      expect(asset.metadata["sourceAssetId"]).toBe(FIXED_ID);
      expect(asset.metadata["maxDepth"]).toBe(42.0);
    });

    it("supports the full transformation chain via factories", () => {
      const image = createImageAsset({ mimeType: PNG, dimensions: DIMENSIONS });
      const processed = createProcessedImageAsset({
        mimeType: PNG,
        dimensions: DIMENSIONS,
        metadata: { sourceAssetId: image.id },
      });
      const depth = createDepthAsset({
        mimeType: "application/octet-stream",
        dimensions: DIMENSIONS,
        metadata: { sourceAssetId: processed.id },
      });

      expect(depth.metadata["sourceAssetId"] as string).toBe(processed.id);
      expect(processed.metadata["sourceAssetId"] as string).toBe(image.id);
    });

    it("does not share metadata references between assets", () => {
      const shared = { stage: "preprocess" };
      const a = createImageAsset({ mimeType: PNG, dimensions: DIMENSIONS, metadata: shared });
      const b = createImageAsset({ mimeType: PNG, dimensions: DIMENSIONS, metadata: shared });

      expect(a.metadata).not.toBe(b.metadata);
      expect(a.metadata).toEqual(b.metadata);
    });

    it("createSpatialScene produces a SpatialScene with scene graph", () => {
      const scene = createSpatialScene({
        mimeType: "application/json",
        dimensions: DIMENSIONS,
        root: SIMPLE_SCENE_ROOT,
        metadata: { nodeCount: 3, sourceImageId: FIXED_ID, processingTimeMs: 12 },
      });

      expect(scene.type).toBe("spatial-scene");
      expect(scene.dimensions).toEqual(DIMENSIONS);
      expect(scene.root.id).toBe("root-001");
      expect(scene.root.children).toHaveLength(2);
      expect(scene.metadata["nodeCount"]).toBe(3);
    });

    it("createSpatialScene extends the transformation chain to scenes", () => {
      const image = createImageAsset({ mimeType: PNG, dimensions: DIMENSIONS, id: FIXED_ID });
      const depth = createDepthAsset({
        mimeType: "application/octet-stream",
        dimensions: DIMENSIONS,
        metadata: { sourceAssetId: image.id },
      });
      const scene = createSpatialScene({
        mimeType: "application/json",
        dimensions: DIMENSIONS,
        root: SIMPLE_SCENE_ROOT,
        metadata: {
          sourceImageId: image.id,
          sourceDepthId: depth.id,
          nodeCount: 3,
        },
      });

      expect(scene.metadata["sourceImageId"] as string).toBe(image.id);
      expect(scene.metadata["sourceDepthId"] as string).toBe(depth.id);
    });

    it("createSemanticAsset produces a SemanticAsset with semantic fields", () => {
      const asset = makeSemanticAsset();

      expect(asset.type).toBe("semantic");
      expect(asset.sourceImageId).toBe(FIXED_ID);
      expect(asset.model).toBe("mock");
      expect(asset.classes).toEqual([...SEMANTIC_CLASSES]);
      expect(asset.confidence).toBe(0.9);
      expect(asset.processingTime).toBe(12);
      expect(asset.masks.classMap).toBeInstanceOf(Uint8Array);
      expect(asset.masks.classMap.length).toBe(DIMENSIONS.width * DIMENSIONS.height);
      expect(asset.masks.regionCount).toBe(1);
      expect(asset.metadata["provider"]).toBe("mock");
    });

    it("createSemanticAsset extends the transformation chain with semantics", () => {
      const image = createImageAsset({ mimeType: PNG, dimensions: DIMENSIONS, id: FIXED_ID });
      const semantic = makeSemanticAsset({ sourceImageId: image.id });

      expect(semantic.sourceImageId).toBe(image.id);
      expect(semantic.masks.classMap.length).toBe(DIMENSIONS.width * DIMENSIONS.height);
    });

    it("createSceneAnalysisAsset produces a SceneAnalysisAsset with lineage fields", () => {
      const asset = makeSceneAnalysisAsset();

      expect(asset.type).toBe("scene-analysis");
      expect(asset.sourceImageId).toBe("img-1");
      expect(asset.sourceDepthId).toBe("depth-1");
      expect(asset.sourceSemanticId).toBe(FIXED_ID);
      expect(asset.regionCount).toBe(1);
      expect(asset.regions).toHaveLength(1);
      expect(asset.regions[0]?.id).toBe(`${FIXED_ID}:region:0:0`);
      expect(asset.processingTime).toBe(8);
    });
  });

  describe("immutability", () => {
    it("produces deeply frozen objects", () => {
      const asset = createImageAsset({
        mimeType: PNG,
        dimensions: DIMENSIONS,
        metadata: { stage: "raw" },
      });

      expect(Object.isFrozen(asset)).toBe(true);
      expect(Object.isFrozen(asset.metadata)).toBe(true);
      expect(Object.isFrozen(asset.dimensions)).toBe(true);
    });

    it("rejects mutation of base fields in strict mode", () => {
      "use strict";
      const asset = createImageAsset({ mimeType: PNG, dimensions: DIMENSIONS });

      expect(() => {
        // @ts-expect-error -- verifying runtime immutability of a readonly field
        asset.id = "tampered";
      }).toThrow(TypeError);
    });

    it("rejects mutation of metadata in strict mode", () => {
      "use strict";
      const asset = createImageAsset({
        mimeType: PNG,
        dimensions: DIMENSIONS,
        metadata: { stage: "raw" },
      });

      expect(() => {
        // @ts-expect-error -- verifying runtime immutability of a readonly field
        asset.metadata["stage"] = "tampered";
      }).toThrow(TypeError);
    });

    it("rejects mutation of dimensions in strict mode", () => {
      "use strict";
      const asset = createImageAsset({ mimeType: PNG, dimensions: DIMENSIONS });

      expect(() => {
        // @ts-expect-error -- verifying runtime immutability of a readonly field
        asset.dimensions.width = 9999;
      }).toThrow(TypeError);
    });

    it("deeply freezes scene graph nodes", () => {
      const scene = createSpatialScene({
        mimeType: "application/json",
        dimensions: DIMENSIONS,
        root: SIMPLE_SCENE_ROOT,
      });

      expect(Object.isFrozen(scene)).toBe(true);
      expect(Object.isFrozen(scene.root)).toBe(true);
      expect(Object.isFrozen(scene.root.children[0] ?? {})).toBe(true);
    });

    it("rejects mutation of scene nodes in strict mode", () => {
      "use strict";
      const scene = createSpatialScene({
        mimeType: "application/json",
        dimensions: DIMENSIONS,
        root: SIMPLE_SCENE_ROOT,
      });

      expect(() => {
        // @ts-expect-error -- verifying runtime immutability
        scene.root.name = "tampered";
      }).toThrow(TypeError);
    });

    it("deeply freezes a SemanticAsset and its masks", () => {
      const asset = makeSemanticAsset();

      expect(Object.isFrozen(asset)).toBe(true);
      expect(Object.isFrozen(asset.metadata)).toBe(true);
      expect(Object.isFrozen(asset.dimensions)).toBe(true);
      expect(Object.isFrozen(asset.masks)).toBe(true);
      expect(Object.isFrozen(asset.masks.regions)).toBe(true);
    });

    it("rejects mutation of semantic regions in strict mode", () => {
      "use strict";
      const asset = makeSemanticAsset();

      expect(() => {
        // @ts-expect-error -- verifying runtime immutability
        asset.masks.regions[0].label = "tampered";
      }).toThrow(TypeError);
    });

    it("deeply freezes a SceneAnalysisAsset and nested region records", () => {
      const asset = makeSceneAnalysisAsset();

      expect(Object.isFrozen(asset)).toBe(true);
      expect(Object.isFrozen(asset.regions)).toBe(true);
      expect(Object.isFrozen(asset.regions[0])).toBe(true);
      expect(Object.isFrozen(asset.regions[0]?.bounds)).toBe(true);
      expect(Object.isFrozen(asset.regions[0]?.centroid)).toBe(true);
      expect(Object.isFrozen(asset.regions[0]?.depth)).toBe(true);
    });

    it("rejects mutation of analyzed region bounds in strict mode", () => {
      "use strict";
      const asset = makeSceneAnalysisAsset();

      expect(() => {
        // @ts-expect-error -- verifying runtime immutability
        asset.regions[0].bounds.x = 0.99;
      }).toThrow(TypeError);
    });
  });

  describe("validation", () => {
    it("validates a well-formed ImageAsset", () => {
      const asset = createImageAsset({ mimeType: PNG, dimensions: DIMENSIONS });
      const result = validateAsset(asset);

      expect(result.ok).toBe(true);
      expect(result.ok && result.data.type).toBe("image");
    });

    it("validates each asset type", () => {
      const image = createImageAsset({ mimeType: PNG, dimensions: DIMENSIONS });
      const processed = createProcessedImageAsset({ mimeType: PNG, dimensions: DIMENSIONS });
      const depth = createDepthAsset({
        mimeType: "application/octet-stream",
        dimensions: DIMENSIONS,
      });
      const semantic = makeSemanticAsset();
      const analysis = makeSceneAnalysisAsset();
      const scene = createSpatialScene({
        mimeType: "application/json",
        dimensions: DIMENSIONS,
        root: SIMPLE_SCENE_ROOT,
      });

      expect(validateAsset(image).ok).toBe(true);
      expect(validateAsset(processed).ok).toBe(true);
      expect(validateAsset(depth).ok).toBe(true);
      expect(validateAsset(semantic).ok).toBe(true);
      expect(validateAsset(analysis).ok).toBe(true);
      expect(validateAsset(scene).ok).toBe(true);
    });

    it("rejects a non-object input", () => {
      const result = validateAsset(null);
      expect(expectError(result).code).toBe("ASSET_INVALID");
    });

    it("rejects an empty id", () => {
      const result = validateAsset({
        id: "",
        type: "image",
        createdAt: FIXED_TIMESTAMP,
        mimeType: PNG,
        metadata: {},
        dimensions: DIMENSIONS,
      });

      expect(expectError(result).message).toMatch(/id/);
    });

    it("rejects an unknown asset type", () => {
      const result = validateAsset({
        id: FIXED_ID,
        type: "mesh",
        createdAt: FIXED_TIMESTAMP,
        mimeType: PNG,
        metadata: {},
      });

      expect(expectError(result).message).toMatch(/type/);
    });

    it("rejects a malformed timestamp", () => {
      const result = validateAsset({
        id: FIXED_ID,
        type: "image",
        createdAt: "yesterday",
        mimeType: PNG,
        metadata: {},
        dimensions: DIMENSIONS,
      });

      expect(expectError(result).message).toMatch(/createdAt/);
    });

    it("rejects a missing mimeType", () => {
      const result = validateAsset({
        id: FIXED_ID,
        type: "image",
        createdAt: FIXED_TIMESTAMP,
        mimeType: "",
        metadata: {},
        dimensions: DIMENSIONS,
      });

      expect(expectError(result).message).toMatch(/mimeType/);
    });

    it("rejects non-object metadata", () => {
      const result = validateAsset({
        id: FIXED_ID,
        type: "image",
        createdAt: FIXED_TIMESTAMP,
        mimeType: PNG,
        metadata: null,
        dimensions: DIMENSIONS,
      });

      expect(expectError(result).message).toMatch(/metadata/);
    });

    it("rejects invalid dimensions on image-like assets", () => {
      const result = validateAsset({
        id: FIXED_ID,
        type: "image",
        createdAt: FIXED_TIMESTAMP,
        mimeType: PNG,
        metadata: {},
        dimensions: { width: 0, height: 480 },
      });

      expect(expectError(result).message).toMatch(/dimensions/);
    });

    it("rejects non-integer dimensions", () => {
      const result = validateAsset({
        id: FIXED_ID,
        type: "image",
        createdAt: FIXED_TIMESTAMP,
        mimeType: PNG,
        metadata: {},
        dimensions: { width: 640.5, height: 480 },
      });

      expect(expectError(result).message).toMatch(/dimensions/);
    });

    it("rejects missing dimensions on image-like assets", () => {
      const result = validateAsset({
        id: FIXED_ID,
        type: "depth",
        createdAt: FIXED_TIMESTAMP,
        mimeType: "application/octet-stream",
        metadata: {},
      });

      expect(expectError(result).message).toMatch(/dimensions/);
    });

    it("rejects a spatial-scene with a missing root", () => {
      const result = validateAsset({
        id: FIXED_ID,
        type: "spatial-scene",
        createdAt: FIXED_TIMESTAMP,
        mimeType: "application/json",
        metadata: {},
        dimensions: DIMENSIONS,
      });

      expect(expectError(result).message).toMatch(/root/);
    });

    it("rejects a spatial-scene with an invalid root node", () => {
      const result = validateAsset({
        id: FIXED_ID,
        type: "spatial-scene",
        createdAt: FIXED_TIMESTAMP,
        mimeType: "application/json",
        metadata: {},
        dimensions: DIMENSIONS,
        root: { id: "", name: "root", children: [] },
      });

      expect(expectError(result).message).toMatch(/root/);
    });

    it("validates a well-formed SpatialScene", () => {
      const scene = createSpatialScene({
        mimeType: "application/json",
        dimensions: DIMENSIONS,
        root: SIMPLE_SCENE_ROOT,
      });
      const result = validateAsset(scene);

      expect(result.ok).toBe(true);
      expect(result.ok && result.data.type).toBe("spatial-scene");
    });

    it("validates a well-formed SemanticAsset", () => {
      const semantic = makeSemanticAsset();
      const result = validateAsset(semantic);

      expect(result.ok).toBe(true);
      expect(result.ok && result.data.type).toBe("semantic");
    });

    it("rejects a semantic asset with an empty sourceImageId", () => {
      const asset = makeSemanticAsset();
      const result = validateAsset({ ...asset, sourceImageId: "" });

      expect(expectError(result).message).toMatch(/sourceImageId/);
    });

    it("rejects a semantic asset with an empty model", () => {
      const asset = makeSemanticAsset();
      const result = validateAsset({ ...asset, model: "" });

      expect(expectError(result).message).toMatch(/model/);
    });

    it("rejects a semantic asset with empty classes", () => {
      const asset = makeSemanticAsset();
      const result = validateAsset({ ...asset, classes: [] });

      expect(expectError(result).message).toMatch(/classes/);
    });

    it("rejects a semantic asset with a class map of the wrong length", () => {
      const asset = makeSemanticAsset();
      const result = validateAsset({
        ...asset,
        masks: { ...asset.masks, classMap: new Uint8Array(3) },
      });

      expect(expectError(result).message).toMatch(/masks/);
    });

    it("rejects a semantic asset with out-of-range confidence", () => {
      const asset = makeSemanticAsset();
      const result = validateAsset({ ...asset, confidence: 1.5 });

      expect(expectError(result).message).toMatch(/confidence/);
    });

    it("rejects a semantic asset with a negative processingTime", () => {
      const asset = makeSemanticAsset();
      const result = validateAsset({ ...asset, processingTime: -1 });

      expect(expectError(result).message).toMatch(/processingTime/);
    });

    it("validates a well-formed SceneAnalysisAsset", () => {
      const analysis = makeSceneAnalysisAsset();
      const result = validateAsset(analysis);

      expect(result.ok).toBe(true);
      expect(result.ok && result.data.type).toBe("scene-analysis");
    });

    it("rejects a scene-analysis asset with mismatched regionCount", () => {
      const asset = makeSceneAnalysisAsset();
      const result = validateAsset({ ...asset, regionCount: 99 });

      expect(expectError(result).message).toMatch(/regionCount/);
    });

    it("rejects a scene-analysis asset with zero pixelCount", () => {
      const asset = makeSceneAnalysisAsset({
        regions: [{ ...SAMPLE_ANALYZED_REGION, pixelCount: 0 }],
      });
      const result = validateAsset(asset);

      expect(expectError(result).message).toMatch(/regions/);
    });

    it("rejects a scene-analysis asset with inverted depth statistics", () => {
      const asset = makeSceneAnalysisAsset({
        regions: [{ ...SAMPLE_ANALYZED_REGION, depth: { min: 0.8, max: 0.2, mean: 0.5 } }],
      });
      const result = validateAsset(asset);

      expect(expectError(result).message).toMatch(/regions/);
    });

    it("rejects a scene-analysis asset with empty sourceDepthId", () => {
      const asset = makeSceneAnalysisAsset();
      const result = validateAsset({ ...asset, sourceDepthId: "" });

      expect(expectError(result).message).toMatch(/sourceDepthId/);
    });
  });

  describe("serialization", () => {
    it("round-trips an ImageAsset through JSON", () => {
      const asset = createImageAsset({
        mimeType: PNG,
        dimensions: DIMENSIONS,
        id: FIXED_ID,
        createdAt: FIXED_TIMESTAMP,
        metadata: { source: "upload" },
      });

      const json = serializeAsset(asset);
      const result = deserializeAsset(json);

      expect(result.ok).toBe(true);
      const restored = result.ok ? result.data : (undefined as unknown as Asset);
      expect(restored.id).toBe(FIXED_ID);
      expect(restored.type).toBe("image");
      expect(restored.createdAt).toBe(FIXED_TIMESTAMP);
      expect(restored.metadata["source"]).toBe("upload");
    });

    it("serializeAsset outputs a JSON string", () => {
      const asset = createDepthAsset({
        mimeType: "application/octet-stream",
        dimensions: DIMENSIONS,
      });

      const json = serializeAsset(asset);
      expect(typeof json).toBe("string");
      const parsed = JSON.parse(json) as { type: string };
      expect(parsed.type).toBe("depth");
    });

    it("deserializeAsset restores a frozen asset", () => {
      const asset = createImageAsset({ mimeType: PNG, dimensions: DIMENSIONS });
      const restoredResult = deserializeAsset(serializeAsset(asset));
      expect(restoredResult.ok).toBe(true);
      const restored = restoredResult.ok ? restoredResult.data : (undefined as unknown as Asset);
      expect(Object.isFrozen(restored)).toBe(true);
    });

    it("deserializeAsset rejects invalid JSON", () => {
      const result = deserializeAsset("{ not json }");
      expect(expectError(result).code).toBe("ASSET_INVALID_JSON");
    });

    it("deserializeAsset rejects structurally invalid asset payloads", () => {
      const result = deserializeAsset(JSON.stringify({ id: FIXED_ID }));
      expect(result.ok).toBe(false);
    });

    it("round-trips a SpatialScene through JSON", () => {
      const scene = createSpatialScene({
        mimeType: "application/json",
        dimensions: DIMENSIONS,
        root: SIMPLE_SCENE_ROOT,
        id: FIXED_ID,
        createdAt: FIXED_TIMESTAMP,
        metadata: { nodeCount: 3 },
      });

      const json = serializeAsset(scene);
      const result = deserializeAsset(json);

      expect(result.ok).toBe(true);
      const restored = result.ok ? result.data : (undefined as unknown as Asset);
      expect(restored.type).toBe("spatial-scene");
      expect(restored.id).toBe(FIXED_ID);
      expect(restored.metadata["nodeCount"]).toBe(3);
    });

    it("deserializeAsset restores a deeply-frozen SpatialScene", () => {
      const scene = createSpatialScene({
        mimeType: "application/json",
        dimensions: DIMENSIONS,
        root: SIMPLE_SCENE_ROOT,
      });

      const restoredResult = deserializeAsset(serializeAsset(scene));
      expect(restoredResult.ok).toBe(true);
      const restored = restoredResult.ok ? restoredResult.data : (undefined as unknown as Asset);
      expect(Object.isFrozen(restored)).toBe(true);
    });

    it("serializeAsset outputs a JSON string for a SemanticAsset", () => {
      const semantic = makeSemanticAsset();

      const json = serializeAsset(semantic);
      expect(typeof json).toBe("string");
      const parsed = JSON.parse(json) as {
        type: string;
        sourceImageId: string;
        model: string;
        confidence: number;
      };
      expect(parsed.type).toBe("semantic");
      expect(parsed.sourceImageId).toBe(FIXED_ID);
      expect(parsed.model).toBe("mock");
      expect(parsed.confidence).toBe(0.9);
    });

    it("deserializeAsset rejects a SemanticAsset whose classMap did not survive JSON", () => {
      // Typed arrays (Uint8Array) are not preserved by JSON.stringify/parse —
      // they become plain objects — so a round-tripped semantic payload fails
      // validation at the masks.classMap check, mirroring the depth-buffer
      // behavior. Callers must use a typed-array-aware transport for buffers.
      const semantic = makeSemanticAsset();
      const result = deserializeAsset(serializeAsset(semantic));

      expect(result.ok).toBe(false);
    });

    it("round-trips a SceneAnalysisAsset through JSON", () => {
      const analysis = makeSceneAnalysisAsset();
      const result = deserializeAsset(serializeAsset(analysis));

      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error("expected success");
      const restored = result.data;
      expect(restored.type).toBe("scene-analysis");
      expect(restored.id).toBe(FIXED_ID);
      if (restored.type === "scene-analysis") {
        expect(restored.regionCount).toBe(1);
        expect(restored.regions[0]?.label).toBe("building");
        expect(Object.isFrozen(restored.regions[0]?.bounds)).toBe(true);
      }
    });
  });
});
