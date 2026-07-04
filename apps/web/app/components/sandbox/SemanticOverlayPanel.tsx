import { useEffect, useRef } from "react";
import { renderSemanticOverlayRgba } from "@atlas/ai-engine";
import { useSandbox } from "../../stores/sandbox";

const LEGEND: readonly { label: string; color: string }[] = [
  { label: "building", color: "bg-blue-600" },
  { label: "sky", color: "bg-cyan-400" },
  { label: "ground", color: "bg-amber-700" },
  { label: "vegetation", color: "bg-green-600" },
];

/**
 * Developer-only debug overlay that colors semantic regions.
 *
 * The overlay is for debugging only — it does not modify rendering or the
 * scene. It renders the per-pixel class map of the latest SemanticAsset
 * through the {@link SEMANTIC_OVERLAY_COLORS} palette onto a <canvas>.
 */
export function SemanticOverlayPanel() {
  const { state } = useSandbox();
  const { semanticAsset } = state;
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !semanticAsset) return;

    const { width, height, rgba } = renderSemanticOverlayRgba(semanticAsset);
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const imageData = new ImageData(rgba, width, height);
    ctx.putImageData(imageData, 0, 0);
  }, [semanticAsset]);

  return (
    <div className="rounded-lg border bg-card p-4">
      <h2 className="mb-3 text-sm font-semibold text-foreground">
        Semantic Overlay{" "}
        <span className="ml-1 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-normal text-amber-700">
          debug
        </span>
      </h2>
      <div className="flex min-h-[200px] flex-col gap-3 rounded-md border border-dashed bg-muted/50 p-4">
        {semanticAsset ? (
          <>
            <canvas
              ref={canvasRef}
              role="img"
              aria-label="Semantic overlay"
              className="max-h-64 w-full rounded border object-contain"
            />
            <div className="flex flex-wrap gap-2">
              {LEGEND.map(({ label, color }) => (
                <div key={label} className="flex items-center gap-1">
                  <span className={`h-3 w-3 rounded-sm ${color}`} />
                  <span className="font-mono text-[10px] text-muted-foreground">{label}</span>
                </div>
              ))}
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">No semantic overlay available</p>
        )}
      </div>
    </div>
  );
}
