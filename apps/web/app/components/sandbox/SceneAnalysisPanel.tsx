import { useSandbox } from "../../stores/sandbox";

export function SceneAnalysisPanel() {
  const { state } = useSandbox();
  const { sceneAnalysisAsset, isProcessing, ingestionError } = state;

  const status = (() => {
    if (isProcessing) return "running";
    if (ingestionError) return "failed";
    if (sceneAnalysisAsset) return "completed";
    return "idle";
  })();

  const regions = sceneAnalysisAsset?.regions ?? [];
  const classCount = new Set(regions.map((r) => r.classIndex)).size;
  const largest = regions.reduce<(typeof regions)[number] | null>((best, region) => {
    if (!best || region.coverage > best.coverage) return region;
    return best;
  }, null);

  let depthMin = Number.POSITIVE_INFINITY;
  let depthMax = Number.NEGATIVE_INFINITY;
  for (const region of regions) {
    if (region.depth.min < depthMin) depthMin = region.depth.min;
    if (region.depth.max > depthMax) depthMax = region.depth.max;
  }
  const hasDepth = regions.length > 0 && Number.isFinite(depthMin) && Number.isFinite(depthMax);

  return (
    <div className="rounded-lg border bg-card p-4">
      <h2 className="mb-3 text-sm font-semibold text-foreground">Scene Analysis</h2>
      <div className="flex min-h-[200px] flex-col gap-3 rounded-md border border-dashed bg-muted/50 p-4">
        {sceneAnalysisAsset ? (
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="text-muted-foreground">Status</div>
            <div className="font-mono text-foreground">{status}</div>
            <div className="text-muted-foreground">Processing Time</div>
            <div className="font-mono text-foreground">
              {`${String(sceneAnalysisAsset.processingTime)}ms`}
            </div>
            <div className="text-muted-foreground">Connected Regions</div>
            <div className="font-mono text-foreground">
              {String(sceneAnalysisAsset.regionCount)}
            </div>
            <div className="text-muted-foreground">Detected Classes</div>
            <div className="font-mono text-foreground">{String(classCount)}</div>
            <div className="text-muted-foreground">Largest Region</div>
            <div className="font-mono text-foreground">
              {largest ? `${largest.label} (${(largest.coverage * 100).toFixed(1)}%)` : "—"}
            </div>
            <div className="text-muted-foreground">Depth Range</div>
            <div className="font-mono text-foreground">
              {hasDepth ? `${depthMin.toFixed(3)} – ${depthMax.toFixed(3)}` : "—"}
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="text-muted-foreground">Status</div>
              <div className="font-mono text-foreground">{status}</div>
            </div>
            <p className="text-sm text-muted-foreground">
              Upload an image to run connected-region scene analysis
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
