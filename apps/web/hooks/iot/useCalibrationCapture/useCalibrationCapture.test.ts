import { describe, expect, it } from "vitest";

import { identifyUnit } from "./useCalibrationCapture";

describe("identifyUnit", () => {
  it("matches a unit's serial however its separators were written", () => {
    expect(identifyUnit("a4cf12aa93b0", "A4:CF:12:AA:93:B0", "minipar")).toEqual({
      kind: "match",
      serial: "a4cf12aa93b0",
    });
  });

  describe("a MultispeQ registered under its full Bluetooth address", () => {
    const ADDRESS = "A0:B1:C2:D3:E4:F5";

    it.each(["a0:b1:c2:d3", "c2:d3:e4:f5"])(
      "matches the four bytes %s it reports, at either end of its address",
      (reported) => {
        expect(identifyUnit(reported, ADDRESS, "multispeq")).toEqual({
          kind: "match",
          serial: reported,
        });
      },
    );

    it("is the wrong unit when the four bytes fit neither end", () => {
      expect(identifyUnit("b1:c2:d3:e4", ADDRESS, "multispeq")).toEqual({
        kind: "mismatch",
        reported: "b1:c2:d3:e4",
        expected: ADDRESS,
      });
    });
  });
});
