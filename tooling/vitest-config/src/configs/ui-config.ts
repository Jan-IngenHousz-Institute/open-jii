import react from "@vitejs/plugin-react";
import { resolve } from "path";
import { defineProject, mergeConfig } from "vitest/config";

import { baseConfig } from "./base-config.ts";

const setupFilePath = resolve(import.meta.dirname, "../setup.js");

export const uiConfig = mergeConfig(
  baseConfig,

  defineProject({
    plugins: [react()],
    test: {
      globals: true,
      environment: "jsdom",
      // Let Vitest install jsdom storage globals instead of inheriting Node's.
      execArgv: ["--no-experimental-webstorage"],
      setupFiles: [setupFilePath],
    },
  }),
);
