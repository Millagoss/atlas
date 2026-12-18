import { useEffect, useRef } from "react";
import { MAX_REPLAY_BYTES, openSparseReplay } from "@atlas/scene-engine";
import { SPARSE_REPLAY, type Point3D, type VideoSceneObject } from "@atlas/shared";
import { useAtlasServices } from "../../stores/atlas";
import { downloadPointMembership } from "../../utils/export";
import { useSandbox } from "../../stores/sandbox";

export function ReplayImporter() {
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef<File | null>(null);
  const { state, dispatch } = useSandbox();
  const { registry } = useAtlasServices();

  useEffect(
    () => () => {
      if (pending.current) {
        pending.current = null;
        dispatch({ type: "SET_PROCESSING", payload: false });
      }
    },
    [dispatch],
  );
  useEffect(() => {
    if (!state.isProcessing) pending.current = null;
  }, [state.isProcessing]);

  // The registry can retain metadata from earlier runs. Release the old point buffers on replacement.
  useEffect(() => {
    for (const asset of registry.getByType("spatial-scene")) {
      if (
        asset.type === "spatial-scene" &&
        asset[SPARSE_REPLAY] &&
        asset.id !== state.spatialScene?.id
      ) {
        registry.remove(asset.id);
        dispatch({ type: "SET_REGISTRY_COUNT", payload: registry.size() });
      }
    }
  }, [state.spatialScene, registry, dispatch]);

  async function open(file: File) {
    if (state.isProcessing || pending.current) return;
    if (file.size > MAX_REPLAY_BYTES) {
      dispatch({ type: "SET_INGESTION_ERROR", payload: "Replay files must be 10 MiB or smaller." });
      return;
    }
    pending.current = file;
    dispatch({ type: "SET_PROCESSING", payload: true });
    const start = performance.now();
    try {
      const { mesh, scene, videoObjects } = await openSparseReplay(await file.arrayBuffer());
      if (pending.current !== file) return;
      registry.register(mesh);
      registry.register(videoObjects);
      registry.register(scene);
      for (const type of [
        "SET_ORIGINAL_IMAGE",
        "SET_PROCESSED_IMAGE",
        "SET_DEPTH_MAP",
        "SET_DEPTH_ASSET",
        "SET_SEMANTIC_ASSET",
        "SET_SCENE_ANALYSIS_ASSET",
        "SET_SCENE_OBJECTS_ASSET",
        "SET_RUNTIME_SCENE",
        "SET_INGESTION_ERROR",
        "SET_PIPELINE_ERROR",
        "SELECT_OBJECT",
      ] as const)
        dispatch({ type, payload: null });
      dispatch({ type: "SET_CATEGORY_FILTER", payload: "all" });
      dispatch({ type: "SET_CURRENT_ASSET", payload: mesh });
      dispatch({ type: "SET_ASSET_ID", payload: mesh.id });
      dispatch({ type: "SET_MESH_ASSET", payload: mesh });
      dispatch({ type: "SET_SPATIAL_SCENE", payload: scene });
      dispatch({ type: "SET_REGISTRY_COUNT", payload: registry.size() });
      dispatch({ type: "SET_PIPELINE_STATUS", payload: "completed" });
      dispatch({
        type: "SET_PIPELINE_STAGES",
        payload: [
          {
            name: "assemble-objects (recorded)",
            status: "completed",
            durationMs: videoObjects.processingTime,
          },
          {
            name: "open-local-replay",
            status: "completed",
            durationMs: Math.round(performance.now() - start),
          },
        ],
      });
    } catch {
      if (pending.current === file)
        dispatch({
          type: "SET_INGESTION_ERROR",
          payload: "Could not open replay. Choose a valid Atlas sparse .atlas file.",
        });
    } finally {
      if (pending.current === file) {
        pending.current = null;
        dispatch({ type: "SET_PROCESSING", payload: false });
      }
    }
  }
  return (
    <>
      <input
        hidden
        type="file"
        accept=".atlas"
        ref={input}
        aria-label="Atlas replay file"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (file) void open(file);
        }}
      />
      <button
        type="button"
        disabled={state.isProcessing}
        onClick={() => input.current?.click()}
        className="shrink-0 rounded-md border bg-background px-2.5 py-1.5 text-xs font-medium hover:bg-accent disabled:opacity-50"
        title="Open a local sparse .atlas file"
      >
        Open replay
      </button>
    </>
  );
}

function xyz({ x, y, z }: Point3D) {
  return [x, y, z].map((v) => v.toFixed(3)).join(", ");
}

export function MembershipDownload() {
  const {
    state: { spatialScene },
    dispatch,
  } = useSandbox();
  if (!spatialScene?.[SPARSE_REPLAY]) return null;
  return (
    <button
      type="button"
      title="Save point assignments for use with the original SPLAT file"
      className="rounded border bg-background px-2 py-1 text-xs font-medium hover:bg-accent"
      onClick={() => {
        void downloadPointMembership(spatialScene).catch(() => {
          dispatch({
            type: "SET_INGESTION_ERROR",
            payload: "Point assignments could not be verified. Reopen the original replay.",
          });
        });
      }}
    >
      Export membership
    </button>
  );
}

export function videoSections(objects: readonly VideoSceneObject[]) {
  return [
    { name: "Objects", items: objects.filter((obj) => obj.kind === "instance") },
    { name: "Surfaces", items: objects.filter((obj) => obj.kind === "surface") },
  ].filter((group) => group.items.length > 0);
}

export function VideoEvidence({ object }: { object: VideoSceneObject }) {
  const { state } = useSandbox();
  const collection = state.spatialScene?.videoObjects;
  const timestamps = collection?.timestampsMs;
  const times = collection?.frames.flatMap((frame, i) => {
    const t = timestamps?.[i];
    return object.frames.includes(frame) && t !== undefined ? [(t / 1000).toFixed(2)] : [];
  });
  return (
    <div className="space-y-2 text-xs">
      <p className="font-medium">
        {object.memberCount} points · {object.frames.length} supporting views
      </p>
      <p>
        Source frames <span className="font-mono">{object.frames.join(", ")}</span>
      </p>
      {times?.length ? (
        <p>
          Times (s) <span className="font-mono">{times.join(", ")}</span>
        </p>
      ) : null}
      <p>Vote agreement {(object.agreement * 100).toFixed(0)}%</p>
      <p className="text-muted-foreground">
        {collection?.algorithm === "room-v2"
          ? "Agreement measures support among weighted votes. Labels and region counts are experimental."
          : "Only chair votes were retained. Agreement does not measure detection accuracy."}
      </p>
      <div className="border-t pt-2">
        <p className="mb-1 font-medium">Observed XYZ · scene units</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1">
          {(
            [
              ["Min", object.bounds3D.min],
              ["Max", object.bounds3D.max],
              ["Centroid", object.centroid3D],
            ] as const
          ).map(([name, p]) => (
            <div className="contents" key={name}>
              <dt className="text-muted-foreground">{name}</dt>
              <dd className="font-mono">{xyz(p)}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
