import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  BoxGeometry,
  DoubleSide,
  FrontSide,
  Group,
  Mesh,
  MeshNormalMaterial,
  MeshStandardMaterial,
} from "three";
import { createSpatialScene } from "@atlas/shared";
import { validateSceneOrientation } from "../orientation.js";

const parseMock = vi.fn();
const loadMock = vi.fn();

vi.mock("three/examples/jsm/loaders/GLTFLoader.js", () => ({
  GLTFLoader: vi.fn().mockImplementation(() => ({
    parse: parseMock,
    load: loadMock,
  })),
}));

describe("GLB loader and orientation helpers", () => {
  beforeEach(() => {
    parseMock.mockReset();
    loadMock.mockReset();
  });

  it("extractGlbSource detects glbBytes or glbUrl", async () => {
    const { extractGlbSource } = await import("../glb.js");
    expect(extractGlbSource({})).toBeNull();
    expect(extractGlbSource({ glbUrl: "blob:room" })).toEqual({
      glbBytes: null,
      glbUrl: "blob:room",
    });
    const bytes = new Uint8Array([1, 2, 3]);
    expect(extractGlbSource({ glbBytes: bytes })).toEqual({
      glbBytes: bytes,
      glbUrl: null,
    });
  });

  it("loadGlbModel parses bytes, tags original materials, and sets DoubleSide on vertex-colored meshes", async () => {
    const { GLB_ORIGINAL_MATERIAL_KEY, loadGlbModel, resolveGlbViewModeMaterial } =
      await import("../glb.js");

    const group = new Group();
    const geometry = new BoxGeometry(1, 1, 1);
    geometry.setAttribute("color", geometry.getAttribute("position"));
    const material = new MeshStandardMaterial({ side: FrontSide, vertexColors: true });
    const mesh = new Mesh(geometry, material);
    group.add(mesh);

    parseMock.mockImplementation((_buf, _path, onLoad: (gltf: { scene: Group }) => void) => {
      onLoad({ scene: group });
    });

    const loaded = await loadGlbModel({ glbBytes: new Uint8Array([0x67, 0x6c, 0x54, 0x46]) });
    expect(loaded).toBe(group);
    expect(material.side).toBe(DoubleSide);
    expect(material.metalness).toBe(0);
    expect(material.roughness).toBe(0.95);
    expect(mesh.userData[GLB_ORIGINAL_MATERIAL_KEY]).toBe(material);

    expect(resolveGlbViewModeMaterial(material, "textured")).toBe(material);
    expect(resolveGlbViewModeMaterial(material, "normals")).toBeInstanceOf(MeshNormalMaterial);
    const wire = resolveGlbViewModeMaterial(material, "wireframe") as MeshStandardMaterial;
    expect(wire.wireframe).toBe(true);
    expect(wire).not.toBe(material);
  });

  it("validateSceneOrientation passes for reconstructed GLB scenes without 2D aspect checks", () => {
    const scene = createSpatialScene({
      mimeType: "application/json",
      dimensions: { width: 1280, height: 720 },
      root: { id: "root", name: "root", kind: "root", children: [] },
      metadata: {
        glbUrl: "blob:room-glb",
        meshBoundsMin: { x: -2, y: -1, z: -2 },
        meshBoundsMax: { x: 2, y: 1.5, z: 2 },
      },
    });

    const result = validateSceneOrientation(scene);
    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([]);
  });
});
