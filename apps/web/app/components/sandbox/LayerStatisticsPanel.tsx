import { useSandbox } from "../../stores/sandbox";

interface LayerData {
  layerName: string;
  vertexCount: number;
  triangleCount: number;
  depthRange: { min: number; max: number };
  zOffset: number;
}

function formatNumber(value: unknown): string {
  if (typeof value === "number") {
    return value.toLocaleString();
  }
  return "—";
}

function formatRange(range: unknown): string {
  if (typeof range === "object" && range !== null) {
    const r = range as { min?: number; max?: number };
    if (typeof r.min === "number" && typeof r.max === "number") {
      return `${r.min.toFixed(2)}–${r.max.toFixed(2)}`;
    }
  }
  return "—";
}

export function LayerStatisticsPanel() {
  const { state } = useSandbox();
  const { spatialScene } = state;
  const meta = spatialScene?.metadata;

  const isMultiLayer = meta?.["multiLayer"] === true;
  const layerCount = meta?.["layerCount"];
  const totalVertexCount = meta?.["totalVertexCount"];
  const totalTriangleCount = meta?.["totalTriangleCount"];
  const generationTimeMs = meta?.["layerGenerationTimeMs"];
  const layers = meta?.["layers"] as LayerData[] | undefined;

  if (!spatialScene || !isMultiLayer) {
    return (
      <div className="rounded-lg border bg-card p-4">
        <h2 className="mb-3 text-sm font-semibold text-foreground">Layer Statistics</h2>
        <div className="flex min-h-[200px] flex-col items-center justify-center rounded-md border border-dashed bg-muted/50 p-4">
          <p className="text-sm text-muted-foreground">
            {spatialScene ? "Single-layer mode" : "No scene generated yet"}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-lg border bg-card p-4">
      <h2 className="mb-3 text-sm font-semibold text-foreground">Layer Statistics</h2>
      <div className="flex min-h-[200px] flex-col rounded-md border border-dashed bg-muted/50 p-4">
        <div className="mb-3 space-y-1 border-b border-border pb-3">
          <div className="flex justify-between gap-3 text-xs">
            <span className="text-muted-foreground">Layer Count</span>
            <span className="font-mono text-foreground">{formatNumber(layerCount)}</span>
          </div>
          <div className="flex justify-between gap-3 text-xs">
            <span className="text-muted-foreground">Total Vertices</span>
            <span className="font-mono text-foreground">{formatNumber(totalVertexCount)}</span>
          </div>
          <div className="flex justify-between gap-3 text-xs">
            <span className="text-muted-foreground">Total Triangles</span>
            <span className="font-mono text-foreground">{formatNumber(totalTriangleCount)}</span>
          </div>
          <div className="flex justify-between gap-3 text-xs">
            <span className="text-muted-foreground">Generation Time</span>
            <span className="font-mono text-foreground">{formatNumber(generationTimeMs)}ms</span>
          </div>
        </div>

        {Array.isArray(layers) && layers.length > 0 && (
          <div className="space-y-3">
            {layers.map((layer) => (
              <div key={layer.layerName} className="space-y-1">
                <div className="text-xs font-medium capitalize text-foreground">
                  {layer.layerName}
                </div>
                <div className="ml-2 space-y-0.5">
                  <div className="flex justify-between gap-3 text-xs">
                    <span className="text-muted-foreground">Vertices</span>
                    <span className="font-mono text-foreground">
                      {formatNumber(layer.vertexCount)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3 text-xs">
                    <span className="text-muted-foreground">Triangles</span>
                    <span className="font-mono text-foreground">
                      {formatNumber(layer.triangleCount)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3 text-xs">
                    <span className="text-muted-foreground">Depth Range</span>
                    <span className="font-mono text-foreground">
                      {formatRange(layer.depthRange)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-3 text-xs">
                    <span className="text-muted-foreground">Z Offset</span>
                    <span className="font-mono text-foreground">
                      {typeof layer.zOffset === "number" ? layer.zOffset.toFixed(3) : "—"}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
