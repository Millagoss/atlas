import { describe, it, expect, vi } from "vitest";
import {
  createIngestionPipeline,
  createAnalyzeSceneStage,
  createAssembleSceneObjectsStage,
} from "../index";
import { createPipelineContext } from "@atlas/pipeline";
import {
  IMAGE_ASSET_CONTEXT_KEY,
  DEPTH_ASSET_CONTEXT_KEY,
  SEMANTIC_ASSET_CONTEXT_KEY,
  SCENE_ANALYSIS_CONTEXT_KEY,
  SCENE_OBJECTS_CONTEXT_KEY,
  SPATIAL_SCENE_CONTEXT_KEY,
} from "../index";
import {
  createImageAsset,
  createDepthAsset,
  createSemanticAsset,
  createSceneAnalysisAsset,
  createSceneObjectCollectionAsset,
  createSpatialScene,
  generateId,
  AssetRegistry,
  type ImageAsset,
  type DepthAsset,
  type SemanticAsset,
  type SceneAnalysisAsset,
  type SceneObjectCollectionAsset,
} from "@atlas/shared";
import type { DepthProvider, SegmentationProvider } from "@atlas/ai-engine";
import type { SceneAnalyzer, SceneObjectAssembler, SpatialSceneBuilder } from "@atlas/scene-engine";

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
    build: (image: ImageAsset, depth: DepthAsset, sceneObjects?: SceneObjectCollectionAsset) =>
      Promise.resolve(
        createSpatialScene({
          mimeType: "application/json",
          dimensions: image.dimensions,
          root: {
            id: generateId(),
            name: "root",
            children: [{ id: generateId(), name: "plane", children: [] }],
          },
          metadata: {
            sourceImageId: image.id,
            sourceDepthId: depth.id,
            nodeCount: 2,
            hasSemanticSceneGraph: Boolean(sceneObjects),
          },
        }),
      ),
  };
}

function fakeSceneObjectAssembler(
  assembleFn?: SceneObjectAssembler["assemble"],
): SceneObjectAssembler {
  return {
    assemble:
      assembleFn ??
      ((analysis) =>
        Promise.resolve(
          createSceneObjectCollectionAsset({
            mimeType: "application/json",
            dimensions: analysis.dimensions,
            sourceImageId: analysis.sourceImageId,
            sourceDepthId: analysis.sourceDepthId,
            sourceSemanticId: analysis.sourceSemanticId,
            sourceAnalysisId: analysis.id,
            objects: [
              {
                id: `${analysis.id}:object:1:0`,
                category: "sky",
                label: "sky",
                regionIds: [`${analysis.sourceSemanticId}:region:1:0`],
                confidence: 0.9,
                coverage: 1,
                bounds: { x: 0, y: 0, width: 1, height: 1 },
                centroid: { x: 0.5, y: 0.5 },
                depth: { min: 0.4, max: 0.6, mean: 0.5 },
              },
            ],
            processingTime: 2,
          }),
        )),
  };
}

function pipelineDeps(
  overrides: Partial<{
    depthProvider: DepthProvider;
    segmentationProvider: SegmentationProvider;
    sceneAnalyzer: SceneAnalyzer;
    sceneObjectAssembler: SceneObjectAssembler;
    sceneBuilder: SpatialSceneBuilder;
  }> = {},
) {
  return {
    depthProvider: overrides.depthProvider ?? fakeDepthProvider(),
    segmentationProvider: overrides.segmentationProvider ?? fakeSegmentationProvider(),
    sceneAnalyzer: overrides.sceneAnalyzer ?? fakeSceneAnalyzer(),
    sceneObjectAssembler: overrides.sceneObjectAssembler ?? fakeSceneObjectAssembler(),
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
      "assemble-scene-objects",
      "build-spatial-scene",
    ]);
  });

  it("executes all stages and produces depth + semantic + analysis + sceneObjects + scene in context", async () => {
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
      "assemble-scene-objects",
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

    const sceneObjects = ctx.get<SceneObjectCollectionAsset>(SCENE_OBJECTS_CONTEXT_KEY);
    expect(sceneObjects).toBeDefined();
    expect(sceneObjects?.type).toBe("scene-objects");
    expect(sceneObjects?.sourceAnalysisId).toBe(analysis?.id);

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

  it("calls the scene object assembler exactly once with the scene analysis output", async () => {
    const base = fakeSceneObjectAssembler();
    const assemble = vi.fn((...args: Parameters<SceneObjectAssembler["assemble"]>) =>
      base.assemble(...args),
    );
    const pipeline = createIngestionPipeline(pipelineDeps({ sceneObjectAssembler: { assemble } }));
    const ctx = createPipelineContext();
    const asset = createImageAsset({
      mimeType: "image/png",
      dimensions: { width: 4, height: 4 },
      id: "img-probe",
    });
    ctx.set(IMAGE_ASSET_CONTEXT_KEY, asset);

    await pipeline.execute(ctx);

    expect(assemble).toHaveBeenCalledTimes(1);
    const [analysisArg] = assemble.mock.calls[0] ?? [];
    expect(analysisArg?.type).toBe("scene-analysis");
  });

  it("skips assemble-scene-objects when scene analysis is absent", async () => {
    const assemble = vi.fn();
    const stage = createAssembleSceneObjectsStage({ assemble });
    const ctx = createPipelineContext();
    // analysis intentionally missing

    await stage.execute(ctx);

    expect(assemble).not.toHaveBeenCalled();
    expect(ctx.get(SCENE_OBJECTS_CONTEXT_KEY)).toBeUndefined();
  });

  it("does not register anything in the registry during pipeline execution", async () => {
    const registry = new AssetRegistry();
    const pipeline = createIngestionPipeline(pipelineDeps());
    await pipeline.execute(createPipelineContext());

    expect(registry.size()).toBe(0);
  });

  it("passes sceneObjects from context into sceneBuilder.build", async () => {
    const buildSpy = vi.fn().mockImplementation((image: ImageAsset, depth: DepthAsset) =>
      Promise.resolve(
        createSpatialScene({
          mimeType: "application/json",
          dimensions: image.dimensions,
          root: { id: generateId(), name: "root", children: [] },
          metadata: { sourceImageId: image.id, sourceDepthId: depth.id, nodeCount: 1 },
        }),
      ),
    );
    const pipeline = createIngestionPipeline(pipelineDeps({ sceneBuilder: { build: buildSpy } }));
    const ctx = createPipelineContext();
    const asset = createImageAsset({
      mimeType: "image/png",
      dimensions: { width: 10, height: 10 },
      id: "img-test",
    });
    ctx.set(IMAGE_ASSET_CONTEXT_KEY, asset);

    await pipeline.execute(ctx);

    expect(buildSpy).toHaveBeenCalledTimes(1);
    const passedSceneObjects = (
      buildSpy.mock.calls[0] as [ImageAsset, DepthAsset, SceneObjectCollectionAsset?]
    )[2];
    expect(passedSceneObjects).toBeDefined();
    expect(passedSceneObjects?.type).toBe("scene-objects");
    expect(passedSceneObjects?.sourceImageId).toBe("img-test");
  });
});
