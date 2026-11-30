// app/ingestion/stages — Pipeline stages wiring the spatial transformation chain.
//
//   ImageAsset → DepthAsset → SemanticAsset → SceneAnalysisAsset → SceneObjectCollectionAsset → SpatialScene
//
// Stages are closures over injectable dependencies so the pipeline stays pure
// and testable: they only read/write assets through the pipeline context.

import { Pipeline, type PipelineStage } from "@atlas/pipeline";
import type {
  DepthProvider,
  ReconstructionFrameInput,
  ReconstructionProvider,
  SegmentationProvider,
} from "@atlas/ai-engine";
import type { SceneAnalyzer, SceneObjectAssembler, SpatialSceneBuilder } from "@atlas/scene-engine";
import {
  createSpatialScene,
  generateId,
  type DepthAsset,
  type ImageAsset,
  type MeshAsset,
  type SceneAnalysisAsset,
  type SceneObjectCollectionAsset,
  type SemanticAsset,
  type VideoAsset,
} from "@atlas/shared";

import {
  DEPTH_ASSET_CONTEXT_KEY,
  IMAGE_ASSET_CONTEXT_KEY,
  MESH_ASSET_CONTEXT_KEY,
  SCENE_ANALYSIS_CONTEXT_KEY,
  SCENE_OBJECTS_CONTEXT_KEY,
  SEMANTIC_ASSET_CONTEXT_KEY,
  SPATIAL_SCENE_CONTEXT_KEY,
  VIDEO_ASSET_CONTEXT_KEY,
  VIDEO_FRAMES_CONTEXT_KEY,
} from "./constants.js";

/**
 * Marker stage that represents the point where the ingested {@link ImageAsset}
 * enters the pipeline. It does not transform anything; it anchors the
 * canonical transformation order so the pipeline log reflects the real flow.
 */
export const ingestImageStage: PipelineStage = {
  name: "ingest-image",
  execute: (ctx) => Promise.resolve(ctx),
};

/**
 * Create the depth-generation stage. Reads the {@link ImageAsset} from the
 * context, calls the {@link DepthProvider}, and stores the resulting
 * {@link DepthAsset} under {@link DEPTH_ASSET_CONTEXT_KEY}.
 */
export function createGenerateDepthStage(provider: DepthProvider): PipelineStage {
  return {
    name: "generate-depth",
    execute: async (ctx) => {
      const image = ctx.get<ImageAsset>(IMAGE_ASSET_CONTEXT_KEY);
      if (image) {
        const depth = await provider.generate(image);
        ctx.set(DEPTH_ASSET_CONTEXT_KEY, depth);
      }
      return ctx;
    },
  };
}

/**
 * Create the semantic-generation stage. Reads the {@link ImageAsset} from the
 * context, calls the {@link SegmentationProvider}, and stores the resulting
 * {@link SemanticAsset} under {@link SEMANTIC_ASSET_CONTEXT_KEY}.
 */
export function createGenerateSemanticsStage(provider: SegmentationProvider): PipelineStage {
  return {
    name: "generate-semantics",
    execute: async (ctx) => {
      const image = ctx.get<ImageAsset>(IMAGE_ASSET_CONTEXT_KEY);
      if (image) {
        const semantic = await provider.segment(image);
        ctx.set(SEMANTIC_ASSET_CONTEXT_KEY, semantic);
      }
      return ctx;
    },
  };
}

/**
 * Create the scene-analysis stage. Reads image, depth, and semantic assets,
 * calls {@link SceneAnalyzer.analyze} once, and stores the result under
 * {@link SCENE_ANALYSIS_CONTEXT_KEY}.
 */
export function createAnalyzeSceneStage(analyzer: SceneAnalyzer): PipelineStage {
  return {
    name: "analyze-scene",
    execute: async (ctx) => {
      const image = ctx.get<ImageAsset>(IMAGE_ASSET_CONTEXT_KEY);
      const depth = ctx.get<DepthAsset>(DEPTH_ASSET_CONTEXT_KEY);
      const semantic = ctx.get<SemanticAsset>(SEMANTIC_ASSET_CONTEXT_KEY);
      if (image && depth && semantic) {
        const analysis = await analyzer.analyze(image, depth, semantic);
        ctx.set(SCENE_ANALYSIS_CONTEXT_KEY, analysis);
      }
      return ctx;
    },
  };
}

/**
 * Create the scene-object assembly stage. Reads {@link SceneAnalysisAsset} from
 * the context, calls {@link SceneObjectAssembler.assemble} once, and stores
 * the resulting {@link SceneObjectCollectionAsset} under
 * {@link SCENE_OBJECTS_CONTEXT_KEY}.
 */
export function createAssembleSceneObjectsStage(assembler: SceneObjectAssembler): PipelineStage {
  return {
    name: "assemble-scene-objects",
    execute: async (ctx) => {
      const analysis = ctx.get<SceneAnalysisAsset>(SCENE_ANALYSIS_CONTEXT_KEY);
      if (analysis) {
        const objects = await assembler.assemble(analysis);
        ctx.set(SCENE_OBJECTS_CONTEXT_KEY, objects);
      }
      return ctx;
    },
  };
}

/**
 * Create the spatial-scene builder stage. Reads the {@link ImageAsset} and
 * {@link DepthAsset} from the context, calls the {@link SpatialSceneBuilder},
 * and stores the resulting {@link SpatialScene} under
 * {@link SPATIAL_SCENE_CONTEXT_KEY}.
 */
export function createBuildSpatialSceneStage(builder: SpatialSceneBuilder): PipelineStage {
  return {
    name: "build-spatial-scene",
    execute: async (ctx) => {
      const image = ctx.get<ImageAsset>(IMAGE_ASSET_CONTEXT_KEY);
      const depth = ctx.get<DepthAsset>(DEPTH_ASSET_CONTEXT_KEY);
      const sceneObjects = ctx.get<SceneObjectCollectionAsset>(SCENE_OBJECTS_CONTEXT_KEY);
      if (image && depth) {
        const scene = await builder.build(image, depth, sceneObjects);
        ctx.set(SPATIAL_SCENE_CONTEXT_KEY, scene);
      }
      return ctx;
    },
  };
}

/**
 * Dependencies required to build the ingestion pipeline.
 */
export interface IngestionPipelineDeps {
  readonly depthProvider: DepthProvider;
  readonly segmentationProvider: SegmentationProvider;
  readonly sceneAnalyzer: SceneAnalyzer;
  readonly sceneObjectAssembler: SceneObjectAssembler;
  readonly sceneBuilder: SpatialSceneBuilder;
}

/**
 * Build the ingestion pipeline with real depth + semantics + analysis + scene
 * objects + scene stages, registered in the canonical Atlas transformation order:
 *
 *   ingest-image → generate-depth → generate-semantics → analyze-scene → assemble-scene-objects → build-spatial-scene
 */
export function createIngestionPipeline(deps: IngestionPipelineDeps): Pipeline {
  return new Pipeline({
    stages: [
      ingestImageStage,
      createGenerateDepthStage(deps.depthProvider),
      createGenerateSemanticsStage(deps.segmentationProvider),
      createAnalyzeSceneStage(deps.sceneAnalyzer),
      createAssembleSceneObjectsStage(deps.sceneObjectAssembler),
      createBuildSpatialSceneStage(deps.sceneBuilder),
    ],
  });
}

/** Marker stage where the ingested {@link VideoAsset} enters the 3D reconstruction pipeline. */
export const ingestVideoStage: PipelineStage = {
  name: "ingest-video",
  execute: (ctx) => Promise.resolve(ctx),
};

/**
 * Create the 3D mesh reconstruction stage. Reads {@link VideoAsset} and sampled
 * keyframes from the context, invokes {@link ReconstructionProvider}, and stores
 * the resulting {@link MeshAsset} under {@link MESH_ASSET_CONTEXT_KEY}.
 */
export function createReconstructMeshStage(provider: ReconstructionProvider): PipelineStage {
  return {
    name: "reconstruct-mesh",
    execute: async (ctx) => {
      const video = ctx.get<VideoAsset>(VIDEO_ASSET_CONTEXT_KEY);
      const frames = ctx.get<readonly ReconstructionFrameInput[]>(VIDEO_FRAMES_CONTEXT_KEY);
      if (video && frames) {
        const mesh = await provider.reconstruct({ video, frames });
        ctx.set(MESH_ASSET_CONTEXT_KEY, mesh);
      }
      return ctx;
    },
  };
}

/**
 * Build a canonical {@link SpatialScene} wrapping a reconstructed `.glb` {@link MeshAsset}.
 */
export const buildMeshSpatialSceneStage: PipelineStage = {
  name: "build-spatial-scene",
  execute: (ctx) => {
    const video = ctx.get<VideoAsset>(VIDEO_ASSET_CONTEXT_KEY);
    const mesh = ctx.get<MeshAsset>(MESH_ASSET_CONTEXT_KEY);
    if (video && mesh) {
      const isSplat = mesh.format === "splat";
      const scene = createSpatialScene({
        mimeType: "application/json",
        dimensions: video.dimensions,
        root: {
          id: generateId(),
          name: "root",
          kind: "root",
          children: [
            {
              id: generateId(),
              name: isSplat ? "reconstructed-splat" : "reconstructed-glb",
              kind: "mesh",
              children: [],
            },
          ],
        },
        metadata: {
          sourceVideoId: video.id,
          sourceType: "video",
          meshAssetId: mesh.id,
          model: mesh.model,
          format: mesh.format,
          ...(isSplat
            ? {
                splatBytes: mesh.metadata["splatBytes"],
                splatCount: mesh.vertexCount,
              }
            : {
                glbBytes: mesh.metadata["glbBytes"],
              }),
          meshVertexCount: mesh.vertexCount,
          meshTriangleCount: mesh.triangleCount,
          meshGenerationTimeMs: mesh.processingTime,
          vertexCount: mesh.vertexCount,
          triangleCount: mesh.triangleCount,
          frameCount: video.frameCount,
          durationSeconds: video.durationSeconds,
          processingTimeMs: mesh.processingTime,
        },
      });
      ctx.set(SPATIAL_SCENE_CONTEXT_KEY, scene);
    }
    return Promise.resolve(ctx);
  },
};

export interface VideoIngestionPipelineDeps {
  readonly reconstructionProvider: ReconstructionProvider;
}

/**
 * Build the video-to-GLB reconstruction pipeline:
 *
 *   ingest-video → reconstruct-mesh → build-spatial-scene
 */
export function createVideoIngestionPipeline(deps: VideoIngestionPipelineDeps): Pipeline {
  return new Pipeline({
    stages: [
      ingestVideoStage,
      createReconstructMeshStage(deps.reconstructionProvider),
      buildMeshSpatialSceneStage,
    ],
  });
}
