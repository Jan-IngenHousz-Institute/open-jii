import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./analytics",
  workers: 1,
  reporter: "list",
  use: { browserName: "chromium" },
});
