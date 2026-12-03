import { describe, expect, it } from "vitest";

import { parseNumericExclusionToken } from "./numeric-filter-token.ts";

describe("parseNumericExclusionToken", () => {
  it.each([
    ["-0.00e3", 0, "0", 0],
    ["1", 1, "1", 0],
    ["2.50", 2.5, "25", 1],
    ["-3e2", -300, "-300", 0],
    [".0001", 0.0001, "1", 4],
    ["200e-3", 0.2, "2", 1],
    ["1.0000000000000000", 1, "1", 0],
    ["0.6923076923076923", 0.6923076923076923, "6923076923076923", 16],
    ["1e20", 1e20, "100000000000000000000", 0],
  ])("returns an exact decimal representation of %s", (text, value, mantissa, scale) => {
    expect(parseNumericExclusionToken(text, "DOUBLE")).toEqual({
      kind: "number",
      value,
      mantissa,
      scale,
    });
  });

  it("accepts the largest safe BIGINT value", () => {
    expect(parseNumericExclusionToken("9007199254740991", "BIGINT")).toEqual({
      kind: "number",
      value: Number.MAX_SAFE_INTEGER,
      mantissa: "9007199254740991",
      scale: 0,
    });
  });

  it.each([
    ["0.5", "FLOAT", 0.5, "5", 1],
    ["0.1", "REAL", 0.1, "1", 1],
    ["-128", "TINYINT", -128, "-128", 0],
    ["123.45", "DECIMAL(5,2)", 123.45, "12345", 2],
    ["7", "DECIMAL", 7, "7", 0],
    ["0.25", "NUMERIC(3, 2)", 0.25, "25", 2],
  ])("accepts %s as an exact %s value", (text, type, value, mantissa, scale) => {
    expect(parseNumericExclusionToken(text, type)).toEqual({
      kind: "number",
      value,
      mantissa,
      scale,
    });
  });

  it.each(["bad", "1d", "Infinity", "1e400", "0x10", "0b11"])(
    "rejects %s as nonnumeric",
    (text) => {
      expect(parseNumericExclusionToken(text, "DOUBLE")).toEqual({ kind: "notNumber" });
    },
  );

  it.each([
    ["1.0000000000000001", "DECIMAL(20,18)"],
    ["0.6923076923076923", "DECIMAL(20,18)"],
    ["0.6923076923076923", "FLOAT"],
    ["9007199254740992", "BIGINT"],
    ["9007199254740993", "BIGINT"],
    ["-9007199254740992", "BIGINT"],
    ["128", "TINYINT"],
    ["-129", "TINYINT"],
    ["0.1000000001", "FLOAT"],
    ["1e39", "FLOAT"],
    ["1e-50", "REAL"],
    ["1234.5", "DECIMAL(5,2)"],
    ["1.234", "DECIMAL(5,2)"],
    ["0.5", "DECIMAL"],
    ["0.5", "INT"],
    ["1.0000000000000001", "DOUBLE"],
    ["1e-400", "DOUBLE"],
  ])("rejects %s when it cannot be compared exactly as %s", (text, type) =>
    expect(parseNumericExclusionToken(text, type)).toEqual({ kind: "precision" }),
  );
});
