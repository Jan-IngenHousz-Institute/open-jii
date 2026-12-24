import { describe, expect, it } from "vitest";

import { blockReasons } from "./block-reasons";

const R2 = "R-squared 0.95 must be at least 0.99";
const SLOPE = "slope 24.5 must be finite and within [0.1, 10]";
const R2_CODE = { code: "FIT_R2_BELOW_MIN", values: { value: 0.95, min: 0.99 }, reason: R2 };
const SLOPE_CODE = {
  code: "FIT_COEFFICIENT_OUT_OF_RANGE",
  values: { coefficient: "slope", value: 24.5, min: 0.1, max: null },
  reason: SLOPE,
};

function reasonsOf(quality: Record<string, unknown>, reason?: string) {
  return blockReasons({ status: "rejected", reason, quality });
}

describe("blockReasons", () => {
  it("pairs each code with the sentence it stands for, in the script's order", () => {
    const quality = {
      reasons: ["no dark fixture", SLOPE, R2],
      reason_codes: [R2_CODE, SLOPE_CODE],
    };

    expect(reasonsOf(quality)).toEqual([
      { text: "no dark fixture", check: null },
      { text: SLOPE, check: { code: SLOPE_CODE.code, values: SLOPE_CODE.values } },
      { text: R2, check: { code: R2_CODE.code, values: R2_CODE.values } },
    ]);
  });

  it("keeps the text of a run recorded before there were codes", () => {
    expect(reasonsOf({ reasons: [R2] })).toEqual([{ text: R2, check: null }]);
  });

  it("keeps the text of a code the phone does not know, or whose values it cannot read", () => {
    const unknown = { code: "DRIFT_TOO_HIGH", values: { value: 3 }, reason: "drift above 3" };
    const unread = { ...R2_CODE, values: { value: "low" } };

    expect(reasonsOf({ reasons: ["drift above 3"], reason_codes: [unknown] })).toEqual([
      { text: "drift above 3", check: null },
    ]);
    expect(reasonsOf({ reasons: [R2], reason_codes: [unread] })).toEqual([
      { text: R2, check: null },
    ]);
  });

  it("leaves out a block's reason that only joins the list, and keeps one that says more", () => {
    const quality = { reasons: [SLOPE, R2], reason_codes: [SLOPE_CODE, R2_CODE] };

    expect(reasonsOf(quality, `${SLOPE}; ${R2}`).map(({ text }) => text)).toEqual([SLOPE, R2]);
    expect(reasonsOf(quality, "too bright").map(({ text }) => text)).toEqual([
      "too bright",
      SLOPE,
      R2,
    ]);
  });

  it("gives a skipped block's own reason, and nothing for a block without any", () => {
    expect(blockReasons({ status: "skipped", reason: "No dark reading" })).toEqual([
      { text: "No dark reading", check: null },
    ]);
    expect(blockReasons({ status: "computed", quality: { passed: true } })).toEqual([]);
  });
});
