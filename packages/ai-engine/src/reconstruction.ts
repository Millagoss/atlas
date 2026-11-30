// @atlas/ai-engine/reconstruction — Multi-view video-to-3D reconstruction abstraction.

import type { MeshAsset, MeshFormat, VideoAsset } from "@atlas/shared";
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
  readonly format?: MeshFormat;
}

/**
 * Strategy that reconstructs a 3D {@link MeshAsset} (`.glb` or `.splat`) from
 * a {@link VideoAsset} and its sampled keyframes.
 */
export interface ReconstructionProvider {
  readonly name: string;
  reconstruct(request: ReconstructionRequest): Promise<MeshAsset>;
}

export interface RemoteReconstructionResult {
  readonly format?: MeshFormat;
  readonly glbBytes?: Uint8Array;
  readonly splatBytes?: Uint8Array;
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

const SPLAT_ROW_BYTES = 32;

/**
 * Build a valid, self-contained 32-byte-per-splat `.splat` binary room scene in
 * pure TypeScript so local/mock testing exercises real Gaussian Splat rendering.
 */
export function buildSampleRoomSplat(
  boxes: readonly BoxSpec[] = ROOM_PREVIEW_BOXES,
  samplesPerMeter = 8,
): {
  readonly bytes: Uint8Array;
  readonly splatCount: number;
} {
  const splats: {
    x: number;
    y: number;
    z: number;
    sx: number;
    sy: number;
    sz: number;
    r: number;
    g: number;
    b: number;
  }[] = [];

  for (const box of boxes) {
    const shade = 0.88;
    for (const face of BOX_FACES) {
      const c0 = face.corners[0];
      const c1 = face.corners[1];
      const c3 = face.corners[3];
      const ux = (c1[0] - c0[0]) * box.size[0];
      const uy = (c1[1] - c0[1]) * box.size[1];
      const uz = (c1[2] - c0[2]) * box.size[2];
      const vx = (c3[0] - c0[0]) * box.size[0];
      const vy = (c3[1] - c0[1]) * box.size[1];
      const vz = (c3[2] - c0[2]) * box.size[2];

      const uLen = Math.hypot(ux, uy, uz);
      const vLen = Math.hypot(vx, vy, vz);
      const nU = Math.max(2, Math.min(20, Math.round(uLen * samplesPerMeter)));
      const nV = Math.max(2, Math.min(20, Math.round(vLen * samplesPerMeter)));

      const stepU = (uLen / nU) * 0.72;
      const stepV = (vLen / nV) * 0.72;
      const nx = Math.abs(face.normal[0]);
      const ny = Math.abs(face.normal[1]);
      const nz = Math.abs(face.normal[2]);

      const sx =
        nx > 0.5
          ? 0.014
          : Math.max(0.02, Math.abs(ux / uLen) * stepU + Math.abs(vx / vLen) * stepV);
      const sy =
        ny > 0.5
          ? 0.014
          : Math.max(0.02, Math.abs(uy / uLen) * stepU + Math.abs(vy / vLen) * stepV);
      const sz =
        nz > 0.5
          ? 0.014
          : Math.max(0.02, Math.abs(uz / uLen) * stepU + Math.abs(vz / vLen) * stepV);
      const faceShade = ny > 0.5 ? 1 : nz > 0.5 ? shade : shade * 0.94;

      const r = Math.max(0, Math.min(255, Math.round(box.color[0] * faceShade * 255)));
      const g = Math.max(0, Math.min(255, Math.round(box.color[1] * faceShade * 255)));
      const b = Math.max(0, Math.min(255, Math.round(box.color[2] * faceShade * 255)));

      const baseX = box.center[0] + c0[0] * box.size[0];
      const baseY = box.center[1] + c0[1] * box.size[1];
      const baseZ = box.center[2] + c0[2] * box.size[2];

      for (let iu = 0; iu < nU; iu++) {
        const su = (iu + 0.5) / nU;
        for (let iv = 0; iv < nV; iv++) {
          const sv = (iv + 0.5) / nV;
          splats.push({
            x: baseX + su * ux + sv * vx,
            y: baseY + su * uy + sv * vy,
            z: baseZ + su * uz + sv * vz,
            sx,
            sy,
            sz,
            r,
            g,
            b,
          });
        }
      }
    }
  }

  const out = new Uint8Array(splats.length * SPLAT_ROW_BYTES);
  const view = new DataView(out.buffer);
  for (const [i, s] of splats.entries()) {
    const offset = i * SPLAT_ROW_BYTES;
    view.setFloat32(offset, s.x, true);
    view.setFloat32(offset + 4, s.y, true);
    view.setFloat32(offset + 8, s.z, true);
    view.setFloat32(offset + 12, s.sx, true);
    view.setFloat32(offset + 16, s.sy, true);
    view.setFloat32(offset + 20, s.sz, true);
    out[offset + 24] = s.r;
    out[offset + 25] = s.g;
    out[offset + 26] = s.b;
    out[offset + 27] = 255;
    out[offset + 28] = 255;
    out[offset + 29] = 128;
    out[offset + 30] = 128;
    out[offset + 31] = 128;
  }

  return { bytes: out, splatCount: splats.length };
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
 * Deterministic mock Gaussian Splat reconstruction provider.
 * Produces a valid `.splat` 3D room scene locally with zero GPU or network usage.
 */
export class MockRoomSplatProvider implements ReconstructionProvider {
  readonly name = "mock-room-splat";

  reconstruct(request: ReconstructionRequest): Promise<MeshAsset> {
    const start = Date.now();
    const { bytes, splatCount } = buildSampleRoomSplat();

    return Promise.resolve(
      createMeshAsset({
        mimeType: "application/octet-stream",
        format: "splat",
        sourceAssetId: request.video.id,
        model: this.name,
        vertexCount: splatCount,
        triangleCount: 0,
        processingTime: Math.max(1, Date.now() - start),
        metadata: {
          provider: this.name,
          frameCount: request.frames.length,
          splatBytes: bytes,
          splatCount,
          byteLength: bytes.byteLength,
          deterministic: true,
        },
      }),
    );
  }
}

/**
 * Remote reconstruction provider delegating multi-view `.glb` or `.splat`
 * reconstruction to a serverless GPU worker via an injected transport.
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
    const format: MeshFormat = result.format ?? (result.splatBytes ? "splat" : "glb");
    const artifactBytes = format === "splat" ? result.splatBytes : result.glbBytes;
    if (!artifactBytes || artifactBytes.byteLength === 0) {
      throw new Error(`Remote reconstruction returned empty ${format.toUpperCase()} bytes.`);
    }

    return createMeshAsset({
      mimeType: format === "splat" ? "application/octet-stream" : "model/gltf-binary",
      format,
      sourceAssetId: request.video.id,
      model: result.model,
      vertexCount: result.vertexCount,
      triangleCount: format === "splat" ? 0 : result.triangleCount,
      processingTime: result.processingTimeMs,
      metadata: {
        provider: this.name,
        frameCount: request.frames.length,
        byteLength: artifactBytes.byteLength,
        ...(format === "splat"
          ? { splatBytes: artifactBytes, splatCount: result.vertexCount }
          : { glbBytes: artifactBytes }),
      },
    });
  }
}

export function createMockReconstructionProvider(): ReconstructionProvider {
  return new MockRoomGlbProvider();
}

export function createMockSplatReconstructionProvider(): ReconstructionProvider {
  return new MockRoomSplatProvider();
}

export function createRemoteReconstructionProvider(
  options: RemoteGlbReconstructionOptions,
): ReconstructionProvider {
  return new RemoteGlbReconstructionProvider(options);
}
