import { describe, it, expect } from "vitest";
import {
  createMockSegmentationProvider,
  MockSegmentationProvider,
  DEFAULT_SEMANTIC_CLASSES,
  SEMANTIC_OVERLAY_COLORS,
  getSemanticClassColor,
  renderSemanticOverlayRgba,
  type SegmentationProvider,
} from "../index.js";
import {
  createImageAsset,
  validateAsset,
  type SemanticAsset,
  type Dimensions,
  type ImageAsset,
} from "@atlas/shared";

const DIMS: Dimensions = { width: 320, height: 240 };
const FIXED_ID = "image-id-12345";

function makeImage(id = FIXED_ID, dimensions = DIMS): ImageAsset {
  return createImageAsset({ mimeType: "image/png", dimensions, id });
}

describe("MockSegmentationProvider", () => {
  it("implements the SegmentationProvider interface", () => {
    const provider: SegmentationProvider = createMockSegmentationProvider();
    expect(provider.name).toBe("mock");
    expect(typeof provider.segment).toBe("function");
  });

  it("is constructable directly as a class", () => {
    const provider = new MockSegmentationProvider();
    expect(provider.name).toBe("mock");
  });

  it("produces a SemanticAsset with matching dimensions", async () => {
    const provider = createMockSegmentationProvider();
    const image = makeImage();

    const semantic = await provider.segment(image);

    expect(semantic.type).toBe("semantic");
    expect(semantic.dimensions).toEqual(DIMS);
    expect(semantic.mimeType).toBe("application/octet-stream");
  });

  it("records the source image id and model in metadata fields", async () => {
    const provider = createMockSegmentationProvider();
    const semantic = await provider.segment(makeImage("source-id-42"));

    expect(semantic.sourceImageId).toBe("source-id-42");
    expect(semantic.model).toBe("mock");
    expect(semantic.metadata["provider"]).toBe("mock");
  });

  it("exposes the canonical class list", async () => {
    const provider = createMockSegmentationProvider();
    const semantic = await provider.segment(makeImage());

    expect(semantic.classes).toEqual([...DEFAULT_SEMANTIC_CLASSES]);
  });

  it("produces a class map sized width * height", async () => {
    const provider = createMockSegmentationProvider();
    const semantic = await provider.segment(makeImage());

    expect(semantic.masks.classMap).toBeInstanceOf(Uint8Array);
    expect(semantic.masks.classMap.length).toBe(DIMS.width * DIMS.height);
  });

  it("produces deterministic output for the same image id", async () => {
    const provider = createMockSegmentationProvider();
    const a = await provider.segment(makeImage("abc-001"));
    const b = await provider.segment(makeImage("abc-001"));

    expect(a.confidence).toEqual(b.confidence);
    expect(a.processingTime).toEqual(b.processingTime);
    expect(a.masks.regionCount).toEqual(b.masks.regionCount);
    expect(Array.from(a.masks.classMap)).toEqual(Array.from(b.masks.classMap));
  });

  it("produces different confidence/regions for different image ids", async () => {
    const provider = createMockSegmentationProvider();
    const a = await provider.segment(makeImage("image-A-001"));
    const b = await provider.segment(makeImage("image-B-001"));

    expect(a.confidence).not.toBe(b.confidence);
  });

  it("computes region statistics that sum to the class map counts", async () => {
    const provider = createMockSegmentationProvider();
    const semantic = await provider.segment(makeImage());

    const counts = new Array<number>(semantic.classes.length).fill(0);
    for (const value of semantic.masks.classMap) {
      counts[value] = (counts[value] ?? 0) + 1;
    }
    const regionTotal = semantic.masks.regions.reduce((sum, r) => sum + r.pixelCount, 0);
    expect(regionTotal).toBe(semantic.masks.classMap.length);
    expect(semantic.masks.regionCount).toBe(semantic.masks.regions.length);
  });

  it("confidence and per-region confidence are within [0, 1]", async () => {
    const provider = createMockSegmentationProvider();
    const semantic = await provider.segment(makeImage());

    expect(semantic.confidence).toBeGreaterThanOrEqual(0);
    expect(semantic.confidence).toBeLessThanOrEqual(1);
    for (const region of semantic.masks.regions) {
      expect(region.coverage).toBeGreaterThanOrEqual(0);
      expect(region.coverage).toBeLessThanOrEqual(1);
      expect(region.confidence).toBeGreaterThanOrEqual(0);
      expect(region.confidence).toBeLessThanOrEqual(1);
    }
  });

  it("produces a validatable SemanticAsset", async () => {
    const provider = createMockSegmentationProvider();
    const semantic: SemanticAsset = await provider.segment(makeImage());

    const result = validateAsset(semantic);
    expect(result.ok).toBe(true);
  });

  it("returns an immutable (frozen) SemanticAsset", async () => {
    const provider = createMockSegmentationProvider();
    const semantic = await provider.segment(makeImage());

    expect(Object.isFrozen(semantic)).toBe(true);
    expect(Object.isFrozen(semantic.metadata)).toBe(true);
    expect(Object.isFrozen(semantic.dimensions)).toBe(true);
    expect(Object.isFrozen(semantic.masks)).toBe(true);
    expect(Object.isFrozen(semantic.masks.regions)).toBe(true);
  });

  it("adapts to varying image dimensions", async () => {
    const provider = createMockSegmentationProvider();
    const small = await provider.segment(makeImage("s", { width: 64, height: 64 }));
    const large = await provider.segment(makeImage("l", { width: 1920, height: 1080 }));

    expect(small.dimensions).toEqual({ width: 64, height: 64 });
    expect(large.dimensions).toEqual({ width: 1920, height: 1080 });
    expect(large.masks.classMap.length).toBe(1920 * 1080);
  });
});

describe("semantic overlay rendering", () => {
  it("exposes the canonical color mapping for each class", () => {
    expect(SEMANTIC_OVERLAY_COLORS["building"]).toEqual([30, 90, 235, 255]);
    expect(SEMANTIC_OVERLAY_COLORS["sky"]).toEqual([0, 220, 240, 255]);
    expect(SEMANTIC_OVERLAY_COLORS["ground"]).toEqual([150, 95, 50, 255]);
    expect(SEMANTIC_OVERLAY_COLORS["vegetation"]).toEqual([40, 180, 60, 255]);
  });

  it("getSemanticClassColor resolves known labels", () => {
    expect(getSemanticClassColor("sky")).toEqual(SEMANTIC_OVERLAY_COLORS["sky"]);
  });

  it("getSemanticClassColor falls back for unknown labels", () => {
    const color = getSemanticClassColor("unknown-class");
    expect(color[3]).toBe(255);
  });

  it("renderSemanticOverlayRgba produces an RGBA buffer of the right size", async () => {
    const provider = createMockSegmentationProvider();
    const semantic = await provider.segment(makeImage("overlay-1", { width: 8, height: 4 }));
    const overlay = renderSemanticOverlayRgba(semantic);

    expect(overlay.width).toBe(8);
    expect(overlay.height).toBe(4);
    expect(overlay.rgba.length).toBe(8 * 4 * 4);
  });

  it("colors each pixel according to its class label", async () => {
    const provider = createMockSegmentationProvider();
    const semantic = await provider.segment(makeImage("overlay-2", { width: 3, height: 3 }));
    const overlay = renderSemanticOverlayRgba(semantic);

    for (let i = 0; i < semantic.masks.classMap.length; i++) {
      const classIndex = semantic.masks.classMap[i] ?? 0;
      const label = semantic.classes[classIndex] ?? "";
      const [r, g, b, a] = getSemanticClassColor(label);
      const offset = i * 4;
      expect(overlay.rgba[offset]).toBe(r);
      expect(overlay.rgba[offset + 1]).toBe(g);
      expect(overlay.rgba[offset + 2]).toBe(b);
      expect(overlay.rgba[offset + 3]).toBe(a);
    }
  });

  it("is deterministic for the same asset", async () => {
    const provider = createMockSegmentationProvider();
    const semantic = await provider.segment(makeImage("overlay-3", { width: 5, height: 5 }));
    const a = renderSemanticOverlayRgba(semantic);
    const b = renderSemanticOverlayRgba(semantic);
    expect(Array.from(a.rgba)).toEqual(Array.from(b.rgba));
  });
});
