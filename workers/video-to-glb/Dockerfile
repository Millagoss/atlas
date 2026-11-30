FROM python:3.11-slim-bookworm

ARG VGGT_REVISION=a288dd0f14786c93483e45524328726ab7b1b4ce

ENV PYTHONPATH=/opt/vggt \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    HF_HOME=/home/atlas/.cache/huggingface \
    OMP_NUM_THREADS=4 \
    OPENBLAS_NUM_THREADS=4

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git libgl1 libglib2.0-0 libgomp1 \
    && rm -rf /var/lib/apt/lists/* \
    && git init /opt/vggt \
    && git -C /opt/vggt fetch --depth 1 https://github.com/facebookresearch/vggt.git "$VGGT_REVISION" \
    && git -C /opt/vggt checkout FETCH_HEAD

RUN python -m pip install --no-cache-dir --index-url https://download.pytorch.org/whl/cu121 \
        torch==2.3.1 torchvision==0.18.1 \
    && python -m pip install --no-cache-dir \
        numpy==1.26.4 'Pillow>=10.0.0' open3d-cpu==0.18.0 'trimesh>=4.4.0' \
        'huggingface_hub>=0.25.0' 'einops>=0.8.0' 'safetensors>=0.4.3' \
        'fastapi>=0.115.0' 'uvicorn>=0.32.0'

WORKDIR /app
COPY akash_app.py reconstruction.py ./
RUN useradd --create-home --uid 10001 atlas
USER atlas

EXPOSE 8000
CMD ["uvicorn", "akash_app:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
