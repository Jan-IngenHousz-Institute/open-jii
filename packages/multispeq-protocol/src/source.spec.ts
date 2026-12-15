import { expect, it } from "vitest";

import { indexSource } from "./source.ts";

it("keeps quoted braces and JSON pointer escapes in their original locations", () => {
  const text = String.raw`[{"a/b~": ["}",2],"dup":0,"d\u0075p":true}]`;
  const source = indexSource(text);
  const value = source.locate("/0/a~1b~0/0");
  expect(text.slice(value.from, value.to)).toBe('"}"');
  expect(source.duplicates[0]).toEqual(source.locate("/0/dup", true));
  expect(source.locate("/0/a~1b~0/4").from).toBe(text.indexOf("[", 1));
  expect(source.locate("/nonexistent")).toEqual({ from: 0, to: 1 });
});
