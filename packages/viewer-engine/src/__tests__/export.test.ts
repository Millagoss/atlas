import { describe, it, expect, vi, beforeEach } from "vitest";
import { Group, Mesh } from "three";

const parseMock = vi.fn();

vi.mock("three/examples/jsm/exporters/GLTFExporter.js", () => ({
  GLTFExporter: vi.fn().mockImplementation(() => ({
    parse: parseMock,
  })),
}));

describe("exportSceneGroupToGLB (P3.8)", () => {
  beforeEach(() => {
    parseMock.mockReset();
  });

  it("excludes transient selection and measurement helpers and restores scene children", async () => {
    const { exportSceneGroupToGLB } = await import("../export.js");

    const sceneGroup = new Group();
    sceneGroup.name = "atlas-root";
    const mesh = new Mesh();
    mesh.name = "depth-field";
    const selHelper = new Mesh();
    selHelper.name = "selection-helper";
    const measHelper = new Mesh();
    measHelper.name = "measurement-helper";

    sceneGroup.add(mesh, selHelper, measHelper);

    const expectedBuffer = new Uint8Array([1, 2, 3, 4]).buffer;
    parseMock.mockImplementation((root: Group, onDone: (res: ArrayBuffer) => void) => {
      const exportedNames = root.children.map((c) => c.name);
      expect(exportedNames).toEqual(["depth-field"]);
      onDone(expectedBuffer);
    });

    const buffer = await exportSceneGroupToGLB(sceneGroup);
    expect(buffer).toBe(expectedBuffer);
    expect(sceneGroup.children.map((c) => c.name)).toEqual([
      "selection-helper",
      "measurement-helper",
      "depth-field",
    ]);
  });
});
