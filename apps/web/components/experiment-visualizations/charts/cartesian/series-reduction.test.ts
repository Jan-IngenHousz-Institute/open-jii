import { describe, expect, it } from "vitest";

import type { CartesianSeries } from "@repo/ui/components/charts/cartesian-chart";

import {
  axisPosition,
  MARKER_POINT_LIMIT,
  rangeEdgePosition,
  REDUCTION_BUCKETS,
  reduceSeries,
  sitsOnOneSpot,
} from "./series-reduction";

const LENGTH = 4 * REDUCTION_BUCKETS * 3;

function lineSeries(overrides: Partial<CartesianSeries> = {}): CartesianSeries {
  const x = Array.from({ length: LENGTH }, (_, i) => i);
  return {
    traceType: "line",
    x,
    y: x.map((i) => (i === 7_777 ? 500 : Math.sin(i / 40))),
    error_y: { type: "data", array: x.map((i) => i / 10), visible: true },
    ...overrides,
  };
}

function positionsOf(series: CartesianSeries[]) {
  return series.map((one) => one.x.map(axisPosition));
}

describe("reduceSeries", () => {
  it("thins a long line to the visible range and keeps its error bars on the right points", () => {
    const series = [lineSeries()];

    const { series: reduced, isReduced } = reduceSeries(
      series,
      positionsOf(series),
      () => undefined,
    );

    const [line] = reduced;
    expect(isReduced).toBe(true);
    expect(line.x.length).toBeLessThanOrEqual(4 * REDUCTION_BUCKETS + 2);
    expect(line.y).toContain(500);
    line.x.forEach((x, i) => expect(line.error_y?.array?.[i]).toBe(Number(x) / 10));
  });

  it("keeps every marker setting on its original point when zooming a thinned line", () => {
    const x = Array.from({ length: 10_000 }, (_, i) => i);
    const markers = (points: number[]) => ({
      color: points.map((i) => i / 10),
      opacity: points.map((i) => (i < 5_000 ? 0 : 1)),
      size: points.map((i) => i % 10),
      symbol: points.map((i) => (i % 3 ? "circle" : "star")),
      line: {
        color: points.map((i) => (i % 7 ? "red" : "blue")),
        width: points.map((i) => i % 4),
      },
    });
    const series = [lineSeries({ x, y: x, mode: "lines+markers", marker: markers(x) })];
    const [line] = reduceSeries(series, [x], () => [7_000, 7_100]).series;
    expect(line.mode).toBe("lines+markers");
    expect(line.x).toHaveLength(103);
    expect(line.marker?.opacity).toHaveLength(103);
    expect(line.marker).toEqual(markers(x.slice(6999, 7102)));
  });

  it("leaves scalar marker settings and arrays of another length alone", () => {
    const marker = { opacity: 0.6, symbol: ["circle", "star"], color: "red", size: [4, 5] };
    const series = [lineSeries({ marker })];
    const [line] = reduceSeries(series, positionsOf(series), () => [10, 20]).series;
    expect(line.marker).toEqual(marker);
  });

  it("follows the axis's zoom", () => {
    const series = [lineSeries()];

    const { series: reduced } = reduceSeries(series, positionsOf(series), () => [1_000, 1_100]);

    expect(reduced[0].x[0]).toBe(999);
    expect(reduced[0].x[reduced[0].x.length - 1]).toBe(1_101);
  });

  it("leaves short lines, stacked areas, scatter and bars whole", () => {
    const series = [
      lineSeries({ x: [1, 2, 3], y: [1, 2, 3], error_y: undefined }),
      lineSeries({ traceType: "area", stackgroup: "stack-primary" }),
      lineSeries({ traceType: "scatter" }),
      lineSeries({ traceType: "bar" }),
    ];

    const { series: reduced, isReduced } = reduceSeries(
      series,
      positionsOf(series),
      () => undefined,
    );

    expect(isReduced).toBe(false);
    expect(reduced).toEqual(series);
  });

  it("shares one bucket budget across a chart's lines, so ten lines draw no more than one", () => {
    const series = Array.from({ length: 10 }, () =>
      lineSeries({
        x: Array.from({ length: 5_900 }, (_, i) => i),
        y: Array.from({ length: 5_900 }, (_, i) => Math.sin(i)),
        error_y: undefined,
      }),
    );

    const { series: reduced, isReduced } = reduceSeries(
      series,
      positionsOf(series),
      () => undefined,
    );

    expect(isReduced).toBe(true);
    const drawn = reduced.reduce((sum, one) => sum + one.x.length, 0);
    expect(drawn).toBeLessThanOrEqual(10 * (4 * 200 + 2));
  });

  it("drops the markers once the lines show more points than markers can mark, and says so", () => {
    const x = Array.from({ length: MARKER_POINT_LIMIT + 500 }, (_, i) => i);
    const series = [lineSeries({ x, y: x, mode: "lines+markers", error_y: undefined })];

    const { series: reduced, isReduced } = reduceSeries(
      series,
      positionsOf(series),
      () => undefined,
    );

    expect(reduced[0].mode).toBe("lines");
    expect(reduced[0].x).toHaveLength(x.length);
    expect(isReduced).toBe(true);
  });

  it("keeps the markers once a zoom narrows the view to few enough points", () => {
    const x = Array.from({ length: MARKER_POINT_LIMIT + 500 }, (_, i) => i);
    const series = [lineSeries({ x, y: x, mode: "lines+markers", error_y: undefined })];

    const { series: reduced, isReduced } = reduceSeries(series, positionsOf(series), () => [
      100, 600,
    ]);

    expect(reduced[0].mode).toBe("lines+markers");
    expect(isReduced).toBe(false);
  });

  it("keeps the marker of a one-point line beside lines too long to mark, and reports no reduction", () => {
    const x = Array.from({ length: MARKER_POINT_LIMIT + 1 }, (_, i) => i);
    const series = [
      lineSeries({ x: [3], y: [5], mode: "lines+markers", error_y: undefined }),
      lineSeries({ x, y: x, mode: "lines", error_y: undefined }),
    ];

    const { series: reduced, isReduced } = reduceSeries(
      series,
      positionsOf(series),
      () => undefined,
    );

    expect(reduced[0].mode).toBe("lines+markers");
    expect(reduced[0].y).toEqual([5]);
    expect(isReduced).toBe(false);
  });

  it("keeps the markers of a line whose points share one spot beside lines too long to mark", () => {
    const x = Array.from({ length: MARKER_POINT_LIMIT + 1 }, (_, i) => i);
    const series = [
      lineSeries({ x: [3, 3], y: [5, 5], mode: "lines+markers", error_y: undefined }),
      lineSeries({ x, y: x, mode: "lines", error_y: undefined }),
    ];

    const { series: reduced, isReduced } = reduceSeries(
      series,
      positionsOf(series),
      () => undefined,
    );

    expect(reduced[0].mode).toBe("lines+markers");
    expect(isReduced).toBe(false);
  });

  it("reports no reduction for an empty line styled with markers beside lines too long to mark", () => {
    const x = Array.from({ length: MARKER_POINT_LIMIT + 1 }, (_, i) => i);
    const series = [
      lineSeries({ x: [], y: [], mode: "lines+markers", error_y: undefined }),
      lineSeries({ x, y: x, mode: "lines", error_y: undefined }),
    ];

    const { isReduced } = reduceSeries(series, positionsOf(series), () => undefined);

    expect(isReduced).toBe(false);
  });

  it("leaves a scatter's markers alone however many there are", () => {
    const x = Array.from({ length: MARKER_POINT_LIMIT * 3 }, (_, i) => i);
    const series = [
      lineSeries({ traceType: "scatter", x, y: x, mode: "markers", error_y: undefined }),
    ];

    const { series: reduced } = reduceSeries(series, positionsOf(series), () => undefined);

    expect(reduced[0].mode).toBe("markers");
  });

  it("orders ISO timestamps by their time", () => {
    expect(axisPosition("2026-09-25T12:00:00.000Z")).toBe(Date.UTC(2026, 8, 25, 12));
    expect(axisPosition("site-a")).toBeNaN();
  });

  it("reads a numeric string, as the API sends every cell, as a number rather than a date", () => {
    expect(axisPosition("12.5")).toBe(12.5);
    expect(axisPosition("-3")).toBe(-3);
  });
});

describe("sitsOnOneSpot", () => {
  it.each([
    { x: [3], y: [5], expected: true },
    { x: [3, 3], y: [5, 5], expected: true },
    { x: [3, 3, 3], y: [5, null, 5], expected: true },
    { x: [3, null, 3], y: [5, 5, 5], expected: true },
    { x: [3, 3], y: [5, Number.NaN], expected: true },
    { x: [3, 3], y: [5, 6], expected: false },
    { x: [3, 4], y: [5, 5], expected: false },
    { x: [3], y: [null], expected: false },
    { x: [], y: [], expected: false },
  ])("is $expected for x $x and y $y", ({ x, y, expected }) => {
    expect(sitsOnOneSpot(x, y)).toBe(expected);
  });
});

it("reads zone-less timestamps in the UTC frame of Plotly ranges", () => {
  expect(axisPosition("2025-11-27 09:00:00.123")).toBe(Date.UTC(2025, 10, 27, 9, 0, 0, 123));
});

it("keeps a parseable one-digit hour on the axis and at the range edge", () => {
  const value = "2025-11-27 9:00:00";
  expect(rangeEdgePosition(value)).toBe(1764234000000);
  expect(axisPosition(value)).toBe(1764234000000);
});
