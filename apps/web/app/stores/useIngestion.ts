import { useCallback, useEffect, useRef } from "react";
import type { PipelineEvent } from "@atlas/pipeline";

import {
  DEFAULT_SPLAT_VIDEO_FRAME_MAX_DIM,
  DEFAULT_SPLAT_VIDEO_KEYFRAMES,
  ingestImage,
  ingestVideo,
  type IngestionLogLevel,
} from "../ingestion/index";
import { useAtlasServices } from "./atlas";
import {
  useSandbox,
  type PipelineStageInfo,
  type ReconstructionBackend,
  type ReconstructionFormat,
} from "./sandbox";

const IMAGE_INGESTION_STAGES = [
  "ingest-image",
  "generate-depth",
  "generate-semantics",
  "analyze-scene",
  "assemble-scene-objects",
  "build-spatial-scene",
] as const;

const VIDEO_INGESTION_STAGES = ["ingest-video", "reconstruct-mesh", "build-spatial-scene"] as const;

function buildStageList(names: readonly string[]): PipelineStageInfo[] {
  return names.map((name) => ({ name, status: "pending", durationMs: null }));
}

/** Safely pull an error message out of a pipeline event's `unknown` payload. */
function extractEventErrorMessage(data: unknown): string | undefined {
  if (typeof data === "object" && data !== null && "error" in data) {
    const value = data.error;
    if (typeof value === "string") return value;
    if (value instanceof Error) return value.message;
  }
  return undefined;
}

/**
 * Sandbox-facing ingestion controller for both image-to-2.5D and video-to-GLB workflows.
 */
export function useIngestion() {
  const services = useAtlasServices();
  const { state, dispatch } = useSandbox();
  const {
    registry,
    pipeline,
    mockVideoPipeline,
    remoteVideoPipeline,
    mockSplatVideoPipeline,
    remoteSplatVideoPipeline,
    extractor,
    videoExtractor,
    groupedSceneObjectAssembler,
    sceneBuilder,
  } = services;
  const stageStartTimes = useRef<Map<string, number>>(new Map());
  const groupingModeRef = useRef(state.objectGroupingMode);
  groupingModeRef.current = state.objectGroupingMode;
  const backendRef = useRef(state.reconstructionBackend);
  backendRef.current = state.reconstructionBackend;
  const formatRef = useRef(state.reconstructionFormat);
  formatRef.current = state.reconstructionFormat;

  useEffect(() => {
    const appendLog = (level: IngestionLogLevel, message: string) => {
      dispatch({
        type: "APPEND_LOG",
        payload: { timestamp: new Date().toISOString(), level, message },
      });
    };

    const subscriptions = [
      { target: pipeline, stages: IMAGE_INGESTION_STAGES },
      { target: mockVideoPipeline, stages: VIDEO_INGESTION_STAGES },
      { target: remoteVideoPipeline, stages: VIDEO_INGESTION_STAGES },
      { target: mockSplatVideoPipeline, stages: VIDEO_INGESTION_STAGES },
      { target: remoteSplatVideoPipeline, stages: VIDEO_INGESTION_STAGES },
    ].map(({ target, stages }) => {
      const onStarted = () => {
        dispatch({ type: "SET_PIPELINE_STATUS", payload: "running" });
        dispatch({ type: "SET_PIPELINE_STAGES", payload: buildStageList(stages) });
        stageStartTimes.current = new Map();
        appendLog("info", "Pipeline Started");
      };
      const onCompleted = () => {
        dispatch({ type: "SET_PIPELINE_STATUS", payload: "completed" });
        dispatch({ type: "SET_PIPELINE_ERROR", payload: null });
      };
      const onStageStarted = (event: PipelineEvent) => {
        const stageName = event.stage ?? "unknown";
        stageStartTimes.current.set(stageName, event.timestamp);
        dispatch({
          type: "UPDATE_PIPELINE_STAGE",
          payload: { name: stageName, status: "running" },
        });
        appendLog("info", `Stage started: ${stageName}`);
      };
      const onStageCompleted = (event: PipelineEvent) => {
        const stageName = event.stage ?? "unknown";
        const startTime = stageStartTimes.current.get(stageName);
        const durationMs = startTime != null ? event.timestamp - startTime : undefined;
        dispatch({
          type: "UPDATE_PIPELINE_STAGE",
          payload: { name: stageName, status: "completed", durationMs },
        });
        appendLog("info", `Stage completed: ${stageName}`);
      };
      const onStageFailed = (event: PipelineEvent) => {
        const stageName = event.stage ?? "unknown";
        const startTime = stageStartTimes.current.get(stageName);
        const durationMs = startTime != null ? event.timestamp - startTime : undefined;
        dispatch({
          type: "UPDATE_PIPELINE_STAGE",
          payload: { name: stageName, status: "failed", durationMs },
        });
        const detail = extractEventErrorMessage(event.data);
        const detailSuffix = detail ? ` — ${detail}` : "";
        appendLog("error", `Stage failed: ${stageName}${detailSuffix}`);
      };

      target.on("pipeline:started", onStarted);
      target.on("pipeline:completed", onCompleted);
      target.on("stage:started", onStageStarted);
      target.on("stage:completed", onStageCompleted);
      target.on("stage:failed", onStageFailed);

      return () => {
        target.off("pipeline:started", onStarted);
        target.off("pipeline:completed", onCompleted);
        target.off("stage:started", onStageStarted);
        target.off("stage:completed", onStageCompleted);
        target.off("stage:failed", onStageFailed);
      };
    });

    return () => {
      for (const unsubscribe of subscriptions) {
        unsubscribe();
      }
    };
  }, [
    pipeline,
    mockVideoPipeline,
    remoteVideoPipeline,
    mockSplatVideoPipeline,
    remoteSplatVideoPipeline,
    dispatch,
  ]);

  const resetOutputsBeforeRun = useCallback(() => {
    dispatch({ type: "SET_PROCESSING", payload: true });
    dispatch({ type: "SET_INGESTION_ERROR", payload: null });
    dispatch({ type: "SET_SCENE_ANALYSIS_ASSET", payload: null });
    dispatch({ type: "SET_SCENE_OBJECTS_ASSET", payload: null });
    dispatch({ type: "SET_SEMANTIC_ASSET", payload: null });
    dispatch({ type: "SET_DEPTH_ASSET", payload: null });
    dispatch({ type: "SET_DEPTH_MAP", payload: null });
    dispatch({ type: "SET_MESH_ASSET", payload: null });
    dispatch({ type: "SET_SPATIAL_SCENE", payload: null });
    dispatch({ type: "SELECT_OBJECT", payload: null });
  }, [dispatch]);

  const makeLogger = useCallback(
    () => ({
      log: (level: IngestionLogLevel, message: string) => {
        dispatch({
          type: "APPEND_LOG",
          payload: { timestamp: new Date().toISOString(), level, message },
        });
      },
    }),
    [dispatch],
  );

  const ingest = useCallback(
    async (file: File) => {
      resetOutputsBeforeRun();
      const result = await ingestImage(file, {
        registry,
        pipeline,
        extractor,
        logger: makeLogger(),
      });

      if (result.ok) {
        const { asset, previewUrl, depth, semantic, analysis } = result.data;
        let { sceneObjects, scene } = result.data;

        if (groupingModeRef.current === "grouped") {
          sceneObjects = await groupedSceneObjectAssembler.assemble(analysis);
          scene = await sceneBuilder.build(asset, depth, sceneObjects);
        }

        dispatch({ type: "SET_ORIGINAL_IMAGE", payload: previewUrl });
        dispatch({ type: "SET_CURRENT_ASSET", payload: asset });
        dispatch({ type: "SET_ASSET_ID", payload: asset.id });
        dispatch({ type: "SET_DEPTH_ASSET", payload: depth });
        const preview =
          typeof depth.metadata["depthPreviewUrl"] === "string"
            ? depth.metadata["depthPreviewUrl"]
            : null;
        dispatch({ type: "SET_DEPTH_MAP", payload: preview });
        dispatch({ type: "SET_SEMANTIC_ASSET", payload: semantic });
        dispatch({ type: "SET_SCENE_ANALYSIS_ASSET", payload: analysis });
        dispatch({ type: "SET_SCENE_OBJECTS_ASSET", payload: sceneObjects });
        dispatch({ type: "SET_SPATIAL_SCENE", payload: scene });
        dispatch({ type: "SET_REGISTRY_COUNT", payload: registry.size() });
      } else {
        dispatch({ type: "SET_INGESTION_ERROR", payload: result.error.message });
        dispatch({ type: "SET_SCENE_ANALYSIS_ASSET", payload: null });
        dispatch({ type: "SET_SCENE_OBJECTS_ASSET", payload: null });
        dispatch({ type: "SET_REGISTRY_COUNT", payload: registry.size() });
      }

      dispatch({ type: "SET_PROCESSING", payload: false });
      return result;
    },
    [
      registry,
      pipeline,
      extractor,
      groupedSceneObjectAssembler,
      sceneBuilder,
      resetOutputsBeforeRun,
      makeLogger,
      dispatch,
    ],
  );

  const ingestVideoFile = useCallback(
    async (
      file: File,
      backendOverride?: ReconstructionBackend,
      formatOverride?: ReconstructionFormat,
    ) => {
      resetOutputsBeforeRun();
      const backend = backendOverride ?? backendRef.current;
      const format = formatOverride ?? formatRef.current;
      const activePipeline =
        format === "splat"
          ? backend === "remote"
            ? remoteSplatVideoPipeline
            : mockSplatVideoPipeline
          : backend === "remote"
            ? remoteVideoPipeline
            : mockVideoPipeline;

      const result = await ingestVideo(file, {
        registry,
        pipeline: activePipeline,
        extractor: videoExtractor,
        extractorOptions:
          format === "splat"
            ? {
                maxFrames: DEFAULT_SPLAT_VIDEO_KEYFRAMES,
                maxDimension: DEFAULT_SPLAT_VIDEO_FRAME_MAX_DIM,
                jpegQuality: 0.8,
              }
            : undefined,
        logger: makeLogger(),
      });

      if (result.ok) {
        const { asset, previewUrl, mesh, scene } = result.data;
        dispatch({ type: "SET_ORIGINAL_IMAGE", payload: previewUrl });
        dispatch({ type: "SET_CURRENT_ASSET", payload: asset });
        dispatch({ type: "SET_ASSET_ID", payload: asset.id });
        dispatch({ type: "SET_MESH_ASSET", payload: mesh });
        dispatch({ type: "SET_SPATIAL_SCENE", payload: scene });
        dispatch({ type: "SET_REGISTRY_COUNT", payload: registry.size() });
      } else {
        dispatch({ type: "SET_INGESTION_ERROR", payload: result.error.message });
        dispatch({ type: "SET_REGISTRY_COUNT", payload: registry.size() });
      }

      dispatch({ type: "SET_PROCESSING", payload: false });
      return result;
    },
    [
      registry,
      mockVideoPipeline,
      remoteVideoPipeline,
      mockSplatVideoPipeline,
      remoteSplatVideoPipeline,
      videoExtractor,
      resetOutputsBeforeRun,
      makeLogger,
      dispatch,
    ],
  );

  return { ingest, ingestVideoFile, isProcessing: state.isProcessing };
}
