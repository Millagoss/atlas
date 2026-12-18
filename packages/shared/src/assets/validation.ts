// @atlas/shared/assets/validation — Lightweight, framework-independent asset
// integrity checks.
//
// Validators are intentionally runtime-only and dependency-free. They never
// touch the DOM, Node APIs, storage, or any decoding logic. Each returns an
// {@link AtlasResult} so callers can decide how to surface failures.

import type { AtlasResult } from "../types/index.js";
import type {
  AnyAsset,
  AssetType,
  Dimensions,
  ImageAsset,
  MeshAsset,
  ProcessedImageAsset,
  DepthAsset,
  SemanticAsset,
  SemanticMask,
  SemanticRegion,
  AnalyzedSemanticRegion,
  NormalizedBounds2D,
  NormalizedPoint2D,
  RegionDepthStatistics,
  SceneAnalysisAsset,
  SceneObject,
  SceneObjectCategory,
  SceneObjectCollectionAsset,
  VideoObjectCollectionAsset,
  SpatialScene,
  SpatialSceneNode,
  SpatialSceneNodeKind,
  VideoAsset,
} from "./types.js";

const KNOWN_ASSET_TYPES: ReadonlySet<AssetType> = new Set([
  "image",
  "processed-image",
  "video",
  "depth",
  "semantic",
  "scene-analysis",
  "scene-objects",
  "video-objects",
  "mesh",
  "spatial-scene",
]);

const KNOWN_SCENE_OBJECT_CATEGORIES: ReadonlySet<SceneObjectCategory> = new Set([
  "structure",
  "terrain",
  "vegetation",
  "water",
  "infrastructure",
  "furniture",
  "sky",
  "unknown",
]);

export const KNOWN_SCENE_NODE_KINDS: ReadonlySet<SpatialSceneNodeKind> = new Set([
  "root",
  "mesh",
  "category",
  "object",
  "group",
]);

/** Floating-point slack for bounds.x + bounds.width <= 1 (and height). */
const BOUNDS_EPSILON = 1e-9;

const ISO_8601_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** A loose record view used while inspecting untrusted input. */
type RecordLike = Record<string, unknown>;

function fail(message: string): AtlasResult<never> {
  return { ok: false, error: { code: "ASSET_INVALID", message } };
}

function isRecord(value: unknown): value is RecordLike {
  return typeof value === "object" && value !== null;
}

function isDimensions(value: unknown): value is Dimensions {
  if (!isRecord(value)) return false;
  const width = value["width"];
  const height = value["height"];
  return (
    typeof width === "number" &&
    Number.isFinite(width) &&
    Number.isInteger(width) &&
    width > 0 &&
    typeof height === "number" &&
    Number.isFinite(height) &&
    Number.isInteger(height) &&
    height > 0
  );
}

function validateBase(asset: RecordLike): string | null {
  const id = asset["id"];
  if (typeof id !== "string" || id.length === 0) {
    return "asset.id must be a non-empty string";
  }
  const type = asset["type"];
  if (typeof type !== "string" || !KNOWN_ASSET_TYPES.has(type as AssetType)) {
    return `asset.type must be one of: ${[...KNOWN_ASSET_TYPES].join(", ")}`;
  }
  const createdAt = asset["createdAt"];
  if (typeof createdAt !== "string" || !ISO_8601_REGEX.test(createdAt)) {
    return "asset.createdAt must be an ISO 8601 string";
  }
  const mimeType = asset["mimeType"];
  if (typeof mimeType !== "string" || mimeType.length === 0) {
    return "asset.mimeType must be a non-empty string";
  }
  if (!isRecord(asset["metadata"])) {
    return "asset.metadata must be an object";
  }
  return null;
}

function validateDimensioned(asset: RecordLike): string | null {
  const baseError = validateBase(asset);
  if (baseError !== null) return baseError;
  if (!isDimensions(asset["dimensions"])) {
    return "asset.dimensions must be { width: integer>0, height: integer>0 }";
  }
  return null;
}

function isUnitInterval(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

function isNormalizedPoint(value: unknown): value is NormalizedPoint2D {
  if (!isRecord(value)) return false;
  return isUnitInterval(value["x"]) && isUnitInterval(value["y"]);
}

function isNormalizedBounds(value: unknown): value is NormalizedBounds2D {
  if (!isRecord(value)) return false;
  const x = value["x"];
  const y = value["y"];
  const width = value["width"];
  const height = value["height"];
  if (
    !isUnitInterval(x) ||
    !isUnitInterval(y) ||
    !isUnitInterval(width) ||
    !isUnitInterval(height)
  ) {
    return false;
  }
  return x + width <= 1 + BOUNDS_EPSILON && y + height <= 1 + BOUNDS_EPSILON;
}

function isRegionDepth(value: unknown): value is RegionDepthStatistics {
  if (!isRecord(value)) return false;
  const min = value["min"];
  const max = value["max"];
  const mean = value["mean"];
  if (!isUnitInterval(min) || !isUnitInterval(max) || !isUnitInterval(mean)) return false;
  return min <= mean && mean <= max;
}

function validExtent(value: RecordLike): boolean {
  const bounds = value["bounds3D"],
    center = value["centroid3D"];
  if (!isRecord(bounds) || !isRecord(center)) return false;
  const min = bounds["min"],
    max = bounds["max"];
  if (!isRecord(min) || !isRecord(max)) return false;
  return ["x", "y", "z"].every((axis) => {
    const a = min[axis],
      b = max[axis],
      c = center[axis];
    return (
      typeof a === "number" &&
      typeof b === "number" &&
      typeof c === "number" &&
      Number.isFinite(a) &&
      Number.isFinite(b) &&
      a <= c &&
      c <= b
    );
  });
}

function validFrames(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (frame: unknown, i) =>
        typeof frame === "number" &&
        Number.isSafeInteger(frame) &&
        frame >= 0 &&
        (i === 0 || frame > value[i - 1]),
    )
  );
}

function validVideoObjects(asset: unknown): asset is VideoObjectCollectionAsset {
  if (!isRecord(asset) || asset["type"] !== "video-objects" || validateBase(asset) !== null)
    return false;
  const objects = asset["objects"],
    frames = asset["frames"],
    hash = asset["geometryHash"],
    time = asset["processingTime"];
  if (
    !Array.isArray(objects) ||
    objects.length > 65535 ||
    !validFrames(frames) ||
    typeof hash !== "string" ||
    !/^[0-9a-f]{64}$/.test(hash) ||
    typeof time !== "number" ||
    !Number.isFinite(time) ||
    time < 0 ||
    (asset["format"] !== "splat" && asset["format"] !== "glb") ||
    asset["coordinateSpace"] !== "scene" ||
    (objects.length === 0
      ? asset["status"] !== "empty"
      : asset["status"] !== "ready" && asset["status"] !== "partial") ||
    !["sourceVideoId", "meshAssetId", "algorithm", "model"].every(
      (key) => typeof asset[key] === "string" && asset[key].length > 0,
    )
  )
    return false;
  const times = asset["timestampsMs"];
  if (
    times !== undefined &&
    (!Array.isArray(times) ||
      times.length !== frames.length ||
      !times.every(
        (v: unknown, i) =>
          typeof v === "number" && Number.isFinite(v) && v >= 0 && (i === 0 || v > times[i - 1]),
      ))
  )
    return false;
  const ids = new Set<string>(),
    available = new Set(frames);
  for (const obj of objects as unknown[]) {
    if (!isRecord(obj) || !validExtent(obj)) return false;
    const id = obj["id"],
      label = obj["label"],
      count = obj["memberCount"],
      support = obj["frames"];
    if (
      typeof id !== "string" ||
      !id.startsWith(hash + ":") ||
      ids.has(id) ||
      typeof label !== "string" ||
      !label.trim() ||
      !KNOWN_SCENE_OBJECT_CATEGORIES.has(obj["category"] as SceneObjectCategory) ||
      (obj["kind"] !== "instance" && obj["kind"] !== "surface") ||
      typeof count !== "number" ||
      !Number.isSafeInteger(count) ||
      count < 1 ||
      !isUnitInterval(obj["agreement"]) ||
      !validFrames(support) ||
      support.length < 2 ||
      !support.every((frame) => available.has(frame))
    )
      return false;
    ids.add(id);
  }
  return true;
}

function isSceneNode(value: unknown): value is SpatialSceneNode {
  if (!isRecord(value)) return false;
  const id = value["id"];
  const name = value["name"];
  const children = value["children"];
  if (typeof id !== "string" || id.length === 0) return false;
  if (typeof name !== "string") return false;
  if (!Array.isArray(children)) return false;

  const kind = value["kind"];
  if (
    kind !== undefined &&
    (typeof kind !== "string" || !KNOWN_SCENE_NODE_KINDS.has(kind as SpatialSceneNodeKind))
  ) {
    return false;
  }

  const category = value["category"];
  if (
    category !== undefined &&
    (typeof category !== "string" ||
      !KNOWN_SCENE_OBJECT_CATEGORIES.has(category as SceneObjectCategory))
  ) {
    return false;
  }

  const objectId = value["objectId"];
  if ((value["bounds3D"] !== undefined || value["centroid3D"] !== undefined) && !validExtent(value))
    return false;
  if (objectId !== undefined && (typeof objectId !== "string" || objectId.length === 0)) {
    return false;
  }

  const label = value["label"];
  if (label !== undefined && typeof label !== "string") {
    return false;
  }

  const confidence = value["confidence"];
  if (confidence !== undefined && !isUnitInterval(confidence)) {
    return false;
  }

  const coverage = value["coverage"];
  if (coverage !== undefined && !isUnitInterval(coverage)) {
    return false;
  }

  const bounds = value["bounds"];
  if (bounds !== undefined && !isNormalizedBounds(bounds)) {
    return false;
  }

  const centroid = value["centroid"];
  if (centroid !== undefined && !isNormalizedPoint(centroid)) {
    return false;
  }

  const depth = value["depth"];
  if (depth !== undefined && !isRegionDepth(depth)) {
    return false;
  }

  const regionIds = value["regionIds"];
  if (
    regionIds !== undefined &&
    (!Array.isArray(regionIds) ||
      regionIds.length === 0 ||
      !regionIds.every((r) => typeof r === "string" && r.length > 0))
  ) {
    return false;
  }

  return children.every((child) => isSceneNode(child));
}

/** Verify a semantic region record has the required, well-typed fields. */
function isSemanticRegion(value: unknown): value is SemanticRegion {
  if (!isRecord(value)) return false;
  const classIndex = value["classIndex"];
  const label = value["label"];
  const pixelCount = value["pixelCount"];
  const coverage = value["coverage"];
  const confidence = value["confidence"];
  return (
    typeof classIndex === "number" &&
    Number.isInteger(classIndex) &&
    classIndex >= 0 &&
    typeof label === "string" &&
    typeof pixelCount === "number" &&
    Number.isInteger(pixelCount) &&
    pixelCount >= 0 &&
    typeof coverage === "number" &&
    Number.isFinite(coverage) &&
    coverage >= 0 &&
    coverage <= 1 &&
    typeof confidence === "number" &&
    Number.isFinite(confidence) &&
    confidence >= 0 &&
    confidence <= 1
  );
}

/** Verify a semantic mask has a Uint8Array class map and valid regions. */
function isSemanticMask(value: unknown, expectedLength: number): value is SemanticMask {
  if (!isRecord(value)) return false;
  const classMap = value["classMap"];
  if (!(classMap instanceof Uint8Array)) return false;
  if (classMap.length !== expectedLength) return false;
  const regions = value["regions"];
  if (!Array.isArray(regions)) return false;
  if (!regions.every((region) => isSemanticRegion(region))) return false;
  const regionCount = value["regionCount"];
  return (
    typeof regionCount === "number" &&
    Number.isInteger(regionCount) &&
    regionCount === regions.length
  );
}

function validateSpatialScene(asset: RecordLike): string | null {
  const baseError = validateBase(asset);
  if (baseError !== null) return baseError;
  if (!isDimensions(asset["dimensions"])) {
    return "asset.dimensions must be { width: integer>0, height: integer>0 }";
  }
  if (!isSceneNode(asset["root"])) {
    return "asset.root must be a SpatialSceneNode { id: non-empty string, name: string, children: SpatialSceneNode[] }";
  }
  const video = asset["videoObjects"];
  if (video !== undefined) {
    const meta = asset["metadata"];
    if (
      !validVideoObjects(video) ||
      !isRecord(meta) ||
      meta["meshAssetId"] !== video.meshAssetId ||
      meta["sourceVideoId"] !== video.sourceVideoId ||
      meta["geometryHash"] !== video.geometryHash ||
      meta["format"] !== video.format
    )
      return "Mismatched video object collection";
    const remaining = new Set(video.objects.map((obj) => obj.id));
    const matches = (node: SpatialSceneNode): boolean =>
      (!node.objectId || (node.bounds3D !== undefined && remaining.delete(node.objectId))) &&
      node.children.every(matches);
    if (!matches(asset["root"]) || remaining.size > 0) return "Invalid video object references";
  }
  return null;
}

function validateSemantic(asset: RecordLike): string | null {
  const baseError = validateBase(asset);
  if (baseError !== null) return baseError;
  if (!isDimensions(asset["dimensions"])) {
    return "asset.dimensions must be { width: integer>0, height: integer>0 }";
  }
  const sourceImageId = asset["sourceImageId"];
  if (typeof sourceImageId !== "string" || sourceImageId.length === 0) {
    return "asset.sourceImageId must be a non-empty string";
  }
  const model = asset["model"];
  if (typeof model !== "string" || model.length === 0) {
    return "asset.model must be a non-empty string";
  }
  const classes = asset["classes"];
  if (!Array.isArray(classes) || classes.length === 0) {
    return "asset.classes must be a non-empty string array";
  }
  if (!classes.every((c) => typeof c === "string" && c.length > 0)) {
    return "asset.classes must contain non-empty strings";
  }
  const dims = asset["dimensions"];
  const expectedLength = dims.width * dims.height;
  if (!isSemanticMask(asset["masks"], expectedLength)) {
    return "asset.masks must be { classMap: Uint8Array(width*height), regions: SemanticRegion[], regionCount: integer }";
  }
  const confidence = asset["confidence"];
  if (
    typeof confidence !== "number" ||
    !Number.isFinite(confidence) ||
    confidence < 0 ||
    confidence > 1
  ) {
    return "asset.confidence must be a number in [0, 1]";
  }
  const processingTime = asset["processingTime"];
  if (
    typeof processingTime !== "number" ||
    !Number.isFinite(processingTime) ||
    processingTime < 0
  ) {
    return "asset.processingTime must be a non-negative number";
  }
  return null;
}

function isAnalyzedSemanticRegion(value: unknown): value is AnalyzedSemanticRegion {
  if (!isRecord(value)) return false;
  const id = value["id"];
  const classIndex = value["classIndex"];
  const label = value["label"];
  const componentIndex = value["componentIndex"];
  const pixelCount = value["pixelCount"];
  const coverage = value["coverage"];
  const confidence = value["confidence"];
  return (
    typeof id === "string" &&
    id.length > 0 &&
    typeof classIndex === "number" &&
    Number.isInteger(classIndex) &&
    classIndex >= 0 &&
    typeof label === "string" &&
    typeof componentIndex === "number" &&
    Number.isInteger(componentIndex) &&
    componentIndex >= 0 &&
    typeof pixelCount === "number" &&
    Number.isInteger(pixelCount) &&
    pixelCount > 0 &&
    isUnitInterval(coverage) &&
    isUnitInterval(confidence) &&
    isNormalizedBounds(value["bounds"]) &&
    isNormalizedPoint(value["centroid"]) &&
    isRegionDepth(value["depth"])
  );
}

function validateSceneAnalysis(asset: RecordLike): string | null {
  const baseError = validateBase(asset);
  if (baseError !== null) return baseError;
  if (!isDimensions(asset["dimensions"])) {
    return "asset.dimensions must be { width: integer>0, height: integer>0 }";
  }
  for (const key of ["sourceImageId", "sourceDepthId", "sourceSemanticId"] as const) {
    const value = asset[key];
    if (typeof value !== "string" || value.length === 0) {
      return `asset.${key} must be a non-empty string`;
    }
  }
  const regions = asset["regions"];
  if (!Array.isArray(regions) || !regions.every((r) => isAnalyzedSemanticRegion(r))) {
    return "asset.regions must be an array of AnalyzedSemanticRegion";
  }
  const regionCount = asset["regionCount"];
  if (
    typeof regionCount !== "number" ||
    !Number.isInteger(regionCount) ||
    regionCount !== regions.length
  ) {
    return "asset.regionCount must equal regions.length";
  }
  const processingTime = asset["processingTime"];
  if (
    typeof processingTime !== "number" ||
    !Number.isFinite(processingTime) ||
    processingTime < 0
  ) {
    return "asset.processingTime must be a non-negative number";
  }
  return null;
}

function isSceneObject(value: unknown): value is SceneObject {
  if (!isRecord(value)) return false;
  const id = value["id"];
  const category = value["category"];
  const label = value["label"];
  const regionIds = value["regionIds"];
  const confidence = value["confidence"];
  const coverage = value["coverage"];

  if (typeof id !== "string" || id.length === 0) return false;
  if (
    typeof category !== "string" ||
    !KNOWN_SCENE_OBJECT_CATEGORIES.has(category as SceneObjectCategory)
  ) {
    return false;
  }
  if (typeof label !== "string" || label.length === 0) return false;
  if (!Array.isArray(regionIds) || regionIds.length === 0) return false;
  const regionIdSet = new Set<string>();
  for (const rId of regionIds) {
    if (typeof rId !== "string" || rId.length === 0 || regionIdSet.has(rId)) {
      return false;
    }
    regionIdSet.add(rId);
  }
  if (!isUnitInterval(confidence) || !isUnitInterval(coverage)) return false;
  if (!isNormalizedBounds(value["bounds"])) return false;
  if (!isNormalizedPoint(value["centroid"])) return false;
  if (!isRegionDepth(value["depth"])) return false;
  return true;
}

function validateSceneObjects(asset: RecordLike): string | null {
  const baseError = validateBase(asset);
  if (baseError !== null) return baseError;
  if (!isDimensions(asset["dimensions"])) {
    return "asset.dimensions must be { width: integer>0, height: integer>0 }";
  }
  for (const key of [
    "sourceImageId",
    "sourceDepthId",
    "sourceSemanticId",
    "sourceAnalysisId",
  ] as const) {
    const value = asset[key];
    if (typeof value !== "string" || value.length === 0) {
      return `asset.${key} must be a non-empty string`;
    }
  }
  const objects = asset["objects"];
  if (!Array.isArray(objects) || !objects.every((o) => isSceneObject(o))) {
    return "asset.objects must be an array of SceneObject";
  }
  const objectIds = new Set<string>();
  for (const obj of objects) {
    if (objectIds.has(obj.id)) {
      return "asset.objects cannot contain duplicate ids";
    }
    objectIds.add(obj.id);
  }
  const objectCount = asset["objectCount"];
  if (
    typeof objectCount !== "number" ||
    !Number.isInteger(objectCount) ||
    objectCount !== objects.length
  ) {
    return "asset.objectCount must equal objects.length";
  }
  const processingTime = asset["processingTime"];
  if (
    typeof processingTime !== "number" ||
    !Number.isFinite(processingTime) ||
    processingTime < 0
  ) {
    return "asset.processingTime must be a non-negative number";
  }
  return null;
}

function validateVideo(asset: RecordLike): string | null {
  const dimError = validateDimensioned(asset);
  if (dimError !== null) return dimError;
  const duration = asset["durationSeconds"];
  if (typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0) {
    return "asset.durationSeconds must be a positive number";
  }
  const frameCount = asset["frameCount"];
  if (typeof frameCount !== "number" || !Number.isInteger(frameCount) || frameCount <= 0) {
    return "asset.frameCount must be a positive integer";
  }
  return null;
}

function validateMesh(asset: RecordLike): string | null {
  const baseError = validateBase(asset);
  if (baseError !== null) return baseError;
  if (asset["format"] !== "glb" && asset["format"] !== "splat") {
    return 'asset.format must be "glb" or "splat"';
  }
  for (const key of ["sourceAssetId", "model"] as const) {
    const val = asset[key];
    if (typeof val !== "string" || val.length === 0) {
      return `asset.${key} must be a non-empty string`;
    }
  }
  for (const key of ["vertexCount", "triangleCount"] as const) {
    const val = asset[key];
    if (typeof val !== "number" || !Number.isInteger(val) || val < 0) {
      return `asset.${key} must be a non-negative integer`;
    }
  }
  const processingTime = asset["processingTime"];
  if (
    typeof processingTime !== "number" ||
    !Number.isFinite(processingTime) ||
    processingTime < 0
  ) {
    return "asset.processingTime must be a non-negative number";
  }
  return null;
}

/**
 * Validate an arbitrary value as an Atlas {@link Asset}.
 *
 * The validator dispatches on `type` and runs the appropriate type-specific
 * checks (e.g. dimension validation for image-like assets). It returns the
 * validated asset on success, or an {@link AtlasError} describing the first
 * integrity problem encountered.
 *
 * @example
 * ```ts
 * const result = validateAsset(maybeAsset);
 * if (result.ok) {
 *   const asset: Asset = result.data;
 * } else {
 *   console.error(result.error.message);
 * }
 * ```
 */
export function validateAsset(input: unknown): AtlasResult<AnyAsset> {
  if (!isRecord(input)) {
    return fail("asset must be a non-null object");
  }

  const type = input["type"];

  if (type === "image") {
    const error = validateDimensioned(input);
    return error === null
      ? { ok: true, data: freezeAssumed(input) as unknown as ImageAsset }
      : fail(error);
  }
  if (type === "processed-image") {
    const error = validateDimensioned(input);
    return error === null
      ? { ok: true, data: freezeAssumed(input) as unknown as ProcessedImageAsset }
      : fail(error);
  }
  if (type === "video") {
    const error = validateVideo(input);
    return error === null
      ? { ok: true, data: freezeAssumed(input) as unknown as VideoAsset }
      : fail(error);
  }
  if (type === "mesh") {
    const error = validateMesh(input);
    return error === null
      ? { ok: true, data: freezeAssumed(input) as unknown as MeshAsset }
      : fail(error);
  }
  if (type === "depth") {
    const error = validateDimensioned(input);
    return error === null
      ? { ok: true, data: freezeAssumed(input) as unknown as DepthAsset }
      : fail(error);
  }
  if (type === "semantic") {
    const error = validateSemantic(input);
    return error === null
      ? { ok: true, data: freezeAssumed(input) as unknown as SemanticAsset }
      : fail(error);
  }
  if (type === "scene-analysis") {
    const error = validateSceneAnalysis(input);
    return error === null
      ? { ok: true, data: freezeAssumed(input) as unknown as SceneAnalysisAsset }
      : fail(error);
  }
  if (type === "video-objects") {
    return validVideoObjects(input)
      ? { ok: true, data: freezeAssumed(input) as unknown as VideoObjectCollectionAsset }
      : fail("Invalid video object collection");
  }
  if (type === "scene-objects") {
    const error = validateSceneObjects(input);
    return error === null
      ? { ok: true, data: freezeAssumed(input) as unknown as SceneObjectCollectionAsset }
      : fail(error);
  }
  if (type === "spatial-scene") {
    const error = validateSpatialScene(input);
    return error === null
      ? { ok: true, data: freezeAssumed(input) as unknown as SpatialScene }
      : fail(error);
  }

  return fail(`asset.type must be one of: ${[...KNOWN_ASSET_TYPES].join(", ")}`);
}

/**
 * Re-freeze a previously validated plain object so callers cannot mutate the
 * returned asset even if the input came from `JSON.parse`.
 */
function freezeExtent(value: RecordLike): void {
  const bounds = value["bounds3D"];
  if (isRecord(bounds)) {
    Object.freeze(bounds["min"]);
    Object.freeze(bounds["max"]);
    Object.freeze(bounds);
  }
  if (isRecord(value["centroid3D"])) Object.freeze(value["centroid3D"]);
}
function freezeSceneNode(value: RecordLike): void {
  freezeExtent(value);
  const children = value["children"];
  if (Array.isArray(children)) {
    for (const child of children) {
      if (isRecord(child)) freezeSceneNode(child);
    }
    Object.freeze(children);
  }
  if (isRecord(value["bounds"])) Object.freeze(value["bounds"]);
  if (isRecord(value["centroid"])) Object.freeze(value["centroid"]);
  if (isRecord(value["depth"])) Object.freeze(value["depth"]);
  if (Array.isArray(value["regionIds"])) Object.freeze(value["regionIds"]);
  Object.freeze(value);
}

function freezeAssumed(value: RecordLike): Readonly<RecordLike> {
  if (value["type"] === "spatial-scene" && isRecord(value["videoObjects"]))
    freezeAssumed(value["videoObjects"]);
  if (value["type"] === "video-objects") {
    Object.freeze(value["frames"]);
    if (Array.isArray(value["timestampsMs"])) Object.freeze(value["timestampsMs"]);
  }
  if (isRecord(value["metadata"])) {
    Object.freeze(value["metadata"]);
  }
  if (isDimensions(value["dimensions"])) {
    Object.freeze(value["dimensions"]);
  }
  if (isRecord(value["root"])) {
    freezeSceneNode(value["root"]);
  }
  const masks = value["masks"];
  if (isRecord(masks)) {
    const regions = masks["regions"];
    if (Array.isArray(regions)) {
      for (const region of regions) {
        if (isRecord(region)) Object.freeze(region);
      }
    }
    Object.freeze(masks);
  }
  const analyzedRegions = value["regions"];
  if (Array.isArray(analyzedRegions)) {
    for (const region of analyzedRegions) {
      if (isRecord(region)) {
        if (isRecord(region["bounds"])) Object.freeze(region["bounds"]);
        if (isRecord(region["centroid"])) Object.freeze(region["centroid"]);
        if (isRecord(region["depth"])) Object.freeze(region["depth"]);
        Object.freeze(region);
      }
    }
    Object.freeze(analyzedRegions);
  }
  const sceneObjects = value["objects"];
  if (Array.isArray(sceneObjects)) {
    for (const obj of sceneObjects) {
      if (isRecord(obj)) {
        if (value["type"] === "video-objects") {
          freezeExtent(obj);
          Object.freeze(obj["frames"]);
        }
        if (Array.isArray(obj["regionIds"])) Object.freeze(obj["regionIds"]);
        if (isRecord(obj["bounds"])) Object.freeze(obj["bounds"]);
        if (isRecord(obj["centroid"])) Object.freeze(obj["centroid"]);
        if (isRecord(obj["depth"])) Object.freeze(obj["depth"]);
        Object.freeze(obj);
      }
    }
    Object.freeze(sceneObjects);
  }
  return Object.freeze(value);
}
