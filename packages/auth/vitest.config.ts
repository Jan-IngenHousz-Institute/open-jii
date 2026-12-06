import { defineConfig, mergeConfig } from "vitest/config";

import { baseConfig } from "@repo/vitest-config/base";

export default mergeConfig(
  baseConfig,
  defineConfig({
    test: {
      environment: "node",
      exclude: ["dist/**", "node_modules/**"],
      globalSetup: ["./src/test/postgres.setup.ts"],
      setupFiles: ["./src/test/database.setup.ts"],
      coverage: {
        exclude: ["**/*.test.ts"],
      },
    },
  }),
);
