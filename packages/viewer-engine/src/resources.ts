import {
  type BufferGeometry,
  type Object3D,
  type Texture,
  Mesh,
  LineSegments,
  type Points,
} from "three";

const LOG_PREFIX = "[Atlas Viewer]";

/** ponytail: O(n) sample hash — upgrade to full digest if collision risk matters. */
export function hashNumericArray(data: ArrayLike<number>): string {
  const len = data.length;
  if (len === 0) return "0";
  const first = data[0] ?? 0;
  const mid = data[Math.floor(len / 2)] ?? 0;
  const last = data[len - 1] ?? 0;
  return `${String(len)}:${String(first)}:${String(mid)}:${String(last)}`;
}

export function depthFieldCacheKey(meta: Record<string, unknown>): string {
  const positions = meta["meshPositions"];
  const normals = meta["meshNormals"];
  const indices = meta["meshIndices"];
  if (!Array.isArray(positions) || !Array.isArray(normals) || !Array.isArray(indices)) {
    return "depth-field:empty";
  }
  return `depth-field:${hashNumericArray(positions)}:${hashNumericArray(normals)}:${hashNumericArray(indices)}`;
}

export function layerCacheKey(
  layerName: string,
  positions: number[],
  normals: number[],
  indices: number[],
): string {
  return `layer:${layerName}:${hashNumericArray(positions)}:${hashNumericArray(normals)}:${hashNumericArray(indices)}`;
}

export interface CacheStats {
  hits: number;
  misses: number;
  size: number;
}

export class GeometryCache {
  private readonly cache = new Map<string, BufferGeometry>();
  private readonly cachedGeometries = new Set<BufferGeometry>();
  private hits = 0;
  private misses = 0;
  private readonly maxSize: number;

  constructor(maxSize = 32) {
    this.maxSize = maxSize;
  }

  get(key: string): BufferGeometry | undefined {
    const geometry = this.cache.get(key);
    if (geometry) {
      this.hits++;
      console.log(`${LOG_PREFIX} Geometry cache hit: ${key}`);
      return geometry;
    }
    return undefined;
  }

  set(key: string, geometry: BufferGeometry): void {
    if (this.cache.has(key)) return;
    this.misses++;
    console.log(`${LOG_PREFIX} Geometry cache miss: ${key}`);
    console.log(`${LOG_PREFIX} Geometry regeneration: ${key}`);

    while (this.cache.size >= this.maxSize) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      const evicted = this.cache.get(oldest);
      this.cache.delete(oldest);
      if (evicted && !Array.from(this.cache.values()).includes(evicted)) {
        this.cachedGeometries.delete(evicted);
      }
      evicted?.dispose();
      console.log(`${LOG_PREFIX} Resource disposal: geometry cache evicted ${oldest}`);
    }

    this.cache.set(key, geometry);
    this.cachedGeometries.add(geometry);
  }

  isCached(geometry: BufferGeometry): boolean {
    return this.cachedGeometries.has(geometry);
  }

  invalidateScene(_sceneId: string): void {
    /* content-keyed cache — scene id is not part of the key */
  }

  clear(): void {
    for (const [key, geometry] of this.cache) {
      geometry.dispose();
      console.log(`${LOG_PREFIX} Resource disposal: geometry cache cleared ${key}`);
    }
    this.cache.clear();
    this.cachedGeometries.clear();
  }

  getStats(): CacheStats {
    return { hits: this.hits, misses: this.misses, size: this.cache.size };
  }
}

export class TextureCache {
  private readonly cache = new Map<string, { texture: Texture; refs: number }>();
  private hits = 0;
  private misses = 0;

  acquire(url: string, texture: Texture): Texture {
    const existing = this.cache.get(url);
    if (existing) {
      existing.refs++;
      this.hits++;
      console.log(`${LOG_PREFIX} Texture cache hit: ${url}`);
      texture.dispose();
      return existing.texture;
    }

    this.misses++;
    console.log(`${LOG_PREFIX} Texture cache miss: ${url}`);
    console.log(`${LOG_PREFIX} Texture upload: ${url}`);
    this.cache.set(url, { texture, refs: 1 });
    return texture;
  }

  release(url: string | undefined): void {
    if (!url) return;
    const entry = this.cache.get(url);
    if (!entry) return;

    entry.refs--;
    if (entry.refs <= 0) {
      entry.texture.dispose();
      this.cache.delete(url);
      console.log(`${LOG_PREFIX} Resource disposal: texture ${url}`);
    }
  }

  getStats(): CacheStats {
    return { hits: this.hits, misses: this.misses, size: this.cache.size };
  }

  clear(): void {
    for (const [url, entry] of this.cache) {
      entry.texture.dispose();
      console.log(`${LOG_PREFIX} Resource disposal: texture cache cleared ${url}`);
    }
    this.cache.clear();
  }
}

/** Shared texture cache across viewer instances. */
export const sharedTextureCache = new TextureCache();

export interface SceneResourceCounts {
  geometryCount: number;
  textureCount: number;
  activeMeshes: number;
}

export function countSceneResources(root: Object3D | null): SceneResourceCounts {
  let geometryCount = 0;
  let textureCount = 0;
  let activeMeshes = 0;
  const seenGeometries = new Set<BufferGeometry>();
  const seenTextures = new Set<Texture>();

  if (!root) {
    return { geometryCount: 0, textureCount: 0, activeMeshes: 0 };
  }

  root.traverse((obj) => {
    if (isGeometryNode(obj)) {
      if (obj instanceof Mesh) activeMeshes++;
      const geo = obj.geometry;
      if (!seenGeometries.has(geo)) {
        seenGeometries.add(geo);
        geometryCount++;
      }
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        const map = (mat as { map?: Texture | null }).map;
        if (map && !seenTextures.has(map)) {
          seenTextures.add(map);
          textureCount++;
        }
      }
    }
  });

  return { geometryCount, textureCount, activeMeshes };
}

function isGeometryNode(obj: Object3D): obj is Mesh | LineSegments | Points {
  return (
    (obj instanceof Mesh || obj instanceof LineSegments || obj.type === "Points") &&
    "geometry" in obj &&
    "material" in obj
  );
}

export function disposeObject3D(
  object: Object3D,
  shouldSkipGeometry: (geometry: BufferGeometry) => boolean = () => false,
): void {
  const disposeNode = (obj: Object3D): void => {
    if (isGeometryNode(obj)) {
      const geo = obj.geometry;
      if (!shouldSkipGeometry(geo)) {
        geo.dispose();
        console.log(`${LOG_PREFIX} Resource disposal: geometry`);
      }
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        // Texture lifecycle owned by TextureCache — detach before material dispose
        (mat as { map?: Texture | null }).map = null;
        mat.dispose();
        console.log(`${LOG_PREFIX} Resource disposal: material`);
      }
    }
    for (const child of [...obj.children]) {
      disposeNode(child);
    }
  };
  disposeNode(object);
}
