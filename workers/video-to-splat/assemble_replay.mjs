// Local proof runner. Use the same scene engine as Studio, without a browser or GPU.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assembleVideoObjects, roomLabels } from "../../packages/scene-engine/src/video-objects.ts";

const args = process.argv.slice(2);
const room = args.includes("--room");
const [root, radius, minimum] = args.filter((arg) => !arg.startsWith("--"));
const holdout = args.find((arg) => arg.startsWith("--holdout="))?.slice(10);
const prefix = room ? "room." : "";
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
  timestampsMs,
} = JSON.parse(read("manifest.json"));
const evidence = room ? JSON.parse(read("room.json")) : null;
if (
  room &&
  (evidence.geometryHash !== sha256 ||
    evidence.masks.length !== frames.length ||
    !/^[0-9a-f]{64}$/.test(evidence.modelHash))
)
  throw new Error("Room evidence does not match this recording");
const excluded = holdout === undefined ? [] : holdout.split(",").map(Number);
if (
  holdout !== undefined &&
  (!room ||
    !/^\d+(,\d+)+$/.test(holdout) ||
    new Set(excluded).size !== excluded.length ||
    excluded.some((i) => i >= frames.length) ||
    frames.length - excluded.length < 2 ||
    args.includes("--studio"))
)
  throw new Error("Use distinct --holdout=2,5 view indices with --room and without --studio");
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
if (excluded.length) digest.update(JSON.stringify(excluded));
const masks = frames.map((_, requestIndex) => {
  const data = read(String(requestIndex) + "." + prefix + "bin");
  if (room && createHash("sha256").update(data).digest("hex") !== evidence.masks[requestIndex])
    throw new Error("Stale room masks. Run room labeling again.");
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
  masks.filter((m) => !excluded.includes(m.requestIndex)),
  Number(radius),
  sha256,
  Number(minimum ?? 3),
  room ? roomLabels : undefined,
);
const processingTime = Math.round(performance.now() - start);
const output = Buffer.alloc(2 * count);
membership.forEach((id, i) => output.writeUInt16LE(id, 2 * i));
const target = excluded.length ? "heldout." : prefix;
writeFileSync(join(root, target + "membership.bin"), output);
const json = JSON.stringify(objects, null, 2);
writeFileSync(join(root, target + "objects.json"), json);
writeFileSync(
  join(root, target + "assembly.sha256"),
  digest.update(output).update(json).digest("hex"),
);
if (excluded.length) writeFileSync(join(root, "heldout.views.json"), JSON.stringify(excluded));
// Keep the v1 chair package readable by older Studio versions.
if (process.argv.includes("--studio")) {
  if (mode !== "sparse" || (!room && objects.some((obj) => obj.label !== 19)))
    throw new Error("Studio v1 requires sparse geometry and chair-only evidence");
  const meta = Buffer.from(
    JSON.stringify({
      width,
      height,
      frames,
      sha256,
      count,
      processingTime,
      ...(room && { modelHash: evidence.modelHash, timestampsMs }),
      objects: objects.map(({ id, count, views, agreement, label }) => ({
        id,
        count,
        views,
        agreement,
        ...(room && { label }),
      })),
    }),
  );
  const header = Buffer.alloc(12);
  header.write(room ? "ATLASS02" : "ATLASS01");
  header.writeUInt32LE(meta.length, 8);
  const body = Buffer.concat([header, meta, geometry, output]);
  writeFileSync(
    join(root, prefix + "scene.atlas"),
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
