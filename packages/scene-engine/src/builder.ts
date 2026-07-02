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
  generateMultiLayerMesh,
  readNormalizedDepth,
  DEFAULT_LAYER_THRESHOLDS,
  type MeshGeometryData,
  type LayerGeometryData,
  type LayerThresholds,
  type MultiLayerMeshResult,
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
  /** Enable multi-layer scene generation. Default: true */
  readonly multiLayer?: boolean;
  /** Layer depth thresholds. Uses DEFAULT_LAYER_THRESHOLDS if not provided. */
  readonly layerThresholds?: LayerThresholds;
  /** Z-spacing between layers to avoid z-fighting. Default: 0.02 */
  readonly layerSpacing?: number;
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

function serializeLayerGeometry(layer: LayerGeometryData): Record<string, unknown> {
  return {
    layerName: layer.layerName,
    depthRange: layer.depthRange,
    zOffset: layer.zOffset,
    vertexCount: layer.vertexCount,
    triangleCount: layer.triangleCount,
    positions: Array.from(layer.positions),
    normals: Array.from(layer.normals),
    indices: Array.from(layer.indices),
    bounds: layer.bounds,
  };
}

function serializeMultiLayerResult(result: MultiLayerMeshResult): Record<string, unknown> {
  return {
    layerCount: result.layers.length,
    totalVertexCount: result.totalVertexCount,
    totalTriangleCount: result.totalTriangleCount,
    layerGenerationTimeMs: result.generationTimeMs,
    layers: result.layers.map(serializeLayerGeometry),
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
  private readonly multiLayer: boolean;
  private readonly layerThresholds: LayerThresholds;
  private readonly layerSpacing: number;

  constructor(options: SceneBuilderOptions = {}) {
    this.verticalScale = options.verticalScale ?? 0.35;
    this.multiLayer = options.multiLayer ?? true;
    this.layerThresholds = options.layerThresholds ?? DEFAULT_LAYER_THRESHOLDS;
    this.layerSpacing = options.layerSpacing ?? 0.02;
  }

  build(image: ImageAsset, depth: DepthAsset): Promise<SpatialScene> {
    const start = Date.now();
    const normalizedDepth = resolveNormalizedDepth(depth);

    if (this.multiLayer) {
      return Promise.resolve(this.buildMultiLayer(image, depth, normalizedDepth, start));
    }
    return Promise.resolve(this.buildSingleLayer(image, depth, normalizedDepth, start));
  }

  private buildSingleLayer(
    image: ImageAsset,
    depth: DepthAsset,
    normalizedDepth: Float32Array,
    start: number,
  ): SpatialScene {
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

    return createSpatialScene({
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
        multiLayer: false,
        ...meshMetadata,
      },
    });
  }

  private buildMultiLayer(
    image: ImageAsset,
    depth: DepthAsset,
    normalizedDepth: Float32Array,
    start: number,
  ): SpatialScene {
    console.log("[Atlas Scene Engine] Layer Generation Started");

    const layerResult = generateMultiLayerMesh({
      dimensions: image.dimensions,
      normalizedDepth,
      verticalScale: this.verticalScale,
      thresholds: this.layerThresholds,
      layerSpacing: this.layerSpacing,
    });

    console.log("[Atlas Scene Engine] Layer Generation Completed");
    console.log("[Atlas Scene Engine] Layer Count:", layerResult.layers.length);

    const imagePlane: SpatialSceneNode = {
      id: generateId(),
      name: "image-plane",
      children: [],
    };

    const layerNodes: SpatialSceneNode[] = layerResult.layers.map((layer) => ({
      id: generateId(),
      name: `depth-layer-${layer.layerName}`,
      children: [],
    }));

    const root: SpatialSceneNode = {
      id: generateId(),
      name: "root",
      children: [imagePlane, ...layerNodes],
    };

    const nodeCount = 1 + 1 + layerResult.layers.length;

    for (const layer of layerResult.layers) {
      console.log(
        `[Atlas Scene Engine] Layer "${layer.layerName}": ${String(layer.vertexCount)} vertices, ${String(layer.triangleCount)} triangles`,
      );
    }
    console.log(
      "[Atlas Scene Engine] Total: " +
        `${String(layerResult.totalVertexCount)} vertices, ${String(layerResult.totalTriangleCount)} triangles`,
    );
    console.log(
      "[Atlas Scene Engine] Layer Generation Duration:",
      `${String(layerResult.generationTimeMs)}ms`,
    );

    console.log("[Atlas Scene Engine] Scene Graph Updated");

    const layerMetadata = serializeMultiLayerResult(layerResult);

    return createSpatialScene({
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
        multiLayer: true,
        layerThresholds: this.layerThresholds,
        layerSpacing: this.layerSpacing,
        ...layerMetadata,
      },
    });
  }
}

/** Factory: create the default {@link SpatialSceneBuilder}. */
export function createSceneBuilder(options?: SceneBuilderOptions): SpatialSceneBuilder {
  return new DefaultSceneBuilder(options);
}

export type {
  BoundingBox,
  MeshGeometryData,
  MeshResolution,
  LayerThresholds,
  LayerName,
  LayerGeometryData,
  MultiLayerMeshOptions,
  MultiLayerMeshResult,
} from "./mesh.js";
export {
  computeBoundingBox,
  computeMeshResolution,
  generateAdaptiveMesh,
  selectMaxMeshSegments,
  generateMultiLayerMesh,
  classifyDepthToLayer,
  DEFAULT_LAYER_THRESHOLDS,
} from "./mesh.js";
