import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

const webRoot = fileURLToPath(new URL(".", import.meta.url));
const repositoryRoot = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig(({ mode }) => {
  const environment = { ...loadEnv(mode, repositoryRoot, ""), ...process.env };
  const port = Number.parseInt(
    environment.TGAM_WEB_INTERNAL_PORT ?? "5173",
    10,
  );
  const apiTarget =
    environment.TGAM_API_INTERNAL_URL ?? "http://127.0.0.1:3000";

  return {
    root: webRoot,
    base:
      environment.TGAM_DESKTOP_DEV || process.env.TGAM_DESKTOP_BUILD
        ? "/"
        : environment.TGAM_WEB_PREFIX || "/",
    envDir: repositoryRoot,
    plugins: [react()],
    server: {
      host: environment.TGAM_DESKTOP_DEV ? "127.0.0.1" : "0.0.0.0",
      port,
      strictPort: true,
      // Keep native API state outside the development server's file roots.
      fs: { allow: [webRoot, "../../common", "../../node_modules"] },
      proxy: {
        [(environment.TGAM_WEB_PREFIX ?? "").replace(/\/$/, "") + "/api"]: {
          target: apiTarget,
          changeOrigin: true,
          configure(proxy) {
            // Propagate Cancel to the backend even after uploading the draft.
            proxy.on("proxyReq", (outgoing, _request, response) => {
              response.once("close", () => {
                if (!response.writableEnded) outgoing.destroy();
              });
            });
          },
          rewrite: (path) =>
            path.slice(
              (environment.TGAM_WEB_PREFIX ?? "").replace(/\/$/, "").length + 4,
            ),
        },
      },
    },
    build: {
      outDir: fileURLToPath(new URL("../../dist/web", import.meta.url)),
      emptyOutDir: true,
    },
  };
});
