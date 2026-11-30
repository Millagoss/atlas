declare module "@mkkellogg/gaussian-splats-3d" {
  import type { Box3, Group, Mesh } from "three";

  export const SceneFormat: {
    readonly Splat: number;
    readonly KSplat: number;
    readonly Ply: number;
    readonly Spz: number;
  };

  export const SceneRevealMode: {
    readonly Default: number;
    readonly Gradual: number;
    readonly Instant: number;
  };

  export interface SplatMesh extends Mesh {
    getSplatCount(includeSinceLastBuild?: boolean): number;
    computeBoundingBox(applySceneTransforms?: boolean, sceneIndex?: number): Box3;
  }

  export interface DropInViewerOptions {
    readonly sharedMemoryForWorkers?: boolean;
    readonly gpuAcceleratedSort?: boolean;
    readonly integerBasedSort?: boolean;
    readonly showLoadingUI?: boolean;
    readonly sceneRevealMode?: number;
    readonly antialiased?: boolean;
    readonly sphericalHarmonicsDegree?: number;
  }

  export interface AddSplatSceneOptions {
    readonly format?: number;
    readonly splatAlphaRemovalThreshold?: number;
    readonly showLoadingUI?: boolean;
    readonly progressiveLoad?: boolean;
    readonly position?: readonly [number, number, number];
    readonly rotation?: readonly [number, number, number, number];
    readonly scale?: readonly [number, number, number];
  }

  export class DropInViewer extends Group {
    constructor(options?: DropInViewerOptions);
    readonly viewer?: {
      readonly sortRunning?: boolean;
      dispose(): Promise<void>;
    };
    splatMesh: SplatMesh | null;
    addSplatScene(path: string, options?: AddSplatSceneOptions): Promise<void>;
    dispose(): Promise<void>;
  }
}
