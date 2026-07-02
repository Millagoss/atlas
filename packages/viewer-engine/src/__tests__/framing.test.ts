import { describe, it, expect } from "vitest";
import {
  computeFitDistance,
  computeFramingParams,
  dimensionsFromBounds,
  centerFromBounds,
  FRAMING_PADDING,
} from "../framing.js";

describe("dimensionsFromBounds", () => {
  it("computes width, height, and depth from min/max", () => {
    const size = dimensionsFromBounds({ x: -1, y: -0.5, z: -0.1 }, { x: 1, y: 0.5, z: 0.2 });
    expect(size.width).toBeCloseTo(2);
    expect(size.height).toBeCloseTo(1);
    expect(size.depth).toBeCloseTo(0.3);
  });
});

describe("centerFromBounds", () => {
  it("computes the center point", () => {
    const center = centerFromBounds({ x: -2, y: 0, z: -1 }, { x: 2, y: 4, z: 1 });
    expect(center).toEqual({ x: 0, y: 2, z: 0 });
  });
});

describe("computeFitDistance", () => {
  it("returns a distance that fits the bounding box", () => {
    const size = { width: 2, height: 1, depth: 0.5 };
    const distance = computeFitDistance(size, 50, 16 / 9);
    expect(distance).toBeGreaterThan(0);
    expect(distance).toBeGreaterThan(size.height / 2);
  });

  it("height constraint dominates for tall boxes", () => {
    const tall = computeFitDistance({ width: 1, height: 10, depth: 0.1 }, 50, 1);
    const short = computeFitDistance({ width: 1, height: 1, depth: 0.1 }, 50, 1);
    expect(tall).toBeGreaterThan(short);
  });

  it("applies padding multiplier", () => {
    const size = { width: 2, height: 1, depth: 0.5 };
    const base = computeFitDistance(size, 50, 1, 1);
    const padded = computeFitDistance(size, 50, 1, FRAMING_PADDING);
    expect(padded / base).toBeCloseTo(FRAMING_PADDING);
  });
});

describe("computeFramingParams", () => {
  it("centers on the bounding box and sets inspection angles", () => {
    const params = computeFramingParams(
      { x: -1, y: -0.5, z: -0.1 },
      { x: 1, y: 0.5, z: 0.1 },
      50,
      16 / 9,
    );

    expect(params.center).toEqual({ x: 0, y: 0, z: 0 });
    expect(params.size.width).toBeCloseTo(2);
    expect(params.distance).toBeGreaterThan(0);
    expect(params.phi).toBeGreaterThan(0);
    expect(params.theta).toBeGreaterThan(0);
  });
});
