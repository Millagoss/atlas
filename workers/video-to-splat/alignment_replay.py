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
    frames = []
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
        return frames, indices.tolist()
    finally:
        cap.release()


def sparse(frames, roi, replay):
    """Independent CPU baseline. Triangulate end frames. Never fit poses with ROI tracks."""
    gray = [cv.cvtColor(f, cv.COLOR_BGR2GRAY) for f in frames]
    h, w = gray[0].shape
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
    test = ((start >= [x, y]) & (start < [x+rw, y+rh])).all(axis=1)
    if min(test.sum(), (~test).sum()) < 12:
        raise ValueError("Insufficient consistent tracks inside or outside the evaluation area")
    # Approximate 90-degree field of view. These estimates have arbitrary scale.
    focal = max(h, w)/2
    k = np.array([[focal, 0, w/2], [0, focal, h/2], [0, 0, 1.]])
    essential, mask = cv.findEssentialMat(start[~test], end[~test], k, threshold=1)
    n, rotation, shift, _ = cv.recoverPose(essential, start[~test], end[~test], k, mask=mask)
    if n < 12:
        raise ValueError("Insufficient camera translation")
    last = np.c_[rotation, shift]
    pts = cv.triangulatePoints(k @ np.eye(3, 4), k @ last, start.T, end.T).T
    pts = pts[:, :3] / pts[:, 3:]
    use = np.isfinite(pts).all(axis=1) & (pts[:, 2] > 0) & (pts[:, 2] < 50)
    fit = use & ~test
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
    frames, indices = sample(args.video)
    h, w = frames[0].shape[:2]
    x, y, rw, rh = args.roi
    if min(x, y) < 0 or min(rw, rh) <= 0 or x+rw > w or y+rh > h:
        raise ValueError("ROI outside analysis frame")
    args.output.mkdir(parents=True, exist_ok=False)
    replay = dict(mode=args.mode, frames=indices, roi=args.roi, analysisSize=[w, h])
    images = []
    for i, frame in enumerate(frames):
        # Match the Standard long-edge limit. Keep diagnostic crops separate from training.
        size = (round(w*720/max(w,h)), round(h*720/max(w,h)))
        small = cv.resize(frame, size, interpolation=cv.INTER_AREA)
        path = args.output / f"{i}.jpg"
        cv.imwrite(str(path), small, [cv.IMWRITE_JPEG_QUALITY, 85])
        cv.imwrite(str(args.output / f"{i}-roi.png"), frame[y:y+rh, x:x+rw])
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


def audit_views(world, meta, boxes, links):
    """Score the same static landmarks in every intermediate camera, even without a stored link."""
    poses = np.asarray(meta["poses"])[:, :3]
    cameras = np.asarray(meta["intrinsics"]) @ poses
    projected = np.c_[world, np.ones(len(world))] @ cameras.transpose(0, 2, 1)
    in_front = projected[:, :, 2] > .01
    xy = projected[:, :, :2] / np.where(in_front, projected[:, :, 2], 1)[:, :, None]
    xy *= np.divide(meta["analysisSize"], meta["training_size"])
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


def audit(root, annotations):
    """Check links against independent rectangles with a fixed object order across views."""
    meta = json.loads((root/"manifest.json").read_text())
    boxes = np.asarray(json.loads(annotations.read_text()), dtype=float)
    if (boxes.ndim != 3 or boxes.shape[0] != len(meta["frames"]) or boxes.shape[2] != 4
            or not np.isfinite(boxes).all() or (boxes[:, :, :2] >= boxes[:, :, 2:]).any()):
        raise ValueError("Expected ordered [x0,y0,x1,y1] rectangles per frame")
    data = (root/"scene.splat").read_bytes()
    links = np.fromfile(root/"links.bin", "<u4").reshape(-1, 3)
    if (hashlib.sha256(data).hexdigest() != meta["sha256"]
            or hashlib.sha256(links.tobytes()).hexdigest() != meta["linksHash"]):
        raise ValueError("Replay checksum mismatch")
    xyz = np.frombuffer(data, "<f4").reshape(-1, 8)[:, :3]
    world = (xyz/meta["scale"] + meta["center"]) * [1, -1, -1]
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


def label(args):
    root = args.output
    meta = json.loads((root/"manifest.json").read_text())
    w,h = meta["dimensions"]
    aw,ah = meta["analysisSize"]
    x,y,rw,rh = meta["roi"]
    if args.model:
        import onnxruntime as ort
        options = ort.SessionOptions()
        options.intra_op_num_threads = 3
        session = ort.InferenceSession(str(args.model), options, providers=["CPUExecutionProvider"])
    for i in range(len(meta["frames"])):
        if args.model:
            image = cv.imread(str(root / (f"{i}-roi.png" if args.crop else f"{i}.jpg")))
            rgb = cv.resize(image,(512,512))[:,:,::-1]/255.
            inp = ((rgb-[.485,.456,.406])/[.229,.224,.225]).astype("f")
            out = session.run(None, {session.get_inputs()[0].name: inp.transpose(2,0,1)[None]})[0][0]
            ids = out.argmax(0)
            # Keep ADE20K chair ID 19, reserving zero for no chair evidence.
            mask = np.where(ids==19,19,0).astype(np.uint8)
            top = np.partition(out,-2,axis=0)[-2:]
            score = np.rint(255/(1+np.exp(top[0]-top[1]))).astype(np.uint8)
            def resize(a):
                if not args.crop:
                    return cv.resize(a,(w,h),interpolation=cv.INTER_NEAREST)
                whole = np.zeros((ah,aw), np.uint8)
                whole[y:y+rh,x:x+rw] = cv.resize(a,(rw,rh),interpolation=cv.INTER_NEAREST)
                return cv.resize(whole,(w,h),interpolation=cv.INTER_NEAREST_EXACT)
            mask,score = resize(mask),resize(score)
        else:
            mask = cv.imread(str(args.masks/f"{i}.png"),cv.IMREAD_GRAYSCALE)
            if mask is None or mask.shape!=(h,w):
                raise ValueError("Expected one full JPEG-sized indexed grayscale mask per view")
            score = np.full_like(mask,255)
        np.stack((mask,score)).tofile(root/f"{i}.bin")


if __name__ == "__main__":
    cv.setNumThreads(3)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--video",type=Path)
    action.add_argument("--model",type=Path)
    action.add_argument("--masks",type=Path)
    action.add_argument("--audit",type=Path)
    parser.add_argument("--mode", choices=["sparse","standard"], default="sparse")
    parser.add_argument("--roi",type=int,nargs=4,metavar=("X","Y","WIDTH","HEIGHT"))
    parser.add_argument("--crop",action="store_true")
    args = parser.parse_args()
    if args.video:
        if not args.roi:
            parser.error("Specify --roi in the 1920-long-edge analysis frame")
        record(args)
    elif args.audit:
        audit(args.output, args.audit)
    else:
        label(args)
