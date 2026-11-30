"""Check the Akash HTTP contract without downloading model weights."""

from threading import Event
from time import monotonic, sleep
from unittest import TestCase, main
from unittest.mock import patch

from fastapi.testclient import TestClient

import akash_app


class AkashApiTests(TestCase):
    def test_reconstruction_is_authenticated_bounded_and_returns_glb(self):
        release = Event()
        glb = b"glTF-test"
        auth = {"Authorization": "Bearer unit-test-token"}
        payload = {"frames": ["first-frame", "last-frame"]}

        def reconstruct(_, frame_limit):
            self.assertEqual(frame_limit, 8)
            self.assertTrue(release.wait(5))
            return glb, {
                "X-Atlas-Frame-Count": "2",
                "X-Atlas-Triangles": "10",
                "X-Atlas-Inference-Ms": "15",
                "X-Atlas-GPU-Peak-MiB": "10",
            }

        with patch.dict("os.environ", {"ATLAS_WORKER_TOKEN": "unit-test-token", "ATLAS_MAX_FRAMES": "8"}), patch.object(
            akash_app, "ReconstructionWorker"
        ) as worker, TestClient(akash_app.app) as client:
            worker.return_value.reconstruct.side_effect = reconstruct
            self.assertEqual(client.get("/healthz").status_code, 200)
            self.assertEqual(client.post("/reconstruct", json=payload).status_code, 401)
            self.assertEqual(client.post("/reconstruct", headers=auth, json={"frames": []}).status_code, 422)
            self.assertEqual(client.post("/reconstruct", headers=auth, content=b"0" * (8 * 1024**2 + 1)).status_code, 413)
            worker.return_value.reconstruct.assert_not_called()

            try:
                submission = client.post("/reconstruct", headers=auth, json=payload)
                self.assertEqual(submission.status_code, 202)
                url = f"/reconstruct/{submission.json()['jobId']}"
                self.assertEqual(client.get(url).status_code, 401)
                self.assertEqual(client.get(url, headers=auth).status_code, 202)
                self.assertEqual(client.post("/reconstruct", headers=auth, json=payload).status_code, 429)
            finally:
                release.set()

            deadline = monotonic() + 5
            response = client.get(url, headers=auth)
            while response.status_code == 202 and monotonic() < deadline:
                sleep(0.01)
                response = client.get(url, headers=auth)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.headers["Content-Type"], "model/gltf-binary")
            self.assertEqual(response.content, glb)
            worker.return_value.reconstruct.assert_called_once()


if __name__ == "__main__":
    main()
