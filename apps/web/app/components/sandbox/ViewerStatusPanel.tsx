import { useSandbox } from "../../stores/sandbox";

function formatVec(value: number): string {
  return value.toFixed(2);
}

function formatHex(color: number): string {
  return `#${color.toString(16).padStart(6, "0")}`;
}

export function ViewerStatusPanel() {
  const { state } = useSandbox();
  const { cameraState, navigationMode, viewerDiagnostics } = state;

  return (
    <div className="rounded-lg border bg-card p-4">
      <h2 className="mb-3 text-sm font-semibold text-foreground">Viewer Status</h2>
      <div className="flex min-h-[200px] flex-col justify-center rounded-md border border-dashed bg-muted/50 p-4 space-y-2">
        {cameraState ? (
          <>
            <div>
              <span className="text-xs font-medium text-muted-foreground">Position</span>
              <p className="font-mono text-xs">
                x: {formatVec(cameraState.position.x)} y: {formatVec(cameraState.position.y)} z:{" "}
                {formatVec(cameraState.position.z)}
              </p>
            </div>
            <div>
              <span className="text-xs font-medium text-muted-foreground">Orbit Target</span>
              <p className="font-mono text-xs">
                x: {formatVec(cameraState.target.x)} y: {formatVec(cameraState.target.y)} z:{" "}
                {formatVec(cameraState.target.z)}
              </p>
            </div>
            <div>
              <span className="text-xs font-medium text-muted-foreground">Distance</span>
              <p className="font-mono text-xs">{formatVec(cameraState.distance)}</p>
            </div>
            {cameraState.boundingBox ? (
              <div>
                <span className="text-xs font-medium text-muted-foreground">Bounding Box</span>
                <p className="font-mono text-xs">
                  w: {formatVec(cameraState.boundingBox.width)} h:{" "}
                  {formatVec(cameraState.boundingBox.height)} d:{" "}
                  {formatVec(cameraState.boundingBox.depth)}
                </p>
              </div>
            ) : null}
            <div>
              <span className="text-xs font-medium text-muted-foreground">Mode</span>
              <p className="text-xs capitalize">{navigationMode ?? "idle"}</p>
            </div>
            {viewerDiagnostics ? (
              <>
                {viewerDiagnostics.performance ? (
                  <>
                    <div className="border-t pt-2 mt-1">
                      <span className="text-xs font-medium text-muted-foreground">Performance</span>
                      <p className="font-mono text-xs">
                        {viewerDiagnostics.performance.fps} fps ·{" "}
                        {viewerDiagnostics.performance.frameTimeMs.toFixed(1)} ms/frame
                        {viewerDiagnostics.performance.gpuMemoryMb !== null
                          ? ` · GPU ~${String(viewerDiagnostics.performance.gpuMemoryMb)} MB free`
                          : null}
                      </p>
                      <p className="font-mono text-xs">
                        meshes: {viewerDiagnostics.performance.activeMeshes} · geos:{" "}
                        {viewerDiagnostics.performance.geometryCount} · tex:{" "}
                        {viewerDiagnostics.performance.textureCount}
                      </p>
                      <p className="font-mono text-xs">
                        cache: {viewerDiagnostics.performance.cachedGeometries} geo /{" "}
                        {viewerDiagnostics.performance.cachedTextures} tex · hits{" "}
                        {viewerDiagnostics.performance.geometryCacheHits}/
                        {viewerDiagnostics.performance.geometryCacheMisses} geo ·{" "}
                        {viewerDiagnostics.performance.textureCacheHits}/
                        {viewerDiagnostics.performance.textureCacheMisses} tex
                      </p>
                      <p className="text-xs">
                        render loop:{" "}
                        {viewerDiagnostics.performance.renderLoopActive ? "active" : "idle"}
                      </p>
                    </div>
                  </>
                ) : null}
                <div className="border-t pt-2 mt-1">
                  <span className="text-xs font-medium text-muted-foreground">Renderer</span>
                  <p className="font-mono text-xs">
                    tone: {viewerDiagnostics.renderer.toneMapping} · exposure:{" "}
                    {viewerDiagnostics.renderer.toneMappingExposure} · color:{" "}
                    {viewerDiagnostics.renderer.outputColorSpace} · dpr:{" "}
                    {viewerDiagnostics.renderer.pixelRatio}
                  </p>
                </div>
                <div>
                  <span className="text-xs font-medium text-muted-foreground">Lighting</span>
                  <p className="font-mono text-xs">
                    ambient: {formatHex(viewerDiagnostics.lighting.ambientColor)} @{" "}
                    {viewerDiagnostics.lighting.ambientIntensity} · dir:{" "}
                    {formatHex(viewerDiagnostics.lighting.directionalColor)} @{" "}
                    {viewerDiagnostics.lighting.directionalIntensity}
                  </p>
                </div>
                <div>
                  <span className="text-xs font-medium text-muted-foreground">Shadows</span>
                  <p className="text-xs">
                    {viewerDiagnostics.shadowsEnabled ? "Enabled (soft)" : "Disabled"}
                  </p>
                </div>
                {viewerDiagnostics.depthShader ? (
                  <div className="border-t pt-2 mt-1">
                    <span className="text-xs font-medium text-muted-foreground">Depth Shader</span>
                    <p className="font-mono text-xs">
                      edge discard:{" "}
                      {viewerDiagnostics.depthShader.edgeDiscardEnabled ? "enabled" : "disabled"} ·
                      threshold: {viewerDiagnostics.depthShader.edgeThreshold.toFixed(2)}
                    </p>
                    <p className="font-mono text-xs">
                      texture: {viewerDiagnostics.depthShader.hasDepthTexture ? "active" : "none"} ·
                      displacement:{" "}
                      {viewerDiagnostics.depthShader.gpuDisplacementEnabled ? "gpu" : "mesh"}
                    </p>
                  </div>
                ) : null}
              </>
            ) : null}
          </>
        ) : (
          <p className="text-xs text-muted-foreground text-center">Camera not initialized</p>
        )}
      </div>
    </div>
  );
}
