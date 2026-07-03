import { describe, it, expect, vi } from "vitest";
import { ORBIT_LIMITS } from "../camera-controls.js";

describe("ORBIT_LIMITS", () => {
  it("allows full azimuth rotation", () => {
    expect(ORBIT_LIMITS.minAzimuth).toBeNull();
    expect(ORBIT_LIMITS.maxAzimuth).toBeNull();
  });

  it("restricts polar angle to prevent camera flip", () => {
    expect(ORBIT_LIMITS.minPolarAngle).toBeGreaterThan(0);
    expect(ORBIT_LIMITS.maxPolarAngle).toBeLessThan(Math.PI);
    expect(ORBIT_LIMITS.maxPolarAngle - ORBIT_LIMITS.minPolarAngle).toBeCloseTo(Math.PI - 0.1, 1);
  });

  it("sets zoom distance bounds", () => {
    expect(ORBIT_LIMITS.minDistance).toBeLessThan(ORBIT_LIMITS.maxDistance);
    expect(ORBIT_LIMITS.minDistance).toBeGreaterThan(0);
  });
});

describe("CameraControls framing", () => {
  it("logs Orbit Limits Applied on enable", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.stubGlobal("window", {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });

    const { CameraControls } = await import("../camera-controls.js");
    const camera = {
      position: { x: 0, y: 0, z: 5, copy: vi.fn(), set: vi.fn() },
      lookAt: vi.fn(),
      fov: 50,
      up: { x: 0, y: 1, z: 0 },
    };
    const el = {
      clientWidth: 800,
      clientHeight: 600,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };

    const controls = new CameraControls(camera as never, el as never);
    controls.enable();

    expect(logSpy).toHaveBeenCalledWith("[Atlas Viewer] Camera Initialized");
    expect(logSpy).toHaveBeenCalledWith(
      "[Atlas Viewer] Orbit Limits Applied",
      expect.stringContaining("minPolarAngle"),
    );

    controls.dispose();
    logSpy.mockRestore();
    vi.unstubAllGlobals();
  });
});

describe("CameraControls transitions", () => {
  it("update returns false when no transition is active", async () => {
    vi.stubGlobal("window", {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });

    const { CameraControls } = await import("../camera-controls.js");
    const camera = {
      position: { x: 0, y: 0, z: 5, copy: vi.fn(), set: vi.fn() },
      lookAt: vi.fn(),
      fov: 50,
      up: { x: 0, y: 1, z: 0 },
    };
    const el = {
      clientWidth: 800,
      clientHeight: 600,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };

    const controls = new CameraControls(camera as never, el as never);
    expect(controls.update(16)).toBe(false);
    expect(controls.isTransitioning).toBe(false);

    controls.dispose();
    vi.unstubAllGlobals();
  });

  it("cameraState includes fov and boundingRadius", async () => {
    vi.stubGlobal("window", {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });

    const { CameraControls } = await import("../camera-controls.js");
    const camera = {
      position: { x: 0, y: 0, z: 5, copy: vi.fn(), set: vi.fn() },
      lookAt: vi.fn(),
      fov: 50,
      up: { x: 0, y: 1, z: 0 },
    };
    const el = {
      clientWidth: 800,
      clientHeight: 600,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };

    const controls = new CameraControls(camera as never, el as never);
    const state = controls.cameraState;

    expect(state.fov).toBe(50);
    expect(state.boundingRadius).toBeNull();
    expect(typeof state.isTransitioning).toBe("boolean");

    controls.dispose();
    vi.unstubAllGlobals();
  });
});
