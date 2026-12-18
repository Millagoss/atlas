import { it, expect, vi } from "vitest";
import { PerspectiveCamera, Vector3 } from "three";
import { buildSparseCloud, pickSparsePoint } from "../sparse.js";
import { disposeObject3D } from "../resources.js";

function fixture(xyz: number[][], ordinals: number[]) {
  const splatBytes = new Uint8Array(32 * xyz.length);
  const data = new DataView(splatBytes.buffer);
  xyz.forEach((p, i) => {
    p.forEach((v, j) => {
      data.setFloat32(i * 32 + j * 4, v, true);
    });
  });
  return buildSparseCloud({ splatBytes, membership: Uint16Array.from(ordinals) });
}
it("keeps file indices during camera changes, misses gaps and disposes point buffers", () => {
  const { cloud, bounds } = fixture(
    [
      [-1, 0, 0],
      [1, 0, 0],
      [4, 0, 0],
    ],
    [1, 2, 0],
  );
  const camera = new PerspectiveCamera(50, 1, 0.01, 100);
  expect(bounds?.max.x).toBe(1);
  for (const z of [4, -4]) {
    camera.position.set(0, 0, z);
    camera.lookAt(0, 0, 0);
    expect(pickSparsePoint(cloud, camera, 0, 0, 800, 800)).toBeNull();
    for (const x of [-1, 1]) {
      const p = new Vector3(x, 0, 0).project(camera);
      expect(pickSparsePoint(cloud, camera, p.x, p.y, 800, 800)).toBe(x < 0 ? 0 : 1);
    }
  }
  const dispose = vi.spyOn(cloud.geometry, "dispose");
  disposeObject3D(cloud);
  expect(dispose).toHaveBeenCalledOnce();
});
it("respects unassigned foreground points, clipping and ambiguous depth", () => {
  const camera = new PerspectiveCamera(50, 1, 0.01, 100);
  const { cloud } = fixture(
    [
      [0, 0, -2],
      [0, 0, -1],
      [0, 0, 1],
    ],
    [2, 0, 1],
  );
  expect(pickSparsePoint(cloud, camera, 0, 0, 800, 800)).toBe(1);
  const tie = fixture(
    [
      [0, 0, -1],
      [0, 0, -1],
    ],
    [1, 2],
  );
  expect(pickSparsePoint(tie.cloud, camera, 0, 0, 800, 800)).toBeNull();
});
