import { useSandbox } from "../../stores/sandbox";

function displayValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return "—";
}

function formatBounds(min: unknown, max: unknown): string {
  if (typeof min !== "object" || min === null || typeof max !== "object" || max === null) {
    return "—";
  }

  const minRecord = min as Record<string, unknown>;
  const maxRecord = max as Record<string, unknown>;
  const fmt = (record: Record<string, unknown>) =>
    `${displayValue(record["x"])}, ${displayValue(record["y"])}, ${displayValue(record["z"])}`;

  return `${fmt(minRecord)} → ${fmt(maxRecord)}`;
}

export function MeshStatisticsPanel() {
  const { state } = useSandbox();
  const { spatialScene } = state;
  const meta = spatialScene?.metadata;

  const segmentsX = meta?.["meshSegmentsX"];
  const segmentsY = meta?.["meshSegmentsY"];
  const resolution =
    typeof segmentsX === "number" && typeof segmentsY === "number"
      ? `${String(segmentsX)} × ${String(segmentsY)}`
      : "—";

  return (
    <div className="rounded-lg border bg-card p-4">
      <h2 className="mb-3 text-sm font-semibold text-foreground">Mesh Statistics</h2>
      <div className="flex min-h-[200px] flex-col items-center justify-center rounded-md border border-dashed bg-muted/50 p-4">
        {spatialScene ? (
          <div className="w-full space-y-1">
            <div className="flex justify-between gap-3 text-xs">
              <span className="text-muted-foreground">Resolution</span>
              <span className="font-mono text-foreground">{resolution}</span>
            </div>
            <div className="flex justify-between gap-3 text-xs">
              <span className="text-muted-foreground">Vertices</span>
              <span className="font-mono text-foreground">
                {displayValue(meta?.["meshVertexCount"])}
              </span>
            </div>
            <div className="flex justify-between gap-3 text-xs">
              <span className="text-muted-foreground">Triangles</span>
              <span className="font-mono text-foreground">
                {displayValue(meta?.["meshTriangleCount"])}
              </span>
            </div>
            <div className="flex justify-between gap-3 text-xs">
              <span className="text-muted-foreground">Generation Time</span>
              <span className="font-mono text-foreground">
                {displayValue(meta?.["meshGenerationTimeMs"])}ms
              </span>
            </div>
            <div className="flex justify-between gap-3 text-xs">
              <span className="text-muted-foreground">Bounding Box</span>
              <span className="font-mono text-right text-foreground">
                {formatBounds(meta?.["meshBoundsMin"], meta?.["meshBoundsMax"])}
              </span>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No mesh generated yet</p>
        )}
      </div>
    </div>
  );
}
