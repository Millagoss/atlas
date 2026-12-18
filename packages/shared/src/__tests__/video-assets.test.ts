import { describe, expect, it } from "vitest";
import {
  AssetRegistry,
  createVideoObjectCollectionAsset,
  deserializeAsset,
  serializeAsset,
  validateAsset,
} from "../index.js";
const geometryHash = "a".repeat(64);
const point = { x: -1, y: 0, z: 1 };
const chair = {
  id: geometryHash + ":1",
  label: "Chair 1",
  category: "furniture",
  kind: "instance",
  memberCount: 3,
  agreement: 0.8,
  frames: [0, 12],
  bounds3D: { min: point, max: point },
  centroid3D: point,
} as const;
const collection = createVideoObjectCollectionAsset({
  sourceVideoId: "clip",
  meshAssetId: "mesh",
  geometryHash,
  format: "splat",
  coordinateSpace: "scene",
  algorithm: "v1",
  model: "fixture",
  status: "ready",
  frames: [0, 12, 24],
  processingTime: 1,
  objects: [chair],
});
describe("video object assets", () => {
  it("registers and restores immutable observed geometry", () => {
    const registry = new AssetRegistry();
    registry.register(collection);
    expect(registry.has(collection.id)).toBe(true);
    const result = deserializeAsset(serializeAsset(collection));
    if (!result.ok || result.data.type !== "video-objects") throw new Error("round trip failed");
    expect(result.data).toEqual(collection);
    expect(Object.isFrozen(result.data.objects[0]?.bounds3D.min)).toBe(true);
    expect(Object.isFrozen(result.data.objects[0]?.frames)).toBe(true);
  });
  it("rejects inconsistent evidence and identity", () => {
    for (const objects of [
      [chair, chair],
      ...[
        { frames: [0, 1] },
        { frames: [12, 12] },
        { agreement: 1.1 },
        { memberCount: 0 },
        { centroid3D: { ...point, z: 2 } },
        { bounds3D: { min: point, max: { ...point, x: Infinity } } },
        { id: "other" },
      ].map((change) => [{ ...chair, ...change }]),
    ]) {
      expect(validateAsset({ ...collection, objects }).ok).toBe(false);
    }
  });
});
