import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import type { SceneObjectCategory } from "@atlas/shared";
import { renderSemanticOverlayRgba } from "@atlas/ai-engine";
import { useSandbox } from "../../stores/sandbox";
import { useObjectGrouping } from "../../stores/useObjectGrouping";
import { downloadSpatialSceneJson } from "../../utils/export";
import { ImageUploader } from "../sandbox/ImageUploader";
import { VideoUploader } from "../sandbox/VideoUploader";
import { ViewerHost } from "../sandbox/ViewerHost";
import {
  ReplayImporter,
  VideoEvidence,
  MembershipDownload,
  videoSections,
} from "../sandbox/Replay";

export function StudioLayout() {
  const { state, dispatch } = useSandbox();
  const { objectGroupingMode, setGroupingMode } = useObjectGrouping();
  const [searchQuery, setSearchQuery] = useState("");
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);

  const {
    originalImage,
    depthMap,
    semanticAsset,
    sceneObjectsAsset,
    meshAsset,
    spatialScene,
    selectedObjectId,
    activeCategoryFilter,
    pipelineStatus,
    pipelineStages,
    ingestionError,
    cameraState,
    viewerDiagnostics,
    isProcessing,
  } = state;

  useEffect(() => {
    const canvas = overlayCanvasRef.current;
    if (!canvas || !semanticAsset) return;
    const { width, height, rgba } = renderSemanticOverlayRgba(semanticAsset);
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.putImageData(new ImageData(rgba, width, height), 0, 0);
  }, [semanticAsset]);

  const video = spatialScene?.videoObjects;
  // Keep the sparse point palette in file order even when search results change.
  const colors = useMemo(
    () =>
      new Map(
        video?.objects.map((obj, index) => [
          obj.id,
          `hsl(${String(360 * ((0.48 + index * 0.618) % 1))} 90% 56%)`,
        ]),
      ),
    [video],
  );
  const objects = video?.objects ?? sceneObjectsAsset?.objects ?? [];
  useEffect(() => {
    setSearchQuery("");
  }, [spatialScene?.id]);
  const categoryCounts = new Map<SceneObjectCategory, number>();
  for (const obj of objects) {
    categoryCounts.set(obj.category, (categoryCounts.get(obj.category) ?? 0) + 1);
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const matches = (obj: { label: string; category: SceneObjectCategory }) => {
    if (activeCategoryFilter !== "all" && obj.category !== activeCategoryFilter) return false;
    if (
      normalizedQuery &&
      !obj.label.toLowerCase().includes(normalizedQuery) &&
      !obj.category.toLowerCase().includes(normalizedQuery)
    ) {
      return false;
    }
    return true;
  };
  const sections = video
    ? videoSections(video.objects.filter(matches))
    : [{ name: "", items: (sceneObjectsAsset?.objects ?? []).filter(matches) }];
  const selectedObject = objects.find((o) => o.id === selectedObjectId) ?? null;
  const completedStages = pipelineStages.filter((s) => s.status === "completed").length;

  return (
    <div className="flex h-screen flex-col bg-background text-foreground overflow-hidden">
      {/* Studio Top Bar */}
      <header className="flex flex-wrap gap-2 items-center justify-between border-b bg-card px-4 py-2.5 shrink-0">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-primary" />
            <h1 className="text-sm font-bold tracking-tight">Atlas Studio</h1>
            <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
              Spatial IDE
            </span>
          </div>

          <nav className="flex items-center rounded-md border bg-muted p-0.5 text-xs">
            <span className="rounded bg-background px-2.5 py-0.5 font-medium text-foreground shadow-sm">
              Studio
            </span>
            <Link
              to="/sandbox"
              className="rounded px-2.5 py-0.5 text-muted-foreground hover:text-foreground transition-colors"
            >
              Sandbox
            </Link>
          </nav>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {pipelineStatus !== "idle" ? (
            <div className="rounded-md border bg-muted/60 px-2.5 py-1 text-[11px] font-mono text-muted-foreground">
              {isProcessing
                ? `Processing (${String(completedStages)}/${String(pipelineStages.length)})…`
                : video
                  ? `Local replay · ${String(video.frames.length)} views`
                  : meshAsset
                    ? meshAsset.format === "splat"
                      ? `${pipelineStatus} · ${meshAsset.model} · ${meshAsset.vertexCount.toLocaleString()} splats`
                      : `${pipelineStatus} · ${meshAsset.model} · ${meshAsset.triangleCount.toLocaleString()} tris`
                    : `${pipelineStatus} · ${String(objects.length)} objects`}
            </div>
          ) : null}

          {spatialScene ? (
            <button
              type="button"
              onClick={() => {
                downloadSpatialSceneJson(spatialScene, sceneObjectsAsset);
              }}
              className="rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium hover:bg-accent hover:text-accent-foreground"
            >
              Export JSON
            </button>
          ) : null}

          <ImageUploader inlineError={false} />
          <ReplayImporter />
          <VideoUploader inlineError={false} />
        </div>
      </header>

      {ingestionError ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 border-b border-danger/30 bg-danger/10 px-4 py-2 text-xs text-danger shrink-0"
        >
          <span className="font-medium truncate">{ingestionError}</span>
          <button
            type="button"
            onClick={() => {
              dispatch({ type: "SET_INGESTION_ERROR", payload: null });
            }}
            className="rounded border border-danger/40 px-2 py-0.5 text-[11px] hover:bg-danger/10 shrink-0"
          >
            Dismiss
          </button>
        </div>
      ) : null}

      {/* Main 3-Pane Studio Workspace */}
      <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-[290px_1fr_320px] gap-3 p-3 overflow-hidden">
        {/* Left: Scene Outliner & Reference Layers */}
        <aside className="flex min-h-0 flex-col gap-3 rounded-lg border bg-card p-3 overflow-hidden">
          <div className="flex items-center justify-between gap-2 shrink-0">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Scene Outliner
            </h2>
            {meshAsset ? null : (
              <div
                className="inline-flex rounded-md border bg-muted p-0.5 text-[10px] font-medium"
                role="group"
                aria-label="Studio grouping mode"
              >
                {(["individual", "grouped"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    disabled={isProcessing}
                    onClick={() => {
                      void setGroupingMode(mode);
                    }}
                    className={`rounded px-1.5 py-0.5 capitalize transition-colors ${
                      objectGroupingMode === mode
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            )}
          </div>

          <input
            type="search"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
            }}
            placeholder="Filter objects by label or category…"
            className="w-full rounded-md border bg-background px-2.5 py-1 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary shrink-0"
          />

          {categoryCounts.size > 1 ? (
            <div
              className="flex flex-wrap gap-1 shrink-0"
              role="group"
              aria-label="Category filter"
            >
              <button
                type="button"
                onClick={() => {
                  dispatch({ type: "SET_CATEGORY_FILTER", payload: "all" });
                }}
                className={`rounded px-2 py-0.5 text-[10px] font-medium ${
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
                    className={`rounded px-2 py-0.5 text-[10px] font-medium capitalize ${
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

          <div className="flex-1 min-h-0 overflow-y-auto space-y-1 pr-1">
            {sections.some((section) => section.items.length > 0) ? (
              sections.map((section) => (
                <div className="space-y-1" key={section.name}>
                  {section.name ? (
                    <h3 className="text-xs font-semibold py-1">
                      {section.name} ({section.items.length})
                    </h3>
                  ) : null}
                  {section.items.map((obj) => {
                    const isSelected = obj.id === selectedObjectId;
                    return (
                      <div
                        key={obj.id}
                        className={`flex items-center justify-between rounded-md border px-2.5 py-1.5 text-xs transition-colors ${
                          isSelected
                            ? "border-primary bg-primary/10 text-foreground"
                            : "border-transparent bg-muted/40 hover:bg-muted text-foreground"
                        }`}
                      >
                        <button
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => {
                            dispatch({
                              type: "SELECT_OBJECT",
                              payload: isSelected ? null : obj.id,
                            });
                          }}
                          className="flex flex-1 flex-col items-start text-left min-w-0"
                        >
                          <span className="font-medium truncate w-full">
                            {video ? (
                              <span
                                aria-hidden="true"
                                className="mr-1.5 inline-block size-2 rounded-full ring-1 ring-black/15"
                                style={{ backgroundColor: colors.get(obj.id) }}
                              />
                            ) : null}
                            {obj.label}
                          </span>
                          <span className="text-[10px] text-muted-foreground font-mono">
                            {"memberCount" in obj
                              ? `${String(obj.memberCount)} points · ${String(obj.frames.length)} views`
                              : `${obj.category} · ${(obj.coverage * 100).toFixed(1)}%`}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            dispatch({ type: "FOCUS_OBJECT", payload: obj.id });
                          }}
                          className="ml-2 shrink-0 rounded bg-background/80 px-1.5 py-0.5 text-[10px] font-medium text-primary border hover:bg-primary hover:text-primary-foreground transition-colors"
                          title="Focus camera on this object"
                        >
                          Focus
                        </button>
                      </div>
                    );
                  })}
                </div>
              ))
            ) : video ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                {objects.length === 0 ? "No objects had enough supporting views." : "No matches"}
              </p>
            ) : meshAsset ? (
              <div className="rounded-md border bg-muted/40 p-3 text-xs space-y-2">
                <div className="font-semibold text-foreground">
                  {meshAsset.format === "splat"
                    ? "3D Gaussian Splat Reconstruction"
                    : "3D Mesh Reconstruction"}
                </div>
                <div className="grid grid-cols-2 gap-x-2 gap-y-1">
                  <span className="text-muted-foreground">Model</span>
                  <span className="font-mono text-foreground">{meshAsset.model}</span>
                  <span className="text-muted-foreground">
                    {meshAsset.format === "splat" ? "Splats" : "Vertices"}
                  </span>
                  <span className="font-mono text-foreground">
                    {meshAsset.vertexCount.toLocaleString()}
                  </span>
                  {meshAsset.format === "glb" ? (
                    <>
                      <span className="text-muted-foreground">Triangles</span>
                      <span className="font-mono text-foreground">
                        {meshAsset.triangleCount.toLocaleString()}
                      </span>
                    </>
                  ) : null}
                  <span className="text-muted-foreground">Time</span>
                  <span className="font-mono text-foreground">
                    {`${String(meshAsset.processingTime)}ms`}
                  </span>
                </div>
                {meshAsset.model === "mock-room-glb" || meshAsset.model === "mock-room-splat" ? (
                  <p className="text-[11px] text-muted-foreground">
                    Mock preview active — switch the header toggle to a cloud GPU for real video
                    reconstruction.
                  </p>
                ) : null}
              </div>
            ) : (
              <p className="py-6 text-center text-xs text-muted-foreground">
                {objects.length === 0
                  ? "Upload an image or scan a room video to populate the scene"
                  : "No matches"}
              </p>
            )}
          </div>

          {video ? (
            <div className="space-y-2 border-t pt-2">
              {video.algorithm === "room-v2" ? (
                <p className="text-[11px] text-muted-foreground">
                  Experimental labels · One item may span several regions.
                </p>
              ) : null}
              <MembershipDownload />
            </div>
          ) : null}
          {/* Reference Layers Strip */}
          {originalImage || depthMap || semanticAsset ? (
            <div className="border-t pt-2.5 space-y-1.5 shrink-0">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Source & AI Maps
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <div className="rounded border bg-muted/40 p-1 text-center">
                  {originalImage ? (
                    <img
                      src={originalImage}
                      alt="Original"
                      className="h-12 w-full rounded object-cover"
                    />
                  ) : (
                    <div className="h-12 flex items-center justify-center text-[10px] text-muted-foreground">
                      —
                    </div>
                  )}
                  <span className="mt-0.5 block text-[9px] text-muted-foreground">RGB</span>
                </div>
                <div className="rounded border bg-muted/40 p-1 text-center">
                  {depthMap ? (
                    <img src={depthMap} alt="Depth" className="h-12 w-full rounded object-cover" />
                  ) : (
                    <div className="h-12 flex items-center justify-center text-[10px] text-muted-foreground">
                      —
                    </div>
                  )}
                  <span className="mt-0.5 block text-[9px] text-muted-foreground">Depth</span>
                </div>
                <div className="rounded border bg-muted/40 p-1 text-center">
                  {semanticAsset ? (
                    <canvas
                      ref={overlayCanvasRef}
                      className="h-12 w-full rounded object-cover"
                      aria-label="Semantic map preview"
                    />
                  ) : (
                    <div className="h-12 flex items-center justify-center text-[10px] text-muted-foreground">
                      —
                    </div>
                  )}
                  <span className="mt-0.5 block text-[9px] text-muted-foreground">Semantics</span>
                </div>
              </div>
            </div>
          ) : null}
        </aside>

        {/* Center: Full-Height 3D Viewport */}
        <main className="min-h-0 flex flex-col">
          <ViewerHost spatialScene={spatialScene} textureUrl={originalImage} fullHeight />
        </main>

        {/* Right: Spatial Inspector & Scene Telemetry */}
        <aside className="flex min-h-0 flex-col gap-3 rounded-lg border bg-card p-3 overflow-y-auto">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Spatial Inspector
          </h2>

          {selectedObject ? (
            <div className="rounded-md border border-primary/30 bg-primary/5 p-3 space-y-3 text-xs">
              <div className="flex items-center justify-between border-b pb-2">
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-foreground truncate">
                    {selectedObject.label}
                  </div>
                  <div className="font-mono text-[10px] uppercase text-muted-foreground">
                    {selectedObject.category}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      dispatch({ type: "FOCUS_OBJECT", payload: selectedObject.id });
                    }}
                    className="rounded bg-primary px-2 py-1 text-[11px] font-medium text-primary-foreground hover:bg-primary/90"
                  >
                    Focus
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      dispatch({ type: "SELECT_OBJECT", payload: null });
                    }}
                    className="rounded border px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground"
                  >
                    Clear
                  </button>
                </div>
              </div>

              {"memberCount" in selectedObject ? (
                <VideoEvidence object={selectedObject} />
              ) : (
                <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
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

                  <span className="text-muted-foreground">Centroid</span>
                  <span className="font-mono text-foreground">
                    {`(${selectedObject.centroid.x.toFixed(2)}, ${selectedObject.centroid.y.toFixed(2)})`}
                  </span>

                  <span className="text-muted-foreground">Depth Range</span>
                  <span className="font-mono text-foreground">
                    {`[${selectedObject.depth.min.toFixed(3)} .. ${selectedObject.depth.max.toFixed(3)}]`}
                  </span>

                  <span className="text-muted-foreground">Mean Depth</span>
                  <span className="font-mono text-foreground">
                    {selectedObject.depth.mean.toFixed(3)}
                  </span>

                  <span className="text-muted-foreground">Regions</span>
                  <span className="font-mono text-foreground">
                    {`${String(selectedObject.regionIds.length)} region(s)`}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-md border border-dashed bg-muted/40 p-3 text-xs text-muted-foreground space-y-1.5">
              <p className="font-medium text-foreground">No object selected</p>
              <p>
                {video
                  ? video.objects.length
                    ? "Select a colored point or choose a region in the Scene Outliner."
                    : "No objects had enough supporting views."
                  : meshAsset
                    ? "Object analysis unavailable · 3D model ready"
                    : "Click an object in the 3D viewport or Scene Outliner to inspect its spatial metrics."}
              </p>
            </div>
          )}

          {/* Scene & Performance Telemetry */}
          <div className="border-t pt-3 space-y-2 text-xs">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Scene & Viewport Telemetry
            </h3>
            <div className="grid grid-cols-2 gap-x-2 gap-y-1">
              <span className="text-muted-foreground">Resolution</span>
              <span className="font-mono text-foreground">
                {spatialScene
                  ? `${String(spatialScene.dimensions.width)}×${String(spatialScene.dimensions.height)}`
                  : "—"}
              </span>

              <span className="text-muted-foreground">
                {meshAsset ? "3D Model" : "Semantics Model"}
              </span>
              <span className="font-mono text-foreground">
                {meshAsset?.model ?? semanticAsset?.model ?? "—"}
              </span>

              {meshAsset ? (
                <>
                  <span className="text-muted-foreground">
                    {video
                      ? "Sparse points"
                      : meshAsset.format === "splat"
                        ? "Splats"
                        : "Triangles"}
                  </span>
                  <span className="font-mono text-foreground">
                    {(meshAsset.format === "splat"
                      ? meshAsset.vertexCount
                      : meshAsset.triangleCount
                    ).toLocaleString()}
                  </span>
                </>
              ) : null}

              <span className="text-muted-foreground">Active Meshes</span>
              <span className="font-mono text-foreground">
                {viewerDiagnostics?.performance
                  ? String(viewerDiagnostics.performance.activeMeshes)
                  : "—"}
              </span>

              <span className="text-muted-foreground">FPS</span>
              <span className="font-mono text-foreground">
                {viewerDiagnostics?.performance
                  ? viewerDiagnostics.performance.fps.toFixed(0)
                  : "—"}
              </span>

              <span className="text-muted-foreground">Camera Distance</span>
              <span className="font-mono text-foreground">
                {cameraState ? cameraState.distance.toFixed(2) : "—"}
              </span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
