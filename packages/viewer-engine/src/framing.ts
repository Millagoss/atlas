const DEG2RAD = Math.PI / 180;

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface BoundingBoxDimensions {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
}

export interface FramingParams {
  readonly center: Vec3;
  readonly size: BoundingBoxDimensions;
  readonly distance: number;
  readonly phi: number;
  readonly theta: number;
}

/** Default inspection angles: classic isometric 3/4 perspective with clear depth silhouette. */
export const DEFAULT_FRAMING_PHI = 65 * DEG2RAD;
export const DEFAULT_FRAMING_THETA = 38 * DEG2RAD;

export const FRAMING_PADDING = 1.25;

export function dimensionsFromBounds(min: Vec3, max: Vec3): BoundingBoxDimensions {
  return {
    width: max.x - min.x,
    height: max.y - min.y,
    depth: max.z - min.z,
  };
}

export function centerFromBounds(min: Vec3, max: Vec3): Vec3 {
  return {
    x: (min.x + max.x) / 2,
    y: (min.y + max.y) / 2,
    z: (min.z + max.z) / 2,
  };
}

/**
 * Compute camera distance that fits a bounding box in a perspective viewport.
 * Accounts for both vertical and horizontal FOV constraints.
 */
export function computeFitDistance(
  size: BoundingBoxDimensions,
  fovDeg: number,
  viewportAspect: number,
  padding = FRAMING_PADDING,
): number {
  const fov = fovDeg * DEG2RAD;
  const halfFovTan = Math.tan(fov / 2);

  const distForHeight = size.height / (2 * halfFovTan);
  const distForWidth = size.width / (2 * halfFovTan * Math.max(viewportAspect, 0.01));
  const distForDepth = size.depth / 2;

  const base = Math.max(distForHeight, distForWidth, distForDepth, 0.5);
  return base * padding;
}

export function computeFramingParams(
  min: Vec3,
  max: Vec3,
  fovDeg: number,
  viewportAspect: number,
  phi = DEFAULT_FRAMING_PHI,
  theta = DEFAULT_FRAMING_THETA,
): FramingParams {
  const size = dimensionsFromBounds(min, max);
  const center = centerFromBounds(min, max);
  const distance = computeFitDistance(size, fovDeg, viewportAspect);

  return { center, size, distance, phi, theta };
}
