import { describe, it, expect } from "vitest";
import { assembleVideoObjects, roomLabels, type VideoMask } from "../video-objects.js";

const link = (view: number, x: number, quality = 127) => ((quality << 25) | (x << 5) | view) >>> 0;
const chair = 19;
const masks: VideoMask[] = [0, 7, 31].map((requestIndex, i) => ({
  requestIndex,
  width: 5,
  height: 1,
  labels: Uint8Array.of(chair, chair, i === 0 ? chair : 0, chair, chair),
}));

const positions = new Float32Array([
  0, 0, 0, 0.05, 0, 0, 0.1, 0, 0, 0.15, 0, 0, 0.2, 0, 0, 0.25, 0, 0,
]);
// Both chairs touch in view 0. Left/right order reverses in view 31.
const links = new Uint32Array(
  [0, 1, 1, 3, 3, 4].flatMap((x) => [link(0, x), link(7, x), link(31, 4 - x)]),
);
const run = (views = masks, rows = links) =>
  assembleVideoObjects(positions, rows, views, 0.11, "test-hash");

describe("multi-view assembly", () => {
  it("counts out-of-scope classes against the winner and never assigns their points", () => {
    const mask = (requestIndex: number, labels: number[]) => ({
      requestIndex,
      width: 2,
      height: 1,
      labels: Uint8Array.from(labels),
    });
    const views = [mask(0, [19, 112]), mask(1, [19, 112]), mask(2, [112, 112])];
    const runRoom = (quality: number) =>
      assembleVideoObjects(
        new Float32Array(6),
        Uint32Array.of(
          link(0, 0),
          link(1, 0),
          link(2, 0, quality),
          link(0, 1),
          link(1, 1),
          link(2, 1),
        ),
        views,
        0.05,
        "fixture",
        1,
        roomLabels,
      );
    expect(runRoom(127).objects).toEqual([]);
    const accepted = runRoom(64);
    expect(accepted.objects[0]?.agreement).toBeCloseTo(254 / 318);
    expect(accepted.membership).toEqual(Uint16Array.of(1, 0));
  });
  it("separates touching chair silhouettes, even with a 3D neighbor crossing the gap", () => {
    const result = run();
    expect(result.objects.map((o) => o.label)).toEqual([chair, chair]);
    expect(Array.from(result.membership)).toEqual([1, 1, 1, 2, 2, 2]);
    expect(result.objects[0]?.views).toEqual([0, 7, 31]);
    expect(run([...masks].reverse())).toEqual(result);
    expect(run(masks.slice(1)).objects.map((o) => o.id)).toEqual(result.objects.map((o) => o.id));
  });
  it("keeps a bridge from merging groups with conflicting evidence", () => {
    const rows = links.slice();
    rows[7] = 0;
    rows[8] = link(12, 1);
    const extra = { width: 5, height: 1, labels: new Uint8Array(5).fill(chair), requestIndex: 12 };
    const result = assembleVideoObjects(positions, rows, [...masks, extra], 0.11, "bridge", 1);
    expect(result.membership[0]).not.toBe(result.membership[5]);
  });
  it("abstains for a single view, weak agreement or contradictory votes", () => {
    expect(run(masks.slice(0, 1)).objects).toEqual([]);
    const wrong = { requestIndex: 0, width: 5, height: 1, labels: new Uint8Array(5).fill(15) };
    expect(run([wrong, ...masks.slice(1)]).objects).toEqual([]);
    expect(run(masks.map((m) => ({ ...m, scores: new Uint8Array(5).fill(10) }))).objects).toEqual(
      [],
    );
  });
  it("rejects mismatched shapes, out-of-bounds pixels and duplicate observations", () => {
    expect(() => run(masks, links.slice(3))).toThrow(/reconstruction/);
    const rows = links.slice();
    rows[0] = link(0, 5);
    expect(() => run(masks, rows)).toThrow(/outside/);
    rows[0] = link(7, 1);
    expect(() => run(masks, rows)).toThrow(/Duplicate/);
  });
});
