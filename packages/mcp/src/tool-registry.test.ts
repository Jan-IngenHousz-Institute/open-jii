import { expect, it } from "vitest";

import { TOOL_NAMES, TOOL_REGISTRY } from "./tool-registry.ts";

it("uses names that follow the MCP tool name rules", () => {
  const names = [
    ...TOOL_NAMES,
    ...Object.keys(TOOL_REGISTRY),
    ...Object.values(TOOL_REGISTRY).map((entry) => entry.name),
  ];

  for (const name of names) {
    expect(name).toMatch(/^[A-Za-z0-9_.-]{1,128}$/);
  }
});

it("declares each tool name once", () => {
  expect(new Set(TOOL_NAMES).size).toBe(TOOL_NAMES.length);
});

it("reads work through fetch and no longer serves get_experiment", () => {
  expect(TOOL_REGISTRY.fetch).toMatchObject({
    name: "fetch",
    catalogueSection: "reading-work",
    annotations: { readOnlyHint: true, destructiveHint: false },
  });
  expect(TOOL_NAMES).not.toContain("get_experiment");
  expect(Object.keys(TOOL_REGISTRY)).not.toContain("get_experiment");
});
