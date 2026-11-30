import { describe, it, expect, vi } from "vitest";
import { createVideoAsset } from "@atlas/shared";
import {
  buildSampleRoomGlb,
  buildSampleRoomSplat,
  createMockReconstructionProvider,
  createMockSplatReconstructionProvider,
  createRemoteReconstructionProvider,
} from "../reconstruction.js";

function makeSampleVideo() {
  return createVideoAsset({
    mimeType: "video/mp4",
    dimensions: { width: 1280, height: 720 },
    durationSeconds: 12,
    frameCount: 8,
  });
}

describe("Video-to-GLB reconstruction providers", () => {
  it("buildSampleRoomGlb emits a valid glTF 2.0 binary header and chunks", () => {
    const { bytes, vertexCount, triangleCount } = buildSampleRoomGlb();
    const view = new DataView(bytes.buffer);

    expect(view.getUint32(0, true)).toBe(0x46546c67); // "glTF"
    expect(view.getUint32(4, true)).toBe(2); // version 2
    expect(view.getUint32(8, true)).toBe(bytes.byteLength);
    expect(view.getUint32(16, true)).toBe(0x4e4f534a); // "JSON"
    expect(vertexCount).toBeGreaterThan(0);
    expect(triangleCount).toBeGreaterThan(0);
  });

  it("MockRoomGlbProvider produces a valid MeshAsset with embedded GLB bytes", async () => {
    const provider = createMockReconstructionProvider();
    const video = makeSampleVideo();
    const mesh = await provider.reconstruct({
      video,
      frames: [
        { dataUrl: "data:image/jpeg;base64,AAA", timestampSeconds: 1 },
        { dataUrl: "data:image/jpeg;base64,BBB", timestampSeconds: 5 },
      ],
    });

    expect(mesh.type).toBe("mesh");
    expect(mesh.format).toBe("glb");
    expect(mesh.sourceAssetId).toBe(video.id);
    expect(mesh.model).toBe("mock-room-glb");
    expect(mesh.vertexCount).toBeGreaterThan(0);
    expect(mesh.triangleCount).toBeGreaterThan(0);
    expect(mesh.metadata["glbBytes"]).toBeInstanceOf(Uint8Array);
  });

  it("RemoteGlbReconstructionProvider delegates to transport and rejects <2 frames", async () => {
    const transport = vi.fn().mockResolvedValue({
      glbBytes: new Uint8Array([0x67, 0x6c, 0x54, 0x46]),
      model: "vggt-1b-tsdf",
      vertexCount: 1200,
      triangleCount: 2100,
      processingTimeMs: 4200,
    });

    const provider = createRemoteReconstructionProvider({ transport });
    const video = makeSampleVideo();

    await expect(
      provider.reconstruct({
        video,
        frames: [{ dataUrl: "data:image/jpeg;base64,AAA", timestampSeconds: 0 }],
      }),
    ).rejects.toThrow(/at least 2/);

    const mesh = await provider.reconstruct({
      video,
      frames: [
        { dataUrl: "data:image/jpeg;base64,AAA", timestampSeconds: 1 },
        { dataUrl: "data:image/jpeg;base64,BBB", timestampSeconds: 4 },
      ],
    });

    expect(transport).toHaveBeenCalledTimes(1);
    expect(mesh.model).toBe("vggt-1b-tsdf");
    expect(mesh.vertexCount).toBe(1200);
    expect(mesh.triangleCount).toBe(2100);
    expect(mesh.processingTime).toBe(4200);
  });

  it("buildSampleRoomSplat and MockRoomSplatProvider produce valid 32-byte .splat buffers", async () => {
    const { bytes, splatCount } = buildSampleRoomSplat();
    expect(splatCount).toBeGreaterThan(100);
    expect(bytes.byteLength).toBe(splatCount * 32);

    const provider = createMockSplatReconstructionProvider();
    const video = makeSampleVideo();
    const splatMesh = await provider.reconstruct({
      video,
      frames: [
        { dataUrl: "data:image/jpeg;base64,AAA", timestampSeconds: 1 },
        { dataUrl: "data:image/jpeg;base64,BBB", timestampSeconds: 5 },
      ],
    });

    expect(splatMesh.format).toBe("splat");
    expect(splatMesh.model).toBe("mock-room-splat");
    expect(splatMesh.vertexCount).toBe(splatCount);
    expect(splatMesh.triangleCount).toBe(0);
    expect(splatMesh.metadata["splatBytes"]).toBeInstanceOf(Uint8Array);
  });

  it("RemoteGlbReconstructionProvider supports .splat artifacts via transport", async () => {
    const fakeSplat = new Uint8Array(64);
    const transport = vi.fn().mockResolvedValue({
      format: "splat",
      splatBytes: fakeSplat,
      model: "vggt-1b-gsplat",
      vertexCount: 2,
      triangleCount: 0,
      processingTimeMs: 3100,
    });

    const provider = createRemoteReconstructionProvider({
      name: "remote-vggt-gsplat",
      transport,
    });
    const mesh = await provider.reconstruct({
      video: makeSampleVideo(),
      frames: [
        { dataUrl: "data:image/jpeg;base64,AAA", timestampSeconds: 1 },
        { dataUrl: "data:image/jpeg;base64,BBB", timestampSeconds: 4 },
      ],
    });

    expect(mesh.format).toBe("splat");
    expect(mesh.model).toBe("vggt-1b-gsplat");
    expect(mesh.vertexCount).toBe(2);
    expect(mesh.triangleCount).toBe(0);
    expect(mesh.metadata["splatBytes"]).toEqual(fakeSplat);
  });
});
