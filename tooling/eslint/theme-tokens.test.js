import { Linter } from "eslint";
import assert from "node:assert/strict";
import test from "node:test";

import { themeClassPatterns, themeTokenGuard } from "./theme-tokens.js";

function lint(filename, code) {
  return new Linter().verify(code, themeTokenGuard, { filename });
}

test("apps can map their components to the theme and inherit typography", () => {
  assert.deepEqual(
    lint("app.css", ".dark { --color-fd-primary: var(--primary); font-family: var(--font-sans); }"),
    [],
  );
  assert.deepEqual(
    lint(
      "layout.tsx",
      'import { inter } from "@repo/theme/fonts/inter"; const style = { fontFamily: "var(--font-mono)" };',
    ),
    [],
  );
  assert.deepEqual(lint("label.ts", 'const style = { fontFamily: "inherit" };'), []);
});

test("CSS cannot replace the platform contract or introduce a font", () => {
  for (const rule of [
    "--radius: 6px",
    "--color-background: white",
    "--primary: var(--other)",
    "--font-sans: Arial",
    "font-family: Arial",
    "font: 16px Arial",
  ]) {
    assert.equal(lint("app.css", `.dark { ${rule}; }`)[0]?.ruleId, "no-restricted-syntax", rule);
  }
});

test("the guard also covers app loaders, styles, template strings and utilities", () => {
  for (const source of [
    'import localFont from "next/font/local";',
    'import { Inter } from "next/font/google";',
    'const style = { fontFamily: "Georgia" };',
    'const style = { "--brand-chrome": "blue" };',
    'style.setProperty("--primary", "red");',
    "const css = `.x { --radius: 8px; }`;",
    'const classes = "md:font-[Arial]";',
    'const classes = "dark:[--ring:red]";',
  ]) {
    for (const filename of ["component.tsx", "styles.ts"]) {
      assert.equal(lint(filename, source)[0]?.ruleId, "no-restricted-syntax", source);
    }
  }
});

test("reading a font or a theme variable by its name is not setting it", () => {
  for (const source of [
    "const { fontFamily } = getComputedStyle(element);",
    "const { fontFamily: font, ...rest } = style;",
    'const { "--primary": primary } = style;',
  ]) {
    assert.deepEqual(lint("component.tsx", source), [], source);
  }
});

test("native and web class patterns remain portable", () => {
  for (const { source } of themeClassPatterns) {
    assert.ok(!source.includes("/"));
    assert.doesNotThrow(() => new RegExp(source));
  }
  assert.equal(lint("app.tsx", 'const c = "text-red-500";')[0]?.ruleId, "no-restricted-syntax");
});
