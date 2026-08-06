// app/ingestion/stages — Pipeline stages wiring the spatial transformation chain.
//
//   ImageAsset → DepthAsset → SemanticAsset → SceneAnalysisAsset → SpatialScene
//
// Stages are closures over injectable dependencies so the pipeline stays pure
// and testable: they only read/write assets through the pipeline context.

import { Pipeline, type PipelineStage } from "@atlas/pipeline";
import type { DepthProvider, SegmentationProvider } from "@atlas/ai-engine";
import type { SceneAnalyzer, SpatialSceneBuilder } from "@atlas/scene-engine";
import type { DepthAsset, ImageAsset, SemanticAsset } from "@atlas/shared";

import {
  DEPTH_ASSET_CONTEXT_KEY,
  IMAGE_ASSET_CONTEXT_KEY,
  SCENE_ANALYSIS_CONTEXT_KEY,
  SEMANTIC_ASSET_CONTEXT_KEY,
  SPATIAL_SCENE_CONTEXT_KEY,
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
      if (image && depth) {
        const scene = await builder.build(image, depth);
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
  readonly sceneBuilder: SpatialSceneBuilder;
}

/**
 * Build the ingestion pipeline with real depth + semantics + analysis + scene
 * stages, registered in the canonical Atlas transformation order:
 *
 *   ingest-image → generate-depth → generate-semantics → analyze-scene → build-spatial-scene
 */
export function createIngestionPipeline(deps: IngestionPipelineDeps): Pipeline {
  return new Pipeline({
    stages: [
      ingestImageStage,
      createGenerateDepthStage(deps.depthProvider),
      createGenerateSemanticsStage(deps.segmentationProvider),
      createAnalyzeSceneStage(deps.sceneAnalyzer),
      createBuildSpatialSceneStage(deps.sceneBuilder),
    ],
  });
}
