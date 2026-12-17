# RFC-101 · Object-level intelligence for video reconstruction

**Proposed implementation plan · 17 December 2026**  
Atlas Studio and Sandbox · Gaussian splats and GLB meshes

Based on the local `codex/akash-video-worker` branch at `cb6d635` and the in-progress frame sampling, quality profile and pose refinement changes. Recheck those interfaces against the implementation branch before coding.

## 1. Product decision

**Build a layer of selectable 3D objects over the reconstruction Atlas already produces.** Let the GPU worker record which camera pixels saw each part of the finished model. Let the browser label those pixels with Atlas's existing SegFormer model. Combine multiple views in 3D and keep a lookup from each part of the model to its object.

Start with **Standard splats on Akash**, the current default format and the smallest configured profile. Use the existing synthetic rooms to develop both formats locally. Prove the method on real splats early, then add Quality, GLB and Modal parity. Keep the image pipeline and raw downloads compatible throughout.

| Decision point                                     | Evidence needed                                                                |            Estimated cumulative effort |
| -------------------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------: |
| Can Atlas connect pixels to the right surface?     | [One real room with hand-labeled views](#3-architecture-and-first-experiment)  |                      2–4 engineer-days |
| Can a user select two nearby chairs independently? | [Working Standard scan in Studio](#8-delivery-sequence)                        |                    14–24 engineer-days |
| Which formats are ready for preview?               | [Held-out quality, reliability and performance checks](#9-acceptance-criteria) | 19–34 engineer-days for the full scope |

### What a successful scan looks like

A user films a sofa, a table and two separated chairs. Studio opens the reconstructed room as soon as geometry is ready. As analysis finishes, the Outliner adds **Sofa**, **Table**, **Chair 1** and **Chair 2** where there is enough evidence. Clicking Chair 2 from either side selects the same entry. Focus frames its visible extent. The Inspector shows the supporting views, label agreement and 3D bounds. A click on the table in front of the chair selects the table.

The user can search, filter, inspect and export these objects. A failed analysis still leaves a viewable, downloadable room. A single ambiguous mass of chairs may remain unclassified. Wrong confident selections cost more trust than a missing label.

### V1 boundaries

- Target static indoor walkthroughs. Start with chairs, tables, sofas, beds, cabinets, doors and windows. Treat walls, floors and ceilings as **surface regions** in a separate group, excluded from furniture counts. Only enable classes that pass evaluation.
- An object is a set of observed triangles or Gaussian samples that share an identity within one reconstruction. Its bounds describe the observed portion. An ID survives orbiting, filtering, switching routes and exporting that artifact. A fresh reconstruction can generate different IDs.
- Keep lengths in **scene units**. Both exporters rescale the room. Physical dimensions require a separate calibration feature.
- Defer moving-object tracking, cross-scan matching, arbitrary text prompts, automatic room inventory claims, editable standalone meshes and photorealistic object removal. A selection alone cannot recover hidden surfaces.

## 2. What Atlas can reuse

| Existing code                                                                                                                                                                                                              | Keep                                                                                  | Gap to close                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| [Frame extraction](../../apps/web/app/ingestion/extract-video.ts) and [presets](../../apps/web/app/ingestion/constants.ts)                                                                                                 | JPEG frames, timestamps, size budgeting, sharpness and duplicate filtering for splats | Keep the final encoded frame order and dimensions. A worker can sample fewer frames again.                     |
| [Splat worker](../../workers/video-to-splat/splat_reconstruction.py)                                                                                                                                                       | VGGT cameras, training images, gsplat optimization, export filtering                  | Relate visible final splats to source pixels after optimization, pruning and sorting.                          |
| [GLB worker](../../workers/video-to-glb/reconstruction.py)                                                                                                                                                                 | VGGT depths, confidence, cameras, Open3D fusion and simplification                    | Relate final triangles to source pixels after simplification and the actual image preprocessing.               |
| [SegFormer provider](../../packages/ai-engine/src/segformer/provider.ts), [class mapping](../../packages/ai-engine/src/segformer/constants.ts) and [postprocessing](../../packages/ai-engine/src/segformer/postprocess.ts) | Cached ONNX session, WebGPU/WASM and pixel classification                             | Preserve fine labels before several classes become `furniture`. Reject synthetic fallback masks on real scans. |
| [Analysis](../../packages/scene-engine/src/analysis.ts), [objects](../../packages/scene-engine/src/objects.ts) and [builder](../../packages/scene-engine/src/builder.ts)                                                   | Connected components, category mapping and category/object hierarchy                  | Image grouping uses 2D proximity and normalized depth. Video needs shared 3D evidence across views.            |
| [Video stages](../../apps/web/app/ingestion/stages.ts) and [ingestion controller](../../apps/web/app/stores/useIngestion.ts)                                                                                               | Three existing reconstruction stages, registry and progress events                    | The scene currently has one mesh child. Add optional analysis after geometry succeeds.                         |
| [Viewer](../../packages/viewer-engine/src/viewer.ts) and [Studio](../../apps/web/app/components/studio/StudioLayout.tsx)                                                                                                   | Selection actions, camera framing, Outliner, Inspector and filters                    | Picking currently maps a mesh hit into image coordinates. Video needs surface membership and real 3D bounds.   |

Follow [RFC-100](RFC-100-spatial-intelligence-architecture.md) and the [package boundaries](../adr/ADR-0002-package-boundaries.md). Export new APIs from package roots. Keep React, Three.js and model-specific indices out of the shared object schema.

## 3. Architecture and first experiment

```text
Final sampled JPEGs and timestamps remain in the browser for this job
        │
        ├── Existing GPU job → final GLB or splat bytes → display immediately
        │                 └→ optional table of visible source pixels per triangle or splat
        │
        └── Selected JPEGs → SegFormer → label, score and region at each observed pixel
                                                  │
             Final geometry + pixel table ────────┘
                              ↓
             Combine votes → separate instances → verify against views
                              ↓
             3D object collection + membership lookup → Studio, Sandbox, JSON
```

**Why split the work here?** The worker already knows the cameras, image transforms and final geometry. Computing visibility there avoids shipping dense depth maps or rebuilding camera math in the browser. Browser inference reuses Atlas's ONNX implementation and avoids a second GPU job or uploading segmentation masks. The costs are an extra response payload, worker projection time and device-dependent browser latency. Measure all three before enabling by default.

**Prove alignment before building the UI.** Use one permitted room clip with a clearly separated chair pair, a table partly in front and distinctive edges. Save a development-only replay of the exact selected JPEGs, final geometry, projection links and configuration. Annotate visible silhouettes in several views. First run the fusion code with those human masks, then swap in SegFormer on the same bytes.

| Observation                              | Next action                                                                                                                       |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Human masks land on the wrong surface    | Fix frame indexing, pixel transforms, camera choice or export ordering before changing the model.                                 |
| Human masks align, model labels disagree | Check preprocessing and label mapping. Narrow the supported classes if needed.                                                    |
| Labels align, adjacent chairs become one | Inspect 3D connections and per-view region separation. Test a dedicated instance model only if the evidence cannot separate them. |
| Correct objects, wrong clicks            | Debug the picker's visibility and lookup order independently of inference.                                                        |

This experiment is the first deliverable. It distinguishes a geometry problem from a model problem without paying for a fresh reconstruction on every iteration.

## 4. Geometry-to-frame contract

### 4.1 Frame identity and coordinates

1. Assign `requestIndex` **after** deduplication, downscaling and final payload budgeting in `extract-video.ts`. Store the actual encoded width, height and timestamp alongside each frame. The existing `VideoAsset.dimensions` describes the source video.
2. Keep sending the ordered JPEG array. In both Python workers, carry the original array indices through frame caps and resampling. Return the effective indices and the subset used for labels. For example, a Quality request can send 24 frames to an Akash host capped at eight. Never join on the ordinal in the shorter list.
3. Choose up to eight distinct, overlapping views spread across the effective camera path for V1. Rank by visible coverage and viewpoint diversity. Deduplicate nearly identical poses. Record actual view count separately from requested profile. Use only these views to create links and run ONNX.
4. Define source coordinates as integer pixels in the oriented, submitted JPEG, origin at the top left. Track exact resize, crop, padding and pixel-center conventions. Reject observations outside valid image content. Keep the transforms in worker diagnostics for replay.
5. Define object space as the coordinates in the **exported asset**. Both workers flip Y and Z, then center and scale. GLB uses min/max bounds. Splats use the retained centers' 2nd and 98th percentiles. Save each export's exact transform during computation. Never infer it from viewer bounds or apply it twice.

### 4.2 Form observations from the finished geometry

For a candidate point in the worker's original world coordinates, compute `pCamera = R × pWorld + t`. Reject nonfinite values, nonpositive Z and points outside the image. Project with that view's intrinsics, undo the image preprocessing, and keep the point only if it is visible. An in-frame projection alone would put the sofa's label on the wall behind it.

**Splats**

- Split export selection from packing in `_serialize_splat_bytes`. Carry a single retained-index vector through the final valid mask, importance cap and sort. Row `i` in the link table must correspond to byte offset `32 × i` of the returned file. Keep original binary layout. Test against a deliberately shuffled fixture.
- Project final Gaussian centers with the actual `training_viewmats`, scaled `ks` and training dimensions. Quality may accept refined poses or keep VGGT poses. Record which path ran. Keep existing initialization and pruning behavior. Do not attach identities to seed points that can move, split or disappear.
- Using the retained Gaussians, build a per-view front-surface depth and opacity estimate in small batches. Start with a depth-ordered projection of bounded footprints, taking the first depth at which accumulated opacity passes a tuned threshold. Reject weak coverage, large depth residuals and ambiguous boundaries. Compare to a rendered reference on the proof clip. A positive projected radius is insufficient evidence of visibility.

**GLB**

- Use the final cleaned, decimated triangle list. Project face centers and check visibility against a depth buffer rasterized from the final mesh and, where reliable, the worker's VGGT depth. Account for the exact transform in `load_and_preprocess_images` including portrait crops. Downweight oblique faces and reject inconsistent depth.
- V1 supports the worker's single triangle primitive. Verify the exported index order and decoded face count against the loader. If the exporter reorders faces, build the table from the decoded final index buffer. If a large triangle crosses multiple labels, leave it unassigned when samples disagree. Defer mesh subdivision.

For each primitive, keep up to **three** distinct, high-quality, nonredundant observations. Rank using visibility, depth agreement, footprint and viewpoint diversity. Store geometric quality separately from semantic evidence. Use a measured depth tolerance relative to depth and local sampling scale. Exclude uncertain points instead of forcing complete coverage.

### 4.3 Optional transport

Extend [the server proxy](../../apps/web/app/server/reconstruct.ts), [provider types](../../packages/ai-engine/src/reconstruction.ts) and [service wiring](../../apps/web/app/stores/atlas.tsx). Add an optional `reconstructWithEvidence` method returning `{ mesh, evidence? }`. Call exactly one provider method per job, using `reconstruct()` when the feature is disabled or unsupported. Pass temporary evidence through the per-run pipeline context, outside mesh metadata and the asset registry.

- Negotiate an optional response using `Accept: application/vnd.atlas.reconstruction.v1` from the server. Without opt-in, return today's raw binary. Accept legacy raw responses when a worker ignores negotiation. Keep Akash's authenticated 202 polling and Modal's direct response. Carry the negotiation choice into the queued Akash job.
- Use the proposed little-endian layout `u32 geometryLength | original geometry | u32 manifestLength | UTF-8 JSON manifest | link bytes`. Preserve content type distinction, format, model, counts and timings. The server unpacks once and adds optional manifest and base64 links to its existing encoded result.
- Manifest fields include schema version, format, SHA-256 of the original geometry, primitive kind and count, effective request indices, selected indices with JPEG dimensions, pose source, encoding and observation count per row. Bind evidence to the job and artifact. Validate before use.
- Baseline encoding uses three 32-bit words per primitive. Bits 0–4 hold request index, 5–14 X, 15–24 Y, 25–31 quality. Quality zero means no observation. Current workers accept at most 32 frames and a longest edge of 1,024 pixels. Use unsigned operations and a shared Python/TypeScript golden fixture. A future resolution change requires a new encoding version.

| Artifact                       | Link bytes before base64 | Additional runtime membership at 2 bytes per primitive |
| ------------------------------ | -----------------------: | -----------------------------------------------------: |
| Standard, 64,000 splats        |                  768,000 |                                                128,000 |
| Quality, 120,000 splats        |                1,440,000 |                                                240,000 |
| GLB, 180,000 triangles         |                2,160,000 |                                                360,000 |
| Worker ceiling, 240,000 splats |                2,880,000 |                                                480,000 |

Keep the current 8 MiB **request** limit and 512 KiB per encoded frame. Budget responses separately. Start with a 64 KiB manifest and 3 MiB link cap. Measure the largest supported geometry before fixing the total response cap. Include base64 expansion, intermediate copies and up to four cached Akash jobs in memory tests.

Enforce limits while reading, before unbounded allocation. Validate lengths, version, hashes, geometry type, counts, frame indices, decoded dimensions, pixel bounds, unique views and exact row stride. Reject invalid geometry. If geometry is independently valid and optional evidence is absent, unsupported or invalid, render geometry alone and record a bounded reason code. If the worker cannot generate links within budget, return the original file. Never retry a paid job automatically to recover labels.

## 5. From class labels to individual objects

**The central risk is identity.** SegFormer assigns a class to each pixel. Two touching chairs can share a single chair-shaped region. Atlas must test whether the 3D observations support one object or two.

### 5.1 Extract label evidence in `@atlas/ai-engine`

- Factor the existing logits pass into a reusable decoder. For video, expose the winning raw class ID and its score at the model's output resolution before mapping to Atlas categories. Verify the fine-label table against the pinned model configuration. Preserve distinctions such as chair versus sofa and ceiling versus roof. Reuse `categorizeSemanticLabel` for broad filters. Keep image output and existing image tests intact.
- Reuse the cached session and preprocessing. Add a strict video entry point that returns a typed failure on model errors. The current image provider falls back to a generated mask. Neither that mask nor the mock room is evidence about a real video.
- Run selected frames one at a time. Use the actual JPEG dimensions to sample the low-resolution class grid. Extract a reusable connected-component routine from `analysis.ts` that can return a component ID per pixel without requiring an image depth asset. Assign IDs scoped to frame and component. Downweight boundary pixels and discard tiny islands.
- Keep compact class, score and component buffers only until their votes are consumed. Release logits and decoded images promptly. Reuse the real reconstruction depth evidence. A second single-image depth pass would introduce unrelated depth scales.

### 5.2 Fuse visible votes in `@atlas/scene-engine`

1. For each final primitive, fetch its linked frame pixels. Count each independent view once. Ignore failed frames, unknown classes, unstable boundary samples and weak geometric matches. Keep contradictory valid votes in the denominator.
2. Start with `weight = geometricQuality × labelScore × boundaryWeight`. Sum weights by fine label. Compute `agreement = winningWeight / totalValidWeight`. Require a minimum absolute evidence weight as well as a margin over the runner-up.
3. As initial tuning values, require two supporting views, agreement ≥ 0.70 and a lead ≥ 0.20 of total weight. Mark unresolved samples as unassigned. Calibrate on development clips before freezing thresholds. The current logit margin is a ranking signal. Show **agreement** and view count instead of a probability of correctness.
4. Preserve the supporting frame/component IDs for each accepted sample during grouping. Two chair votes of 0.8 and 0.7 against a table vote of 0.2 give 88% chair agreement. Two strong, conflicting views leave the sample unassigned.

### 5.3 Split instances conservatively

- **Build local neighbors.** For GLB, use shared triangle edges and guard against sharp geometric discontinuities. For splats, use a spatial hash over exported centers with a radius based on clamped local spacing and splat scale. Cap neighbors per sample. Avoid an all-pairs scan.
- **Build candidate groups.** Connect nearby samples of the same fine class when shared views support the same component. Record negative evidence when two samples are repeatedly visible in distinct components. Do not merge solely on a shared category, overlapping boxes or a thin chain of noisy points.
- **Check each proposed merge.** Start with high-agreement cores. Split at persistent gaps or competing components, including conflicts anywhere across two groups. Attach weaker boundary samples only to a single compatible core. If one view merges two chairs and two others separate them, retain two IDs. If every view is ambiguous, suppress the instance count or mark the region unresolved.
- **Handle fragmented objects and surfaces.** Rejoin fragments only with close 3D support and repeated shared regions. Keep disconnected walls distinct where evidence permits. A large floor or wall must never bridge furniture groups. Use size and view support thresholds per class. Evaluate visible area and spatial extent alongside sample count so denser Quality reconstructions do not automatically score higher.
- **Summarize.** Remove isolated outliers, then compute the observed 3D bounding box, centroid, supporting views, vote agreement and primitive count. Use stable ordering and a deterministic ID derived from the artifact digest, algorithm version and sorted member indices. Break ties consistently. Keep display names like Chair 2 independent of filtering.

If class masks consistently merge touching items, use the same frame/region interface to evaluate an instance-mask provider on ambiguous views. Adopt it only if it improves held-out split and merge rates within budget. The reconstruction, membership lookup and viewer should remain unchanged.

## 6. Data model and runtime

### 6.1 Separate 3D objects from image records

The existing [asset definitions](../../packages/shared/src/assets/types.ts) require image, depth, semantic and analysis IDs plus normalized 2D fields. Add a sibling `VideoObjectCollectionAsset` with type `video-objects`. Share identity, label and category presentation across both domains. Keep the existing 2D contracts valid.

| Record                       | Required information                                                                                                                                                                     |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VideoObjectCollectionAsset` | Source video ID, mesh ID, geometry hash, format, algorithm and model versions, coordinate space, status, processed view count, objects and processing time                               |
| `VideoSceneObject`           | Stable ID, label, category, instance or surface kind, `bounds3D` min/max XYZ, `centroid3D`, agreement, member count and supporting frame references with timestamps                      |
| `SpatialSceneNode`           | Optional `bounds3D` and `centroid3D` on object nodes, existing `objectId`, category and label. Retain the mesh node and add sibling category groups containing logical objects.          |
| `PrimitiveMembership`        | Runtime-only `Uint16Array` indexed by final triangle or splat ordinal. Zero means unassigned. Other values index a one-based object ID table. Reject overflow and hash/count mismatches. |

Update shared factories, `AnyAsset`, known types, validators, immutable nested records, deserialization, registry tests and barrel exports. Validate finite ordered bounds, centroid containment, evidence ranges, unique IDs and valid references. Keep binary buffers outside JSON asset records. Add pure queries for category, minimum agreement, 3D intersection and nearest observed centroid. Existing normalized image queries stay unchanged.

### 6.2 Integrate without blocking the viewer

1. Keep `ingest-video → reconstruct-mesh → build-spatial-scene`. In [ingest-video.ts](../../apps/web/app/ingestion/ingest-video.ts), return optional transient analysis inputs with a successful geometry result. Register and dispatch the mesh and scene immediately. Geometry can display once the worker response arrives. Worker-side link computation still adds latency to that response.
2. Start a separate optional sequence `segment-keyframes → fuse-labels → assemble-video-objects → attach-objects`. Track progress and errors independently. Report `off`, `running`, `ready`, `partial`, `empty`, `unavailable` or `cancelled`. A partial result has valid objects from surviving views. Empty means analysis succeeded without a qualifying object.
3. Own the job in the root-level services provider. Both uploaders call `useIngestion`, so avoid registering the new job twice or tying its lifetime to one route. Use a generation token and abort signal. On reset, replacement or disposal, release per-job buffers and ignore late callbacks, including pending viewer loads. Route changes preserve the active job.
4. Run CPU-heavy fusion off the main thread using transferable buffers or bounded chunks. The current image loader uses DOM canvas. If moving ONNX into a browser worker, supply a worker-compatible decoder and test the WebGPU and WASM paths. Avoid loading two model sessions by default. Never detach bytes still owned by the viewer.
5. Register the immutable object collection and publish the enriched scene and lookup atomically. Keep the mesh identity. Extend `ViewerHost` with an explicit object-layer update keyed by mesh ID and collection revision. Its current scene-ID check ignores same-ID updates, while replacement reloads geometry and can reset the camera. Refresh logical nodes and the object index in place, including when analysis beats the asynchronous model load.
6. Reset selection, pending focus, category filter and membership on input changes. Clear stale scene content on reset. Release temporary frame URLs, label buffers, projection links and picker resources when no longer needed. Keep only active selection data and normal registry assets.

## 7. Interaction and export

### Geometry access and picking

Add a format adapter in `@atlas/viewer-engine` that provides a renderer-independent view of positions, triangle indices or splat scales and opacity. Pass plain typed arrays to the scene engine through the web orchestrator. Share decoded geometry where practical. Avoid a second hidden WebGL viewer.

| Path   | Implementation                                                                                                                                                                                                                                                                                                                   | Failure behavior                                                                                                                                                                                  |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GLB    | Use the [GLB loader](../../packages/viewer-engine/src/glb.ts) to identify the supported primitive and expose final index order. Raycast the nearest visible triangle. Translate its `faceIndex` through the membership table. Apply node transforms exactly once.                                                                | An unassigned front face blocks objects behind it. Unknown mesh layout disables picking.                                                                                                          |
| Splats | Decode centers, scales, orientation and alpha from original 32-byte rows. On click, query a spatial index and test projected footprints near the pointer. Order candidates by depth, accumulate opacity front to back and choose the dominant visible object only when it clearly wins. Include unassigned samples as occluders. | Never assume the [splat renderer](../../packages/viewer-engine/src/splat.ts) preserves file order during sorting. If the proxy is ambiguous, return no hit and keep Outliner selection available. |
| Image  | Preserve normalized UV and image-depth lookup.                                                                                                                                                                                                                                                                                   | Existing behavior and regression tests remain intact.                                                                                                                                             |

- In `pickObjectAtNdc`, branch by source format before the current image-space fallback. A 3D bounding box is useful for framing, but a ray through empty space inside it must not select the object.
- Use `bounds3D` directly in `computeNodeLocalBounds` for reconstructed scenes. Skip the image extrusion multiplier in `focusObject`. Start with the existing selection box and consistent Outliner highlighting. Defer per-splat recoloring. Keep GLB measurement precedence and existing splat measurement restrictions.
- In [ViewerHost](../../apps/web/app/components/sandbox/ViewerHost.tsx), restore selection after loading the scene when navigating between routes. Exclude highlight helpers from picking and export. Dispose spatial indices, listeners and temporary overlays on replacement.

### Studio and Sandbox

- Add a shared selector in [sandbox.tsx](../../apps/web/app/stores/sandbox.tsx) for the active image or video collection. Reuse `SELECT_OBJECT`, `FOCUS_OBJECT` and `SET_CATEGORY_FILTER`. Hide the image-specific [grouping control](../../apps/web/app/stores/useObjectGrouping.ts) for videos.
- In Studio, keep model statistics accessible when objects populate the list. Show separate Objects and Surfaces groups, stable labels, search, category filters and Focus. On video selections, display agreement, supporting timestamps and observed XYZ extents in scene units. Show a clear no-match state. Use keyboard-accessible Outliner selection even when direct picking is disabled.
- Distinguish “Finding objects · 3 of 8 views”, “No objects had enough supporting views” and “Object analysis unavailable · 3D model ready”. Only invite users to click objects when picking is supported. Mark synthetic examples as **Demo** even if a real clip was selected in mock mode.
- In Sandbox, extend `SceneObjectsPanel`, `SpatialScenePanel` and pipeline diagnostics with requested/actual/analyzed frame counts, support distribution, unassigned fraction, per-stage timings, backend and failure reason. Keep raw frames, access tokens, private URLs and masks out of logs.

### Downloads

Keep raw GLB and splat bytes unchanged. The current [JSON exporter](../../apps/web/app/utils/export.ts) stringifies the entire scene, including binary metadata. Add a versioned video export using an explicit allowlist of scene nodes, object records, coordinate space, model/algorithm versions, geometry hash and counts. Exclude image data, file paths, typed-array dumps and temporary observations. Preserve the image export contract.

Offer a separate optional membership file for consumers that need exact selections. Include encoding, object table, hash and primitive count. Verify that export plus the original geometry can reproduce all IDs and selections in a test reader. Reject a mismatched artifact. A full project import UI can follow separately.

## 8. Delivery sequence

Estimates are planning ranges for one engineer familiar with Atlas, assuming working GPU access and approved evaluation footage. They exclude provider setup, collecting new footage and training a new model. Re-estimate after the proof. Each row has an independently reviewable outcome.

| Step                       | Work and affected components                                                                                                                                   | Depends on                                     | Exit condition                                                                                                 | Engineer-days |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------: |
| 0 · Prove correspondence   | Splat worker and a local replay harness. Measure the current baseline. Export links on one real Standard job and replay manual masks.                          | Current sampling and camera changes reconciled | Correct surface alignment and occlusion on synthetic and real checks. Record failure cases.                    |           2–4 |
| 1 · Contracts and fixtures | `shared`, `ai-engine`, `scene-engine`. Add validated asset types, sample room memberships for both formats, projection fixtures and the same-class chair pair. | Proposed contract. Can start during step 0     | Deterministic object IDs, membership and JSON round-trip offline.                                              |           2–3 |
| 2 · Standard transport     | Splat worker, Akash API, web proxy and remote provider. Implement bounded opt-in evidence and legacy fallback.                                                 | 0, 1                                           | Real bytes and links reach the browser with correct indices. Flag off preserves raw responses.                 |           2–4 |
| 3 · Real object assembly   | SegFormer decoder, component extraction, geometry adapters, voting and instance grouping. Replay both manual masks and model predictions.                      | 0, 1. Uses 2 for end-to-end runs               | Same chair across views, two distinct chairs when supported, unknown on conflicts.                             |           4–7 |
| 4 · Studio integration     | Web ingestion, root store, viewer, Outliner, Inspector, Sandbox and downloads. Integrate Standard first.                                                       | 1–3                                            | One real Standard clip supports click, focus, search, inspect and export. Analysis failure preserves the scan. |           4–6 |
| 5 · Coverage               | Quality pose paths, GLB link generator and face picking, Modal adapters, worker packaging and compatibility fixtures.                                          | 0–4                                            | Each supported format/provider passes its own matrix. Unsupported combinations degrade cleanly.                |           3–6 |
| 6 · Validation and rollout | Held-out evaluation, budgets, documentation, release controls and rollback rehearsal.                                                                          | 4 per initial rollout, 5 per additional path   | Publish scorecard and enable only passing paths.                                                               |           2–4 |

**Estimated effort** is 14–24 engineer-days through the first integrated Standard workflow and 19–34 for the proposed scope. The largest uncertainty is separating adjacent same-class objects on real footage. If the proof fails, stop expanding formats and isolate the failing step using the replay harness.

### Packaging checklist

- [Splat Akash configuration](../../workers/video-to-splat/akash.yaml) fetches a named file list from a pinned commit. Include any new helper modules, pin the deployment revision and exercise Standard under the existing eight-frame cap. Verify actual Quality limits independently.
- [GLB Dockerfile](../../workers/video-to-glb/Dockerfile) copies a fixed file list. Update it and [image CI](../../.github/workflows/video-worker-image.yml) if introducing shared helpers outside the current build context. Include Python tests in the worker image checks.
- Both [splat Modal](../../workers/video-to-splat/modal_app.py) and [GLB Modal](../../workers/video-to-glb/modal_app.py) explicitly package local files. Ensure packaged helpers and media types match the Akash contract. Use one Python encoder with shared golden vectors across workers.
- Update worker READMEs, rollout configuration and package exports. If introducing a shared worker module, align Docker build context, CI path filters, Modal paths and Akash downloads in the same delivery step.

## 9. Acceptance criteria

These are **proposed pilot targets**, with no measured performance or accuracy implied. Record hardware, model revision, worker caps, effective views, browser backend and artifact size. Confirm targets after step 0, then freeze thresholds before looking at held-out results.

### Proof and evaluation set

1. Extend `buildSampleRoomGlb` and `buildSampleRoomSplat` test fixtures with known object memberships, cameras, synthetic label maps, repeated chairs, an occluder and background. Use fixtures to verify math and interaction. Keep them out of real accuracy scores.
2. Obtain at least 12 consented, short indoor clips across distinct rooms for a pilot. Use four rooms for tuning and eight separate rooms for evaluation. Include portrait and landscape, clutter, partial occlusion, adjacent chairs, repeated views, poor light, reflections and a deliberately weak scan. Add a moving-person stress case to test abstention.
3. Annotate instance IDs and visible masks in representative views. Reserve at least two views per test clip from semantic voting for independent scoring. Use the worker's replay cameras for these views. Report this as a held-out **labeling** test because reconstruction may still use their RGB. For the small Standard profile, also report normal all-view behavior separately.
4. Define eligible objects before evaluation. Start with supported stationary instances visible in at least two analysis views and one evaluation view, occupying at least 1% of a frame in one analysis view. Report small, partially visible and excluded items separately. Do not remove failures from the report.
5. Render predicted object IDs from evaluation cameras, respecting visibility. Match predictions one-to-one to same-label ground truth using visible-mask intersection over union (overlap divided by union) aggregated across views. Require at least 0.50 overlap. Count duplicate IDs, merged instances, missed objects, wrong labels and false positives. Score surface classes separately.

| Check                     | Proposed pass criterion                                                                                                                                                                                                                   | If missed                                                                  |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Coordinate proof          | Synthetic reprojection within one source pixel, exact membership order and zero labeled samples behind the synthetic occluder. On the first real clip, at least 90% of 50 manually checked unambiguous links land on the correct surface. | Stop at step 0 and inspect transforms, ordering and visibility.            |
| Instance quality          | At least 85% precision and 70% recall on eligible instances. Report raw counts and per-class results, including scans that produced zero labels.                                                                                          | Restrict the class list or keep analysis in preview.                       |
| Separation and continuity | Two clearly separated chairs retain distinct IDs across the synthetic camera path. In real same-class pairs, at least 80% of eligible pairs are recovered separately.                                                                     | Diagnose split/merge errors before enabling numeric inventory claims.      |
| Interaction               | At least 90% correct first clicks on 100 labeled, visible interior targets per format, counting misses. At most 5% false selections on 40 background or occluded targets.                                                                 | Ship Outliner selection only for the affected format while fixing picking. |
| Geometry preservation     | Identical raw bytes from the same fixed export inputs with analysis on/off. No second GPU reconstruction, no camera reset on object attachment, no failed scan caused by optional model errors.                                           | Disable the affected analysis path.                                        |
| Initial performance       | On a named reference desktop, aim for ≤10% added median time to first model, ≤10 seconds median from model-ready to objects on warm WebGPU for Standard, and <100 ms p95 click response.                                                  | Reduce analyzed views, optimize projection or leave analysis opt-in.       |
| Resource use              | Evidence ≤3 MiB before base64. No monotonic growth in retained analysis buffers over five scan/reset cycles. Track GPU peak, browser memory, cold model download and WASM time separately.                                                | Bound concurrency, free retained data or lower the profile.                |

Collect enough examples to interpret percentages. Report sample counts for every supported class and pair type. An underrepresented class stays experimental. Report medians and slow cases separately for Standard, Quality and GLB. A small pilot supports a preview decision only.

### Engineering checks per change

| Area                 | Focused checks                                                                                                                                                                                                                                                                                                                                       |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Worker math          | Python tests in both worker directories for frame clamping, portrait crop and padding, coordinate inverses, pixel centers, occlusion, rejected/accepted pose refinement, splat sorting and GLB decimation. Use recorded tiny arrays without CUDA in routine tests.                                                                                   |
| Transport and access | Extend both `test_akash_app.py` suites and `server/__tests__/reconstruct.test.ts`. Exercise authorized and rejected submit/poll, HTTPS and redirect rules, worker-host isolation, invalid IDs, timeouts, old/new combinations, truncated responses, oversized sections, tampered hashes and no credentials in outputs. Test Modal's direct path too. |
| Shared and engine    | Target shared asset/registry, SegFormer, reconstruction, scene analysis, objects and query tests. Add golden encoding, label preservation, per-view conflicts, weak evidence, deterministic grouping, mixed classes and invalid memberships.                                                                                                         |
| Viewer and web       | Target GLB, splat, viewer, video ingestion and store tests. Verify picking before/after camera movement, focus after an extruded image, async attachment, no mock fallback, reset mid-run, replacement, navigation, zero results and export integrity.                                                                                               |
| Integration          | One focused Studio workflow with synthetic geometry, plus real GPU replays for each enabled worker/profile. Type-check affected packages. Run a full build when worker bundling or configuration changes and before deployment.                                                                                                                      |

## 10. Rollout, cost and rollback

1. Ship backward-compatible worker support first with negotiation off by default. Keep worker credentials server-side. Add a proposed server-controlled `ATLAS_VIDEO_OBJECTS` allowlist by provider, format and profile. Missing configuration means geometry only. The browser may opt out of available analysis.
2. Enable synthetic fixtures in development, then opt-in Akash Standard in Sandbox. Compare a fixed input with and without analysis. Record GPU seconds and estimated incremental cost per successful analyzed scan from the deployed worker rate. No additional paid inference provider is in scope.
3. Enable Studio preview for passing classes. Add Quality with accepted, rejected and disabled pose refinement, then GLB and Modal once each passes. Track actual applied frame limits. Preserve geometry-only operation on old workers.
4. Collect aggregate timings and reason codes for unavailable evidence, model failure, unsupported format, weak support and cancellation. Track object yield, empty results, unassigned fraction and picking latency. Never treat high object counts as accuracy. Keep permitted replay files in restricted development storage with a deletion date, outside Git.
5. Roll back by disabling the affected allowlist entry and stopping new evidence requests. Keep original workers and raw geometry downloads compatible. Invalidate incompatible membership caches by geometry hash and schema version. Verify rollback with a legacy response fixture.

**Release decision.** The first milestone worth demonstrating is one genuine room where the user can select the same chair from two viewpoints, distinguish its neighbor and inspect the evidence. If that fails with human masks, prioritize geometry alignment. If it passes with human masks but fails with the model, improve region separation or class quality before expanding infrastructure.
