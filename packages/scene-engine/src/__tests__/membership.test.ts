import { expect, it } from "vitest";
import { createSpatialScene, createVideoObjectCollectionAsset, SPARSE_REPLAY } from "@atlas/shared";
import { encodeSparseMembership, readSparseMembership } from "../membership.js";
import { videoObjectId } from "../video-objects.js";

it("round-trips exact original indices and refuses mutated point buffers or sidecars", async () => {
  const splatBytes = Uint8Array.from({ length: 160 }, (_, i) => i);
  const membership = Uint16Array.of(2, 0, 1, 2, 1);
  const geometryHash = Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", splatBytes)),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
  const point = { x: 0, y: 0, z: 0 };
  const ids = [
    [2, 4],
    [0, 3],
  ].map((indices) => videoObjectId(geometryHash, indices));
  const videoObjects = createVideoObjectCollectionAsset({
    sourceVideoId: "video",
    meshAssetId: "mesh",
    format: "splat",
    geometryHash,
    model: "fixture",
    algorithm: "v1",
    processingTime: 0,
    status: "ready",
    coordinateSpace: "scene",
    frames: [0, 7],
    objects: ids.map((id, i) => ({
      id,
      label: "Chair " + String(i + 1),
      category: "furniture",
      kind: "instance",
      frames: [0, 7],
      memberCount: 2,
      agreement: 1,
      bounds3D: { min: point, max: point },
      centroid3D: point,
    })),
  });
  const scene = createSpatialScene({
    mimeType: "application/json",
    dimensions: { width: 1, height: 1 },
    root: { id: "root", name: "room", children: [] },
    videoObjects,
    [SPARSE_REPLAY]: { splatBytes, membership },
  });
  const file = await encodeSparseMembership(scene);
  const result = await readSparseMembership(file, splatBytes);
  expect(result.objectIds).toEqual(ids);
  expect(result.membership).toEqual(membership);
  expect(new TextDecoder().decode(file)).not.toContain("Chair");
  await expect(readSparseMembership(file, splatBytes.slice().reverse())).rejects.toThrow();
  await expect(readSparseMembership(file.slice(0, -1), splatBytes)).rejects.toThrow();
  file[10] = 255;
  await expect(readSparseMembership(file, splatBytes)).rejects.toThrow();
  membership.reverse();
  await expect(encodeSparseMembership(scene)).rejects.toThrow();
});
