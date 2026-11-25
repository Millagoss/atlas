import { describe, it, expect, vi } from "vitest";
import { createImageAsset } from "@atlas/shared";
import {
  SegFormerSegmentationProvider,
  createSegFormerSegmentationProvider,
  SEGFORMER_ATLAS_CLASSES,
  mapAde20kToAtlasClassIndex,
} from "../index.js";
import { logitsToSemanticMask } from "../segformer/postprocess.js";

function makeImage(previewUrl?: string) {
  return createImageAsset({
    mimeType: "image/png",
    dimensions: { width: 4, height: 4 },
    metadata: previewUrl ? { previewUrl } : {},
  });
}

describe("SegFormerSegmentationProvider (P3.9)", () => {
  it("maps ADE20K class indices to Atlas semantic classes", () => {
    expect(SEGFORMER_ATLAS_CLASSES[mapAde20kToAtlasClassIndex(1)]).toBe("building");
    expect(SEGFORMER_ATLAS_CLASSES[mapAde20kToAtlasClassIndex(2)]).toBe("sky");
    expect(SEGFORMER_ATLAS_CLASSES[mapAde20kToAtlasClassIndex(4)]).toBe("vegetation");
    expect(SEGFORMER_ATLAS_CLASSES[mapAde20kToAtlasClassIndex(9)]).toBe("ground");
    expect(SEGFORMER_ATLAS_CLASSES[mapAde20kToAtlasClassIndex(149)]).toBe("object");
  });

  it("logitsToSemanticMask produces resized classMap and confidence stats", () => {
    // 3 classes, 2x2 output logits -> resize to 4x4
    // Top row: ADE class 2 (sky); bottom row: ADE class 1 (building)
    const numClasses = 3;
    const outH = 2;
    const outW = 2;
    const logits = new Float32Array(numClasses * outH * outW);
    // Class 2 wins at (0,0), (0,1)
    logits[2 * 4 + 0] = 5.0;
    logits[2 * 4 + 1] = 5.0;
    // Class 1 wins at (1,0), (1,1)
    logits[1 * 4 + 2] = 5.0;
    logits[1 * 4 + 3] = 5.0;

    const { mask, confidence } = logitsToSemanticMask(logits, numClasses, outH, outW, 4, 4);
    expect(mask.classMap.length).toBe(16);
    expect(mask.regionCount).toBe(2);
    expect(confidence).toBeGreaterThan(0.9);
  });

  it("runs inference with injected session and image loader", async () => {
    const loadImage = vi.fn().mockResolvedValue({
      pixels: new Uint8ClampedArray(4 * 4 * 4).fill(128),
      width: 4,
      height: 4,
    });

    // 3 classes, 2x2 output
    const logits = new Float32Array(3 * 2 * 2);
    logits[2 * 4 + 0] = 4.0; // sky
    logits[2 * 4 + 1] = 4.0;
    logits[1 * 4 + 2] = 4.0; // building
    logits[1 * 4 + 3] = 4.0;

    const run = vi.fn().mockResolvedValue({
      logits,
      numClasses: 3,
      height: 2,
      width: 2,
    });

    const provider = new SegFormerSegmentationProvider({
      loadImage,
      getSession: vi.fn().mockResolvedValue({ backend: "webgpu", run }),
      logger: { log: vi.fn() },
    });

    const result = await provider.segment(makeImage("blob:http://localhost/test"));

    expect(result.type).toBe("semantic");
    expect(result.model).toBe("segformer-b0");
    expect(result.metadata["backend"]).toBe("webgpu");
    expect(result.masks.regionCount).toBe(2);
    expect(provider.getState().modelStatus).toBe("ready");
    expect(provider.getState().executionBackend).toBe("webgpu");
  });

  it("falls back gracefully to mock segmentation when previewUrl is missing or session fails", async () => {
    const provider = createSegFormerSegmentationProvider({
      loadImage: vi.fn().mockResolvedValue({
        pixels: new Uint8ClampedArray(4 * 4 * 4).fill(128),
        width: 4,
        height: 4,
      }),
      getSession: vi.fn().mockRejectedValue(new Error("offline")),
      logger: { log: vi.fn() },
    });

    const missingUrlResult = await provider.segment(makeImage());
    expect(missingUrlResult.metadata["fallback"]).toBe(true);
    expect(missingUrlResult.masks.regionCount).toBeGreaterThan(0);

    const failedSessionResult = await provider.segment(makeImage("blob:http://localhost/fail"));
    expect(failedSessionResult.metadata["fallback"]).toBe(true);
    expect(failedSessionResult.metadata["inferenceError"]).toBe("offline");
  });
});
