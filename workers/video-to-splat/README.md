# Atlas video-to-splat worker

The worker initializes cameras and points with VGGT-1B, optimizes Gaussians with gsplat, and returns binary `.splat` data for Atlas Studio.

## Akash trial

1. Replace `REPLACE_WITH_ATLAS_COMMIT` in [akash.yaml](akash.yaml) with a public Atlas commit containing the worker.
2. Import the SDL in Akash Console and resolve `ac-secret://ATLAS_WORKER_TOKEN` to the Akash worker bearer secret.
3. Review the bid and runtime limit, then deploy. The SDL requests a 32 GiB V100 and caps the trial at eight frames, 400 optimization steps, and 64,000 splats.
4. Once `GET /healthz` returns ready, set these server-side values in the workspace `.env.local`.

   ```dotenv
   ATLAS_AKASH_SPLAT_WORKER_URL=https://<worker-host>/reconstruct
   ATLAS_AKASH_WORKER_TOKEN=<worker-secret>
   ```

Restart the web app and select **3DGS Splat → Akash 3DGS**. The application authenticates and polls the worker on the server. Each worker accepts one job at a time.

## Modal

Modal requires a valid payment method for GPU access. Create a Modal secret named `atlas-worker-auth` with the key `ATLAS_WORKER_TOKEN` in your deployment environment, then run:

```powershell
modal deploy workers/video-to-splat/modal_app.py
```

Set `ATLAS_MODAL_SPLAT_WORKER_URL` to the HTTPS endpoint and `ATLAS_WORKER_TOKEN` to the corresponding secret in `.env.local`. Restart the web app and select **3DGS Splat → Modal 3DGS**. The Akash URL takes precedence when both are set.
