// @atlas/scene-engine/builder — SpatialScene construction.
//
// The builder is the seam that turns an image + depth pair into the canonical
// {@link SpatialScene} consumed by the viewer. It constructs a scene graph and
// generates an adaptive displaced mesh from the normalized depth map.

import type { DepthAsset, ImageAsset, SpatialScene, SpatialSceneNode } from "@atlas/shared";
import { createSpatialScene, generateId } from "@atlas/shared";
import {
  createFlatDepthBuffer,
  generateAdaptiveMesh,
  readNormalizedDepth,
  type MeshGeometryData,
} from "./mesh.js";

/**
 * Strategy that builds a {@link SpatialScene} from an {@link ImageAsset} and a
 * {@link DepthAsset}.
 */
export interface SpatialSceneBuilder {
  /** Produce the canonical {@link SpatialScene} for the given inputs. */
  build(image: ImageAsset, depth: DepthAsset): Promise<SpatialScene>;
}

export interface SceneBuilderOptions {
  /** Vertical displacement scale applied to normalized depth values. */
  readonly verticalScale?: number;
}

function serializeMeshGeometry(mesh: MeshGeometryData): Record<string, unknown> {
  return {
    meshSegmentsX: mesh.resolution.segmentsX,
    meshSegmentsY: mesh.resolution.segmentsY,
    meshVertexCount: mesh.vertexCount,
    meshTriangleCount: mesh.triangleCount,
    meshPositions: Array.from(mesh.positions),
    meshNormals: Array.from(mesh.normals),
    meshIndices: Array.from(mesh.indices),
    meshBoundsMin: mesh.bounds.min,
    meshBoundsMax: mesh.bounds.max,
  };
}

function resolveNormalizedDepth(depth: DepthAsset): Float32Array {
  const fromAsset = readNormalizedDepth(depth.metadata["normalizedDepth"], depth.dimensions);
  if (fromAsset) return fromAsset;

  const mean = depth.metadata["meanDepth"];
  const fallbackValue =
    typeof mean === "number" && Number.isFinite(mean) ? Math.max(0, Math.min(1, mean / 10)) : 0.5;
  return createFlatDepthBuffer(depth.dimensions, fallbackValue);
}

/**
 * Default deterministic scene builder.
 *
 * Constructs a scene graph with an adaptive depth-displaced mesh stored in
 * scene metadata for the viewer to consume.
 */
export class DefaultSceneBuilder implements SpatialSceneBuilder {
  private readonly verticalScale: number;

  constructor(options: SceneBuilderOptions = {}) {
    this.verticalScale = options.verticalScale ?? 0.35;
  }

  build(image: ImageAsset, depth: DepthAsset): Promise<SpatialScene> {
    const start = Date.now();

    const imagePlane: SpatialSceneNode = {
      id: generateId(),
      name: "image-plane",
      children: [],
    };
    const depthField: SpatialSceneNode = {
      id: generateId(),
      name: "depth-field",
      children: [],
    };
    const root: SpatialSceneNode = {
      id: generateId(),
      name: "root",
      children: [imagePlane, depthField],
    };

    const nodeCount = 3;

    console.log("[Atlas Scene Engine] Mesh Generation Started");

    const normalizedDepth = resolveNormalizedDepth(depth);
    const meshStart = Date.now();
    const mesh = generateAdaptiveMesh({
      dimensions: image.dimensions,
      normalizedDepth,
      verticalScale: this.verticalScale,
    });
    const meshGenerationTimeMs = Date.now() - meshStart;

    console.log("[Atlas Scene Engine] Mesh Generated");
    console.log("[Atlas Scene Engine] Vertex Count:", mesh.vertexCount);
    console.log("[Atlas Scene Engine] Triangle Count:", mesh.triangleCount);
    console.log("[Atlas Scene Engine] Generation Duration:", `${String(meshGenerationTimeMs)}ms`);

    const meshMetadata = serializeMeshGeometry(mesh);

    const scene = createSpatialScene({
      mimeType: "application/json",
      dimensions: image.dimensions,
      root,
      metadata: {
        sourceImageId: image.id,
        sourceDepthId: depth.id,
        nodeCount,
        processingTimeMs: Date.now() - start,
        depthMinDepth: depth.metadata["minDepth"] ?? null,
        depthMaxDepth: depth.metadata["maxDepth"] ?? null,
        depthMeanDepth: depth.metadata["meanDepth"] ?? null,
        depthProvider: depth.metadata["provider"] ?? null,
        meshVerticalScale: this.verticalScale,
        meshGenerationTimeMs,
        ...meshMetadata,
      },
    });

    return Promise.resolve(scene);
  }
}

/** Factory: create the default {@link SpatialSceneBuilder}. */
export function createSceneBuilder(options?: SceneBuilderOptions): SpatialSceneBuilder {
  return new DefaultSceneBuilder(options);
}

export type { BoundingBox, MeshGeometryData, MeshResolution } from "./mesh.js";
export {
  computeBoundingBox,
  computeMeshResolution,
  generateAdaptiveMesh,
  selectMaxMeshSegments,
} from "./mesh.js";
