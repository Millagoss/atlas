import type { SemanticMask, SemanticRegion } from "@atlas/shared";
import { mapAde20kToAtlasClassIndex, SEGFORMER_ATLAS_CLASSES } from "./constants.js";

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Convert `[1, numClasses, outH, outW]` logits into a resized Atlas `classMap`
 * and per-region confidence statistics.
 */
export function logitsToSemanticMask(
  logits: Float32Array,
  numClasses: number,
  outH: number,
  outW: number,
  targetWidth: number,
  targetHeight: number,
): { mask: SemanticMask; confidence: number } {
  const outPlane = outH * outW;
  const lowResClasses = new Uint8Array(outPlane);
  const lowResScores = new Float32Array(outPlane);

  for (let i = 0; i < outPlane; i++) {
    let bestClass = 0;
    let bestLogit = -Infinity;
    let secondLogit = -Infinity;

    for (let c = 0; c < numClasses; c++) {
      const val = logits[c * outPlane + i] ?? -Infinity;
      if (val > bestLogit) {
        secondLogit = bestLogit;
        bestLogit = val;
        bestClass = c;
      } else if (val > secondLogit) {
        secondLogit = val;
      }
    }

    lowResClasses[i] = mapAde20kToAtlasClassIndex(bestClass);
    // Margin-based sigmoid confidence proxy in [0.5, 0.99]
    const margin = Number.isFinite(secondLogit) ? Math.max(0, bestLogit - secondLogit) : 2;
    lowResScores[i] = Math.min(0.99, 1 / (1 + Math.exp(-margin)));
  }

  const totalPixels = targetWidth * targetHeight;
  const classMap = new Uint8Array(totalPixels);
  const classCounts = new Array<number>(SEGFORMER_ATLAS_CLASSES.length).fill(0);
  const classScoreSums = new Array<number>(SEGFORMER_ATLAS_CLASSES.length).fill(0);

  for (let y = 0; y < targetHeight; y++) {
    const srcY = Math.min(outH - 1, Math.floor((y / targetHeight) * outH));
    for (let x = 0; x < targetWidth; x++) {
      const srcX = Math.min(outW - 1, Math.floor((x / targetWidth) * outW));
      const srcIdx = srcY * outW + srcX;
      const cls = lowResClasses[srcIdx] ?? 0;
      const dstIdx = y * targetWidth + x;

      classMap[dstIdx] = cls;
      classCounts[cls] = (classCounts[cls] ?? 0) + 1;
      classScoreSums[cls] = (classScoreSums[cls] ?? 0) + (lowResScores[srcIdx] ?? 0.7);
    }
  }

  const regions: SemanticRegion[] = [];
  for (let idx = 0; idx < SEGFORMER_ATLAS_CLASSES.length; idx++) {
    const pixelCount = classCounts[idx] ?? 0;
    if (pixelCount === 0) continue;
    const label = SEGFORMER_ATLAS_CLASSES[idx] ?? "object";
    const avgScore = (classScoreSums[idx] ?? 0) / pixelCount;
    regions.push({
      classIndex: idx,
      label,
      pixelCount,
      coverage: round3(pixelCount / totalPixels),
      confidence: round3(Math.max(0.5, Math.min(0.99, avgScore))),
    });
  }

  let weightedConf = 0;
  let totalCov = 0;
  for (const r of regions) {
    weightedConf += r.confidence * r.coverage;
    totalCov += r.coverage;
  }
  const confidence = regions.length > 0 && totalCov > 0 ? round3(weightedConf / totalCov) : 0;

  return {
    mask: {
      classMap,
      regions: Object.freeze(regions),
      regionCount: regions.length,
    },
    confidence,
  };
}
