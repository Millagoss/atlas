import { useCallback } from "react";
import { useAtlasServices } from "./atlas";
import { useSandbox, type ObjectGroupingMode } from "./sandbox";

/**
 * Shared hook to switch between 1:1 region assembly and multi-region grouping,
 * immediately rebuilding the active `SceneObjectCollectionAsset` and `SpatialScene`
 * when analysis + depth assets are already present.
 */
export function useObjectGrouping() {
  const services = useAtlasServices();
  const { state, dispatch } = useSandbox();
  const { sceneAnalysisAsset, depthAsset, currentAsset, objectGroupingMode, isProcessing } = state;

  const setGroupingMode = useCallback(
    async (mode: ObjectGroupingMode) => {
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
    },
    [objectGroupingMode, sceneAnalysisAsset, depthAsset, currentAsset, services, dispatch],
  );

  return {
    objectGroupingMode,
    isProcessing,
    setGroupingMode,
  };
}
