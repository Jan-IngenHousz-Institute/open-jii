import { describe, it, expect } from "vitest";

import { lineDiff, hasChanges } from "./line-diff";

describe("lineDiff", () => {
  it("marks identical text as unchanged", () => {
    const result = lineDiff("a\nb\nc", "a\nb\nc");
    expect(result.every((l) => l.type === "same")).toBe(true);
    expect(hasChanges(result)).toBe(false);
  });

  it("detects an inserted line", () => {
    const result = lineDiff("a\nc", "a\nb\nc");
    expect(result).toEqual([
      { type: "same", text: "a" },
      { type: "add", text: "b" },
      { type: "same", text: "c" },
    ]);
    expect(hasChanges(result)).toBe(true);
  });

  it("detects a removed line", () => {
    const result = lineDiff("a\nb\nc", "a\nc");
    expect(result).toEqual([
      { type: "same", text: "a" },
      { type: "del", text: "b" },
      { type: "same", text: "c" },
    ]);
  });

  it("represents an edit as a delete + add", () => {
    const result = lineDiff("hello", "world");
    expect(result).toEqual([
      { type: "del", text: "hello" },
      { type: "add", text: "world" },
    ]);
  });

  it("keeps a line that both ends could claim", () => {
    expect(
      lineDiff("a\na", "a\na\na")
        .map(({ type }) => type)
        .toSorted(),
    ).toEqual(["add", "same", "same"]);
  });

  it("finds one changed line in a very long text", () => {
    const text = Array.from({ length: 50_000 }, (_, line) => `line ${line}`).join("\n");
    const changed = lineDiff(text, text.replace("line 20000", "other")).filter(
      ({ type }) => type !== "same",
    );
    expect(changed).toEqual([
      { type: "del", text: "line 20000" },
      { type: "add", text: "other" },
    ]);
  });

  it("treats empty text as zero lines", () => {
    expect(lineDiff("", "a")).toEqual([{ type: "add", text: "a" }]);
    expect(lineDiff("a", "")).toEqual([{ type: "del", text: "a" }]);
    expect(lineDiff("", "")).toEqual([]);
  });
});
