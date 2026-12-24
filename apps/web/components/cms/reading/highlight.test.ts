import { describe, expect, it } from "vitest";

import { highlight } from "./highlight";

const colored = (code: string) =>
  highlight(code)
    .filter(({ kind }) => kind)
    .map(({ value, kind }) => `${kind}: ${value}`);

describe("highlight", () => {
  it("names the command of each line and marks what goes into it", () => {
    expect(
      colored(
        'claude mcp add openjii https://api.openjii.org/mcp\ncat a.csv | KEY=1 grep "a b" # find',
      ),
    ).toEqual([
      "name: claude",
      "text: https://api.openjii.org/mcp",
      "name: cat",
      "name: grep",
      'text: "a b"',
      "comment: # find",
    ]);
  });

  it("finds no command on a line that continues the one above", () => {
    expect(colored("curl \\\n  --fail \\\n  -o x")).toEqual(["name: curl"]);
  });

  it("tells the keys of JSON from its values", () => {
    expect(colored('{ "size": 100, "of": ["a\\"b", null, -1.5e3] }')).toEqual([
      'key: "size"',
      "name: 100",
      'key: "of"',
      'text: "a\\"b"',
      "name: null",
      "name: -1.5e3",
    ]);
  });

  it("reads Python", () => {
    expect(colored('import json  # first\nfor row in rows:\n    x1 = "in"')).toEqual([
      "key: import",
      "comment: # first",
      "key: for",
      "key: in",
      'text: "in"',
    ]);
  });

  it.each(["", "it's", '"open', "{ broken", "a\n\n  b \\", "x = '''\nnever closed"])(
    "loses nothing of %j",
    (code) => {
      expect(
        highlight(code)
          .map(({ value }) => value)
          .join(""),
      ).toBe(code);
    },
  );
});
