# RFC-101 · Replaying a room scan

**Result** Atlas found both red-cushioned chairs automatically in the local eight-view replay. The same model on whole 720 × 405 frames missed the left chair and produced two groups on the sofa. Validation on optimized Standard GPU splats remains open.

## Automatic scan

The new run used the whole image for feature tracking. It withheld every fifth surviving track from camera fitting. Neither the recording nor the model used the hand-marked evaluation boxes. Both labeling runs used the same geometry, camera estimates, neighborhood radius and minimum group size.

| Check                | Observation                                                                                                                                                                                                                             |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Geometry             | 2,778 of 2,786 exported points had links to at least two views. On 558 withheld tracks the median error was 0.46 pixels and the 90th percentile was 2.17 pixels at 1920 × 1080.                                                         |
| Alignment            | 95 of 95 sampled links matched. Reprojecting those same points into six intermediate views produced 570 of 570 matches.                                                                                                                 |
| Whole-frame baseline | Three groups, with two on the sofa. The identity check failed.                                                                                                                                                                          |
| Automatic tiles      | One left group of 26 points supported by seven views and one right group of 56 supported by eight. In each view a majority of each group's projections landed in its matching cushion rectangle. None landed in the opposite rectangle. |
| Sensitivity          | The identity check passed at radii 0.035, 0.040, 0.045, 0.050, 0.055 and 0.065. A radius of 0.025 split the right chair.                                                                                                                |

Each whole-frame pass proposes overlapping 512-pixel windows in the higher-resolution source. Atlas runs up to six extra passes per frame, preferring confident predictions near tile centers. Background can override a false chair prediction. Each pixel contributes at most one vote per camera. The trial used 47 extra passes across eight frames. If the first pass finds no chair evidence anywhere nearby, no window is proposed there.

These settings were developed on one clip. The checks use static, visible cushion interiors and repeated projections. They do not establish room-wide chair counts, silhouette accuracy or performance on other rooms. The optional replay stores full-resolution analysis frames locally, never in the GPU request.

## Earlier manual crop experiment

Of the 50 sampled links, 43 came from one view. To check the rest of the camera path, the replay also projected the same 22 left and 28 right cushion landmarks into **each of six intermediate views**. All 300 projections landed inside the matching rectangles. These are repeated observations of 50 points. They do not measure object detection accuracy.

| Test                                                              | Result                                                                                                                                                                           |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Alignment on features excluded from camera fitting                | 509 tracked points × 6 intermediate frames. Median error 0.52 pixels, 90th percentile 1.79 pixels on a 1920 × 1080 analysis grid.                                                |
| Correspondences                                                   | 897 of 901 exported points had at least two visible views. All 50 tested links from cushion interiors landed in the corresponding hand-marked rectangle in an intermediate view. |
| Manual masks, both chairs given class 19                          | Two groups with 44 and 50 points.                                                                                                                                                |
| SegFormer on 720 × 405 JPEGs                                      | Three groups. One covered the right chair and two covered parts of the sofa. The left chair was missed.                                                                          |
| SegFormer on a 512 × 330 region from the higher-resolution source | Two groups with 20 and 58 points, supported by five and seven views. The region was fixed across views and contained both chairs, a table and part of the sofa.                  |

This single-clip check measures alignment and feasibility. The rectangles cover the cushions, not the full chair silhouettes. The two model runs differ in framing and source resolution. Neither group count nor vote agreement is a general accuracy estimate. The chair-only model probe discards other labels as unknown. Test more classes before exposing agreement as a product metric.

## Reproduce locally

Use Python 3.12 with NumPy, Pydantic, Pillow, OpenCV (tested with `opencv-python-headless==4.11.0.86`) and `onnxruntime==1.22.1` for the CPU probe. Use Node 24 to import the TypeScript scene engine directly. Use the model URL in [Atlas's SegFormer configuration](../../packages/ai-engine/src/segformer/constants.ts). Keep clips, masks and replay outputs in private, ignored storage. The local recorder writes keyframes and high-resolution crops to disk.

From the repository root, set PowerShell variables `$clip` and `$model` to the video path and local ONNX model path. Choose a fresh directory for each recording. No annotations are needed for recognition.

```powershell
$worker = 'workers/video-to-splat'
$run = '.turbo/rfc101/room'
python "$worker/alignment_replay.py" $run --video $clip
python "$worker/alignment_replay.py" $run --model $model --tiles
node "$worker/assemble_replay.mjs" $run 0.045 12
```

Inspect `tiles.json` for the selected windows. Omit `--tiles` for the whole-frame baseline. For the old manual approach, make a separate recording with `--roi X Y WIDTH HEIGHT` on the 1920-long-edge grid and label with `--crop`. Automatic refinement rejects recordings with a manually chosen region.

Run `python "$worker/alignment_replay.py" $run --check-objects $boxes` after assembly to check identity against the same independent rectangles used by the geometry audit below. A strict pass requires one group per marked chair, a majority of member points in that chair's rectangle in every view and zero points in another rectangle. An assembly checksum rejects masks changed since the last assembly.

The last two arguments specify neighborhood radius in normalized scene units and minimum group size. These values are pilot settings for this sparse scan. Tune independently for denser geometry. Each labeling pass replaces the masks. Each assembly replaces `objects.json` and `membership.bin`. Save copies to compare passes. Zero indicates an unassigned splat. Other little-endian 16-bit entries identify objects in one-based array order. Row order always follows `scene.splat`.

For a human-mask baseline, use `--masks <directory>` instead of `--model`. Supply eight grayscale PNGs named `0.png` through `7.png`, matching the saved JPEG dimensions. Use zero for background and the same nonzero class ID for all instances of a class. Membership must be inferred across views.

For a geometry-only check, run `python "$worker/alignment_replay.py" $run --audit $boxes`. Supply a JSON array of eight arrays, each containing the same ordered list of visible object rectangles `[x0,y0,x1,y1]` in analysis coordinates. Mark them independently from image content. The audit selects first-view interior points, skips the two triangulation views and scores the first available intermediate link per point. Review `audit.json`. At least 50 checks and 90% matches are required for the link sample and 90% for each intermediate camera. Use disjoint boxes around static surfaces visible in every frame.

## Inspect a local sparse reconstruction

After recording and labeling a sparse chair replay, package it for Studio. Run from the repository root using Node 24.

```powershell
node "$worker/assemble_replay.mjs" $run 0.045 12 --studio
pnpm --filter @atlas/web dev
```

In [Studio](http://localhost:3009/studio), choose **Open replay** and select `scene.atlas` from the run directory. Open a trusted local file using localhost or HTTPS for browser hashing. Each colored point belongs to one chair. Click a point or choose a chair in the Outliner. Focus frames its observed extent. Reset restores the initial framing. The Inspector reports source frame numbers because the existing recordings lack timestamps. XYZ values use normalized scene units. Sparse observations cannot establish a chair's physical dimensions.

The reader checks the package digest, geometry hash, frame references and membership against the stable IDs, then computes bounds and centroids from the assigned points. It accepts opaque, isotropic sparse tracks with chair evidence only. Limits are 10 MiB per file, 1 MiB of metadata and 250,000 points. The checks detect accidental mismatches and do not authenticate the author.

The package includes colored geometry, per-point assignments, frame numbers and object summaries. Keep it private like the original recording. JSON export omits binary data. Raw SPLAT export contains geometry without assignments. Neither export replaces the replay. Opening a replay does not submit a worker job.

To exercise selection, filtering, JSON export, invalid file recovery, navigation and reset with an existing two-chair run, set `$env:ATLAS_TEST_REPLAY = (Resolve-Path "$run/scene.atlas").Path` and run `pnpm exec playwright test e2e/replay.spec.ts`. Keep local test artifacts out of version control.

## Multi-class room preview

The local room experiment keeps all 150 ADE20K predictions in contention. Only ten labels can win a group. Furniture covers bed, cabinet, table, chair and sofa. Door and window are structural objects. Wall, floor and ceiling are surface regions. The masks encode wall as 150 because zero means missing evidence. Each source view contributes at most one vote per point. The full frame supplies context. High-resolution chair tiles replace coarse chair decisions and can recover missed chairs.

Run the following on a fresh sparse recording or reuse a full-frame sparse run. New recordings save increasing presentation timestamps when the decoder provides them. Negative preroll times are clamped to zero. Older recordings still open with source frame numbers.

```powershell
python "$worker/alignment_replay.py" $run --model $model --tiles --room
node "$worker/assemble_replay.mjs" $run 0.045 12 --room --studio
python "$worker/alignment_replay.py" $run --room --check-objects $boxes
node "$worker/assemble_replay.mjs" $run 0.045 12 --room --holdout=2,5
python "$worker/alignment_replay.py" $run --room --check-objects $boxes --heldout
```

Use **Open replay** with `room.scene.atlas` in Studio or Sandbox. The check commands need independent chair rectangles. The other commands do not use annotations. Room masks and assemblies have separate filenames from chair-only results. The holdout command writes diagnostic files beginning with `heldout.` and leaves the full replay intact. Indices are zero-based positions in the recorded frame array.

### One-room results

The local CPU run used the same eight cameras, identical 2,786-point geometry and identical link bytes as the earlier chair-only run. The model file SHA-256 was `3e5c18a4be395f16646438d54c42377ddc202edfa33d5eced0c9506de75c44c2`. These are development results on the same clip.

| Voting views                      | First chair                                                           | Second chair                                                          | Strict identity check  |
| --------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------- | ---------------------- |
| All eight                         | 15 points, 7 supporting views, 86.7% mean vote agreement              | 31 points, 8 supporting views, 96.6% mean vote agreement              | Passed all eight views |
| Six, excluding frames 131 and 328 | 14 points, 11 and 14 inside the marked cushion on the excluded frames | 27 points, 15 and 17 inside the marked cushion on the excluded frames | Passed all eight views |

No chair point projected inside the other marked cushion. The excluded frames contributed to camera and geometry estimation. They supplied no semantic votes. This measures retention of the two identities on this scan. It cannot measure generalization to new rooms or full-mask accuracy. IDs depend on the exact set of member indices and can change between assemblies.

In the full run, competing labels reduced the accepted chair points from 82 to 46. The model assigned 1,131 points across ten object groups and nine surface regions, leaving 59.4% unassigned. Other candidates included cabinet, window, sofa, floor and wall. The table did not produce a qualifying group. Cabinet and wall fragments can describe portions of the same physical item. Only the two chair groups have independent annotations. Treat all other labels and counts as experimental.

### Downloads and verification

**Export JSON** writes `atlas.video-scene.v1` for video, including scene-space bounds, source references and the ordered object table for analyzed replays. It excludes raw geometry and runtime observations. **Export SPLAT** preserves the original rows. **Export membership** saves a binary companion for those exact rows. Use `readSparseMembership(fileBytes, splatBytes)` from `@atlas/scene-engine`. For point index `i`, a zero membership means unassigned. Otherwise resolve `objectIds[membership[i] - 1]` and look up that ID in the JSON.

The membership file starts with `ATLASM01`, a little-endian 32-bit JSON length, UTF-8 table, one unsigned little-endian 16-bit value per point, then a SHA-256 digest of all preceding bytes. The reader verifies the geometry hash, count, ordinals and IDs derived from each group's original indices. Keep all files private. Neither the JSON nor the companion contains the geometry needed to render the room alone.

For browser verification set `$env:ATLAS_TEST_ROOM = (Resolve-Path "$run/room.scene.atlas").Path` and run `pnpm exec playwright test e2e/replay.spec.ts`. The mixed-room test uses a timestamped room with a wall and a small chair. It compares the downloaded SPLAT byte for byte against the package and checks each exported membership count. Downloads are temporary unless you set `ATLAS_KEEP_REPLAY_EXPORTS=1`. The legacy test accepts a separate `ATLAS_TEST_REPLAY` path.

## What remains to prove

- The sparse mode estimates camera motion using an approximate focal length. End frames triangulate each point. The manual recording excludes the chosen region from camera fitting. Automatic recording holds out tracks across the whole frame. Intermediate observations still contribute to track consistency filtering.
- On a CUDA host with the existing splat worker dependencies, run the recording command with `--mode standard` in a fresh directory. This runs the worker's reconstruction function with eight frames, 400 steps and a 64,000-splat limit. Replay identical annotations, verify occlusion and compare the model runs. Only the local recorder requests camera metadata.
- The visibility approximation uses bounded circular footprints. Thin or translucent surfaces and closely spaced depths need review against rendered views. Studio picks the opaque point sprites used for sparse replays. Production splat picking, GLB membership and live provider responses remain separate work.
- Run `python -m unittest discover -s workers/video-to-splat -p test_alignment_replay.py`, `python -m unittest discover -s workers/video-to-splat -p test_correspondence.py` and `pnpm --filter @atlas/scene-engine exec vitest run src/__tests__/video-objects.test.ts` for the synthetic checks.

[Implementation plan](../rfcs/RFC-101-video-scene-objects.md)
