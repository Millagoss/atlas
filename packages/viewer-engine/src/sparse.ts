import {
  Box3,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Points,
  PointsMaterial,
  Vector3,
  type PerspectiveCamera,
} from "three";
import type { SparseReplay } from "@atlas/shared";

const size = 6;

export function buildSparseCloud({ splatBytes, membership }: SparseReplay) {
  const rows = new DataView(splatBytes.buffer, splatBytes.byteOffset, splatBytes.byteLength);
  if (rows.byteLength !== 32 * membership.length) throw new Error("Sparse point count mismatch");
  const xyz = new Float32Array(3 * membership.length),
    rgb = new Float32Array(xyz.length);
  const neutral = new Color(0x777b88);
  const bounds = new Box3(),
    p = new Vector3(),
    color = new Color();
  for (let i = 0; i < membership.length; i++) {
    const offset = i * 32;
    p.set(
      rows.getFloat32(offset, true),
      rows.getFloat32(offset + 4, true),
      rows.getFloat32(offset + 8, true),
    );
    p.toArray(xyz, i * 3);
    const id = membership[i];
    if (id) {
      bounds.expandByPoint(p);
      color.setHSL((0.48 + (id - 1) * 0.618) % 1, 0.9, 0.56, "srgb");
    } else {
      color
        .setRGB(
          rows.getUint8(offset + 24) / 255,
          rows.getUint8(offset + 25) / 255,
          rows.getUint8(offset + 26) / 255,
          "srgb",
        )
        .lerp(neutral, 0.55);
    }
    color.toArray(rgb, i * 3);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(xyz, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(rgb, 3));
  const cloud = new Points(
    geometry,
    new PointsMaterial({ size, vertexColors: true, sizeAttenuation: false }),
  );
  return { cloud, bounds: bounds.isEmpty() ? null : bounds };
}

/** Match Three's opaque square point sprites in CSS pixels, including unassigned occluders.
 * Linear only on click, capped by the sparse replay reader. Trained splats need a different picker. */
export function pickSparsePoint(
  cloud: Points,
  camera: PerspectiveCamera,
  x: number,
  y: number,
  width: number,
  height: number,
): number | null {
  if (width <= 0 || height <= 0 || Math.abs(x) > 1 || Math.abs(y) > 1) return null;
  camera.updateMatrixWorld();
  cloud.updateWorldMatrix(true, false);
  const points = cloud.geometry.getAttribute("position");
  const p = new Vector3();
  let best = Infinity,
    hit: number | null = null;
  for (let i = 0; i < points.count; i++) {
    p.fromBufferAttribute(points, i).applyMatrix4(cloud.matrixWorld).project(camera);
    if (p.z < -1 || p.z > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1 || !Number.isFinite(p.z))
      continue;
    if (Math.abs(p.x - x) * width > size || Math.abs(p.y - y) * height > size) continue;
    if (p.z < best - 1e-7) {
      best = p.z;
      hit = i;
    } else if (Math.abs(p.z - best) <= 1e-7) hit = null;
  }
  return hit;
}
