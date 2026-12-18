// Local proof runner. Use the same scene engine as Studio, without a browser or GPU.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assembleVideoObjects } from "../../packages/scene-engine/src/video-objects.ts";

const [root, radius, minimum] = process.argv.slice(2).filter((arg) => arg !== "--studio");
if (!root || !radius)
  throw new Error("Expected replay directory and neighbor radius in scene units");
const read = (name) => readFileSync(join(root, name));
const {
  dimensions: [width, height],
  count,
  sha256,
  linksHash,
  mode,
  frames,
} = JSON.parse(read("manifest.json"));
const geometry = read("scene.splat");
const bytes = read("links.bin");
if (
  createHash("sha256").update(geometry).digest("hex") !== sha256 ||
  createHash("sha256").update(bytes).digest("hex") !== linksHash ||
  geometry.length !== 32 * count ||
  bytes.length !== 12 * count
) {
  throw new Error("Replay geometry or link rows do not match manifest");
}
const xyz = new Float32Array(3 * count);
const links = new Uint32Array(3 * count);
for (let i = 0; i < count; i++) {
  for (let j = 0; j < 3; j++) {
    xyz[3 * i + j] = geometry.readFloatLE(i * 32 + j * 4);
    links[3 * i + j] = bytes.readUInt32LE(i * 12 + j * 4);
  }
}
const digest = createHash("sha256");
const masks = frames.map((_, requestIndex) => {
  const data = read(String(requestIndex) + ".bin");
  digest.update(data);
  return {
    requestIndex,
    width,
    height,
    labels: data.subarray(0, width * height),
    scores: data.subarray(width * height),
  };
});
const start = performance.now();
const { objects, membership } = assembleVideoObjects(
  xyz,
  links,
  masks,
  Number(radius),
  sha256,
  Number(minimum ?? 3),
);
const processingTime = Math.round(performance.now() - start);
const output = Buffer.alloc(2 * count);
membership.forEach((id, i) => output.writeUInt16LE(id, 2 * i));
writeFileSync(join(root, "membership.bin"), output);
const json = JSON.stringify(objects, null, 2);
writeFileSync(join(root, "objects.json"), json);
writeFileSync(join(root, "assembly.sha256"), digest.update(output).update(json).digest("hex"));
// Explicit opt-in. Only opaque, isotropic sparse chair tracks have a Studio renderer.
if (process.argv.includes("--studio")) {
  if (mode !== "sparse" || objects.some((obj) => obj.label !== 19))
    throw new Error("Studio v1 requires sparse geometry and chair-only evidence");
  const meta = Buffer.from(
    JSON.stringify({
      width,
      height,
      frames,
      sha256,
      count,
      processingTime,
      objects: objects.map(({ id, count, views, agreement }) => ({ id, count, views, agreement })),
    }),
  );
  const header = Buffer.alloc(12);
  header.write("ATLASS01");
  header.writeUInt32LE(meta.length, 8);
  const body = Buffer.concat([header, meta, geometry, output]);
  writeFileSync(
    join(root, "scene.atlas"),
    Buffer.concat([body, createHash("sha256").update(body).digest()]),
  );
}
console.log(
  objects.map(({ id, label, count, views, agreement }) => ({
    id: id.slice(64),
    label,
    count,
    views,
    agreement,
  })),
);
