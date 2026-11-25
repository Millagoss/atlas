/** Default SegFormer-B0 ADE20K ONNX model URL (Xenova web-optimized ONNX). */
export const DEFAULT_SEGMENTATION_MODEL = {
  onnxUrl:
    "https://huggingface.co/Xenova/segformer-b0-finetuned-ade-512-512/resolve/main/onnx/model.onnx",
} as const;

export const SEGMENTATION_INPUT_SIZE = 512;

/**
 * Canonical Atlas semantic labels produced by {@link SegFormerSegmentationProvider}.
 * Order defines the `classIndex` stored in `SemanticMask.classMap`.
 */
export const SEGFORMER_ATLAS_CLASSES = [
  "building",
  "sky",
  "ground",
  "vegetation",
  "wall",
  "floor",
  "window",
  "door",
  "roof",
  "fence",
  "road",
  "sidewalk",
  "water",
  "furniture",
  "object",
] as const;

const CLASS_TO_INDEX = new Map<string, number>(
  SEGFORMER_ATLAS_CLASSES.map((label, idx) => [label, idx]),
);

const OBJECT_INDEX = CLASS_TO_INDEX.get("object") ?? 14;

/**
 * Subset of ADE20K 150-class indices mapped to Atlas spatial categories.
 * Unmapped indices resolve to `"object"`.
 */
const ADE20K_INDEX_TO_LABEL: Readonly<Record<number, (typeof SEGFORMER_ATLAS_CLASSES)[number]>> = {
  0: "wall",
  1: "building",
  2: "sky",
  3: "floor",
  4: "vegetation", // tree
  5: "roof", // ceiling
  6: "road",
  7: "furniture", // bed
  8: "window",
  9: "ground", // grass
  10: "furniture", // cabinet
  11: "sidewalk",
  13: "ground", // earth
  14: "door",
  15: "furniture", // table
  17: "vegetation", // plant
  19: "furniture", // chair
  21: "water",
  23: "furniture", // sofa
  25: "building", // house
  26: "water", // sea
  28: "ground", // rug
  29: "ground", // field
  32: "fence",
  46: "ground", // sand
  48: "building", // skyscraper
  52: "road", // path
  60: "water", // river
  66: "vegetation", // flower
  72: "vegetation", // palm
  91: "ground", // dirt track
  94: "ground", // land
  109: "water", // swimming pool
  113: "water", // waterfall
  128: "water", // lake
};

/** Map an ADE20K class index (0..149) to an index in {@link SEGFORMER_ATLAS_CLASSES}. */
export function mapAde20kToAtlasClassIndex(adeClassIndex: number): number {
  const label = ADE20K_INDEX_TO_LABEL[adeClassIndex];
  if (!label) return OBJECT_INDEX;
  return CLASS_TO_INDEX.get(label) ?? OBJECT_INDEX;
}
