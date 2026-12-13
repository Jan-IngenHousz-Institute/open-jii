import { readFileSync } from "node:fs";

import { parseSeedGateSetting } from "../src/modules/seeds/core/rules/seeds-release-setting.server.ts";

if (import.meta.main) {
  try {
    const gate = parseSeedGateSetting(
      readFileSync(
        process.argv[2] ??
          new URL("../../../infrastructure/env/prod/seeds-gate.json", import.meta.url),
        "utf8",
      ),
    );
    console.info(`Reviewed Seeds setting valid: mode=${gate.mode}`);
  } catch {
    console.error("Invalid reviewed Seeds setting; refusing deployment.");
    process.exitCode = 1;
  }
}
