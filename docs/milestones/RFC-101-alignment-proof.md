# RFC-101 · Replaying a room scan

**Result** Two red-cushioned chairs stayed separate using one manually chosen crop across eight frames. Full-frame inference failed to distinguish the pair. The real clip test used sparse CPU geometry through Atlas's splat exporter. Validation on optimized Standard splats remains open.

## Observations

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

From the repository root, set PowerShell variables `$clip` and `$model` to the video path and local ONNX model path. Choose a fresh directory for each recording. The region is X, Y, width, height in a frame whose longest edge is 1920 pixels. Adjust it to the scene.

```powershell
$worker = 'workers/video-to-splat'
$run = '.turbo/rfc101/room'
python "$worker/alignment_replay.py" $run --video $clip --roi 1280 435 512 330
python "$worker/alignment_replay.py" $run --model $model
node "$worker/assemble_replay.mjs" $run 0.045 12
python "$worker/alignment_replay.py" $run --model $model --crop
node "$worker/assemble_replay.mjs" $run 0.045 12
```

The last two arguments specify neighborhood radius in normalized scene units and minimum group size. These values are pilot settings for this sparse scan. Tune independently for denser geometry. Each labeling pass replaces the masks. Each assembly replaces `objects.json` and `membership.bin`. Save copies to compare passes. Zero indicates an unassigned splat. Other little-endian 16-bit entries identify objects in one-based array order. Row order always follows `scene.splat`.

For a human-mask baseline, use `--masks <directory>` instead of `--model`. Supply eight grayscale PNGs named `0.png` through `7.png`, matching the saved JPEG dimensions. Use zero for background and the same nonzero class ID for all instances of a class. Membership must be inferred across views.

For a geometry-only check, run `python "$worker/alignment_replay.py" $run --audit $boxes`. Supply a JSON array of eight arrays, each containing the same ordered list of visible object rectangles `[x0,y0,x1,y1]` in analysis coordinates. Mark them independently from image content. The audit selects first-view interior points, skips the two triangulation views and scores the first available intermediate link per point. Review `audit.json`. At least 50 checks and 90% matches are required for the link sample and 90% for each intermediate camera. Use disjoint boxes around static surfaces visible in every frame.

## What remains to prove

- The sparse mode estimates camera motion using background feature tracks with an approximate focal length. End frames triangulate each point. Intermediate poses exclude the evaluation region. Those intermediate tracks still contribute to track consistency filtering.
- On a CUDA host with the existing splat worker dependencies, run the recording command with `--mode standard` in a fresh directory. This runs the worker's reconstruction function with eight frames, 400 steps and a 64,000-splat limit. Replay identical annotations, verify occlusion and compare the model runs. Only the local recorder requests camera metadata.
- The visibility approximation uses bounded circular footprints. Thin or translucent surfaces and closely spaced depths need review against rendered views. Automated crop selection and provider response negotiation are separate work.
- Run `python -m unittest discover -s workers/video-to-splat -p test_correspondence.py` and `pnpm --filter @atlas/scene-engine exec vitest run src/__tests__/video-objects.test.ts` for the synthetic checks.

[Implementation plan](../rfcs/RFC-101-video-scene-objects.md)
