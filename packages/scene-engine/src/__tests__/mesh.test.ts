import { describe, it, expect } from "vitest";
import {
  selectMaxMeshSegments,
  computeMeshResolution,
  computeBoundingBox,
  generateAdaptiveMesh,
  createFlatDepthBuffer,
  classifyDepthToLayer,
  generateMultiLayerMesh,
  generateLayerMesh,
  DEFAULT_LAYER_THRESHOLDS,
} from "../mesh.js";

describe("selectMaxMeshSegments", () => {
  it("returns 128 for images up to 720px", () => {
    expect(selectMaxMeshSegments(320)).toBe(128);
    expect(selectMaxMeshSegments(720)).toBe(128);
  });

  it("returns 256 for images up to 1440px", () => {
    expect(selectMaxMeshSegments(721)).toBe(256);
    expect(selectMaxMeshSegments(1440)).toBe(256);
  });

  it("returns 512 for images above 1440px", () => {
    expect(selectMaxMeshSegments(1441)).toBe(512);
    expect(selectMaxMeshSegments(3840)).toBe(512);
  });
});

describe("computeMeshResolution", () => {
  it("preserves aspect ratio for landscape images", () => {
    const resolution = computeMeshResolution({ width: 1920, height: 1080 });
    expect(resolution.segmentsX).toBe(512);
    expect(resolution.segmentsY).toBe(288);
    expect(resolution.segmentsX / resolution.segmentsY).toBeCloseTo(1920 / 1080, 1);
  });

  it("preserves aspect ratio for portrait images", () => {
    const resolution = computeMeshResolution({ width: 1080, height: 1920 });
    expect(resolution.segmentsY).toBe(512);
    expect(resolution.segmentsX).toBe(288);
    expect(resolution.segmentsX / resolution.segmentsY).toBeCloseTo(1080 / 1920, 1);
  });

  it("uses square resolution for square images", () => {
    const resolution = computeMeshResolution({ width: 640, height: 640 });
    expect(resolution.segmentsX).toBe(128);
    expect(resolution.segmentsY).toBe(128);
  });

  it("avoids unnecessarily dense meshes for small images", () => {
    const resolution = computeMeshResolution({ width: 320, height: 240 });
    expect(resolution.segmentsX).toBe(128);
    expect(resolution.segmentsY).toBe(96);
  });
});

describe("computeBoundingBox", () => {
  it("computes bounds from interleaved positions", () => {
    const positions = new Float32Array([-1, -0.5, -0.1, 1, -0.5, 0.2, -1, 0.5, 0.3, 1, 0.5, 0.4]);
    const bounds = computeBoundingBox(positions);

    expect(bounds.min.x).toBe(-1);
    expect(bounds.min.y).toBe(-0.5);
    expect(bounds.min.z).toBeCloseTo(-0.1, 5);
    expect(bounds.max.x).toBe(1);
    expect(bounds.max.y).toBe(0.5);
    expect(bounds.max.z).toBeCloseTo(0.4, 5);
  });

  it("returns zero bounds for empty positions", () => {
    const bounds = computeBoundingBox(new Float32Array());
    expect(bounds.min).toEqual({ x: 0, y: 0, z: 0 });
    expect(bounds.max).toEqual({ x: 0, y: 0, z: 0 });
  });
});

describe("generateAdaptiveMesh", () => {
  it("produces geometry with expected vertex and triangle counts", () => {
    const dimensions = { width: 320, height: 240 };
    const depth = createFlatDepthBuffer(dimensions, 0.5);
    const mesh = generateAdaptiveMesh({ dimensions, normalizedDepth: depth });

    const { segmentsX, segmentsY } = mesh.resolution;
    expect(mesh.vertexCount).toBe((segmentsX + 1) * (segmentsY + 1));
    expect(mesh.triangleCount).toBe(segmentsX * segmentsY * 2);
    expect(mesh.positions.length).toBe(mesh.vertexCount * 3);
    expect(mesh.normals.length).toBe(mesh.vertexCount * 3);
    expect(mesh.indices.length).toBe(mesh.triangleCount * 3);
  });

  it("displaces vertices based on depth variation", () => {
    const dimensions = { width: 2, height: 2 };
    const depth = new Float32Array([0, 1, 0, 1]);
    const mesh = generateAdaptiveMesh({ dimensions, normalizedDepth: depth, verticalScale: 1 });

    const zValues = new Set<number>();
    for (let i = 2; i < mesh.positions.length; i += 3) {
      zValues.add(mesh.positions[i] ?? 0);
    }
    expect(zValues.size).toBeGreaterThan(1);
  });

  it("generates unit-length normals", () => {
    const dimensions = { width: 64, height: 64 };
    const depth = createFlatDepthBuffer(dimensions, 0.25);
    const mesh = generateAdaptiveMesh({ dimensions, normalizedDepth: depth });

    for (let i = 0; i < mesh.vertexCount; i++) {
      const nx = mesh.normals[i * 3] ?? 0;
      const ny = mesh.normals[i * 3 + 1] ?? 0;
      const nz = mesh.normals[i * 3 + 2] ?? 0;
      expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 5);
    }
  });

  it("computes bounds that encompass displaced vertices", () => {
    const dimensions = { width: 4, height: 4 };
    const depth = new Float32Array(16);
    for (let i = 0; i < depth.length; i++) {
      depth[i] = i / 15;
    }

    const mesh = generateAdaptiveMesh({ dimensions, normalizedDepth: depth });
    const bounds = mesh.bounds;

    for (let i = 0; i < mesh.vertexCount; i++) {
      const x = mesh.positions[i * 3] ?? 0;
      const y = mesh.positions[i * 3 + 1] ?? 0;
      const z = mesh.positions[i * 3 + 2] ?? 0;
      expect(x).toBeGreaterThanOrEqual(bounds.min.x);
      expect(x).toBeLessThanOrEqual(bounds.max.x);
      expect(y).toBeGreaterThanOrEqual(bounds.min.y);
      expect(y).toBeLessThanOrEqual(bounds.max.y);
      expect(z).toBeGreaterThanOrEqual(bounds.min.z);
      expect(z).toBeLessThanOrEqual(bounds.max.z);
    }
  });

  it("preserves plane aspect ratio in vertex positions", () => {
    const dimensions = { width: 1600, height: 900 };
    const depth = createFlatDepthBuffer(dimensions);
    const mesh = generateAdaptiveMesh({ dimensions, normalizedDepth: depth });

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (let i = 0; i < mesh.vertexCount; i++) {
      const x = mesh.positions[i * 3] ?? 0;
      const y = mesh.positions[i * 3 + 1] ?? 0;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }

    const widthSpan = maxX - minX;
    const heightSpan = maxY - minY;
    expect(widthSpan / heightSpan).toBeCloseTo(1600 / 900, 2);
  });
});

describe("classifyDepthToLayer", () => {
  it("classifies foreground depths (0.0–0.3)", () => {
    expect(classifyDepthToLayer(0.0, DEFAULT_LAYER_THRESHOLDS)).toBe("foreground");
    expect(classifyDepthToLayer(0.15, DEFAULT_LAYER_THRESHOLDS)).toBe("foreground");
    expect(classifyDepthToLayer(0.29, DEFAULT_LAYER_THRESHOLDS)).toBe("foreground");
  });

  it("classifies midground depths (0.3–0.7)", () => {
    expect(classifyDepthToLayer(0.3, DEFAULT_LAYER_THRESHOLDS)).toBe("midground");
    expect(classifyDepthToLayer(0.5, DEFAULT_LAYER_THRESHOLDS)).toBe("midground");
    expect(classifyDepthToLayer(0.69, DEFAULT_LAYER_THRESHOLDS)).toBe("midground");
  });

  it("classifies background depths (0.7–1.0)", () => {
    expect(classifyDepthToLayer(0.7, DEFAULT_LAYER_THRESHOLDS)).toBe("background");
    expect(classifyDepthToLayer(0.85, DEFAULT_LAYER_THRESHOLDS)).toBe("background");
    expect(classifyDepthToLayer(1.0, DEFAULT_LAYER_THRESHOLDS)).toBe("background");
  });

  it("clamps out-of-range values", () => {
    expect(classifyDepthToLayer(-0.5, DEFAULT_LAYER_THRESHOLDS)).toBe("foreground");
    expect(classifyDepthToLayer(1.5, DEFAULT_LAYER_THRESHOLDS)).toBe("background");
  });

  it("respects custom thresholds", () => {
    const custom = {
      foreground: { min: 0.0, max: 0.2 },
      midground: { min: 0.2, max: 0.8 },
      background: { min: 0.8, max: 1.0 },
    };
    expect(classifyDepthToLayer(0.15, custom)).toBe("foreground");
    expect(classifyDepthToLayer(0.25, custom)).toBe("midground");
    expect(classifyDepthToLayer(0.9, custom)).toBe("background");
  });
});

describe("generateLayerMesh", () => {
  it("generates mesh for a specific depth range", () => {
    const dimensions = { width: 64, height: 64 };
    const depth = createFlatDepthBuffer(dimensions, 0.5);
    const layer = generateLayerMesh(
      { dimensions, normalizedDepth: depth },
      "midground",
      { min: 0.3, max: 0.7 },
      0,
    );

    expect(layer).not.toBeNull();
    expect(layer?.layerName).toBe("midground");
    expect(layer?.vertexCount).toBeGreaterThan(0);
    expect(layer?.triangleCount).toBeGreaterThan(0);
  });

  it("returns null for empty depth range", () => {
    const dimensions = { width: 64, height: 64 };
    const depth = createFlatDepthBuffer(dimensions, 0.5);
    const layer = generateLayerMesh(
      { dimensions, normalizedDepth: depth },
      "foreground",
      { min: 0.0, max: 0.1 },
      0,
    );

    expect(layer).toBeNull();
  });

  it("applies z-offset to layer vertices", () => {
    const dimensions = { width: 4, height: 4 };
    const depth = createFlatDepthBuffer(dimensions, 0.5);
    const zOffset = 0.05;
    const layer = generateLayerMesh(
      { dimensions, normalizedDepth: depth },
      "midground",
      { min: 0.3, max: 0.7 },
      zOffset,
    );

    expect(layer).not.toBeNull();
    expect(layer?.zOffset).toBe(zOffset);
  });
});

describe("generateMultiLayerMesh", () => {
  it("generates three layers by default", () => {
    const dimensions = { width: 64, height: 64 };
    const depth = new Float32Array(dimensions.width * dimensions.height);
    for (let i = 0; i < depth.length; i++) {
      depth[i] = i / (depth.length - 1);
    }

    const result = generateMultiLayerMesh({ dimensions, normalizedDepth: depth });

    expect(result.layers.length).toBe(3);
    const layerNames = result.layers.map((l) => l.layerName);
    expect(layerNames).toContain("foreground");
    expect(layerNames).toContain("midground");
    expect(layerNames).toContain("background");
  });

  it("sums layer vertices to total", () => {
    const dimensions = { width: 32, height: 32 };
    const depth = new Float32Array(dimensions.width * dimensions.height);
    for (let i = 0; i < depth.length; i++) {
      depth[i] = i / (depth.length - 1);
    }

    const result = generateMultiLayerMesh({ dimensions, normalizedDepth: depth });

    const sumVertices = result.layers.reduce((acc, l) => acc + l.vertexCount, 0);
    expect(result.totalVertexCount).toBe(sumVertices);
  });

  it("sums layer triangles to total", () => {
    const dimensions = { width: 32, height: 32 };
    const depth = new Float32Array(dimensions.width * dimensions.height);
    for (let i = 0; i < depth.length; i++) {
      depth[i] = i / (depth.length - 1);
    }

    const result = generateMultiLayerMesh({ dimensions, normalizedDepth: depth });

    const sumTriangles = result.layers.reduce((acc, l) => acc + l.triangleCount, 0);
    expect(result.totalTriangleCount).toBe(sumTriangles);
  });

  it("applies layer spacing offsets", () => {
    const dimensions = { width: 16, height: 16 };
    const depth = new Float32Array(dimensions.width * dimensions.height);
    for (let i = 0; i < depth.length; i++) {
      depth[i] = i / (depth.length - 1);
    }

    const spacing = 0.05;
    const result = generateMultiLayerMesh({
      dimensions,
      normalizedDepth: depth,
      layerSpacing: spacing,
    });

    const foreground = result.layers.find((l) => l.layerName === "foreground");
    const midground = result.layers.find((l) => l.layerName === "midground");
    const background = result.layers.find((l) => l.layerName === "background");

    expect(foreground?.zOffset).toBe(spacing);
    expect(midground?.zOffset).toBe(0);
    expect(background?.zOffset).toBe(-spacing);
  });

  it("records generation time", () => {
    const dimensions = { width: 16, height: 16 };
    const depth = createFlatDepthBuffer(dimensions, 0.5);

    const result = generateMultiLayerMesh({ dimensions, normalizedDepth: depth });

    expect(result.generationTimeMs).toBeGreaterThanOrEqual(0);
  });

  it("uses custom thresholds when provided", () => {
    const dimensions = { width: 64, height: 64 };
    const depth = createFlatDepthBuffer(dimensions, 0.15);
    const customThresholds = {
      foreground: { min: 0.0, max: 0.5 },
      midground: { min: 0.5, max: 0.8 },
      background: { min: 0.8, max: 1.0 },
    };

    const result = generateMultiLayerMesh({
      dimensions,
      normalizedDepth: depth,
      thresholds: customThresholds,
    });

    const foreground = result.layers.find((l) => l.layerName === "foreground");
    expect(foreground).not.toBeNull();
    expect(foreground?.vertexCount).toBeGreaterThan(0);
  });
});
