import { describe, it, expect } from "vitest";
import {
  createSceneAnalysisAsset,
  type AnalyzedSemanticRegion,
  type Dimensions,
  type SceneAnalysisAsset,
  type SceneObjectCategory,
} from "@atlas/shared";
import {
  categorizeSemanticLabel,
  DefaultSceneObjectAssembler,
  createSceneObjectAssembler,
  GroupedSceneObjectAssembler,
  createGroupedSceneObjectAssembler,
} from "../index.js";

const DIMS: Dimensions = { width: 640, height: 480 };

const SAMPLE_REGION_1: AnalyzedSemanticRegion = {
  id: "sem-1:region:0:0",
  classIndex: 0,
  label: "building",
  componentIndex: 0,
  pixelCount: 100,
  coverage: 0.25,
  confidence: 0.95,
  bounds: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
  centroid: { x: 0.25, y: 0.4 },
  depth: { min: 0.1, max: 0.8, mean: 0.45 },
};

const SAMPLE_REGION_2: AnalyzedSemanticRegion = {
  id: "sem-1:region:1:0",
  classIndex: 1,
  label: "tree",
  componentIndex: 0,
  pixelCount: 50,
  coverage: 0.15,
  confidence: 0.88,
  bounds: { x: 0.5, y: 0.3, width: 0.2, height: 0.5 },
  centroid: { x: 0.6, y: 0.55 },
  depth: { min: 0.2, max: 0.6, mean: 0.35 },
};

const SAMPLE_REGION_3: AnalyzedSemanticRegion = {
  id: "sem-1:region:1:1",
  classIndex: 1,
  label: "trees",
  componentIndex: 1,
  pixelCount: 40,
  coverage: 0.1,
  confidence: 0.82,
  bounds: { x: 0.7, y: 0.2, width: 0.2, height: 0.4 },
  centroid: { x: 0.8, y: 0.4 },
  depth: { min: 0.3, max: 0.7, mean: 0.5 },
};

function makeAnalysis(
  regions: readonly AnalyzedSemanticRegion[] = [SAMPLE_REGION_1],
  id = "analysis-1",
): SceneAnalysisAsset {
  return createSceneAnalysisAsset({
    mimeType: "application/json",
    dimensions: DIMS,
    id,
    sourceImageId: "img-1",
    sourceDepthId: "depth-1",
    sourceSemanticId: "sem-1",
    regions,
    processingTime: 10,
  });
}

describe("categorizeSemanticLabel", () => {
  it("maps every required label to its canonical category", () => {
    const expectations: Record<string, SceneObjectCategory> = {
      // structure
      building: "structure",
      house: "structure",
      garage: "structure",
      roof: "structure",
      ceiling: "structure",
      wall: "structure",
      floor: "structure",
      window: "structure",
      door: "structure",
      fence: "structure",
      // furniture
      furniture: "furniture",
      sofa: "furniture",
      chair: "furniture",
      table: "furniture",
      bed: "furniture",
      // terrain
      ground: "terrain",
      grass: "terrain",
      soil: "terrain",
      sand: "terrain",
      // vegetation
      vegetation: "vegetation",
      tree: "vegetation",
      trees: "vegetation",
      bush: "vegetation",
      shrub: "vegetation",
      plant: "vegetation",
      // water
      water: "water",
      pool: "water",
      "swimming pool": "water",
      // infrastructure
      road: "infrastructure",
      driveway: "infrastructure",
      sidewalk: "infrastructure",
      path: "infrastructure",
      // sky
      sky: "sky",
    };

    for (const [label, expectedCategory] of Object.entries(expectations)) {
      expect(categorizeSemanticLabel(label)).toBe(expectedCategory);
    }
  });

  it("handles whitespace trimming and uppercase normalization", () => {
    expect(categorizeSemanticLabel("  BUILDING  ")).toBe("structure");
    expect(categorizeSemanticLabel("\tGrass\n")).toBe("terrain");
    expect(categorizeSemanticLabel("  Swimming Pool  ")).toBe("water");
    expect(categorizeSemanticLabel("TREE")).toBe("vegetation");
    expect(categorizeSemanticLabel("  RoAd ")).toBe("infrastructure");
    expect(categorizeSemanticLabel(" SKY ")).toBe("sky");
  });

  it("maps empty and unknown labels to unknown", () => {
    expect(categorizeSemanticLabel("")).toBe("unknown");
    expect(categorizeSemanticLabel("   ")).toBe("unknown");
    expect(categorizeSemanticLabel("alien")).toBe("unknown");
    expect(categorizeSemanticLabel("car")).toBe("unknown");
    expect(categorizeSemanticLabel("person")).toBe("unknown");
  });
});

describe("SceneObjectAssembler", () => {
  it("factory returns a DefaultSceneObjectAssembler", () => {
    const assembler = createSceneObjectAssembler();
    expect(assembler).toBeInstanceOf(DefaultSceneObjectAssembler);
  });

  it("assembles one region into one Scene Object with exact field copying", async () => {
    const assembler = createSceneObjectAssembler();
    const analysis = makeAnalysis([SAMPLE_REGION_1]);

    const collection = await assembler.assemble(analysis);

    expect(collection.type).toBe("scene-objects");
    expect(collection.objectCount).toBe(1);
    expect(collection.objects).toHaveLength(1);

    const obj = collection.objects[0];
    expect(obj).toBeDefined();
    if (!obj) throw new Error("expected object");

    expect(obj.id).toBe("analysis-1:object:0:0");
    expect(obj.category).toBe("structure");
    expect(obj.label).toBe("building");
    expect(obj.regionIds).toEqual(["sem-1:region:0:0"]);
    expect(obj.confidence).toBe(0.95);
    expect(obj.coverage).toBe(0.25);
    expect(obj.bounds).toEqual({ x: 0.1, y: 0.2, width: 0.3, height: 0.4 });
    expect(obj.centroid).toEqual({ x: 0.25, y: 0.4 });
    expect(obj.depth).toEqual({ min: 0.1, max: 0.8, mean: 0.45 });
  });

  it("assembles multiple regions and preserves deterministic order", async () => {
    const assembler = createSceneObjectAssembler();
    const analysis = makeAnalysis([SAMPLE_REGION_1, SAMPLE_REGION_2, SAMPLE_REGION_3]);

    const collection = await assembler.assemble(analysis);

    expect(collection.objectCount).toBe(3);
    expect(collection.objects).toHaveLength(3);

    expect(collection.objects[0]?.id).toBe("analysis-1:object:0:0");
    expect(collection.objects[0]?.label).toBe("building");
    expect(collection.objects[0]?.category).toBe("structure");

    expect(collection.objects[1]?.id).toBe("analysis-1:object:1:0");
    expect(collection.objects[1]?.label).toBe("tree");
    expect(collection.objects[1]?.category).toBe("vegetation");

    expect(collection.objects[2]?.id).toBe("analysis-1:object:1:1");
    expect(collection.objects[2]?.label).toBe("trees");
    expect(collection.objects[2]?.category).toBe("vegetation");
  });

  it("generates deterministic object ids using classIndex and componentIndex", async () => {
    const assembler = createSceneObjectAssembler();
    const analysis = makeAnalysis([SAMPLE_REGION_2], "custom-analysis-id");

    const collection = await assembler.assemble(analysis);

    expect(collection.objects[0]?.id).toBe("custom-analysis-id:object:1:0");
  });

  it("propagates complete lineage from the analysis asset", async () => {
    const assembler = createSceneObjectAssembler();
    const analysis = makeAnalysis([SAMPLE_REGION_1]);

    const collection = await assembler.assemble(analysis);

    expect(collection.sourceImageId).toBe("img-1");
    expect(collection.sourceDepthId).toBe("depth-1");
    expect(collection.sourceSemanticId).toBe("sem-1");
    expect(collection.sourceAnalysisId).toBe(analysis.id);
    expect(collection.dimensions).toEqual(DIMS);
    expect(collection.processingTime).toBeGreaterThanOrEqual(0);
  });

  it("handles empty analysis asset correctly", async () => {
    const assembler = createSceneObjectAssembler();
    const analysis = makeAnalysis([]);

    const collection = await assembler.assemble(analysis);

    expect(collection.type).toBe("scene-objects");
    expect(collection.objectCount).toBe(0);
    expect(collection.objects).toHaveLength(0);
    expect(collection.sourceAnalysisId).toBe(analysis.id);
  });

  it("preserves input immutability and owns independent nested output", async () => {
    const assembler = createSceneObjectAssembler();
    const analysis = makeAnalysis([SAMPLE_REGION_1]);

    const collection = await assembler.assemble(analysis);

    // Verify input was not mutated
    expect(analysis.regions).toHaveLength(1);
    expect(analysis.regions[0]?.bounds.x).toBe(0.1);

    // Verify output immutability
    expect(Object.isFrozen(collection)).toBe(true);
    expect(Object.isFrozen(collection.objects)).toBe(true);
    expect(Object.isFrozen(collection.objects[0])).toBe(true);
    expect(Object.isFrozen(collection.objects[0]?.bounds)).toBe(true);
    expect(Object.isFrozen(collection.objects[0]?.centroid)).toBe(true);
    expect(Object.isFrozen(collection.objects[0]?.depth)).toBe(true);
    expect(Object.isFrozen(collection.objects[0]?.regionIds)).toBe(true);

    // Verify independent copies
    expect(collection.objects[0]?.bounds).not.toBe(SAMPLE_REGION_1.bounds);
    expect(collection.objects[0]?.centroid).not.toBe(SAMPLE_REGION_1.centroid);
    expect(collection.objects[0]?.depth).not.toBe(SAMPLE_REGION_1.depth);
  });
});

describe("GroupedSceneObjectAssembler (P3.7)", () => {
  it("groups adjacent same-category regions with compatible depth into a single SceneObject", async () => {
    const assembler = createGroupedSceneObjectAssembler({ maxGap: 0.05, maxDepthDelta: 0.2 });
    // SAMPLE_REGION_2 (tree, x:[0.5..0.7], meanDepth:0.35) and SAMPLE_REGION_3 (trees, x:[0.7..0.9], meanDepth:0.5)
    // share category "vegetation", touch at x=0.7, and |0.35 - 0.5| = 0.15 <= 0.2
    const analysis = makeAnalysis([SAMPLE_REGION_1, SAMPLE_REGION_2, SAMPLE_REGION_3]);

    const collection = await assembler.assemble(analysis);

    expect(collection.objectCount).toBe(2);
    const [building, vegetation] = collection.objects;
    expect(building).toBeDefined();
    expect(vegetation).toBeDefined();
    if (!building || !vegetation) return;

    expect(building.category).toBe("structure");
    expect(building.regionIds).toEqual([SAMPLE_REGION_1.id]);

    expect(vegetation.category).toBe("vegetation");
    expect(vegetation.label).toBe("tree"); // highest coverage (0.15 > 0.10)
    expect(vegetation.regionIds).toEqual([SAMPLE_REGION_2.id, SAMPLE_REGION_3.id]);
    expect(vegetation.bounds.x).toBeCloseTo(0.5);
    expect(vegetation.bounds.y).toBeCloseTo(0.2);
    expect(vegetation.bounds.width).toBeCloseTo(0.4);
    expect(vegetation.bounds.height).toBeCloseTo(0.6);
    expect(vegetation.depth.min).toBeCloseTo(0.2);
    expect(vegetation.depth.max).toBeCloseTo(0.7);
    expect(vegetation.coverage).toBeCloseTo(0.25);
  });

  it("does not group regions when depth delta exceeds maxDepthDelta", async () => {
    const assembler = new GroupedSceneObjectAssembler({ maxGap: 0.1, maxDepthDelta: 0.05 });
    const analysis = makeAnalysis([SAMPLE_REGION_2, SAMPLE_REGION_3]);

    const collection = await assembler.assemble(analysis);

    expect(collection.objectCount).toBe(2);
    expect(collection.objects[0]?.regionIds).toEqual([SAMPLE_REGION_2.id]);
    expect(collection.objects[1]?.regionIds).toEqual([SAMPLE_REGION_3.id]);
  });

  it("does not group regions when spatial gap exceeds maxGap", async () => {
    const farRegion: AnalyzedSemanticRegion = {
      ...SAMPLE_REGION_3,
      id: "sem-1:region:1:2",
      bounds: { x: 0.85, y: 0.2, width: 0.1, height: 0.2 },
    };
    const assembler = createGroupedSceneObjectAssembler({ maxGap: 0.05, maxDepthDelta: 0.5 });
    const analysis = makeAnalysis([SAMPLE_REGION_2, farRegion]);

    const collection = await assembler.assemble(analysis);

    expect(collection.objectCount).toBe(2);
  });

  it("respects matchMode='label' when grouping", async () => {
    const assembler = createGroupedSceneObjectAssembler({
      maxGap: 0.05,
      maxDepthDelta: 0.2,
      matchMode: "label",
    });
    // SAMPLE_REGION_2 has label "tree", SAMPLE_REGION_3 has label "trees"
    const analysis = makeAnalysis([SAMPLE_REGION_2, SAMPLE_REGION_3]);

    const collection = await assembler.assemble(analysis);

    expect(collection.objectCount).toBe(2);
  });
});
