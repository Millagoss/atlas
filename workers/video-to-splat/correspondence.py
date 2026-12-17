"""RFC-101. CPU projection of final, file-ordered Gaussian centers into submitted frames."""
from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True)
class Camera:
    request_index: int
    world_to_camera: np.ndarray
    intrinsics: np.ndarray
    training_size: tuple[int, int]
    source_size: tuple[int, int]


def _project(points, radii, alpha, camera):
    """Approximate the first opaque layer by compositing bounded Gaussian footprints."""
    width, height = camera.source_size
    tw, th = camera.training_size
    matrix = np.asarray(camera.world_to_camera)
    k = np.asarray(camera.intrinsics)
    if (not 0 <= camera.request_index < 32 or not 0 < width <= 1024
            or not 0 < height <= 1024 or min(tw, th) <= 0
            or matrix.shape != (4, 4) or k.shape != (3, 3)
            or not np.isfinite(matrix).all() or not np.isfinite(k).all()
            or min(k[0, 0], k[1, 1]) <= 0):
        raise ValueError("Invalid source camera")
    local = points @ matrix[:3, :3].T + matrix[:3, 3]
    z = local[:, 2]
    ids = np.flatnonzero((z > 0.01) & (alpha > 0))
    # gsplat pixel centers are half-integers. Scale to JPEG edges before flooring.
    uv = (local[ids] @ k.T)[:, :2] / z[ids, None] * [width / tw, height / th]
    inside = ((uv >= 0) & (uv < [width, height])).all(axis=1)
    ids, uv = ids[inside], uv[inside]
    x, y = np.floor(uv).astype(np.int32).T
    centers = y * width + x
    sigma = np.clip(radii[ids] * k[0, 0] * width / (tw * z[ids]), 0.55, 3)
    # Limit temporary storage to one view. Only evaluate pixels with a candidate center.
    occupied = np.zeros(width * height, bool)
    occupied[centers] = True
    pixels, depths, weights = [], [], []
    for dy in range(-3, 4):
        for dx in range(-3, 4):
            u, v = x + dx, y + dy
            valid = (u >= 0) & (u < width) & (v >= 0) & (v < height)
            sel = np.flatnonzero(valid)
            pixel = v[sel] * width + u[sel]
            sel = sel[occupied[pixel]]
            dist2 = (u[sel] + .5 - uv[sel, 0]) ** 2 + (v[sel] + .5 - uv[sel, 1]) ** 2
            contribution = alpha[ids[sel]] * np.exp(-0.5 * dist2 / sigma[sel] ** 2)
            keep = contribution >= .03
            pixels.append((v[sel] * width + u[sel])[keep])
            depths.append(z[ids[sel]][keep])
            weights.append(contribution[keep])
    pixel, depth, weight = map(np.concatenate, (pixels, depths, weights))
    front = np.full(width * height, np.inf)
    if pixel.size:
        order = np.lexsort((depth, pixel))
        pixel, depth = pixel[order], depth[order]
        # Accumulated opacity = 1 - product(1 - alpha), reset on pixel boundaries.
        loss = -np.log1p(-np.minimum(weight[order].astype(float), .99999))
        total = np.cumsum(loss)
        starts = np.r_[0, np.flatnonzero(np.diff(pixel)) + 1]
        base = np.repeat(total[starts] - loss[starts], np.diff(np.r_[starts, pixel.size]))
        opaque = total - base >= -np.log(.65)
        np.minimum.at(front, pixel[opaque], depth[opaque])
    residual = np.abs(z[ids] - front[centers])
    tolerance = np.maximum(.015 * z[ids], np.minimum(2 * radii[ids], .05 * z[ids]))
    visible = residual <= tolerance
    quality = np.clip(np.rint(127 * alpha[ids] / (1 + residual / tolerance)), 1, 127)
    words = (quality.astype(np.uint32) << 25) | (y.astype(np.uint32) << 15)
    words |= (x.astype(np.uint32) << 5) | camera.request_index
    return ids[visible], words[visible]


def project_splats(data: bytes, center, scale: float, cameras: list[Camera]) -> np.ndarray:
    """Return three little-endian uint32 links per exported splat, zero for missing."""
    if (not data or len(data) % 32 or len(data) > 240_000 * 32
            or not np.isfinite(scale) or scale <= 0 or np.shape(center) != (3,)
            or not np.isfinite(center).all() or not 1 <= len(cameras) <= 8
            or len({c.request_index for c in cameras}) != len(cameras)):
        raise ValueError("Invalid splat geometry, transform or camera list")
    rows = np.frombuffer(data, dtype="<f4").reshape(-1, 8)
    if not np.isfinite(rows[:, :6]).all() or (rows[:, 3:6] <= 0).any():
        raise ValueError("Invalid Gaussian center or scale")
    points = (rows[:, :3] / scale + center) * [1, -1, -1]
    radii = np.median(rows[:, 3:6], axis=1) / scale
    alpha = np.frombuffer(data, dtype=np.uint8)[27::32] / 255.
    links = np.zeros((len(rows), len(cameras)), dtype="<u4")
    used_poses = []
    cameras = sorted(cameras, key=lambda c: c.request_index)
    for j, camera in enumerate(cameras):
        ids, words = _project(points, radii, alpha, camera)
        if any(np.allclose(camera.world_to_camera, pose, atol=1e-5) for pose in used_poses):
            continue
        used_poses.append(camera.world_to_camera)
        links[ids, j] = words
    result = np.zeros((len(rows), 3), dtype="<u4")
    # Greedily spread equally good votes across the camera path. Index order alone
    # would give opaque surfaces the first three frames even on a long baseline.
    origins = np.array([-c.world_to_camera[:3, :3].T @ c.world_to_camera[:3, 3] for c in cameras])
    distance = np.linalg.norm(origins[:, None] - origins[None, :], axis=2)
    distance /= max(distance.max(), 1e-8)
    quality = (links >> 25).astype(np.float32)
    diversity = np.ones_like(quality)
    indices = np.arange(len(rows))
    for slot in range(min(3, len(cameras))):
        best = (quality * (.35 + .65 * diversity)).argmax(axis=1)
        result[:, slot] = links[indices, best]
        links[indices, best] = 0
        quality[indices, best] = 0
        diversity = np.minimum(diversity, distance[best])
    return result
