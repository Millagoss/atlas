import type { DepthInferenceLogger } from "../depth-anything/logger.js";
import type { ExecutionBackend } from "../depth-anything/session.js";
import { DEFAULT_SEGMENTATION_MODEL } from "./constants.js";

export interface SegmentationModelConfig {
  readonly onnxUrl: string;
}

export interface SegmentationInferenceOutput {
  readonly logits: Float32Array;
  readonly numClasses: number;
  readonly height: number;
  readonly width: number;
}

export interface SegmentationOnnxSession {
  readonly backend: ExecutionBackend;
  run(input: Float32Array, inputShape: readonly number[]): Promise<SegmentationInferenceOutput>;
}

interface OrtTensor {
  readonly dims: readonly number[];
  readonly data: Float32Array;
}

interface OrtInferenceSession {
  readonly inputNames: readonly string[];
  readonly outputNames: readonly string[];
  run(feeds: Record<string, OrtTensor>): Promise<Record<string, OrtTensor>>;
}

interface OrtModule {
  InferenceSession: {
    create(url: string, options?: { executionProviders?: string[] }): Promise<OrtInferenceSession>;
  };
  Tensor: new (type: string, data: Float32Array, dims: readonly number[]) => OrtTensor;
}

let cachedSession: Promise<SegmentationOnnxSession> | null = null;
let cachedModelUrl: string | null = null;

async function loadOrt(): Promise<OrtModule> {
  return (await import("onnxruntime-web/webgpu")) as OrtModule;
}

async function createSession(
  model: SegmentationModelConfig,
  logger: DepthInferenceLogger,
): Promise<SegmentationOnnxSession> {
  const ort = await loadOrt();
  logger.log("info", "Segmentation model download started");

  let backend: ExecutionBackend = "wasm";
  let session: OrtInferenceSession;

  try {
    session = await ort.InferenceSession.create(model.onnxUrl, {
      executionProviders: ["webgpu"],
    });
    backend = "webgpu";
  } catch {
    session = await ort.InferenceSession.create(model.onnxUrl, {
      executionProviders: ["wasm"],
    });
    backend = "wasm";
  }

  logger.log("info", `Segmentation model ready (${backend})`);

  const inputName = session.inputNames[0];
  const outputName = session.outputNames[0];
  if (!inputName || !outputName) {
    throw new Error("Segmentation ONNX model is missing input or output tensor names");
  }

  return {
    backend,
    async run(input, inputShape) {
      const tensor = new ort.Tensor("float32", input, inputShape);
      const result = await session.run({ [inputName]: tensor });
      const output = result[outputName];
      if (!output) {
        throw new Error(`Segmentation ONNX output tensor "${outputName}" missing`);
      }
      const dims = output.dims;
      if (dims.length !== 4) {
        throw new Error(`Expected 4D segmentation logits tensor, got ${String(dims.length)}D`);
      }
      const numClasses = dims[1] ?? 0;
      const height = dims[2] ?? 0;
      const width = dims[3] ?? 0;
      if (numClasses <= 0 || height <= 0 || width <= 0) {
        throw new Error(`Invalid segmentation output dimensions: [${dims.join(", ")}]`);
      }
      return {
        logits: output.data,
        numClasses,
        height,
        width,
      };
    },
  };
}

export function getDefaultSegmentationModelConfig(): SegmentationModelConfig {
  return { ...DEFAULT_SEGMENTATION_MODEL };
}

export function getOrCreateSegmentationSession(
  model: SegmentationModelConfig,
  logger: DepthInferenceLogger,
): Promise<SegmentationOnnxSession> {
  if (!cachedSession || cachedModelUrl !== model.onnxUrl) {
    cachedModelUrl = model.onnxUrl;
    cachedSession = createSession(model, logger).catch((err: unknown) => {
      cachedSession = null;
      cachedModelUrl = null;
      throw err;
    });
  }
  return cachedSession;
}

export function resetSegmentationSessionCacheForTests(): void {
  cachedSession = null;
  cachedModelUrl = null;
}
