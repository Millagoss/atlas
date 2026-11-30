"""Modal deployment for the shared Atlas video-to-splat worker."""

from __future__ import annotations

import os
from pathlib import Path
from secrets import compare_digest

import modal

# The same PyTorch, Python, and CUDA versions are used for the Akash build.
WHEEL_INDEX = "https://docs.gsplat.studio/whl"
CACHE_PATH = "/cache/huggingface"
CORE_PATH = Path(__file__).with_name("splat_reconstruction.py")
APP_NAME = "atlas-vggt-splat-worker"

image = (
    modal.Image.debian_slim(python_version="3.10")
    .apt_install("git", "libgl1", "libglib2.0-0", "libgomp1")
    .pip_install(
        "torch==2.4.0",
        "torchvision==0.19.0",
        index_url="https://download.pytorch.org/whl/cu121",
    )
    .pip_install(
        "gsplat==1.4.0+pt24cu121",
        "numpy==1.26.4",
        "Pillow>=10.0.0",
        "huggingface_hub>=0.25.0",
        "einops",
        "safetensors",
        "fastapi[standard]>=0.115.0",
        "git+https://github.com/facebookresearch/vggt.git@a288dd0f14786c93483e45524328726ab7b1b4ce",
        extra_index_url=WHEEL_INDEX,
    )
    .env({"HF_HOME": CACHE_PATH, "PYTHONPATH": "/root"})
    .add_local_file(CORE_PATH, remote_path="/root/splat_reconstruction.py")
)

with image.imports():
    from fastapi import HTTPException, Request, Response
    from pydantic import ValidationError
    from splat_reconstruction import MAX_BODY_BYTES, SplatReconstructionInput, SplatReconstructionWorker

app = modal.App(APP_NAME)
weights_volume = modal.Volume.from_name("atlas-vggt-weights", create_if_missing=True)


@app.cls(
    gpu="L4",
    image=image,
    volumes={CACHE_PATH: weights_volume},
    secrets=[modal.Secret.from_name("atlas-worker-auth", required_keys=["ATLAS_WORKER_TOKEN"])],
    scaledown_window=60,
    timeout=600,
)
class VggtSplatWorker:
    @modal.enter()
    def load_model(self) -> None:
        token = os.environ.get("ATLAS_WORKER_TOKEN", "").strip()
        if not token:
            raise RuntimeError("ATLAS_WORKER_TOKEN is required.")
        self.token = f"Bearer {token}".encode()
        self.worker = SplatReconstructionWorker()
        weights_volume.commit()

    @modal.fastapi_endpoint(method="POST")
    async def reconstruct(self, request: Request) -> Response:
        if not compare_digest(request.headers.get("authorization", "").encode(), self.token):
            raise HTTPException(status_code=401, detail="Invalid worker authorization.")

        body = bytearray()
        async for chunk in request.stream():
            if len(body) + len(chunk) > MAX_BODY_BYTES:
                raise HTTPException(status_code=413, detail="Keyframe payload is too large.")
            body.extend(chunk)
        try:
            payload = SplatReconstructionInput.model_validate_json(body)
            data, headers = self.worker.reconstruct(payload)
        except ValidationError:
            raise HTTPException(status_code=422, detail="Invalid reconstruction parameters.") from None
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        return Response(data, media_type="application/octet-stream", headers=headers)
