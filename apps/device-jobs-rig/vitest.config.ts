import { defineConfig, mergeConfig } from "vitest/config";

import { baseConfig } from "@repo/vitest-config/base";

export default mergeConfig(
  baseConfig,
  defineConfig({
    test: {
      environment: "node",
      setupFiles: ["reflect-metadata"],
      testTimeout: 20_000,
      coverage: { enabled: false },
    },
  }),
);
