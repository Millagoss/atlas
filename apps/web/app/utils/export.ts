import type { SceneObjectCollectionAsset, SpatialScene } from "@atlas/shared";

/**
 * Download the canonical SpatialScene and SceneObjectCollectionAsset bundle as JSON.
 */
export function downloadSpatialSceneJson(
  spatialScene: SpatialScene,
  sceneObjects: SceneObjectCollectionAsset | null,
): void {
  const payload = { spatialScene, sceneObjects };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `atlas-scene-${spatialScene.id.slice(0, 8)}.json`;
  link.click();
  URL.revokeObjectURL(url);
}
