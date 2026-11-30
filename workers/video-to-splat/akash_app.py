"""Authenticated, single-replica HTTP job API for the Akash 3DGS worker."""

import asyncio
from contextlib import asynccontextmanager
import logging
import os
from secrets import compare_digest
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from splat_reconstruction import (
    MAX_BODY_BYTES,
    MAX_FRAMES,
    MAX_STEPS,
    SplatReconstructionInput,
    SplatReconstructionWorker,
)

logger = logging.getLogger("uvicorn.error")


@asynccontextmanager
async def lifespan(app: FastAPI):
    token = os.environ.get("ATLAS_WORKER_TOKEN", "").strip()
    if not token:
        raise RuntimeError("ATLAS_WORKER_TOKEN is required.")
    app.state.token = f"Bearer {token}".encode()
    app.state.frame_limit = int(os.environ.get("ATLAS_MAX_FRAMES", "8"))
    app.state.step_limit = int(os.environ.get("ATLAS_MAX_STEPS", "400"))
    app.state.max_splats = int(os.environ.get("ATLAS_MAX_SPLATS", "64000"))
    if not (
        2 <= app.state.frame_limit <= MAX_FRAMES
        and 100 <= app.state.step_limit <= MAX_STEPS
        and 1 <= app.state.max_splats <= 240_000
    ):
        raise RuntimeError("Invalid Atlas frame, optimization step, or splat limit.")

    app.state.jobs = {}
    logger.info("Loading VGGT weights for 3DGS")
    app.state.worker = await run_in_threadpool(SplatReconstructionWorker)
    logger.info("Atlas 3DGS worker ready on %s", app.state.worker.device_name)
    yield
    await asyncio.gather(*app.state.jobs.values(), return_exceptions=True)


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


def authorize(request: Request) -> None:
    supplied = request.headers.get("authorization", "").encode()
    if not compare_digest(supplied, request.app.state.token):
        raise HTTPException(status_code=401, detail="Invalid worker authorization.")


@app.get("/healthz")
async def health() -> dict[str, str]:
    return {"status": "ready"}


async def run_job(app: FastAPI, payload: SplatReconstructionInput) -> Response:
    try:
        data, headers = await run_in_threadpool(
            app.state.worker.reconstruct,
            payload,
            app.state.frame_limit,
            app.state.step_limit,
            app.state.max_splats,
        )
        logger.info(
            "3DGS ready in %s ms: %s frames, %s optimization steps, %s splats",
            headers["X-Atlas-Processing-Ms"],
            headers["X-Atlas-Frame-Count"],
            headers["X-Atlas-Optimization-Steps"],
            headers["X-Atlas-Splat-Count"],
        )
        return Response(data, media_type="application/octet-stream", headers=headers)
    except ValueError as error:
        return JSONResponse({"detail": str(error)}, status_code=422)
    except Exception:
        logger.exception("Atlas 3DGS reconstruction failed")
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
        payload = SplatReconstructionInput.model_validate_json(body)
    except ValidationError:
        raise HTTPException(status_code=422, detail="Invalid reconstruction parameters.") from None

    jobs = request.app.state.jobs
    if any(not job.done() for job in jobs.values()):
        raise HTTPException(status_code=429, detail="The GPU is already reconstructing a scene.")
    if len(jobs) == 4:
        del jobs[next(iter(jobs))]
    job_id = uuid4().hex
    jobs[job_id] = asyncio.create_task(run_job(request.app, payload))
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
