import { describe, it, expect } from "vitest";
import { SPARSE_REPLAY, serializeAsset, deserializeAsset, validateAsset } from "@atlas/shared";
import { openSparseReplay } from "../replay.js";
import { videoObjectId, queryVideoObjects, nearestVideoObject } from "../video-objects.js";

async function fixture(
  ordinals = [1, 1, 0, 2, 2],
  views = [0, 1],
  labels?: number[],
  timestampsMs = [0, 233.3],
) {
  const tracks = new Uint8Array(5 * 32),
    rows = new DataView(tracks.buffer);
  for (let i = 0; i < 5; i++) {
    rows.setFloat32(i * 32, i - 2, true);
    for (const j of [12, 16, 20]) rows.setFloat32(i * 32 + j, 0.01, true);
    tracks[32 * i + 27] = 255;
  }
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", tracks)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const objects = [
    [0, 1],
    [3, 4],
  ].map((members, i) => ({
    id: videoObjectId(sha256, members),
    views,
    count: 2,
    agreement: i ? 0.75 : 1,
    label: labels?.[i],
  }));
  const encoder = new TextEncoder();
  const meta = encoder.encode(
    JSON.stringify({
      sha256,
      objects,
      frames: [2, 9],
      ...(labels && { timestampsMs, modelHash: "b".repeat(64) }),
      count: 5,
      width: 640,
      height: 480,
      processingTime: 12,
      privateUrl: "ignore-me",
    }),
  );
  const bytes = new Uint8Array(12 + meta.length + 170 + 32);
  bytes.set(encoder.encode(labels ? "ATLASS02" : "ATLASS01"));
  const data = new DataView(bytes.buffer);
  data.setUint32(8, meta.length, true);
  bytes.set(meta, 12);
  bytes.set(tracks, 12 + meta.length);
  ordinals.forEach((n, i) => {
    data.setUint16(12 + meta.length + 160 + 2 * i, n, true);
  });
  bytes.set(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.subarray(0, -32))),
    bytes.length - 32,
  );
  return bytes.buffer;
}
describe("sparse Studio replay", () => {
  it("keeps fine labels and point order across category groups and validates times", async () => {
    const { scene, videoObjects } = await openSparseReplay(
      await fixture(undefined, undefined, [150, 19]),
    );
    expect(videoObjects.objects).toMatchObject([
      { label: "Wall 1", kind: "surface", category: "structure" },
      { label: "Chair 1", kind: "instance", category: "furniture" },
    ]);
    expect(scene.root.children.map((n) => n.name)).toEqual([
      "reconstructed-splat",
      "Furniture",
      "Structure",
    ]);
    expect(scene.root.children[1]?.children[0]?.objectId).toBe(videoObjects.objects[1]?.id);
    expect(videoObjects.timestampsMs).toEqual([0, 233.3]);
    expect(Object.isFrozen(videoObjects.timestampsMs)).toBe(true);
    expect(deserializeAsset(serializeAsset(scene)).ok).toBe(true);
    for (const times of [[1], [4, 4], [-1, 2], [4, 1]])
      await expect(
        openSparseReplay(await fixture(undefined, undefined, [19, 23], times)),
      ).rejects.toThrow();
    await expect(
      openSparseReplay(await fixture(undefined, undefined, [19, 112])),
    ).rejects.toThrow();
  });
  it("rebuilds observed extents and source references from the final point order", async () => {
    const { scene, videoObjects } = await openSparseReplay(await fixture());
    const [left, right] = videoObjects.objects;
    expect(left).toMatchObject({
      label: "Chair 1",
      centroid3D: { x: -1.5 },
      bounds3D: { min: { x: -2 }, max: { x: -1 } },
      frames: [2, 9],
    });
    expect(scene[SPARSE_REPLAY]?.membership).toEqual(Uint16Array.of(1, 1, 0, 2, 2));
    expect(nearestVideoObject(videoObjects.objects, { x: 2, y: 0, z: 0 })).toBe(right);
    expect(
      queryVideoObjects(videoObjects.objects, { category: "furniture", minAgreement: 0.9 }),
    ).toEqual([left]);
    if (!right) throw new Error("missing second chair");
    expect(queryVideoObjects(videoObjects.objects, { intersectsBounds: right.bounds3D })).toEqual([
      right,
    ]);
    const json = serializeAsset(scene);
    expect(json).not.toMatch(/splatBytes|membership|ignore-me/);
    expect(deserializeAsset(json).ok).toBe(true);
    expect(validateAsset({ ...scene, root: { ...scene.root, children: [] } }).ok).toBe(false);
  });
  it("rejects corruption, swapped assignments, unknown ordinals and bogus view references", async () => {
    const bytes = await fixture();
    new Uint8Array(bytes)[100] = 255;
    for (const bad of [
      bytes,
      bytes.slice(1),
      await fixture([2, 2, 0, 1, 1]),
      await fixture([1, 1, 3, 2, 2]),
      await fixture(undefined, [0, 2]),
    ]) {
      await expect(openSparseReplay(bad)).rejects.toThrow();
    }
  });
});
