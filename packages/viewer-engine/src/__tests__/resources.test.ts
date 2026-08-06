import { describe, it, expect, vi, beforeEach } from "vitest";
import { Mesh, BufferGeometry, MeshBasicMaterial, type Texture } from "three";
import {
  GeometryCache,
  TextureCache,
  depthFieldCacheKey,
  layerCacheKey,
  hashNumericArray,
  disposeObject3D,
} from "../resources.js";

function noop(): void {
  /* suppress logs in tests */
}

describe("hashNumericArray", () => {
  it("returns stable hash for same data", () => {
    const data = [1, 2, 3, 4, 5];
    expect(hashNumericArray(data)).toBe(hashNumericArray(data));
  });

  it("differs when length changes", () => {
    expect(hashNumericArray([1, 2, 3])).not.toBe(hashNumericArray([1, 2, 3, 4]));
  });
});

describe("cache keys", () => {
  it("depthFieldCacheKey encodes mesh metadata", () => {
    const key = depthFieldCacheKey({
      meshPositions: [0, 1, 2],
      meshNormals: [0, 0, 1],
      meshIndices: [0, 1, 2],
    });
    expect(key).toContain("depth-field:");
  });

  it("layerCacheKey includes layer name", () => {
    const key = layerCacheKey("foreground", [0], [1], [2]);
    expect(key).toContain("layer:foreground");
  });
});

describe("GeometryCache", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(noop);
  });

  it("returns cache hit on second get with same key", () => {
    const cache = new GeometryCache();
    const geo = { dispose: vi.fn(), userData: {} } as unknown as BufferGeometry;

    cache.set("key-a", geo);
    expect(cache.get("key-a")).toBe(geo);
    expect(cache.getStats().hits).toBe(1);
    expect(cache.getStats().misses).toBe(1);
  });

  it("tracks geometry as cached", () => {
    const cache = new GeometryCache();
    const geo = { dispose: vi.fn(), userData: {} } as unknown as BufferGeometry;
    cache.set("key-b", geo);
    expect(cache.isCached(geo)).toBe(true);
  });

  it("tracks geometry without requiring user data", () => {
    const cache = new GeometryCache();
    const geo = { dispose: vi.fn() } as unknown as BufferGeometry;

    cache.set("key-without-user-data", geo);

    expect(cache.isCached(geo)).toBe(true);
  });

  it("clear disposes all cached geometries", () => {
    const cache = new GeometryCache();
    const dispose = vi.fn();
    const geo = { dispose, userData: {} } as unknown as BufferGeometry;
    cache.set("key-b", geo);
    cache.clear();
    expect(cache.getStats().size).toBe(0);
    expect(dispose).toHaveBeenCalled();
  });
});

describe("TextureCache", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(noop);
  });

  it("reuses texture on acquire for same url", () => {
    const cache = new TextureCache();
    const disposeB = vi.fn();
    const texA = { dispose: vi.fn() } as unknown as Texture;
    const texB = { dispose: disposeB } as unknown as Texture;

    const first = cache.acquire("blob:a", texA);
    const second = cache.acquire("blob:a", texB);

    expect(first).toBe(second);
    expect(disposeB).toHaveBeenCalled();
    expect(cache.getStats().hits).toBe(1);
  });

  it("disposes texture when refs reach zero", () => {
    const cache = new TextureCache();
    const dispose = vi.fn();
    const tex = { dispose } as unknown as Texture;
    cache.acquire("blob:b", tex);
    cache.release("blob:b");
    expect(dispose).toHaveBeenCalled();
    expect(cache.getStats().size).toBe(0);
  });
});

describe("disposeObject3D", () => {
  it("skips cached geometry disposal", () => {
    const geo = new BufferGeometry();
    const geoDispose = vi.spyOn(geo, "dispose");
    const mat = new MeshBasicMaterial();
    const matDispose = vi.spyOn(mat, "dispose");
    const mesh = new Mesh(geo, mat);

    disposeObject3D(mesh, () => true);
    expect(geoDispose).not.toHaveBeenCalled();
    expect(matDispose).toHaveBeenCalled();
  });
});
