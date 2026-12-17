"""VGGT initialization and gsplat optimization shared by the cloud workers."""

from __future__ import annotations

import base64
import binascii
import io
import time
from typing import Any

from pydantic import BaseModel, Field

MODEL_ID = "facebook/VGGT-1B"
VGGT_REVISION = "a288dd0f14786c93483e45524328726ab7b1b4ce"
MAX_FRAMES = 32
MAX_STEPS = 2000
MAX_BODY_BYTES = 8 * 1024**2
MAX_FRAME_CHARS = 512 * 1024


class SplatReconstructionInput(BaseModel):
    frames: list[str] = Field(min_length=2, max_length=MAX_FRAMES)
    numSteps: int = Field(default=1200, ge=100, le=MAX_STEPS)
    confPercentile: float = Field(default=20, ge=0, le=100)


def _decode_frames(frame_inputs: list[str], max_frames: int) -> list[Any]:
    """Decode base64 data URLs into evenly sampled RGB PIL images."""
    from PIL import Image, ImageOps, UnidentifiedImageError

    if len(frame_inputs) < 2:
        raise ValueError("At least 2 frames are required for 3D reconstruction.")

    selected = frame_inputs
    if len(selected) > max_frames:
        step = (len(selected) - 1) / (max_frames - 1)
        selected = [selected[round(i * step)] for i in range(max_frames)]

    images = []
    for raw in selected:
        if len(raw) > MAX_FRAME_CHARS:
            raise ValueError("A keyframe exceeds the size limit.")
        payload = raw.split(",", 1)[1] if raw.startswith("data:") and "," in raw else raw
        try:
            img_bytes = base64.b64decode(payload, validate=True)
            with Image.open(io.BytesIO(img_bytes), formats=["JPEG", "PNG", "WEBP"]) as img:
                if max(img.size) > 1024:
                    raise ValueError("A keyframe exceeds the dimension limit.")
                images.append(ImageOps.exif_transpose(img).convert("RGB"))
        except (binascii.Error, UnidentifiedImageError, OSError, Image.DecompressionBombError) as error:
            raise ValueError("A keyframe could not be decoded.") from error
    return images


def _prepare_frame_tensors(pil_images: list[Any], device: Any) -> tuple[Any, Any]:
    """Produce aspect-preserving VGGT (mult-of-14, max 518) and crisp 3DGS (max 720) tensors."""
    import numpy as np
    import torch

    first_w, first_h = pil_images[0].size
    vggt_scale = 518.0 / max(first_w, first_h)
    w_vggt = max(14, round((first_w * vggt_scale) / 14) * 14)
    h_vggt = max(14, round((first_h * vggt_scale) / 14) * 14)

    train_scale = min(1.0, 720.0 / max(first_w, first_h))
    w_train = max(64, round((first_w * train_scale) / 2) * 2)
    h_train = max(64, round((first_h * train_scale) / 2) * 2)

    vggt_list = []
    train_list = []
    for img in pil_images:
        vggt_img = img.resize((w_vggt, h_vggt))
        train_img = img.resize((w_train, h_train))
        vggt_arr = np.asarray(vggt_img, dtype=np.float32) / 255.0
        train_arr = np.asarray(train_img, dtype=np.float32) / 255.0
        vggt_list.append(torch.from_numpy(vggt_arr).permute(2, 0, 1))
        train_list.append(torch.from_numpy(train_arr))

    vggt_tensor = torch.stack(vggt_list, dim=0).to(device)  # [S, 3, H_vggt, W_vggt]
    train_tensor = torch.stack(train_list, dim=0).to(device)  # [S, H_train, W_train, 3]
    return vggt_tensor, train_tensor


def _ssim(img1: Any, img2: Any, window_size: int = 11) -> Any:
    """Fast differentiable SSIM for [B, H, W, 3] RGB tensors in [0, 1]."""
    import torch
    import torch.nn.functional as F

    c = 3
    x = img1.permute(0, 3, 1, 2)
    y = img2.permute(0, 3, 1, 2)

    sigma = 1.5
    coords = torch.arange(window_size, dtype=x.dtype, device=x.device) - window_size // 2
    gauss = torch.exp(-(coords**2) / (2 * sigma**2))
    gauss = gauss / gauss.sum()
    kernel_2d = (gauss[:, None] * gauss[None, :]).unsqueeze(0).unsqueeze(0)
    window = kernel_2d.expand(c, 1, window_size, window_size).contiguous()
    pad = window_size // 2

    mu1 = F.conv2d(x, window, padding=pad, groups=c)
    mu2 = F.conv2d(y, window, padding=pad, groups=c)
    mu1_sq = mu1 * mu1
    mu2_sq = mu2 * mu2
    mu1_mu2 = mu1 * mu2

    sigma1_sq = F.conv2d(x * x, window, padding=pad, groups=c) - mu1_sq
    sigma2_sq = F.conv2d(y * y, window, padding=pad, groups=c) - mu2_sq
    sigma12 = F.conv2d(x * y, window, padding=pad, groups=c) - mu1_mu2

    c1 = 0.01**2
    c2 = 0.03**2
    num = (2 * mu1_mu2 + c1) * (2 * sigma12 + c2)
    den = (mu1_sq + mu2_sq + c1) * (sigma1_sq + sigma2_sq + c2)
    return (num / (den + 1e-8)).mean()


def _serialize_splat_bytes(
    means_cv: Any,
    scales_cv: Any,
    quats_wxyz_cv: Any,
    rgba_u8: Any,
    max_splats: int = 240_000,
    *,
    replay: dict[str, Any] | None = None,
) -> tuple[bytes, int]:
    """Rotate OpenCV Y-down Gaussians to Three.js Y-up (`Rx(180)`), normalize, and pack 32B `.splat`."""
    import numpy as np

    if len(means_cv) == 0:
        raise ValueError("Reconstruction produced zero valid Gaussians.")

    if len(means_cv) > max_splats:
        keep_idx = np.argpartition(rgba_u8[:, 3], -max_splats)[-max_splats:]
        means_cv = means_cv[keep_idx]
        scales_cv = scales_cv[keep_idx]
        quats_wxyz_cv = quats_wxyz_cv[keep_idx]
        rgba_u8 = rgba_u8[keep_idx]

    # Proper 180-degree rotation around X axis: (x, y, z) -> (x, -y, -z)
    means = means_cv.copy()
    means[:, 1] *= -1.0
    means[:, 2] *= -1.0

    # Quaternion left-multiplication with q_rx180 = (0, 1, 0, 0): (-qx, qw, -qz, qy)
    q_norm = np.linalg.norm(quats_wxyz_cv, axis=-1, keepdims=True)
    q = quats_wxyz_cv / np.maximum(q_norm, 1e-8)
    quats = np.stack([-q[:, 1], q[:, 0], -q[:, 3], q[:, 2]], axis=-1)

    lo = np.percentile(means, 2, axis=0)
    hi = np.percentile(means, 98, axis=0)
    center = 0.5 * (lo + hi)
    extent = float(np.max(hi - lo))
    scale_factor = (2.5 / extent) if extent > 1e-5 else 1.0

    if replay is not None:
        replay.update(center=center.tolist(), scale=scale_factor)
    means = ((means - center) * scale_factor).astype(np.float32)
    scales = np.clip(scales_cv * scale_factor, 1e-5, 0.45).astype(np.float32)
    quats_u8 = np.clip(np.round(quats * 128.0 + 128.0), 0, 255).astype(np.uint8)
    rgba_u8 = np.asarray(rgba_u8, dtype=np.uint8)

    importance = -rgba_u8[:, 3].astype(np.float32) * (
        scales[:, 0] * scales[:, 1] * scales[:, 2] + 1e-9
    )
    order = np.argsort(importance)
    means = means[order]
    scales = scales[order]
    rgba_u8 = rgba_u8[order]
    quats_u8 = quats_u8[order]

    count = len(means)
    record_dtype = np.dtype(
        [
            ("xyz", "<f4", 3),
            ("scale", "<f4", 3),
            ("rgba", "u1", 4),
            ("rot", "u1", 4),
        ]
    )
    out = np.empty(count, dtype=record_dtype)
    out["xyz"] = means
    out["scale"] = scales
    out["rgba"] = rgba_u8
    out["rot"] = quats_u8
    return out.tobytes(), count


class SplatReconstructionWorker:
    def __init__(self) -> None:
        import torch
        from vggt.models.vggt import VGGT

        if not torch.cuda.is_available():
            raise RuntimeError("A CUDA GPU is required for 3DGS reconstruction.")
        self.device = torch.device("cuda")
        self.device_name = torch.cuda.get_device_name(self.device)
        self.inference_dtype = (
            torch.bfloat16 if torch.cuda.get_device_capability(self.device)[0] >= 8 else torch.float16
        )
        self.model = VGGT.from_pretrained(MODEL_ID).to(self.device).eval()

    def reconstruct(
        self,
        payload: SplatReconstructionInput,
        frame_limit: int = 16,
        step_limit: int = MAX_STEPS,
        max_splats: int = 240_000,
    ) -> tuple[bytes, dict[str, str]]:
        started = time.perf_counter()
        images = _decode_frames(payload.frames, frame_limit)
        steps = min(payload.numSteps, step_limit)
        data, count = self._run_reconstruction(images, steps, payload.confPercentile, max_splats)
        return data, {
            "X-Atlas-Format": "splat",
            "X-Atlas-Model": "vggt-1b-gsplat",
            "X-Atlas-Splat-Count": str(count),
            "X-Atlas-Frame-Count": str(len(images)),
            "X-Atlas-Optimization-Steps": str(steps),
            "X-Atlas-Processing-Ms": str(int((time.perf_counter() - started) * 1000)),
        }

    def _run_reconstruction(
        self,
        pil_images: list[Any],
        num_steps: int,
        conf_percentile: float,
        max_splats: int,
        *,
        replay: dict[str, Any] | None = None,
    ) -> tuple[bytes, int]:
        import numpy as np
        import torch
        import torch.nn.functional as F
        from gsplat import DefaultStrategy, rasterization
        from vggt.utils.pose_enc import pose_encoding_to_extri_intri

        vggt_imgs, train_imgs = _prepare_frame_tensors(pil_images, self.device)
        n_views, h_vggt, w_vggt = vggt_imgs.shape[0], vggt_imgs.shape[2], vggt_imgs.shape[3]
        h_train, w_train = train_imgs.shape[1], train_imgs.shape[2]

        with torch.no_grad():
            with torch.amp.autocast("cuda", dtype=self.inference_dtype):
                predictions = self.model(vggt_imgs.unsqueeze(0))

            pose_enc = predictions["pose_enc"]
            extrinsics_3x4, intrinsics_vggt = pose_encoding_to_extri_intri(
                pose_enc, (h_vggt, w_vggt)
            )
            world_points = predictions["world_points"][0]
            world_conf = predictions["world_points_conf"][0]

            extr_s = extrinsics_3x4[0].float()
            viewmats = (
                torch.eye(4, device=self.device, dtype=torch.float32)
                .unsqueeze(0)
                .repeat(n_views, 1, 1)
            )
            viewmats[:, :3, :4] = extr_s

            ks = intrinsics_vggt[0].float().clone()
            ks[:, 0, :] *= w_train / w_vggt
            ks[:, 1, :] *= h_train / h_vggt

            pts_flat = world_points.float().reshape(n_views, -1, 3)
            conf_flat = world_conf.float().reshape(n_views, -1)

            init_rgb = F.interpolate(
                train_imgs.permute(0, 3, 1, 2),
                size=(h_vggt, w_vggt),
                mode="bilinear",
                align_corners=False,
            ).permute(0, 2, 3, 1)
            rgb_flat = init_rgb.reshape(n_views, -1, 3)

            rot_w2c = extr_s[:, :3, :3]
            trans_w2c = extr_s[:, :3, 3]
            pts_cam = torch.bmm(pts_flat, rot_w2c.transpose(1, 2)) + trans_w2c.unsqueeze(1)
            z_cam = pts_cam[..., 2].clamp(min=0.05)
            fx_per_view = intrinsics_vggt[0, :, 0, 0].float().clamp(min=50.0).unsqueeze(1)
            init_radii = (z_cam / fx_per_view) * 1.45

            pts_all = pts_flat.reshape(-1, 3)
            rgb_all = rgb_flat.reshape(-1, 3)
            conf_all = conf_flat.reshape(-1)
            radii_all = init_radii.reshape(-1)

            finite_mask = (
                torch.isfinite(pts_all).all(dim=-1)
                & torch.isfinite(conf_all)
                & torch.isfinite(radii_all)
            )
            pts_all = pts_all[finite_mask]
            rgb_all = rgb_all[finite_mask]
            conf_all = conf_all[finite_mask]
            radii_all = radii_all[finite_mask]

            if conf_all.numel() == 0:
                raise ValueError("VGGT produced no valid points for these keyframes.")
            conf_thresh = torch.quantile(conf_all, conf_percentile / 100.0)
            good = conf_all >= conf_thresh
            pts_all = pts_all[good]
            rgb_all = rgb_all[good]
            radii_all = radii_all[good]

            target_init = 70_000
            if len(pts_all) > target_init:
                choice = torch.randperm(len(pts_all), device=self.device)[:target_init]
                pts_all = pts_all[choice]
                rgb_all = rgb_all[choice]
                radii_all = radii_all[choice]

            lo = torch.quantile(pts_all, 0.02, dim=0)
            hi = torch.quantile(pts_all, 0.98, dim=0)
            scene_scale = max(float(torch.max(hi - lo).item()), 0.5)
            init_radii_clamped = radii_all.clamp(scene_scale * 5e-4, scene_scale * 0.06)

        del predictions, world_points, world_conf, vggt_imgs, pts_flat, conf_flat
        del pose_enc, extrinsics_3x4, intrinsics_vggt, extr_s, init_rgb, rgb_flat
        del pts_cam, z_cam, init_radii, conf_all, radii_all, finite_mask, good
        torch.cuda.empty_cache()

        params = torch.nn.ParameterDict(
            {
                "means": torch.nn.Parameter(pts_all.clone()),
                "scales": torch.nn.Parameter(
                    torch.log(init_radii_clamped).unsqueeze(-1).repeat(1, 3).clone()
                ),
                "quats": torch.nn.Parameter(
                    torch.tensor([1.0, 0.0, 0.0, 0.0], device=self.device)
                    .unsqueeze(0)
                    .repeat(len(pts_all), 1)
                    .clone()
                ),
                "opacities": torch.nn.Parameter(
                    torch.full((len(pts_all),), 0.4, device=self.device)
                ),
                "colors": torch.nn.Parameter(
                    torch.logit(rgb_all.clamp(1e-3, 1.0 - 1e-3)).clone()
                ),
            }
        )

        optimizers = {
            "means": torch.optim.Adam([params["means"]], lr=1.6e-4 * scene_scale, eps=1e-15),
            "scales": torch.optim.Adam([params["scales"]], lr=5e-3, eps=1e-15),
            "quats": torch.optim.Adam([params["quats"]], lr=1e-3, eps=1e-15),
            "opacities": torch.optim.Adam([params["opacities"]], lr=5e-2, eps=1e-15),
            "colors": torch.optim.Adam([params["colors"]], lr=1e-2, eps=1e-15),
        }
        scheduler = torch.optim.lr_scheduler.ExponentialLR(
            optimizers["means"], gamma=0.05 ** (1.0 / max(1, num_steps))
        )

        strategy = DefaultStrategy(
            prune_opa=0.01,
            grow_grad2d=0.00025,
            grow_scale3d=0.015,
            prune_scale3d=0.12,
            refine_start_iter=150,
            refine_stop_iter=min(900, int(num_steps * 0.78)),
            refine_every=100,
            reset_every=2500,
            absgrad=False,
            verbose=False,
        )
        strategy.check_sanity(params, optimizers)
        strategy_state = strategy.initialize_state(scene_scale=scene_scale)

        order = torch.randperm(n_views, device=self.device)
        for step in range(num_steps):
            if step % n_views == 0:
                order = torch.randperm(n_views, device=self.device)
            view_idx = int(order[step % n_views].item())

            gt_image = train_imgs[view_idx : view_idx + 1]
            cam_viewmat = viewmats[view_idx : view_idx + 1]
            cam_k = ks[view_idx : view_idx + 1]

            scales = torch.exp(params["scales"])
            opacities = torch.sigmoid(params["opacities"])
            colors = torch.sigmoid(params["colors"])
            bg = torch.rand((1, 1, 1, 3), device=self.device)

            render_colors, render_alphas, info = rasterization(
                means=params["means"],
                quats=params["quats"],
                scales=scales,
                opacities=opacities,
                colors=colors,
                viewmats=cam_viewmat,
                Ks=cam_k,
                width=w_train,
                height=h_train,
                packed=False,
                absgrad=False,
                near_plane=0.01,
                far_plane=scene_scale * 20.0,
            )

            strategy.step_pre_backward(params, optimizers, strategy_state, step, info)

            comp_img = render_colors + (1.0 - render_alphas) * bg
            l1 = F.l1_loss(comp_img, gt_image)
            ssim_val = _ssim(comp_img, gt_image)
            loss = 0.8 * l1 + 0.2 * (1.0 - ssim_val)
            if torch.isfinite(loss):
                loss.backward()
                strategy.step_post_backward(
                    params, optimizers, strategy_state, step, info, packed=False
                )
                for opt in optimizers.values():
                    opt.step()
            for opt in optimizers.values():
                opt.zero_grad(set_to_none=True)
            scheduler.step()

        with torch.no_grad():
            final_means = params["means"].detach()
            final_scales = torch.exp(params["scales"].detach())
            final_quats = params["quats"].detach()
            final_opacities = torch.sigmoid(params["opacities"].detach())
            final_colors = torch.sigmoid(params["colors"].detach())

            max_scale = final_scales.max(dim=-1).values
            valid = (final_opacities > 0.03) & (max_scale < scene_scale * 0.25)
            valid = (
                valid
                & torch.isfinite(final_means).all(dim=-1)
                & torch.isfinite(final_scales).all(dim=-1)
                & torch.isfinite(final_quats).all(dim=-1)
                & torch.isfinite(final_colors).all(dim=-1)
            )

            means_np = final_means[valid].cpu().numpy().astype(np.float32)
            scales_np = final_scales[valid].cpu().numpy().astype(np.float32)
            quats_np = final_quats[valid].cpu().numpy().astype(np.float32)
            rgb_np = final_colors[valid].cpu().numpy()
            opa_np = final_opacities[valid].cpu().numpy()
            rgba_u8 = np.concatenate(
                [
                    np.clip(np.round(rgb_np * 255.0), 0, 255).astype(np.uint8),
                    np.clip(np.round(opa_np * 255.0), 0, 255).astype(np.uint8)[:, None],
                ],
                axis=-1,
            )

        # Opt-in local replay only. No camera buffers or images in HTTP responses.
        if replay is not None:
            replay.update(
                poses=viewmats.detach().cpu().tolist(),
                intrinsics=ks.detach().cpu().tolist(),
                training_size=[w_train, h_train],
            )
        return _serialize_splat_bytes(
            means_np, scales_np, quats_np, rgba_u8, max_splats, replay=replay
        )
