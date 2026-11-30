import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tsConfigPaths from "vite-tsconfig-paths";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(({ mode }) => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const workerEnvNames = [
    "ATLAS_AKASH_WORKER_URL",
    "ATLAS_AKASH_SPLAT_WORKER_URL",
    "ATLAS_AKASH_WORKER_TOKEN",
    "ATLAS_MODAL_WORKER_URL",
    "ATLAS_MODAL_SPLAT_WORKER_URL",
    "ATLAS_WORKER_TOKEN",
  ] as const;
  const env = loadEnv(mode, root, [...workerEnvNames]);
  for (const name of workerEnvNames) {
    if (env[name] !== undefined) process.env[name] ??= env[name];
  }

  return {
    plugins: [
      tsConfigPaths(),
      tailwindcss(),
      tanstackStart({
        srcDirectory: "app",
      }),
      viteReact(),
    ],
    optimizeDeps: {
      exclude: ["onnxruntime-web", "onnxruntime-web/webgpu"],
    },
    ssr: {
      external: ["onnxruntime-web", "onnxruntime-web/webgpu"],
    },
  };
});
