import { resolve } from "path";
import { mergeConfig, defineConfig } from "vitest/config";

import { uiConfig } from "@repo/vitest-config/ui";

// Exercise UTC parsing and daylight saving even on a UTC runner.
process.env.TZ = "America/Los_Angeles";

// Ensure alias is not overridden by uiConfig
const aliasConfig = defineConfig({
  resolve: {
    alias: {
      "@": resolve(__dirname, "."),
      "@/": resolve(__dirname, ".") + "/",
      "~": resolve(__dirname, "."),
      "~/": resolve(__dirname, ".") + "/",
    },
  },
});

// Web-specific configuration
const webConfig = defineConfig({
  test: {
    isolate: false,
    pool: "threads",
    setupFiles: ["./test/setup.ts"],
    coverage: {
      exclude: [
        // Web-specific exclusions (extends base config)
        ".next/**", // Next.js build artifacts
        ".open-next/**", // OpenNext build artifacts
        ".releaserc.js", // Semantic release configuration
        "proxy.ts", // Next.js proxy (middleware) — thin routing layer
        "test/**", // jsdom drag/rect helpers, no runtime code
      ],
    },
  },
});

export default mergeConfig(mergeConfig(aliasConfig, uiConfig), webConfig);
