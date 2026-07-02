import { describe, it, expect, vi } from "vitest";
import { createSceneBuilder, type SpatialSceneBuilder } from "../index.js";
import {
  createImageAsset,
  createDepthAsset,
  validateAsset,
  type Dimensions,
  type ImageAsset,
  type DepthAsset,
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
});
