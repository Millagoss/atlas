import { createContext, useContext, useMemo, type ReactNode } from "react";
import { AssetRegistry } from "@atlas/shared";
import type { Pipeline } from "@atlas/pipeline";
import type { DepthProvider, ReconstructionProvider, SegmentationProvider } from "@atlas/ai-engine";
import {
  createDepthAnythingProvider,
  createMockReconstructionProvider,
  createRemoteReconstructionProvider,
  createSegFormerSegmentationProvider,
} from "@atlas/ai-engine";
import type { SceneAnalyzer, SceneObjectAssembler, SpatialSceneBuilder } from "@atlas/scene-engine";
import {
  createSceneAnalyzer,
  createSceneBuilder,
  createSceneObjectAssembler,
  createGroupedSceneObjectAssembler,
} from "@atlas/scene-engine";
import {
  createBrowserImageExtractor,
  createBrowserVideoExtractor,
  createIngestionPipeline,
  createVideoIngestionPipeline,
  type ImageMetadataExtractor,
  type VideoMetadataExtractor,
} from "../ingestion/index";
import { base64ToUint8Array, reconstructVideoRemotely } from "../server/reconstruct";

export interface AtlasServices {
  readonly registry: AssetRegistry;
  readonly pipeline: Pipeline;
  readonly mockVideoPipeline: Pipeline;
  readonly remoteVideoPipeline: Pipeline;
  readonly extractor: ImageMetadataExtractor;
  readonly videoExtractor: VideoMetadataExtractor;
  readonly depthProvider: DepthProvider;
  readonly segmentationProvider: SegmentationProvider;
  readonly mockReconstructionProvider: ReconstructionProvider;
  readonly remoteReconstructionProvider: ReconstructionProvider;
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
    const mockReconstructionProvider = createMockReconstructionProvider();
    const remoteReconstructionProvider = createRemoteReconstructionProvider({
      name: "remote-vggt-glb",
      transport: async (request) => {
        const res = await reconstructVideoRemotely({
          data: {
            frames: request.frames.map((frame) => frame.dataUrl),
          },
        });
        return {
          glbBytes: base64ToUint8Array(res.glbBase64),
          model: res.model,
          vertexCount: res.vertexCount,
          triangleCount: res.triangleCount,
          processingTimeMs: res.processingTimeMs,
        };
      },
    });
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
    const mockVideoPipeline = createVideoIngestionPipeline({
      reconstructionProvider: mockReconstructionProvider,
    });
    const remoteVideoPipeline = createVideoIngestionPipeline({
      reconstructionProvider: remoteReconstructionProvider,
    });

    return {
      registry: new AssetRegistry(),
      pipeline,
      mockVideoPipeline,
      remoteVideoPipeline,
      extractor: createBrowserImageExtractor(),
      videoExtractor: createBrowserVideoExtractor(),
      depthProvider,
      segmentationProvider,
      mockReconstructionProvider,
      remoteReconstructionProvider,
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
