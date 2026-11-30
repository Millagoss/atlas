import type { SpatialScene } from "@atlas/shared";
import { dimensionsFromBounds } from "./framing.js";

export interface OrientationIssue {
  readonly code: string;
  readonly message: string;
}

export interface OrientationValidationResult {
  readonly valid: boolean;
  readonly issues: readonly OrientationIssue[];
}

function readVec3(value: unknown): { x: number; y: number; z: number } | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v["x"] !== "number" || typeof v["y"] !== "number" || typeof v["z"] !== "number") {
    return null;
  }
  return { x: v["x"], y: v["y"], z: v["z"] };
}

function meanNormalZ(normals: unknown): number | null {
  if (!Array.isArray(normals) || normals.length < 3) return null;
  let sum = 0;
  let count = 0;
  for (let i = 2; i < normals.length; i += 3) {
    const nz = normals[i] as unknown;
    if (typeof nz === "number") {
      sum += nz;
      count++;
    }
  }
  return count > 0 ? sum / count : null;
}

/**
 * Validate the spatial scene → viewer orientation chain without modifying mesh generation.
 *
 * Checks aspect ratio consistency, vertical axis direction, and front-face bias.
 */
export function validateSceneOrientation(scene: SpatialScene): OrientationValidationResult {
  const issues: OrientationIssue[] = [];
  const meta = scene.metadata;
  const isReconstructedScene = Boolean(
    meta["splatBytes"] ??
    meta["splatUrl"] ??
    meta["glbBytes"] ??
    meta["glbUrl"] ??
    meta["meshAssetId"],
  );
  const min = readVec3(meta["meshBoundsMin"]);
  const max = readVec3(meta["meshBoundsMax"]);

  if (isReconstructedScene) {
    if (min && max && (max.x <= min.x || max.y <= min.y || max.z <= min.z)) {
      issues.push({
        code: "degenerate-bounds",
        message: "Reconstructed 3D bounding box is degenerate",
      });
    }
    return { valid: issues.length === 0, issues };
  }

  if (!min || !max) {
    issues.push({
      code: "missing-bounds",
      message: "Mesh bounding box metadata is missing",
    });
    return { valid: false, issues };
  }

  const bounds = dimensionsFromBounds(min, max);
  const imageAspect = scene.dimensions.width / Math.max(scene.dimensions.height, 1);
  const meshAspect = bounds.width / Math.max(bounds.height, 0.001);

  if (Math.abs(imageAspect - meshAspect) > 0.05) {
    issues.push({
      code: "aspect-mismatch",
      message: `Image aspect ${imageAspect.toFixed(2)} does not match mesh aspect ${meshAspect.toFixed(2)}`,
    });
  }

  if (max.y <= min.y) {
    issues.push({
      code: "inverted-y",
      message: "Mesh Y axis is not oriented top-up",
    });
  }

  if (max.x - min.x < 0.001 || max.y - min.y < 0.001) {
    issues.push({
      code: "degenerate-bounds",
      message: "Mesh bounding box is degenerate on X or Y",
    });
  }

  const meanNz = meanNormalZ(meta["meshNormals"]);
  if (meanNz !== null && meanNz < 0) {
    issues.push({
      code: "back-facing",
      message: "Mesh normals predominantly face away from the camera (-Z)",
    });
  }

  const widthSpan = max.x - min.x;
  const centerX = (min.x + max.x) / 2;
  if (Math.abs(centerX) > widthSpan * 0.1) {
    issues.push({
      code: "horizontal-offset",
      message: "Mesh is horizontally off-center, possible mirroring",
    });
  }

  return { valid: issues.length === 0, issues };
}

export function formatOrientationResult(result: OrientationValidationResult): string {
  if (result.valid) return "passed";
  return `failed: ${result.issues.map((i) => i.code).join(", ")}`;
}
