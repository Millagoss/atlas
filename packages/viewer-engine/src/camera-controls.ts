import {
  type PerspectiveCamera,
  Vector2,
  Vector3,
  Spherical,
  Box3,
  MathUtils,
  type Object3D,
} from "three";
import {
  computeFramingParams,
  type BoundingBoxDimensions,
  type FramingParams,
  type Vec3,
  DEFAULT_FRAMING_PHI,
  DEFAULT_FRAMING_THETA,
} from "./framing.js";

export interface CameraState {
  readonly position: { readonly x: number; readonly y: number; readonly z: number };
  readonly target: { readonly x: number; readonly y: number; readonly z: number };
  readonly distance: number;
  readonly fov: number;
  readonly boundingRadius: number | null;
  readonly boundingBox: BoundingBoxDimensions | null;
  readonly isTransitioning: boolean;
}

export type NavigationMode = "idle" | "orbiting" | "panning" | "zooming";

export type CameraPreset = "isometric" | "side" | "front" | "top";

export type NavigationEvent = "navigation-started" | "navigation-ended";

export type InteractionEvent =
  | "orbit-start"
  | "orbit-end"
  | "zoom"
  | "camera-reset"
  | "transition-start"
  | "transition-complete";

export type NavigationCallback = (event: NavigationEvent, mode: NavigationMode) => void;

/** Retained orbit limits — logged once on enable. */
export const ORBIT_LIMITS = {
  minPolarAngle: 0.05,
  maxPolarAngle: Math.PI - 0.05,
  minDistance: 0.1,
  maxDistance: 200,
  minAzimuth: null as number | null,
  maxAzimuth: null as number | null,
} as const;

const ORBIT_BUTTON = 0;
const PAN_BUTTON = 1;
const ORBIT_SPEED = 2.5;
const PAN_SPEED = 1.0;
const ZOOM_SPEED = 1.0;

const TRANSITION_DURATION_MS = 800;

interface CameraTransition {
  startRadius: number;
  startPhi: number;
  startTheta: number;
  startTarget: Vector3;
  endRadius: number;
  endPhi: number;
  endTheta: number;
  endTarget: Vector3;
  elapsed: number;
  duration: number;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function lerpScalar(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export class CameraControls {
  private camera: PerspectiveCamera;
  private domElement: HTMLElement;
  private target = new Vector3(0, 0, 0);
  private spherical = new Spherical();
  private enabled = false;
  private disposed = false;
  private lastFraming: FramingParams | null = null;
  private lastBoundingBox: BoundingBoxDimensions | null = null;
  private lastBoundingRadius: number | null = null;
  private sceneAdaptiveLimits: { minDistance: number; maxDistance: number } | null = null;

  private isDragging = false;
  private previousMouse = new Vector2();
  private currentMouse = new Vector2();
  private currentMode: NavigationMode = "idle";

  private transition: CameraTransition | null = null;
  private autoRotate = false;
  private autoRotateSpeed = 0.4;

  // Pre-allocated vectors for transition updates (avoid per-frame allocation)
  private readonly _transitionTarget = new Vector3();

  private onMouseDown: (event: MouseEvent) => void;
  private onMouseMove: (event: MouseEvent) => void;
  private onMouseUp: (event: MouseEvent) => void;
  private onWheel: (event: WheelEvent) => void;
  private onContextMenu: (event: Event) => void;

  private listeners = new Set<NavigationCallback>();

  constructor(camera: PerspectiveCamera, domElement: HTMLElement) {
    this.camera = camera;
    this.domElement = domElement;
    this.spherical.setFromVector3(new Vector3().subVectors(camera.position, this.target));

    this.onMouseDown = this.handleMouseDown.bind(this);
    this.onMouseMove = this.handleMouseMove.bind(this);
    this.onMouseUp = this.handleMouseUp.bind(this);
    this.onWheel = this.handleWheel.bind(this);
    this.onContextMenu = (e: Event) => {
      e.preventDefault();
    };
  }

  get mode(): NavigationMode {
    return this.currentMode;
  }

  get isTransitioning(): boolean {
    return this.transition !== null;
  }

  get cameraState(): CameraState {
    return {
      position: {
        x: roundTo(this.camera.position.x, 2),
        y: roundTo(this.camera.position.y, 2),
        z: roundTo(this.camera.position.z, 2),
      },
      target: {
        x: roundTo(this.target.x, 2),
        y: roundTo(this.target.y, 2),
        z: roundTo(this.target.z, 2),
      },
      distance: roundTo(this.spherical.radius, 2),
      fov: this.camera.fov,
      boundingRadius: this.lastBoundingRadius,
      boundingBox: this.lastBoundingBox,
      isTransitioning: this.isTransitioning,
    };
  }

  enable(): void {
    if (this.disposed || this.enabled) return;
    this.enabled = true;
    const el = this.domElement;
    el.addEventListener("mousedown", this.onMouseDown);
    el.addEventListener("wheel", this.onWheel, { passive: false });
    el.addEventListener("contextmenu", this.onContextMenu);
    console.log("[Atlas Viewer] Camera Initialized");
    console.log(
      "[Atlas Viewer] Orbit Limits Applied",
      JSON.stringify({
        minPolarAngle: ORBIT_LIMITS.minPolarAngle,
        maxPolarAngle: ORBIT_LIMITS.maxPolarAngle,
        minDistance: ORBIT_LIMITS.minDistance,
        maxDistance: ORBIT_LIMITS.maxDistance,
        azimuth: "unlimited",
      }),
    );
  }

  disable(): void {
    if (!this.enabled) return;
    this.endInteraction();
    const el = this.domElement;
    el.removeEventListener("mousedown", this.onMouseDown);
    el.removeEventListener("wheel", this.onWheel);
    el.removeEventListener("contextmenu", this.onContextMenu);
    this.enabled = false;
  }

  addListener(cb: NavigationCallback): void {
    this.listeners.add(cb);
  }

  removeListener(cb: NavigationCallback): void {
    this.listeners.delete(cb);
  }

  /**
   * Tick the transition forward by `deltaMs` milliseconds.
   * Called from the viewer render loop. Returns true while a transition is active.
   */
  update(deltaMs: number): boolean {
    let active = false;

    if (this.transition) {
      const t = this.transition;
      t.elapsed += deltaMs;
      const progress = Math.min(t.elapsed / t.duration, 1);
      const eased = easeInOutCubic(progress);

      this._transitionTarget.set(
        lerpScalar(t.startTarget.x, t.endTarget.x, eased),
        lerpScalar(t.startTarget.y, t.endTarget.y, eased),
        lerpScalar(t.startTarget.z, t.endTarget.z, eased),
      );
      this.target.copy(this._transitionTarget);

      this.spherical.radius = lerpScalar(t.startRadius, t.endRadius, eased);
      this.spherical.phi = lerpScalar(t.startPhi, t.endPhi, eased);
      this.spherical.theta = lerpScalar(t.startTheta, t.endTheta, eased);

      this.updateCameraFromSpherical();

      if (progress >= 1) {
        this.transition = null;
        console.log("[Atlas Viewer] Camera Transition Completed");
      } else {
        active = true;
      }
    } else if (this.autoRotate && this.currentMode === "idle") {
      this.spherical.theta += this.autoRotateSpeed * (deltaMs / 1000);
      this.updateCameraFromSpherical();
      active = true;
    }

    return active;
  }

  resetForScene(
    object: Object3D,
    boundsOverride?: { readonly min: Vec3; readonly max: Vec3 } | null,
    sparse = false,
  ): void {
    if (this.disposed) return;

    this.interruptTransition();

    let min: Vec3 | null = boundsOverride?.min ?? null;
    let max: Vec3 | null = boundsOverride?.max ?? null;
    if (!min || !max) {
      const box = new Box3().setFromObject(object);
      if (!box.isEmpty()) {
        min = { x: box.min.x, y: box.min.y, z: box.min.z };
        max = { x: box.max.x, y: box.max.y, z: box.max.z };
      }
    }

    let framing: FramingParams;

    if (!min || !max) {
      framing = {
        center: { x: 0, y: 0, z: 0 },
        size: { width: 1, height: 1, depth: 0.5 },
        distance: 5,
        phi: DEFAULT_FRAMING_PHI,
        theta: DEFAULT_FRAMING_THETA,
      };
    } else {
      const viewportAspect =
        this.domElement.clientWidth / Math.max(this.domElement.clientHeight, 1);
      framing = computeFramingParams(min, max, this.camera.fov, viewportAspect);
      if (sparse)
        framing = {
          ...framing,
          theta: 0,
          phi: Math.PI / 2,
          distance: this.sparseDistance(framing, viewportAspect),
        };
    }

    this.lastFraming = framing;
    this.lastBoundingBox = framing.size;
    this.lastBoundingRadius = computeBoundingRadius(framing.size);
    this.updateSceneAdaptiveLimits(framing);
    this.transitionToFraming(framing);

    console.log("[Atlas Viewer] Scene Framed");
    console.log("[Atlas Viewer] Orbit Target Updated");
  }

  resetCamera(): void {
    if (this.disposed) return;

    this.interruptTransition();

    if (this.lastFraming) {
      this.transitionToFraming(this.lastFraming);
    } else {
      this.target.set(0, 0, 0);
      this.spherical.set(5, DEFAULT_FRAMING_PHI, DEFAULT_FRAMING_THETA);
      this.updateCameraFromSpherical();
    }

    console.log("[Atlas Viewer] Camera Reset");
  }

  /**
   * Smoothly frame the camera onto an arbitrary 3D bounding box without
   * overwriting `lastFraming` (so `resetCamera()` still restores the full scene).
   */
  focusBounds(min: Vec3, max: Vec3, sparse = false): void {
    if (this.disposed) return;

    this.interruptTransition();

    const viewportAspect = this.domElement.clientWidth / Math.max(this.domElement.clientHeight, 1);
    const framing = computeFramingParams(
      min,
      max,
      this.camera.fov,
      viewportAspect,
      this.spherical.phi,
      this.spherical.theta,
    );

    const clampedDistance = MathUtils.clamp(
      sparse ? this.sparseDistance(framing, viewportAspect) : framing.distance,
      this.getEffectiveMinDistance(),
      this.getEffectiveMaxDistance(),
    );
    this.transitionToFraming({
      ...framing,
      distance: clampedDistance,
    });

    console.log("[Atlas Viewer] Camera Focused on Bounds");
  }

  private sparseDistance(framing: FramingParams, aspect: number): number {
    // Sparse reconstructions are normalized and can be much smaller than the image-scene minimum.
    const halfFov = Math.atan(
      Math.tan((this.camera.fov * Math.PI) / 360) * Math.min(1, Math.max(aspect, 0.01)),
    );
    return Math.max(
      ORBIT_LIMITS.minDistance,
      (1.15 * computeBoundingRadius(framing.size)) / Math.sin(halfFov),
    );
  }

  setPreset(preset: CameraPreset): void {
    if (this.disposed) return;
    this.interruptTransition();

    const radius = this.lastFraming?.distance ?? this.spherical.radius;
    const center = this.lastFraming?.center ?? { x: 0, y: 0, z: 0 };
    const DEG2RAD = Math.PI / 180;

    let phi: number;
    let theta: number;

    switch (preset) {
      case "isometric":
        phi = 65 * DEG2RAD;
        theta = 40 * DEG2RAD;
        break;
      case "side":
        phi = 78 * DEG2RAD;
        theta = 75 * DEG2RAD;
        break;
      case "front":
        phi = 90 * DEG2RAD;
        theta = 0;
        break;
      case "top":
        phi = 15 * DEG2RAD;
        theta = 0;
        break;
    }

    this.transitionToFraming({
      center,
      size: this.lastBoundingBox ?? { width: 1, height: 1, depth: 0.5 },
      distance: radius,
      phi,
      theta,
    });
    console.log(`[Atlas Viewer] Camera Preset Applied: ${preset}`);
  }

  setAutoRotate(enabled: boolean, speed = 0.4): void {
    this.autoRotate = enabled;
    this.autoRotateSpeed = speed;
  }

  isAutoRotating(): boolean {
    return this.autoRotate;
  }

  dispose(): void {
    this.disable();
    this.interruptTransition();
    this.listeners.clear();
    this.disposed = true;
  }

  private interruptTransition(): void {
    if (this.transition) {
      this.transition = null;
    }
  }

  private transitionToFraming(framing: FramingParams): void {
    this.transition = {
      startRadius: this.spherical.radius,
      startPhi: this.spherical.phi,
      startTheta: this.spherical.theta,
      startTarget: this.target.clone(),
      endRadius: framing.distance,
      endPhi: framing.phi,
      endTheta: framing.theta,
      endTarget: new Vector3(framing.center.x, framing.center.y, framing.center.z),
      elapsed: 0,
      duration: TRANSITION_DURATION_MS,
    };
    console.log("[Atlas Viewer] Camera Transition Started");
  }

  private updateSceneAdaptiveLimits(framing: FramingParams): void {
    const radius = computeBoundingRadius(framing.size);
    this.sceneAdaptiveLimits = {
      minDistance: Math.max(ORBIT_LIMITS.minDistance, radius * 0.3),
      maxDistance: Math.min(ORBIT_LIMITS.maxDistance, Math.max(framing.distance, radius * 10)),
    };
  }

  private getEffectiveMinDistance(): number {
    return this.sceneAdaptiveLimits?.minDistance ?? ORBIT_LIMITS.minDistance;
  }

  private getEffectiveMaxDistance(): number {
    return this.sceneAdaptiveLimits?.maxDistance ?? ORBIT_LIMITS.maxDistance;
  }

  private emit(event: NavigationEvent): void {
    for (const cb of this.listeners) {
      cb(event, this.currentMode);
    }
  }

  private startInteraction(mode: NavigationMode): void {
    if (this.currentMode === "idle") {
      this.currentMode = mode;
      this.interruptTransition();
      this.emit("navigation-started");
      console.log("[Atlas Viewer] User Interaction Started");
      if (mode === "orbiting") console.log("[Atlas Viewer] Orbit Start");
    } else {
      this.currentMode = mode;
    }
  }

  private endInteraction(): void {
    if (this.currentMode !== "idle") {
      const wasOrbiting = this.currentMode === "orbiting";
      this.currentMode = "idle";
      this.isDragging = false;
      this.emit("navigation-ended");
      if (wasOrbiting) console.log("[Atlas Viewer] Orbit End");
      console.log("[Atlas Viewer] User Interaction Ended");
    }
    window.removeEventListener("mousemove", this.onMouseMove);
    window.removeEventListener("mouseup", this.onMouseUp);
  }

  private handleMouseDown(event: MouseEvent): void {
    if (this.disposed || !this.enabled) return;

    event.preventDefault();
    this.isDragging = true;
    this.previousMouse.set(event.clientX, event.clientY);

    if (event.button === ORBIT_BUTTON) {
      this.startInteraction("orbiting");
    } else if (event.button === PAN_BUTTON) {
      this.startInteraction("panning");
    }

    window.addEventListener("mousemove", this.onMouseMove);
    window.addEventListener("mouseup", this.onMouseUp);
  }

  private handleMouseMove(event: MouseEvent): void {
    if (this.disposed || !this.enabled || !this.isDragging) return;

    this.currentMouse.set(event.clientX, event.clientY);
    const delta = new Vector2().subVectors(this.currentMouse, this.previousMouse);

    if (delta.lengthSq() === 0) return;

    const rect = this.domElement.getBoundingClientRect();
    const ndc = new Vector2((delta.x / rect.width) * 2, -(delta.y / rect.height) * 2);

    switch (this.currentMode) {
      case "orbiting":
        this.orbit(ndc);
        break;
      case "panning":
        this.pan(ndc);
        break;
    }

    this.previousMouse.copy(this.currentMouse);
  }

  private handleMouseUp(_event: MouseEvent): void {
    if (this.disposed || !this.enabled) return;
    this.endInteraction();
  }

  private handleWheel(event: WheelEvent): void {
    if (this.disposed || !this.enabled) return;

    event.preventDefault();
    this.interruptTransition();
    const wasIdle = this.currentMode === "idle";
    this.currentMode = "zooming";

    if (wasIdle) {
      this.emit("navigation-started");
      console.log("[Atlas Viewer] User Interaction Started");
    }
    console.log("[Atlas Viewer] Zoom");

    const delta = Math.sign(event.deltaY) * ZOOM_SPEED * 0.2;
    this.spherical.radius += delta;
    this.spherical.radius = MathUtils.clamp(
      this.spherical.radius,
      this.getEffectiveMinDistance(),
      this.getEffectiveMaxDistance(),
    );
    this.updateCameraFromSpherical();

    if (!this.zoomTimeout) {
      this.zoomTimeout = window.setTimeout(() => {
        this.zoomTimeout = null;
        if (this.currentMode === "zooming") {
          this.currentMode = "idle";
          this.emit("navigation-ended");
          console.log("[Atlas Viewer] User Interaction Ended");
        }
      }, 300);
    } else {
      clearTimeout(this.zoomTimeout);
      this.zoomTimeout = window.setTimeout(() => {
        this.zoomTimeout = null;
        if (this.currentMode === "zooming") {
          this.currentMode = "idle";
          this.emit("navigation-ended");
          console.log("[Atlas Viewer] User Interaction Ended");
        }
      }, 300);
    }
  }

  private zoomTimeout: number | null = null;

  private orbit(delta: Vector2): void {
    this.spherical.theta -= delta.x * ORBIT_SPEED;
    this.spherical.phi -= delta.y * ORBIT_SPEED;
    this.spherical.phi = MathUtils.clamp(
      this.spherical.phi,
      ORBIT_LIMITS.minPolarAngle,
      ORBIT_LIMITS.maxPolarAngle,
    );
    this.updateCameraFromSpherical();
  }

  private pan(delta: Vector2): void {
    const distance = this.camera.position.distanceTo(this.target);
    const panDelta = new Vector3(delta.x, delta.y, 0).multiplyScalar(distance * PAN_SPEED);

    const right = new Vector3();
    const up = new Vector3();
    const forward = new Vector3().subVectors(this.target, this.camera.position).normalize();
    right.crossVectors(forward, this.camera.up).normalize();
    up.crossVectors(right, forward).normalize();

    const offset = new Vector3()
      .addScaledVector(right, -panDelta.x)
      .addScaledVector(up, -panDelta.y);

    this.target.add(offset);
    this.camera.position.add(offset);
    this.spherical.setFromVector3(new Vector3().subVectors(this.camera.position, this.target));
  }

  private updateCameraFromSpherical(): void {
    const position = new Vector3().setFromSpherical(this.spherical).add(this.target);
    this.camera.position.copy(position);
    this.camera.lookAt(this.target);
  }
}

function computeBoundingRadius(size: BoundingBoxDimensions): number {
  return (
    Math.sqrt(size.width * size.width + size.height * size.height + size.depth * size.depth) / 2
  );
}

function roundTo(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}
