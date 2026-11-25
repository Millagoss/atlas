import { describe, it, expect } from "vitest";
import {
  AssetRegistry,
  createDepthAsset,
  createSemanticAsset,
  createSceneAnalysisAsset,
  createSceneObjectCollectionAsset,
  createSpatialScene,
  generateId,
  type ImageAsset,
  type DepthAsset,
  type SemanticAsset,
} from "@atlas/shared";
import { createAnalyzeSceneStage, createIngestionPipeline, ingestImage } from "../index";
import type {
  ExtractedImageMeta,
  ImageMetadataExtractor,
  IngestionLogger,
  IngestionLogLevel,
} from "../index";
import type { DepthProvider, SegmentationProvider } from "@atlas/ai-engine";
import type { SceneAnalyzer, SceneObjectAssembler, SpatialSceneBuilder } from "@atlas/scene-engine";
import { Pipeline } from "@atlas/pipeline";
import {
  ingestImageStage,
  createGenerateDepthStage,
  createGenerateSemanticsStage,
  createBuildSpatialSceneStage,
} from "../stages";

interface CapturedLog {
  level: IngestionLogLevel;
  message: string;
}

function capturingLogger(): { logger: IngestionLogger; logs: CapturedLog[] } {
  const logs: CapturedLog[] = [];
  return {
    logs,
    logger: {
      log: (level, message) => {
        logs.push({ level, message });
      },
    },
  };
}

function fakeExtractor(output: ExtractedImageMeta): ImageMetadataExtractor {
  return {
    extract: () => Promise.resolve({ ok: true, data: output }),
  };
}

function failingExtractor(message: string): ImageMetadataExtractor {
  return {
    extract: () =>
      Promise.resolve({
        ok: false,
        error: { code: "IMAGE_DECODE_FAILED", message },
      }),
  };
}

function fakeDepthProvider(): DepthProvider {
  return {
    name: "fake",
    generate: (image: ImageAsset) =>
      Promise.resolve(
        createDepthAsset({
          mimeType: "application/octet-stream",
          dimensions: image.dimensions,
          metadata: { sourceImageId: image.id, minDepth: 0, maxDepth: 1 },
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
      classMap.fill(1);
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
        processingTime: 7,
        metadata: { provider: "fake" },
      });
      return Promise.resolve(semantic);
    },
  };
}

function fakeSceneAnalyzer(): SceneAnalyzer {
  return {
    analyze: (image, depth, semantic) =>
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
          processingTime: 4,
        }),
      ),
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

function fakeSceneObjectAssembler(): SceneObjectAssembler {
  return {
    assemble: (analysis) =>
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
          processingTime: 3,
        }),
      ),
  };
}

function fakePipeline() {
  return createIngestionPipeline({
    depthProvider: fakeDepthProvider(),
    segmentationProvider: fakeSegmentationProvider(),
    sceneAnalyzer: fakeSceneAnalyzer(),
    sceneObjectAssembler: fakeSceneObjectAssembler(),
    sceneBuilder: fakeSceneBuilder(),
  });
}

function makeFile(name: string, type: string, size = 1024): File {
  return new File([new Uint8Array(size)], name, { type });
}

describe("ingestImage", () => {
  it("runs the full ingestion workflow successfully", async () => {
    const registry = new AssetRegistry();
    const pipeline = fakePipeline();
    const extractor = fakeExtractor({
      dimensions: { width: 640, height: 480 },
      previewUrl: "blob:preview",
    });
    const logger = capturingLogger().logger;
    const file = makeFile("photo.png", "image/png");

    const result = await ingestImage(file, { registry, pipeline, extractor, logger });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const asset: ImageAsset = result.data.asset;
      expect(asset.type).toBe("image");
      expect(asset.mimeType).toBe("image/png");
      expect(asset.dimensions).toEqual({ width: 640, height: 480 });
      expect(result.data.previewUrl).toBe("blob:preview");
      expect(asset.metadata["filename"]).toBe("photo.png");
      expect(asset.metadata["fileSize"]).toBe(1024);
      expect(asset.metadata["previewUrl"]).toBe("blob:preview");
      expect(result.data.depth.type).toBe("depth");
      expect(result.data.semantic.type).toBe("semantic");
      expect(result.data.analysis.type).toBe("scene-analysis");
      expect(result.data.sceneObjects.type).toBe("scene-objects");
      expect(result.data.scene.type).toBe("spatial-scene");
    }
    expect(registry.size()).toBe(6);
    expect(registry.getByType("image")).toHaveLength(1);
    expect(registry.getByType("depth")).toHaveLength(1);
    expect(registry.getByType("semantic")).toHaveLength(1);
    expect(registry.getByType("scene-analysis")).toHaveLength(1);
    expect(registry.getByType("scene-objects")).toHaveLength(1);
    expect(registry.getByType("spatial-scene")).toHaveLength(1);
  });

  it("registers six first-class assets after a fresh successful ingestion", async () => {
    const registry = new AssetRegistry();
    const pipeline = fakePipeline();
    const extractor = fakeExtractor({ dimensions: { width: 4, height: 4 }, previewUrl: "blob" });
    const logger = capturingLogger().logger;

    const result = await ingestImage(makeFile("a.png", "image/png"), {
      registry,
      pipeline,
      extractor,
      logger,
    });

    expect(result.ok).toBe(true);
    expect(registry.size()).toBe(6);
    expect(registry.getByType("image")).toHaveLength(1);
    expect(registry.getByType("depth")).toHaveLength(1);
    expect(registry.getByType("semantic")).toHaveLength(1);
    expect(registry.getByType("scene-analysis")).toHaveLength(1);
    expect(registry.getByType("scene-objects")).toHaveLength(1);
    expect(registry.getByType("spatial-scene")).toHaveLength(1);
  });

  it("registers the SemanticAsset in the Asset Registry", async () => {
    const registry = new AssetRegistry();
    const pipeline = fakePipeline();
    const extractor = fakeExtractor({ dimensions: { width: 4, height: 4 }, previewUrl: "blob" });
    const logger = capturingLogger().logger;

    const result = await ingestImage(makeFile("a.png", "image/png"), {
      registry,
      pipeline,
      extractor,
      logger,
    });

    expect(result.ok).toBe(true);
    const semantics = registry.getByType("semantic");
    expect(semantics).toHaveLength(1);
    expect(semantics[0]?.type).toBe("semantic");
  });

  it("registers the SceneObjectCollectionAsset in the Asset Registry", async () => {
    const registry = new AssetRegistry();
    const pipeline = fakePipeline();
    const extractor = fakeExtractor({ dimensions: { width: 4, height: 4 }, previewUrl: "blob" });
    const logger = capturingLogger().logger;

    const result = await ingestImage(makeFile("a.png", "image/png"), {
      registry,
      pipeline,
      extractor,
      logger,
    });

    expect(result.ok).toBe(true);
    const sceneObjects = registry.getByType("scene-objects");
    expect(sceneObjects).toHaveLength(1);
    expect(sceneObjects[0]?.type).toBe("scene-objects");
  });

  it("emits the full lifecycle log sequence including semantic generation, scene analysis, and scene object assembly", async () => {
    const registry = new AssetRegistry();
    const pipeline = fakePipeline();
    const extractor = fakeExtractor({ dimensions: { width: 1, height: 1 }, previewUrl: "blob" });
    const { logger, logs } = capturingLogger();

    await ingestImage(makeFile("a.png", "image/png"), { registry, pipeline, extractor, logger });

    const messages = logs.map((l) => l.message);
    expect(messages).toContain("Validation Passed");
    expect(messages.some((m) => m.startsWith("ImageAsset Created:"))).toBe(true);
    expect(messages).toContain("Asset Registered");
    expect(messages).toContain("Pipeline Started");
    expect(messages).toContain("Semantic Generation Started");
    expect(messages.some((m) => m.startsWith("Semantic Generation Completed:"))).toBe(true);
    expect(messages.some((m) => m.startsWith("Detected Classes:"))).toBe(true);
    expect(messages.some((m) => m.startsWith("Semantic Processing Duration:"))).toBe(true);
    expect(messages).toContain("Scene Analysis Started");
    expect(messages.some((m) => m.startsWith("Scene Analysis Completed:"))).toBe(true);
    expect(messages.some((m) => m.startsWith("Connected Regions:"))).toBe(true);
    expect(messages.some((m) => m.startsWith("Scene Analysis Duration:"))).toBe(true);
    expect(messages).toContain("Scene Object Assembly Started");
    expect(messages.some((m) => m.startsWith("Scene Object Assembly Completed:"))).toBe(true);
    expect(messages.some((m) => m.startsWith("Object Count:"))).toBe(true);
    expect(messages.some((m) => m.startsWith("Category Count:"))).toBe(true);
    expect(messages.some((m) => m.startsWith("Scene Object Assembly Duration:"))).toBe(true);
    expect(messages.some((m) => m.startsWith("Pipeline Completed"))).toBe(true);
    expect(messages.some((m) => m.startsWith("SpatialScene Created:"))).toBe(true);
  });

  it("returns PIPELINE_INCOMPLETE when analysis output is missing", async () => {
    const registry = new AssetRegistry();
    // Pipeline without analyze-scene — produces depth/semantic/scene but no analysis.
    const pipeline = new Pipeline({
      stages: [
        ingestImageStage,
        createGenerateDepthStage(fakeDepthProvider()),
        createGenerateSemanticsStage(fakeSegmentationProvider()),
        createBuildSpatialSceneStage(fakeSceneBuilder()),
      ],
    });
    const extractor = fakeExtractor({ dimensions: { width: 2, height: 2 }, previewUrl: "blob" });
    const logger = capturingLogger().logger;

    const result = await ingestImage(makeFile("a.png", "image/png"), {
      registry,
      pipeline,
      extractor,
      logger,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("PIPELINE_INCOMPLETE");
  });

  it("returns PIPELINE_INCOMPLETE when scene-objects output is missing", async () => {
    const registry = new AssetRegistry();
    // Pipeline without assemble-scene-objects — produces analysis but no scene-objects.
    const pipeline = new Pipeline({
      stages: [
        ingestImageStage,
        createGenerateDepthStage(fakeDepthProvider()),
        createGenerateSemanticsStage(fakeSegmentationProvider()),
        createAnalyzeSceneStage(fakeSceneAnalyzer()),
        createBuildSpatialSceneStage(fakeSceneBuilder()),
      ],
    });
    const extractor = fakeExtractor({ dimensions: { width: 2, height: 2 }, previewUrl: "blob" });
    const logger = capturingLogger().logger;

    const result = await ingestImage(makeFile("a.png", "image/png"), {
      registry,
      pipeline,
      extractor,
      logger,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("PIPELINE_INCOMPLETE");
  });

  it("rejects an unsupported file type without registering or running the pipeline", async () => {
    const registry = new AssetRegistry();
    const pipeline = fakePipeline();
    const extractor = fakeExtractor({ dimensions: { width: 1, height: 1 }, previewUrl: "blob" });
    const { logger, logs } = capturingLogger();

    const result = await ingestImage(makeFile("doc.gif", "image/gif"), {
      registry,
      pipeline,
      extractor,
      logger,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("FILE_UNSUPPORTED_TYPE");
    expect(registry.size()).toBe(0);

    const messages = logs.map((l) => l.message);
    expect(messages.some((m) => m.startsWith("File Selected:"))).toBe(true);
    expect(messages.some((m) => m.startsWith("Validation Failed:"))).toBe(true);
    expect(messages).not.toContain("Pipeline Started");
  });

  it("rejects an empty file", async () => {
    const registry = new AssetRegistry();
    const pipeline = fakePipeline();
    const extractor = fakeExtractor({ dimensions: { width: 1, height: 1 }, previewUrl: "blob" });
    const logger = capturingLogger().logger;

    const result = await ingestImage(makeFile("empty.png", "image/png", 0), {
      registry,
      pipeline,
      extractor,
      logger,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("FILE_EMPTY");
  });

  it("rejects extraction failure as a corrupted file", async () => {
    const registry = new AssetRegistry();
    const pipeline = fakePipeline();
    const extractor = failingExtractor("corrupt");
    const logger = capturingLogger().logger;

    const result = await ingestImage(makeFile("broken.png", "image/png"), {
      registry,
      pipeline,
      extractor,
      logger,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("IMAGE_DECODE_FAILED");
    expect(registry.size()).toBe(0);
  });

  it("registers metadata from the real file (filename and fileSize)", async () => {
    const registry = new AssetRegistry();
    const pipeline = fakePipeline();
    const extractor = fakeExtractor({ dimensions: { width: 2, height: 2 }, previewUrl: "blob" });
    const logger = capturingLogger().logger;
    const file = makeFile("landscape.webp", "image/webp", 4096);

    const result = await ingestImage(file, { registry, pipeline, extractor, logger });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.asset.metadata["filename"]).toBe("landscape.webp");
      expect(result.data.asset.metadata["fileSize"]).toBe(4096);
    }
  });

  it("puts the created ImageAsset into the pipeline context", async () => {
    const registry = new AssetRegistry();
    const pipeline = createIngestionPipeline({
      depthProvider: fakeDepthProvider(),
      segmentationProvider: fakeSegmentationProvider(),
      sceneAnalyzer: fakeSceneAnalyzer(),
      sceneObjectAssembler: fakeSceneObjectAssembler(),
      sceneBuilder: fakeSceneBuilder(),
    });
    let seenAsset: unknown = undefined;
    pipeline.addStage({
      name: "probe",
      execute: (ctx) => {
        seenAsset = ctx.get("imageAsset");
        return Promise.resolve(ctx);
      },
    });
    const extractor = fakeExtractor({ dimensions: { width: 8, height: 8 }, previewUrl: "blob" });
    const logger = capturingLogger().logger;

    const result = await ingestImage(makeFile("p.png", "image/png"), {
      registry,
      pipeline,
      extractor,
      logger,
    });

    expect(result.ok).toBe(true);
    expect(seenAsset).toBe(result.ok ? result.data.asset : null);
  });
});
