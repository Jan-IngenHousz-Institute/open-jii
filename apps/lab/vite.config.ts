import tailwindcss from "@tailwindcss/vite";
import { devtools } from "@tanstack/devtools-vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";
import type { ProxyOptions } from "vite";

import { buildInformation } from "./scripts/build-version.mjs";

const buildInfo = buildInformation();

function analyticsProxy(target: string): ProxyOptions {
  return {
    target,
    changeOrigin: true,
    rewrite: (path) => path.slice("/ingest".length),
    configure(proxy) {
      proxy.on("proxyReq", (request) => {
        for (const header of ["cookie", "authorization", "referer"]) request.removeHeader(header);
      });
      proxy.on("proxyRes", (response) => {
        delete response.headers["set-cookie"];
      });
    },
  };
}

const config = defineConfig(({ command, isPreview }) => ({
  server:
    command === "serve" && !isPreview
      ? {
          proxy: {
            "/ingest/static/": analyticsProxy("https://eu-assets.i.posthog.com"),
            "/ingest/": analyticsProxy("https://eu.i.posthog.com"),
          },
        }
      : undefined,
  define: {
    __APP_VERSION__: JSON.stringify(buildInfo.version),
    __APP_REVISION__: JSON.stringify(buildInfo.revision),
  },
  resolve: { tsconfigPaths: true },
  // /assets is an application route, including URLs printed on QR labels.
  build: { assetsDir: "_build" },
  optimizeDeps: { exclude: ["@databricks/sql", "lz4-napi"] },
  environments: {
    nitro: { optimizeDeps: { exclude: ["@databricks/sql", "lz4-napi"] } },
    ssr: { optimizeDeps: { exclude: ["@databricks/sql", "lz4-napi"] } },
  },
  plugins: [
    devtools(),
    tailwindcss(),
    tanstackStart({ router: { addExtensions: true } }),
    ...(command === "build"
      ? [
          nitro({
            preset: "node-server",
            plugins: ["./server/plugins/response-headers.ts", "./server/plugins/telemetry.ts"],
            traceDeps: ["@databricks/sql*"],
          }),
        ]
      : []),
    viteReact(),
  ],
}));

export default config;
