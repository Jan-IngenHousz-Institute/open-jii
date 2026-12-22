import { describe, expect, it } from "vitest";

import { checkUnit, mayWriteTo } from "./unit-check";

describe("checkUnit", () => {
  it("holds a MultispeQ over Bluetooth by the full address the phone connected to", () => {
    expect(checkUnit("a0:b1:c2:d3:e4:f5", "A0:B1:C2:D3:E4:F5", "multispeq")).toEqual({
      kind: "match",
      reported: "a0:b1:c2:d3:e4:f5",
    });
    expect(checkUnit("A0:B1:C2:D3:E4:F6", "A0:B1:C2:D3:E4:F5", "multispeq")).toEqual({
      kind: "mismatch",
      reported: "A0:B1:C2:D3:E4:F6",
      registered: "A0:B1:C2:D3:E4:F5",
    });
  });

  it("holds a MultispeQ over USB by the four bytes at one end of its address", () => {
    expect(checkUnit("a0b1c2d3", "A0:B1:C2:D3:E4:F5", "multispeq").kind).toBe("match");
    expect(checkUnit("0b1c2d3e", "A0:B1:C2:D3:E4:F5", "multispeq").kind).toBe("mismatch");
  });

  it("holds a MiniPAR by the MAC it reports", () => {
    expect(checkUnit("A4CF126B3E01", "A4:CF:12:6B:3E:01", "minipar").kind).toBe("match");
  });

  it("cannot hold a MiniPAR registered under a serial typed before it reported a MAC", () => {
    expect(checkUnit("A4CF126B3E01", "MP-0001", "minipar")).toEqual({
      kind: "uncomparable",
      reported: "A4CF126B3E01",
    });
  });

  it("names nothing for a sensor that reported no serial", () => {
    expect(checkUnit(undefined, "A4:CF:12:6B:3E:01", "minipar")).toEqual({ kind: "unnamed" });
    expect(checkUnit("  ", "A4:CF:12:6B:3E:01", "minipar")).toEqual({ kind: "unnamed" });
  });
});

describe("mayWriteTo", () => {
  it("refuses only a sensor that is plainly another one", () => {
    expect(mayWriteTo({ kind: "match", reported: "x" })).toBe(true);
    expect(mayWriteTo({ kind: "uncomparable", reported: "x" })).toBe(true);
    expect(mayWriteTo({ kind: "unnamed" })).toBe(true);
    expect(mayWriteTo({ kind: "mismatch", reported: "x", registered: "y" })).toBe(false);
  });
});
