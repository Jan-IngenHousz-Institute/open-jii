import viteReact from "@vitejs/plugin-react";
import { defineConfig, mergeConfig } from "vitest/config";

import { baseConfig } from "@repo/vitest-config/base";

export default mergeConfig(
  baseConfig,
  defineConfig({
    plugins: [viteReact()],
    define: {
      __APP_VERSION__: JSON.stringify("test-version"),
      __APP_REVISION__: JSON.stringify("test-revision"),
    },
    test: {
      include: ["src/**/*.test.{ts,tsx}", "server/**/*.test.ts", "scripts/**/*.test.ts"],
      testTimeout: 20000,
      hookTimeout: 30000,
      fileParallelism: false,
    },
  }),
);
