import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Button } from "@atlas/ui";

import { getWorkerStatus, type RemoteWorkerProvider } from "../../server/reconstruct";
import { useIngestion } from "../../stores/useIngestion";
import { useSandbox } from "../../stores/sandbox";

const PROVIDER_LABELS: Record<RemoteWorkerProvider, string> = {
  akash: "Akash GPU",
  modal: "Modal GPU",
};

export function VideoUploader() {
  const { ingestVideoFile, isProcessing } = useIngestion();
  const { state, dispatch } = useSandbox();
  const inputRef = useRef<HTMLInputElement>(null);
  const [remoteProvider, setRemoteProvider] = useState<RemoteWorkerProvider | null>(null);

  useEffect(() => {
    let active = true;
    void getWorkerStatus()
      .then((res) => {
        if (active) setRemoteProvider(res.provider);
      })
      .catch(() => {
        // Leave default mock mode if server worker probe fails (e.g. unit tests).
      });
    return () => {
      active = false;
    };
  }, []);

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
        aria-label="3D video backend"
      >
        {(["mock", "remote"] as const).map((backend) => (
          <button
            key={backend}
            type="button"
            aria-pressed={state.reconstructionBackend === backend}
            disabled={isProcessing || (backend === "remote" && !remoteProvider)}
            title={
              backend === "remote" && !remoteProvider
                ? "Configure an Akash or Modal worker URL and token in .env"
                : undefined
            }
            onClick={() => {
              dispatch({ type: "SET_RECONSTRUCTION_BACKEND", payload: backend });
            }}
            className={`rounded px-2 py-1 transition-colors ${
              state.reconstructionBackend === backend
                ? "bg-background text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {backend === "mock"
              ? "Mock ($0)"
              : remoteProvider
                ? PROVIDER_LABELS[remoteProvider]
                : "Cloud GPU"}
          </button>
        ))}
      </div>

      <Button
        variant="outline"
        className="text-xs"
        disabled={isProcessing}
        onClick={() => inputRef.current?.click()}
      >
        {isProcessing ? "Scanning…" : "Scan Video (GLB)"}
      </Button>
    </div>
  );
}
