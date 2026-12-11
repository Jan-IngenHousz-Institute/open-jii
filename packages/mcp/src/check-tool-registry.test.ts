import { describe, expect, it } from "vitest";

import { checkToolRegistry } from "./check-tool-registry.ts";
import { TOOL_REGISTRY } from "./tool-registry.ts";

const entry = {
  ...TOOL_REGISTRY.who_am_i,
  name: "test_tool",
  title: "Test tool",
  description: "Runs a test.",
};

describe("checkToolRegistry", () => {
  it("accepts a tool with matching metadata", () => {
    expect(checkToolRegistry([entry], [{ ...entry }])).toEqual({
      missingEntries: [],
      missingTools: [],
      differences: [],
      duplicateServedNames: [],
    });
  });

  it("reports all unregistered tools and unserved entries", () => {
    const entries = [entry, { ...entry, name: "another_test_tool" }];
    const tools = [{ name: "unexpected_tool" }, { name: "another_unexpected_tool" }];

    expect(checkToolRegistry(entries, tools)).toEqual({
      missingEntries: ["unexpected_tool", "another_unexpected_tool"],
      missingTools: ["test_tool", "another_test_tool"],
      differences: [],
      duplicateServedNames: [],
    });
  });

  it("reports changed and omitted metadata", () => {
    expect(
      checkToolRegistry(
        [entry],
        [{ ...entry, title: undefined, description: "Different description." }],
      ),
    ).toEqual({
      missingEntries: [],
      missingTools: [],
      differences: [
        { name: entry.name, field: "title", expected: entry.title, actual: undefined },
        {
          name: entry.name,
          field: "description",
          expected: entry.description,
          actual: "Different description.",
        },
      ],
      duplicateServedNames: [],
    });
  });

  it("reports a changed annotation and required scope", () => {
    const changed = {
      ...entry,
      annotations: { ...entry.annotations, destructiveHint: true },
      scopes: ["openjii:write"],
    };
    expect(checkToolRegistry([entry], [changed]).differences).toEqual([
      { name: entry.name, field: "annotations.destructiveHint", expected: false, actual: true },
      { name: entry.name, field: "scopes", expected: ["openjii:read"], actual: ["openjii:write"] },
    ]);
  });

  it.each([2, 3])("reports a served name once when it appears %i times", (count) => {
    const tools = Array.from({ length: count }, () => ({ ...entry }));

    expect(checkToolRegistry([entry], tools)).toEqual({
      missingEntries: [],
      missingTools: [],
      differences: [],
      duplicateServedNames: [entry.name],
    });
  });
});
