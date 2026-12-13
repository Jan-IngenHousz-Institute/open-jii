import { fileURLToPath } from "node:url";
import { createServer } from "vite";

import { database } from "../db/client.server.ts";

const server = await createServer({
  root: fileURLToPath(new URL("../../", import.meta.url)),
  configFile: false,
  logLevel: "silent",
  optimizeDeps: { noDiscovery: true },
  envDir: false,
  server: { middlewareMode: true, hmr: false, watch: null },
});
if (
  !process.env.DATABASE_URL ||
  !/^\/test_assets_[0-9a-f]{32}$/.test(new URL(process.env.DATABASE_URL).pathname)
)
  throw new Error("Expected an isolated Lab test database");
const store = database();
try {
  const { createAuth } = await server.ssrLoadModule(
    "/src/modules/identity/infrastructure/better-auth/auth.server.ts",
  );
  const auth = createAuth(process.env, store.db);
  for (const path of process.argv.slice(2)) {
    const response = await auth.handler(
      new Request(`${process.env.BETTER_AUTH_URL}/api/auth/${path}`, {
        method: path === "openjii-return" ? "GET" : "POST",
        headers: {
          origin: process.env.BETTER_AUTH_URL ?? "",
          "cloudfront-viewer-address": "192.0.2.40:12345",
          "content-type": "application/json",
        },
      }),
    );
    console.log(response.status);
  }
} finally {
  await store.client.end();
  await server.close();
}
