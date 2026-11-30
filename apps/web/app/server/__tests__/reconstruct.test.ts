import { afterEach, describe, it, expect, vi } from "vitest";
import {
  base64ToUint8Array,
  getWorkerStatus,
  reconstructVideoRemotely,
  uint8ArrayToBase64,
} from "../reconstruct";

vi.mock("@tanstack/react-start", () => {
  const handler = <T>(fn: T) => fn;
  return { createServerFn: () => ({ handler, validator: () => ({ handler }) }) };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("reconstruct server serialization helpers", () => {
  it("round-trips binary GLB bytes cleanly through base64", () => {
    const original = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 0x02, 0x00, 0x00, 0x00, 0xff, 0x80]);
    const encoded = uint8ArrayToBase64(original);
    const decoded = base64ToUint8Array(encoded);
    expect(decoded).toEqual(original);
  });
});

describe("Akash 3DGS proxy", () => {
  const url = "https://worker.example/reconstruct";
  const jobId = "aabbccdd".repeat(4);

  it("reports availability only when a worker has a token", async () => {
    vi.stubEnv("ATLAS_AKASH_SPLAT_WORKER_URL", url);
    vi.stubEnv("ATLAS_AKASH_WORKER_TOKEN", "");
    vi.stubEnv("ATLAS_MODAL_SPLAT_WORKER_URL", "");
    expect((await getWorkerStatus()).splatProvider).toBeNull();
    vi.stubEnv("ATLAS_AKASH_WORKER_TOKEN", "test-token");
    expect((await getWorkerStatus()).splatProvider).toBe("akash");
  });

  it("authenticates each request, polls the same worker, and returns .splat bytes", async () => {
    vi.useFakeTimers();
    vi.stubEnv("ATLAS_AKASH_SPLAT_WORKER_URL", url);
    vi.stubEnv("ATLAS_AKASH_WORKER_TOKEN", "test-token");
    const bytes = new Uint8Array(64).fill(127);
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ jobId }, { status: 202 }))
      .mockResolvedValueOnce(Response.json({ status: "running" }, { status: 202 }))
      .mockResolvedValueOnce(
        new Response(bytes, {
          headers: { "Content-Type": "application/octet-stream", "X-Atlas-Splat-Count": "2" },
        }),
      );
    vi.stubGlobal("fetch", fetch);

    const result = reconstructVideoRemotely({ data: { frames: ["a", "b"], format: "splat" } });
    await vi.advanceTimersByTimeAsync(3000);
    expect(await result).toMatchObject({
      format: "splat",
      splatBase64: uint8ArrayToBase64(bytes),
      vertexCount: 2,
    });
    expect(fetch.mock.calls.map(([target]) => String(target))).toEqual([
      url,
      `${url}/${jobId}`,
      `${url}/${jobId}`,
    ]);
    for (const [, init] of fetch.mock.calls) {
      expect(init).toMatchObject({
        headers: { Authorization: "Bearer test-token" },
        redirect: "error",
      });
    }
  });

  it("rejects a polling identifier that would change the destination", async () => {
    vi.stubEnv("ATLAS_AKASH_SPLAT_WORKER_URL", url);
    vi.stubEnv("ATLAS_AKASH_WORKER_TOKEN", "test-token");
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ jobId: "//elsewhere.example/" }, { status: 202 }));
    vi.stubGlobal("fetch", fetch);
    await expect(
      reconstructVideoRemotely({ data: { frames: ["a", "b"], format: "splat" } }),
    ).rejects.toThrow("invalid reconstruction job ID");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
