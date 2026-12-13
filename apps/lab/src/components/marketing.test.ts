import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { parseMarkdown } from "../lib/markdown-metadata.ts";

const root = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");

// The home copy is a flat string map, so a mistyped key renders as nothing and
// a mistyped screenshot name renders a broken image. Neither fails the type
// check.
describe("home page content", () => {
  const source = read("src/components/marketing.tsx");
  const home = parseMarkdown(read("content/marketing/home.md")).data;

  it("has a value for every key the home page reads", () => {
    const keys = new Set([...source.matchAll(/homeCopy\.data\.(\w+)/g)].map((match) => match[1]));
    expect(keys.size).toBeGreaterThan(20);
    for (const key of keys) expect(home[key]?.trim(), key).toBeTruthy();
  });

  it("ships both themes of every screenshot it names", () => {
    const names = [...source.matchAll(/<Screenshot\s+name="([^"]+)"/g)].map((match) => match[1]);
    expect(names).toEqual(expect.arrayContaining(["register", "proposal-kit", "seed-lot"]));
    for (const name of names)
      for (const theme of ["light", "dark"])
        expect(
          existsSync(new URL(`public/images/${name}-${theme}.png`, root)),
          `${name}-${theme}`,
        ).toBe(true);
  });

  it("links the proposal steps to the section that holds them", () => {
    expect(source).toContain('hash="propose"');
    expect(read("src/routes/how-it-works.tsx")).toContain('<Section id="propose">');
  });
});
