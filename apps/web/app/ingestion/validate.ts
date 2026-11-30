// app/ingestion/validate — Pure image-file validation.
//
// Validation is deliberately decoupled from the DOM `File` type. It accepts a
// minimal structural shape ({ name, size, type }) so it is trivially unit-
// testable with plain objects and reusable for non-browser sources.

import type { AtlasResult } from "@atlas/shared";
import {
  MAX_IMAGE_FILE_SIZE,
  MAX_VIDEO_FILE_SIZE,
  SUPPORTED_IMAGE_TYPE_SET,
  SUPPORTED_VIDEO_TYPE_SET,
} from "./constants.js";

/**
 * Minimal structural shape validated by {@link validateImageFile} and
 * {@link validateVideoFile}.
 */
export interface MediaFileInput {
  readonly name: string;
  readonly size: number;
  readonly type: string;
}

export type ImageFileInput = MediaFileInput;
export type VideoFileInput = MediaFileInput;

/** Error codes emitted by file validation. */
export type ImageFileError =
  "FILE_EMPTY" | "FILE_TOO_LARGE" | "FILE_UNSUPPORTED_TYPE" | "FILE_MISSING_TYPE";

function validateMediaFile(
  file: MediaFileInput,
  allowedTypes: ReadonlySet<string>,
  supportedLabel: string,
  maxBytes: number,
): AtlasResult<MediaFileInput> {
  if (!file.type) {
    return {
      ok: false,
      error: { code: "FILE_MISSING_TYPE", message: "File is missing a MIME type." },
    };
  }

  if (!allowedTypes.has(file.type)) {
    return {
      ok: false,
      error: {
        code: "FILE_UNSUPPORTED_TYPE",
        message: `Unsupported file type "${file.type}". Supported: ${supportedLabel}.`,
      },
    };
  }

  if (file.size <= 0) {
    return {
      ok: false,
      error: { code: "FILE_EMPTY", message: "File is empty." },
    };
  }

  if (file.size > maxBytes) {
    const mib = Math.round(maxBytes / (1024 * 1024));
    return {
      ok: false,
      error: {
        code: "FILE_TOO_LARGE",
        message: `File is ${String(file.size)} bytes; maximum is ${String(mib)} MiB.`,
      },
    };
  }

  return { ok: true, data: file };
}

/** Validate a candidate image file against image ingestion rules. */
export function validateImageFile(file: ImageFileInput): AtlasResult<ImageFileInput> {
  return validateMediaFile(file, SUPPORTED_IMAGE_TYPE_SET, "JPEG, PNG, WEBP", MAX_IMAGE_FILE_SIZE);
}

/** Validate a candidate video file against video ingestion rules. */
export function validateVideoFile(file: VideoFileInput): AtlasResult<VideoFileInput> {
  return validateMediaFile(file, SUPPORTED_VIDEO_TYPE_SET, "MP4, WEBM, MOV", MAX_VIDEO_FILE_SIZE);
}
