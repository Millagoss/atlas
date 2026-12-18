import type {
  SceneObjectCollectionAsset,
  SpatialScene,
  SpatialSceneNode,
  Point3D,
  Bounds3D,
} from "@atlas/shared";
import { encodeSparseMembership } from "@atlas/scene-engine";

function point({ x, y, z }: Point3D) {
  return { x, y, z };
}
function bounds({ min, max }: Bounds3D) {
  return { min: point(min), max: point(max) };
}
function exportNode(node: SpatialSceneNode): SpatialSceneNode {
  const { id, name, kind, label, objectId, category, children, bounds3D, centroid3D } = node;
  return {
    id,
    name,
    kind,
    label,
    objectId,
    category,
    children: children.map(exportNode),
    ...(bounds3D && { bounds3D: bounds(bounds3D) }),
    ...(centroid3D && { centroid3D: point(centroid3D) }),
  };
}
function safeId(value: unknown) {
  return typeof value === "string" && /^[\w:-]{1,128}$/.test(value) ? value : undefined;
}
function count(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

/** Keep image bundles compatible. Video exports only carry public graph and evidence fields. */
export function sceneExportPayload(
  spatialScene: SpatialScene,
  sceneObjects: SceneObjectCollectionAsset | null,
) {
  const {
    id,
    type,
    createdAt,
    mimeType,
    dimensions,
    root,
    metadata,
    videoObjects: video,
  } = spatialScene;
  if (
    !video &&
    metadata["sourceType"] !== "video" &&
    !(
      "splatBytes" in metadata ||
      "glbBytes" in metadata ||
      "splatUrl" in metadata ||
      "glbUrl" in metadata
    )
  )
    return { spatialScene, sceneObjects };
  const format = video?.format ?? (metadata["format"] === "glb" ? "glb" : "splat");
  const sourceVideoId = safeId(video?.sourceVideoId ?? metadata["sourceVideoId"]);
  const meshAssetId = safeId(video?.meshAssetId ?? metadata["meshAssetId"]);
  const geometryHash = video?.geometryHash;
  return {
    schema: "atlas.video-scene.v1",
    spatialScene: {
      id,
      type,
      createdAt,
      mimeType,
      dimensions: { width: dimensions.width, height: dimensions.height },
      root: exportNode(root),
      metadata: {
        sourceType: "video",
        format,
        meshAssetId,
        sourceVideoId,
        geometryHash,
        primitiveCount: count(metadata[format === "splat" ? "splatCount" : "triangleCount"]),
        vertexCount: count(metadata["vertexCount"]),
        frameCount: video?.frames.length ?? count(metadata["frameCount"]),
      },
      videoObjects: video && {
        id: video.id,
        type: video.type,
        createdAt: video.createdAt,
        mimeType: video.mimeType,
        metadata: {},
        format,
        meshAssetId,
        sourceVideoId,
        geometryHash,
        coordinateSpace: video.coordinateSpace,
        algorithm: video.algorithm,
        model: video.model,
        status: video.status,
        frames: video.frames,
        timestampsMs: video.timestampsMs,
        processingTime: video.processingTime,
        objects: video.objects.map(
          ({
            id,
            label,
            kind,
            category,
            memberCount,
            agreement,
            frames,
            bounds3D,
            centroid3D,
          }) => ({
            id,
            label,
            kind,
            category,
            memberCount,
            agreement,
            frames,
            bounds3D: bounds(bounds3D),
            centroid3D: point(centroid3D),
          }),
        ),
      },
    },
  };
}

/**
 * Download the canonical SpatialScene and SceneObjectCollectionAsset bundle as JSON.
 */
export function downloadSpatialSceneJson(
  spatialScene: SpatialScene,
  sceneObjects: SceneObjectCollectionAsset | null,
): void {
  const payload = sceneExportPayload(spatialScene, sceneObjects);
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  download(blob, spatialScene, "json");
}

export async function downloadPointMembership(scene: SpatialScene) {
  const bytes = await encodeSparseMembership(scene);
  download(new Blob([bytes], { type: "application/octet-stream" }), scene, "membership");
}

function download(blob: Blob, spatialScene: SpatialScene, extension: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `atlas-scene-${spatialScene.id.slice(0, 8)}.${extension}`;
  link.click();
  URL.revokeObjectURL(url);
}
