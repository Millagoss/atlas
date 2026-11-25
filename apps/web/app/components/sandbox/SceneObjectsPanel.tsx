import type { SceneObjectCategory } from "@atlas/shared";
import { useAtlasServices } from "../../stores/atlas";
import { useSandbox, type ObjectGroupingMode } from "../../stores/sandbox";

export function SceneObjectsPanel() {
  const services = useAtlasServices();
  const { state, dispatch } = useSandbox();
  const {
    sceneObjectsAsset,
    sceneAnalysisAsset,
    depthAsset,
    currentAsset,
    isProcessing,
    ingestionError,
    selectedObjectId,
    activeCategoryFilter,
    objectGroupingMode,
  } = state;

  const handleGroupingModeChange = async (mode: ObjectGroupingMode) => {
    if (mode === objectGroupingMode) return;
    dispatch({ type: "SET_OBJECT_GROUPING_MODE", payload: mode });

    if (sceneAnalysisAsset && depthAsset && currentAsset?.type === "image") {
      const assembler =
        mode === "grouped" ? services.groupedSceneObjectAssembler : services.sceneObjectAssembler;
      const nextObjects = await assembler.assemble(sceneAnalysisAsset);
      const nextScene = await services.sceneBuilder.build(currentAsset, depthAsset, nextObjects);
      dispatch({ type: "SELECT_OBJECT", payload: null });
      dispatch({ type: "SET_CATEGORY_FILTER", payload: "all" });
      dispatch({ type: "SET_SCENE_OBJECTS_ASSET", payload: nextObjects });
      dispatch({ type: "SET_SPATIAL_SCENE", payload: nextScene });
    }
  };

  const status = (() => {
    if (isProcessing) return "running";
    if (ingestionError) return "failed";
    if (sceneObjectsAsset) return "completed";
    return "idle";
  })();

  const objects = sceneObjectsAsset?.objects ?? [];
  const categoryCounts = new Map<SceneObjectCategory, number>();
  for (const obj of objects) {
    categoryCounts.set(obj.category, (categoryCounts.get(obj.category) ?? 0) + 1);
  }
  const categoryCount = categoryCounts.size;
  const filteredObjects =
    activeCategoryFilter === "all"
      ? objects
      : objects.filter((obj) => obj.category === activeCategoryFilter);

  const categoryBreakdown =
    categoryCounts.size > 0
      ? Array.from(categoryCounts.entries())
          .map(([category, count]) => `${category} (${String(count)})`)
          .join(", ")
      : "—";

  const largest = objects.reduce<(typeof objects)[number] | null>((best, obj) => {
    if (!best || obj.coverage > best.coverage) return obj;
    return best;
  }, null);

  const meanConfidence =
    objects.length > 0
      ? (objects.reduce((sum, o) => sum + o.confidence, 0) / objects.length).toFixed(2)
      : "—";

  const selectedObject = objects.find((o) => o.id === selectedObjectId) ?? null;

  return (
    <div className="rounded-lg border bg-card p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">Scene Objects</h2>
        <div
          className="inline-flex rounded-md border bg-muted p-0.5 text-[10px] font-medium"
          role="group"
          aria-label="Object grouping mode"
        >
          {(["individual", "grouped"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              disabled={isProcessing}
              onClick={() => {
                void handleGroupingModeChange(mode);
              }}
              className={`rounded px-2 py-0.5 capitalize transition-colors ${
                objectGroupingMode === mode
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {mode}
            </button>
          ))}
        </div>
      </div>
      <div className="flex min-h-[200px] flex-col gap-3 rounded-md border border-dashed bg-muted/50 p-4">
        {sceneObjectsAsset ? (
          <>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="text-muted-foreground">Status</div>
              <div className="font-mono text-foreground">{status}</div>
              <div className="text-muted-foreground">Processing Time</div>
              <div className="font-mono text-foreground">
                {`${String(sceneObjectsAsset.processingTime)}ms`}
              </div>
              <div className="text-muted-foreground">Object Count</div>
              <div className="font-mono text-foreground">
                {String(sceneObjectsAsset.objectCount)}
              </div>
              <div className="text-muted-foreground">Category Count</div>
              <div className="font-mono text-foreground">{String(categoryCount)}</div>
              <div className="text-muted-foreground">Category Breakdown</div>
              <div className="font-mono text-foreground">{categoryBreakdown}</div>
              <div className="text-muted-foreground">Largest Object</div>
              <div className="font-mono text-foreground">
                {largest
                  ? `${largest.label} (${largest.category}, ${(largest.coverage * 100).toFixed(1)}%)`
                  : "—"}
              </div>
              <div className="text-muted-foreground">Mean Confidence</div>
              <div className="font-mono text-foreground">{meanConfidence}</div>
            </div>

            {objects.length > 0 ? (
              <div className="mt-1 space-y-2 border-t pt-2">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Interactive Objects</span>
                  <span>
                    {filteredObjects.length === objects.length
                      ? `${String(objects.length)} detected`
                      : `${String(filteredObjects.length)} of ${String(objects.length)} shown`}
                  </span>
                </div>
                {categoryCounts.size > 1 ? (
                  <div className="flex flex-wrap gap-1" role="group" aria-label="Category filter">
                    <button
                      type="button"
                      onClick={() => {
                        dispatch({ type: "SET_CATEGORY_FILTER", payload: "all" });
                      }}
                      className={`rounded px-2 py-0.5 text-[10px] font-medium transition-colors ${
                        activeCategoryFilter === "all"
                          ? "bg-foreground text-background"
                          : "bg-muted text-muted-foreground hover:bg-muted/80"
                      }`}
                    >
                      {`All (${String(objects.length)})`}
                    </button>
                    {Array.from(categoryCounts.entries()).map(([category, count]) => {
                      const isActive = activeCategoryFilter === category;
                      return (
                        <button
                          key={category}
                          type="button"
                          onClick={() => {
                            dispatch({
                              type: "SET_CATEGORY_FILTER",
                              payload: isActive ? "all" : category,
                            });
                          }}
                          className={`rounded px-2 py-0.5 text-[10px] font-medium capitalize transition-colors ${
                            isActive
                              ? "bg-foreground text-background"
                              : "bg-muted text-muted-foreground hover:bg-muted/80"
                          }`}
                        >
                          {`${category} (${String(count)})`}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
                <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto">
                  {filteredObjects.map((obj) => {
                    const isSelected = obj.id === selectedObjectId;
                    return (
                      <button
                        key={obj.id}
                        type="button"
                        onClick={() => {
                          dispatch({
                            type: "SELECT_OBJECT",
                            payload: isSelected ? null : obj.id,
                          });
                        }}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                          isSelected
                            ? "bg-primary text-primary-foreground ring-2 ring-primary/40 shadow-sm"
                            : "bg-secondary text-secondary-foreground hover:bg-secondary/80 border border-border"
                        }`}
                      >
                        <span>{obj.label}</span>
                        <span className="opacity-70 text-[10px]">({obj.category})</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {selectedObject ? (
              <div className="mt-1 rounded-md border border-primary/30 bg-primary/5 p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between border-b pb-1.5">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-foreground text-sm">
                      {selectedObject.label}
                    </span>
                    <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wide text-secondary-foreground">
                      {selectedObject.category}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        dispatch({ type: "FOCUS_OBJECT", payload: selectedObject.id });
                      }}
                      className="rounded bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/25 transition-colors"
                    >
                      Focus Camera
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        dispatch({ type: "SELECT_OBJECT", payload: null });
                      }}
                      className="text-[11px] text-muted-foreground hover:text-foreground font-medium underline"
                    >
                      Deselect
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-x-2 gap-y-1">
                  <span className="text-muted-foreground">Object ID</span>
                  <span className="font-mono text-foreground truncate" title={selectedObject.id}>
                    {selectedObject.id}
                  </span>

                  <span className="text-muted-foreground">Confidence</span>
                  <span className="font-mono text-foreground">
                    {`${(selectedObject.confidence * 100).toFixed(0)}%`}
                  </span>

                  <span className="text-muted-foreground">Area Coverage</span>
                  <span className="font-mono text-foreground">
                    {`${(selectedObject.coverage * 100).toFixed(2)}%`}
                  </span>

                  <span className="text-muted-foreground">Bounds [x, y, w, h]</span>
                  <span className="font-mono text-foreground">
                    {`[${selectedObject.bounds.x.toFixed(2)}, ${selectedObject.bounds.y.toFixed(2)}, ${selectedObject.bounds.width.toFixed(2)}, ${selectedObject.bounds.height.toFixed(2)}]`}
                  </span>

                  <span className="text-muted-foreground">Centroid (x, y)</span>
                  <span className="font-mono text-foreground">
                    {`(${selectedObject.centroid.x.toFixed(2)}, ${selectedObject.centroid.y.toFixed(2)})`}
                  </span>

                  <span className="text-muted-foreground">Depth Range [min..max]</span>
                  <span className="font-mono text-foreground">
                    {`[${selectedObject.depth.min.toFixed(3)} .. ${selectedObject.depth.max.toFixed(3)}]`}
                  </span>

                  <span className="text-muted-foreground">Mean Depth</span>
                  <span className="font-mono text-foreground">
                    {selectedObject.depth.mean.toFixed(3)}
                  </span>

                  <span className="text-muted-foreground">Semantic Regions</span>
                  <span
                    className="font-mono text-foreground truncate"
                    title={selectedObject.regionIds.join(", ")}
                  >
                    {selectedObject.regionIds.length > 0
                      ? `${String(selectedObject.regionIds.length)} regions`
                      : "none"}
                  </span>
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="text-muted-foreground">Status</div>
              <div className="font-mono text-foreground">{status}</div>
            </div>
            <p className="text-sm text-muted-foreground">
              Upload an image to run scene object assembly
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
