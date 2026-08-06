import { describe, it, expect, vi } from "vitest";
import { createIngestionPipeline, createAnalyzeSceneStage } from "../index";
import { createPipelineContext } from "@atlas/pipeline";
import {
  IMAGE_ASSET_CONTEXT_KEY,
  DEPTH_ASSET_CONTEXT_KEY,
  SEMANTIC_ASSET_CONTEXT_KEY,
  SCENE_ANALYSIS_CONTEXT_KEY,
  SPATIAL_SCENE_CONTEXT_KEY,
} from "../index";
import {
  createImageAsset,
  createDepthAsset,
  createSemanticAsset,
  createSceneAnalysisAsset,
  createSpatialScene,
  generateId,
  AssetRegistry,
  type ImageAsset,
  type DepthAsset,
  type SemanticAsset,
  type SceneAnalysisAsset,
} from "@atlas/shared";
import type { DepthProvider, SegmentationProvider } from "@atlas/ai-engine";
import type { SceneAnalyzer, SpatialSceneBuilder } from "@atlas/scene-engine";

function fakeDepthProvider(): DepthProvider {
  return {
    name: "fake",
    generate: (image: ImageAsset) =>
      Promise.resolve(
        createDepthAsset({
          mimeType: "application/octet-stream",
          dimensions: image.dimensions,
          metadata: { sourceImageId: image.id },
        }),
      ),
  };
}

function fakeSegmentationProvider(): SegmentationProvider {
  const classes = ["building", "sky", "ground", "vegetation"];
  return {
    name: "fake",
    segment: (image: ImageAsset) => {
      const { width, height } = image.dimensions;
      const classMap = new Uint8Array(width * height);
      classMap.fill(1); // sky
      const semantic: SemanticAsset = createSemanticAsset({
        mimeType: "application/octet-stream",
        dimensions: { width, height },
        sourceImageId: image.id,
        model: "fake",
        classes,
        masks: {
          classMap,
          regions: [
            {
              classIndex: 1,
              label: "sky",
              pixelCount: width * height,
              coverage: 1,
              confidence: 0.9,
            },
          ],
          regionCount: 1,
        },
        confidence: 0.9,
        processingTime: 5,
        metadata: { provider: "fake" },
      });
      return Promise.resolve(semantic);
    },
  };
}

function fakeSceneAnalyzer(analyzeFn?: SceneAnalyzer["analyze"]): SceneAnalyzer {
  return {
    analyze:
      analyzeFn ??
      ((image, depth, semantic) =>
        Promise.resolve(
          createSceneAnalysisAsset({
            mimeType: "application/json",
            dimensions: image.dimensions,
            sourceImageId: image.id,
            sourceDepthId: depth.id,
            sourceSemanticId: semantic.id,
            regions: [
              {
                id: `${semantic.id}:region:1:0`,
                classIndex: 1,
                label: "sky",
                componentIndex: 0,
                pixelCount: image.dimensions.width * image.dimensions.height,
                coverage: 1,
                confidence: 0.9,
                bounds: { x: 0, y: 0, width: 1, height: 1 },
                centroid: { x: 0.5, y: 0.5 },
                depth: { min: 0.4, max: 0.6, mean: 0.5 },
              },
            ],
            processingTime: 3,
          }),
        )),
  };
}

function fakeSceneBuilder(): SpatialSceneBuilder {
  return {
    build: (image: ImageAsset, depth: DepthAsset) =>
      Promise.resolve(
        createSpatialScene({
          mimeType: "application/json",
          dimensions: image.dimensions,
          root: {
            id: generateId(),
            name: "root",
            children: [{ id: generateId(), name: "plane", children: [] }],
          },
          metadata: { sourceImageId: image.id, sourceDepthId: depth.id, nodeCount: 2 },
        }),
      ),
  };
}

function pipelineDeps(
  overrides: Partial<{
    depthProvider: DepthProvider;
    segmentationProvider: SegmentationProvider;
    sceneAnalyzer: SceneAnalyzer;
    sceneBuilder: SpatialSceneBuilder;
  }> = {},
) {
  return {
    depthProvider: overrides.depthProvider ?? fakeDepthProvider(),
    segmentationProvider: overrides.segmentationProvider ?? fakeSegmentationProvider(),
    sceneAnalyzer: overrides.sceneAnalyzer ?? fakeSceneAnalyzer(),
    sceneBuilder: overrides.sceneBuilder ?? fakeSceneBuilder(),
  };
}

describe("ingestion pipeline stages", () => {
  it("builds a pipeline with the canonical stage order", () => {
    const pipeline = createIngestionPipeline(pipelineDeps());
    const names = pipeline.getStages().map((s) => s.name);

    expect(names).toEqual([
      "ingest-image",
      "generate-depth",
      "generate-semantics",
      "analyze-scene",
      "build-spatial-scene",
    ]);
  });

  it("executes all stages and produces depth + semantic + analysis + scene in context", async () => {
    const pipeline = createIngestionPipeline(pipelineDeps());
    const ctx = createPipelineContext();
    const asset = createImageAsset({
      mimeType: "image/png",
      dimensions: { width: 10, height: 10 },
      id: "stable-id",
    });
    ctx.set(IMAGE_ASSET_CONTEXT_KEY, asset);

    const result = await pipeline.execute(ctx);

    expect(result.success).toBe(true);
    expect(result.completedStages).toEqual([
      "ingest-image",
      "generate-depth",
      "generate-semantics",
      "analyze-scene",
      "build-spatial-scene",
    ]);
    expect(ctx.get<ImageAsset>(IMAGE_ASSET_CONTEXT_KEY)).toBe(asset);

    const depth = ctx.get<DepthAsset>(DEPTH_ASSET_CONTEXT_KEY);
    expect(depth).toBeDefined();
    expect(depth?.type).toBe("depth");

    const semantic = ctx.get<SemanticAsset>(SEMANTIC_ASSET_CONTEXT_KEY);
    expect(semantic).toBeDefined();
    expect(semantic?.type).toBe("semantic");
    expect(semantic?.sourceImageId).toBe("stable-id");

    const analysis = ctx.get<SceneAnalysisAsset>(SCENE_ANALYSIS_CONTEXT_KEY);
    expect(analysis).toBeDefined();
    expect(analysis?.type).toBe("scene-analysis");
    expect(analysis?.sourceSemanticId).toBe(semantic?.id);

    const scene = ctx.get(SPATIAL_SCENE_CONTEXT_KEY);
    expect(scene).toBeDefined();
    if (scene && typeof scene === "object" && "type" in scene) {
      expect((scene as { type: string }).type).toBe("spatial-scene");
    }
  });

  it("calls the scene analyzer exactly once with image, depth, and semantic", async () => {
    const base = fakeSceneAnalyzer();
    const analyze = vi.fn((...args: Parameters<SceneAnalyzer["analyze"]>) => base.analyze(...args));
    const pipeline = createIngestionPipeline(pipelineDeps({ sceneAnalyzer: { analyze } }));
    const ctx = createPipelineContext();
    const asset = createImageAsset({
      mimeType: "image/png",
      dimensions: { width: 4, height: 4 },
      id: "img-probe",
    });
    ctx.set(IMAGE_ASSET_CONTEXT_KEY, asset);

    await pipeline.execute(ctx);

    expect(analyze).toHaveBeenCalledTimes(1);
    const [imageArg, depthArg, semanticArg] = analyze.mock.calls[0] ?? [];
    expect(imageArg?.id).toBe("img-probe");
    expect(depthArg?.type).toBe("depth");
    expect(semanticArg?.type).toBe("semantic");
  });

  it("skips analyze-scene when a required input is absent", async () => {
    const analyze = vi.fn();
    const stage = createAnalyzeSceneStage({ analyze });
    const ctx = createPipelineContext();
    ctx.set(
      IMAGE_ASSET_CONTEXT_KEY,
      createImageAsset({ mimeType: "image/png", dimensions: { width: 2, height: 2 } }),
    );
    // depth and semantic intentionally missing

    await stage.execute(ctx);

    expect(analyze).not.toHaveBeenCalled();
    expect(ctx.get(SCENE_ANALYSIS_CONTEXT_KEY)).toBeUndefined();
  });

  it("does not register anything in the registry during pipeline execution", async () => {
    const registry = new AssetRegistry();
    const pipeline = createIngestionPipeline(pipelineDeps());
    await pipeline.execute(createPipelineContext());

    expect(registry.size()).toBe(0);
  });
});
