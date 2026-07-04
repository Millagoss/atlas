import { useSandbox } from "../../stores/sandbox";

/** Coerce an unknown metadata value to a display string safely. */
function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return "—";
}

export function SemanticAnalysisPanel() {
  const { state } = useSandbox();
  const { semanticAsset } = state;

  const provider = displayValue(semanticAsset?.metadata["provider"] ?? semanticAsset?.model);
  const processingTime = semanticAsset?.processingTime;
  const classes = semanticAsset?.classes ?? [];
  const confidence = semanticAsset?.confidence;
  const regionCount = semanticAsset?.masks.regionCount;

  return (
    <div className="rounded-lg border bg-card p-4">
      <h2 className="mb-3 text-sm font-semibold text-foreground">Semantic Analysis</h2>
      <div className="flex min-h-[200px] flex-col gap-3 rounded-md border border-dashed bg-muted/50 p-4">
        {semanticAsset ? (
          <>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="text-muted-foreground">Provider</div>
              <div className="font-mono text-foreground">{provider}</div>
              <div className="text-muted-foreground">Processing Time</div>
              <div className="font-mono text-foreground">
                {processingTime === undefined ? "—" : `${String(processingTime)}ms`}
              </div>
              <div className="text-muted-foreground">Confidence</div>
              <div className="font-mono text-foreground">
                {confidence === undefined ? "—" : confidence.toFixed(3)}
              </div>
              <div className="text-muted-foreground">Number of Regions</div>
              <div className="font-mono text-foreground">
                {regionCount === undefined ? "—" : String(regionCount)}
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">Detected Classes</div>
              <div className="flex flex-wrap gap-1">
                {classes.map((label, index) => (
                  <span
                    key={label}
                    className="rounded border bg-background px-1.5 py-0.5 font-mono text-[10px] text-foreground"
                  >
                    {index} · {label}
                  </span>
                ))}
              </div>
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            Upload an image to run semantic segmentation
          </p>
        )}
      </div>
    </div>
  );
}
