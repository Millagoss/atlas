import { describe, it, expect } from "vitest";
import { AssetRegistry } from "@atlas/shared";
import {
  createMockReconstructionProvider,
  createMockSplatReconstructionProvider,
} from "@atlas/ai-engine";
import {
  computeKeyframeTimestamps,
  computeScaledDimensions,
  createVideoIngestionPipeline,
  ingestVideo,
  validateVideoFile,
  type VideoMetadataExtractor,
} from "../index.js";

function fakeVideoExtractor(): VideoMetadataExtractor {
  return {
    extract: () =>
      Promise.resolve({
        ok: true,
        data: {
          dimensions: { width: 1920, height: 1080 },
          durationSeconds: 10,
          previewUrl: "data:image/jpeg;base64,FRAME0",
          frames: [
            { dataUrl: "data:image/jpeg;base64,FRAME0", timestampSeconds: 0.3 },
            { dataUrl: "data:image/jpeg;base64,FRAME1", timestampSeconds: 5.0 },
            { dataUrl: "data:image/jpeg;base64,FRAME2", timestampSeconds: 9.7 },
          ],
        },
      }),
  };
}

describe("Video ingestion & keyframe sampling", () => {
  it("validates supported video MIME types and rejects unsupported files", () => {
    expect(validateVideoFile({ name: "room.mp4", size: 1024, type: "video/mp4" }).ok).toBe(true);
    expect(validateVideoFile({ name: "room.webm", size: 1024, type: "video/webm" }).ok).toBe(true);
    expect(validateVideoFile({ name: "room.mov", size: 1024, type: "video/quicktime" }).ok).toBe(
      true,
    );

    const bad = validateVideoFile({ name: "room.avi", size: 1024, type: "video/x-msvideo" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.code).toBe("FILE_UNSUPPORTED_TYPE");
  });

  it("samples evenly spaced timestamps inside video boundaries", () => {
    const ts = computeKeyframeTimestamps(10, 5);
    expect(ts).toHaveLength(5);
    expect(ts[0]).toBeGreaterThan(0);
    expect(ts[ts.length - 1]).toBeLessThan(10);
    expect(ts).toEqual([...ts].sort((a, b) => a - b));
  });

  it("scales dimensions down while preserving aspect ratio", () => {
    expect(computeScaledDimensions(1920, 1080, 518)).toEqual({ width: 518, height: 291 });
    expect(computeScaledDimensions(400, 300, 518)).toEqual({ width: 400, height: 300 });
  });

  it("ingestVideo runs the mock reconstruction pipeline and registers VideoAsset, MeshAsset, and SpatialScene", async () => {
    const registry = new AssetRegistry();
    const pipeline = createVideoIngestionPipeline({
      reconstructionProvider: createMockReconstructionProvider(),
    });
    const logs: string[] = [];

    const outcome = await ingestVideo(
      { name: "living-room.mp4", size: 2048, type: "video/mp4" } as unknown as File,
      {
        registry,
        pipeline,
        extractor: fakeVideoExtractor(),
        logger: {
          log: (_level, message) => logs.push(message),
        },
      },
    );

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error("expected success");

    expect(outcome.data.asset.type).toBe("video");
    expect(outcome.data.asset.frameCount).toBe(3);
    expect(outcome.data.mesh.type).toBe("mesh");
    expect(outcome.data.mesh.format).toBe("glb");
    expect(outcome.data.scene.type).toBe("spatial-scene");
    expect(outcome.data.scene.root.children[0]?.name).toBe("reconstructed-glb");
    expect(outcome.data.scene.metadata["glbBytes"]).toBeInstanceOf(Uint8Array);
    expect(registry.size()).toBe(3);
    expect(logs.some((l) => l.includes("GLB Reconstruction Completed"))).toBe(true);
  });

  it("ingestVideo supports 3D Gaussian Splat (.splat) pipelines", async () => {
    const registry = new AssetRegistry();
    const pipeline = createVideoIngestionPipeline({
      reconstructionProvider: createMockSplatReconstructionProvider(),
    });
    const logs: string[] = [];

    const outcome = await ingestVideo(
      { name: "room-scan.mp4", size: 2048, type: "video/mp4" } as unknown as File,
      {
        registry,
        pipeline,
        extractor: fakeVideoExtractor(),
        logger: {
          log: (_level, message) => logs.push(message),
        },
      },
    );

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error("expected success");

    expect(outcome.data.mesh.format).toBe("splat");
    expect(outcome.data.scene.root.children[0]?.name).toBe("reconstructed-splat");
    expect(outcome.data.scene.metadata["splatBytes"]).toBeInstanceOf(Uint8Array);
    expect(logs.some((l) => l.includes("Splat Reconstruction Completed"))).toBe(true);
  });
});
