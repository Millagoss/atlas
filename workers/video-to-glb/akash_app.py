"""Authenticated FastAPI worker for a single Akash GPU replica."""

import asyncio
from contextlib import asynccontextmanager
import logging
import os
from secrets import compare_digest
import sys
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from reconstruction import MAX_FRAMES, ReconstructionInput, ReconstructionWorker

MAX_BODY_BYTES = 8 * 1024**2
MAX_CACHED_JOBS = 4
logger = logging.getLogger("uvicorn.error")


@asynccontextmanager
async def lifespan(app: FastAPI):
    token = os.environ["ATLAS_WORKER_TOKEN"].strip()
    if not token:
        raise RuntimeError("ATLAS_WORKER_TOKEN is required.")
    frame_limit = int(os.environ.get("ATLAS_MAX_FRAMES", "8"))
    if not 2 <= frame_limit <= MAX_FRAMES:
        raise RuntimeError(f"ATLAS_MAX_FRAMES must be between 2 and {MAX_FRAMES}.")

    app.state.token = f"Bearer {token}".encode()
    app.state.frame_limit = frame_limit
    app.state.jobs = {}
    logger.info("Loading VGGT weights")
    app.state.worker = await run_in_threadpool(ReconstructionWorker, require_cuda=True)
    logger.info("Atlas worker ready on %s with up to %d frames", app.state.worker.device_name, frame_limit)
    yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


def authorize(request: Request) -> None:
    supplied = request.headers.get("authorization", "").encode()
    if not compare_digest(supplied, request.app.state.token):
        raise HTTPException(status_code=401, detail="Invalid worker authorization.")


@app.get("/healthz")
async def health() -> dict[str, str]:
    return {"status": "ready"}


async def run_job(worker: ReconstructionWorker, payload: ReconstructionInput, frame_limit: int):
    try:
        glb, headers = await run_in_threadpool(worker.reconstruct, payload, frame_limit)
        if sys.platform == "linux":
            import resource

            # Linux reports process peak resident memory in KiB.
            headers["X-Atlas-RAM-Peak-MiB"] = str(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss // 1024)
        logger.info(
            "GLB ready in %s ms: %s frames, %s triangles, %s MiB peak PyTorch GPU, %s MiB peak process RAM",
            headers["X-Atlas-Inference-Ms"], headers["X-Atlas-Frame-Count"], headers["X-Atlas-Triangles"],
            headers["X-Atlas-GPU-Peak-MiB"], headers.get("X-Atlas-RAM-Peak-MiB", "unavailable"),
        )
        return Response(glb, media_type="model/gltf-binary", headers=headers)
    except ValueError as error:
        return JSONResponse({"detail": str(error)}, status_code=422)
    except Exception:
        logger.exception("Atlas reconstruction failed")
        return JSONResponse({"detail": "GPU reconstruction failed. See worker logs."}, status_code=500)


@app.post("/reconstruct")
async def submit(request: Request) -> JSONResponse:
    authorize(request)
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_BODY_BYTES:
            raise HTTPException(status_code=413, detail="Keyframe payload is too large.")
        body.extend(chunk)
    try:
        payload = ReconstructionInput.model_validate_json(body)
    except ValidationError:
        raise HTTPException(status_code=422, detail="Invalid reconstruction parameters.") from None

    jobs = request.app.state.jobs
    if any(not task.done() for task in jobs.values()):
        raise HTTPException(status_code=429, detail="The GPU is already reconstructing a mesh.")
    if len(jobs) == MAX_CACHED_JOBS:
        del jobs[next(iter(jobs))]

    job_id = uuid4().hex
    jobs[job_id] = asyncio.create_task(
        run_job(request.app.state.worker, payload, request.app.state.frame_limit)
    )
    return JSONResponse({"jobId": job_id}, status_code=202)


@app.get("/reconstruct/{job_id}")
async def result(request: Request, job_id: str) -> Response:
    authorize(request)
    job = request.app.state.jobs.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Reconstruction job is unavailable.")
    if not job.done():
        return JSONResponse({"status": "running"}, status_code=202)
    return job.result()
