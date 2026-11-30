import { createServerFn } from "@tanstack/react-start";
import type { MeshFormat } from "@atlas/shared";

export interface ReconstructWorkerInput {
  readonly frames: readonly string[];
  readonly format?: MeshFormat;
  readonly maxFrames?: number;
  readonly confPercentile?: number;
  readonly numSteps?: number;
}

export interface ReconstructWorkerOutput {
  readonly format: MeshFormat;
  readonly glbBase64: string;
  readonly splatBase64: string;
  readonly model: string;
  readonly vertexCount: number;
  readonly triangleCount: number;
  readonly processingTimeMs: number;
}

export type RemoteWorkerProvider = "akash" | "modal";

const WORKER_TIMEOUT_MS = 300_000;
const SPLAT_TIMEOUT_MS = 600_000;

function getGlbWorkerConfig() {
  const akashUrl = process.env["ATLAS_AKASH_WORKER_URL"]?.trim();
  const akashToken = process.env["ATLAS_AKASH_WORKER_TOKEN"]?.trim();
  if (akashUrl && akashToken) {
    return { provider: "akash" as const, url: akashUrl, token: akashToken };
  }
  const modalUrl = process.env["ATLAS_MODAL_WORKER_URL"]?.trim();
  const modalToken = process.env["ATLAS_WORKER_TOKEN"]?.trim();
  if (modalUrl && modalToken) {
    return { provider: "modal" as const, url: modalUrl, token: modalToken };
  }
  return null;
}

function getSplatWorkerConfig() {
  const akashUrl = process.env["ATLAS_AKASH_SPLAT_WORKER_URL"]?.trim();
  const akashToken = process.env["ATLAS_AKASH_WORKER_TOKEN"]?.trim();
  if (akashUrl && akashToken) {
    return { provider: "akash" as const, url: akashUrl, token: akashToken };
  }
  const splatUrl = process.env["ATLAS_MODAL_SPLAT_WORKER_URL"]?.trim();
  const token = process.env["ATLAS_WORKER_TOKEN"]?.trim();
  return splatUrl && token ? { provider: "modal" as const, url: splatUrl, token } : null;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function parseHeaderInt(headers: Headers, name: string, fallback = 0): number {
  const raw = headers.get(name);
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

/** Report the providers configured on the server without returning credentials. */
export const getWorkerStatus = createServerFn({ method: "GET" }).handler(() => ({
  provider: getGlbWorkerConfig()?.provider ?? null,
  glbProvider: getGlbWorkerConfig()?.provider ?? null,
  splatProvider: getSplatWorkerConfig()?.provider ?? null,
}));

/**
 * Forward sampled video keyframes from the web app server to the deployed
 * VGGT-1B (`.glb`) or VGGT-1B + gsplat (`.splat`) worker and return encoded bytes.
 */
export const reconstructVideoRemotely = createServerFn({ method: "POST" })
  .validator((input: ReconstructWorkerInput) => input)
  .handler(async ({ data }): Promise<ReconstructWorkerOutput> => {
    const format: MeshFormat = data.format ?? "glb";
    const config = format === "splat" ? getSplatWorkerConfig() : getGlbWorkerConfig();
    if (!config) {
      throw new Error(
        format === "splat"
          ? "Configure the 3DGS worker URL and token in .env.local to enable remote splat reconstruction."
          : "Configure the GPU worker URL and token to enable remote GLB reconstruction.",
      );
    }

    if (
      !Array.isArray(data.frames) ||
      data.frames.length < 2 ||
      data.frames.length > 32 ||
      data.frames.some((frame) => typeof frame !== "string" || frame.length > 512 * 1024)
    ) {
      throw new Error("Reconstruction requires 2 to 32 keyframes under 512 KiB each.");
    }

    const workerUrl = new URL(config.url);
    if (workerUrl.protocol !== "https:") {
      throw new Error("The remote GPU worker URL must use HTTPS.");
    }

    const started = Date.now();
    const signal = AbortSignal.timeout(format === "splat" ? SPLAT_TIMEOUT_MS : WORKER_TIMEOUT_MS);
    const headers = { Authorization: `Bearer ${config.token}` };
    let response = await fetch(workerUrl, {
      method: "POST",
      redirect: "error",
      signal,
      headers: {
        "Content-Type": "application/json",
        ...headers,
      },
      body: JSON.stringify(
        format === "splat"
          ? {
              frames: data.frames,
              numSteps: data.numSteps ?? 1200,
              confPercentile: data.confPercentile ?? 20,
            }
          : {
              frames: data.frames,
              maxFrames: data.maxFrames ?? 24,
              confPercentile: data.confPercentile ?? 8,
            },
      ),
    });

    if (config.provider === "akash" && response.status === 202) {
      const job: unknown = await response.json();
      if (
        !job ||
        typeof job !== "object" ||
        !("jobId" in job) ||
        typeof job.jobId !== "string" ||
        !/^[a-f0-9]{32}$/.test(job.jobId)
      ) {
        throw new Error("The Akash worker returned an invalid reconstruction job ID.");
      }
      const resultUrl = new URL(workerUrl);
      resultUrl.pathname = `${resultUrl.pathname.replace(/\/$/, "")}/${job.jobId}`;
      do {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        response = await fetch(resultUrl, { headers, redirect: "error", signal });
        if (response.status === 202) await response.body?.cancel();
      } while (response.status === 202);
    }

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      throw new Error(
        `GPU worker returned ${String(response.status)}${errBody ? `: ${errBody.slice(0, 200)}` : ""}`,
      );
    }

    const contentType = response.headers.get("Content-Type")?.split(";")[0]?.trim();
    if (format === "splat") {
      if (contentType !== "application/octet-stream") {
        throw new Error("The 3DGS worker did not return binary splat data.");
      }
      const splatBytes = new Uint8Array(await response.arrayBuffer());
      if (splatBytes.byteLength === 0 || splatBytes.byteLength % 32 !== 0) {
        throw new Error("The 3DGS worker returned malformed .splat binary data.");
      }
      const splatCount = splatBytes.byteLength / 32;
      if (parseHeaderInt(response.headers, "X-Atlas-Splat-Count", splatCount) !== splatCount) {
        throw new Error("The 3DGS worker returned an incorrect splat count.");
      }
      return {
        format: "splat",
        glbBase64: "",
        splatBase64: uint8ArrayToBase64(splatBytes),
        model: response.headers.get("X-Atlas-Model") ?? "vggt-1b-gsplat",
        vertexCount: splatCount,
        triangleCount: 0,
        processingTimeMs: parseHeaderInt(
          response.headers,
          "X-Atlas-Processing-Ms",
          Date.now() - started,
        ),
      };
    }

    if (contentType !== "model/gltf-binary") {
      throw new Error("The GPU worker did not return a GLB mesh.");
    }

    const glbBytes = new Uint8Array(await response.arrayBuffer());

    return {
      format: "glb",
      glbBase64: uint8ArrayToBase64(glbBytes),
      splatBase64: "",
      model: response.headers.get("X-Atlas-Model") ?? "vggt-1b-tsdf",
      vertexCount: parseHeaderInt(response.headers, "X-Atlas-Vertices", 0),
      triangleCount: parseHeaderInt(response.headers, "X-Atlas-Triangles", 0),
      processingTimeMs: parseHeaderInt(
        response.headers,
        "X-Atlas-Inference-Ms",
        Date.now() - started,
      ),
    };
  });
