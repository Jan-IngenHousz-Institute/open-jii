import { describe, expect, it } from "vitest";

import { formatMacroNumber } from "./format-macro-number";
import { partitionMacroOutput } from "./partition-macro-output";
import { toReadingPreview } from "./reading-preview";

describe("formatMacroNumber", () => {
  it.each([
    [21.900000000000002, "21.9"],
    [0.1 + 0.2, "0.3"],
    [7.999999999999999, "8"],
    [-21.900000000000002, "-21.9"],
    [1e-7, "1e-7"],
    [-5.275, "-5.275"],
    [0, "0"],
    [42, "42"],
    [-3, "-3"],
    [123456789, "123456789"],
  ])("shows %d as %s", (value, text) => {
    expect(formatMacroNumber(value)).toBe(text);
  });

  it("keeps every digit a macro can mean", () => {
    expect(formatMacroNumber(1791234567891.25)).toBe("1791234567891.25");
    expect(formatMacroNumber(Number.MAX_SAFE_INTEGER)).toBe("9007199254740991");
  });

  it("is what the result and the lists show, and leaves the output itself alone", () => {
    const outputs = [
      { phi2: 0.1 + 0.2, temperature: 21.900000000000002, note: "0.30000000000000004" },
    ];
    const before = structuredClone(outputs);

    expect(partitionMacroOutput(outputs).values.map(({ value }) => value)).toEqual([
      "0.3",
      "21.9",
      "0.30000000000000004",
    ]);
    expect(toReadingPreview(outputs)?.value).toEqual({ name: "phi2", value: "0.3" });
    expect(outputs).toEqual(before);
  });
});
