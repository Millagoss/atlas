import { describe, it, expect } from "vitest";
import {
  createImageAsset,
  createDepthAsset,
  createSemanticAsset,
  type DepthAsset,
  type Dimensions,
  type ImageAsset,
  type SemanticAsset,
  type SemanticRegion,
} from "@atlas/shared";
import { createSceneAnalyzer, type SceneAnalyzer } from "../index.js";
import { createFlatDepthBuffer } from "../mesh.js";

const CLASSES = ["building", "sky", "ground"] as const;

function makeImage(id = "img-1", dimensions: Dimensions = { width: 4, height: 3 }): ImageAsset {
  return createImageAsset({ mimeType: "image/png", dimensions, id });
}

function makeDepth(
  dimensions: Dimensions,
  options: {
    id?: string;
    sourceImageId?: string | undefined;
    normalizedDepth?: Float32Array | number[];
    meanDepth?: number;
  } = {},
): DepthAsset {
  const metadata: Record<string, unknown> = {
    provider: "mock",
  };
  if (options.sourceImageId !== undefined) {
    metadata["sourceImageId"] = options.sourceImageId;
  }
  if (options.normalizedDepth !== undefined) {
    metadata["normalizedDepth"] = options.normalizedDepth;
  }
  if (options.meanDepth !== undefined) {
    metadata["meanDepth"] = options.meanDepth;
  }
  return createDepthAsset({
    mimeType: "application/octet-stream",
    dimensions,
    id: options.id ?? "depth-1",
    metadata,
  });
}

function makeSemantic(
  imageId: string,
  dimensions: Dimensions,
  classMap: Uint8Array,
  options: {
    id?: string;
    regions?: SemanticRegion[];
    confidence?: number;
  } = {},
): SemanticAsset {
  const present = new Set<number>();
  for (const v of classMap) present.add(v);
  const regions =
    options.regions ??
    [...present]
      .sort((a, b) => a - b)
      .map((classIndex) => ({
        classIndex,
        label: CLASSES[classIndex] ?? `class-${String(classIndex)}`,
        pixelCount: 1,
        coverage: 0.1,
        confidence: 0.85,
      }));

  return createSemanticAsset({
    mimeType: "application/octet-stream",
    dimensions,
    id: options.id ?? "sem-1",
    sourceImageId: imageId,
    model: "mock",
    classes: [...CLASSES],
    masks: { classMap, regions, regionCount: regions.length },
    confidence: options.confidence ?? 0.7,
    processingTime: 1,
  });
}

describe("DefaultSceneAnalyzer", () => {
  it("implements the SceneAnalyzer interface", () => {
    const analyzer: SceneAnalyzer = createSceneAnalyzer();
    expect(typeof analyzer.analyze).toBe("function");
  });

  it("finds one class / one component", async () => {
    const dims = { width: 2, height: 2 };
    const image = makeImage("img-1", dims);
    const classMap = new Uint8Array([0, 0, 0, 0]);
    const semantic = makeSemantic(image.id, dims, classMap);
    const depth = makeDepth(dims, {
      sourceImageId: image.id,
      normalizedDepth: createFlatDepthBuffer(dims, 0.4),
    });

    const analysis = await createSceneAnalyzer().analyze(image, depth, semantic);

    expect(analysis.type).toBe("scene-analysis");
    expect(analysis.regionCount).toBe(1);
    expect(analysis.regions[0]?.classIndex).toBe(0);
    expect(analysis.regions[0]?.componentIndex).toBe(0);
    expect(analysis.regions[0]?.pixelCount).toBe(4);
    expect(analysis.regions[0]?.coverage).toBe(1);
    expect(analysis.sourceImageId).toBe(image.id);
    expect(analysis.sourceDepthId).toBe(depth.id);
    expect(analysis.sourceSemanticId).toBe(semantic.id);
  });

  it("splits one class into multiple disconnected components", async () => {
    // 3x2: class 0 at corners, class 1 in the middle column — two class-0 components.
    // [0, 1, 0]
    // [0, 1, 0]
    const dims = { width: 3, height: 2 };
    const image = makeImage("img-1", dims);
    const classMap = new Uint8Array([0, 1, 0, 0, 1, 0]);
    const semantic = makeSemantic(image.id, dims, classMap);
    const depth = makeDepth(dims, {
      sourceImageId: image.id,
      normalizedDepth: createFlatDepthBuffer(dims, 0.5),
    });

    const analysis = await createSceneAnalyzer().analyze(image, depth, semantic);
    const class0 = analysis.regions.filter((r) => r.classIndex === 0);
    const class1 = analysis.regions.filter((r) => r.classIndex === 1);

    expect(class0).toHaveLength(2);
    expect(class1).toHaveLength(1);
    expect(class0[0]?.componentIndex).toBe(0);
    expect(class0[1]?.componentIndex).toBe(1);
    expect(class0[0]?.pixelCount).toBe(2);
    expect(class0[1]?.pixelCount).toBe(2);
    expect(class1[0]?.pixelCount).toBe(2);
  });

  it("handles multiple classes", async () => {
    const dims = { width: 3, height: 1 };
    const image = makeImage("img-1", dims);
    const classMap = new Uint8Array([0, 1, 2]);
    const semantic = makeSemantic(image.id, dims, classMap);
    const depth = makeDepth(dims, {
      sourceImageId: image.id,
      normalizedDepth: createFlatDepthBuffer(dims, 0.5),
    });

    const analysis = await createSceneAnalyzer().analyze(image, depth, semantic);

    expect(analysis.regionCount).toBe(3);
    expect(analysis.regions.map((r) => r.classIndex)).toEqual([0, 1, 2]);
    expect(analysis.regions.map((r) => r.label)).toEqual(["building", "sky", "ground"]);
  });

  it("assigns deterministic ordering and identifiers", async () => {
    // [0, 1, 0]
    // [2, 1, 2]
    const dims = { width: 3, height: 2 };
    const image = makeImage("img-1", dims);
    const classMap = new Uint8Array([0, 1, 0, 2, 1, 2]);
    const semantic = makeSemantic(image.id, dims, classMap, { id: "sem-fixed" });
    const depth = makeDepth(dims, {
      sourceImageId: image.id,
      normalizedDepth: createFlatDepthBuffer(dims, 0.5),
    });

    const a = await createSceneAnalyzer().analyze(image, depth, semantic);
    const b = await createSceneAnalyzer().analyze(image, depth, semantic);

    expect(a.regions.map((r) => r.id)).toEqual(b.regions.map((r) => r.id));
    expect(a.regions.map((r) => r.id)).toEqual([
      "sem-fixed:region:0:0",
      "sem-fixed:region:0:1",
      "sem-fixed:region:1:0",
      "sem-fixed:region:2:0",
      "sem-fixed:region:2:1",
    ]);
    for (let i = 1; i < a.regions.length; i++) {
      const prev = a.regions[i - 1];
      const curr = a.regions[i];
      expect(prev).toBeDefined();
      expect(curr).toBeDefined();
      if (!prev || !curr) continue;
      expect(
        prev.classIndex < curr.classIndex ||
          (prev.classIndex === curr.classIndex && prev.componentIndex < curr.componentIndex),
      ).toBe(true);
    }
  });

  it("computes exact normalized bounds and centroid on a hand-written map", async () => {
    // 4x2 map — single class-0 component occupying columns 1..2 of row 0 only:
    // [1, 0, 0, 1]
    // [1, 1, 1, 1]
    const dims = { width: 4, height: 2 };
    const image = makeImage("img-1", dims);
    const classMap = new Uint8Array([1, 0, 0, 1, 1, 1, 1, 1]);
    const semantic = makeSemantic(image.id, dims, classMap);
    const depth = makeDepth(dims, {
      sourceImageId: image.id,
      normalizedDepth: createFlatDepthBuffer(dims, 0.5),
    });

    const analysis = await createSceneAnalyzer().analyze(image, depth, semantic);
    const region = analysis.regions.find((r) => r.classIndex === 0);
    expect(region).toBeDefined();
    if (!region) return;
    expect(region.pixelCount).toBe(2);
    expect(region.bounds).toEqual({ x: 1 / 4, y: 0, width: 2 / 4, height: 1 / 2 });
    // Pixel centers at (1.5, 0.5) and (2.5, 0.5) → mean (2, 0.5) → normalized (0.5, 0.25)
    expect(region.centroid).toEqual({ x: 2 / 4, y: 0.5 / 2 });
  });

  it("computes exact depth min/max/mean on a hand-written depth buffer", async () => {
    const dims = { width: 2, height: 2 };
    const image = makeImage("img-1", dims);
    const classMap = new Uint8Array([0, 0, 0, 0]);
    const semantic = makeSemantic(image.id, dims, classMap);
    const normalizedDepth = new Float32Array([0.1, 0.3, 0.5, 0.7]);
    const depth = makeDepth(dims, { sourceImageId: image.id, normalizedDepth });

    const analysis = await createSceneAnalyzer().analyze(image, depth, semantic);
    const region = analysis.regions[0];
    expect(region).toBeDefined();
    if (!region) return;

    expect(region.depth.min).toBeCloseTo(0.1);
    expect(region.depth.max).toBeCloseTo(0.7);
    expect(region.depth.mean).toBeCloseTo(0.4);
  });

  it("inherits class-level confidence and falls back to asset-level", async () => {
    const dims = { width: 2, height: 1 };
    const image = makeImage("img-1", dims);
    const classMap = new Uint8Array([0, 1]);
    const semantic = makeSemantic(image.id, dims, classMap, {
      confidence: 0.55,
      regions: [
        { classIndex: 0, label: "building", pixelCount: 1, coverage: 0.5, confidence: 0.91 },
        // class 1 intentionally omitted → asset-level fallback
      ],
    });
    const depth = makeDepth(dims, {
      sourceImageId: image.id,
      normalizedDepth: createFlatDepthBuffer(dims, 0.5),
    });

    const analysis = await createSceneAnalyzer().analyze(image, depth, semantic);
    expect(analysis.regions.find((r) => r.classIndex === 0)?.confidence).toBe(0.91);
    expect(analysis.regions.find((r) => r.classIndex === 1)?.confidence).toBe(0.55);
  });

  it("rejects dimension mismatch", async () => {
    const image = makeImage("img-1", { width: 2, height: 2 });
    const semantic = makeSemantic(image.id, { width: 2, height: 2 }, new Uint8Array(4));
    const depth = makeDepth({ width: 3, height: 2 }, { sourceImageId: image.id });

    await expect(createSceneAnalyzer().analyze(image, depth, semantic)).rejects.toThrow(
      /Dimension mismatch/,
    );
  });

  it("rejects semantic lineage mismatch", async () => {
    const dims = { width: 2, height: 2 };
    const image = makeImage("img-1", dims);
    const semantic = makeSemantic("other-image", dims, new Uint8Array(4));
    const depth = makeDepth(dims, { sourceImageId: image.id });

    await expect(createSceneAnalyzer().analyze(image, depth, semantic)).rejects.toThrow(
      /Semantic lineage mismatch/,
    );
  });

  it("uses depth fallback when normalizedDepth is missing", async () => {
    const dims = { width: 2, height: 2 };
    const image = makeImage("img-1", dims);
    const classMap = new Uint8Array([0, 0, 0, 0]);
    const semantic = makeSemantic(image.id, dims, classMap);
    // meanDepth 4 → fallback 0.4
    const depth = makeDepth(dims, { sourceImageId: image.id, meanDepth: 4 });

    const analysis = await createSceneAnalyzer().analyze(image, depth, semantic);
    expect(analysis.regions[0]?.depth.min).toBeCloseTo(0.4);
    expect(analysis.regions[0]?.depth.max).toBeCloseTo(0.4);
    expect(analysis.regions[0]?.depth.mean).toBeCloseTo(0.4);
  });

  it.each([
    { label: "NaN", values: [0.2, Number.NaN, 0.3, 0.4] },
    { label: "infinity", values: [0.2, Number.POSITIVE_INFINITY, 0.3, 0.4] },
    { label: "negative", values: [0.2, -0.1, 0.3, 0.4] },
    { label: "above 1", values: [0.2, 1.1, 0.3, 0.4] },
  ])(
    "falls back for the entire buffer when normalizedDepth contains $label",
    async ({ values }) => {
      const dims = { width: 2, height: 2 };
      const image = makeImage("img-1", dims);
      const classMap = new Uint8Array([0, 0, 0, 0]);
      const semantic = makeSemantic(image.id, dims, classMap);
      // meanDepth 3 → fallback 0.3 (not a clamped version of the bad sample)
      const depth = makeDepth(dims, {
        sourceImageId: image.id,
        meanDepth: 3,
        normalizedDepth: new Float32Array(values),
      });

      const analysis = await createSceneAnalyzer().analyze(image, depth, semantic);
      expect(analysis.regions[0]?.depth.min).toBeCloseTo(0.3);
      expect(analysis.regions[0]?.depth.max).toBeCloseTo(0.3);
      expect(analysis.regions[0]?.depth.mean).toBeCloseTo(0.3);
    },
  );

  it("does not mutate input assets", async () => {
    const dims = { width: 2, height: 2 };
    const image = makeImage("img-1", dims);
    const classMap = new Uint8Array([0, 1, 0, 1]);
    const semantic = makeSemantic(image.id, dims, classMap);
    const depthBuf = createFlatDepthBuffer(dims, 0.3);
    const depth = makeDepth(dims, { sourceImageId: image.id, normalizedDepth: depthBuf });

    const classMapBefore = Array.from(semantic.masks.classMap);
    const depthBefore = Array.from(depthBuf);

    await createSceneAnalyzer().analyze(image, depth, semantic);

    expect(Array.from(semantic.masks.classMap)).toEqual(classMapBefore);
    expect(Array.from(depthBuf)).toEqual(depthBefore);
    expect(Object.isFrozen(semantic)).toBe(true);
    expect(Object.isFrozen(image)).toBe(true);
    expect(Object.isFrozen(depth)).toBe(true);
  });

  it("rejects invalid class-map length", async () => {
    const dims = { width: 2, height: 2 };
    const image = makeImage("img-1", dims);
    // Bypass factory length check by spreading a valid asset then swapping classMap.
    const valid = makeSemantic(image.id, dims, new Uint8Array(4));
    const bad = {
      ...valid,
      masks: { ...valid.masks, classMap: new Uint8Array(3) },
    } as SemanticAsset;
    const depth = makeDepth(dims, { sourceImageId: image.id });

    await expect(createSceneAnalyzer().analyze(image, depth, bad)).rejects.toThrow(
      /Invalid class-map length/,
    );
  });
});
