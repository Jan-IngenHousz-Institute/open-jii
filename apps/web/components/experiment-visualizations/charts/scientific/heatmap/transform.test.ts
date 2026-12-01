import { describe, expect, it } from "vitest";

import type { ExperimentDataSourceConfig } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import type { ChartFormConfig } from "../../chart-config";
import { CATEGORY_PALETTE } from "../../colors/palettes";
import { transformHeatmapData } from "./transform";

const baseConfig: ChartFormConfig = {};

function ds(
  role: ExperimentDataSourceConfig["role"],
  columnName: string,
): ExperimentDataSourceConfig {
  return { tableName: "t", columnName, role };
}

describe("transformHeatmapData", () => {
  it("returns empty when X / Y / Z columns are not all configured", () => {
    const result = transformHeatmapData([{ a: 1 }], [ds("x", "a")], baseConfig);
    expect(result.series).toEqual([]);
    expect(result.degenerateReason).toBeNull();
  });

  it("returns empty with no reason on empty rows after pivot", () => {
    const sources = [ds("x", "x"), ds("y", "y"), ds("z", "z")];
    const result = transformHeatmapData([], sources, baseConfig);
    expect(result.series).toEqual([]);
    expect(result.degenerateReason).toBeNull();
  });

  it("emits a series for a happy-path filled grid", () => {
    const sources = [ds("x", "x"), ds("y", "y"), ds("z", "z")];
    const rows = [
      { x: "a", y: "p", z: 1 },
      { x: "a", y: "q", z: 2 },
      { x: "b", y: "p", z: 3 },
      { x: "b", y: "q", z: 4 },
    ];
    const result = transformHeatmapData(rows, sources, baseConfig);
    expect(result.degenerateReason).toBeNull();
    expect(result.series).toHaveLength(1);
    expect(result.series[0].x).toEqual(["a", "b"]);
    expect(result.series[0].y).toEqual(["p", "q"]);
    expect(result.series[0].z).toHaveLength(2);
  });

  it("flags `sameColumnAxes` when X and Y point to the same column", () => {
    const sources: ExperimentDataSourceConfig[] = [
      { tableName: "t", columnName: "shared", role: "x" },
      { tableName: "t", columnName: "shared", role: "y" },
      { tableName: "t", columnName: "z", role: "z" },
    ];
    const result = transformHeatmapData([{ shared: 1, z: 9 }], sources, baseConfig);
    expect(result.series).toEqual([]);
    expect(result.degenerateReason).toBe("sameColumnAxes");
  });

  it("flags `singleAxisValue` when one axis has fewer than 2 unique values", () => {
    const sources = [ds("x", "x"), ds("y", "y"), ds("z", "z")];
    const rows = [
      { x: "a", y: "p", z: 1 },
      { x: "a", y: "q", z: 2 },
    ];
    const result = transformHeatmapData(rows, sources, baseConfig);
    expect(result.degenerateReason).toBe("singleAxisValue");
  });

  it("flags `flatZ` when every Z value is identical", () => {
    const sources = [ds("x", "x"), ds("y", "y"), ds("z", "z")];
    const rows = [
      { x: "a", y: "p", z: 5 },
      { x: "a", y: "q", z: 5 },
      { x: "b", y: "p", z: 5 },
      { x: "b", y: "q", z: 5 },
    ];
    const result = transformHeatmapData(rows, sources, baseConfig);
    expect(result.degenerateReason).toBe("flatZ");
  });

  it("flags `sparseGrid` when filled cell density falls below 10%", () => {
    const sources = [ds("x", "x"), ds("y", "y"), ds("z", "z")];
    // 11 unique X × 11 unique Y → 121 cells, only the 11 diagonals filled
    // → 11/121 ≈ 9.1%, below the 10% threshold.
    const rows: Record<string, unknown>[] = [];
    for (let i = 0; i < 11; i++) {
      rows.push({ x: `x${i}`, y: `y${i}`, z: i });
    }
    const result = transformHeatmapData(rows, sources, baseConfig);
    expect(result.degenerateReason).toBe("sparseGrid");
  });

  it("emits cell text when heatmapShowText is on, formatted to heatmapTextDecimals", () => {
    const sources = [ds("x", "x"), ds("y", "y"), ds("z", "z")];
    const rows = [
      { x: "a", y: "p", z: 1.2345 },
      { x: "a", y: "q", z: 2 },
      { x: "b", y: "p", z: 3 },
      { x: "b", y: "q", z: 4 },
    ];
    const cfg: ChartFormConfig = { heatmapShowText: true, heatmapTextDecimals: 1 };
    const result = transformHeatmapData(rows, sources, cfg);
    expect(result.series[0].text?.[0][0]).toBe("1.2");
    expect(result.series[0].texttemplate).toBe("%{text}");
  });

  it("maps zsmooth 'false' string to boolean false; passes 'best' through", () => {
    const sources = [ds("x", "x"), ds("y", "y"), ds("z", "z")];
    const rows = [
      { x: "a", y: "p", z: 1 },
      { x: "a", y: "q", z: 2 },
      { x: "b", y: "p", z: 3 },
      { x: "b", y: "q", z: 4 },
    ];
    const cfgFalse: ChartFormConfig = { heatmapZsmooth: "false" };
    const r1 = transformHeatmapData(rows, sources, cfgFalse);
    expect(r1.series[0].zsmooth).toBe(false);

    const cfgBest: ChartFormConfig = { heatmapZsmooth: "best" };
    const r2 = transformHeatmapData(rows, sources, cfgBest);
    expect(r2.series[0].zsmooth).toBe("best");
  });

  it("uses the same continuous trace for an older saved config without a mode", () => {
    const sources = [ds("x", "x"), ds("y", "y"), ds("z", "z")];
    const rows = [
      { x: "a", y: "p", z: 1 },
      { x: "a", y: "q", z: 2 },
      { x: "b", y: "p", z: 3 },
    ];
    const saved: ChartFormConfig = {
      heatmapColorscale: "Magma",
      heatmapReverseScale: true,
      heatmapShowColorbar: false,
      heatmapColorbarTitle: "Reports",
      heatmapZsmooth: "best",
    };
    const result = transformHeatmapData(rows, sources, saved);
    expect(result).toEqual(
      transformHeatmapData(rows, sources, { ...saved, heatmapColorMode: "continuous" }),
    );
    expect(result.series[0]).toMatchObject({
      z: [
        [1, 3],
        [2, NaN],
      ],
      reversescale: true,
      showscale: false,
      zsmooth: "best",
      colorbar: { title: { text: "Reports", side: "right" } },
    });
  });

  describe("presence", () => {
    const sources = [ds("x", "x"), ds("y", "y"), ds("z", "z")];
    const presence: ChartFormConfig = { heatmapColorMode: "presence" };

    it("uses one color for finite values, leaving gaps blank and retaining the readings", () => {
      const rows = [
        { x: "a", y: "p", z: 0 },
        { x: "a", y: "q", z: -2 },
        { x: "b", y: "p", z: 3 },
        { x: "b", y: "q", z: null },
      ];
      const result = transformHeatmapData(rows, sources, {
        ...presence,
        heatmapZsmooth: "best",
        heatmapShowText: true,
        heatmapTextDecimals: 0,
      });
      expect(result.series[0]).toMatchObject({
        z: [
          [0, 0],
          [0, NaN],
        ],
        colorscale: [
          [0, CATEGORY_PALETTE[2]],
          [1, CATEGORY_PALETTE[2]],
        ],
        zsmooth: false,
        connectgaps: false,
        hoverongaps: false,
        xgap: 0,
        ygap: 0,
        colorbar: { tickmode: "array", tickvals: [0], ticktext: ["Data present"] },
        text: [
          ["0", "3"],
          ["-2", ""],
        ],
        customdata: [
          [0, 3],
          [-2, NaN],
        ],
      });
      expect(result.series[0].hovertemplate).toContain("%{customdata}");
    });

    it("keeps a null time bucket between readings from a single sensor", () => {
      const x = ["2026-03-01T10:00:00Z", "2026-03-01T10:15:00Z", "2026-03-01T10:30:00Z"];
      const rows = [1, null, 2].map((z, i) => ({ x: x[i], y: "sensor", z }));
      const result = transformHeatmapData(rows, sources, presence);

      expect(result.series[0]).toMatchObject({
        x,
        y: ["sensor"],
        z: [[0, NaN, 0]],
        customdata: [[1, NaN, 2]],
        hoverongaps: false,
      });
    });

    it("keeps an all-null interior row and column in the grid", () => {
      const rows = [
        { x: 1, y: 1, z: 1 },
        { x: 2, y: 1, z: null },
        { x: 1, y: 2, z: null },
        { x: 2, y: 2, z: null },
        { x: 3, y: 3, z: 2 },
      ];
      const result = transformHeatmapData(rows, sources, presence);

      expect(result.series[0]).toMatchObject({
        x: [1, 2, 3],
        y: [1, 2, 3],
        z: [
          [0, NaN, NaN],
          [NaN, NaN, NaN],
          [NaN, NaN, 0],
        ],
      });
      for (const mode of ["continuous", "threshold"] as const) {
        expect(
          transformHeatmapData(rows, sources, { heatmapColorMode: mode }).series[0],
        ).toMatchObject({ x: [1, 3], y: [1, 3] });
      }
    });

    it.each([
      {
        grid: "one column",
        rows: [
          { x: "a", y: "p", z: 1 },
          { x: "a", y: "q", z: 2 },
        ],
        reason: "singleAxisValue",
        thresholdReason: null,
      },
      {
        grid: "one row",
        rows: [
          { x: "a", y: "p", z: 1 },
          { x: "b", y: "p", z: 2 },
        ],
        reason: "singleAxisValue",
        thresholdReason: null,
      },
      {
        grid: "constant values",
        rows: [
          { x: "a", y: "p", z: 5 },
          { x: "a", y: "q", z: 5 },
          { x: "b", y: "p", z: 5 },
          { x: "b", y: "q", z: 5 },
        ],
        reason: "flatZ",
        thresholdReason: null,
      },
      {
        grid: "fewer than 10% filled cells",
        rows: Array.from({ length: 11 }, (_, i) => ({ x: `x${i}`, y: `y${i}`, z: i })),
        reason: "sparseGrid",
        thresholdReason: "sparseGrid",
      },
    ])(
      "draws Presence with $grid and applies each value mode's grid requirements",
      ({ rows, reason, thresholdReason }) => {
        const result = transformHeatmapData(rows, sources, presence);
        expect(result.degenerateReason).toBeNull();
        expect(result.series[0].z.flat().filter(Number.isFinite)).toEqual(rows.map(() => 0));
        expect(transformHeatmapData(rows, sources, baseConfig).degenerateReason).toBe(reason);
        expect(
          transformHeatmapData(rows, sources, { heatmapColorMode: "threshold" }).degenerateReason,
        ).toBe(thresholdReason);
      },
    );

    it("rejects a large diagonal before allocating the dense grid", () => {
      const rows = Array.from({ length: 2_500 }, (_, i) => ({ x: i, y: i, z: i }));

      expect(transformHeatmapData(rows, sources, presence)).toEqual({
        series: [],
        degenerateReason: "presenceCellLimit",
      });
    });

    it.each(["x", "y"])("rejects 70,000 values on the %s axis", (axis) => {
      const rows = Array.from({ length: 70_000 }, (_, i) => ({ x: 0, y: 0, [axis]: i, z: 1 }));

      expect(transformHeatmapData(rows, sources, presence)).toEqual({
        series: [],
        degenerateReason: "discreteAxisLimit",
      });
    });

    it("still rejects X and Y using the same column", () => {
      const sharedAxes = [ds("x", "x"), ds("y", "x"), ds("z", "z")];
      expect(transformHeatmapData([], sharedAxes, presence).degenerateReason).toBe(
        "sameColumnAxes",
      );
    });
  });

  describe("threshold bands", () => {
    const sources = [ds("x", "x"), ds("y", "y"), ds("z", "z")];
    const rows = [
      { x: "a", y: "p", z: -10 },
      { x: "a", y: "q", z: -5 },
      { x: "b", y: "p", z: 2.5 },
    ];

    it("draws a constant grid of fives in the band starting at three", () => {
      const constantRows = ["a", "b"].flatMap((x) => ["p", "q"].map((y) => ({ x, y, z: 5 })));
      const result = transformHeatmapData(constantRows, sources, {
        heatmapColorMode: "threshold",
        heatmapThresholds: [3],
      });

      expect(result.degenerateReason).toBeNull();
      expect(result.series[0]).toMatchObject({
        z: [
          [1, 1],
          [1, 1],
        ],
        customdata: [
          [5, 5],
          [5, 5],
        ],
        colorbar: { tickvals: [0, 1], ticktext: ["< 3", "≥ 3"] },
      });
    });

    it("uses the configured discrete colorbar title", () => {
      const result = transformHeatmapData(rows, sources, {
        heatmapColorMode: "threshold",
        heatmapColorbarTitle: "Battery voltage",
      });

      expect(result.series[0].colorbar?.title?.text).toBe("Battery voltage");
    });

    it("uses the canonical RdBu midpoint for the middle of three bands", () => {
      const result = transformHeatmapData(rows, sources, {
        heatmapColorMode: "threshold",
        heatmapThresholds: [-5, 2.5],
        heatmapColorscale: "RdBu",
      });

      expect(result.series[0].colorscale).toEqual([
        [0, "rgb(5,10,172)"],
        [1 / 3, "rgb(5,10,172)"],
        [1 / 3, "rgb(190,190,190)"],
        [2 / 3, "rgb(190,190,190)"],
        [2 / 3, "rgb(178,10,28)"],
        [1, "rgb(178,10,28)"],
      ]);
    });

    it("sorts numeric cuts, includes each boundary in the higher band and labels every band", () => {
      const result = transformHeatmapData(rows, sources, {
        heatmapColorMode: "threshold",
        heatmapThresholds: [2.5, -5, 2.5, Infinity, 20],
        heatmapColorscale: "Greys",
        heatmapReverseScale: true,
        heatmapZsmooth: "fast",
        heatmapShowText: true,
      });

      expect(result.valueRange).toEqual([-10, 2.5]);
      expect(result.series[0]).toMatchObject({
        z: [
          [0, 2],
          [1, NaN],
        ],
        zmin: -0.5,
        zmax: 3.5,
        zauto: false,
        zsmooth: false,
        connectgaps: false,
        xgap: 0,
        ygap: 0,
        colorscale: [
          [0, "rgb(255,255,255)"],
          [0.25, "rgb(255,255,255)"],
          [0.25, "rgb(170,170,170)"],
          [0.5, "rgb(170,170,170)"],
          [0.5, "rgb(85,85,85)"],
          [0.75, "rgb(85,85,85)"],
          [0.75, "rgb(0,0,0)"],
          [1, "rgb(0,0,0)"],
        ],
        colorbar: {
          tickmode: "array",
          tickvals: [0, 1, 2, 3],
          ticktext: ["< -5", "≥ -5, < 2.5", "≥ 2.5, < 20", "≥ 20"],
        },
        customdata: [
          [-10, 2.5],
          [-5, NaN],
        ],
        text: [
          ["-10.00", "2.50"],
          ["-5.00", ""],
        ],
      });
      expect(result.series[0].hovertemplate).toContain("%{customdata}");
    });
  });
});
