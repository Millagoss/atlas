// @atlas/scene-engine/analysis — Connected-region scene analysis.
//
// Converts a SemanticAsset class map + DepthAsset into a SceneAnalysisAsset
// of connected components with normalized geometry and depth statistics.
// Independent of AI model code and of SpatialScene construction.

import type {
  AnalyzedSemanticRegion,
  DepthAsset,
  ImageAsset,
  SceneAnalysisAsset,
  SemanticAsset,
} from "@atlas/shared";
import { createSceneAnalysisAsset } from "@atlas/shared";
import { resolveNormalizedDepth } from "./depth.js";

/**
 * Strategy that analyzes semantic + depth evidence into connected regions.
 */
export interface SceneAnalyzer {
  analyze(
    image: ImageAsset,
    depth: DepthAsset,
    semantic: SemanticAsset,
  ): Promise<SceneAnalysisAsset>;
}

interface Accumulator {
  classIndex: number;
  componentIndex: number;
  pixelCount: number;
  sumX: number;
  sumY: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  depthMin: number;
  depthMax: number;
  depthSum: number;
}

function dimensionsMatch(
  a: { width: number; height: number },
  b: { width: number; height: number },
): boolean {
  return a.width === b.width && a.height === b.height;
}

/**
 * Default deterministic scene analyzer.
 */
export class DefaultSceneAnalyzer implements SceneAnalyzer {
  analyze(
    image: ImageAsset,
    depth: DepthAsset,
    semantic: SemanticAsset,
  ): Promise<SceneAnalysisAsset> {
    const start = Date.now();

    if (!dimensionsMatch(image.dimensions, depth.dimensions)) {
      return Promise.reject(
        new Error(
          `Dimension mismatch: image ${String(image.dimensions.width)}x${String(image.dimensions.height)} vs depth ${String(depth.dimensions.width)}x${String(depth.dimensions.height)}`,
        ),
      );
    }
    if (!dimensionsMatch(image.dimensions, semantic.dimensions)) {
      return Promise.reject(
        new Error(
          `Dimension mismatch: image ${String(image.dimensions.width)}x${String(image.dimensions.height)} vs semantic ${String(semantic.dimensions.width)}x${String(semantic.dimensions.height)}`,
        ),
      );
    }
    if (semantic.sourceImageId !== image.id) {
      return Promise.reject(
        new Error(
          `Semantic lineage mismatch: semantic.sourceImageId=${semantic.sourceImageId} image.id=${image.id}`,
        ),
      );
    }
    const depthSource = depth.metadata["sourceImageId"];
    if (typeof depthSource === "string" && depthSource !== image.id) {
      return Promise.reject(
        new Error(
          `Depth lineage mismatch: depth.metadata.sourceImageId=${depthSource} image.id=${image.id}`,
        ),
      );
    }

    const { width, height } = image.dimensions;
    const expectedLength = width * height;
    const classMap = semantic.masks.classMap;
    if (classMap.length !== expectedLength) {
      return Promise.reject(
        new Error(
          `Invalid class-map length: expected ${String(expectedLength)}, got ${String(classMap.length)}`,
        ),
      );
    }

    const normalizedDepth = resolveNormalizedDepth(depth);
    const visited = new Uint8Array(expectedLength);
    const componentCounts = new Map<number, number>();
    const accumulators: Accumulator[] = [];

    // Confidence by classIndex from semantic.masks.regions; fall back to asset-level.
    const confidenceByClass = new Map<number, number>();
    for (const region of semantic.masks.regions) {
      confidenceByClass.set(region.classIndex, region.confidence);
    }

    for (let i = 0; i < expectedLength; i++) {
      if (visited[i] !== 0) continue;

      const classIndex = classMap[i] ?? 0;
      const componentIndex = componentCounts.get(classIndex) ?? 0;
      componentCounts.set(classIndex, componentIndex + 1);

      const acc: Accumulator = {
        classIndex,
        componentIndex,
        pixelCount: 0,
        sumX: 0,
        sumY: 0,
        minX: width,
        minY: height,
        maxX: -1,
        maxY: -1,
        depthMin: Number.POSITIVE_INFINITY,
        depthMax: Number.NEGATIVE_INFINITY,
        depthSum: 0,
      };

      // ponytail: four-neighbor only, no noise filter; 8-neigh / min-size later if real models need it.
      const stack: number[] = [i];
      visited[i] = 1;

      while (stack.length > 0) {
        const idx = stack.pop();
        if (idx === undefined) break;
        const x = idx % width;
        const y = (idx / width) | 0;

        acc.pixelCount += 1;
        acc.sumX += x;
        acc.sumY += y;
        if (x < acc.minX) acc.minX = x;
        if (y < acc.minY) acc.minY = y;
        if (x > acc.maxX) acc.maxX = x;
        if (y > acc.maxY) acc.maxY = y;

        const d = normalizedDepth[idx] ?? 0;
        if (d < acc.depthMin) acc.depthMin = d;
        if (d > acc.depthMax) acc.depthMax = d;
        acc.depthSum += d;

        if (x > 0) {
          const n = idx - 1;
          if (visited[n] === 0 && classMap[n] === classIndex) {
            visited[n] = 1;
            stack.push(n);
          }
        }
        if (x + 1 < width) {
          const n = idx + 1;
          if (visited[n] === 0 && classMap[n] === classIndex) {
            visited[n] = 1;
            stack.push(n);
          }
        }
        if (y > 0) {
          const n = idx - width;
          if (visited[n] === 0 && classMap[n] === classIndex) {
            visited[n] = 1;
            stack.push(n);
          }
        }
        if (y + 1 < height) {
          const n = idx + width;
          if (visited[n] === 0 && classMap[n] === classIndex) {
            visited[n] = 1;
            stack.push(n);
          }
        }
      }

      accumulators.push(acc);
    }

    const invW = 1 / width;
    const invH = 1 / height;
    const totalPixels = expectedLength;

    const regions: AnalyzedSemanticRegion[] = accumulators.map((acc) => {
      const label = semantic.classes[acc.classIndex] ?? `class-${String(acc.classIndex)}`;
      const confidence = confidenceByClass.get(acc.classIndex) ?? semantic.confidence;
      const meanDepth = acc.depthSum / acc.pixelCount;

      return {
        id: `${semantic.id}:region:${String(acc.classIndex)}:${String(acc.componentIndex)}`,
        classIndex: acc.classIndex,
        label,
        componentIndex: acc.componentIndex,
        pixelCount: acc.pixelCount,
        coverage: acc.pixelCount / totalPixels,
        confidence,
        bounds: {
          x: acc.minX * invW,
          y: acc.minY * invH,
          width: (acc.maxX - acc.minX + 1) * invW,
          height: (acc.maxY - acc.minY + 1) * invH,
        },
        centroid: {
          x: (acc.sumX / acc.pixelCount + 0.5) * invW,
          y: (acc.sumY / acc.pixelCount + 0.5) * invH,
        },
        depth: {
          min: acc.depthMin,
          max: acc.depthMax,
          mean: meanDepth,
        },
      };
    });

    regions.sort((a, b) => {
      if (a.classIndex !== b.classIndex) return a.classIndex - b.classIndex;
      return a.componentIndex - b.componentIndex;
    });

    return Promise.resolve(
      createSceneAnalysisAsset({
        mimeType: "application/json",
        dimensions: image.dimensions,
        sourceImageId: image.id,
        sourceDepthId: depth.id,
        sourceSemanticId: semantic.id,
        regions,
        processingTime: Date.now() - start,
      }),
    );
  }
}

/** Factory: create the default {@link SceneAnalyzer}. */
export function createSceneAnalyzer(): SceneAnalyzer {
  return new DefaultSceneAnalyzer();
}
