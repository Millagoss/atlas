// app/ingestion/extract-video — Video metadata & keyframe sampling.

import type { AtlasResult, Dimensions } from "@atlas/shared";
import type { ReconstructionFrameInput } from "@atlas/ai-engine";
import { DEFAULT_VIDEO_FRAME_MAX_DIM, DEFAULT_VIDEO_KEYFRAMES } from "./constants.js";

export interface ExtractedVideoMeta {
  readonly dimensions: Dimensions;
  readonly durationSeconds: number;
  readonly previewUrl: string;
  readonly frames: readonly ReconstructionFrameInput[];
}

export interface VideoMetadataExtractor {
  extract(
    file: File,
    overrides?: BrowserVideoExtractorOptions,
  ): Promise<AtlasResult<ExtractedVideoMeta>>;
}

export interface BrowserVideoExtractorOptions {
  readonly maxFrames?: number;
  readonly maxDimension?: number;
  readonly jpegQuality?: number;
}

/**
 * Compute evenly spaced timestamps across a video duration for multi-view sampling.
 * Avoids exact t=0 / t=duration boundaries where decoders often produce black or
 * stalled frames.
 */
export function computeKeyframeTimestamps(
  durationSeconds: number,
  maxFrames = DEFAULT_VIDEO_KEYFRAMES,
): number[] {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return [];
  }

  const targetCount = Math.max(2, Math.min(Math.floor(maxFrames), 32));
  const start = durationSeconds * 0.03;
  const end = durationSeconds * 0.97;
  const span = Math.max(end - start, 0);

  const timestamps: number[] = [];
  for (let i = 0; i < targetCount; i++) {
    const t = targetCount === 1 ? durationSeconds * 0.5 : start + (span * i) / (targetCount - 1);
    timestamps.push(Math.round(t * 1000) / 1000);
  }
  return timestamps;
}

/** Compute scaled frame dimensions preserving aspect ratio within `maxDimension`. */
export function computeScaledDimensions(
  width: number,
  height: number,
  maxDimension = DEFAULT_VIDEO_FRAME_MAX_DIM,
): Dimensions {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const longest = Math.max(safeW, safeH);
  if (longest <= maxDimension) {
    return { width: safeW, height: safeH };
  }
  const scale = maxDimension / longest;
  return {
    width: Math.max(2, Math.round(safeW * scale)),
    height: Math.max(2, Math.round(safeH * scale)),
  };
}

function loadVideoMetadata(video: HTMLVideoElement, url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("Video could not be decoded."));
    };
    const cleanup = () => {
      video.removeEventListener("loadeddata", onLoaded);
      video.removeEventListener("error", onError);
    };
    video.addEventListener("loadeddata", onLoaded);
    video.addEventListener("error", onError);
    video.src = url;
    video.load();
  });
}

function seekVideoFrame(video: HTMLVideoElement, timeSeconds: number): Promise<void> {
  return new Promise((resolve, reject) => {
    if (Math.abs(video.currentTime - timeSeconds) < 0.01 && video.readyState >= 2) {
      resolve();
      return;
    }
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error(`Failed seeking video to ${timeSeconds.toFixed(2)}s.`));
    };
    const cleanup = () => {
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
    };
    video.addEventListener("seeked", onSeeked);
    video.addEventListener("error", onError);
    video.currentTime = timeSeconds;
  });
}

/**
 * Browser video keyframe extractor backed by `<video>` + `<canvas>`.
 * Samples evenly spaced JPEG frames capped to `maxDimension` px so Cloud GPU
 * uploads remain small and fast.
 */
export function createBrowserVideoExtractor(
  options: BrowserVideoExtractorOptions = {},
): VideoMetadataExtractor {
  const defaultMaxFrames = options.maxFrames ?? DEFAULT_VIDEO_KEYFRAMES;
  const defaultMaxDimension = options.maxDimension ?? DEFAULT_VIDEO_FRAME_MAX_DIM;
  const defaultJpegQuality = options.jpegQuality ?? 0.85;

  return {
    async extract(
      file: File,
      overrides?: BrowserVideoExtractorOptions,
    ): Promise<AtlasResult<ExtractedVideoMeta>> {
      const maxFrames = overrides?.maxFrames ?? defaultMaxFrames;
      const maxDimension = overrides?.maxDimension ?? defaultMaxDimension;
      const jpegQuality = overrides?.jpegQuality ?? defaultJpegQuality;
      const objectUrl = URL.createObjectURL(file);
      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.preload = "auto";

      try {
        await loadVideoMetadata(video, objectUrl);

        const { videoWidth, videoHeight, duration } = video;
        if (videoWidth <= 0 || videoHeight <= 0 || !Number.isFinite(duration) || duration <= 0) {
          return {
            ok: false,
            error: {
              code: "VIDEO_DECODE_FAILED",
              message: "Video has invalid dimensions or duration.",
            },
          };
        }

        const timestamps = computeKeyframeTimestamps(duration, maxFrames);
        const scaled = computeScaledDimensions(videoWidth, videoHeight, maxDimension);

        const canvas = document.createElement("canvas");
        canvas.width = scaled.width;
        canvas.height = scaled.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          return {
            ok: false,
            error: {
              code: "VIDEO_CANVAS_FAILED",
              message: "Unable to create 2D canvas context for frame extraction.",
            },
          };
        }

        const frames: ReconstructionFrameInput[] = [];
        for (const ts of timestamps) {
          await seekVideoFrame(video, ts);
          ctx.drawImage(video, 0, 0, scaled.width, scaled.height);
          frames.push({
            dataUrl: canvas.toDataURL("image/jpeg", jpegQuality),
            timestampSeconds: ts,
          });
        }

        const previewUrl = frames[0]?.dataUrl ?? "";
        if (!previewUrl) {
          return {
            ok: false,
            error: {
              code: "VIDEO_EXTRACTION_EMPTY",
              message: "No video frames could be sampled.",
            },
          };
        }

        return {
          ok: true,
          data: {
            dimensions: { width: videoWidth, height: videoHeight },
            durationSeconds: Math.round(duration * 100) / 100,
            previewUrl,
            frames,
          },
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : "Video could not be decoded.";
        return {
          ok: false,
          error: { code: "VIDEO_DECODE_FAILED", message },
        };
      } finally {
        video.removeAttribute("src");
        video.load();
        URL.revokeObjectURL(objectUrl);
      }
    },
  };
}
