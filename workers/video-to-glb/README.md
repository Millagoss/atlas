# Atlas Video-to-GLB GPU Worker

The worker converts sampled video keyframes into a binary `.glb` room mesh using **VGGT-1B** and **Open3D TSDF** integration. The Akash and Modal deployments use the same reconstruction code.

## Deploy on the Akash trial

1. Use the image tag reported by the **Atlas video worker image** GitHub Actions workflow. Akash needs a public image or read access to a private registry package.
2. Import `akash.yaml` in Akash Console and replace the image tag. The manifest requests one 32 GiB V100, 4 vCPU, 16 GiB RAM, and 20 GiB ephemeral storage. It caps the provider bid at `1000 uact` per block. Review the actual bid and trial credit before deploying.
3. Add `ATLAS_WORKER_TOKEN` as a secret environment variable in Akash Console. Use a randomly generated token and keep it outside the committed manifest.
4. Wait for `/healthz` to return `{"status":"ready"}`. Model weights download on the first container startup. The endpoint uses one replica and processes one job at a time. Check container logs for startup errors.
5. Add the worker's HTTPS URL with `/reconstruct` and the same token to the repository root `.env`.

```env
ATLAS_AKASH_WORKER_URL=https://<worker-host>/reconstruct
ATLAS_AKASH_WORKER_TOKEN=<worker-secret>
```

Restart Atlas and select **Akash GPU**. The worker uses 8 keyframes spread across the clip by default. `ATLAS_MAX_FRAMES` can be raised after checking GPU and system memory. The worker keeps the four most recent results in memory until a restart or a newer job replaces them. Close the trial deployment after testing to stop credit usage.

## Deploy on Modal

1. Install the Modal CLI via `uv` and authenticate:

```powershell
uv tool install modal
modal setup
```

2. Deploy the worker to your Modal workspace:

```powershell
modal deploy workers/video-to-glb/modal_app.py
```

3. Create a Modal proxy token for the worker:

```powershell
modal workspace proxy-tokens create --name atlas-video-to-glb
```

4. Set the printed `reconstruct` URL and proxy token in the repository root `.env`:

```env
ATLAS_MODAL_WORKER_URL=https://<workspace>--atlas-video-to-glb-vggtreconstructor-reconstruct.modal.run
ATLAS_WORKER_TOKEN=wk-<id>.ws-<secret>
```

5. Restart the Atlas dev server, select **Modal GPU**, and scan a video. Mock remains the default when you open Atlas.
