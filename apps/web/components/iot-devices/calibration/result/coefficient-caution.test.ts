import { describe, expect, it } from "vitest";

import { coefficientMoves } from "./coefficient-caution";

describe("coefficientMoves", () => {
  it("cautions on a number that moved more than 20 percent of its earlier value", () => {
    expect(coefficientMoves(1.2, 0.96)).toEqual([{ index: null, before: 0.96, after: 1.2 }]);
  });

  it("stays quiet at 20 percent or less", () => {
    expect(coefficientMoves(1.15, 0.96)).toEqual([]);
    expect(coefficientMoves(0.8, 1)).toEqual([]);
  });

  it("cautions on almost any change from an earlier value near zero", () => {
    expect(coefficientMoves(0.01, 0)).toEqual([{ index: null, before: 0, after: 0.01 }]);
  });

  it("compares a list value by value", () => {
    expect(coefficientMoves([100, 260, 300], [100, 200, 290])).toEqual([
      { index: 1, before: 200, after: 260 },
    ]);
  });

  it("has nothing to compare with no earlier value or a mismatched shape", () => {
    expect(coefficientMoves(1.2, undefined)).toEqual([]);
    expect(coefficientMoves([1, 2], 1)).toEqual([]);
  });
});
