import { describe, it, expect } from "vitest";
import type { SpatialScene, SpatialSceneNode } from "@atlas/shared";
import { validateSceneOrientation, formatOrientationResult } from "../orientation.js";

function makeSceneNode(overrides: Partial<SpatialSceneNode> = {}): SpatialSceneNode {
  return {
    id: "node-1",
    name: "test-node",
    children: [],
    ...overrides,
  };
}

function makeScene(overrides: Partial<SpatialScene> = {}): SpatialScene {
  return {
    id: "scene-1",
    type: "spatial-scene",
    createdAt: "2025-06-30T12:00:00.000Z",
    mimeType: "application/json",
    dimensions: { width: 1600, height: 900 },
    root: makeSceneNode({ id: "root-1", name: "root", children: [] }),
    metadata: {
      meshBoundsMin: { x: -0.889, y: -0.5, z: -0.175 },
      meshBoundsMax: { x: 0.889, y: 0.5, z: 0.175 },
      meshNormals: [0, 0, 1, 0, 0, 1],
    },
    ...overrides,
  };
}

describe("validateSceneOrientation", () => {
  it("passes for a correctly oriented scene", () => {
    const result = validateSceneOrientation(makeScene());
    expect(result.valid).toBe(true);
    expect(result.issues).toHaveLength(0);
    expect(formatOrientationResult(result)).toBe("passed");
  });

  it("fails when bounds metadata is missing", () => {
    const result = validateSceneOrientation(makeScene({ metadata: {} }));
    expect(result.valid).toBe(false);
    expect(result.issues.some((i) => i.code === "missing-bounds")).toBe(true);
  });

  it("detects aspect ratio mismatch", () => {
    const result = validateSceneOrientation(
      makeScene({
        dimensions: { width: 100, height: 100 },
        metadata: {
          meshBoundsMin: { x: -1, y: -0.5, z: -0.1 },
          meshBoundsMax: { x: 1, y: 0.5, z: 0.1 },
          meshNormals: [0, 0, 1],
        },
      }),
    );
    expect(result.valid).toBe(false);
    expect(result.issues.some((i) => i.code === "aspect-mismatch")).toBe(true);
  });

  it("detects back-facing normals", () => {
    const result = validateSceneOrientation(
      makeScene({
        metadata: {
          meshBoundsMin: { x: -0.889, y: -0.5, z: -0.175 },
          meshBoundsMax: { x: 0.889, y: 0.5, z: 0.175 },
          meshNormals: [0, 0, -1, 0, 0, -1],
        },
      }),
    );
    expect(result.valid).toBe(false);
    expect(result.issues.some((i) => i.code === "back-facing")).toBe(true);
  });

  it("detects horizontal offset indicating mirroring", () => {
    const result = validateSceneOrientation(
      makeScene({
        metadata: {
          meshBoundsMin: { x: 0, y: -0.5, z: -0.175 },
          meshBoundsMax: { x: 2, y: 0.5, z: 0.175 },
          meshNormals: [0, 0, 1],
        },
      }),
    );
    expect(result.valid).toBe(false);
    expect(result.issues.some((i) => i.code === "horizontal-offset")).toBe(true);
  });
});
