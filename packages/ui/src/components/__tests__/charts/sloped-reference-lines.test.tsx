import { act, render, waitFor } from "@testing-library/react";
import type { Layout, PlotlyHTMLElement } from "plotly.js";
import { describe, expect, it, vi } from "vitest";

import { CartesianChart, type CartesianSeries } from "../../charts/cartesian-chart.tsx";
import { ChartFigureRegistration } from "../../charts/figure-export-context.ts";
import type { ChartFigureSource } from "../../charts/figure-export.ts";
import {
  resolvedNumericAxes,
  withSlopedReferenceLines,
  type SlopedReferenceLine,
} from "../../charts/sloped-reference-lines.ts";
import type { PlotlyChartConfig } from "../../charts/types.ts";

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
  return Array.from(path?.matchAll(/[ML]\s*([^,\s]+),([^\sML]+)/g) ?? [], ([, x, y]) => [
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

  it("labels each sloped line in the first panel it crosses", () => {
    const layout = withSlopedReferenceLines(
      {},
      [
        { ...line, slope: 1, intercept: 0 },
        { ...line, slope: 0, intercept: 8, label: "Upper Target" },
      ],
      {
        xaxis: { type: "linear", range: [0, 3] },
        yaxis: { type: "linear", range: [7, 10] },
        xaxis2: { type: "linear", range: [0, 3] },
        yaxis2: { type: "linear", range: [0, 3] },
      },
      [
        { xaxisId: "x", yaxisId: "y" },
        { xaxisId: "x2", yaxisId: "y2" },
      ],
    );

    expect(layout.shapes).toMatchObject([
      { xref: "x domain", yref: "y domain" },
      { xref: "x2 domain", yref: "y2 domain" },
    ]);
    expect(layout.annotations).toMatchObject([
      { text: "Upper Target", xref: "x domain", yref: "y domain" },
      { text: "Target", xref: "x2 domain", yref: "y2 domain" },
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

function translationOf(element: Element | null): [number, number] {
  let x = 0;
  let y = 0;
  for (let node = element; node; node = node.parentElement) {
    const translation = node
      .getAttribute("transform")
      ?.match(/translate\(([^,\s]+)[,\s]+([^)]*)\)/);
    if (translation) {
      x += Number(translation[1]);
      y += Number(translation[2]);
    }
  }
  return [x, y];
}

async function readSvg(blob: Blob): Promise<Document> {
  const text = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsText(blob);
  });
  const svg = new DOMParser().parseFromString(text, "image/svg+xml");
  return svg;
}

function expectEquationMarkers(svg: Document) {
  const points = Array.from(svg.querySelectorAll(".scatterlayer .point")).slice(0, 2);
  const path = svg.querySelector(".shapelayer path");
  const [start, end] = pointsFromPath(path?.getAttribute("d") ?? undefined);
  if (!start || !end) throw new Error("The SVG has no visible reference line.");
  const [left, top] = translationOf(path);
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  expect(points).toHaveLength(2);
  for (const point of points) {
    const [x, y] = translationOf(point);
    const distance =
      Math.abs(dx * (y - top - start[1]) - dy * (x - left - start[0])) / Math.hypot(dx, dy);
    expect(distance).toBeLessThan(0.1);
  }
}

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

    const { Plotly } = await import("../../charts/plotly-runtime.ts");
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

  it("hides only the sloped overlay during Plotly's range gesture and restores it on relayout", async () => {
    const { container } = render(
      <CartesianChart
        data={series}
        config={{
          ...config,
          referenceLines: [{ axis: "x", value: 2, label: "Vertical" }, slopedLine],
        }}
      />,
    );

    const graph = await waitFor(() => {
      const current = container.querySelector<PlotlyHTMLElement>(".js-plotly-plot");
      expect(current?.querySelectorAll(".shapelayer .shape-group")).toHaveLength(2);
      if (!current) throw new Error("Plotly has not finished rendering.");
      return current;
    });
    const [vertical, sloped] = graph.querySelectorAll(".shapelayer .shape-group");
    const [verticalLabel, slopedLabel] = graph.querySelectorAll(".annotation");
    const updates = { "xaxis.range[0]": 1, "xaxis.range[1]": 3 };
    const plot = graph as PlotlyHTMLElement & {
      emit: (event: "plotly_relayouting", updates: Record<string, number>) => void;
    };
    plot.emit("plotly_relayouting", updates);

    expect(vertical).toBeVisible();
    expect(verticalLabel).toBeVisible();
    expect(sloped).not.toBeVisible();
    expect(slopedLabel).not.toBeVisible();

    const { Plotly } = await import("../../charts/plotly-runtime.ts");
    await act(async () => {
      await Plotly.relayout(graph, updates);
    });
    await waitFor(() => {
      const shapes = graph.querySelectorAll(".shapelayer .shape-group");
      expect(shapes[1]).toBeVisible();
      expect(graph.querySelectorAll(".annotation")[1]).toBeVisible();
    });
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

  it("draws a saved slope when Plotly resolves numeric text as a linear axis", async () => {
    const data: CartesianSeries[] = [{ traceType: "scatter", x: ["1", "2", "3"], y: [3, 5, 6] }];
    const publishAxisTypes = vi.fn();
    const { container } = render(
      <CartesianChart
        data={data}
        config={{ ...config, referenceLines: [slopedLine] }}
        onPrimaryAxisTypes={publishAxisTypes}
      />,
    );

    await waitFor(() => expect(container.querySelector(".shapelayer path")).toBeInTheDocument());
    expect(publishAxisTypes).toHaveBeenLastCalledWith({ x: "linear", y: "linear" });
  });
  it("keeps equation markers on the line in a larger SVG downloaded from the modebar", async () => {
    const data: CartesianSeries[] = [
      { traceType: "scatter", x: [1, 2, 3], y: [1, 2, 6], marker: { size: 26 } },
    ];
    const { container } = render(
      <CartesianChart
        data={data}
        config={{
          width: 430,
          height: 335,
          displayModeBar: true,
          referenceLines: [{ axis: "sloped", slope: 1, intercept: 0 }],
          toImageButtonOptions: { format: "svg", width: 1200, height: 800, scale: 1 },
        }}
      />,
    );
    const button = await waitFor(() => {
      expect(container.querySelector(".shapelayer path")).toBeInTheDocument();
      const download = container.querySelector<HTMLButtonElement>(
        '.modebar-btn[data-title="Download plot"]',
      );
      if (!download) throw new Error("The SVG download button has not rendered.");
      return download;
    });

    const objectUrl = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
    const revokeUrl = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
    const capture = vi.fn((_blob: Blob) => "blob:svg");
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: capture });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: () => undefined });
    try {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      const blob = await waitFor(() => {
        const saved = capture.mock.calls[0]?.[0];
        if (!saved) throw new Error("The SVG has not been downloaded.");
        return saved;
      });
      const svg = await readSvg(blob);
      expect(svg.documentElement.getAttribute("width")).toBe("1200");
      expectEquationMarkers(svg);
    } finally {
      click.mockRestore();
      if (objectUrl) Object.defineProperty(URL, "createObjectURL", objectUrl);
      else Reflect.deleteProperty(URL, "createObjectURL");
      if (revokeUrl) Object.defineProperty(URL, "revokeObjectURL", revokeUrl);
      else Reflect.deleteProperty(URL, "revokeObjectURL");
    }
  });

  it("reprojects a sloped line onto the zoomed ranges in a registered figure export", async () => {
    const register = vi.fn((_source: ChartFigureSource) => () => undefined);
    const data: CartesianSeries[] = [
      { traceType: "scatter", x: [1, 2, 3], y: [1, 2, 6], marker: { size: 26 } },
    ];
    const { container } = render(
      <ChartFigureRegistration.Provider value={register}>
        <CartesianChart
          data={data}
          config={{
            ...config,
            referenceLines: [{ axis: "sloped", slope: 1, intercept: 0, label: "1:1" }],
          }}
        />
      </ChartFigureRegistration.Provider>,
    );
    const graph = await waitFor(() => {
      const current = container.querySelector<PlotlyHTMLElement>(".js-plotly-plot");
      if (!current?.querySelector(".shapelayer path"))
        throw new Error("The reference line has not rendered.");
      return current;
    });
    const initialShapes = graph.layout.shapes;
    const initialAnnotations = graph.layout.annotations;
    const { Plotly } = await import("../../charts/plotly-runtime.ts");
    const zoom: Partial<Layout> & {
      "xaxis.range": [number, number];
      "yaxis.range": [number, number];
    } = {
      "xaxis.range": [0, 4],
      "yaxis.range": [0, 9],
    };
    await act(async () => {
      await Plotly.relayout(graph, zoom);
    });
    expect(resolvedNumericAxes(graph).yaxis?.range).toEqual([0, 9]);

    // Simulate exporting between Plotly applying the zoom and React redrawing the overlay.
    graph.layout.shapes = initialShapes;
    graph.layout.annotations = initialAnnotations;
    const source = register.mock.calls.at(-1)?.[0];
    if (!source) throw new Error("The chart figure was not registered.");
    const svg = await readSvg(await source.render({ format: "svg" }));

    expectEquationMarkers(svg);
    expect(svg.querySelectorAll(".shapelayer path")).toHaveLength(1);
    expect(
      Array.from(svg.querySelectorAll(".annotation-text"), (label) => label.textContent),
    ).toEqual(["1:1"]);
    expect(graph.layout.shapes).toBe(initialShapes);
  });
});
