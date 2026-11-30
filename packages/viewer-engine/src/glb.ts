// @atlas/viewer-engine/glb — GLB model loading and material view-mode helpers.

import {
  DoubleSide,
  FrontSide,
  Mesh,
  MeshNormalMaterial,
  MeshStandardMaterial,
  type Group,
  type Material,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { ViewMode } from "./viewer.js";

export const GLB_ORIGINAL_MATERIAL_KEY = "atlasGlbOriginalMaterial" as const;

export interface GlbSource {
  readonly glbBytes?: Uint8Array | ArrayBuffer | readonly number[] | null;
  readonly glbUrl?: string | null;
}

export function extractGlbSource(meta: Readonly<Record<string, unknown>>): GlbSource | null {
  const rawBytes = meta["glbBytes"];
  const rawUrl = meta["glbUrl"];
  const glbBytes =
    rawBytes instanceof Uint8Array || rawBytes instanceof ArrayBuffer || Array.isArray(rawBytes)
      ? (rawBytes as Uint8Array | ArrayBuffer | readonly number[])
      : null;
  const glbUrl = typeof rawUrl === "string" && rawUrl.length > 0 ? rawUrl : null;
  if (!glbBytes && !glbUrl) return null;
  return { glbBytes, glbUrl };
}

function toArrayBuffer(bytes: Uint8Array | ArrayBuffer | readonly number[]): ArrayBuffer {
  if (bytes instanceof ArrayBuffer) {
    return bytes;
  }
  if (bytes instanceof Uint8Array) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return copy.buffer;
  }
  return new Uint8Array(bytes).buffer;
}

function toLoadError(err: unknown): Error {
  if (err instanceof Error) return err;
  return new Error(typeof err === "string" ? err : "Failed to load GLB model");
}

function tagGlbMeshes(root: Group): void {
  root.traverse((obj) => {
    if (!(obj instanceof Mesh)) return;
    const mesh = obj as Mesh;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (mat.side === FrontSide && mesh.geometry.hasAttribute("color")) {
        mat.side = DoubleSide;
      }
    }

    mesh.userData[GLB_ORIGINAL_MATERIAL_KEY] = mesh.material;
  });
}

/**
 * Load a binary `.glb` asset from raw bytes or a URL into a Three.js {@link Group}.
 * Preserves original mesh materials under `userData.atlasGlbOriginalMaterial` so
 * view-mode switching (`textured` / `wireframe` / `normals`) is non-destructive.
 */
export async function loadGlbModel(source: GlbSource): Promise<Group> {
  const loader = new GLTFLoader();

  if (source.glbBytes) {
    const buffer = toArrayBuffer(source.glbBytes);
    return new Promise<Group>((resolve, reject) => {
      loader.parse(
        buffer,
        "",
        (gltf) => {
          tagGlbMeshes(gltf.scene);
          resolve(gltf.scene);
        },
        (err) => {
          reject(toLoadError(err));
        },
      );
    });
  }

  const glbUrl = source.glbUrl;
  if (glbUrl) {
    return new Promise<Group>((resolve, reject) => {
      loader.load(
        glbUrl,
        (gltf) => {
          tagGlbMeshes(gltf.scene);
          resolve(gltf.scene);
        },
        undefined,
        (err) => {
          reject(toLoadError(err));
        },
      );
    });
  }

  throw new Error("GLB source requires glbBytes or glbUrl.");
}

function cloneWireframeMaterial(mat: Material): Material {
  if (mat instanceof MeshStandardMaterial) {
    const cloned = mat.clone();
    cloned.wireframe = true;
    cloned.side = DoubleSide;
    return cloned;
  }
  return new MeshStandardMaterial({
    color: 0x94a3b8,
    wireframe: true,
    side: DoubleSide,
    roughness: 0.7,
    metalness: 0.1,
  });
}

/**
 * Create or return the material for a GLB mesh given the active {@link ViewMode}.
 * In `"textured"` mode, returns `originalMaterial` directly without cloning.
 */
export function resolveGlbViewModeMaterial(
  originalMaterial: Material | Material[],
  mode: ViewMode,
): Material | Material[] {
  if (mode === "textured") {
    return originalMaterial;
  }
  if (mode === "normals") {
    return new MeshNormalMaterial({ side: DoubleSide });
  }
  if (Array.isArray(originalMaterial)) {
    return originalMaterial.map(cloneWireframeMaterial);
  }
  return cloneWireframeMaterial(originalMaterial);
}
