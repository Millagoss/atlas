// @atlas/ai-engine/segmentation — Semantic segmentation abstraction.
//
// The SegmentationProvider is the seam through which Atlas obtains a
// per-pixel semantic labelling of an image. The real production provider will
// run an ONNX segmentation model (out of scope here); this module ships a
// deterministic mock that exercises the complete pipeline end-to-end without
// any AI dependency, plus the debug overlay color mapping.

import type { ImageAsset, SemanticAsset, SemanticMask, SemanticRegion } from "@atlas/shared";
import { createSemanticAsset } from "@atlas/shared";

/**
 * Canonical semantic class palette used by the mock provider and the debug
 * overlay. The order is stable: class indices in the segmentation map index
 * into this array.
 */
export const DEFAULT_SEMANTIC_CLASSES = ["building", "sky", "ground", "vegetation"] as const;

/** Class index constants for {@link DEFAULT_SEMANTIC_CLASSES}. */
export const SEMANTIC_CLASS_BUILDING = 0 as const;
export const SEMANTIC_CLASS_SKY = 1 as const;
export const SEMANTIC_CLASS_GROUND = 2 as const;
export const SEMANTIC_CLASS_VEGETATION = 3 as const;

/**
 * Debug overlay color mapping (RGBA, 0–255) for each semantic class label.
 * Used by {@link renderSemanticOverlayRgba} to color regions for debugging.
 *
 *   Building    → Blue
 *   Sky         → Cyan
 *   Ground      → Brown
 *   Vegetation  → Green
 */
export const SEMANTIC_OVERLAY_COLORS: Readonly<
  Record<string, readonly [number, number, number, number]>
> = {
  building: [30, 90, 235, 255],
  sky: [0, 220, 240, 255],
  ground: [150, 95, 50, 255],
  vegetation: [40, 180, 60, 255],
  wall: [99, 102, 241, 255],
  floor: [180, 130, 80, 255],
  window: [56, 189, 248, 255],
  door: [245, 158, 11, 255],
  roof: [239, 68, 68, 255],
  fence: [217, 119, 6, 255],
  road: [71, 85, 105, 255],
  sidewalk: [148, 163, 184, 255],
  water: [14, 165, 233, 255],
  furniture: [168, 85, 247, 255],
  object: [128, 128, 128, 255],
};

/** Fallback color for class labels not present in {@link SEMANTIC_OVERLAY_COLORS}. */
export const SEMANTIC_OVERLAY_FALLBACK_COLOR: readonly [number, number, number, number] = [
  128, 128, 128, 255,
];

/**
 * Strategy that transforms an {@link ImageAsset} into a {@link SemanticAsset}.
 *
 * Implementations may be synchronous or asynchronous; consumers of the
 * interface always `await` the result. Atlas is intentionally not tied to a
 * specific segmentation model — any provider implementing this interface can be
 * substituted into the pipeline.
 */
export interface SegmentationProvider {
  /** Stable provider name (e.g. `"mock"`, `"segformer-b0"`). */
  readonly name: string;
  /** Produce a {@link SemanticAsset} describing the semantic map for `image`. */
  segment(image: ImageAsset): Promise<SemanticAsset>;
}

/**
 * Deterministic mock segmentation provider.
 *
 * Produces a {@link SemanticAsset} whose per-pixel class map is derived from
 * the image id and pixel position. The image is split into stable horizontal
 * bands (sky on top, ground at the bottom, building/vegetation in the middle)
 * so the output looks plausible without any inference. All statistics
 * (regions, confidence, processingTime) are derived deterministically from the
 * image id so tests can assert exact values without depending on timing or
 * randomness.
 */
export class MockSegmentationProvider implements SegmentationProvider {
  readonly name = "mock";
  private readonly classes: readonly string[];

  constructor(classes: readonly string[] = DEFAULT_SEMANTIC_CLASSES) {
    this.classes = [...classes];
  }

  segment(image: ImageAsset): Promise<SemanticAsset> {
    const { width, height } = image.dimensions;
    const seed = hashString(image.id);
    const classMap = generateDeterministicClassMap(width, height, seed, this.classes.length);
    const masks = computeSemanticMask(classMap, this.classes, seed);
    const confidence = computeOverallConfidence(masks.regions);
    const processingTime = round3(8 + (seed % 40));

    return Promise.resolve(
      createSemanticAsset({
        mimeType: "application/octet-stream",
        dimensions: { width, height },
        sourceImageId: image.id,
        model: "mock",
        classes: this.classes,
        masks,
        confidence,
        processingTime,
        metadata: {
          provider: "mock",
          deterministic: true,
          classCount: this.classes.length,
        },
      }),
    );
  }
}

/** Factory: create the default {@link MockSegmentationProvider}. */
export function createMockSegmentationProvider(
  classes: readonly string[] = DEFAULT_SEMANTIC_CLASSES,
): SegmentationProvider {
  return new MockSegmentationProvider(classes);
}

/**
 * Resolve the overlay color for a class label, falling back to gray when the
 * label is not in {@link SEMANTIC_OVERLAY_COLORS}.
 */
export function getSemanticClassColor(label: string): readonly [number, number, number, number] {
  return SEMANTIC_OVERLAY_COLORS[label] ?? SEMANTIC_OVERLAY_FALLBACK_COLOR;
}

/** Result of {@link renderSemanticOverlayRgba}. */
export interface SemanticOverlayImage {
  /** Pixel width of the overlay. */
  readonly width: number;
  /** Pixel height of the overlay. */
  readonly height: number;
  /** RGBA pixel buffer (length = width * height * 4), 0–255 per channel. */
  readonly rgba: Uint8ClampedArray;
}

/**
 * Render a debug overlay for a {@link SemanticAsset}.
 *
 * Each pixel is colored according to its semantic class via
 * {@link SEMANTIC_OVERLAY_COLORS}. The function is pure and DOM-free so it can
 * be unit-tested without a canvas; the Sandbox wraps the resulting buffer in
 * an `ImageData`/`<canvas>` for display.
 */
export function renderSemanticOverlayRgba(asset: SemanticAsset): SemanticOverlayImage {
  const { width, height } = asset.dimensions;
  const { classMap } = asset.masks;
  const rgba = new Uint8ClampedArray(width * height * 4);

  for (let i = 0; i < classMap.length; i++) {
    const classIndex = classMap[i] ?? 0;
    const label = asset.classes[classIndex] ?? "";
    const [r, g, b, a] = getSemanticClassColor(label);
    const offset = i * 4;
    rgba[offset] = r;
    rgba[offset + 1] = g;
    rgba[offset + 2] = b;
    rgba[offset + 3] = a;
  }

  return { width, height, rgba };
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** Simple, dependency-free string hash for deterministic pseudo-data. */
function hashString(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = (h * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Generate a deterministic per-pixel class map.
 *
 * The image is divided into horizontal bands whose boundaries shift slightly
 * with the seed, so different image ids produce visibly different (but stable)
 * labellings. Sky occupies the top band, ground the bottom band, and the
 * middle is split between building and vegetation based on the x coordinate.
 */
function generateDeterministicClassMap(
  width: number,
  height: number,
  seed: number,
  classCount: number,
): Uint8Array {
  const classMap = new Uint8Array(width * height);
  if (classCount === 0) return classMap;

  const skyEnd = 0.3 + (seed % 100) / 1000;
  const groundStart = 0.7 - (seed % 80) / 1000;
  const vegetationThreshold = 0.55 + (seed % 40) / 100;

  for (let y = 0; y < height; y++) {
    const v = y / Math.max(height - 1, 1);
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const u = x / Math.max(width - 1, 1);

      let classIndex: number;
      if (v < skyEnd) {
        classIndex = classIndexFor("sky");
      } else if (v >= groundStart) {
        classIndex = classIndexFor("ground");
      } else {
        const mid = (u + (seed % 30) / 100) % 1;
        classIndex =
          mid < vegetationThreshold ? classIndexFor("building") : classIndexFor("vegetation");
      }

      // Clamp to the available class range so custom class sets still validate.
      classMap[i] = Math.min(classIndex, classCount - 1);
    }
  }
  return classMap;
}

/** Resolve a label to its index in {@link DEFAULT_SEMANTIC_CLASSES}. */
function classIndexFor(label: string): number {
  switch (label) {
    case "building":
      return SEMANTIC_CLASS_BUILDING;
    case "sky":
      return SEMANTIC_CLASS_SKY;
    case "ground":
      return SEMANTIC_CLASS_GROUND;
    case "vegetation":
      return SEMANTIC_CLASS_VEGETATION;
    default:
      return 0;
  }
}

/** Derive the {@link SemanticMask} (regions + counts) from a class map. */
function computeSemanticMask(
  classMap: Uint8Array,
  classes: readonly string[],
  seed: number,
): SemanticMask {
  const counts = new Array<number>(classes.length).fill(0);
  for (const value of classMap) {
    const idx = value;
    counts[idx] = (counts[idx] ?? 0) + 1;
  }

  const total = classMap.length;
  const regions: SemanticRegion[] = [];
  for (let idx = 0; idx < classes.length; idx++) {
    const pixelCount = counts[idx] ?? 0;
    if (pixelCount === 0) continue;
    const label = classes[idx] ?? `class-${String(idx)}`;
    regions.push({
      classIndex: idx,
      label,
      pixelCount,
      coverage: round3(pixelCount / total),
      confidence: regionConfidence(idx, seed),
    });
  }

  return {
    classMap,
    regions: Object.freeze(regions),
    regionCount: regions.length,
  };
}

/** Deterministic per-region confidence in [0.6, 0.99]. */
function regionConfidence(classIndex: number, seed: number): number {
  const base = 0.6 + ((seed >> (classIndex + 1)) % 40) / 100;
  return round3(Math.max(0.6, Math.min(0.99, base)));
}

/** Coverage-weighted overall confidence across all regions. */
function computeOverallConfidence(regions: readonly SemanticRegion[]): number {
  if (regions.length === 0) return 0;
  let weighted = 0;
  let totalCoverage = 0;
  for (const region of regions) {
    weighted += region.confidence * region.coverage;
    totalCoverage += region.coverage;
  }
  return round3(totalCoverage > 0 ? weighted / totalCoverage : 0);
}
