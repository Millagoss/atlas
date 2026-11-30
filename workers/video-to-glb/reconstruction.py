"""Shared VGGT depth and camera inference and Open3D mesh reconstruction."""

from __future__ import annotations

import base64
import binascii
import io
import logging
import os
import tempfile
import time
from typing import Any

from pydantic import BaseModel, Field

MODEL_ID = "facebook/VGGT-1B"
MAX_FRAMES = 32
MAX_FRAME_CHARS = 512 * 1024
TARGET_SCENE_EXTENT = 2.5
logger = logging.getLogger(__name__)


class ReconstructionInput(BaseModel):
    frames: list[str] = Field(min_length=2, max_length=MAX_FRAMES)
    maxFrames: int = Field(default=24, ge=2, le=MAX_FRAMES)
    confPercentile: float = Field(default=25, ge=0, le=100)
    voxelSize: float | None = Field(default=None, ge=0.001, le=1)
    maxTriangles: int = Field(default=180_000, ge=10, le=180_000)


def _decode_frame_to_path(raw: str, path: str) -> None:
    from PIL import Image, UnidentifiedImageError

    if len(raw) > MAX_FRAME_CHARS:
        raise ValueError("A keyframe exceeds the size limit.")
    payload = raw.split(",", 1)[1] if "," in raw and raw.startswith("data:") else raw
    try:
        image_bytes = base64.b64decode(payload, validate=True)
        with Image.open(io.BytesIO(image_bytes), formats=["JPEG", "PNG", "WEBP"]) as img:
            if max(img.size) > 1024:
                raise ValueError("A keyframe exceeds the dimension limit.")
            img.convert("RGB").save(path, format="JPEG", quality=92)
    except (binascii.Error, UnidentifiedImageError, OSError, Image.DecompressionBombError) as error:
        raise ValueError("A keyframe could not be decoded.") from error


def _build_mesh_from_predictions(
    depth_maps: Any,
    depth_conf: Any,
    extrinsics: Any,
    intrinsics: Any,
    rgb_frames: Any,
    conf_percentile: float,
    requested_voxel_size: float | None,
    max_triangles: int,
) -> tuple[bytes, int, int]:
    import numpy as np
    import open3d as o3d
    import open3d.core as o3c
    import trimesh

    num_frames = depth_maps.shape[0]
    valid_depths = depth_maps[np.isfinite(depth_maps) & (depth_maps > 0)]
    if valid_depths.size == 0:
        raise ValueError("VGGT produced no positive depth values.")

    depth_low, depth_high = np.percentile(valid_depths, [2.0, 98.0])
    depth_max = float(max(depth_high * 1.15, depth_low + 0.5))
    scene_span = float(max(depth_high - depth_low, 0.5))
    voxel_size = (
        float(requested_voxel_size)
        if requested_voxel_size and requested_voxel_size > 0
        else float(np.clip(scene_span / 200.0, 0.008, 0.045))
    )

    o3d_device = o3c.Device("CUDA:0" if o3c.cuda.is_available() else "CPU:0")
    vbg = o3d.t.geometry.VoxelBlockGrid(
        attr_names=("tsdf", "weight", "color"),
        attr_dtypes=(o3c.float32, o3c.float32, o3c.float32),
        attr_channels=((1,), (1,), (3,)),
        voxel_size=voxel_size,
        block_resolution=16,
        block_count=4096,
        device=o3d_device,
    )

    for idx in range(num_frames):
        depth_np = np.squeeze(depth_maps[idx]).astype(np.float32).copy()
        conf_np = np.squeeze(depth_conf[idx]).astype(np.float32)

        if conf_percentile > 0 and conf_np.size > 0:
            thresh = np.percentile(conf_np, conf_percentile)
            depth_np[conf_np < thresh] = 0.0
        depth_np[~np.isfinite(depth_np)] = 0.0
        depth_np[depth_np <= 0.01] = 0.0

        # Open3D pairs Float32 depth with Float32 color in the [0, 1] range.
        color_np = np.ascontiguousarray(rgb_frames[idx], dtype=np.float32)
        o3d_depth = o3d.t.geometry.Image(depth_np).to(o3d_device)
        o3d_color = o3d.t.geometry.Image(color_np).to(o3d_device)

        intrinsic_np = intrinsics[idx].astype(np.float64)
        o3d_intrinsic = o3c.Tensor(intrinsic_np, dtype=o3c.float64)

        ext_raw = extrinsics[idx].astype(np.float64)
        if ext_raw.shape == (3, 4):
            ext_4x4 = np.eye(4, dtype=np.float64)
            ext_4x4[:3, :4] = ext_raw
        else:
            ext_4x4 = ext_raw
        o3d_extrinsic = o3c.Tensor(ext_4x4, dtype=o3c.float64)

        frustum_coords = vbg.compute_unique_block_coordinates(
            o3d_depth,
            o3d_intrinsic,
            o3d_extrinsic,
            depth_scale=1.0,
            depth_max=depth_max,
        )
        vbg.integrate(
            frustum_coords,
            o3d_depth,
            o3d_color,
            o3d_intrinsic,
            o3d_intrinsic,
            o3d_extrinsic,
            depth_scale=1.0,
            depth_max=depth_max,
        )

    weight_thresh = 1.5 if num_frames >= 4 else 0.5
    legacy_mesh = vbg.extract_triangle_mesh(weight_threshold=weight_thresh).to_legacy()

    if len(legacy_mesh.triangles) < 10:
        legacy_mesh = vbg.extract_triangle_mesh(weight_threshold=0.1).to_legacy()

    if len(legacy_mesh.triangles) < 10:
        raise ValueError("TSDF mesh extraction produced too few triangles; try clearer overlapping frames.")

    if max_triangles > 0 and len(legacy_mesh.triangles) > max_triangles:
        legacy_mesh = legacy_mesh.simplify_quadric_decimation(target_number_of_triangles=max_triangles)

    legacy_mesh.remove_degenerate_triangles()
    legacy_mesh.remove_duplicated_triangles()
    legacy_mesh.remove_unreferenced_vertices()
    legacy_mesh.compute_vertex_normals()

    vertices = np.asarray(legacy_mesh.vertices, dtype=np.float32).copy()
    faces = np.asarray(legacy_mesh.triangles, dtype=np.int64)

    # Rotate 180 deg around X: OpenCV (+Y down, +Z forward) -> glTF/Three.js (+Y up, -Z forward).
    # Determinant is +1, so triangle winding remains valid.
    vertices[:, 1] *= -1.0
    vertices[:, 2] *= -1.0

    # Center at origin and normalize bounding extent for predictable Three.js framing.
    bbox_min = vertices.min(axis=0)
    bbox_max = vertices.max(axis=0)
    center = (bbox_min + bbox_max) * 0.5
    extent = float(np.max(bbox_max - bbox_min))
    scale = TARGET_SCENE_EXTENT / extent if extent > 1e-6 else 1.0
    vertices = (vertices - center) * scale

    vertex_colors = None
    if legacy_mesh.has_vertex_colors():
        rgb = np.clip(np.asarray(legacy_mesh.vertex_colors) * 255.0, 0, 255).astype(np.uint8)
        alpha = np.full((rgb.shape[0], 1), 255, dtype=np.uint8)
        vertex_colors = np.hstack([rgb, alpha])

    t_mesh = trimesh.Trimesh(
        vertices=vertices,
        faces=faces,
        vertex_colors=vertex_colors,
        process=False,
    )
    glb_bytes = t_mesh.export(file_type="glb")
    return bytes(glb_bytes), int(len(vertices)), int(len(faces))



class ReconstructionWorker:
    def __init__(self, require_cuda: bool = False) -> None:
        import torch
        from huggingface_hub import snapshot_download
        from vggt.models.vggt import VGGT

        has_cuda = torch.cuda.is_available()
        if require_cuda and not has_cuda:
            raise RuntimeError("CUDA is required for the Akash reconstruction worker.")
        self.device = "cuda" if has_cuda else "cpu"
        self.dtype = (
            torch.bfloat16 if has_cuda and torch.cuda.get_device_capability()[0] >= 8 else torch.float16
        )
        self.device_name = torch.cuda.get_device_name() if has_cuda else "CPU"
        logger.info("Loading VGGT on %s", self.device_name)
        checkpoint = snapshot_download(MODEL_ID, allow_patterns=["config.json", "model.safetensors"])
        self.model = VGGT.from_pretrained(checkpoint, enable_point=False, enable_track=False)
        self.model = self.model.to(self.device).eval()
        logger.info("VGGT is ready on %s", self.device_name)

    def reconstruct(
        self, payload: ReconstructionInput, frame_limit: int = MAX_FRAMES
    ) -> tuple[bytes, dict[str, str]]:
        import torch
        from vggt.utils.load_fn import load_and_preprocess_images
        from vggt.utils.pose_enc import pose_encoding_to_extri_intri

        started = time.perf_counter()
        count = min(len(payload.frames), payload.maxFrames, frame_limit)
        # Keep frames spread across the walkthrough even when a host caps the batch.
        frames = [payload.frames[round(i * (len(payload.frames) - 1) / (count - 1))] for i in range(count)]
        uses_cuda = self.device == "cuda"
        if uses_cuda:
            torch.cuda.reset_peak_memory_stats()

        with tempfile.TemporaryDirectory(prefix="atlas-frames-") as temp_dir:
            frame_paths = []
            for idx, frame in enumerate(frames):
                path = os.path.join(temp_dir, f"{idx:04d}.jpg")
                _decode_frame_to_path(frame, path)
                frame_paths.append(path)

            images = load_and_preprocess_images(frame_paths).to(self.device)
            with torch.inference_mode():
                with torch.amp.autocast("cuda", dtype=self.dtype, enabled=uses_cuda):
                    predictions = self.model(images)
                extrinsic, intrinsic = pose_encoding_to_extri_intri(
                    predictions["pose_enc"], images.shape[-2:]
                )

            depths = predictions["depth"][0].float().cpu().numpy()
            confidences = predictions["depth_conf"][0].float().cpu().numpy()
            extrinsics = extrinsic[0].float().cpu().numpy()
            intrinsics = intrinsic[0].float().cpu().numpy()
            rgb_frames = images.float().permute(0, 2, 3, 1).cpu().numpy()

        # Release inference buffers before Open3D allocates the TSDF grid.
        del images, predictions, extrinsic, intrinsic
        if uses_cuda:
            torch.cuda.empty_cache()

        glb, vertices, triangles = _build_mesh_from_predictions(
            depths, confidences, extrinsics, intrinsics, rgb_frames,
            payload.confPercentile, payload.voxelSize, payload.maxTriangles,
        )
        elapsed_ms = round((time.perf_counter() - started) * 1000)
        gpu_peak_mib = torch.cuda.max_memory_reserved() // (1024**2) if uses_cuda else 0
        headers = {
            "X-Atlas-Model": "vggt-1b-tsdf",
            "X-Atlas-Frame-Count": str(count),
            "X-Atlas-Vertices": str(vertices),
            "X-Atlas-Triangles": str(triangles),
            "X-Atlas-Inference-Ms": str(elapsed_ms),
            "X-Atlas-GPU-Peak-MiB": str(gpu_peak_mib),
        }
        logger.info(
            "Reconstructed %d frames into %d vertices and %d triangles in %d ms; PyTorch reserved %d MiB peak GPU memory",
            count, vertices, triangles, elapsed_ms, gpu_peak_mib,
        )
        return glb, headers
