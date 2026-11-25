// @atlas/viewer-engine/export — 3D Scene GLB Export.
//
// P3.8 exports the reconstructed Three.js scene group to binary GLTF (.glb),
// stripping transient editor/viewer helpers such as selection and measurement overlays.

import { Group } from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";

const TRANSIENT_HELPER_NAMES = new Set(["selection-helper", "measurement-helper"]);

/**
 * Export a Three.js {@link Group} to a binary GLTF (`.glb`) buffer.
 * Transient viewer helpers (selection/measurement overlays) are excluded.
 */
export function exportSceneGroupToGLB(sceneGroup: Group): Promise<ArrayBuffer> {
  const exportRoot = new Group();
  exportRoot.name = sceneGroup.name || "atlas-scene";
  exportRoot.scale.copy(sceneGroup.scale);

  const restored: { child: (typeof sceneGroup.children)[number]; index: number }[] = [];
  const childrenSnapshot = [...sceneGroup.children];

  for (let i = 0; i < childrenSnapshot.length; i++) {
    const child = childrenSnapshot[i];
    if (!child || TRANSIENT_HELPER_NAMES.has(child.name)) continue;
    restored.push({ child, index: i });
    exportRoot.add(child);
  }

  const exporter = new GLTFExporter();

  return new Promise<ArrayBuffer>((resolve, reject) => {
    try {
      exporter.parse(
        exportRoot,
        (result) => {
          // Restore children back to the live sceneGroup
          for (const entry of restored) {
            sceneGroup.add(entry.child);
          }

          if (result instanceof ArrayBuffer) {
            resolve(result);
          } else {
            const json = JSON.stringify(result);
            const encoded = new TextEncoder().encode(json);
            resolve(encoded.buffer);
          }
        },
        (error) => {
          for (const entry of restored) {
            sceneGroup.add(entry.child);
          }
          reject(
            error instanceof Error
              ? error
              : new Error(typeof error === "string" ? error : "GLB export failed"),
          );
        },
        { binary: true },
      );
    } catch (err) {
      for (const entry of restored) {
        sceneGroup.add(entry.child);
      }
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}
