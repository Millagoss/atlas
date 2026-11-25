import type { ImageAsset, SemanticAsset } from "@atlas/shared";
import { createSemanticAsset } from "@atlas/shared";
import { IMAGE_PREVIEW_URL_METADATA_KEY } from "../depth-anything/constants.js";
import { loadRgbaFromUrl } from "../depth-anything/image.js";
import { createConsoleDepthLogger, type DepthInferenceLogger } from "../depth-anything/logger.js";
import { rgbaToNchwTensor } from "../depth-anything/preprocess.js";
import type { ExecutionBackend } from "../depth-anything/session.js";
import type { ModelStatus } from "../depth-anything/provider.js";
import { MockSegmentationProvider, type SegmentationProvider } from "../segmentation.js";
import { SEGFORMER_ATLAS_CLASSES, SEGMENTATION_INPUT_SIZE } from "./constants.js";
import { logitsToSemanticMask } from "./postprocess.js";
import {
  getDefaultSegmentationModelConfig,
  getOrCreateSegmentationSession,
  type SegmentationModelConfig,
  type SegmentationOnnxSession,
} from "./session.js";

export interface SegFormerProviderOptions {
  readonly model?: SegmentationModelConfig;
  readonly logger?: DepthInferenceLogger;
  readonly loadImage?: typeof loadRgbaFromUrl;
  readonly getSession?: (
    model: SegmentationModelConfig,
    logger: DepthInferenceLogger,
  ) => Promise<SegmentationOnnxSession>;
}

export interface SegFormerProviderState {
  readonly modelStatus: ModelStatus;
  readonly executionBackend: ExecutionBackend | null;
  readonly lastInferenceDurationMs: number | null;
  readonly lastInferenceError: string | null;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Browser ONNX semantic segmentation provider using SegFormer-B0 (ADE20K).
 *
 * Loads the model lazily, caches the session, and gracefully falls back to
 * {@link MockSegmentationProvider} if the browser lacks WebGPU/WASM or model
 * download/inference fails.
 */
export class SegFormerSegmentationProvider implements SegmentationProvider {
  readonly name = "segformer-b0";

  private modelStatus: ModelStatus = "idle";
  private executionBackend: ExecutionBackend | null = null;
  private lastInferenceDurationMs: number | null = null;
  private lastInferenceError: string | null = null;

  private readonly model: SegmentationModelConfig;
  private readonly logger: DepthInferenceLogger;
  private readonly loadImage: typeof loadRgbaFromUrl;
  private readonly getSession: (
    model: SegmentationModelConfig,
    logger: DepthInferenceLogger,
  ) => Promise<SegmentationOnnxSession>;
  private readonly fallback = new MockSegmentationProvider();

  constructor(options: SegFormerProviderOptions = {}) {
    this.model = options.model ?? getDefaultSegmentationModelConfig();
    this.logger = options.logger ?? createConsoleDepthLogger();
    this.loadImage = options.loadImage ?? loadRgbaFromUrl;
    this.getSession = options.getSession ?? getOrCreateSegmentationSession;
  }

  getState(): SegFormerProviderState {
    return {
      modelStatus: this.modelStatus,
      executionBackend: this.executionBackend,
      lastInferenceDurationMs: this.lastInferenceDurationMs,
      lastInferenceError: this.lastInferenceError,
    };
  }

  async segment(image: ImageAsset): Promise<SemanticAsset> {
    const previewUrl = image.metadata[IMAGE_PREVIEW_URL_METADATA_KEY];
    if (typeof previewUrl !== "string" || previewUrl.length === 0) {
      const message = "ImageAsset is missing previewUrl metadata required for segmentation";
      this.lastInferenceError = message;
      this.logger.log("warn", `${message}; using fallback segmentation`);
      return this.fallbackWithError(image, message);
    }

    const start = performance.now();
    this.lastInferenceError = null;
    this.logger.log("info", "Segmentation inference started");

    try {
      this.modelStatus = "loading";
      const [rgba, session] = await Promise.all([
        this.loadImage(previewUrl),
        this.getSession(this.model, this.logger),
      ]);
      this.modelStatus = "ready";
      this.executionBackend = session.backend;

      const tensor = rgbaToNchwTensor(rgba, SEGMENTATION_INPUT_SIZE);
      const output = await session.run(tensor, [
        1,
        3,
        SEGMENTATION_INPUT_SIZE,
        SEGMENTATION_INPUT_SIZE,
      ]);

      const { mask, confidence } = logitsToSemanticMask(
        output.logits,
        output.numClasses,
        output.height,
        output.width,
        image.dimensions.width,
        image.dimensions.height,
      );

      const durationMs = round3(Math.max(0, performance.now() - start));
      this.lastInferenceDurationMs = durationMs;
      this.logger.log("info", `Segmentation completed in ${String(durationMs)}ms`);

      return createSemanticAsset({
        mimeType: "application/octet-stream",
        dimensions: image.dimensions,
        sourceImageId: image.id,
        model: this.name,
        classes: SEGFORMER_ATLAS_CLASSES,
        masks: mask,
        confidence,
        processingTime: durationMs,
        metadata: {
          provider: this.name,
          backend: session.backend,
          modelStatus: "ready",
          classCount: SEGFORMER_ATLAS_CLASSES.length,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown segmentation error";
      this.modelStatus = "error";
      this.lastInferenceError = message;
      this.logger.log("warn", `Segmentation inference failed (${message}); using fallback`);
      return this.fallbackWithError(image, message);
    }
  }

  private async fallbackWithError(image: ImageAsset, error: string): Promise<SemanticAsset> {
    const base = await this.fallback.segment(image);
    return createSemanticAsset({
      mimeType: base.mimeType,
      dimensions: base.dimensions,
      sourceImageId: base.sourceImageId,
      model: base.model,
      classes: base.classes,
      masks: base.masks,
      confidence: base.confidence,
      processingTime: base.processingTime,
      metadata: {
        ...base.metadata,
        fallback: true,
        inferenceError: error,
      },
    });
  }
}

export function createSegFormerSegmentationProvider(
  options: SegFormerProviderOptions = {},
): SegmentationProvider {
  return new SegFormerSegmentationProvider(options);
}
