import { Linter } from "eslint";
import { describe, expect, it } from "vitest";

import { nativeThemeTokenGuard } from "@repo/eslint-config/theme-tokens-native";

function problems(classes: string) {
  return new Linter().verify(`const classes = "${classes}";`, nativeThemeTokenGuard, {
    filename: "src/screen.ts",
  });
}

describe("theme lint rule", () => {
  it.each([
    "text-onSurface",
    "text-onPrimary",
    "text-on-surface",
    "bg-surface",
    "active:bg-success",
    "border-b-divider",
    "mt-3 text-primaryForeground text-xs",
  ])("rejects %s, which theme.css does not have", (classes) => {
    expect(problems(classes)).not.toHaveLength(0);
  });

  it.each([
    "bg-card text-primary-foreground",
    "active:bg-destructive/10 border-b-border",
    "text-sm text-center text-2xl text-[13px]",
    "border border-b border-l-4 border-b-[0.5px] border-dashed",
    "bg-transparent",
    "a { text-decoration: none; border-radius: 4px }",
  ])("accepts %s", (classes) => {
    expect(problems(classes)).toEqual([]);
  });
});
