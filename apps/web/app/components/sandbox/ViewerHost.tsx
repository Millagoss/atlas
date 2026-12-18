import { useEffect, useRef, useState } from "react";
import { SPARSE_REPLAY, type SpatialScene } from "@atlas/shared";
import {
  createViewer,
  type Viewer,
  type ViewMode,
  type CameraPreset,
  type MeasurementResult,
} from "@atlas/viewer-engine";
import { useSandbox } from "../../stores/sandbox";

interface ViewerHostProps {
  spatialScene: SpatialScene | null;
  textureUrl?: string | null;
  fullHeight?: boolean;
}

export function ViewerHost({ spatialScene, textureUrl, fullHeight = false }: ViewerHostProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewerRef = useRef<Viewer | null>(null);
  const previousSceneIdRef = useRef<string | null>(null);
  const { state, dispatch } = useSandbox();

  const [viewMode, setViewMode] = useState<ViewMode>("textured");
  const [depthScale, setDepthScale] = useState<number>(1.0);
  const [autoRotate, setAutoRotate] = useState<boolean>(false);
  const [measurementMode, setMeasurementMode] = useState<boolean>(false);
  const [measurement, setMeasurement] = useState<MeasurementResult | null>(null);
  const [isExporting, setIsExporting] = useState<boolean>(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const viewer = createViewer({ canvas });
    viewer.initialize();
    viewerRef.current = viewer;

    const removeSelectionListener = viewer.addObjectSelectionListener((objectId) => {
      dispatch({ type: "SELECT_OBJECT", payload: objectId });
    });
    const removeMeasurementListener = viewer.addMeasurementListener((result) => {
      setMeasurement(result);
    });

    const pollInterval = setInterval(() => {
      const cameraState = viewer.getCameraState();
      const mode = viewer.getNavigationMode();
      const diagnostics = viewer.getDiagnostics();
      dispatch({ type: "SET_CAMERA_STATE", payload: cameraState });
      dispatch({ type: "SET_NAVIGATION_MODE", payload: mode });
      dispatch({ type: "SET_VIEWER_DIAGNOSTICS", payload: diagnostics });
    }, 100);

    return () => {
      removeSelectionListener();
      removeMeasurementListener();
      clearInterval(pollInterval);
      dispatch({ type: "SET_CAMERA_STATE", payload: null });
      dispatch({ type: "SET_NAVIGATION_MODE", payload: null });
      dispatch({ type: "SET_VIEWER_DIAGNOSTICS", payload: null });
      viewer.dispose();
      viewerRef.current = null;
      previousSceneIdRef.current = null;
    };
  }, [dispatch]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;

    if (!spatialScene) {
      if (previousSceneIdRef.current !== null) viewer.clearScene();
      previousSceneIdRef.current = null;
      return;
    }

    if (previousSceneIdRef.current === null) {
      viewer.loadScene(spatialScene, textureUrl ?? undefined);
    } else if (previousSceneIdRef.current !== spatialScene.id) {
      viewer.replaceScene(spatialScene, textureUrl ?? undefined);
    }

    viewer.setViewMode(viewMode);
    viewer.setDepthScale(depthScale);
    viewer.setAutoRotate(autoRotate);

    previousSceneIdRef.current = spatialScene.id;
  }, [spatialScene, textureUrl, viewMode, depthScale, autoRotate]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (viewer && spatialScene && viewer.getSelectedObjectId() !== state.selectedObjectId)
      viewer.selectObject(state.selectedObjectId);
  }, [spatialScene, state.selectedObjectId]);

  useEffect(() => {
    const viewer = viewerRef.current;
    const request = state.focusObjectRequest;
    if (request && viewer?.getSelectedObjectId() === request.objectId)
      viewer.focusObject(request.objectId);
  }, [spatialScene, state.focusObjectRequest]);

  const handleViewModeChange = (mode: ViewMode) => {
    setViewMode(mode);
    viewerRef.current?.setViewMode(mode);
  };

  const handleDepthScaleChange = (val: number) => {
    setDepthScale(val);
    viewerRef.current?.setDepthScale(val);
  };

  const handleCameraPreset = (preset: CameraPreset) => {
    viewerRef.current?.setCameraPreset(preset);
  };

  const handleResetCamera = () => {
    viewerRef.current?.resetCamera();
  };

  const handleToggleAutoRotate = () => {
    const next = !autoRotate;
    setAutoRotate(next);
    viewerRef.current?.setAutoRotate(next);
  };

  const handleToggleMeasurement = () => {
    const next = !measurementMode;
    setMeasurementMode(next);
    viewerRef.current?.setMeasurementMode(next);
  };

  const handleClearMeasurement = () => {
    viewerRef.current?.clearMeasurement();
  };

  const replay = spatialScene?.[SPARSE_REPLAY];
  const isSplatScene = Boolean(
    replay ?? spatialScene?.metadata["splatBytes"] ?? spatialScene?.metadata["splatUrl"],
  );
  useEffect(() => {
    if (isSplatScene) {
      viewerRef.current?.setMeasurementMode(false);
      setMeasurementMode(false);
      setMeasurement(null);
    }
  }, [isSplatScene]);
  const isGlbScene = Boolean(
    spatialScene?.metadata["glbBytes"] ?? spatialScene?.metadata["glbUrl"],
  );

  const handleExportArtifact = async () => {
    const viewer = viewerRef.current;
    if (!viewer || !spatialScene || isExporting) return;
    setIsExporting(true);
    try {
      if (isSplatScene) {
        const rawSplatBytes = replay?.splatBytes ?? spatialScene.metadata["splatBytes"];
        if (!(rawSplatBytes instanceof Uint8Array)) return;
        const blob = new Blob([new Uint8Array(rawSplatBytes)], {
          type: "application/octet-stream",
        });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `atlas-scene-${spatialScene.id.slice(0, 8)}.splat`;
        link.click();
        URL.revokeObjectURL(url);
        return;
      }

      const rawGlbBytes = spatialScene.metadata["glbBytes"];
      const blob =
        rawGlbBytes instanceof Uint8Array
          ? new Blob([new Uint8Array(rawGlbBytes)], { type: "model/gltf-binary" })
          : new Blob([await viewer.exportToGLB()], { type: "model/gltf-binary" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `atlas-scene-${spatialScene.id.slice(0, 8)}.glb`;
      link.click();
      URL.revokeObjectURL(url);
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div
      className={
        fullHeight
          ? "flex h-full flex-col gap-3 rounded-lg border bg-card p-3"
          : "rounded-lg border bg-card p-4 space-y-3"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-foreground">Runtime Viewer</h2>
          <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
            3D WebGL
          </span>
        </div>

        {/* Camera Presets */}
        <div className="flex items-center gap-1 text-xs">
          <span className="text-[11px] text-muted-foreground mr-1">Camera:</span>
          <button
            type="button"
            onClick={() => {
              handleCameraPreset("isometric");
            }}
            className="rounded border border-border bg-background px-2 py-0.5 text-xs hover:bg-accent hover:text-accent-foreground"
            title="3/4 Isometric Perspective view showing depth"
          >
            3D Perspective
          </button>
          <button
            type="button"
            onClick={() => {
              handleCameraPreset("side");
            }}
            className="rounded border border-border bg-background px-2 py-0.5 text-xs hover:bg-accent hover:text-accent-foreground"
            title="Profile side view showing depth extrusion"
          >
            Side Profile
          </button>
          <button
            type="button"
            onClick={() => {
              handleCameraPreset("front");
            }}
            className="rounded border border-border bg-background px-2 py-0.5 text-xs hover:bg-accent hover:text-accent-foreground"
            title="Face-on frontal view"
          >
            Front
          </button>
          <button
            type="button"
            onClick={handleResetCamera}
            className="rounded border border-border bg-background px-2 py-0.5 text-xs hover:bg-accent hover:text-accent-foreground"
            title="Reset camera framing"
          >
            Reset
          </button>
        </div>
      </div>

      {/* 3D Visual Cues Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-muted/40 p-2 text-xs border">
        {/* Shading / View Mode */}
        {isSplatScene ? (
          <span className="text-[11px] font-medium text-muted-foreground">
            <span className="text-foreground">
              {replay ? "Sparse point cloud" : "3D Gaussian Splatting"}
            </span>
          </span>
        ) : (
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-medium text-muted-foreground">Mode:</span>
            <div className="inline-flex rounded-md border bg-background p-0.5">
              <button
                type="button"
                onClick={() => {
                  handleViewModeChange("textured");
                }}
                className={`rounded px-2 py-0.5 text-xs transition-colors ${
                  viewMode === "textured"
                    ? "bg-primary text-primary-foreground font-medium shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Textured
              </button>
              <button
                type="button"
                onClick={() => {
                  handleViewModeChange("wireframe");
                }}
                className={`rounded px-2 py-0.5 text-xs transition-colors ${
                  viewMode === "wireframe"
                    ? "bg-primary text-primary-foreground font-medium shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Wireframe
              </button>
              <button
                type="button"
                onClick={() => {
                  handleViewModeChange("normals");
                }}
                className={`rounded px-2 py-0.5 text-xs transition-colors ${
                  viewMode === "normals"
                    ? "bg-primary text-primary-foreground font-medium shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Normals
              </button>
            </div>
          </div>
        )}

        {/* Depth Extrusion Multiplier (2.5D single-image scenes only) */}
        {isSplatScene ? (
          <span className="rounded bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-600">
            {replay ? "Local replay · observed points" : "True 3D Gaussian Splat (.splat)"}
          </span>
        ) : isGlbScene ? (
          <span className="rounded bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-600">
            True 3D GLB Mesh
          </span>
        ) : (
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-medium text-muted-foreground">
              Extrusion: <span className="font-mono text-foreground">{depthScale.toFixed(1)}x</span>
            </span>
            <input
              type="range"
              min="0.2"
              max="3.0"
              step="0.1"
              value={depthScale}
              onChange={(e) => {
                handleDepthScaleChange(parseFloat(e.target.value));
              }}
              className="h-1.5 w-24 cursor-pointer accent-primary"
              title="Multiply 3D depth extrusion"
            />
          </div>
        )}

        {/* Auto-Orbit Turntable & Tools */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={handleToggleAutoRotate}
            className={`rounded border px-2 py-0.5 text-xs transition-colors ${
              autoRotate
                ? "bg-primary text-primary-foreground border-primary font-medium"
                : "border-border bg-background text-muted-foreground hover:text-foreground"
            }`}
            title="Automatically orbit the camera to experience continuous 3D motion parallax"
          >
            {autoRotate ? "Auto-Orbit: ON" : "Auto-Orbit: OFF"}
          </button>
          <button
            type="button"
            disabled={!spatialScene || isSplatScene}
            onClick={handleToggleMeasurement}
            className={`rounded border px-2 py-0.5 text-xs transition-colors disabled:opacity-50 ${
              measurementMode
                ? "bg-amber-500 text-black border-amber-500 font-medium"
                : "border-border bg-background text-muted-foreground hover:text-foreground"
            }`}
            title={
              isSplatScene
                ? "Surface measurement is available on triangle mesh scenes"
                : "Click two points on the 3D surface to measure 3D distance"
            }
          >
            {measurementMode ? "Measure: ON" : "Measure"}
          </button>
          <button
            type="button"
            disabled={!spatialScene || isExporting}
            onClick={() => {
              void handleExportArtifact();
            }}
            className="rounded border border-border bg-background px-2 py-0.5 text-xs text-foreground hover:bg-accent hover:text-accent-foreground disabled:opacity-50"
            title={
              isSplatScene
                ? replay
                  ? "Export raw sparse points (.splat)"
                  : "Export 3D Gaussian Splat (.splat)"
                : "Export 3D scene as binary GLTF (.glb)"
            }
          >
            {isExporting ? "Exporting..." : isSplatScene ? "Export SPLAT" : "Export GLB"}
          </button>
        </div>
      </div>

      <div
        className={`relative flex items-center justify-center rounded-md border border-dashed bg-muted/50 p-0 overflow-hidden ${
          fullHeight ? "flex-1 min-h-0" : "min-h-[340px]"
        }`}
      >
        <canvas
          ref={canvasRef}
          className={fullHeight ? "w-full h-full" : "w-full h-full min-h-[340px]"}
        />
        {!spatialScene ? (
          <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
            Upload an image or scan a room video to render the 3D scene
          </p>
        ) : (
          <>
            {measurementMode || measurement ? (
              <div className="absolute top-2 left-2 flex items-center gap-2 rounded bg-background/90 px-2.5 py-1 text-[11px] font-mono text-foreground backdrop-blur-sm border border-amber-500/40 shadow-sm">
                {measurement ? (
                  <>
                    <span>
                      {`3D Dist: ${measurement.distance3D.toFixed(3)}u (ΔZ: ${measurement.deltaZ.toFixed(3)}u)`}
                    </span>
                    <button
                      type="button"
                      onClick={handleClearMeasurement}
                      className="text-[10px] underline text-muted-foreground hover:text-foreground"
                    >
                      Clear
                    </button>
                  </>
                ) : (
                  <span>Click two points on the 3D surface to measure</span>
                )}
              </div>
            ) : null}
            <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-background/80 px-2 py-1 text-[10px] text-muted-foreground backdrop-blur-sm border shadow-sm">
              Drag left mouse to orbit • Scroll to zoom • Right drag to pan
            </div>
          </>
        )}
      </div>
    </div>
  );
}
