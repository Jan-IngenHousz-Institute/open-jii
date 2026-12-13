import { resolve } from "path";
import { mergeConfig, defineConfig } from "vitest/config";

import { uiConfig } from "@repo/vitest-config/ui";

// Ensure alias is not overridden by uiConfig
const aliasConfig = defineConfig({
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "."),
      "@/": resolve(import.meta.dirname, ".") + "/",
      "~": resolve(import.meta.dirname, "."),
      "~/": resolve(import.meta.dirname, ".") + "/",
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
