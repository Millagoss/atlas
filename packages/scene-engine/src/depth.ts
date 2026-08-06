// @atlas/scene-engine/depth — Shared normalized-depth resolution.
//
// Both the spatial-scene builder and the scene analyzer need the same
// deterministic fallback when a DepthAsset lacks a usable normalizedDepth
// buffer. Keeping one helper here avoids drift between those stages.

import type { DepthAsset } from "@atlas/shared";
import { createFlatDepthBuffer, readNormalizedDepth } from "./mesh.js";

/** True when every sample is finite and in [0, 1]. */
function isValidNormalizedDepth(buffer: Float32Array): boolean {
  for (const value of buffer) {
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      return false;
    }
  }
  return true;
}

/**
 * Resolve a per-pixel normalized depth buffer from a {@link DepthAsset}.
 *
 * Prefers `metadata.normalizedDepth` when present, correctly sized, and every
 * sample is finite in [0, 1]. Otherwise falls back to a flat buffer derived
 * from `metadata.meanDepth` (clamped to [0, 1] after dividing by 10), or 0.5
 * when mean is unavailable. Invalid buffers are replaced wholesale — samples
 * are never clamped individually.
 */
export function resolveNormalizedDepth(depth: DepthAsset): Float32Array {
  const fromAsset = readNormalizedDepth(depth.metadata["normalizedDepth"], depth.dimensions);
  if (fromAsset && isValidNormalizedDepth(fromAsset)) return fromAsset;

  const mean = depth.metadata["meanDepth"];
  const fallbackValue =
    typeof mean === "number" && Number.isFinite(mean) ? Math.max(0, Math.min(1, mean / 10)) : 0.5;
  return createFlatDepthBuffer(depth.dimensions, fallbackValue);
}
