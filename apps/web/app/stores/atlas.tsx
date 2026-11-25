import { createContext, useContext, useMemo, type ReactNode } from "react";
import { AssetRegistry } from "@atlas/shared";
import type { Pipeline } from "@atlas/pipeline";
import type { DepthProvider, SegmentationProvider } from "@atlas/ai-engine";
import { createDepthAnythingProvider, createSegFormerSegmentationProvider } from "@atlas/ai-engine";
import type { SceneAnalyzer, SceneObjectAssembler, SpatialSceneBuilder } from "@atlas/scene-engine";
import {
  createSceneAnalyzer,
  createSceneBuilder,
  createSceneObjectAssembler,
  createGroupedSceneObjectAssembler,
} from "@atlas/scene-engine";
import {
  createIngestionPipeline,
  createBrowserImageExtractor,
  type ImageMetadataExtractor,
} from "../ingestion/index";

export interface AtlasServices {
  readonly registry: AssetRegistry;
  readonly pipeline: Pipeline;
  readonly extractor: ImageMetadataExtractor;
  readonly depthProvider: DepthProvider;
  readonly segmentationProvider: SegmentationProvider;
  readonly sceneAnalyzer: SceneAnalyzer;
  readonly sceneObjectAssembler: SceneObjectAssembler;
  readonly groupedSceneObjectAssembler: SceneObjectAssembler;
  readonly sceneBuilder: SpatialSceneBuilder;
}

const AtlasServicesContext = createContext<AtlasServices | null>(null);

export function AtlasServicesProvider({ children }: { children: ReactNode }) {
  const services = useMemo<AtlasServices>(() => {
    const depthProvider = createDepthAnythingProvider();
    const segmentationProvider = createSegFormerSegmentationProvider();
    const sceneAnalyzer = createSceneAnalyzer();
    const sceneObjectAssembler = createSceneObjectAssembler();
    const groupedSceneObjectAssembler = createGroupedSceneObjectAssembler();
    const sceneBuilder = createSceneBuilder();
    const pipeline = createIngestionPipeline({
      depthProvider,
      segmentationProvider,
      sceneAnalyzer,
      sceneObjectAssembler,
      sceneBuilder,
    });

    return {
      registry: new AssetRegistry(),
      pipeline,
      extractor: createBrowserImageExtractor(),
      depthProvider,
      segmentationProvider,
      sceneAnalyzer,
      sceneObjectAssembler,
      groupedSceneObjectAssembler,
      sceneBuilder,
    };
  }, []);

  return <AtlasServicesContext.Provider value={services}>{children}</AtlasServicesContext.Provider>;
}

export function useAtlasServices(): AtlasServices {
  const context = useContext(AtlasServicesContext);
  if (!context) {
    throw new Error("useAtlasServices must be used within an AtlasServicesProvider");
  }
  return context;
}
