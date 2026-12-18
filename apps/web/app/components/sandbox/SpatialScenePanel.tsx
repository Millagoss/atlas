import { useSandbox } from "../../stores/sandbox";
import { downloadSpatialSceneJson } from "../../utils/export";
import { MembershipDownload, videoSections } from "./Replay";

function displayValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return "—";
}

export function SpatialScenePanel() {
  const { state } = useSandbox();
  const { spatialScene, sceneObjectsAsset } = state;

  const handleExportJson = () => {
    if (!spatialScene) return;
    downloadSpatialSceneJson(spatialScene, sceneObjectsAsset);
  };

  return (
    <div className="rounded-lg border bg-card p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">SpatialScene</h2>
        {spatialScene ? (
          <button
            type="button"
            onClick={handleExportJson}
            className="rounded border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-accent hover:text-accent-foreground"
            title="Export SpatialScene and SceneObjects as JSON"
          >
            Export JSON
          </button>
        ) : null}
      </div>
      <div className="flex min-h-[200px] flex-col items-center justify-center rounded-md border border-dashed bg-muted/50 p-4">
        {spatialScene ? (
          <div className="w-full space-y-1">
            <div className="flex justify-between gap-3 text-xs">
              <span className="text-muted-foreground">Type</span>
              <span className="font-mono text-foreground">{spatialScene.type}</span>
            </div>
            <div className="flex justify-between gap-3 text-xs">
              <span className="text-muted-foreground">Dimensions</span>
              <span className="font-mono text-foreground">
                {spatialScene.dimensions.width}x{spatialScene.dimensions.height}
              </span>
            </div>
            <div className="flex justify-between gap-3 text-xs">
              <span className="text-muted-foreground">Nodes</span>
              <span className="font-mono text-foreground">
                {displayValue(spatialScene.metadata["nodeCount"])}
              </span>
            </div>
            {spatialScene.videoObjects && state.meshAsset ? (
              <div className="space-y-1 text-xs">
                <p>Local CPU replay · {spatialScene.videoObjects.frames.length} analyzed views</p>
                <p>
                  {videoSections(spatialScene.videoObjects.objects)
                    .map(({ name, items }) => String(items.length) + " " + name.toLowerCase())
                    .join(" · ") || "No regions"}{" "}
                  · {state.meshAsset.vertexCount.toLocaleString()} points
                </p>
                <p>
                  {(
                    100 *
                    (1 -
                      spatialScene.videoObjects.objects.reduce(
                        (sum, obj) => sum + obj.memberCount,
                        0,
                      ) /
                        state.meshAsset.vertexCount)
                  ).toFixed(1)}
                  % unassigned
                </p>
                <p>Object assembly · {spatialScene.videoObjects.processingTime} ms</p>
                <MembershipDownload />
              </div>
            ) : (
              <>
                <div className="flex justify-between gap-3 text-xs">
                  <span className="text-muted-foreground">Source Image</span>
                  <span className="font-mono truncate max-w-32 text-foreground">
                    {displayValue(spatialScene.metadata["sourceImageId"])}
                  </span>
                </div>
                <div className="flex justify-between gap-3 text-xs">
                  <span className="text-muted-foreground">Source Depth</span>
                  <span className="font-mono truncate max-w-32 text-foreground">
                    {displayValue(spatialScene.metadata["sourceDepthId"])}
                  </span>
                </div>
                <div className="flex justify-between gap-3 text-xs">
                  <span className="text-muted-foreground">Depth Provider</span>
                  <span className="font-mono text-foreground">
                    {displayValue(spatialScene.metadata["depthProvider"])}
                  </span>
                </div>
                <div className="flex justify-between gap-3 text-xs">
                  <span className="text-muted-foreground">Depth Range</span>
                  <span className="font-mono text-foreground">
                    {displayValue(spatialScene.metadata["depthMinDepth"])}–
                    {displayValue(spatialScene.metadata["depthMaxDepth"])}
                  </span>
                </div>
                <div className="flex justify-between gap-3 text-xs">
                  <span className="text-muted-foreground">Processing Time</span>
                  <span className="font-mono text-foreground">
                    {displayValue(spatialScene.metadata["processingTimeMs"])}ms
                  </span>
                </div>
              </>
            )}
            <div className="flex justify-between gap-3 text-xs">
              <span className="text-muted-foreground">Scene Root</span>
              <span className="font-mono text-foreground">{spatialScene.root.name}</span>
            </div>
            {Boolean(spatialScene.metadata["hasSemanticSceneGraph"]) && (
              <>
                <div className="flex justify-between gap-3 text-xs">
                  <span className="text-muted-foreground">Semantic Objects</span>
                  <span className="font-mono text-foreground">
                    {displayValue(spatialScene.metadata["semanticObjectCount"])}
                  </span>
                </div>
                <div className="flex justify-between gap-3 text-xs">
                  <span className="text-muted-foreground">Semantic Categories</span>
                  <span className="font-mono text-foreground">
                    {displayValue(spatialScene.metadata["semanticCategoryCount"])}
                  </span>
                </div>
              </>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No scene generated yet</p>
        )}
      </div>
    </div>
  );
}
