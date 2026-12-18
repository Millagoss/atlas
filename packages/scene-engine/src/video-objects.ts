import type { Bounds3D, Point3D, VideoSceneObject, SceneObjectCategory } from "@atlas/shared";

// ADE20K indices, with wall remapped from 0 to 150 to reserve 0 for missing evidence.
export const roomLabels: ReadonlyMap<number, string> = new Map([
  [150, "Wall"],
  [3, "Floor"],
  [5, "Ceiling"],
  [7, "Bed"],
  [8, "Window"],
  [10, "Cabinet"],
  [14, "Door"],
  [15, "Table"],
  [19, "Chair"],
  [23, "Sofa"],
]);

export function isRoomSurface(label: number): boolean {
  return label === 150 || label === 3 || label === 5;
}

/** Pixel masks use fine labels (0 is unknown). Each component ID is local to one view. */
export interface VideoMask {
  requestIndex: number;
  width: number;
  height: number;
  labels: Uint8Array;
  scores?: Uint8Array;
}

export interface VideoInstance {
  id: string;
  label: number;
  count: number;
  views: number[];
  agreement: number;
  min: number[];
  max: number[];
}

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing video sample");
  return value;
}

function components({ width, height, labels, scores }: VideoMask) {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > 1024 ||
    height > 1024 ||
    labels.length !== width * height ||
    (scores && scores.length !== labels.length)
  )
    throw new Error("Invalid video mask");
  const ids = new Uint32Array(labels.length);
  const queue = new Uint32Array(labels.length);
  for (let start = 0; start < labels.length; start++) {
    const label = labels[start];
    if (!label || ids[start]) continue;
    ids[start] = start + 1;
    queue[0] = start;
    let end = 1;
    for (let i = 0; i < end; i++) {
      const p = required(queue[i]);
      const x = p % width;
      for (const q of [x ? p - 1 : -1, x + 1 < width ? p + 1 : -1, p - width, p + width]) {
        if (labels[q] === label && !ids[q]) {
          ids[q] = start + 1;
          queue[end++] = q;
        }
      }
    }
  }
  return ids;
}

interface Evidence {
  label: number;
  agreement: number;
  regions: Map<number, number>;
}

/** One row per exported primitive, three RFC-101 packed observations per row. */
export function assembleVideoObjects(
  positions: Float32Array,
  links: Uint32Array,
  masks: readonly VideoMask[],
  neighborRadius: number,
  artifactHash: string,
  minMembers = 3,
  allowedLabels?: ReadonlyMap<number, string>,
): { objects: VideoInstance[]; membership: Uint16Array } {
  if (
    !Number.isFinite(neighborRadius) ||
    neighborRadius <= 0 ||
    !positions.every(Number.isFinite) ||
    positions.length % 3 ||
    positions.length !== links.length ||
    masks.length > 8 ||
    !Number.isInteger(minMembers) ||
    minMembers < 1 ||
    !artifactHash
  )
    throw new Error("Invalid reconstruction");
  const frames = new Map<number, VideoMask & { ids: Uint32Array }>();
  for (const mask of masks) {
    const index = mask.requestIndex;
    if (frames.has(index) || !Number.isInteger(index) || index < 0 || index > 31)
      throw new Error("Invalid frame index");
    frames.set(index, { ...mask, ids: components(mask) });
  }
  const n = positions.length / 3;
  const evidence = new Map<number, Evidence>();
  for (let i = 0; i < n; i++) {
    const votes = new Map<number, { weight: number; regions: Map<number, number> }>();
    let total = 0;
    let seen = 0;
    for (let j = 0; j < 3; j++) {
      const word = required(links[i * 3 + j]);
      const quality = word >>> 25;
      if (!quality) continue;
      const index = word & 31;
      if (seen & (1 << index)) throw new Error("Duplicate frame in observation row");
      seen |= 1 << index;
      const frame = frames.get(index);
      if (!frame) continue; // Failed inference or held-out frame.
      const x = (word >>> 5) & 1023,
        y = (word >>> 15) & 1023;
      if (x >= frame.width || y >= frame.height) throw new Error("Observation outside mask");
      const pixel = y * frame.width + x;
      const label = required(frame.labels[pixel]);
      const weight = (quality / 127) * ((frame.scores?.[pixel] ?? 255) / 255);
      if (!label || weight < 0.05) continue;
      const vote = votes.get(label) ?? { weight: 0, regions: new Map<number, number>() };
      vote.weight += weight;
      vote.regions.set(index, required(frame.ids[pixel]));
      votes.set(label, vote);
      total += weight;
    }
    for (const [label, vote] of votes) {
      const agreement = vote.weight / total;
      // Restrict the winners only. Every competing class still counts against agreement.
      if (
        (!allowedLabels || allowedLabels.has(label)) &&
        vote.regions.size >= 2 &&
        vote.weight >= 0.35 &&
        agreement >= 0.7
      ) {
        evidence.set(i, { label, agreement, regions: vote.regions });
      }
    }
  }

  // A merged silhouette in one view must not erase a split in other views.
  // Keep component constraints on entire groups so a bridge cannot join incompatible cores.
  const parent = new Int32Array(n);
  const constraints = new Map<number, Map<number, number>>();
  function root(i: number): number {
    while (parent[i] !== i) {
      parent[i] = required(parent[required(parent[i])]);
      i = required(parent[i]);
    }
    return i;
  }
  function join(i: number, j: number) {
    const a = root(i),
      b = root(j);
    if (a === b) return;
    const left = required(constraints.get(a)),
      right = required(constraints.get(b));
    let shared = false;
    for (const [f, region] of left) {
      if (!right.has(f)) continue;
      if (right.get(f) !== region) return;
      shared = true;
    }
    if (!shared) return;
    parent[b] = a;
    for (const [f, region] of right) left.set(f, region);
    constraints.delete(b);
  }
  const cells = new Map<string, number[]>();
  const coordinate = (i: number, axis: number) => required(positions[3 * i + axis]);
  for (const [i, v] of evidence) {
    parent[i] = i;
    constraints.set(i, new Map(v.regions));
    const cell = (axis: number) => Math.floor(coordinate(i, axis) / neighborRadius);
    const x = cell(0),
      y = cell(1),
      z = cell(2);
    const key = (dx: number, dy: number, dz: number) => [v.label, x + dx, y + dy, z + dz].join(",");
    const nearby: { j: number; d: number }[] = [];
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          const neighbors = cells.get(key(dx, dy, dz));
          if (!neighbors) continue;
          for (const j of neighbors) {
            const d = Math.hypot(
              coordinate(i, 0) - coordinate(j, 0),
              coordinate(i, 1) - coordinate(j, 1),
              coordinate(i, 2) - coordinate(j, 2),
            );
            if (d <= neighborRadius) nearby.push({ j, d });
          }
        }
    for (const { j } of nearby.sort((a, b) => a.d - b.d).slice(0, 24)) join(i, j);
    const k = key(0, 0, 0),
      bucket = cells.get(k) ?? [];
    if (bucket.length < 64) bucket.push(i);
    cells.set(k, bucket);
  }
  const groups = new Map<number, number[]>();
  for (const i of evidence.keys()) {
    const r = root(i),
      members = groups.get(r) ?? [];
    members.push(i);
    groups.set(r, members);
  }
  const membership = new Uint16Array(n);
  const objects: VideoInstance[] = [];
  for (const [r, members] of groups) {
    if (members.length < minMembers) continue;
    if (objects.length >= 65535) throw new Error("Too many video objects");
    const min = [Infinity, Infinity, Infinity],
      max = [-Infinity, -Infinity, -Infinity];
    let sum = 0;
    for (const i of members) {
      membership[i] = objects.length + 1;
      sum += required(evidence.get(i)).agreement;
      for (let a = 0; a < 3; a++) {
        min[a] = Math.min(required(min[a]), coordinate(i, a));
        max[a] = Math.max(required(max[a]), coordinate(i, a));
      }
    }
    objects.push({
      id: videoObjectId(artifactHash, members),
      label: required(evidence.get(r)).label,
      count: members.length,
      views: [...required(constraints.get(r)).keys()].sort((a, b) => a - b),
      agreement: sum / members.length,
      min,
      max,
    });
  }
  return { objects, membership };
}

/** Members must be in file order. The first index distinguishes groups in one scene. */
export function videoObjectId(artifactHash: string, members: readonly number[]): string {
  let fingerprint = 2166136261;
  for (const i of members) fingerprint = Math.imul(fingerprint ^ i, 16777619) >>> 0;
  return [artifactHash, "v1", required(members[0]), fingerprint.toString(16)].join(":");
}

export function queryVideoObjects(
  objects: readonly VideoSceneObject[],
  query: {
    category?: SceneObjectCategory;
    minAgreement?: number;
    intersectsBounds?: Bounds3D;
  },
): VideoSceneObject[] {
  const box = query.intersectsBounds;
  return objects.filter(
    (obj) =>
      (!query.category || obj.category === query.category) &&
      obj.agreement >= (query.minAgreement ?? 0) &&
      (!box ||
        (["x", "y", "z"] as const).every(
          (axis) =>
            obj.bounds3D.min[axis] <= box.max[axis] && obj.bounds3D.max[axis] >= box.min[axis],
        )),
  );
}

export function nearestVideoObject(
  objects: readonly VideoSceneObject[],
  point: Point3D,
): VideoSceneObject | null {
  let nearest: VideoSceneObject | null = null,
    best = Infinity;
  for (const obj of objects) {
    const { x, y, z } = obj.centroid3D;
    const distance = Math.hypot(x - point.x, y - point.y, z - point.z);
    if (distance < best) {
      nearest = obj;
      best = distance;
    }
  }
  return nearest;
}
