import { act, render, waitFor } from "@testing-library/react";
import type { Layout, PlotlyHTMLElement } from "plotly.js";
import { describe, expect, it } from "vitest";

import { CartesianChart, type CartesianSeries } from "../../charts/cartesian-chart";
import {
  resolvedNumericAxes,
  withSlopedReferenceLines,
  type SlopedReferenceLine,
} from "../../charts/sloped-reference-lines";
import type { PlotlyChartConfig } from "../../charts/types";

const line: SlopedReferenceLine = {
  axis: "sloped",
  slope: 3,
  intercept: -3,
  label: "Target",
  color: "#125789",
  dash: "dot",
  width: 3,
};

function pointsFromPath(path: string | undefined): [number, number][] {
  return Array.from(path?.matchAll(/[ML] ([^,]+),([^\s]+)/g) ?? [], ([, x, y]) => [
    Number(x),
    Number(y),
  ]);
}

describe("sloped reference line geometry", () => {
  it("uses each panel's visible data rectangle and labels the first panel", () => {
    const layout = withSlopedReferenceLines(
      { annotations: [{ text: "Existing" }] },
      [line],
      {
        xaxis: { type: "linear", range: [0, 4] },
        yaxis: { type: "linear", range: [0, 10] },
        xaxis2: { type: "linear", range: [6, 2] },
        yaxis2: { type: "linear", range: [0, 12] },
      },
      [
        { xaxisId: "x", yaxisId: "y" },
        { xaxisId: "x2", yaxisId: "y2" },
      ],
    );

    expect(layout.shapes).toMatchObject([
      {
        xref: "x domain",
        yref: "y domain",
        layer: "below",
        line: { color: line.color, dash: "dot", width: 3 },
      },
      { xref: "x2 domain", yref: "y2 domain" },
    ]);
    expect(pointsFromPath(layout.shapes?.[0]?.path)).toEqual([
      [0.25, 0],
      [1, 0.9],
    ]);
    expect(pointsFromPath(layout.shapes?.[1]?.path)).toEqual([
      [1, 0.25],
      [0.25, 1],
    ]);
    expect(layout.annotations).toMatchObject([
      { text: "Existing" },
      { text: "Target", x: 1, y: 0.9 },
    ]);
  });

  it.each([
    ["linear", [-1, 10], "log", [-2, 1]],
    ["log", [-2, 1], "linear", [-2, 7]],
    ["log", [-2, 1], "log", [-2, 1]],
  ] as const)("follows the equation for %s X %j and %s Y %j", (xType, xRange, yType, yRange) => {
    const layout = withSlopedReferenceLines({}, [{ ...line, slope: -1, intercept: 3 }], {
      xaxis: { type: xType, range: [...xRange] },
      yaxis: { type: yType, range: [...yRange] },
    });

    const points = pointsFromPath(layout.shapes?.[0]?.path);
    expect(points.length).toBeGreaterThan(2);
    for (const [x, y] of points) {
      const axisX = xRange[0] + x * (xRange[1] - xRange[0]);
      const axisY = yRange[0] + y * (yRange[1] - yRange[0]);
      const dataX = xType === "log" ? 10 ** axisX : axisX;
      const dataY = yType === "log" ? 10 ** axisY : axisY;
      expect(dataY).toBeCloseTo(3 - dataX, 10);
    }
  });

  it("omits incomplete, out-of-range and nonpositive log lines", () => {
    const layout = withSlopedReferenceLines(
      {},
      [
        { ...line, intercept: Number.NaN },
        { ...line, slope: 0, intercept: -1 },
        { ...line, slope: 0, intercept: 101 },
      ],
      {
        xaxis: { type: "linear", range: [0, 4] },
        yaxis: { type: "log", range: [-1, 2] },
      },
    );

    expect(layout.shapes).toBeUndefined();
    expect(layout.annotations).toBeUndefined();
  });
});

describe("sloped reference lines in Plotly", () => {
  const series: CartesianSeries[] = [{ traceType: "scatter", x: [1, 2, 3], y: [3, 5, 6] }];
  const config: PlotlyChartConfig = { width: 600, height: 400 };
  const slopedLine = { ...line, slope: 4, intercept: -4 };

  it("keeps Plotly's autorange and redraws with the current view after zoom and reset", async () => {
    const { container, rerender } = render(
      <CartesianChart data={series} config={config} uirevision="chart" />,
    );
    const dataAxes = await waitFor(() => {
      const plot = container.querySelector<PlotlyHTMLElement>(".js-plotly-plot");
      if (!plot || !resolvedNumericAxes(plot).yaxis)
        throw new Error("Plotly has not finished rendering.");
      return resolvedNumericAxes(plot);
    });

    rerender(
      <CartesianChart
        data={series}
        config={{ ...config, referenceLines: [slopedLine] }}
        uirevision="chart"
      />,
    );
    const graph = await waitFor(() => {
      const current = container.querySelector<PlotlyHTMLElement>(".js-plotly-plot");
      if (!current?.querySelector(".shapelayer path"))
        throw new Error("The reference line has not rendered.");
      return current;
    });
    const originalPath = graph.layout.shapes[0]?.path;
    expect(resolvedNumericAxes(graph)).toEqual(dataAxes);
    expect(graph.layout.annotations[0]?.text).toBe("Target");

    const { Plotly } = await import("../../charts/plotly-runtime");
    const zoom: Partial<Layout> & { "xaxis.range": [number, number] } = { "xaxis.range": [1, 2] };
    const reset: Partial<Layout> & { "xaxis.autorange": true } = { "xaxis.autorange": true };
    await act(async () => {
      await Plotly.relayout(graph, zoom);
    });
    await waitFor(() => expect(graph.layout.shapes[0]?.path).not.toBe(originalPath));
    expect(resolvedNumericAxes(graph).xaxis?.range).toEqual([1, 2]);

    await act(async () => {
      await Plotly.relayout(graph, reset);
    });
    await waitFor(() => expect(graph.layout.shapes[0]?.path).toBe(originalPath));
    expect(resolvedNumericAxes(graph)).toEqual(dataAxes);
  });

  it.each([
    ["date", ["2026-01-01", "2026-01-02", "2026-01-03"]],
    ["category", ["a", "b", "c"]],
  ])("hides a saved slope when Plotly resolves a %s axis", async (_axisType, x) => {
    const data: CartesianSeries[] = [{ traceType: "scatter", x, y: [3, 5, 6] }];
    const { container } = render(
      <CartesianChart data={data} config={{ ...config, referenceLines: [slopedLine] }} />,
    );

    await waitFor(() =>
      expect(container.querySelector(".scatterlayer .point")).toBeInTheDocument(),
    );
    expect(container.querySelector(".shapelayer path")).not.toBeInTheDocument();
    expect(container).not.toHaveTextContent("Target");
  });
});
