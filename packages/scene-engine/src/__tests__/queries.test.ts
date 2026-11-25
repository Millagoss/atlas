import { describe, it, expect } from "vitest";
import { createSceneObjectCollectionAsset, type SceneObject } from "@atlas/shared";
import {
  querySceneObjects,
  findObjectsByCategory,
  findObjectsAtPoint,
  findNearestObject,
} from "../index.js";

const SAMPLE_OBJECTS: SceneObject[] = [
  {
    id: "obj-building",
    category: "structure",
    label: "building",
    regionIds: ["r1"],
    confidence: 0.95,
    coverage: 0.4,
    bounds: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 },
    centroid: { x: 0.35, y: 0.35 },
    depth: { min: 0.2, max: 0.5, mean: 0.35 },
  },
  {
    id: "obj-window",
    category: "structure",
    label: "window",
    regionIds: ["r2"],
    confidence: 0.85,
    coverage: 0.05,
    bounds: { x: 0.2, y: 0.2, width: 0.1, height: 0.1 },
    centroid: { x: 0.25, y: 0.25 },
    depth: { min: 0.22, max: 0.28, mean: 0.25 },
  },
  {
    id: "obj-sky",
    category: "sky",
    label: "sky",
    regionIds: ["r3"],
    confidence: 0.99,
    coverage: 0.3,
    bounds: { x: 0.0, y: 0.0, width: 1.0, height: 0.24 },
    centroid: { x: 0.5, y: 0.12 },
    depth: { min: 0.9, max: 1.0, mean: 0.95 },
  },
];

const COLLECTION = createSceneObjectCollectionAsset({
  dimensions: { width: 800, height: 600 },
  sourceImageId: "img-1",
  sourceDepthId: "depth-1",
  sourceSemanticId: "sem-1",
  sourceAnalysisId: "analysis-1",
  objects: SAMPLE_OBJECTS,
  processingTime: 5,
});

describe("Scene Object Spatial Queries (P3.7)", () => {
  it("querySceneObjects filters by category, confidence, coverage, depthRange, and intersectsBounds", () => {
    expect(querySceneObjects(COLLECTION, { category: "structure" })).toHaveLength(2);
    expect(querySceneObjects(COLLECTION, { minConfidence: 0.9 })).toHaveLength(2);
    expect(querySceneObjects(COLLECTION, { minCoverage: 0.35 })).toHaveLength(1);
    expect(
      querySceneObjects(COLLECTION, { depthRange: { min: 0.8, max: 1.0 } }).map((o) => o.id),
    ).toEqual(["obj-sky"]);
    expect(
      querySceneObjects(SAMPLE_OBJECTS, {
        intersectsBounds: { x: 0.22, y: 0.22, width: 0.05, height: 0.05 },
      }).map((o) => o.id),
    ).toEqual(["obj-building", "obj-window", "obj-sky"]);
  });

  it("findObjectsByCategory returns all objects of the given category", () => {
    const structures = findObjectsByCategory(COLLECTION, "structure");
    expect(structures.map((o) => o.id)).toEqual(["obj-building", "obj-window"]);
  });

  it("findObjectsAtPoint returns containing objects ordered smallest-area first", () => {
    const hits = findObjectsAtPoint(COLLECTION, 0.25, 0.22);
    expect(hits.map((o) => o.id)).toEqual(["obj-window", "obj-sky", "obj-building"]);
  });

  it("findNearestObject returns the object with closest centroid or null when empty", () => {
    expect(findNearestObject([], 0.5, 0.5)).toBeNull();
    expect(findNearestObject(COLLECTION, 0.24, 0.24)?.id).toBe("obj-window");
    expect(findNearestObject(COLLECTION, 0.5, 0.1)?.id).toBe("obj-sky");
  });
});
