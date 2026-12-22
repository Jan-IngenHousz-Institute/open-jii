import { describe, expect, it } from "vitest";

import { coefficientText } from "./coefficient-text";

describe("coefficientText", () => {
  it("writes six significant digits, as the firmware's console takes them", () => {
    expect(coefficientText(0.961234567)).toBe("0.961235");
    expect(coefficientText(-1.08)).toBe("-1.08");
  });

  it("lists every entry of an array", () => {
    expect(coefficientText([1, 2.123456789])).toBe("[1, 2.12346]");
  });
});
