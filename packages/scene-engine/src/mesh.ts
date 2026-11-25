import type { Dimensions } from "@atlas/shared";

/** Maximum segment count along the longest image dimension. */
export const MESH_RESOLUTION_TIERS = [
  { maxImageDim: 720, maxSegments: 128 },
  { maxImageDim: 1440, maxSegments: 256 },
  { maxImageDim: Infinity, maxSegments: 512 },
] as const;

export interface MeshResolution {
  readonly segmentsX: number;
  readonly segmentsY: number;
}

export interface BoundingBox {
  readonly min: { readonly x: number; readonly y: number; readonly z: number };
  readonly max: { readonly x: number; readonly y: number; readonly z: number };
}

export interface MeshGeometryData {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
  readonly resolution: MeshResolution;
  readonly vertexCount: number;
  readonly triangleCount: number;
  readonly bounds: BoundingBox;
}

export interface AdaptiveMeshOptions {
  readonly dimensions: Dimensions;
  readonly normalizedDepth: Float32Array;
  readonly verticalScale?: number;
}

export const DEFAULT_VERTICAL_SCALE = 0.65;

/** Select the maximum segment count for the longest image dimension. */
export function selectMaxMeshSegments(maxImageDim: number): number {
  for (const tier of MESH_RESOLUTION_TIERS) {
    if (maxImageDim <= tier.maxImageDim) {
      return tier.maxSegments;
    }
  }
  return MESH_RESOLUTION_TIERS[MESH_RESOLUTION_TIERS.length - 1]?.maxSegments ?? 512;
}

/** Compute mesh segment counts that preserve the source image aspect ratio. */
export function computeMeshResolution(dimensions: Dimensions): MeshResolution {
  const { width, height } = dimensions;
  const maxDim = Math.max(width, height, 1);
  const maxSegments = selectMaxMeshSegments(maxDim);

  if (width >= height) {
    const segmentsX = maxSegments;
    const segmentsY = Math.max(1, Math.round((maxSegments * height) / width));
    return { segmentsX, segmentsY };
  }

  const segmentsY = maxSegments;
  const segmentsX = Math.max(1, Math.round((maxSegments * width) / height));
  return { segmentsX, segmentsY };
}

function sampleDepth(
  depth: Float32Array,
  width: number,
  height: number,
  u: number,
  v: number,
): number {
  const x = Math.min(Math.floor(u * width), width - 1);
  const y = Math.min(Math.floor(v * height), height - 1);
  return depth[y * width + x] ?? 0;
}

/** Compute an axis-aligned bounding box from interleaved xyz positions. */
export function computeBoundingBox(positions: Float32Array): BoundingBox {
  if (positions.length < 3) {
    return {
      min: { x: 0, y: 0, z: 0 },
      max: { x: 0, y: 0, z: 0 },
    };
  }

  let minX = positions[0] ?? 0;
  let minY = positions[1] ?? 0;
  let minZ = positions[2] ?? 0;
  let maxX = minX;
  let maxY = minY;
  let maxZ = minZ;

  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i] ?? 0;
    const y = positions[i + 1] ?? 0;
    const z = positions[i + 2] ?? 0;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  return {
    min: { x: minX, y: minY, z: minZ },
    max: { x: maxX, y: maxY, z: maxZ },
  };
}

function computeVertexNormals(
  positions: Float32Array,
  indices: Uint32Array,
  vertexCount: number,
): Float32Array {
  const normals = new Float32Array(vertexCount * 3);

  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i] ?? 0;
    const ib = indices[i + 1] ?? 0;
    const ic = indices[i + 2] ?? 0;

    const ax = positions[ia * 3] ?? 0;
    const ay = positions[ia * 3 + 1] ?? 0;
    const az = positions[ia * 3 + 2] ?? 0;
    const bx = positions[ib * 3] ?? 0;
    const by = positions[ib * 3 + 1] ?? 0;
    const bz = positions[ib * 3 + 2] ?? 0;
    const cx = positions[ic * 3] ?? 0;
    const cy = positions[ic * 3 + 1] ?? 0;
    const cz = positions[ic * 3 + 2] ?? 0;

    const abx = bx - ax;
    const aby = by - ay;
    const abz = bz - az;
    const acx = cx - ax;
    const acy = cy - ay;
    const acz = cz - az;

    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;

    normals[ia * 3] = (normals[ia * 3] ?? 0) + nx;
    normals[ia * 3 + 1] = (normals[ia * 3 + 1] ?? 0) + ny;
    normals[ia * 3 + 2] = (normals[ia * 3 + 2] ?? 0) + nz;
    normals[ib * 3] = (normals[ib * 3] ?? 0) + nx;
    normals[ib * 3 + 1] = (normals[ib * 3 + 1] ?? 0) + ny;
    normals[ib * 3 + 2] = (normals[ib * 3 + 2] ?? 0) + nz;
    normals[ic * 3] = (normals[ic * 3] ?? 0) + nx;
    normals[ic * 3 + 1] = (normals[ic * 3 + 1] ?? 0) + ny;
    normals[ic * 3 + 2] = (normals[ic * 3 + 2] ?? 0) + nz;
  }

  for (let i = 0; i < vertexCount; i++) {
    const nx = normals[i * 3] ?? 0;
    const ny = normals[i * 3 + 1] ?? 0;
    const nz = normals[i * 3 + 2] ?? 0;
    const len = Math.hypot(nx, ny, nz) || 1;
    normals[i * 3] = nx / len;
    normals[i * 3 + 1] = ny / len;
    normals[i * 3 + 2] = nz / len;
  }

  return normals;
}

/**
 * Generate an adaptive displaced mesh from a normalized depth map.
 *
 * Geometry preserves the source image aspect ratio and displaces vertices
 * along Z using clamped normalized depth values.
 */
export function generateAdaptiveMesh(options: AdaptiveMeshOptions): MeshGeometryData {
  const { dimensions, normalizedDepth } = options;
  const verticalScale = options.verticalScale ?? DEFAULT_VERTICAL_SCALE;
  const { width, height } = dimensions;
  const resolution = computeMeshResolution(dimensions);
  const { segmentsX, segmentsY } = resolution;

  const cols = segmentsX + 1;
  const rows = segmentsY + 1;
  const vertexCount = cols * rows;
  const positions = new Float32Array(vertexCount * 3);
  const indices = new Uint32Array(segmentsX * segmentsY * 6);

  const aspect = width / Math.max(height, 1);
  const planeWidth = aspect;
  const planeHeight = 1;

  let vertexIndex = 0;
  for (let row = 0; row < rows; row++) {
    const v = row / segmentsY;
    const py = (0.5 - v) * planeHeight;

    for (let col = 0; col < cols; col++) {
      const u = col / segmentsX;
      const px = (u - 0.5) * planeWidth;
      const depth = sampleDepth(normalizedDepth, width, height, u, v);
      const clampedDepth = Math.max(0, Math.min(1, depth));
      const pz = (clampedDepth - 0.5) * verticalScale;

      positions[vertexIndex * 3] = px;
      positions[vertexIndex * 3 + 1] = py;
      positions[vertexIndex * 3 + 2] = pz;
      vertexIndex++;
    }
  }

  let indexOffset = 0;
  for (let row = 0; row < segmentsY; row++) {
    for (let col = 0; col < segmentsX; col++) {
      const a = row * cols + col;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;

      indices[indexOffset++] = a;
      indices[indexOffset++] = c;
      indices[indexOffset++] = b;
      indices[indexOffset++] = b;
      indices[indexOffset++] = c;
      indices[indexOffset++] = d;
    }
  }

  const normals = computeVertexNormals(positions, indices, vertexCount);
  const bounds = computeBoundingBox(positions);

  return {
    positions,
    normals,
    indices,
    resolution,
    vertexCount,
    triangleCount: indices.length / 3,
    bounds,
  };
}

/** Read normalized depth values from a DepthAsset metadata record. */
export function readNormalizedDepth(
  depthValues: unknown,
  dimensions: Dimensions,
): Float32Array | null {
  const expectedLength = dimensions.width * dimensions.height;
  if (depthValues instanceof Float32Array && depthValues.length === expectedLength) {
    return depthValues;
  }
  if (Array.isArray(depthValues) && depthValues.length === expectedLength) {
    return new Float32Array(depthValues);
  }
  return null;
}

/** Build a flat normalized depth buffer when no depth data is available. */
export function createFlatDepthBuffer(dimensions: Dimensions, value = 0.5): Float32Array {
  return new Float32Array(dimensions.width * dimensions.height).fill(value);
}

/** Configuration for depth layer thresholds. */
export interface LayerThresholds {
  readonly foreground: { readonly min: number; readonly max: number };
  readonly midground: { readonly min: number; readonly max: number };
  readonly background: { readonly min: number; readonly max: number };
}

/** Default layer thresholds: foreground (0-0.3), midground (0.3-0.7), background (0.7-1.0). */
export const DEFAULT_LAYER_THRESHOLDS: LayerThresholds = {
  foreground: { min: 0.0, max: 0.3 },
  midground: { min: 0.3, max: 0.7 },
  background: { min: 0.7, max: 1.0 },
};

/** Layer name type. */
export type LayerName = "foreground" | "midground" | "background";

/** Layer geometry with stats. */
export interface LayerGeometryData extends MeshGeometryData {
  readonly layerName: LayerName;
  readonly depthRange: { readonly min: number; readonly max: number };
  readonly zOffset: number;
}

/** Options for multi-layer mesh generation. */
export interface MultiLayerMeshOptions extends AdaptiveMeshOptions {
  readonly thresholds?: LayerThresholds;
  readonly layerSpacing?: number;
}

/** Result of multi-layer mesh generation. */
export interface MultiLayerMeshResult {
  readonly layers: readonly LayerGeometryData[];
  readonly totalVertexCount: number;
  readonly totalTriangleCount: number;
  readonly generationTimeMs: number;
}

/** Classify a depth value into a layer. */
export function classifyDepthToLayer(depth: number, thresholds: LayerThresholds): LayerName | null {
  const clamped = Math.max(0, Math.min(1, depth));
  if (clamped >= thresholds.foreground.min && clamped < thresholds.foreground.max) {
    return "foreground";
  }
  if (clamped >= thresholds.midground.min && clamped < thresholds.midground.max) {
    return "midground";
  }
  if (clamped >= thresholds.background.min && clamped <= thresholds.background.max) {
    return "background";
  }
  return null;
}

/** Generate mesh for a single depth layer. */
export function generateLayerMesh(
  options: AdaptiveMeshOptions,
  layerName: LayerName,
  depthRange: { readonly min: number; readonly max: number },
  zOffset: number,
): LayerGeometryData | null {
  const { dimensions, normalizedDepth } = options;
  const verticalScale = options.verticalScale ?? DEFAULT_VERTICAL_SCALE;
  const { width, height } = dimensions;
  const resolution = computeMeshResolution(dimensions);
  const { segmentsX, segmentsY } = resolution;

  const cols = segmentsX + 1;
  const rows = segmentsY + 1;
  const aspect = width / Math.max(height, 1);
  const planeWidth = aspect;
  const planeHeight = 1;

  const tempPositions: number[] = [];
  const vertexIndexMap = new Map<number, number>();

  for (let row = 0; row < rows; row++) {
    const v = row / segmentsY;
    const py = (0.5 - v) * planeHeight;

    for (let col = 0; col < cols; col++) {
      const u = col / segmentsX;
      const px = (u - 0.5) * planeWidth;
      const depth = sampleDepth(normalizedDepth, width, height, u, v);
      const clampedDepth = Math.max(0, Math.min(1, depth));

      if (clampedDepth >= depthRange.min && clampedDepth < depthRange.max + 0.001) {
        const originalIndex = row * cols + col;
        const newIndex = tempPositions.length / 3;
        vertexIndexMap.set(originalIndex, newIndex);

        const pz = (clampedDepth - 0.5) * verticalScale + zOffset;
        tempPositions.push(px, py, pz);
      }
    }
  }

  if (tempPositions.length === 0) {
    return null;
  }

  const tempIndices: number[] = [];
  for (let row = 0; row < segmentsY; row++) {
    for (let col = 0; col < segmentsX; col++) {
      const a = row * cols + col;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;

      const ia = vertexIndexMap.get(a);
      const ib = vertexIndexMap.get(b);
      const ic = vertexIndexMap.get(c);
      const id = vertexIndexMap.get(d);

      if (ia !== undefined && ib !== undefined && ic !== undefined) {
        tempIndices.push(ia, ic, ib);
      }
      if (ib !== undefined && ic !== undefined && id !== undefined) {
        tempIndices.push(ib, ic, id);
      }
    }
  }

  if (tempIndices.length === 0) {
    return null;
  }

  const positions = new Float32Array(tempPositions);
  const indices = new Uint32Array(tempIndices);
  const vertexCount = positions.length / 3;
  const normals = computeVertexNormals(positions, indices, vertexCount);
  const bounds = computeBoundingBox(positions);

  return {
    positions,
    normals,
    indices,
    resolution,
    vertexCount,
    triangleCount: indices.length / 3,
    bounds,
    layerName,
    depthRange,
    zOffset,
  };
}

export const DEFAULT_LAYER_SPACING = 0.06;

/** Generate multi-layer meshes from a normalized depth map. */
export function generateMultiLayerMesh(options: MultiLayerMeshOptions): MultiLayerMeshResult {
  const start = Date.now();
  const thresholds = options.thresholds ?? DEFAULT_LAYER_THRESHOLDS;
  const layerSpacing = options.layerSpacing ?? DEFAULT_LAYER_SPACING;

  const layerConfigs: {
    name: LayerName;
    range: { min: number; max: number };
    zOffset: number;
  }[] = [
    { name: "foreground", range: thresholds.foreground, zOffset: layerSpacing },
    { name: "midground", range: thresholds.midground, zOffset: 0 },
    { name: "background", range: thresholds.background, zOffset: -layerSpacing },
  ];

  const layers: LayerGeometryData[] = [];
  let totalVertexCount = 0;
  let totalTriangleCount = 0;

  for (const config of layerConfigs) {
    const layer = generateLayerMesh(options, config.name, config.range, config.zOffset);
    if (layer) {
      layers.push(layer);
      totalVertexCount += layer.vertexCount;
      totalTriangleCount += layer.triangleCount;
    }
  }

  return {
    layers,
    totalVertexCount,
    totalTriangleCount,
    generationTimeMs: Date.now() - start,
  };
}
