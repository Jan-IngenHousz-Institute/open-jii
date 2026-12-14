import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./analytics",
  workers: 1,
  reporter: "list",
  webServer: {
    command: "node ../web/.next/standalone/apps/web/server.js",
    env: { HOSTNAME: "127.0.0.1", PORT: "31777" },
    port: 31777,
  },
  use: {
    browserName: "chromium",
    launchOptions: { args: ["--host-resolver-rules=MAP * ~NOTFOUND"] },
  },
});
