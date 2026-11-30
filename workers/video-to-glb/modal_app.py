"""Modal deployment for the shared Atlas video-to-GLB worker."""

from __future__ import annotations

from pathlib import Path

import modal

CACHE_MOUNT = "/cache"
VGGT_REVISION = "a288dd0f14786c93483e45524328726ab7b1b4ce"

vggt_image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("git", "libgl1", "libglib2.0-0", "libgomp1")
    .uv_pip_install(
        "torch==2.3.1",
        "torchvision==0.18.1",
        "numpy==1.26.4",
        "Pillow>=10.0.0",
        "open3d==0.18.0",
        "trimesh>=4.4.0",
        "huggingface_hub>=0.25.0",
        "einops>=0.8.0",
        "safetensors>=0.4.3",
        "fastapi[standard]>=0.115.0",
        "pydantic>=2.7.0",
    )
    .run_commands(f"git init /opt/vggt && git -C /opt/vggt fetch --depth 1 https://github.com/facebookresearch/vggt.git {VGGT_REVISION} && git -C /opt/vggt checkout FETCH_HEAD")
    .env(
        {
            "PYTHONPATH": "/opt/vggt:/root",
            "HF_HOME": f"{CACHE_MOUNT}/huggingface",
            "TORCH_HOME": f"{CACHE_MOUNT}/torch",
        }
    )
)

vggt_image = vggt_image.add_local_file(
    Path(__file__).with_name("reconstruction.py"), remote_path="/root/reconstruction.py"
)
app = modal.App(name="atlas-video-to-glb", image=vggt_image)
model_cache = modal.Volume.from_name("atlas-vggt-cache", create_if_missing=True)

with vggt_image.imports():
    from fastapi import HTTPException, Request, Response
    from pydantic import ValidationError
    from reconstruction import ReconstructionInput, ReconstructionWorker


@app.cls(
    gpu="L4",
    volumes={CACHE_MOUNT: model_cache},
    timeout=300,
    scaledown_window=60,
)
class VGGTReconstructor:
    @modal.enter()
    def load_model(self) -> None:
        self.worker = ReconstructionWorker(require_cuda=True)
        model_cache.commit()

    @modal.fastapi_endpoint(method="POST", requires_proxy_auth=True)
    async def reconstruct(self, request: Request) -> Response:
        try:
            payload = ReconstructionInput.model_validate(await request.json())
            glb, headers = self.worker.reconstruct(payload)
        except ValidationError:
            raise HTTPException(status_code=422, detail="Invalid reconstruction parameters.") from None
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        return Response(glb, media_type="model/gltf-binary", headers=headers)
