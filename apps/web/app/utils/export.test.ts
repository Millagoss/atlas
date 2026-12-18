import { it, expect } from "vitest";
import { createSpatialScene } from "@atlas/shared";
import { sceneExportPayload } from "./export";

const base = {
  mimeType: "application/json",
  dimensions: { width: 640, height: 320 },
  root: { id: "root", name: "root", children: [] },
};
it("keeps existing image scene exports intact", () => {
  const spatialScene = createSpatialScene({ ...base, metadata: { sourceImageId: "photo" } });
  expect(sceneExportPayload(spatialScene, null)).toEqual({ spatialScene, sceneObjects: null });
});
it.each(["splat", "glb"])("omits private worker data from %s JSON", (format) => {
  const root = { ...base.root, privatePath: "private/file.jpg" };
  const scene = createSpatialScene({
    ...base,
    root,
    metadata: {
      sourceType: "video",
      format,
      splatCount: 31,
      triangleCount: 9,
      meshAssetId: "mesh-1",
      sourceVideoId: "https://private.example",
      glbBytes: new Uint8Array([32]),
      splatBytes: [25],
      token: "secret",
      poses: [],
      glbUrl: "private",
      model: "private",
      frameCount: 8,
    },
  });
  const result = sceneExportPayload(scene, null);
  expect(result).toMatchObject({
    schema: "atlas.video-scene.v1",
    spatialScene: {
      metadata: { meshAssetId: "mesh-1", format, primitiveCount: format === "splat" ? 31 : 9 },
    },
  });
  expect(JSON.stringify(result)).not.toMatch(/private|poses|secret|Bytes|Url/);
});
