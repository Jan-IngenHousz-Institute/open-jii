import { describe, expect, it } from "vitest";

import type { ExperimentDataSourceConfig } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import type { ChartFormConfig } from "../chart-config";
import { narrowChartConfig } from "../chart-config";
import { transformCartesianData } from "./cartesian-transform";
import type { CartesianTransformOptions } from "./cartesian-transform";

const baseConfig: ChartFormConfig = {};
const baseOptions: CartesianTransformOptions = {
  defaultTraceType: "scatter",
  supportsContinuousColor: false,
  supportsSize: false,
};

function ds(
  role: ExperimentDataSourceConfig["role"],
  columnName: string,
): ExperimentDataSourceConfig {
  return { tableName: "t", columnName, role };
}

describe("transformCartesianData", () => {
  it("returns empty when no Y sources", () => {
    const result = transformCartesianData([{ a: 1 }], [], baseConfig, baseOptions);
    expect(result.chartSeries).toEqual([]);
    expect(result.subplots).toBeUndefined();
    expect(result.useIndexForX).toBe(false);
  });

  it("synthesises X from row index when Y is set but X is not", () => {
    const rows = [{ v: 1 }, { v: 2 }, { v: 3 }];
    const result = transformCartesianData(rows, [ds("y", "v")], baseConfig, baseOptions);
    expect(result.useIndexForX).toBe(true);
    expect(result.chartSeries).toHaveLength(1);
    expect(result.chartSeries[0].x).toEqual([0, 1, 2]);
    expect(result.chartSeries[0].y).toEqual([1, 2, 3]);
  });

  it("uses X column when both axes are set", () => {
    const rows = [
      { x: 10, v: 1 },
      { x: 20, v: 2 },
    ];
    const sources = [ds("x", "x"), ds("y", "v")];
    const result = transformCartesianData(rows, sources, baseConfig, baseOptions);
    expect(result.useIndexForX).toBe(false);
    expect(result.chartSeries[0].x).toEqual([10, 20]);
    expect(result.chartSeries[0].y).toEqual([1, 2]);
  });

  it.each([
    { traceType: "line" as const, rows: [{ x: 1, v: 5 }], mode: "lines+markers" },
    { traceType: "area" as const, rows: [{ x: 1, v: 5 }], mode: "lines+markers" },
    {
      traceType: "line" as const,
      rows: [
        { x: 1, v: 5 },
        { x: 1, v: 5 },
      ],
      mode: "lines+markers",
    },
    {
      traceType: "line" as const,
      rows: [
        { x: 1, v: 5 },
        { x: 1, v: 6 },
      ],
      mode: "lines",
    },
    {
      traceType: "line" as const,
      rows: [
        { x: 1, v: 5 },
        { x: 2, v: 5 },
      ],
      mode: "lines",
    },
  ])("draws a $traceType series of rows $rows as $mode", ({ traceType, rows, mode }) => {
    const sources = [ds("x", "x"), ds("y", "v")];
    const options = { ...baseOptions, defaultTraceType: traceType };
    const result = transformCartesianData(rows, sources, baseConfig, options);
    expect(result.chartSeries[0].mode).toBe(mode);
  });

  it("emits one trace per Y series without color split", () => {
    const rows = [
      { x: 1, a: 10, b: 100 },
      { x: 2, a: 20, b: 200 },
    ];
    const sources = [ds("x", "x"), ds("y", "a"), ds("y", "b")];
    const result = transformCartesianData(rows, sources, baseConfig, baseOptions);
    expect(result.chartSeries).toHaveLength(2);
    expect(result.chartSeries[0].name).toBe("a");
    expect(result.chartSeries[1].name).toBe("b");
  });

  it("emits one trace per (Y x category) on a categorical color split", () => {
    const rows = [
      { x: 1, v: 10, g: "A" },
      { x: 2, v: 20, g: "B" },
      { x: 3, v: 30, g: "A" },
      { x: 4, v: 40, g: "B" },
    ];
    const sources = [ds("x", "x"), ds("y", "v"), ds("color", "g")];
    const config: ChartFormConfig = { colorMode: "categorical" };
    const result = transformCartesianData(rows, sources, config, baseOptions);
    expect(result.chartSeries).toHaveLength(2);
    expect(result.chartSeries.map((s) => s.name)).toEqual(["A", "B"]);
    expect(result.chartSeries[0].x).toEqual([1, 3]);
    expect(result.chartSeries[1].x).toEqual([2, 4]);
  });

  it("emits 2 Y x 2 categories = 4 traces with `Y — category` names", () => {
    const rows = [
      { x: 1, a: 10, b: 100, g: "A" },
      { x: 2, a: 20, b: 200, g: "B" },
    ];
    const sources = [ds("x", "x"), ds("y", "a"), ds("y", "b"), ds("color", "g")];
    const config: ChartFormConfig = { colorMode: "categorical" };
    const result = transformCartesianData(rows, sources, config, baseOptions);
    expect(result.chartSeries).toHaveLength(4);
    expect(result.chartSeries.map((s) => s.name)).toEqual(["a — A", "a — B", "b — A", "b — B"]);
    // Every (series x category) combo shows in the legend; keying the
    // legendgroup on the series alone used to hide all but the first category.
    const visible = result.chartSeries.filter((s) => s.showlegend !== false).map((s) => s.name);
    expect(visible).toEqual(["a — A", "a — B", "b — A", "b — B"]);
  });

  it("uses continuous-color path when supportsContinuousColor and color column is numeric", () => {
    const rows = [
      { x: 1, v: 10, c: 0.1 },
      { x: 2, v: 20, c: 0.5 },
      { x: 3, v: 30, c: 0.9 },
    ];
    const sources = [ds("x", "x"), ds("y", "v"), ds("color", "c")];
    const options = { ...baseOptions, supportsContinuousColor: true };
    const result = transformCartesianData(rows, sources, baseConfig, options);
    // Continuous: one trace per Y; the marker.color is the array of color values.
    expect(result.chartSeries).toHaveLength(1);
    expect(result.chartSeries[0].marker?.color).toEqual([0.1, 0.5, 0.9]);
  });

  it("uses one continuous colour scale across Y axes and facet cells", () => {
    const rows = [
      { x: 1, a: 10, b: 100, c: 0.1, site: "A" },
      { x: 2, a: 20, b: 200, c: 0.9, site: "B" },
    ];
    const sources = [
      ds("x", "x"),
      ds("y", "a"),
      { ...ds("y", "b"), axis: "secondary" as const },
      ds("color", "c"),
      ds("facet", "site"),
    ];
    const marker = {
      colorscale: "Viridis",
      showscale: true,
      colorbar: { title: { text: "Assay signal" } },
    };
    const options = { ...baseOptions, supportsContinuousColor: true };
    const result = transformCartesianData(rows, sources, { marker }, options);

    expect(result.colorAxis).toMatchObject(marker);
    expect(result.chartSeries.map((series) => series.marker?.color)).toEqual([
      [0.1],
      [0.1],
      [0.9],
      [0.9],
    ]);
    expect(result.chartSeries.every((series) => !series.marker?.showscale)).toBe(true);
    expect(
      transformCartesianData(rows, sources, { marker: { ...marker, showscale: false } }, options)
        .colorAxis,
    ).toMatchObject({ showscale: false });
  });

  it.each(["bar", "line", "area"] as const)(
    "keeps the shared scale as the only colour bar when a secondary series renders as %s",
    (traceType) => {
      const rows = [
        { x: 1, a: 10, b: 100, c: 0.1, site: "A" },
        { x: 2, a: 20, b: 200, c: 0.9, site: "B" },
      ];
      const sources = [
        ds("x", "x"),
        ds("y", "a"),
        { ...ds("y", "b"), axis: "secondary" as const, traceType },
        ds("color", "c"),
        ds("facet", "site"),
      ];
      const marker = {
        color: "purple",
        showscale: true,
        colorscale: "Viridis",
        colorbar: { title: { text: "Assay signal" } },
      };
      const { chartSeries, colorAxis } = transformCartesianData(
        rows,
        sources,
        { marker, mode: "lines+markers" },
        { ...baseOptions, supportsContinuousColor: true },
      );

      expect(colorAxis?.showscale).toBe(true);
      const secondary = chartSeries.filter((series) => series.traceType === traceType);
      expect(secondary).toHaveLength(2);
      for (const { marker } of secondary) {
        expect(marker?.color).toBe("purple");
        expect(marker?.showscale).toBe(false);
        expect(marker?.colorbar).toBeUndefined();
        expect(marker?.colorscale).toBeUndefined();
      }
    },
  );

  it("builds subplots when facet column is set", () => {
    const rows = [
      { x: 1, v: 10, site: "A" },
      { x: 2, v: 20, site: "B" },
      { x: 3, v: 30, site: "A" },
    ];
    const sources = [ds("x", "x"), ds("y", "v"), ds("facet", "site")];
    const result = transformCartesianData(rows, sources, baseConfig, baseOptions);
    expect(result.subplots).toBeDefined();
    expect(result.subplots?.cells.map((c) => c.title)).toEqual(["A", "B"]);
    expect(result.chartSeries).toHaveLength(2);
  });

  it("respects facetColumns override", () => {
    const rows = [
      { v: 1, site: "a" },
      { v: 2, site: "b" },
      { v: 3, site: "c" },
      { v: 4, site: "d" },
      { v: 5, site: "e" },
    ];
    const sources = [ds("y", "v"), ds("facet", "site")];
    const config: ChartFormConfig = { facetColumns: 3 };
    const result = transformCartesianData(rows, sources, config, baseOptions);
    expect(result.subplots?.columns).toBe(3);
    expect(result.subplots?.rows).toBe(2);
  });

  it("defaults shared X / Y / titles to true on the subplot config", () => {
    const rows = [{ v: 1, site: "A" }];
    const sources = [ds("y", "v"), ds("facet", "site")];
    const result = transformCartesianData(rows, sources, baseConfig, baseOptions);
    expect(result.subplots?.sharedX).toBe(true);
    expect(result.subplots?.sharedY).toBe(true);
    expect(result.subplots?.sharedXTitle).toBe(true);
    expect(result.subplots?.sharedYTitle).toBe(true);
  });

  it("flips roworder when facetRowOrder is bottom-to-top", () => {
    const rows = [
      { v: 1, site: "A" },
      { v: 2, site: "B" },
    ];
    const sources = [ds("y", "v"), ds("facet", "site")];
    const config: ChartFormConfig = { facetRowOrder: "bottom-to-top" };
    const result = transformCartesianData(rows, sources, config, baseOptions);
    expect(result.subplots?.roworder).toBe("bottom to top");
  });

  it("sorts categorical color buckets alphabetically so palette indices stay stable", () => {
    const rows = [
      { x: 1, v: 10, g: "B" },
      { x: 2, v: 20, g: "A" },
      { x: 3, v: 30, g: "C" },
    ];
    const sources = [ds("x", "x"), ds("y", "v"), ds("color", "g")];
    const config: ChartFormConfig = { colorMode: "categorical" };
    const result = transformCartesianData(rows, sources, config, baseOptions);
    expect(result.chartSeries.map((s) => s.name)).toEqual(["A", "B", "C"]);
  });

  it("dedupes the legend across facet cells when each cell has a different category", () => {
    const rows = [
      { v: 1, g: "Arabidopsis", site: "A" },
      { v: 2, g: "Tomato", site: "B" },
    ];
    const sources = [ds("y", "v"), ds("color", "g"), ds("facet", "site")];
    const config: ChartFormConfig = { colorMode: "categorical" };
    const result = transformCartesianData(rows, sources, config, baseOptions);
    const visibleInLegend = result.chartSeries.filter((s) => s.showlegend !== false);
    expect(visibleInLegend.map((s) => s.name).sort()).toEqual(["Arabidopsis", "Tomato"]);
  });

  it("uses the same group shape in each facet, Y series, and legend entry", () => {
    const rows = [
      { a: 1, b: 10, g: "B", site: "North" },
      { a: 2, b: 20, g: "A", site: "South" },
      { a: 3, b: 30, g: "B", site: "South" },
    ];
    const sources = [ds("y", "a"), ds("y", "b"), ds("color", "g"), ds("facet", "site")];
    const config: ChartFormConfig = { colorMode: "categorical", marker: { symbol: "star" } };
    const { chartSeries } = transformCartesianData(rows, sources, config, {
      ...baseOptions,
      markerShapePerGroup: true,
    });
    expect(chartSeries.map((series) => series.marker?.symbol)).toEqual([
      "circle",
      "square",
      "circle",
      "square",
      "circle",
      "square",
      "circle",
      "square",
    ]);
    expect(
      chartSeries
        .filter((series) => series.showlegend !== false)
        .map((series) => [series.name, series.marker?.symbol]),
    ).toEqual([
      ["a — B", "square"],
      ["b — B", "square"],
      ["a — A", "circle"],
      ["b — A", "circle"],
    ]);
  });

  it.each([
    { traceType: "line", groupShapes: true, symbols: ["circle", "square"] },
    { traceType: "line", groupShapes: false, symbols: ["star", "star"] },
    { traceType: "area", groupShapes: true, symbols: ["circle", "square"] },
    { traceType: "area", groupShapes: false, symbols: ["star", "star"] },
  ] as const)(
    "uses the expected shapes for a secondary $traceType with group shapes $groupShapes",
    ({ traceType, groupShapes, symbols }) => {
      const rows = [
        { a: 1, b: 10, g: 10 },
        { a: 2, b: 20, g: 20 },
      ];
      const sources: ExperimentDataSourceConfig[] = [
        ds("y", "a"),
        { ...ds("y", "b"), traceType, axis: "secondary" },
        ds("color", "g"),
      ];
      const marker = { symbol: "star", size: 8, opacity: 0.6, line: { width: 2 } };
      const { chartSeries } = transformCartesianData(
        rows,
        sources,
        { colorMode: "categorical", mode: "lines+markers", marker },
        { ...baseOptions, markerShapePerGroup: groupShapes },
      );

      expect(chartSeries.slice(0, 2).map((series) => series.marker?.symbol)).toEqual(symbols);
      expect(chartSeries.slice(2)).toMatchObject(
        symbols.map((symbol) => ({
          traceType,
          axis: "secondary",
          mode: "lines+markers",
          marker: { ...marker, symbol },
        })),
      );
    },
  );

  it("repeats the filled marker shape sequence after nine groups", () => {
    const rows = Array.from({ length: 11 }, (_, i) => ({
      v: i,
      g: String(i).padStart(2, "0"),
    }));
    const { chartSeries } = transformCartesianData(
      rows,
      [ds("y", "v"), ds("color", "g")],
      { colorMode: "categorical" },
      { ...baseOptions, markerShapePerGroup: true },
    );
    expect(chartSeries.map((series) => series.marker?.symbol)).toEqual([
      "circle",
      "square",
      "diamond",
      "triangle-up",
      "triangle-down",
      "star",
      "hexagon",
      "cross",
      "x",
      "circle",
      "square",
    ]);
  });

  it.each([
    { sources: [ds("y", "v")], colorMode: "categorical" },
    { sources: [ds("y", "v"), ds("color", "g")], colorMode: "continuous" },
  ] as const)(
    "keeps the single shape without a categorical split ($colorMode)",
    ({ sources, colorMode }) => {
      const { chartSeries } = transformCartesianData(
        [
          { v: 1, g: 10 },
          { v: 2, g: 20 },
        ],
        [...sources],
        { colorMode, marker: { symbol: "diamond" } },
        { ...baseOptions, supportsContinuousColor: true, markerShapePerGroup: true },
      );
      expect(chartSeries.map((series) => series.marker?.symbol)).toEqual(["diamond"]);
    },
  );

  it("shows every (series x category) once across facet cells with multiple Y series", () => {
    const rows = [
      { a: 1, b: 10, g: "Students", region: "North" },
      { a: 2, b: 20, g: "Teachers", region: "North" },
      { a: 3, b: 30, g: "Students", region: "South" },
      { a: 4, b: 40, g: "Teachers", region: "South" },
    ];
    const sources = [ds("y", "a"), ds("y", "b"), ds("color", "g"), ds("facet", "region")];
    const config: ChartFormConfig = { colorMode: "categorical" };
    const result = transformCartesianData(rows, sources, config, baseOptions);
    const visible = result.chartSeries.filter((s) => s.showlegend !== false).map((s) => s.name);
    // Both groups for both series, each exactly once (not collapsed to just Students).
    expect(visible.sort()).toEqual([
      "a — Students",
      "a — Teachers",
      "b — Students",
      "b — Teachers",
    ]);
  });

  it("stacks area traces with `stack-${axis}` so primary and secondary axes stack independently", () => {
    const rows = [
      { x: 1, a: 5, b: 50 },
      { x: 2, a: 10, b: 100 },
    ];
    const sources = [
      ds("x", "x"),
      { tableName: "t", columnName: "a", role: "y" } as ExperimentDataSourceConfig,
      {
        tableName: "t",
        columnName: "b",
        role: "y",
        axis: "secondary",
      } as ExperimentDataSourceConfig,
    ];
    const config: ChartFormConfig = { stackMode: "stacked" };
    const result = transformCartesianData(rows, sources, config, {
      ...baseOptions,
      defaultTraceType: "area",
    });
    expect(result.chartSeries.every((s) => s.stackgroup === undefined)).toBe(true);
    const primary = result.chartSeries.find((s) => s.axis !== "secondary");
    const secondary = result.chartSeries.find((s) => s.axis === "secondary");
    expect(primary?.fill).toBe("tozeroy");
    expect(secondary?.fill).toBe("tozeroy");
  });

  it("cumulates y values across categories within a stack group", () => {
    const rows = [
      { x: 1, v: 5, g: "A" },
      { x: 1, v: 7, g: "B" },
      { x: 2, v: 6, g: "A" },
      { x: 2, v: 9, g: "B" },
    ];
    const sources = [ds("x", "x"), ds("y", "v"), ds("color", "g")];
    const config: ChartFormConfig = { stackMode: "stacked", colorMode: "categorical" };
    const result = transformCartesianData(rows, sources, config, {
      ...baseOptions,
      defaultTraceType: "area",
    });
    const a = result.chartSeries.find((s) => s.name === "A");
    const b = result.chartSeries.find((s) => s.name === "B");
    expect(a?.y).toEqual([5, 6]);
    expect(b?.y).toEqual([12, 15]);
  });

  it.each([
    { stackMode: "stacked", expected: "lines" },
    { stackMode: "none", expected: "lines+markers" },
  ] as const)(
    "draws an area with one reading between gaps as $expected when stackMode is $stackMode",
    ({ stackMode, expected }) => {
      const rows = [
        { x: 1, a: null, b: 10 },
        { x: 2, a: 5, b: 10 },
        { x: 3, a: null, b: 10 },
      ];
      const sources = [ds("x", "x"), ds("y", "a"), ds("y", "b")];
      const result = transformCartesianData(
        rows,
        sources,
        { stackMode },
        { ...baseOptions, defaultTraceType: "area" },
      );
      expect(result.chartSeries.map((series) => series.mode)).toEqual([expected, "lines"]);
    },
  );

  it("keeps a line series out of the percent area stack on the same axis", () => {
    const sources: ExperimentDataSourceConfig[] = [
      ds("x", "x"),
      ds("y", "a"),
      ds("y", "b"),
      { ...ds("y", "target"), traceType: "line" },
    ];
    const { chartSeries } = transformCartesianData(
      [
        { x: 1, a: 5, b: 15, target: 75 },
        { x: 2, a: 10, b: 10, target: 80 },
      ],
      sources,
      { stackMode: "percent" },
      { ...baseOptions, defaultTraceType: "area" },
    );

    expect(chartSeries).toMatchObject([
      { name: "a", traceType: "area", axis: "primary", y: [25, 50], fill: "tozeroy" },
      { name: "b", traceType: "area", axis: "primary", y: [100, 100], fill: "tonexty" },
      { name: "target", traceType: "line", axis: "primary", y: [75, 80] },
    ]);
  });

  it("normalises to percent when stackMode is 'percent'", () => {
    const rows = [
      { x: 1, v: 25, g: "A" },
      { x: 1, v: 75, g: "B" },
    ];
    const sources = [ds("x", "x"), ds("y", "v"), ds("color", "g")];
    const config: ChartFormConfig = { stackMode: "percent", colorMode: "categorical" };
    const result = transformCartesianData(rows, sources, config, {
      ...baseOptions,
      defaultTraceType: "area",
    });
    const a = result.chartSeries.find((s) => s.name === "A");
    const b = result.chartSeries.find((s) => s.name === "B");
    expect(a?.y).toEqual([25]);
    expect(b?.y).toEqual([100]);
  });

  it.each([
    { stackMode: "stacked", expected: [10, 40, 4, 20, 30, 40, 3, 6] },
    { stackMode: "percent", expected: [25, 100, 20, 100, 75, 100, 50, 100] },
  ] as const)(
    "uses separate $stackMode area stacks per facet and Y axis",
    ({ stackMode, expected }) => {
      const sources: ExperimentDataSourceConfig[] = [
        ds("x", "x"),
        ds("y", "a"),
        ds("y", "b"),
        { ...ds("y", "c"), axis: "y3" },
        { ...ds("y", "d"), axis: "y4" },
        ds("facet", "panel"),
      ];
      const { chartSeries } = transformCartesianData(
        [
          { x: "Sample", a: 10, b: 30, c: 4, d: 16, panel: "A" },
          { x: "Sample", a: 30, b: 10, c: 3, d: 3, panel: "B" },
        ],
        sources,
        { stackMode },
        { ...baseOptions, defaultTraceType: "area" },
      );

      expect(chartSeries.map(({ yaxisId }) => yaxisId)).toEqual([
        "y",
        "y",
        "y3",
        "y3",
        "y2",
        "y2",
        "y4",
        "y4",
      ]);
      expect(chartSeries.map(({ y }) => y)).toEqual(expected.map((value) => [value]));
      expect(chartSeries.map(({ fill }) => fill)).toEqual([
        "tozeroy",
        "tonexty",
        "tozeroy",
        "tonexty",
        "tozeroy",
        "tonexty",
        "tozeroy",
        "tonexty",
      ]);
    },
  );

  it("groups each series across panels so one legend entry toggles all its traces", () => {
    const sources = [
      ds("x", "x"),
      ds("y", "one"),
      { ...ds("y", "two"), axis: "secondary" as const },
      ds("facet", "panel"),
    ];
    const data = [
      { x: 1, one: 2, two: 8, panel: "A" },
      { x: 2, one: 4, two: 6, panel: "B" },
    ];
    const { chartSeries } = transformCartesianData(data, sources, baseConfig, baseOptions);
    expect(chartSeries).toHaveLength(4);
    expect(chartSeries[0].legendgroup).toBeTruthy();
    expect(chartSeries[1].legendgroup).toBeTruthy();
    expect(chartSeries[0].legendgroup).not.toBe(chartSeries[1].legendgroup);
    expect(chartSeries[2].legendgroup).toBe(chartSeries[0].legendgroup);
    expect(chartSeries[3].legendgroup).toBe(chartSeries[1].legendgroup);
    expect(chartSeries.slice(0, 2).every((series) => series.showlegend !== false)).toBe(true);
    expect(chartSeries.slice(2).map((series) => series.showlegend)).toEqual([false, false]);
  });

  it("routes secondary-axis series onto per-cell overlay axes in facet mode", () => {
    const rows = [
      { x: 1, a: 10, b: 100, site: "X" },
      { x: 2, a: 20, b: 200, site: "Y" },
    ];
    const sources = [
      ds("x", "x"),
      { tableName: "t", columnName: "a", role: "y" } as ExperimentDataSourceConfig,
      {
        tableName: "t",
        columnName: "b",
        role: "y",
        axis: "secondary",
      } as ExperimentDataSourceConfig,
      ds("facet", "site"),
    ];
    const result = transformCartesianData(rows, sources, baseConfig, baseOptions);

    // Two cells (X, Y) → primary axes y / y2; overlays live above the grid.
    expect(result.subplots?.cells.map((c) => c.secondaryYaxisId)).toEqual(["y3", "y4"]);

    const cellX = result.chartSeries.filter((s) => s.xaxisId === "x");
    const cellY = result.chartSeries.filter((s) => s.xaxisId === "x2");
    const primaryX = cellX.find((s) => s.axis !== "secondary");
    const secondaryX = cellX.find((s) => s.axis === "secondary");
    const secondaryY = cellY.find((s) => s.axis === "secondary");

    expect(primaryX?.yaxisId).toBe("y");
    expect(secondaryX?.yaxisId).toBe("y3");
    expect(secondaryY?.yaxisId).toBe("y4");
  });

  it("does not add overlay axes when no Y series targets the secondary axis", () => {
    const rows = [
      { x: 1, a: 10, site: "X" },
      { x: 2, a: 20, site: "Y" },
    ];
    const sources = [ds("x", "x"), ds("y", "a"), ds("facet", "site")];
    const result = transformCartesianData(rows, sources, baseConfig, baseOptions);
    expect(result.subplots?.cells.every((c) => c.secondaryYaxisId === undefined)).toBe(true);
  });

  // Line, bar, area and dot-plot render their colour shelf `categoricalOnly`,
  // so they never write `config.colorMode`. The dispatch still sent them to
  // the categorical builder, but the global category list was gated on
  // `colorMode === "categorical"` and stayed empty, so every one of them
  // emitted zero series and drew a blank chart.
  it("pivots a colour column into categories when colorMode is unset", () => {
    const rows = [
      { x: 1, v: 10, dev: "A" },
      { x: 2, v: 20, dev: "B" },
      { x: 3, v: 30, dev: "A" },
    ];
    const sources = [ds("x", "x"), ds("y", "v"), ds("color", "dev")];

    const result = transformCartesianData(rows, sources, baseConfig, {
      ...baseOptions,
      defaultTraceType: "line",
    });

    expect(result.chartSeries).toHaveLength(2);
    expect(result.chartSeries.map((s) => s.name)).toEqual(["A", "B"]);
    expect(result.chartSeries[0].y).toEqual([10, 30]);
    expect(result.chartSeries[1].y).toEqual([20]);
  });

  it("still honours an explicit categorical colorMode", () => {
    const rows = [
      { x: 1, v: 10, dev: "A" },
      { x: 2, v: 20, dev: "B" },
    ];
    const sources = [ds("x", "x"), ds("y", "v"), ds("color", "dev")];

    const result = transformCartesianData(
      rows,
      sources,
      { ...baseConfig, colorMode: "categorical" },
      { ...baseOptions, defaultTraceType: "line" },
    );

    expect(result.chartSeries.map((s) => s.name)).toEqual(["A", "B"]);
  });

  // Scatter and bubble are the only types that opt into continuous colour. With
  // no colorMode and no known column type, they keep the continuous default.
  it("keeps a single continuous-colour trace when the chart supports it", () => {
    const rows = [
      { x: 1, v: 10, temp: 5 },
      { x: 2, v: 20, temp: 9 },
    ];
    const sources = [ds("x", "x"), ds("y", "v"), ds("color", "temp")];

    const result = transformCartesianData(rows, sources, baseConfig, {
      ...baseOptions,
      supportsContinuousColor: true,
    });

    expect(result.chartSeries).toHaveLength(1);
    expect(result.chartSeries[0].y).toEqual([10, 20]);
  });

  // Charts saved through the API may omit colorMode. The continuous builder
  // turned "WT" into NaN, which Plotly draws black, under one trace named
  // after the Y column.
  it.each([undefined, null, "automatic"])(
    "colours a text column by category when saved colorMode is %s",
    (colorMode) => {
      const rows = [
        { x: 1, v: 10, genotype: "WT" },
        { x: 2, v: 20, genotype: "mutant" },
        { x: 3, v: 30, genotype: "WT" },
      ];
      const sources = [ds("x", "x"), ds("y", "v"), ds("color", "genotype")];
      const config = narrowChartConfig({ config: { colorMode } });

      const result = transformCartesianData(rows, sources, config, {
        ...baseOptions,
        supportsContinuousColor: true,
        colorColumnType: "STRING",
      });

      expect(result.chartSeries.find((s) => s.name === "WT")?.y).toEqual([10, 30]);
      expect(result.chartSeries.find((s) => s.name === "mutant")?.y).toEqual([20]);
    },
  );

  // Plot numbers stored as text are labels, whatever their values look like.
  it("colours a text column of numbers by category", () => {
    const rows = [
      { x: 1, v: 10, plot: "1" },
      { x: 2, v: 20, plot: "160" },
    ];
    const sources = [ds("x", "x"), ds("y", "v"), ds("color", "plot")];

    const result = transformCartesianData(rows, sources, baseConfig, {
      ...baseOptions,
      supportsContinuousColor: true,
      colorColumnType: "STRING",
    });

    expect(result.chartSeries).toHaveLength(2);
  });

  it.each([undefined, null, "automatic"])(
    "keeps continuous colour for a numeric column when saved colorMode is %s",
    (colorMode) => {
      const rows = [
        { x: 1, v: 10, temp: "23.7" },
        { x: 2, v: 20, temp: "36.3" },
      ];
      const sources = [ds("x", "x"), ds("y", "v"), ds("color", "temp")];
      const config = narrowChartConfig({ config: { colorMode } });

      const result = transformCartesianData(rows, sources, config, {
        ...baseOptions,
        supportsContinuousColor: true,
        colorColumnType: "DOUBLE",
      });

      expect(result.chartSeries).toHaveLength(1);
      expect(result.chartSeries[0].marker?.color).toEqual([23.7, 36.3]);
    },
  );

  it("honours an explicit categorical colorMode for a numeric column", () => {
    const rows = [
      { x: 1, v: 10, temp: 24 },
      { x: 2, v: 20, temp: 36 },
    ];
    const sources = [ds("x", "x"), ds("y", "v"), ds("color", "temp")];

    const result = transformCartesianData(
      rows,
      sources,
      { colorMode: "categorical" },
      { ...baseOptions, supportsContinuousColor: true, colorColumnType: "DOUBLE" },
    );

    expect(result.chartSeries.map((s) => s.name)).toEqual(["24", "36"]);
  });

  it("honours an explicit continuous colorMode", () => {
    const rows = [
      { x: 1, v: 10, genotype: "WT" },
      { x: 2, v: 20, genotype: "mutant" },
    ];
    const sources = [ds("x", "x"), ds("y", "v"), ds("color", "genotype")];

    const result = transformCartesianData(
      rows,
      sources,
      { ...baseConfig, colorMode: "continuous" },
      { ...baseOptions, supportsContinuousColor: true, colorColumnType: "STRING" },
    );

    expect(result.chartSeries).toHaveLength(1);
  });
});

describe("numbered Y axes", () => {
  it("uses the primary axis for horizontal bars with saved axis assignments", () => {
    const sources: ExperimentDataSourceConfig[] = [
      ds("x", "label"),
      ds("y", "a"),
      { ...ds("y", "b"), axis: "y3" },
    ];
    const { chartSeries } = transformCartesianData(
      [{ label: "A", a: 10, b: 100 }],
      sources,
      { orientation: "h", y3AxisType: "log" },
      { ...baseOptions, defaultTraceType: "bar" },
    );
    expect(chartSeries).toMatchObject([
      { traceType: "bar", orientation: "h", axis: "primary" },
      { traceType: "bar", orientation: "h", axis: "primary", x: ["A"], y: [100] },
    ]);
    expect(sources[2].axis).toBe("y3");
  });

  it.each(["secondary", "y3"] as const)(
    "keeps horizontal bars in their facet's primary axes with a saved %s assignment",
    (axis) => {
      const { chartSeries, subplots } = transformCartesianData(
        [
          { a: 1, b: 2, panel: "A" },
          { a: 3, b: 4, panel: "B" },
        ],
        [ds("y", "a"), { ...ds("y", "b"), traceType: "bar", axis }, ds("facet", "panel")],
        { orientation: "h" },
        { ...baseOptions, defaultTraceType: "bar" },
      );
      expect(subplots?.cells.map((cell) => cell.secondaryYaxisId)).toEqual([undefined, undefined]);
      expect(chartSeries.filter(({ name }) => name === "b")).toMatchObject([
        { axis: "primary", xaxisId: "x", yaxisId: "y" },
        { axis: "primary", xaxisId: "x2", yaxisId: "y2" },
      ]);
    },
  );

  it.each(["line", "scatter", "bar", "area"] as const)(
    "routes all six axes for %s",
    (defaultTraceType) => {
      const axes = ["primary", "secondary", "y3", "y4", "y5", "y6"] as const;
      const sources = axes.map((axis, index) => ({ ...ds("y", `v${index}`), axis }));
      const { chartSeries } = transformCartesianData(
        [{ v0: 1, v1: 2, v2: 3, v3: 4, v4: 5, v5: 6 }],
        sources,
        {},
        { ...baseOptions, defaultTraceType },
      );
      expect(chartSeries.map((series) => series.axis)).toEqual(axes);
      expect(chartSeries.map((series) => series.y)).toEqual([[1], [2], [3], [4], [5], [6]]);
    },
  );

  it.each(["y3", "y4", "y5", "y6"] as const)(
    "uses axis 2 for a saved %s assignment with facets",
    (axis) => {
      const sources = [ds("y", "a"), { ...ds("y", "b"), axis }, ds("facet", "panel")];
      const { chartSeries, subplots } = transformCartesianData(
        [
          { a: 1, b: 2, panel: "A" },
          { a: 3, b: 4, panel: "B" },
        ],
        sources,
        {},
        baseOptions,
      );
      expect(subplots?.cells.map((cell) => cell.secondaryYaxisId)).toEqual(["y3", "y4"]);
      expect(
        chartSeries
          .filter((series) => series.name === "b")
          .map((series) => [series.axis, series.yaxisId]),
      ).toEqual([
        ["secondary", "y3"],
        ["secondary", "y4"],
      ]);
      expect(sources[1].axis).toBe(axis);
    },
  );
});

describe("independent timed list points", () => {
  const sources: ExperimentDataSourceConfig[] = [
    ds("x", "x"),
    ds("y", "ordinary"),
    ds("y", "second.value"),
    { ...ds("y", "burst"), timedList: true },
    { ...ds("y", "otherBurst"), timedList: true },
  ];
  const point = (series: string, time: number | null, value: number | null, x = 900) => ({
    __openjii_reading_series: series,
    __openjii_reading_time: time,
    __openjii_reading_value: value,
    x,
    ordinary: 42,
    "second.value": 84,
    group: "A",
    panel: "P",
    shade: 7,
  });
  const rows = [
    point("", null, null),
    point("burst", 1, 10),
    point("burst", 2, 20),
    point("otherBurst", 50, 5),
  ];
  it.each(["line", "scatter"] as const)(
    "keeps each %s series on its own times",
    (defaultTraceType) => {
      const result = transformCartesianData(
        rows,
        sources,
        {},
        { ...baseOptions, defaultTraceType },
      );
      expect(result.chartSeries.map((series) => ({ x: series.x, y: series.y }))).toEqual([
        { x: [900], y: [42] },
        { x: [900], y: [84] },
        { x: [1, 2], y: [10, 20] },
        { x: [50], y: [5] },
      ]);
    },
  );
  it("keeps groups and facets while separating the series", () => {
    const result = transformCartesianData(
      rows,
      [...sources, ds("color", "group"), ds("facet", "panel")],
      {},
      baseOptions,
    );
    expect(result.chartSeries.map((series) => series.x)).toEqual([[900], [900], [1, 2], [50]]);
    expect(result.subplots?.cells).toHaveLength(1);
  });
  it("aligns continuous colour with the list's own points", () => {
    const result = transformCartesianData(
      rows,
      [...sources, ds("color", "shade")],
      { colorMode: "continuous" },
      { ...baseOptions, supportsContinuousColor: true, colorColumnType: "DOUBLE" },
    );
    expect(result.chartSeries[2].x).toEqual([1, 2]);
    expect(result.chartSeries[2].marker?.color).toEqual([7, 7]);
  });
  it("uses embedded times when there is no shared X", () => {
    const result = transformCartesianData(rows, [sources[3]], {}, baseOptions);
    expect(result.useIndexForX).toBe(false);
    expect(result.chartSeries[0].x).toEqual([1, 2]);
  });
});

describe("reading time axes", () => {
  const instant = "2025-11-27T09:00:00.123Z";
  const epoch = Date.parse(instant);
  const timed: ExperimentDataSourceConfig = { ...ds("y", "trace"), timedList: true };
  const mixed = [ds("x", "time"), ds("y", "yield"), timed];
  const reading = (time: unknown, value: unknown = 4) => ({
    __openjii_reading_series: "trace",
    __openjii_reading_time: time,
    __openjii_reading_value: value,
  });
  const ordinary = (time: unknown) => ({ __openjii_reading_series: "", time, yield: 5 });

  it.each(["linear", "category", "date", "log"] as const)(
    "resolves list-only absolute times with saved %s",
    (xAxisType) => {
      const {
        chartSeries: [series],
      } = transformCartesianData(
        [reading(String(epoch)), reading(250, null), reading(Infinity)],
        [timed],
        { xAxisType },
        baseOptions,
      );
      expect(series.x).toEqual(xAxisType === "log" ? [epoch, 250, null] : [instant]);
    },
  );

  it.each([instant, "2025-11-27T18:30:00.123+09:30", "2025-11-27 09:00:00.123"])(
    "passes no numeric X to Plotly for a timestamp column with %s",
    (time) => {
      const { chartSeries } = transformCartesianData(
        [ordinary(time), ordinary(epoch), ordinary(null), reading(epoch), reading(1000, null)],
        mixed,
        {},
        baseOptions,
      );
      expect(chartSeries.map((series) => series.x)).toEqual([[instant, instant, null], [instant]]);
      expect(chartSeries[1].customdata).toEqual([instant]);
      expect(chartSeries[1].hovertemplate).toContain("%{customdata}");
    },
  );

  it.each([[250], [1000, epoch]])(
    "keeps numbers beside timestamps starting with %i",
    (...times) => {
      const { chartSeries } = transformCartesianData(
        [ordinary("2025-11-27 09:00:00.123"), ...times.map((t) => reading(t))],
        mixed,
        { xAxisType: "date" },
        baseOptions,
      );
      expect(chartSeries.map((s) => s.x)).toEqual([[epoch], times]);
      expect(chartSeries[0].customdata).toEqual([instant]);
      expect(chartSeries[1].customdata).toEqual(times.map((t) => (t === epoch ? instant : t)));
    },
  );

  it("keeps numeric timestamps on the fallback axis and gaps values outside the date range", () => {
    const { chartSeries } = transformCartesianData(
      [ordinary(instant), ordinary(epoch + 1), ordinary(Number.MAX_VALUE), reading(250)],
      mixed,
      {},
      baseOptions,
    );
    expect(chartSeries[0].x).toEqual([epoch, epoch + 1, null]);
    expect(chartSeries[0].customdata).toEqual([instant, "2025-11-27T09:00:00.124Z", null]);
    expect(chartSeries[1].x).toEqual([250]);
  });

  it("includes the point label alongside the UTC time in reading hovers", () => {
    const {
      chartSeries: [series],
    } = transformCartesianData([reading(epoch)], [timed], { text: ["Flash"] }, baseOptions);
    expect(series.customdata).toEqual([instant]);
    expect(series.text).toEqual(["Flash"]);
    expect(series.hovertemplate).toContain("%{customdata}");
    expect(series.hovertemplate).toContain("%{text}");
  });

  it("leaves a draft Y unpositioned when a previous read still contains ordinary rows and X is empty", () => {
    const { chartSeries } = transformCartesianData(
      [ordinary(instant), reading(epoch)],
      [timed, ds("y", "")],
      {},
      baseOptions,
    );
    expect(chartSeries.map((series) => series.x)).toEqual([[instant], [null]]);
  });

  it("keeps ordinary dates when the only list entries are gaps", () => {
    const { chartSeries } = transformCartesianData(
      [ordinary(instant), reading(250, null)],
      mixed,
      {},
      baseOptions,
    );
    expect(chartSeries.map((s) => s.x)).toEqual([[instant], []]);
  });

  it("uses one numeric scale across facets and colour groups even with Log saved", () => {
    const { chartSeries } = transformCartesianData(
      [
        { ...reading(epoch), facet: "a", group: "A" },
        { ...reading(250), facet: "b", group: "B" },
      ],
      [timed, ds("facet", "facet"), ds("color", "group")],
      { xAxisType: "log" },
      baseOptions,
    );
    expect(chartSeries.flatMap((s) => s.x)).toEqual([epoch, 250]);
    expect(chartSeries.flatMap((s) => s.customdata)).toEqual([instant, 250]);
  });

  it.each(["plot 1", "Site 12"])("keeps %s as a label when the column type is unknown", (label) => {
    const { chartSeries } = transformCartesianData(
      [ordinary(label), reading(epoch)],
      mixed,
      {},
      baseOptions,
    );
    expect(chartSeries.map((s) => s.x)).toEqual([[label], [epoch]]);
  });

  it.each(["bar", "area"] as const)("keeps UTC strings on a later %s override", (traceType) => {
    const { chartSeries } = transformCartesianData(
      [ordinary(instant), reading(epoch)],
      [mixed[0], mixed[1], { ...timed, traceType }],
      {},
      baseOptions,
    );
    expect(chartSeries[1].traceType).toBe(traceType);
    expect(chartSeries.map((s) => s.x)).toEqual([[instant], [instant]]);
  });

  it("keeps marker styles on the surviving reading after dropping a gap", () => {
    const { chartSeries } = transformCartesianData(
      [reading(250, null), reading(epoch)],
      [timed],
      {
        marker: {
          opacity: [0, 1],
          symbol: ["circle", "square"],
          line: { color: ["red", "green"], width: [0, 2] },
        },
      },
      baseOptions,
    );
    expect(chartSeries[0].marker).toMatchObject({
      opacity: [1],
      symbol: ["square"],
      line: { color: ["green"], width: [2] },
    });
  });

  it("keeps configured point colours and error bars aligned and leaves scalar text alone", () => {
    const {
      chartSeries: [series],
    } = transformCartesianData(
      [reading(250, null), reading(epoch)],
      [timed],
      {
        text: "Flash",
        marker: { color: ["red", "green"] },
        error_x: { array: [1, 2] },
        error_y: { array: [3, 4] },
      },
      baseOptions,
    );
    expect(series).toMatchObject({
      x: [instant],
      text: "Flash",
      marker: { color: ["green"] },
      error_x: { array: [2] },
      error_y: { array: [4] },
    });
  });

  it("drops only unplaceable gaps and aligns errors, labels, UTC hover and continuous colour", () => {
    const next = new Date(epoch + 1).toISOString();
    const { chartSeries } = transformCartesianData(
      [
        { ...ordinary(instant), shade: 1 },
        { ...reading(250, null), shade: 2, error: 10 },
        { ...reading(epoch), shade: 3, error: 20 },
        { ...reading(null, null), shade: 4, error: 30 },
        { ...reading(epoch + 1, null), shade: 5, error: 40 },
      ],
      [mixed[0], mixed[1], { ...timed, errorColumn: "error" }, ds("color", "shade")],
      { colorMode: "continuous", text: ["skip", "start", "ignore", "gap"] },
      { ...baseOptions, supportsContinuousColor: true, colorColumnType: "DOUBLE" },
    );
    expect(chartSeries.map((s) => s.x)).toEqual([[instant], [instant, next]]);
    expect(chartSeries[1]).toMatchObject({
      y: [4, null],
      text: ["start", "gap"],
      error_y: { array: [20, 40] },
      marker: { color: [3, 5] },
      customdata: [instant, next],
    });
  });

  it("keeps numeric, categorical and index X unchanged alongside epoch readings", () => {
    for (const time of [25, "plant", null]) {
      const { chartSeries } = transformCartesianData(
        [ordinary(time), reading(epoch)],
        time === null ? mixed.slice(1) : mixed,
        {},
        baseOptions,
      );
      expect(chartSeries.map((s) => s.x)).toEqual([[time ?? 0], [epoch]]);
    }
  });
});
