// @atlas/viewer-engine/splat — 3D Gaussian Splat (.splat) scene loader.

import type { Group } from "three";
import { extractBinaryAndUrl, toArrayBuffer, type BinaryByteInput } from "./binary.js";
import type { Vec3 } from "./framing.js";

export interface SplatSource {
  readonly splatBytes?: BinaryByteInput | null;
  readonly splatUrl?: string | null;
}

export interface SplatBounds {
  readonly min: Vec3;
  readonly max: Vec3;
}

export interface SplatViewerHandle {
  readonly group: Group;
  readonly bounds: SplatBounds | null;
  isSortRunning(): boolean;
  dispose(): Promise<void>;
}

/** Extract `.splat` byte or URL source from {@link SpatialScene.metadata}. */
export function extractSplatSource(meta: Readonly<Record<string, unknown>>): SplatSource | null {
  const extracted = extractBinaryAndUrl(meta, "splatBytes", "splatUrl");
  if (!extracted) return null;
  return { splatBytes: extracted.bytes, splatUrl: extracted.url };
}

/**
 * Dynamically load `@mkkellogg/gaussian-splats-3d` in the browser and build a
 * Three.js {@link Group}-backed `DropInViewer` for the supplied `.splat` asset.
 *
 * Uses dynamic import and disables `sharedMemoryForWorkers` so SSR builds and
 * pages without COOP/COEP headers render cleanly without `SharedArrayBuffer`.
 */
export async function loadSplatModel(source: SplatSource): Promise<SplatViewerHandle> {
  if (!source.splatBytes && !source.splatUrl) {
    throw new Error("Splat source requires splatBytes or splatUrl.");
  }

  const GaussianSplats3D = await import("@mkkellogg/gaussian-splats-3d");
  const dropInViewer = new GaussianSplats3D.DropInViewer({
    sharedMemoryForWorkers: false,
    gpuAcceleratedSort: false,
    showLoadingUI: false,
    sceneRevealMode: GaussianSplats3D.SceneRevealMode.Instant,
  });
  dropInViewer.name = "splat-dropin-viewer";

  let objectUrl: string | null = null;
  let url: string;
  if (source.splatBytes) {
    objectUrl = URL.createObjectURL(
      new Blob([toArrayBuffer(source.splatBytes)], { type: "application/octet-stream" }),
    );
    url = objectUrl;
  } else {
    if (!source.splatUrl) {
      throw new Error("Splat source requires splatBytes or splatUrl.");
    }
    url = source.splatUrl;
  }

  try {
    await dropInViewer.addSplatScene(url, {
      format: GaussianSplats3D.SceneFormat.Splat,
      showLoadingUI: false,
      splatAlphaRemovalThreshold: 1,
    });
  } catch (err) {
    void dropInViewer.dispose().catch(() => {
      /* ignore failed initialization cleanup errors */
    });
    throw err;
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }

  let bounds: SplatBounds | null = null;
  const splatCount = dropInViewer.splatMesh?.getSplatCount() ?? 0;
  if (dropInViewer.splatMesh && splatCount > 0) {
    const box = dropInViewer.splatMesh.computeBoundingBox(true);
    if (
      Number.isFinite(box.min.x) &&
      Number.isFinite(box.max.x) &&
      (box.max.x > box.min.x || box.max.y > box.min.y || box.max.z > box.min.z)
    ) {
      bounds = {
        min: { x: box.min.x, y: box.min.y, z: box.min.z },
        max: { x: box.max.x, y: box.max.y, z: box.max.z },
      };
    }
  }

  return {
    group: dropInViewer,
    bounds,
    isSortRunning: () => Boolean(dropInViewer.viewer?.sortRunning),
    dispose: () => dropInViewer.dispose(),
  };
}
