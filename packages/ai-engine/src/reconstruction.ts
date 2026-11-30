// @atlas/ai-engine/reconstruction — Multi-view video-to-GLB 3D reconstruction abstraction.

import type { MeshAsset, VideoAsset } from "@atlas/shared";
import { createMeshAsset } from "@atlas/shared";

/** A single RGB keyframe sampled from a video for multi-view reconstruction. */
export interface ReconstructionFrameInput {
  /** Base64 or data URL (`data:image/jpeg;base64,...`) of the frame. */
  readonly dataUrl: string;
  /** Timestamp of this frame inside the source video, in seconds. */
  readonly timestampSeconds: number;
}

/** Input passed to a {@link ReconstructionProvider}. */
export interface ReconstructionRequest {
  readonly video: VideoAsset;
  readonly frames: readonly ReconstructionFrameInput[];
}

/**
 * Strategy that reconstructs a 3D {@link MeshAsset} (`.glb`) from a
 * {@link VideoAsset} and its sampled keyframes.
 */
export interface ReconstructionProvider {
  readonly name: string;
  reconstruct(request: ReconstructionRequest): Promise<MeshAsset>;
}

export interface RemoteReconstructionResult {
  readonly glbBytes: Uint8Array;
  readonly model: string;
  readonly vertexCount: number;
  readonly triangleCount: number;
  readonly processingTimeMs: number;
}

export type RemoteReconstructionTransport = (
  request: ReconstructionRequest,
) => Promise<RemoteReconstructionResult>;

export interface RemoteGlbReconstructionOptions {
  readonly name?: string;
  readonly transport: RemoteReconstructionTransport;
}

interface BoxSpec {
  readonly center: readonly [number, number, number];
  readonly size: readonly [number, number, number];
  readonly color: readonly [number, number, number];
}

const ROOM_PREVIEW_BOXES: readonly BoxSpec[] = [
  // Floor
  { center: [0, -0.65, 0], size: [2.4, 0.08, 2.0], color: [0.68, 0.56, 0.42] },
  // Back wall
  { center: [0, 0.1, -0.96], size: [2.4, 1.5, 0.08], color: [0.85, 0.86, 0.89] },
  // Left wall
  { center: [-1.16, 0.1, 0], size: [0.08, 1.5, 2.0], color: [0.76, 0.79, 0.84] },
  // Sofa / bench against back wall
  { center: [-0.25, -0.38, -0.58], size: [1.1, 0.45, 0.52], color: [0.24, 0.44, 0.66] },
  // Coffee table in center
  { center: [0.2, -0.48, 0.15], size: [0.65, 0.26, 0.45], color: [0.55, 0.36, 0.22] },
];

const BOX_FACES: readonly {
  readonly normal: readonly [number, number, number];
  readonly corners: readonly [
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
    readonly [number, number, number],
  ];
}[] = [
  {
    normal: [0, 0, 1],
    corners: [
      [-0.5, -0.5, 0.5],
      [0.5, -0.5, 0.5],
      [0.5, 0.5, 0.5],
      [-0.5, 0.5, 0.5],
    ],
  },
  {
    normal: [0, 0, -1],
    corners: [
      [0.5, -0.5, -0.5],
      [-0.5, -0.5, -0.5],
      [-0.5, 0.5, -0.5],
      [0.5, 0.5, -0.5],
    ],
  },
  {
    normal: [0, 1, 0],
    corners: [
      [-0.5, 0.5, 0.5],
      [0.5, 0.5, 0.5],
      [0.5, 0.5, -0.5],
      [-0.5, 0.5, -0.5],
    ],
  },
  {
    normal: [0, -1, 0],
    corners: [
      [-0.5, -0.5, -0.5],
      [0.5, -0.5, -0.5],
      [0.5, -0.5, 0.5],
      [-0.5, -0.5, 0.5],
    ],
  },
  {
    normal: [1, 0, 0],
    corners: [
      [0.5, -0.5, 0.5],
      [0.5, -0.5, -0.5],
      [0.5, 0.5, -0.5],
      [0.5, 0.5, 0.5],
    ],
  },
  {
    normal: [-1, 0, 0],
    corners: [
      [-0.5, -0.5, -0.5],
      [-0.5, -0.5, 0.5],
      [-0.5, 0.5, 0.5],
      [-0.5, 0.5, -0.5],
    ],
  },
];

function padToFour(length: number): number {
  return (length + 3) & ~3;
}

/**
 * Build a valid, self-contained glTF 2.0 binary (`.glb`) room mesh in pure
 * TypeScript so local/mock video testing exercises real `GLTFLoader` rendering.
 */
export function buildSampleRoomGlb(boxes: readonly BoxSpec[] = ROOM_PREVIEW_BOXES): {
  readonly bytes: Uint8Array;
  readonly vertexCount: number;
  readonly triangleCount: number;
} {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  for (const box of boxes) {
    for (const face of BOX_FACES) {
      const baseVertex = positions.length / 3;
      for (const [cx, cy, cz] of face.corners) {
        const vx = box.center[0] + cx * box.size[0];
        const vy = box.center[1] + cy * box.size[1];
        const vz = box.center[2] + cz * box.size[2];
        positions.push(vx, vy, vz);
        normals.push(face.normal[0], face.normal[1], face.normal[2]);
        colors.push(box.color[0], box.color[1], box.color[2]);

        if (vx < minX) minX = vx;
        if (vy < minY) minY = vy;
        if (vz < minZ) minZ = vz;
        if (vx > maxX) maxX = vx;
        if (vy > maxY) maxY = vy;
        if (vz > maxZ) maxZ = vz;
      }
      indices.push(baseVertex, baseVertex + 1, baseVertex + 2);
      indices.push(baseVertex, baseVertex + 2, baseVertex + 3);
    }
  }

  const vertexCount = positions.length / 3;
  const triangleCount = indices.length / 3;

  const posBytes = new Float32Array(positions);
  const normBytes = new Float32Array(normals);
  const colorBytes = new Float32Array(colors);
  const indexBytes = new Uint16Array(indices);

  const posByteLen = posBytes.byteLength;
  const normByteLen = normBytes.byteLength;
  const colorByteLen = colorBytes.byteLength;
  const indexByteLen = indexBytes.byteLength;

  const posOffset = 0;
  const normOffset = posOffset + posByteLen;
  const colorOffset = normOffset + normByteLen;
  const indexOffset = colorOffset + colorByteLen;
  const rawBinLen = indexOffset + indexByteLen;
  const paddedBinLen = padToFour(rawBinLen);

  const gltf = {
    asset: { version: "2.0", generator: "Atlas Mock Room Builder" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: "atlas-mock-room" }],
    materials: [
      {
        name: "vertex-color-mat",
        doubleSided: true,
        pbrMetallicRoughness: {
          baseColorFactor: [1, 1, 1, 1],
          roughnessFactor: 0.85,
          metallicFactor: 0.05,
        },
      },
    ],
    meshes: [
      {
        name: "room-mesh",
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 },
            indices: 3,
            material: 0,
          },
        ],
      },
    ],
    buffers: [{ byteLength: paddedBinLen }],
    bufferViews: [
      { buffer: 0, byteOffset: posOffset, byteLength: posByteLen, target: 34962 },
      { buffer: 0, byteOffset: normOffset, byteLength: normByteLen, target: 34962 },
      { buffer: 0, byteOffset: colorOffset, byteLength: colorByteLen, target: 34962 },
      { buffer: 0, byteOffset: indexOffset, byteLength: indexByteLen, target: 34963 },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: vertexCount,
        type: "VEC3",
        min: [minX, minY, minZ],
        max: [maxX, maxY, maxZ],
      },
      { bufferView: 1, componentType: 5126, count: vertexCount, type: "VEC3" },
      { bufferView: 2, componentType: 5126, count: vertexCount, type: "VEC3" },
      { bufferView: 3, componentType: 5123, count: indices.length, type: "SCALAR" },
    ],
  };

  const encoder = new TextEncoder();
  const jsonRaw = encoder.encode(JSON.stringify(gltf));
  const jsonPaddedLen = padToFour(jsonRaw.byteLength);
  const totalLen = 12 + 8 + jsonPaddedLen + 8 + paddedBinLen;

  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);

  // Header
  view.setUint32(0, 0x46546c67, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, totalLen, true);

  // JSON chunk
  view.setUint32(12, jsonPaddedLen, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(jsonRaw, 20);
  out.fill(0x20, 20 + jsonRaw.byteLength, 20 + jsonPaddedLen);

  // BIN chunk
  const binHeaderOffset = 20 + jsonPaddedLen;
  view.setUint32(binHeaderOffset, paddedBinLen, true);
  view.setUint32(binHeaderOffset + 4, 0x004e4942, true);

  const binStart = binHeaderOffset + 8;
  out.set(new Uint8Array(posBytes.buffer), binStart + posOffset);
  out.set(new Uint8Array(normBytes.buffer), binStart + normOffset);
  out.set(new Uint8Array(colorBytes.buffer), binStart + colorOffset);
  out.set(new Uint8Array(indexBytes.buffer), binStart + indexOffset);

  return { bytes: out, vertexCount, triangleCount };
}

/**
 * Deterministic mock reconstruction provider.
 * Produces a valid `.glb` 3D room mesh locally with zero GPU or network usage.
 */
export class MockRoomGlbProvider implements ReconstructionProvider {
  readonly name = "mock-room-glb";

  reconstruct(request: ReconstructionRequest): Promise<MeshAsset> {
    const start = Date.now();
    const { bytes, vertexCount, triangleCount } = buildSampleRoomGlb();

    return Promise.resolve(
      createMeshAsset({
        mimeType: "model/gltf-binary",
        format: "glb",
        sourceAssetId: request.video.id,
        model: this.name,
        vertexCount,
        triangleCount,
        processingTime: Math.max(1, Date.now() - start),
        metadata: {
          provider: this.name,
          frameCount: request.frames.length,
          glbBytes: bytes,
          byteLength: bytes.byteLength,
          deterministic: true,
        },
      }),
    );
  }
}

/**
 * Remote reconstruction provider delegating multi-view `.glb` reconstruction
 * to a serverless GPU worker (e.g. Modal VGGT-1B) via an injected transport.
 */
export class RemoteGlbReconstructionProvider implements ReconstructionProvider {
  readonly name: string;
  private readonly transport: RemoteReconstructionTransport;

  constructor(options: RemoteGlbReconstructionOptions) {
    this.name = options.name ?? "modal-vggt-glb";
    this.transport = options.transport;
  }

  async reconstruct(request: ReconstructionRequest): Promise<MeshAsset> {
    if (request.frames.length < 2) {
      throw new Error("Video reconstruction requires at least 2 sampled keyframes.");
    }

    const result = await this.transport(request);

    return createMeshAsset({
      mimeType: "model/gltf-binary",
      format: "glb",
      sourceAssetId: request.video.id,
      model: result.model,
      vertexCount: result.vertexCount,
      triangleCount: result.triangleCount,
      processingTime: result.processingTimeMs,
      metadata: {
        provider: this.name,
        frameCount: request.frames.length,
        glbBytes: result.glbBytes,
        byteLength: result.glbBytes.byteLength,
      },
    });
  }
}

export function createMockReconstructionProvider(): ReconstructionProvider {
  return new MockRoomGlbProvider();
}

export function createRemoteReconstructionProvider(
  options: RemoteGlbReconstructionOptions,
): ReconstructionProvider {
  return new RemoteGlbReconstructionProvider(options);
}
