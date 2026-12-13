import { defineConfig } from "vitest/config";
export default defineConfig({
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
});
