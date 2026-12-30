import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

const packageDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(packageDir, "../..");
const DEFAULT_WEB_PORT = 5179;

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const daemonHost = env.SUPAPLANE_DAEMON_HOST ?? "127.0.0.1";
  const daemonPort = env.SUPAPLANE_DAEMON_PORT ?? "17687";
  const daemonHttp = `http://${daemonHost}:${daemonPort}`;
  const daemonWs = `ws://${daemonHost}:${daemonPort}`;

  return {
    root: "src",
    base: "./",
    plugins: [react()],
    server: {
      fs: { allow: [repoRoot] },
      port: Number(env.VITE_PORT ?? env.SUPAPLANE_WEB_PORT ?? DEFAULT_WEB_PORT),
      strictPort: true,
      host: "127.0.0.1",
      proxy: {
        "/api": {
          target: daemonHttp,
          changeOrigin: true,
        },
        "/ws": {
          target: daemonWs,
          ws: true,
          changeOrigin: false,
        },
      },
    },
    build: {
      outDir: "../dist",
      emptyOutDir: true,
      sourcemap: true,
    },
  };
});
