import { describe, it, expect, vi } from "vitest";
import { createSceneBuilder, type SpatialSceneBuilder } from "../index.js";
import {
  createImageAsset,
  createDepthAsset,
  createSceneObjectCollectionAsset,
  validateAsset,
  type Dimensions,
  type ImageAsset,
  type DepthAsset,
  type SceneObjectCollectionAsset,
} from "@atlas/shared";
import { createFlatDepthBuffer } from "../mesh.js";

const DIMS: Dimensions = { width: 320, height: 240 };

function makeImage(id = "img-001"): ImageAsset {
  return createImageAsset({ mimeType: "image/png", dimensions: DIMS, id });
}

function makeDepth(id = "depth-001", sourceImageId = "img-001", dimensions = DIMS): DepthAsset {
  return createDepthAsset({
    mimeType: "application/octet-stream",
    dimensions,
    id,
    metadata: {
      sourceImageId,
      provider: "mock",
      minDepth: 0.5,
      maxDepth: 8.2,
      meanDepth: 4.35,
      normalizedDepth: createFlatDepthBuffer(dimensions, 0.5),
    },
  });
}

function createVariedDepthBuffer(dimensions: Dimensions): Float32Array {
  const buffer = new Float32Array(dimensions.width * dimensions.height);
  for (let i = 0; i < buffer.length; i++) {
    buffer[i] = i / (buffer.length - 1);
  }
  return buffer;
}

function makeVariedDepth(
  id = "depth-varied",
  sourceImageId = "img-001",
  dimensions = DIMS,
): DepthAsset {
  return createDepthAsset({
    mimeType: "application/octet-stream",
    dimensions,
    id,
    metadata: {
      sourceImageId,
      provider: "mock",
      minDepth: 0,
      maxDepth: 1,
      meanDepth: 0.5,
      normalizedDepth: createVariedDepthBuffer(dimensions),
    },
  });
}

function makeSceneObjects(): SceneObjectCollectionAsset {
  return createSceneObjectCollectionAsset({
    dimensions: DIMS,
    sourceImageId: "img-001",
    sourceDepthId: "depth-001",
    sourceSemanticId: "semantic-001",
    sourceAnalysisId: "analysis-001",
    processingTime: 15,
    objects: [
      {
        id: "analysis-001:object:0:0",
        category: "structure",
        label: "building",
        regionIds: ["analysis-001:region:0:0"],
        confidence: 0.92,
        coverage: 0.35,
        bounds: { x: 0.1, y: 0.1, width: 0.4, height: 0.5 },
        centroid: { x: 0.3, y: 0.35 },
        depth: { min: 0.2, max: 0.6, mean: 0.4 },
      },
      {
        id: "analysis-001:object:1:0",
        category: "terrain",
        label: "ground",
        regionIds: ["analysis-001:region:1:0"],
        confidence: 0.88,
        coverage: 0.25,
        bounds: { x: 0.0, y: 0.6, width: 1.0, height: 0.4 },
        centroid: { x: 0.5, y: 0.8 },
        depth: { min: 0.5, max: 0.9, mean: 0.7 },
      },
      {
        id: "analysis-001:object:0:1",
        category: "structure",
        label: "shed",
        regionIds: ["analysis-001:region:0:1"],
        confidence: 0.85,
        coverage: 0.1,
        bounds: { x: 0.6, y: 0.2, width: 0.2, height: 0.3 },
        centroid: { x: 0.7, y: 0.35 },
        depth: { min: 0.3, max: 0.5, mean: 0.4 },
      },
    ],
  });
}

describe("DefaultSceneBuilder", () => {
  it("implements the SpatialSceneBuilder interface", () => {
    const builder: SpatialSceneBuilder = createSceneBuilder();
    expect(builder).toBeDefined();
    expect(typeof builder.build).toBe("function");
  });

  it("produces a SpatialScene from an image + depth pair", async () => {
    const builder = createSceneBuilder();
    const image = makeImage();
    const depth = makeDepth();

    const scene = await builder.build(image, depth);

    expect(scene.type).toBe("spatial-scene");
    expect(scene.mimeType).toBe("application/json");
    expect(scene.dimensions).toEqual(DIMS);
  });

  it("creates a scene graph with a root and child nodes (single-layer mode)", async () => {
    const builder = createSceneBuilder({ multiLayer: false });
    const scene = await builder.build(makeImage(), makeDepth());

    expect(scene.root.name).toBe("root");
    expect(scene.root.children).toHaveLength(2);
    const childNames = scene.root.children.map((n) => n.name);
    expect(childNames).toEqual(expect.arrayContaining(["image-plane", "depth-field"]));
  });

  it("generates unique node ids", async () => {
    const builder = createSceneBuilder();
    const sceneA = await builder.build(makeImage("a"), makeDepth("da", "a"));
    const sceneB = await builder.build(makeImage("b"), makeDepth("db", "b"));

    expect(sceneA.root.id).not.toBe(sceneB.root.id);
    const allIdsA = [sceneA.root.id, ...sceneA.root.children.map((n) => n.id)];
    const allIdsB = [sceneB.root.id, ...sceneB.root.children.map((n) => n.id)];
    for (const id of allIdsA) {
      expect(allIdsB).not.toContain(id);
    }
  });

  it("records source image and depth ids in metadata", async () => {
    const builder = createSceneBuilder();
    const image = makeImage("source-img-42");
    const depth = makeDepth("source-depth-99", "source-img-42");

    const scene = await builder.build(image, depth);

    expect(scene.metadata["sourceImageId"]).toBe("source-img-42");
    expect(scene.metadata["sourceDepthId"]).toBe("source-depth-99");
  });

  it("records node count in metadata", async () => {
    const builder = createSceneBuilder();
    const scene = await builder.build(makeImage(), makeDepth());

    expect(scene.metadata["nodeCount"]).toBe(3);
  });

  it("records processing time as a number", async () => {
    const builder = createSceneBuilder();
    const scene = await builder.build(makeImage(), makeDepth());

    expect(typeof scene.metadata["processingTimeMs"]).toBe("number");
    expect(scene.metadata["processingTimeMs"] as number).toBeGreaterThanOrEqual(0);
  });

  it("propagates depth statistics into scene metadata", async () => {
    const builder = createSceneBuilder();
    const depth = makeDepth("d-1", "i-1");
    const scene = await builder.build(makeImage("i-1"), depth);

    expect(scene.metadata["depthMinDepth"]).toBe(0.5);
    expect(scene.metadata["depthMaxDepth"]).toBe(8.2);
    expect(scene.metadata["depthMeanDepth"]).toBe(4.35);
    expect(scene.metadata["depthProvider"]).toBe("mock");
  });

  it("produces a validatable SpatialScene", async () => {
    const builder = createSceneBuilder();
    const scene = await builder.build(makeImage(), makeDepth());

    const result = validateAsset(scene);
    expect(result.ok).toBe(true);
  });

  it("produces an immutable (frozen) scene", async () => {
    const builder = createSceneBuilder();
    const scene = await builder.build(makeImage(), makeDepth());

    expect(Object.isFrozen(scene)).toBe(true);
    expect(Object.isFrozen(scene.root)).toBe(true);
    expect(Object.isFrozen(scene.root.children[0] ?? {})).toBe(true);
    expect(Object.isFrozen(scene.metadata)).toBe(true);
    expect(Object.isFrozen(scene.dimensions)).toBe(true);
  });

  it("adapts to varying image dimensions (single-layer mode)", async () => {
    const builder = createSceneBuilder({ multiLayer: false });
    const largeDims: Dimensions = { width: 1920, height: 1080 };
    const largeImage = createImageAsset({
      mimeType: "image/jpeg",
      dimensions: largeDims,
      id: "big",
    });
    const largeDepth = makeDepth("big-depth", "big", largeDims);

    const scene = await builder.build(largeImage, largeDepth);

    expect(scene.dimensions).toEqual(largeDims);
    expect(scene.metadata["meshSegmentsX"]).toBe(512);
    expect(scene.metadata["meshSegmentsY"]).toBe(288);
  });

  it("records adaptive mesh statistics in metadata (single-layer mode)", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const builder = createSceneBuilder({ multiLayer: false });
    const scene = await builder.build(makeImage(), makeDepth());

    expect(scene.metadata["meshSegmentsX"]).toBe(128);
    expect(scene.metadata["meshSegmentsY"]).toBe(96);
    expect(typeof scene.metadata["meshVertexCount"]).toBe("number");
    expect(typeof scene.metadata["meshTriangleCount"]).toBe("number");
    expect(typeof scene.metadata["meshGenerationTimeMs"]).toBe("number");
    expect(Array.isArray(scene.metadata["meshPositions"])).toBe(true);
    expect(Array.isArray(scene.metadata["meshNormals"])).toBe(true);
    expect(Array.isArray(scene.metadata["meshIndices"])).toBe(true);
    const boundsMin = scene.metadata["meshBoundsMin"] as Record<string, unknown>;
    const boundsMax = scene.metadata["meshBoundsMax"] as Record<string, unknown>;
    expect(typeof boundsMin["x"]).toBe("number");
    expect(typeof boundsMin["y"]).toBe("number");
    expect(typeof boundsMin["z"]).toBe("number");
    expect(typeof boundsMax["x"]).toBe("number");
    expect(typeof boundsMax["y"]).toBe("number");
    expect(typeof boundsMax["z"]).toBe("number");

    expect(logSpy).toHaveBeenCalledWith("[Atlas Scene Engine] Mesh Generation Started");
    expect(logSpy).toHaveBeenCalledWith("[Atlas Scene Engine] Mesh Generated");

    logSpy.mockRestore();
  });

  it("increases mesh resolution for larger images (single-layer mode)", async () => {
    const builder = createSceneBuilder({ multiLayer: false });
    const smallDims = { width: 640, height: 480 };
    const largeDims = { width: 2000, height: 1500 };
    const smallScene = await builder.build(
      createImageAsset({ mimeType: "image/png", dimensions: smallDims, id: "small" }),
      makeDepth("small-depth", "small", smallDims),
    );
    const largeScene = await builder.build(
      createImageAsset({ mimeType: "image/png", dimensions: largeDims, id: "large" }),
      makeDepth("large-depth", "large", largeDims),
    );

    const smallSegments = Number(smallScene.metadata["meshSegmentsX"]);
    const largeSegments = Number(largeScene.metadata["meshSegmentsX"]);
    expect(largeSegments).toBeGreaterThan(smallSegments);
  });
});

describe("Multi-layer scene generation", () => {
  it("generates multi-layer scene by default", async () => {
    const builder = createSceneBuilder();
    const scene = await builder.build(makeImage(), makeVariedDepth());

    expect(scene.metadata["multiLayer"]).toBe(true);
    expect(scene.metadata["layerCount"]).toBe(3);
  });

  it("creates layer nodes in scene graph", async () => {
    const builder = createSceneBuilder();
    const scene = await builder.build(makeImage(), makeVariedDepth());

    const layerNodes = scene.root.children.filter((n) => n.name.startsWith("depth-layer-"));
    expect(layerNodes.length).toBe(3);

    const nodeNames = layerNodes.map((n) => n.name);
    expect(nodeNames).toContain("depth-layer-foreground");
    expect(nodeNames).toContain("depth-layer-midground");
    expect(nodeNames).toContain("depth-layer-background");
  });

  it("records layer statistics in metadata", async () => {
    const builder = createSceneBuilder();
    const scene = await builder.build(makeImage(), makeVariedDepth());

    expect(typeof scene.metadata["layerCount"]).toBe("number");
    expect(typeof scene.metadata["totalVertexCount"]).toBe("number");
    expect(typeof scene.metadata["totalTriangleCount"]).toBe("number");
    expect(typeof scene.metadata["layerGenerationTimeMs"]).toBe("number");
  });

  it("stores individual layer geometry data", async () => {
    const builder = createSceneBuilder();
    const scene = await builder.build(makeImage(), makeVariedDepth());

    const layers = scene.metadata["layers"] as Record<string, unknown>[];
    expect(Array.isArray(layers)).toBe(true);
    expect(layers.length).toBe(3);

    for (const layer of layers) {
      expect(typeof layer["layerName"]).toBe("string");
      expect(typeof layer["vertexCount"]).toBe("number");
      expect(typeof layer["triangleCount"]).toBe("number");
      expect(Array.isArray(layer["positions"])).toBe(true);
      expect(Array.isArray(layer["normals"])).toBe(true);
      expect(Array.isArray(layer["indices"])).toBe(true);
    }
  });

  it("stores layer thresholds in metadata", async () => {
    const builder = createSceneBuilder();
    const scene = await builder.build(makeImage(), makeVariedDepth());

    const thresholds = scene.metadata["layerThresholds"] as Record<string, unknown>;
    expect(thresholds).toBeDefined();
    expect(thresholds["foreground"]).toBeDefined();
    expect(thresholds["midground"]).toBeDefined();
    expect(thresholds["background"]).toBeDefined();
  });

  it("supports single-layer mode when configured", async () => {
    const builder = createSceneBuilder({ multiLayer: false });
    const scene = await builder.build(makeImage(), makeDepth());

    expect(scene.metadata["multiLayer"]).toBe(false);
    expect(scene.metadata["layerCount"]).toBeUndefined();

    const depthField = scene.root.children.find((n) => n.name === "depth-field");
    expect(depthField).toBeDefined();
  });

  it("respects custom layer thresholds", async () => {
    const customThresholds = {
      foreground: { min: 0.0, max: 0.2 },
      midground: { min: 0.2, max: 0.8 },
      background: { min: 0.8, max: 1.0 },
    };
    const builder = createSceneBuilder({ layerThresholds: customThresholds });
    const scene = await builder.build(makeImage(), makeVariedDepth());

    const thresholds = scene.metadata["layerThresholds"] as Record<string, unknown>;
    expect(thresholds["foreground"]).toEqual({ min: 0.0, max: 0.2 });
  });

  it("respects custom layer spacing", async () => {
    const builder = createSceneBuilder({ layerSpacing: 0.05 });
    const scene = await builder.build(makeImage(), makeVariedDepth());

    expect(scene.metadata["layerSpacing"]).toBe(0.05);
  });

  it("produces validatable multi-layer SpatialScene", async () => {
    const builder = createSceneBuilder();
    const scene = await builder.build(makeImage(), makeVariedDepth());

    const result = validateAsset(scene);
    expect(result.ok).toBe(true);
  });

  it("produces immutable multi-layer scene", async () => {
    const builder = createSceneBuilder();
    const scene = await builder.build(makeImage(), makeVariedDepth());

    expect(Object.isFrozen(scene)).toBe(true);
    expect(Object.isFrozen(scene.root)).toBe(true);
    expect(Object.isFrozen(scene.metadata)).toBe(true);
  });

  describe("Semantic Scene Graph Integration (P3.4)", () => {
    it("builds a scene graph with category and object nodes when sceneObjects is supplied", async () => {
      const builder = createSceneBuilder();
      const image = makeImage();
      const depth = makeVariedDepth();
      const sceneObjects = makeSceneObjects();

      const scene = await builder.build(image, depth, sceneObjects);

      expect(scene.metadata["hasSemanticSceneGraph"]).toBe(true);
      expect(scene.metadata["semanticObjectCount"]).toBe(3);
      expect(scene.metadata["semanticCategoryCount"]).toBe(2);
      expect(scene.metadata["sourceAnalysisId"]).toBe("analysis-001");
      expect(scene.metadata["sourceSemanticId"]).toBe("semantic-001");

      // Root should have image-plane, layer nodes, plus category nodes
      const categoryNodes = scene.root.children.filter((n) => n.kind === "category");
      expect(categoryNodes).toHaveLength(2);

      const structureCategory = categoryNodes.find((n) => n.name === "structure");
      expect(structureCategory).toBeDefined();
      expect(structureCategory?.category).toBe("structure");
      expect(structureCategory?.children).toHaveLength(2);

      const buildingObj = structureCategory?.children.find((n) => n.name === "building");
      expect(buildingObj).toBeDefined();
      expect(buildingObj?.kind).toBe("object");
      expect(buildingObj?.category).toBe("structure");
      expect(buildingObj?.objectId).toBe("analysis-001:object:0:0");
      expect(buildingObj?.label).toBe("building");
      expect(buildingObj?.confidence).toBe(0.92);
      expect(buildingObj?.coverage).toBe(0.35);
      expect(buildingObj?.bounds).toEqual({ x: 0.1, y: 0.1, width: 0.4, height: 0.5 });
      expect(buildingObj?.centroid).toEqual({ x: 0.3, y: 0.35 });
      expect(buildingObj?.depth).toEqual({ min: 0.2, max: 0.6, mean: 0.4 });
      expect(buildingObj?.regionIds).toEqual(["analysis-001:region:0:0"]);

      const shedObj = structureCategory?.children.find((n) => n.name === "shed");
      expect(shedObj).toBeDefined();
      expect(shedObj?.objectId).toBe("analysis-001:object:0:1");

      const terrainCategory = categoryNodes.find((n) => n.name === "terrain");
      expect(terrainCategory).toBeDefined();
      expect(terrainCategory?.children).toHaveLength(1);
      expect(terrainCategory?.children[0]?.label).toBe("ground");

      // Verify nodeCount in metadata includes root + visual meshes + categories + objects
      // root (1) + image-plane (1) + layers (3) + categories (2) + objects (3) = 10
      expect(scene.metadata["nodeCount"]).toBe(scene.root.children.length + 1 + 3); // 1 root + (image-plane + 3 layers + 2 categories = 6) + 3 child objects = 10
    });

    it("builds a single-layer scene graph with semantic nodes when multiLayer is false", async () => {
      const builder = createSceneBuilder({ multiLayer: false });
      const image = makeImage();
      const depth = makeDepth();
      const sceneObjects = makeSceneObjects();

      const scene = await builder.build(image, depth, sceneObjects);

      expect(scene.metadata["hasSemanticSceneGraph"]).toBe(true);
      expect(scene.metadata["semanticObjectCount"]).toBe(3);
      expect(scene.metadata["semanticCategoryCount"]).toBe(2);

      const meshNodes = scene.root.children.filter((n) => n.kind === "mesh");
      expect(meshNodes.map((n) => n.name)).toEqual(["image-plane", "depth-field"]);

      const categoryNodes = scene.root.children.filter((n) => n.kind === "category");
      expect(categoryNodes).toHaveLength(2);
    });

    it("produces validatable and frozen scene when sceneObjects is supplied", async () => {
      const builder = createSceneBuilder();
      const scene = await builder.build(makeImage(), makeVariedDepth(), makeSceneObjects());

      const result = validateAsset(scene);
      expect(result.ok).toBe(true);

      expect(Object.isFrozen(scene)).toBe(true);
      expect(Object.isFrozen(scene.root)).toBe(true);
      const catNode = scene.root.children.find((n) => n.kind === "category");
      expect(Object.isFrozen(catNode)).toBe(true);
      expect(Object.isFrozen(catNode?.children[0])).toBe(true);
      expect(Object.isFrozen(catNode?.children[0]?.bounds)).toBe(true);
    });

    it("sets hasSemanticSceneGraph to false when sceneObjects is omitted", async () => {
      const builder = createSceneBuilder();
      const scene = await builder.build(makeImage(), makeVariedDepth());

      expect(scene.metadata["hasSemanticSceneGraph"]).toBe(false);
      expect(scene.metadata["semanticObjectCount"]).toBeUndefined();
      expect(scene.root.children.some((n) => n.kind === "category")).toBe(false);
    });
  });
});
