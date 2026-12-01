import { describe, expect, it } from "vitest";

import { parseNumericFilterToken } from "./numeric-filter-token";

describe("parseNumericFilterToken", () => {
  it.each([
    ["-0.00e3", 0, "0", 0],
    ["1", 1, "1", 0],
    ["2.50", 2.5, "25", 1],
    ["-3e2", -300, "-300", 0],
    [".0001", 0.0001, "1", 4],
    ["200e-3", 0.2, "2", 1],
    ["1.0000000000000000", 1, "1", 0],
  ])("returns an exact decimal representation of %s", (text, value, mantissa, scale) => {
    expect(parseNumericFilterToken(text)).toEqual({ kind: "number", value, mantissa, scale });
  });

  it.each(["bad", "1d", "Infinity", "1e400", "0x10", "0b11"])(
    "rejects %s as nonnumeric",
    (text) => {
      expect(parseNumericFilterToken(text)).toEqual({ kind: "notNumber" });
    },
  );

  it.each([
    "1.0000000000000001",
    "2.8300000000000001",
    "9007199254740991",
    "9007199254740993",
    "1e-400",
  ])("rejects %s when it cannot be compared exactly", (text) =>
    expect(parseNumericFilterToken(text)).toEqual({ kind: "precision" }),
  );
});
