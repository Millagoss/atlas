import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Button } from "@atlas/ui";

import { getWorkerStatus, type RemoteWorkerProvider } from "../../server/reconstruct";
import { useIngestion } from "../../stores/useIngestion";
import { useSandbox, type ReconstructionFormat } from "../../stores/sandbox";

const GLB_PROVIDER_LABELS: Record<RemoteWorkerProvider, string> = {
  akash: "Akash GPU",
  modal: "Modal GPU",
};
const SPLAT_PROVIDER_LABELS: Record<RemoteWorkerProvider, string> = {
  akash: "Akash 3DGS",
  modal: "Modal 3DGS",
};

interface WorkerAvailability {
  readonly glbProvider: RemoteWorkerProvider | null;
  readonly splatProvider: RemoteWorkerProvider | null;
}

interface VideoUploaderProps {
  readonly inlineError?: boolean;
}

export function VideoUploader({ inlineError = true }: VideoUploaderProps = {}) {
  const { ingestVideoFile, isProcessing } = useIngestion();
  const { state, dispatch } = useSandbox();
  const inputRef = useRef<HTMLInputElement>(null);
  const [workers, setWorkers] = useState<WorkerAvailability>({
    glbProvider: null,
    splatProvider: null,
  });
  const userTouchedRef = useRef(false);

  useEffect(() => {
    let active = true;
    void getWorkerStatus()
      .then((res) => {
        if (!active) return;
        const glbProvider = res.glbProvider ?? res.provider ?? null;
        const splatProvider = res.splatProvider ?? null;
        setWorkers({ glbProvider, splatProvider });

        if (!userTouchedRef.current) {
          if (splatProvider) {
            dispatch({ type: "SET_RECONSTRUCTION_FORMAT", payload: "splat" });
            dispatch({ type: "SET_RECONSTRUCTION_BACKEND", payload: "remote" });
          } else if (glbProvider) {
            dispatch({ type: "SET_RECONSTRUCTION_FORMAT", payload: "glb" });
            dispatch({ type: "SET_RECONSTRUCTION_BACKEND", payload: "remote" });
          }
        }
      })
      .catch(() => {
        // Leave default mock mode if server worker probe fails (e.g. unit tests).
      });
    return () => {
      active = false;
    };
  }, [dispatch]);

  const activeFormat = state.reconstructionFormat;
  const activeRemoteProvider =
    activeFormat === "splat" ? workers.splatProvider : workers.glbProvider;
  const remoteLabel = activeRemoteProvider
    ? (activeFormat === "splat" ? SPLAT_PROVIDER_LABELS : GLB_PROVIDER_LABELS)[activeRemoteProvider]
    : "Cloud GPU";
  const remoteHint =
    activeFormat === "splat"
      ? "Configure an Akash or Modal 3DGS worker URL and token in .env.local"
      : "Configure an Akash or Modal GLB worker URL and token in .env.local";

  const handleSelectFormat = (format: ReconstructionFormat) => {
    userTouchedRef.current = true;
    dispatch({ type: "SET_RECONSTRUCTION_FORMAT", payload: format });
    const nextRemote = format === "splat" ? workers.splatProvider : workers.glbProvider;
    if (!nextRemote && state.reconstructionBackend === "remote") {
      dispatch({ type: "SET_RECONSTRUCTION_BACKEND", payload: "mock" });
    }
  };

  const handleSelect = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    void ingestVideoFile(file).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : "Unexpected error during video scan.";
      console.error("[Atlas] Video ingestion crashed:", message);
    });
  };

  return (
    <div className="flex items-center gap-1.5">
      <input
        ref={inputRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime"
        className="hidden"
        onChange={handleSelect}
      />

      <div
        className="inline-flex rounded-md border bg-muted p-0.5 text-[10px] font-medium"
        role="group"
        aria-label="3D reconstruction format"
      >
        {(
          [
            { id: "splat", label: "3DGS Splat" },
            { id: "glb", label: "GLB Mesh" },
          ] as const
        ).map((opt) => (
          <button
            key={opt.id}
            type="button"
            aria-pressed={activeFormat === opt.id}
            disabled={isProcessing}
            onClick={() => {
              handleSelectFormat(opt.id);
            }}
            className={`rounded px-2 py-1 transition-colors ${
              activeFormat === opt.id
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <div
        className="inline-flex rounded-md border bg-muted p-0.5 text-[10px] font-medium"
        role="group"
        aria-label="3D video backend"
      >
        {(["mock", "remote"] as const).map((backend) => (
          <button
            key={backend}
            type="button"
            aria-pressed={state.reconstructionBackend === backend}
            disabled={isProcessing || (backend === "remote" && !activeRemoteProvider)}
            title={backend === "remote" && !activeRemoteProvider ? remoteHint : undefined}
            onClick={() => {
              userTouchedRef.current = true;
              dispatch({ type: "SET_RECONSTRUCTION_BACKEND", payload: backend });
            }}
            className={`rounded px-2 py-1 transition-colors disabled:opacity-50 ${
              state.reconstructionBackend === backend
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {backend === "mock" ? "Mock ($0)" : remoteLabel}
          </button>
        ))}
      </div>

      <Button
        variant="outline"
        className="text-xs"
        disabled={isProcessing}
        onClick={() => inputRef.current?.click()}
      >
        {isProcessing
          ? "Scanning…"
          : activeFormat === "splat"
            ? "Scan Video (Splat)"
            : "Scan Video (GLB)"}
      </Button>
      {inlineError && state.ingestionError ? (
        <p className="text-xs text-danger">{state.ingestionError}</p>
      ) : null}
    </div>
  );
}
