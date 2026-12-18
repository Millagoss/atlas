import {
  SPARSE_REPLAY,
  createMeshAsset,
  createSpatialScene,
  createVideoObjectCollectionAsset,
  type VideoSceneObject,
  type SpatialSceneNode,
} from "@atlas/shared";
import { isRoomSurface, roomLabels, videoObjectId } from "./video-objects.js";
import { categorizeSemanticLabel } from "./objects.js";

export const MAX_REPLAY_BYTES = 10 * 1024 * 1024;
const axes = ["x", "y", "z"] as const;

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Invalid or mismatched Atlas sparse replay");
}
function record(value: unknown): Record<string, unknown> {
  check(typeof value === "object" && value !== null && !Array.isArray(value));
  return value as Record<string, unknown>;
}
function positive(value: unknown, limit: number): number {
  check(typeof value === "number" && Number.isInteger(value) && value > 0 && value <= limit);
  return value;
}
function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
async function digest(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}

/** Only opaque sparse tracks. V1 carries chairs, v2 preserves fine labels and model provenance. */
export async function openSparseReplay(buffer: ArrayBuffer) {
  check(buffer.byteLength >= 44 && buffer.byteLength <= MAX_REPLAY_BYTES);
  const bytes = new Uint8Array(buffer.slice(0));
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const magic = decoder.decode(bytes.subarray(0, 8));
  const room = magic === "ATLASS02";
  check(room || magic === "ATLASS01");
  const data = new DataView(bytes.buffer);
  const start = 12 + positive(data.getUint32(8, true), 1024 * 1024);
  const end = bytes.length - 32;
  check(start < end && (await digest(bytes.subarray(0, end))) === hex(bytes.subarray(end)));
  const meta = record(JSON.parse(decoder.decode(bytes.subarray(12, start))));
  const width = positive(meta["width"], 16384),
    height = positive(meta["height"], 16384);
  const count = positive(meta["count"], 250000);
  check(start + 34 * count === end);
  const splatBytes = bytes.slice(start, start + 32 * count);
  const geometryHash = await digest(splatBytes);
  check(meta["sha256"] === geometryHash);
  const raw = meta["objects"],
    frames = meta["frames"],
    processingTime = meta["processingTime"];
  check(
    Array.isArray(raw) &&
      raw.length <= Math.min(count, 65535) &&
      Array.isArray(frames) &&
      frames.length <= 256 &&
      frames.every((f: unknown) => typeof f === "number") &&
      typeof processingTime === "number",
  );
  const sourceFrames = frames;
  const modelHash = meta["modelHash"];
  const times = room ? meta["timestampsMs"] : undefined;
  check(!room || (typeof modelHash === "string" && /^[0-9a-f]{64}$/.test(modelHash)));
  check(
    times === undefined ||
      (Array.isArray(times) && times.every((t: unknown) => typeof t === "number")),
  );
  const groups = Array.from({ length: raw.length }, () => [] as number[]);
  const membership = new Uint16Array(count);
  for (let i = 0; i < count; i++) {
    const offset = start + i * 32;
    for (let j = 0; j < 3; j++) {
      const pos = data.getFloat32(offset + j * 4, true);
      check(Number.isFinite(pos) && Math.abs(pos) <= 1e4);
    }
    const scale = data.getFloat32(offset + 12, true);
    check(
      scale > 0 &&
        scale <= 1e4 &&
        scale === data.getFloat32(offset + 16, true) &&
        scale === data.getFloat32(offset + 20, true) &&
        bytes[offset + 27] === 255,
    );
    const ordinal = data.getUint16(start + 32 * count + i * 2, true);
    membership[i] = ordinal;
    if (ordinal !== 0) {
      const members = groups[ordinal - 1];
      check(members);
      members.push(i);
    }
  }
  const counters = new Map<number, number>();
  const objects = groups.map((members, index): VideoSceneObject => {
    const entry = record(raw[index]);
    const labelId = room ? entry["label"] : 19;
    check(typeof labelId === "number");
    const label = roomLabels.get(labelId);
    check(label);
    const ordinal = (counters.get(labelId) ?? 0) + 1;
    counters.set(labelId, ordinal);
    check(members.length > 0 && members.length === entry["count"]);
    const id = videoObjectId(geometryHash, members);
    const views = entry["views"],
      agreement = entry["agreement"];
    check(
      id === entry["id"] &&
        typeof agreement === "number" &&
        Array.isArray(views) &&
        views.length <= sourceFrames.length,
    );
    const support = views.map((v: unknown) => {
      check(typeof v === "number" && Number.isInteger(v));
      const frame = sourceFrames[v];
      check(frame !== undefined);
      return frame;
    });
    const min = { x: Infinity, y: Infinity, z: Infinity },
      max = { x: -Infinity, y: -Infinity, z: -Infinity },
      center = { x: 0, y: 0, z: 0 };
    for (const i of members) {
      axes.forEach((axis, j) => {
        const p = data.getFloat32(start + 32 * i + j * 4, true);
        min[axis] = Math.min(min[axis], p);
        max[axis] = Math.max(max[axis], p);
        center[axis] += p;
      });
    }
    for (const axis of axes) center[axis] /= members.length;
    return {
      id,
      label: `${label} ${String(ordinal)}`,
      kind: isRoomSurface(labelId) ? "surface" : "instance",
      category: categorizeSemanticLabel(label),
      bounds3D: { min, max },
      centroid3D: center,
      memberCount: members.length,
      agreement,
      frames: support,
    };
  });
  // Earlier local captures carry no source filename or video asset ID.
  const sourceVideoId = "replay:" + geometryHash;
  const mesh = createMeshAsset({
    sourceAssetId: sourceVideoId,
    model: "Sparse tracks",
    format: "splat",
    mimeType: "application/octet-stream",
    vertexCount: count,
    triangleCount: 0,
    processingTime: 0,
  });
  const lineage = { sourceVideoId, meshAssetId: mesh.id, format: mesh.format, geometryHash };
  const videoObjects = createVideoObjectCollectionAsset({
    ...lineage,
    algorithm: room ? "room-v2" : "v1",
    model: room ? `ADE20K sha256:${String(modelHash)}` : "Chair masks",
    coordinateSpace: "scene",
    status: objects.length ? "ready" : "empty",
    frames: sourceFrames,
    ...(times !== undefined && { timestampsMs: times }),
    processingTime,
    objects,
  });
  const children: SpatialSceneNode[] = [
    { id: mesh.id, name: "reconstructed-splat", kind: "mesh", children: [] },
  ];
  for (const category of ["furniture", "structure"] as const) {
    const grouped = objects.filter((obj) => obj.category === category);
    if (!grouped.length) continue;
    children.push({
      id: category,
      name: category === "furniture" ? "Furniture" : "Structure",
      kind: "category",
      category,
      children: grouped.map(({ id, label, bounds3D, centroid3D }) => ({
        id,
        name: label,
        kind: "object",
        objectId: id,
        label,
        category,
        bounds3D,
        centroid3D,
        children: [],
      })),
    });
  }
  const scene = createSpatialScene({
    mimeType: "application/json",
    dimensions: { width, height },
    metadata: {
      ...lineage,
      sourceType: "video",
      splatCount: count,
      nodeCount: 1 + children.length + objects.length,
    },
    root: { id: "root", name: "Sparse replay", kind: "root", children },
    videoObjects,
    [SPARSE_REPLAY]: { splatBytes, membership },
  });
  return { mesh, videoObjects, scene };
}
