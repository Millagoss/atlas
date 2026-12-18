"""Local RFC-101 proof. Record once, then replay manual masks or SegFormer offline."""
import argparse
import hashlib
import json
from pathlib import Path

import cv2 as cv
import numpy as np

from correspondence import Camera, project_splats
from splat_reconstruction import _serialize_splat_bytes


def sample(video):
    cap = cv.VideoCapture(str(video))
    indices = np.linspace(0, int(cap.get(cv.CAP_PROP_FRAME_COUNT))-1, 8).round().astype(int)
    if len(set(indices)) != 8:
        raise ValueError("Need a decodable video with at least eight frames")
    frames, timestamps = [], []
    try:
        for i in range(indices[-1]+1):
            if not cap.grab():
                raise ValueError("Incomplete video")
            if i in indices:
                ok, image = cap.retrieve()
                if not ok:
                    raise ValueError("Invalid frame")
                h, w = image.shape[:2]
                size = tuple(round(x * 1920 / max(w, h)) for x in (w, h))
                frames.append(cv.resize(image, size, interpolation=cv.INTER_AREA))
                # A decoder can report a negative presentation time for a preroll frame.
                timestamps.append(float(np.maximum(0, cap.get(cv.CAP_PROP_POS_MSEC))))
        return frames, indices.tolist(), timestamps
    finally:
        cap.release()


def sparse(frames, roi, replay):
    """Independent CPU baseline. Triangulate end frames. Never fit poses with ROI tracks."""
    gray = [cv.cvtColor(f, cv.COLOR_BGR2GRAY) for f in frames]
    h, w = gray[0].shape
    if roi is None:
        # Automatic runs must not receive extra geometry around the evaluation objects.
        features = cv.goodFeaturesToTrack(gray[0], 12000, .0003, 3, blockSize=4)
        if features is None:
            raise ValueError("Insufficient image texture")
        first = features.reshape(-1, 2)
    else:
        x, y, rw, rh = roi
        global_features = cv.goodFeaturesToTrack(gray[0], 3500, .002, 12, blockSize=5)
        local = cv.goodFeaturesToTrack(gray[0][y:y+rh, x:x+rw], 1200, .0003, 3, blockSize=4)
        if global_features is None or local is None:
            raise ValueError("Insufficient image texture")
        first = np.vstack((global_features.reshape(-1, 2), local.reshape(-1, 2)+[x, y])).astype("f")
    tracks = [first]
    valid = np.ones(len(first), bool)
    for a, b in zip(gray, gray[1:]):
        prev = tracks[-1]
        curr, forward, _ = cv.calcOpticalFlowPyrLK(a, b, prev, None, winSize=(25, 25), maxLevel=4)
        back, reverse, _ = cv.calcOpticalFlowPyrLK(b, a, curr, None, winSize=(25, 25), maxLevel=4)
        valid &= (forward[:, 0] > 0) & (reverse[:, 0] > 0) & (np.linalg.norm(back-prev, axis=1) < 1)
        tracks.append(curr)
    tracks = np.array(tracks)[:, valid]
    start, end = tracks[0], tracks[-1]
    if roi is None:
        test = np.arange(len(start)) % 5 == 0
    else:
        test = ((start >= [x, y]) & (start < [x+rw, y+rh])).all(axis=1)
    if min(test.sum(), (~test).sum()) < 12:
        raise ValueError("Insufficient consistent tracks for fitting and validation")
    # Approximate 90-degree field of view. These estimates have arbitrary scale.
    focal = max(h, w)/2
    k = np.array([[focal, 0, w/2], [0, focal, h/2], [0, 0, 1.]])
    essential, mask = cv.findEssentialMat(start[~test], end[~test], k, threshold=1)
    if essential is None or essential.shape != (3, 3):
        raise ValueError("Cannot estimate the camera motion")
    n, rotation, shift, _ = cv.recoverPose(essential, start[~test], end[~test], k, mask=mask)
    if n < 12:
        raise ValueError("Insufficient camera translation")
    last = np.c_[rotation, shift]
    pts = cv.triangulatePoints(k @ np.eye(3, 4), k @ last, start.T, end.T).T
    pts = pts[:, :3] / pts[:, 3:]
    use = np.isfinite(pts).all(axis=1) & (pts[:, 2] > 0) & (pts[:, 2] < 50)
    fit = use & ~test
    if fit.sum() < 12 or (test & use).sum() < 12:
        raise ValueError("Insufficient triangulated points for fitting and validation")
    poses = [np.eye(3, 4)]
    for obs in tracks[1:-1]:
        ok, r, t, inliers = cv.solvePnPRansac(pts[fit], obs[fit], k, None,
                                             reprojectionError=2., iterationsCount=1000)
        if not ok or len(inliers) < 12:
            raise ValueError("Unstable intermediate pose")
        poses.append(np.c_[cv.Rodrigues(r)[0], t])
    poses.append(last)
    pixels = np.c_[pts, np.ones(len(pts))] @ (k @ poses).transpose(0, 2, 1)
    err = np.linalg.norm(pixels[:, :, :2]/pixels[:, :, 2:] - tracks, axis=2)
    errors = err[1:-1, test & use]
    # Convert integer-centered OpenCV coordinates to half-pixel centers before resizing.
    k[:2, 2] += .5
    replay.update(poses=[np.vstack((p, [0, 0, 0, 1])).tolist() for p in poses],
                  training_size=[w, h], intrinsics=[k.tolist()]*len(poses),
                  independentTracks=int(errors.shape[1]), heldOutViews=len(errors),
                  medianErrorPx=float(np.median(errors)), p90ErrorPx=float(np.percentile(errors, 90)))
    points = pts[use]
    col, row = start[use].astype(int).T
    rgba = np.c_[frames[0][row, col, ::-1], np.full(len(points), 255, np.uint8)]
    scales = np.repeat(points[:, 2:3] * (2/focal), 3, axis=1)
    return _serialize_splat_bytes(points, scales, np.tile([1., 0, 0, 0], (len(points), 1)),
                                  rgba, replay=replay)[0]


def record(args):
    from PIL import Image
    frames, indices, timestamps = sample(args.video)
    h, w = frames[0].shape[:2]
    if args.roi:
        x, y, rw, rh = args.roi
        if min(x, y) < 0 or min(rw, rh) <= 0 or x+rw > w or y+rh > h:
            raise ValueError("ROI outside analysis frame")
    args.output.mkdir(parents=True, exist_ok=False)
    replay = dict(mode=args.mode, frames=indices, roi=args.roi, analysisSize=[w, h])
    if np.isfinite(timestamps).all() and timestamps[0] >= 0 and (np.diff(timestamps) > 0).all():
        replay["timestampsMs"] = timestamps
    images = []
    for i, frame in enumerate(frames):
        # Match the Standard long-edge limit. Keep diagnostic crops separate from training.
        size = (round(w*720/max(w,h)), round(h*720/max(w,h)))
        small = cv.resize(frame, size, interpolation=cv.INTER_AREA)
        path = args.output / f"{i}.jpg"
        if not cv.imwrite(str(path), small, [cv.IMWRITE_JPEG_QUALITY, 85]):
            raise OSError("Failed to save the submitted frame")
        if args.roi:
            source, suffix = frame[y:y+rh, x:x+rw], "roi"
        else:
            source, suffix = frame, "source"
        if not cv.imwrite(str(args.output / f"{i}-{suffix}.png"), source):
            raise OSError("Failed to save the analysis frame")
        with Image.open(path) as img:
            images.append(img.convert("RGB"))
    if args.mode == "standard":
        from splat_reconstruction import SplatReconstructionWorker
        data, _ = SplatReconstructionWorker()._run_reconstruction(images, 400, 20, 64000, replay=replay)
    else:
        data = sparse(frames, args.roi, replay)
    cameras = [Camera(i, np.array(p), np.array(k), replay["training_size"], images[i].size)
               for i, (p, k) in enumerate(zip(replay["poses"], replay["intrinsics"]))]
    links = project_splats(data, replay["center"], replay["scale"], cameras)
    replay.update(sha256=hashlib.sha256(data).hexdigest(), linksHash=hashlib.sha256(links.tobytes()).hexdigest(),
                  dimensions=images[0].size,
                  count=len(links), linked=int(((links != 0).sum(axis=1) >= 2).sum()))
    (args.output/"scene.splat").write_bytes(data)
    links.tofile(args.output/"links.bin")
    (args.output/"manifest.json").write_text(json.dumps(replay), encoding="utf8")
    print({k:v for k,v in replay.items() if k not in ("intrinsics","poses")})


def project_views(world, meta):
    poses = np.asarray(meta["poses"])[:, :3]
    cameras = np.asarray(meta["intrinsics"]) @ poses
    projected = np.c_[world, np.ones(len(world))] @ cameras.transpose(0, 2, 1)
    in_front = projected[:, :, 2] > .01
    xy = projected[:, :, :2] / np.where(in_front, projected[:, :, 2], 1)[:, :, None]
    xy *= np.divide(meta["analysisSize"], meta["training_size"])
    return xy, in_front


def audit_views(world, meta, boxes, links):
    """Score the same static landmarks in every intermediate camera, even without a stored link."""
    xy, in_front = project_views(world, meta)
    anchor = xy[0]
    checks = []
    for target, box in enumerate(boxes[0]):
        inside = ((anchor > box[:2]+3) & (anchor < box[2:]-3)).all(axis=1)
        for row in np.flatnonzero(inside & in_front[0]):
            for word in links[row]:
                view = int(word & 31)
                if word == 0 or view in (0, len(boxes)-1):
                    continue
                if view >= len(boxes):
                    raise ValueError("Link refers to unknown view")
                pixel = np.array([(word >> 5) & 1023, (word >> 15) & 1023]) + .5
                source = pixel * np.divide(meta["analysisSize"], meta["dimensions"])
                region = boxes[view, target]
                hit = bool(((source >= region[:2]) & (source < region[2:])).all())
                expected = boxes[1:-1, target]
                coords = xy[1:-1, row]
                hits = ((coords >= expected[:, :2]) & (coords < expected[:, 2:])).all(axis=1)
                checks.append(dict(row=int(row), target=target, view=view, xy=source.tolist(),
                                   hit=hit, projected=coords.tolist(),
                                   matches=(hits & in_front[1:-1, row]).tolist()))
                break  # First eligible link, no searching for a positive match.
    return checks


def load_evaluation(root, annotations):
    """Check links against independent rectangles with a fixed object order across views."""
    meta = json.loads((root/"manifest.json").read_text())
    boxes = np.asarray(json.loads(annotations.read_text()), dtype=float)
    if (boxes.ndim != 3 or boxes.shape[0] != len(meta["frames"]) or boxes.shape[2] != 4
            or not boxes.shape[1] or (boxes[:, :, :2] < 0).any()
            or (boxes[:, :, 2:] > meta["analysisSize"]).any()
            or not np.isfinite(boxes).all() or (boxes[:, :, :2] >= boxes[:, :, 2:]).any()):
        raise ValueError("Expected ordered [x0,y0,x1,y1] rectangles per frame")
    data = (root/"scene.splat").read_bytes()
    links = np.fromfile(root/"links.bin", "<u4").reshape(-1, 3)
    if (hashlib.sha256(data).hexdigest() != meta["sha256"]
            or hashlib.sha256(links.tobytes()).hexdigest() != meta["linksHash"]):
        raise ValueError("Replay checksum mismatch")
    xyz = np.frombuffer(data, "<f4").reshape(-1, 8)[:, :3]
    world = (xyz/meta["scale"] + meta["center"]) * [1, -1, -1]
    return world, meta, boxes, links


def audit(root, annotations):
    world, meta, boxes, links = load_evaluation(root, annotations)
    checks = audit_views(world, meta, boxes, links)
    (root/"audit.json").write_text(json.dumps(checks), encoding="utf8")
    passed = sum(c["hit"] for c in checks)
    print(f"{passed}/{len(checks)} links landed in the matching region")
    if len(checks) < 50 or passed < .9 * len(checks):
        raise SystemExit("Alignment check requires at least 50 samples with 90% agreement")
    per_view = np.sum([c["matches"] for c in checks], axis=0)
    print(f"Correct reprojections per intermediate view out of {len(checks)}: {per_view.tolist()}")
    if np.any(per_view < .9 * len(checks)):
        raise SystemExit("An intermediate view fell below 90% region agreement")


def match_chairs(xy, in_front, boxes, membership, objects):
    """Strict fixture check for chairs with individually marked interiors in every view."""
    chairs = sum(obj["label"] == 19 for obj in objects)
    if chairs != boxes.shape[1]:
        raise ValueError(f"Expected {boxes.shape[1]} chair groups, got {chairs}")
    if membership.shape != (xy.shape[1],) or (membership > len(objects)).any():
        raise ValueError("Invalid object membership")
    matches = {}
    for index, obj in enumerate(objects, 1):
        members = membership == index
        count = int(members.sum())
        if count == 0 or count != obj["count"]:
            raise ValueError("Expected a nonempty group with matching member count")
        if obj["label"] != 19:
            continue
        points = xy[:, members, None, :]
        inside = ((points >= boxes[:, None, :, :2]) & (points < boxes[:, None, :, 2:])).all(axis=3)
        hits = (inside & in_front[:, members, None]).sum(axis=1)
        targets = np.flatnonzero((hits > count / 2).all(axis=0))
        if len(targets) != 1 or hits[:, targets[0]].sum() != hits.sum():
            raise ValueError(f"Group {index} lacks a consistent, exclusive chair match")
        target = int(targets[0])
        if target in matches:
            raise ValueError("Multiple groups match the same chair")
        matches[target] = dict(id=obj["id"], count=count, hits=hits[:, target].tolist())
    return matches


def check_objects(root, annotations, room=False, heldout=False):
    world, meta, boxes, _ = load_evaluation(root, annotations)
    prefix = "heldout." if heldout else ("room." if room else "")
    objects = json.loads((root/f"{prefix}objects.json").read_text())
    members = (root/f"{prefix}membership.bin").read_bytes()
    digest = hashlib.sha256()
    if heldout:
        data = (root/"heldout.views.json").read_bytes()
        indices = json.loads(data)
        if (len(set(indices)) < 2 or not set(indices) <= set(range(len(meta["frames"])))
                or any(set(obj["views"]).intersection(indices) for obj in objects)):
            raise ValueError("Expected at least two views excluded from all groups")
        digest.update(data)
        print("Excluded from label voting:", indices)
    for i in range(len(meta["frames"])):
        digest.update((root/(f"{i}.room.bin" if room else f"{i}.bin")).read_bytes())
    digest.update(members)
    digest.update((root/f"{prefix}objects.json").read_bytes())
    if (digest.hexdigest() != (root/f"{prefix}assembly.sha256").read_text()
            or any(not obj["id"].startswith(meta["sha256"] + ":") for obj in objects)):
        raise ValueError("Stale assembly. Reassemble after changing labels or geometry.")
    matches = match_chairs(*project_views(world, meta), boxes,
                           np.frombuffer(members, "<u2"), objects)
    print(json.dumps(matches, indent=2))


def label(args):
    root = args.output
    meta = json.loads((root/"manifest.json").read_text())
    w, h = meta["dimensions"]
    aw, ah = meta["analysisSize"]
    if args.crop and not meta["roi"]:
        raise ValueError("Manual crop requires a recording made with --roi")
    if args.tiles and meta["roi"]:
        raise ValueError("Automatic tiles require a fresh recording without --roi")
    if args.model:
        import onnxruntime as ort
        from chair_tiles import predict, propose_tiles, refine_chairs, combine_room

        options = ort.SessionOptions()
        options.intra_op_num_threads = 3
        session = ort.InferenceSession(str(args.model), options, providers=["CPUExecutionProvider"])

    windows = []
    for i in range(len(meta["frames"])):
        if args.model:
            image = cv.imread(str(root / (f"{i}-roi.png" if args.crop else f"{i}.jpg")))
            if image is None:
                raise ValueError("Missing replay frame")
            mask, score = predict(session, image, args.room)
            if args.tiles:
                source = cv.imread(str(root / f"{i}-source.png"))
                if source is None or source.shape[:2] != (ah, aw):
                    raise ValueError("Missing or mismatched high-resolution frame")
                tiles = propose_tiles(mask, aw, ah)
                windows.append(tiles)
                refined = refine_chairs(source, tiles, (w, h), lambda im: predict(session, im, args.room))
                mask, score = combine_room((mask, score), refined) if args.room else refined
            elif args.crop:
                x, y, rw, rh = meta["roi"]

                def resize(grid):
                    whole = np.zeros((ah, aw), np.uint8)
                    whole[y:y+rh, x:x+rw] = cv.resize(grid, (rw, rh), interpolation=cv.INTER_NEAREST)
                    return cv.resize(whole, (w, h), interpolation=cv.INTER_NEAREST_EXACT)

                mask, score = resize(mask), resize(score)
            else:
                mask = cv.resize(mask, (w, h), interpolation=cv.INTER_NEAREST)
                score = cv.resize(score, (w, h), interpolation=cv.INTER_NEAREST)
        else:
            mask = cv.imread(str(args.masks/f"{i}.png"), cv.IMREAD_GRAYSCALE)
            if mask is None or mask.shape != (h, w):
                raise ValueError("Expected one full JPEG-sized indexed grayscale mask per view")
            score = np.full_like(mask, 255)
        suffix = ".room.bin" if args.room else ".bin"
        np.stack((mask, score)).tofile(root/f"{i}{suffix}")
    if args.room:
        with args.model.open("rb") as model:
            model_hash = hashlib.file_digest(model, "sha256").hexdigest()
        evidence = dict(modelHash=model_hash, geometryHash=meta["sha256"],
                        masks=[hashlib.sha256((root/f"{i}.room.bin").read_bytes()).hexdigest()
                               for i in range(len(meta["frames"]))])
        (root/"room.json").write_text(json.dumps(evidence), encoding="utf8")
    if args.tiles:
        (root/"tiles.json").write_text(json.dumps(windows), encoding="utf8")
        print(f"Refined {sum(map(len, windows))} automatic tiles across {len(windows)} frames")


if __name__ == "__main__":
    cv.setNumThreads(3)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--video", type=Path)
    action.add_argument("--model", type=Path)
    action.add_argument("--masks", type=Path)
    action.add_argument("--audit", type=Path)
    action.add_argument("--check-objects", type=Path)
    parser.add_argument("--mode", choices=["sparse", "standard"], default="sparse")
    parser.add_argument("--roi", type=int, nargs=4, metavar=("X", "Y", "WIDTH", "HEIGHT"))
    labeling = parser.add_mutually_exclusive_group()
    labeling.add_argument("--crop", action="store_true")
    labeling.add_argument("--tiles", action="store_true", help="Refine automatic chair proposals")
    parser.add_argument("--room", action="store_true", help="Keep competing ADE20K labels for room analysis")
    parser.add_argument("--heldout", action="store_true", help="Check the six-view room assembly")
    args = parser.parse_args()
    if args.heldout and not (args.room and args.check_objects):
        parser.error("--heldout requires --room and --check-objects")
    if args.room and not (args.check_objects or (args.model and args.tiles)):
        parser.error("--room requires --model and --tiles or --check-objects")
    if (args.tiles or args.crop) and not args.model:
        parser.error("--tiles and --crop require --model")
    if args.roi and not args.video:
        parser.error("--roi applies only to recording")
    if args.video:
        record(args)
    elif args.audit:
        audit(args.output, args.audit)
    elif args.check_objects:
        check_objects(args.output, args.check_objects, args.room, args.heldout)
    else:
        label(args)
