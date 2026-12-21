import { describe, expect, it } from "vitest";

import { identifyUnit, reportedSerialOf } from "./useCalibrationCapture";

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

  // Typed before the platform read a MiniPAR's MAC, so nothing the unit reports can match it.
  describe("a MiniPAR registered under a serial that is not a MAC", () => {
    it("is unchecked, never the wrong unit, and keeps the MAC it reported", () => {
      const unit = identifyUnit("A4:CF:12:6B:3E:01", "MP-07", "minipar");

      expect(unit).toEqual({
        kind: "uncomparable",
        serial: "A4:CF:12:6B:3E:01",
        expected: "MP-07",
      });
      expect(reportedSerialOf(unit)).toBe("A4:CF:12:6B:3E:01");
    });

    it("still finds the wrong unit for a MiniPAR registered under a MAC", () => {
      expect(identifyUnit("A4:CF:12:6B:3E:01", "A4:CF:12:6B:3E:02", "minipar")).toMatchObject({
        kind: "mismatch",
      });
    });
  });
});
