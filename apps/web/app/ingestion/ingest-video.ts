// app/ingestion/ingest-video — End-to-end video-to-GLB ingestion orchestrator.

import {
  createVideoAsset,
  type AssetRegistry,
  type AtlasResult,
  type MeshAsset,
  type SpatialScene,
  type VideoAsset,
} from "@atlas/shared";
import { createPipelineContext, type Pipeline } from "@atlas/pipeline";

import {
  MESH_ASSET_CONTEXT_KEY,
  SPATIAL_SCENE_CONTEXT_KEY,
  VIDEO_ASSET_CONTEXT_KEY,
  VIDEO_FRAMES_CONTEXT_KEY,
} from "./constants.js";
import type { BrowserVideoExtractorOptions, VideoMetadataExtractor } from "./extract-video.js";
import type { IngestionLogger } from "./ingest.js";
import { validateVideoFile, type VideoFileInput } from "./validate.js";

export interface VideoIngestionDeps {
  readonly registry: AssetRegistry;
  readonly pipeline: Pipeline;
  readonly extractor: VideoMetadataExtractor;
  readonly extractorOptions?: BrowserVideoExtractorOptions;
  readonly logger: IngestionLogger;
}

export interface VideoIngestionSuccess {
  readonly asset: VideoAsset;
  readonly previewUrl: string;
  readonly mesh: MeshAsset;
  readonly scene: SpatialScene;
}

export type VideoIngestionOutcome = AtlasResult<VideoIngestionSuccess>;

/**
 * Run the full video ingestion workflow:
 * File → validate → sample keyframes → create VideoAsset → register
 * → run 3D GLB reconstruction pipeline → register MeshAsset + SpatialScene.
 */
export async function ingestVideo(
  file: File,
  deps: VideoIngestionDeps,
): Promise<VideoIngestionOutcome> {
  const { registry, pipeline, extractor, extractorOptions, logger } = deps;

  logger.log("info", `Video Selected: ${(file as VideoFileInput).name}`);

  const validation = validateVideoFile(file);
  if (!validation.ok) {
    logger.log("error", `Validation Failed: ${validation.error.message}`);
    return validation;
  }
  logger.log("info", "Video Validation Passed");

  const extracted = await extractor.extract(file, extractorOptions);
  if (!extracted.ok) {
    logger.log("error", `Video Extraction Failed: ${extracted.error.message}`);
    return extracted;
  }

  const { dimensions, durationSeconds, previewUrl, frames } = extracted.data;
  const asset = createVideoAsset({
    mimeType: file.type,
    dimensions,
    durationSeconds,
    frameCount: frames.length,
    metadata: {
      filename: file.name,
      fileSize: file.size,
      previewUrl,
    },
  });
  logger.log(
    "info",
    `VideoAsset Created: ${asset.id} (${String(frames.length)} keyframes, ${durationSeconds.toFixed(1)}s)`,
  );

  registry.register(asset);
  logger.log("info", "Video Asset Registered");

  const context = createPipelineContext();
  context.set(VIDEO_ASSET_CONTEXT_KEY, asset);
  context.set(VIDEO_FRAMES_CONTEXT_KEY, frames);

  logger.log("info", "Video Reconstruction Pipeline Started");
  const result = await pipeline.execute(context);

  if (!result.success) {
    const message = result.error?.message ?? "Video pipeline failed";
    logger.log("error", `Video Pipeline Failed: ${message}`);
    return { ok: false, error: { code: "PIPELINE_FAILED", message } };
  }

  const mesh = context.get<MeshAsset>(MESH_ASSET_CONTEXT_KEY);
  const scene = context.get<SpatialScene>(SPATIAL_SCENE_CONTEXT_KEY);
  if (!mesh || !scene) {
    const message = "Video pipeline completed without producing a MeshAsset or SpatialScene";
    logger.log("error", `Pipeline Incomplete: ${message}`);
    return { ok: false, error: { code: "PIPELINE_INCOMPLETE", message } };
  }

  registry.register(mesh);
  registry.register(scene);

  logger.log(
    "info",
    mesh.format === "splat"
      ? `Splat Reconstruction Completed: ${mesh.model} (${String(mesh.vertexCount)} splats)`
      : `GLB Reconstruction Completed: ${mesh.model} (${String(mesh.vertexCount)} vertices, ${String(mesh.triangleCount)} triangles)`,
  );

  return {
    ok: true,
    data: { asset, previewUrl, mesh, scene },
  };
}
