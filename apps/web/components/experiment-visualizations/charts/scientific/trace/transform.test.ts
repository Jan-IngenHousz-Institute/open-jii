import { describe, expect, it } from "vitest";

import { transformTraceRows } from "./transform";

describe("transformTraceRows", () => {
  it("draws one curve per numeric array, with zero-based positions and gaps", () => {
    const { curves, xAxisType } = transformTraceRows(
      [{ values: "[1,2,null,4,5]" }, { values: '["4.25","5.0","Infinity","",true]' }],
      "values",
      undefined,
    );

    expect(xAxisType).toBe("linear");
    expect(curves).toEqual([
      { rowIndex: 0, mode: "lines", x: [0, 1, 2, 3, 4], y: [1, 2, null, 4, 5] },
      { rowIndex: 1, mode: "lines", x: [0, 1, 2, 3, 4], y: [4.25, 5, null, null, null] },
    ]);
  });

  it("pairs times and values by index in both directions of a length mismatch", () => {
    const { curves } = transformTraceRows(
      [
        { values: "[1,2,3,4,5]", times: '["10","20",null,"40"]' },
        { values: "[2,4]", times: "[100,200,300]" },
        { values: "[6,7]", times: null },
      ],
      "values",
      "times",
    );

    expect(curves).toEqual([
      { rowIndex: 0, mode: "lines", x: [10, 20, null, 40], y: [1, 2, null, 4] },
      { rowIndex: 1, mode: "lines", x: [100, 200], y: [2, 4] },
    ]);
  });

  it("uses a date axis for a separate array of timestamps", () => {
    const { xAxisType, curves } = transformTraceRows(
      [{ values: "[3,6]", times: '["2026-03-01T10:00:00Z","2026-03-01T10:00:01Z"]' }],
      "values",
      "times",
    );
    expect(xAxisType).toBe("date");
    expect(curves[0]?.x).toEqual(["2026-03-01T10:00:00Z", "2026-03-01T10:00:01Z"]);
  });

  it("plots embedded epoch milliseconds on a date axis for both wire formats", () => {
    const rows = [
      { trace: '[{"t":946684800000,"v":0.95},{"t":946684800250,"v":1.1}]', times: "[9,10]" },
      { trace: '[{"t":"946684800000","v":"2.50"},null,{"t":"946684800500","v":"2.75"}]' },
    ];
    const result = transformTraceRows(rows, "trace", "times");

    expect(result).toEqual({
      hasPairedValues: true,
      xAxisType: "date",
      curves: [
        {
          rowIndex: 0,
          mode: "lines",
          x: ["2000-01-01T00:00:00.000Z", "2000-01-01T00:00:00.250Z"],
          y: [0.95, 1.1],
        },
        {
          rowIndex: 1,
          mode: "markers",
          x: ["2000-01-01T00:00:00.000Z", null, "2000-01-01T00:00:00.500Z"],
          y: [2.5, null, 2.75],
        },
      ],
    });
  });

  it("chooses one numeric axis when any paired row has device-relative times", () => {
    const { xAxisType, curves } = transformTraceRows(
      [{ trace: '[{"t":946684800000,"v":3}]' }, { trace: '[{"t":"5","v":"2"},{"t":"7","v":"4"}]' }],
      "trace",
      undefined,
    );
    expect(xAxisType).toBe("linear");
    expect(curves.map((curve) => curve.x)).toEqual([[946684800000], [5, 7]]);
  });

  it("draws a single value as a point and ignores empty or unparseable cells", () => {
    const { curves } = transformTraceRows(
      [{ values: "[7]" }, { values: "[" }, { values: "[]" }, { values: "{}" }, { values: null }],
      "values",
      undefined,
    );
    expect(curves).toEqual([{ x: [0], y: [7], rowIndex: 0, mode: "markers" }]);
  });
});
