import { describe, expect, it } from "vitest";

import { TRACE_MAX_CURVES, TRACE_MAX_SAMPLES, transformTraceRows } from "./transform";

describe("transformTraceRows", () => {
  it("draws one curve per numeric array, with zero-based positions and gaps", () => {
    const { curves, xAxisType } = transformTraceRows(
      [{ values: "[1,2,null,4,5]" }, { values: '["4.25","5.0","Infinity","",true]' }],
      "values",
      undefined,
    );

    expect(xAxisType).toBe("linear");
    expect(curves).toEqual([
      { rowIndex: 0, x: [0, 1, 2, 3, 4], y: [1, 2, null, 4, 5] },
      { rowIndex: 1, x: [0, 1, 2, 3, 4], y: [4.25, 5, null, null, null] },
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
      {
        rowIndex: 0,
        x: [10, 20, null, 40],
        y: [1, 2, null, 4],
      },
      { rowIndex: 1, x: [100, 200], y: [2, 4] },
    ]);
  });

  it("leaves a gap in both coordinates when an explicit time has no value", () => {
    const { curves, xAxisType } = transformTraceRows(
      [{ values: "[1,2,null]", times: "[5,6,1000000000]" }],
      "values",
      "times",
    );

    expect(xAxisType).toBe("linear");
    expect(curves[0]).toMatchObject({ x: [5, 6, null], y: [1, 2, null] });
  });

  it("uses a date axis for drawable explicit times in epoch milliseconds", () => {
    const { curves, xAxisType } = transformTraceRows(
      [{ values: "[1,2,null]", times: '[1700000000000,"1700000000100",0]' }],
      "values",
      "times",
    );

    expect(xAxisType).toBe("date");
    expect(curves[0]?.x).toEqual(["2023-11-14T22:13:20.000Z", "2023-11-14T22:13:20.100Z", null]);
  });

  it("uses a date axis for a separate array of timestamps", () => {
    const { xAxisType, curves } = transformTraceRows(
      [{ values: "[3,6]", times: '["2026-03-01T10:00:00Z","2026-03-01T10:00:01Z"]' }],
      "values",
      "times",
    );
    expect(xAxisType).toBe("date");
    expect(curves[0]?.x).toEqual(["2026-03-01T10:00:00.000Z", "2026-03-01T10:00:01.000Z"]);
  });

  it.each([false, true])(
    "keeps elapsed times numeric alongside timestamps (reverse rows: %s)",
    (reverse) => {
      const start = Date.UTC(2026, 2, 1, 10);
      const readings = [
        { values: "[1,2]", times: "[0,20]", expected: [0, 20] },
        {
          values: "[3,6,9]",
          times: '["2026-03-01T10:00:00Z","2026-03-01T11:00:01+01:00","2026-03-01 10:00:02"]',
          expected: [start, start + 1000, start + 2000],
        },
      ];
      if (reverse) readings.reverse();

      const { xAxisType, curves, hasMixedTimes } = transformTraceRows(readings, "values", "times");

      expect(hasMixedTimes).toBe(true);

      expect(xAxisType).toBe("linear");
      expect(curves.map((curve) => curve.x)).toEqual(readings.map((row) => row.expected));
    },
  );

  it("keeps offset-bearing and zone-less timestamps at the same instant after filtering", () => {
    const timestamps = {
      values: "[3,6]",
      times: '["2026-03-01T11:00:01+01:00","2026-03-01 10:00:02"]',
    };
    const elapsed = { values: "[1,2]", times: "[0,20]" };

    const all = transformTraceRows([elapsed, timestamps], "values", "times");
    const filtered = transformTraceRows([timestamps], "values", "times");

    expect(all.xAxisType).toBe("linear");
    expect(filtered.xAxisType).toBe("date");
    expect(all.curves[1]?.x).toEqual([1772359201000, 1772359202000]);
    expect(filtered.curves[0]?.x).toEqual(["2026-03-01T10:00:01.000Z", "2026-03-01T10:00:02.000Z"]);
  });

  it.each([
    {
      format: "zone-less",
      times: ["2026-03-01 10:00:01.123100", "2026-03-01 10:00:01.123900"],
    },
    {
      format: "with an offset across midnight",
      times: ["2026-02-28T23:00:01.123100-11:00", "2026-02-28T23:00:01.123900-11:00"],
    },
  ])("preserves fractional-second digits when timestamps are $format", ({ times }) => {
    const { xAxisType, curves } = transformTraceRows(
      [{ values: [3, 6], times }],
      "values",
      "times",
    );

    expect(xAxisType).toBe("date");
    expect(curves[0]?.x).toEqual(["2026-03-01T10:00:01.123100Z", "2026-03-01T10:00:01.123900Z"]);
  });

  it("leaves gaps for impossible calendar dates and skips rows with no valid samples", () => {
    const { xAxisType, curves, skippedRows } = transformTraceRows(
      [
        { values: [1, 2, 3], times: ["2026-02-28", "2026-02-30", "2026-03-01"] },
        { values: [4, 5], times: ["2026-02-29T23:59:59-01:00", "2026-04-31"] },
        { values: [6, 7], times: ["2024-02-29", "2024-03"] },
      ],
      "values",
      "times",
    );

    expect(xAxisType).toBe("date");
    expect(curves).toEqual([
      {
        rowIndex: 0,
        x: ["2026-02-28T00:00:00.000Z", null, "2026-03-01T00:00:00.000Z"],
        y: [1, null, 3],
      },
      {
        rowIndex: 2,
        x: ["2024-02-29T00:00:00.000Z", "2024-03-01T00:00:00.000Z"],
        y: [6, 7],
      },
    ]);
    expect(skippedRows).toBe(1);
  });

  it("uses a date axis when separate times mix timestamps and epoch milliseconds", () => {
    const { xAxisType, curves } = transformTraceRows(
      [{ values: "[1,2]", times: '[1700000000000,"2023-11-14T22:13:20.100Z"]' }],
      "values",
      "times",
    );

    expect(xAxisType).toBe("date");
    expect(curves[0]?.x).toEqual(["2023-11-14T22:13:20.000Z", "2023-11-14T22:13:20.100Z"]);
  });

  it("plots embedded epoch milliseconds on a date axis for both wire formats", () => {
    const rows = [
      { trace: '[{"t":946684800000,"v":0.95},{"t":946684800250,"v":1.1}]', times: "[9,10]" },
      { trace: '[{"T":"946684800000","V":"2.50"},null,{"T":"946684800500","V":"2.75"}]' },
    ];
    const result = transformTraceRows(rows, "trace", "times");

    expect(result).toEqual({
      hasPairedValues: true,
      hasMixedTimes: false,
      xAxisType: "date",
      skippedRows: 0,
      omittedCurves: 0,
      curves: [
        {
          rowIndex: 0,
          x: ["2000-01-01T00:00:00.000Z", "2000-01-01T00:00:00.250Z"],
          y: [0.95, 1.1],
        },
        {
          rowIndex: 1,
          x: ["2000-01-01T00:00:00.000Z", null, "2000-01-01T00:00:00.500Z"],
          y: [2.5, null, 2.75],
        },
      ],
    });
  });

  it("keeps a numeric row when the only paired row is unplottable", () => {
    const result = transformTraceRows(
      [{ trace: "[1,2]" }, { trace: '[{"t":null,"v":null}]' }],
      "trace",
      undefined,
    );

    expect(result).toEqual({
      curves: [{ rowIndex: 0, x: [0, 1], y: [1, 2] }],
      hasPairedValues: false,
      hasMixedTimes: false,
      xAxisType: "linear",
      skippedRows: 1,
      omittedCurves: 0,
    });
  });

  it("gaps both coordinates of invalid pairs without switching an epoch axis to linear", () => {
    const result = transformTraceRows(
      [{ trace: '[{"t":1700000000000,"v":1},{"t":1700000000100,"v":2},{"t":0,"v":null}]' }],
      "trace",
      undefined,
    );

    expect(result.xAxisType).toBe("date");
    expect(result.curves[0]).toMatchObject({
      x: ["2023-11-14T22:13:20.000Z", "2023-11-14T22:13:20.100Z", null],
      y: [1, 2, null],
    });
  });

  it("uses the majority drawable shape and reports mismatched and unreadable rows", () => {
    const result = transformTraceRows(
      [
        { trace: "[1,2]" },
        { trace: '[{"t":1700000000000,"v":1}]' },
        { trace: "[4]" },
        { trace: '[{"t":null,"v":null}]' },
      ],
      "trace",
      undefined,
    );

    expect(result.xAxisType).toBe("linear");
    expect(result.hasPairedValues).toBe(false);
    expect(result.curves.map((curve) => curve.rowIndex)).toEqual([0, 2]);
    expect(result.skippedRows).toBe(2);
  });

  it("chooses paired rows on a tie", () => {
    const result = transformTraceRows(
      [{ trace: "[1,2,3]" }, { trace: '[{"t":1700000000000,"v":4}]' }],
      "trace",
      undefined,
    );

    expect(result.xAxisType).toBe("date");
    expect(result.hasPairedValues).toBe(true);
    expect(result.curves.map((curve) => curve.rowIndex)).toEqual([1]);
    expect(result.skippedRows).toBe(1);
  });

  it.each([
    {
      source: "warehouse",
      pairs: [
        { t: 1700000000000, v: 4 },
        { t: 1700000000100, v: 6 },
      ],
    },
    {
      source: "store",
      pairs: ['{"t":1700000000000,"v":4}', '{"t":1700000000100,"v":6}'],
    },
  ])("plots paired rows from a mixed variant array on the $source", ({ pairs }) => {
    const result = transformTraceRows(
      [{ trace: '["1","2"]' }, { trace: JSON.stringify(pairs) }, { trace: '["null","true","{}"]' }],
      "trace",
      undefined,
    );

    expect(result.hasPairedValues).toBe(true);
    expect(result.skippedRows).toBe(2);
    expect(result.curves).toEqual([
      {
        rowIndex: 1,
        x: ["2023-11-14T22:13:20.000Z", "2023-11-14T22:13:20.100Z"],
        y: [4, 6],
      },
    ]);
  });

  it("reads JSON text variant strings as numeric samples", () => {
    const { curves } = transformTraceRows(
      [{ trace: JSON.stringify(['"1.25"', "2", '"bad"']) }],
      "trace",
      undefined,
    );

    expect(curves[0]?.y).toEqual([1.25, 2, null]);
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

  it("counts late rows toward the majority even after reaching the curve cap", () => {
    const numeric = { trace: "[1,2]" };
    const paired = { trace: '[{"t":5,"v":6}]' };
    const rows = [
      ...Array.from({ length: TRACE_MAX_CURVES + 2 }, () => numeric),
      ...Array.from({ length: TRACE_MAX_CURVES + 1 }, () => paired),
    ];

    const result = transformTraceRows(rows, "trace", undefined);

    expect(result.hasPairedValues).toBe(false);
    expect(result.curves).toHaveLength(TRACE_MAX_CURVES);
    expect(result.skippedRows).toBe(TRACE_MAX_CURVES + 1);
    expect(result.omittedCurves).toBe(2);
  });

  it("keeps whole curves within the sample cap and excludes omitted times from the axis", () => {
    const rows = [Array.from({ length: TRACE_MAX_SAMPLES - 1 }, () => 1), [2, 3], [4]].map(
      (trace, index) => ({
        trace,
        time: Array.from({ length: trace.length }, (_, sample) =>
          index === 1 ? sample : 1700000000000 + sample,
        ),
      }),
    );

    const result = transformTraceRows(rows, "trace", "time");

    expect(result.xAxisType).toBe("date");
    expect(result.curves.map((curve) => curve.rowIndex)).toEqual([0, 2]);
    expect(result.curves.reduce((sum, curve) => sum + curve.x.length, 0)).toBe(TRACE_MAX_SAMPLES);
    expect(result.skippedRows).toBe(0);
    expect(result.omittedCurves).toBe(1);
  });

  it("draws a single value as a point and ignores empty or unparseable cells", () => {
    const { curves } = transformTraceRows(
      [{ values: "[7]" }, { values: "[" }, { values: "[]" }, { values: "{}" }, { values: null }],
      "values",
      undefined,
    );
    expect(curves).toEqual([{ x: [0], y: [7], rowIndex: 0 }]);
  });
});
