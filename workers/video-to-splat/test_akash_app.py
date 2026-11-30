"""CPU checks for the Akash 3DGS API and on-disk splat layout."""

import io
from base64 import b64encode
from threading import Event
from time import monotonic, sleep
from unittest import TestCase, main
from unittest.mock import patch

from fastapi.testclient import TestClient
import numpy as np
from PIL import Image

from akash_app import app
from splat_reconstruction import _decode_frames, _serialize_splat_bytes


class TestAkashSplatWorker(TestCase):
    def test_authenticated_job_submission_and_result(self):
        started = Event()
        finish = Event()
        output = bytes(64)

        class FakeWorker:
            device_name = "test GPU"

            def reconstruct(self, payload, frame_limit, step_limit, max_splats):
                started.set()
                if not finish.wait(timeout=5):
                    raise RuntimeError("Test failed to release the fake worker.")
                self_args = (len(payload.frames), frame_limit, step_limit, max_splats)
                if self_args != (2, 8, 400, 64000):
                    raise ValueError(f"Unexpected trial limits: {self_args}")
                return output, {
                    "X-Atlas-Processing-Ms": "10",
                    "X-Atlas-Frame-Count": "2",
                    "X-Atlas-Optimization-Steps": "400",
                    "X-Atlas-Splat-Count": "2",
                }

        auth = {"Authorization": "Bearer test-token"}
        frames = {"frames": ["a", "b"]}
        with (
            patch.dict("os.environ", {"ATLAS_WORKER_TOKEN": "test-token"}, clear=True),
            patch("akash_app.SplatReconstructionWorker", FakeWorker),
            TestClient(app) as client,
        ):
            self.assertEqual(client.get("/healthz").status_code, 200)
            self.assertEqual(client.post("/reconstruct", json=frames).status_code, 401)
            self.assertEqual(client.post("/reconstruct", headers=auth, json={}).status_code, 422)
            self.assertEqual(
                client.post("/reconstruct", headers=auth, content=bytes(8 * 1024**2 + 1)).status_code,
                413,
            )
            job = client.post("/reconstruct", headers=auth, json=frames)
            self.assertEqual(job.status_code, 202)
            result_path = f"/reconstruct/{job.json()['jobId']}"
            try:
                self.assertTrue(started.wait(timeout=5))
                self.assertEqual(client.get(result_path).status_code, 401)
                self.assertEqual(client.get(result_path, headers=auth).status_code, 202)
                self.assertEqual(
                    client.post("/reconstruct", headers=auth, json=frames).status_code, 429
                )
            finally:
                finish.set()
            deadline = monotonic() + 5
            result = client.get(result_path, headers=auth)
            while result.status_code == 202 and monotonic() < deadline:
                sleep(0.01)
                result = client.get(result_path, headers=auth)
            self.assertEqual(result.status_code, 200)
            self.assertEqual(result.content, output)
            self.assertEqual(result.headers["content-type"], "application/octet-stream")
            self.assertEqual(result.headers["x-atlas-splat-count"], "2")

    def test_startup_requires_a_secret(self):
        with patch.dict("os.environ", {"ATLAS_WORKER_TOKEN": "   "}, clear=True):
            with self.assertRaisesRegex(RuntimeError, "ATLAS_WORKER_TOKEN is required"):
                with TestClient(app):
                    self.fail("The worker started without authentication.")

    def test_bounded_decoder_preserves_first_and_last_frame(self):
        frames = []
        for color in (1, 2, 3):
            with io.BytesIO() as buffer:
                Image.new("RGB", (8, 8), (color, 0, 0)).save(buffer, format="PNG")
                frames.append(b64encode(buffer.getvalue()).decode())
        images = _decode_frames(frames, 2)
        self.assertEqual([image.getpixel((0, 0)) for image in images], [(1, 0, 0), (3, 0, 0)])
        with self.assertRaisesRegex(ValueError, "could not be decoded"):
            _decode_frames(["!", "!"], 2)

    def test_splat_export_has_32_byte_records(self):
        means = np.array([[0, 0, 0], [1, 2, 3]], dtype=np.float32)
        scales = np.full((2, 3), 0.1, dtype=np.float32)
        quaternions = np.array([[1, 0, 0, 0], [1, 0, 0, 0]], dtype=np.float32)
        colors = np.array([[0, 1, 2, 127], [3, 4, 5, 255]], dtype=np.uint8)
        data, count = _serialize_splat_bytes(means, scales, quaternions, colors, max_splats=1)
        self.assertEqual(len(data), 32)
        self.assertEqual(count, 1)
        self.assertEqual(data[24:28], bytes([3, 4, 5, 255]))
        self.assertEqual(data[28:32], bytes([128, 255, 128, 128]))


if __name__ == "__main__":
    main()
