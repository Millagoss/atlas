// @atlas/scene-engine/builder — SpatialScene construction.
//
// The builder is the seam that turns an image + depth pair into the canonical
// {@link SpatialScene} consumed by the viewer. It constructs a scene graph and
// generates an adaptive displaced mesh from the normalized depth map.

import type {
  DepthAsset,
  ImageAsset,
  SceneObject,
  SceneObjectCategory,
  SceneObjectCollectionAsset,
  SpatialScene,
  SpatialSceneNode,
} from "@atlas/shared";
import { createSpatialScene, generateId } from "@atlas/shared";
import {
  generateAdaptiveMesh,
  generateMultiLayerMesh,
  DEFAULT_LAYER_THRESHOLDS,
  DEFAULT_VERTICAL_SCALE,
  DEFAULT_LAYER_SPACING,
  type MeshGeometryData,
  type LayerGeometryData,
  type LayerThresholds,
  type MultiLayerMeshResult,
} from "./mesh.js";
import { resolveNormalizedDepth } from "./depth.js";

/**
 * Strategy that builds a {@link SpatialScene} from an {@link ImageAsset} and a
 * {@link DepthAsset}.
 */
export interface SpatialSceneBuilder {
  /** Produce the canonical {@link SpatialScene} for the given inputs. */
  build(
    image: ImageAsset,
    depth: DepthAsset,
    sceneObjects?: SceneObjectCollectionAsset,
  ): Promise<SpatialScene>;
}

export interface SceneBuilderOptions {
  /** Vertical displacement scale applied to normalized depth values. */
  readonly verticalScale?: number;
  /** Enable multi-layer scene generation. Default: true */
  readonly multiLayer?: boolean;
  /** Layer depth thresholds. Uses DEFAULT_LAYER_THRESHOLDS if not provided. */
  readonly layerThresholds?: LayerThresholds;
  /** Z-spacing between layers to avoid z-fighting. Default: 0.06 */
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

function buildSemanticCategoryNodes(sceneObjects: SceneObjectCollectionAsset | undefined): {
  categoryNodes: SpatialSceneNode[];
  semanticNodeCount: number;
} {
  if (!sceneObjects || sceneObjects.objects.length === 0) {
    return { categoryNodes: [], semanticNodeCount: 0 };
  }

  // Group by category, preserving deterministic order of first appearance
  const groups = new Map<SceneObjectCategory, SceneObject[]>();
  for (const obj of sceneObjects.objects) {
    let list = groups.get(obj.category);
    if (!list) {
      list = [];
      groups.set(obj.category, list);
    }
    list.push(obj);
  }

  let semanticNodeCount = 0;
  const categoryNodes: SpatialSceneNode[] = [];

  for (const [category, objs] of groups.entries()) {
    const objectNodes: SpatialSceneNode[] = objs.map((obj) => {
      semanticNodeCount++;
      return {
        id: obj.id,
        name: obj.label,
        kind: "object",
        category: obj.category,
        objectId: obj.id,
        label: obj.label,
        bounds: obj.bounds,
        centroid: obj.centroid,
        depth: obj.depth,
        confidence: obj.confidence,
        coverage: obj.coverage,
        regionIds: obj.regionIds,
        children: [],
      };
    });

    semanticNodeCount++;
    categoryNodes.push({
      id: generateId(),
      name: category,
      kind: "category",
      category,
      children: objectNodes,
    });
  }

  return { categoryNodes, semanticNodeCount };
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
    this.verticalScale = options.verticalScale ?? DEFAULT_VERTICAL_SCALE;
    this.multiLayer = options.multiLayer ?? true;
    this.layerThresholds = options.layerThresholds ?? DEFAULT_LAYER_THRESHOLDS;
    this.layerSpacing = options.layerSpacing ?? DEFAULT_LAYER_SPACING;
  }

  build(
    image: ImageAsset,
    depth: DepthAsset,
    sceneObjects?: SceneObjectCollectionAsset,
  ): Promise<SpatialScene> {
    const start = Date.now();
    const normalizedDepth = resolveNormalizedDepth(depth);

    if (this.multiLayer) {
      return Promise.resolve(
        this.buildMultiLayer(image, depth, normalizedDepth, start, sceneObjects),
      );
    }
    return Promise.resolve(
      this.buildSingleLayer(image, depth, normalizedDepth, start, sceneObjects),
    );
  }

  private buildSingleLayer(
    image: ImageAsset,
    depth: DepthAsset,
    normalizedDepth: Float32Array,
    start: number,
    sceneObjects?: SceneObjectCollectionAsset,
  ): SpatialScene {
    const imagePlane: SpatialSceneNode = {
      id: generateId(),
      name: "image-plane",
      kind: "mesh",
      children: [],
    };
    const depthField: SpatialSceneNode = {
      id: generateId(),
      name: "depth-field",
      kind: "mesh",
      children: [],
    };

    const { categoryNodes, semanticNodeCount } = buildSemanticCategoryNodes(sceneObjects);

    const root: SpatialSceneNode = {
      id: generateId(),
      name: "root",
      kind: "root",
      children: [imagePlane, depthField, ...categoryNodes],
    };

    const nodeCount = 3 + semanticNodeCount;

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
    const semanticMetadata = sceneObjects
      ? {
          hasSemanticSceneGraph: true,
          sourceAnalysisId: sceneObjects.sourceAnalysisId,
          sourceSemanticId: sceneObjects.sourceSemanticId,
          semanticObjectCount: sceneObjects.objectCount,
          semanticCategoryCount: categoryNodes.length,
        }
      : {
          hasSemanticSceneGraph: false,
        };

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
        normalizedDepth,
        meshVerticalScale: this.verticalScale,
        meshGenerationTimeMs,
        multiLayer: false,
        ...meshMetadata,
        ...semanticMetadata,
      },
    });
  }

  private buildMultiLayer(
    image: ImageAsset,
    depth: DepthAsset,
    normalizedDepth: Float32Array,
    start: number,
    sceneObjects?: SceneObjectCollectionAsset,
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
      kind: "mesh",
      children: [],
    };

    const layerNodes: SpatialSceneNode[] = layerResult.layers.map((layer) => ({
      id: generateId(),
      name: `depth-layer-${layer.layerName}`,
      kind: "mesh",
      children: [],
    }));

    const { categoryNodes, semanticNodeCount } = buildSemanticCategoryNodes(sceneObjects);

    const root: SpatialSceneNode = {
      id: generateId(),
      name: "root",
      kind: "root",
      children: [imagePlane, ...layerNodes, ...categoryNodes],
    };

    const nodeCount = 1 + 1 + layerResult.layers.length + semanticNodeCount;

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
    const semanticMetadata = sceneObjects
      ? {
          hasSemanticSceneGraph: true,
          sourceAnalysisId: sceneObjects.sourceAnalysisId,
          sourceSemanticId: sceneObjects.sourceSemanticId,
          semanticObjectCount: sceneObjects.objectCount,
          semanticCategoryCount: categoryNodes.length,
        }
      : {
          hasSemanticSceneGraph: false,
        };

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
        normalizedDepth,
        meshVerticalScale: this.verticalScale,
        multiLayer: true,
        layerThresholds: this.layerThresholds,
        layerSpacing: this.layerSpacing,
        ...layerMetadata,
        ...semanticMetadata,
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
  DEFAULT_VERTICAL_SCALE,
  DEFAULT_LAYER_SPACING,
} from "./mesh.js";
