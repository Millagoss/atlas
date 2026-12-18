import { SPARSE_REPLAY, type SpatialScene } from "@atlas/shared";
import { videoObjectId } from "./video-objects.js";

const magic = "ATLASM01";
const maxTableBytes = 8 * 1024 * 1024;
const maxPoints = 250000;

function requireValid(condition: unknown): asserts condition {
  if (!condition) throw new Error("Invalid or mismatched point membership");
}
function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");
}
async function checksum(bytes: Uint8Array<ArrayBuffer>) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

/** Decode only against the original, byte-identical sparse SPLAT. Never use renderer indices. */
export async function readSparseMembership(input: Uint8Array, geometry: Uint8Array) {
  requireValid(
    input.length >= 44 &&
      input.length <= 44 + maxTableBytes + 2 * maxPoints &&
      geometry.length > 0 &&
      geometry.length <= 32 * maxPoints &&
      geometry.length % 32 === 0,
  );
  const bytes = new Uint8Array(input);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const view = new DataView(bytes.buffer);
  requireValid(decoder.decode(bytes.subarray(0, 8)) === magic);
  const start = 12 + view.getUint32(8, true);
  const count = geometry.length / 32;
  requireValid(start <= 12 + maxTableBytes && start + 2 * count + 32 === bytes.length);
  const geometryHash = hex(await checksum(new Uint8Array(geometry)));
  requireValid(hex(await checksum(bytes.subarray(0, -32))) === hex(bytes.subarray(-32)));
  const raw: unknown = JSON.parse(decoder.decode(bytes.subarray(12, start)));
  requireValid(raw && typeof raw === "object");
  const meta = raw as Record<string, unknown>;
  const ids = meta["objectIds"];
  requireValid(
    meta["format"] === "splat" &&
      meta["encoding"] === "uint16le-one-based" &&
      meta["geometryHash"] === geometryHash &&
      meta["primitiveCount"] === count &&
      Array.isArray(ids) &&
      ids.length <= Math.min(count, 65535) &&
      ids.every((id: unknown) => typeof id === "string"),
  );
  const membership = new Uint16Array(count);
  const groups = Array.from({ length: ids.length }, () => [] as number[]);
  for (let i = 0; i < count; i++) {
    const ordinal = view.getUint16(start + 2 * i, true);
    membership[i] = ordinal;
    if (!ordinal) continue;
    const members = groups[ordinal - 1];
    requireValid(members);
    members.push(i);
  }
  groups.forEach((members, i) => {
    requireValid(members.length && ids[i] === videoObjectId(geometryHash, members));
  });
  return { geometryHash, objectIds: Object.freeze(ids), membership };
}

/** Binary sidecar for consumers that already have the raw geometry. */
export async function encodeSparseMembership(
  scene: SpatialScene,
): Promise<Uint8Array<ArrayBuffer>> {
  const runtime = scene[SPARSE_REPLAY],
    collection = scene.videoObjects;
  requireValid(runtime && collection?.format === "splat");
  const { membership, splatBytes } = runtime;
  requireValid(membership.length <= maxPoints && membership.length * 32 === splatBytes.length);
  const encoder = new TextEncoder();
  const table = encoder.encode(
    JSON.stringify({
      format: "splat",
      encoding: "uint16le-one-based",
      geometryHash: collection.geometryHash,
      primitiveCount: membership.length,
      objectIds: collection.objects.map((obj) => obj.id),
    }),
  );
  requireValid(table.length <= maxTableBytes);
  const start = 12 + table.length;
  const bytes = new Uint8Array(start + membership.length * 2 + 32);
  const view = new DataView(bytes.buffer);
  bytes.set(encoder.encode(magic));
  view.setUint32(8, table.length, true);
  bytes.set(table, 12);
  membership.forEach((ordinal, i) => {
    view.setUint16(start + 2 * i, ordinal, true);
  });
  bytes.set(await checksum(bytes.subarray(0, -32)), bytes.length - 32);
  // Runtime typed arrays are mutable even when their enclosing scene is frozen.
  await readSparseMembership(bytes, splatBytes);
  return bytes;
}
