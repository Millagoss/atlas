import { createContext, useContext, useMemo, type ReactNode } from "react";
import { AssetRegistry, type MeshFormat } from "@atlas/shared";
import type { Pipeline } from "@atlas/pipeline";
import type { DepthProvider, ReconstructionProvider, SegmentationProvider } from "@atlas/ai-engine";
import {
  createDepthAnythingProvider,
  createMockReconstructionProvider,
  createMockSplatReconstructionProvider,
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
  readonly mockSplatVideoPipeline: Pipeline;
  readonly remoteSplatVideoPipeline: Pipeline;
  readonly extractor: ImageMetadataExtractor;
  readonly videoExtractor: VideoMetadataExtractor;
  readonly depthProvider: DepthProvider;
  readonly segmentationProvider: SegmentationProvider;
  readonly mockReconstructionProvider: ReconstructionProvider;
  readonly remoteReconstructionProvider: ReconstructionProvider;
  readonly mockSplatReconstructionProvider: ReconstructionProvider;
  readonly remoteSplatReconstructionProvider: ReconstructionProvider;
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
    const mockSplatReconstructionProvider = createMockSplatReconstructionProvider();

    const makeRemoteProvider = (name: string, format: MeshFormat) =>
      createRemoteReconstructionProvider({
        name,
        transport: async (request) => {
          const res = await reconstructVideoRemotely({
            data: {
              format,
              frames: request.frames.map((frame) => frame.dataUrl),
            },
          });
          return {
            format: res.format,
            glbBytes: res.glbBase64 ? base64ToUint8Array(res.glbBase64) : undefined,
            splatBytes: res.splatBase64 ? base64ToUint8Array(res.splatBase64) : undefined,
            model: res.model,
            vertexCount: res.vertexCount,
            triangleCount: res.triangleCount,
            processingTimeMs: res.processingTimeMs,
          };
        },
      });

    const remoteReconstructionProvider = makeRemoteProvider("remote-vggt-glb", "glb");
    const remoteSplatReconstructionProvider = makeRemoteProvider("remote-vggt-gsplat", "splat");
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
    const mockSplatVideoPipeline = createVideoIngestionPipeline({
      reconstructionProvider: mockSplatReconstructionProvider,
    });
    const remoteSplatVideoPipeline = createVideoIngestionPipeline({
      reconstructionProvider: remoteSplatReconstructionProvider,
    });

    return {
      registry: new AssetRegistry(),
      pipeline,
      mockVideoPipeline,
      remoteVideoPipeline,
      mockSplatVideoPipeline,
      remoteSplatVideoPipeline,
      extractor: createBrowserImageExtractor(),
      videoExtractor: createBrowserVideoExtractor(),
      depthProvider,
      segmentationProvider,
      mockReconstructionProvider,
      remoteReconstructionProvider,
      mockSplatReconstructionProvider,
      remoteSplatReconstructionProvider,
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
