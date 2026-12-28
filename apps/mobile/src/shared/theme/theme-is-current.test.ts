import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { themeColors } from "./tokens.generated";

const script = resolve(__dirname, "../../../scripts/generate-theme.mjs");

describe("generated theme", () => {
  // The check lives here and not in the package's lint script: scripts in package.json are part of
  // the native fingerprint, so a change there turns the next release into a full build.
  it("matches the platform's theme.css", () => {
    const result = spawnSync(process.execPath, [script, "--check"], { encoding: "utf8" });

    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  });

  it("has the same colours in light and dark", () => {
    expect(Object.keys(themeColors.dark).sort()).toEqual(Object.keys(themeColors.light).sort());
  });

  it("is what the stylesheet uses", () => {
    const css = readFileSync(resolve(__dirname, "theme.generated.css"), "utf8");

    expect(css.toLowerCase()).toContain(themeColors.light.primary.toLowerCase());
    expect(css.toLowerCase()).toContain(themeColors.dark.primary.toLowerCase());
  });
});
