import { Link } from "@tanstack/react-router";
import { useSandbox } from "../../stores/sandbox";
import { DevToolbar } from "./DevToolbar";
import { LogsPanel } from "./LogsPanel";
import { ImageUploader } from "./ImageUploader";
import { VideoUploader } from "./VideoUploader";
import { ReplayImporter } from "./Replay";
import { OriginalImagePanel } from "./OriginalImagePanel";
import { RegistryPanel } from "./RegistryPanel";
import { PipelineStatusPanel } from "./PipelineStatusPanel";
import { SpatialScenePanel } from "./SpatialScenePanel";
import { DepthAnalysisPanel } from "./DepthAnalysisPanel";
import { SemanticAnalysisPanel } from "./SemanticAnalysisPanel";
import { SceneAnalysisPanel } from "./SceneAnalysisPanel";
import { SceneObjectsPanel } from "./SceneObjectsPanel";
import { SemanticOverlayPanel } from "./SemanticOverlayPanel";
import { PipelinePanel } from "./PipelinePanel";
import { ViewerHost } from "./ViewerHost";
import { ViewerStatusPanel } from "./ViewerStatusPanel";
import { MeshStatisticsPanel } from "./MeshStatisticsPanel";
import { LayerStatisticsPanel } from "./LayerStatisticsPanel";
import { PipelineInspector } from "./PipelineInspector";

const REMAINING_PANELS = ["Processed Image"] as const;

export function SandboxLayout() {
  const { state } = useSandbox();

  return (
    <div className="min-h-screen bg-background p-6">
      <div className="mx-auto max-w-7xl space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Developer Sandbox</h1>
            <p className="text-sm text-muted-foreground">Atlas Spatial Pipeline Inspector</p>
          </div>
          <div className="flex flex-wrap justify-end items-center gap-3">
            <Link
              to="/studio"
              className="rounded-md border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary/20 transition-colors"
            >
              Open Studio
            </Link>
            <ImageUploader inlineError={false} />
            <ReplayImporter />
            <VideoUploader />
            <DevToolbar />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <OriginalImagePanel />
          <RegistryPanel />
          <PipelineStatusPanel />
          <SpatialScenePanel />
          <PipelineInspector />
          <DepthAnalysisPanel />
          <SemanticAnalysisPanel />
          <SceneAnalysisPanel />
          <SceneObjectsPanel />
          <SemanticOverlayPanel />
          {REMAINING_PANELS.map((title) => (
            <PipelinePanel key={title} title={title} />
          ))}
          <ViewerHost spatialScene={state.spatialScene} textureUrl={state.originalImage} />
          <MeshStatisticsPanel />
          <LayerStatisticsPanel />
          <ViewerStatusPanel />
        </div>

        <LogsPanel />
      </div>
    </div>
  );
}
