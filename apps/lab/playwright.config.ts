import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  fullyParallel: false,
  timeout: 180_000,
  outputDir: ".local/a11y-results",
  reporter: "list",
  use: {
    browserName: "chromium",
    headless: true,
    reducedMotion: "reduce",
    locale: "en-US",
    timezoneId: "UTC",
  },
});
