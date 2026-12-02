import type { Annotations, Layout, LayoutAxis, PlotlyHTMLElement, Shape } from "plotly.js";

import type { CartesianAxisTypes, ReferenceLineSpec } from "./types.ts";
import { referenceLineColor } from "./utils.ts";

export type SlopedReferenceLine = Extract<ReferenceLineSpec, { axis: "sloped" }>;

interface NumericAxis {
  type: "linear" | "log";
  range: [number, number];
}

type AxisKey = `${"x" | "y"}axis${number | ""}`;
type NumericAxes = Partial<Record<AxisKey, NumericAxis>>;
type AxisLayout = Partial<Record<AxisKey, Partial<LayoutAxis>>>;
type Panel = { xaxisId: string; yaxisId: string };
type Point = { x: number; y: number };

const SINGLE_PANEL: readonly Panel[] = [{ xaxisId: "x", yaxisId: "y" }];
const LOG_STEPS = 64;
const SLOPED_LINE_NAME = "openJII sloped reference line";

function resolvedLayout(graph: Readonly<PlotlyHTMLElement>): AxisLayout {
  // Plotly's input layout can omit ranges or contain a previous autorange.
  const { _fullLayout = {} } = graph as PlotlyHTMLElement & {
    _fullLayout?: AxisLayout;
  };
  return _fullLayout;
}

export function resolvedPrimaryAxisTypes(
  graph: Readonly<PlotlyHTMLElement>,
): CartesianAxisTypes | undefined {
  const { xaxis, yaxis } = resolvedLayout(graph);
  if (!xaxis?.type || !yaxis?.type || xaxis.type === "-" || yaxis.type === "-") return undefined;
  return { x: xaxis.type, y: yaxis.type };
}

export function resolvedNumericAxes(graph: Readonly<PlotlyHTMLElement>): NumericAxes {
  const axes: NumericAxes = {};
  for (const [key, axis] of Object.entries(resolvedLayout(graph))) {
    if (!isAxisKey(key) || (axis?.type !== "linear" && axis?.type !== "log")) continue;
    const [start, end] = axis.range ?? [];
    if (
      typeof start === "number" &&
      typeof end === "number" &&
      Number.isFinite(start) &&
      Number.isFinite(end) &&
      start !== end
    ) {
      axes[key] = { type: axis.type, range: [start, end] };
    }
  }
  return axes;
}

export function setSlopedReferenceLinesVisible(graph: PlotlyHTMLElement, visible: boolean): void {
  // Plotly draws these as SVG groups keyed by their index in the input layout.
  const overlays = [
    { items: graph.layout?.shapes, selector: ".shape-group" },
    { items: graph.layout?.annotations, selector: ".annotation" },
  ];
  for (const { items, selector } of overlays) {
    items?.forEach((item, index) => {
      if (!("name" in item) || item.name !== SLOPED_LINE_NAME) return;
      for (const element of graph.querySelectorAll<SVGElement>(
        `${selector}[data-index="${index}"]`,
      )) {
        if (visible) element.style.removeProperty("visibility");
        else element.style.visibility = "hidden";
      }
    });
  }
}

export function withSlopedReferenceLines(
  layout: Partial<Layout>,
  lines: readonly SlopedReferenceLine[],
  axes: NumericAxes,
  panels: readonly Panel[] = SINGLE_PANEL,
): Partial<Layout> {
  const shapes: Partial<Shape>[] = [];
  const annotations: (Partial<Annotations> & { name: string })[] = [];
  const layoutAxes: AxisLayout = layout;
  const labeledLines = new Set<number>();

  for (const { xaxisId, yaxisId } of panels) {
    const xKey = axisKey(xaxisId);
    const yKey = axisKey(yaxisId);
    const xAxis = axes[xKey];
    const yAxis = axes[yKey];
    if (
      !xAxis ||
      !yAxis ||
      !axisTypeMatches(layoutAxes[xKey], xAxis) ||
      !axisTypeMatches(layoutAxes[yKey], yAxis)
    )
      continue;

    // Domain coordinates keep the shape and its label out of Plotly's autorange.
    const xref = `${xaxisId} domain` as Shape["xref"];
    const yref = `${yaxisId} domain` as Shape["yref"];
    for (const [lineIndex, line] of lines.entries()) {
      const points = visibleSegment(line, xAxis, yAxis);
      if (points.length < 2) continue;

      const color = line.color ?? referenceLineColor();
      const path = points.map(({ x, y }, i) => `${i === 0 ? "M" : "L"} ${x},${y}`).join(" ");
      shapes.push({
        name: SLOPED_LINE_NAME,
        type: "path",
        path,
        xref,
        yref,
        layer: "below",
        line: { color, dash: line.dash ?? "dash", width: line.width ?? 1.5 },
      });

      if (line.label && !labeledLines.has(lineIndex)) {
        const point = xAxis.range[0] < xAxis.range[1] ? points.at(-1) : points[0];
        if (!point) continue;
        labeledLines.add(lineIndex);
        const nearTop = point.y > 0.9;
        annotations.push({
          name: SLOPED_LINE_NAME,
          text: line.label,
          xref,
          yref,
          x: point.x,
          y: point.y,
          xanchor: "right",
          yanchor: nearTop ? "top" : "bottom",
          xshift: -4,
          yshift: nearTop ? -4 : 4,
          showarrow: false,
          font: { size: 10, color },
        });
      }
    }
  }

  if (shapes.length === 0) return layout;
  return {
    ...layout,
    shapes: [...(layout.shapes ?? []), ...shapes],
    ...(annotations.length > 0 && {
      annotations: [...(layout.annotations ?? []), ...annotations],
    }),
  };
}

export function prepareSlopedReferenceLinesForExport(
  layout: Partial<Layout>,
  graph: PlotlyHTMLElement,
  lines: readonly SlopedReferenceLine[],
  panels: readonly Panel[] = SINGLE_PANEL,
): Partial<Layout> {
  const isSlopedOverlay = (item: object) => "name" in item && item.name === SLOPED_LINE_NAME;
  const shapes = layout.shapes?.filter((shape) => !isSlopedOverlay(shape));
  const annotations = layout.annotations?.filter((annotation) => !isSlopedOverlay(annotation));
  const base =
    shapes?.length === layout.shapes?.length && annotations?.length === layout.annotations?.length
      ? layout
      : { ...layout, shapes, annotations };

  // Plotly can finish a zoom before React redraws the overlay. Project against
  // the ranges we will put in the snapshot, which also survive export reflow.
  const axes = resolvedNumericAxes(graph);
  const result = withSlopedReferenceLines(base, lines, axes, panels);
  if (result === base) return base;
  const layoutAxes: AxisLayout = result;
  for (const { xaxisId, yaxisId } of panels) {
    for (const key of [axisKey(xaxisId), axisKey(yaxisId)]) {
      const axis = axes[key];
      if (axis) {
        layoutAxes[key] = {
          ...layoutAxes[key],
          type: axis.type,
          autorange: false,
          range: axis.range,
        };
      }
    }
  }
  return result;
}

function axisTypeMatches(axis: Partial<LayoutAxis> | undefined, resolved: NumericAxis): boolean {
  return axis?.type === undefined || axis.type === "-" || axis.type === resolved.type;
}

function isAxisKey(key: string): key is AxisKey {
  return /^[xy]axis\d*$/.test(key);
}

function axisKey(id: string): AxisKey {
  return `${id[0]}axis${id.slice(1)}` as AxisKey;
}

function visibleSegment(
  { slope, intercept }: SlopedReferenceLine,
  xAxis: NumericAxis,
  yAxis: NumericAxis,
): Point[] {
  if (!Number.isFinite(slope) || !Number.isFinite(intercept)) return [];

  const xStart = fromAxis(xAxis, xAxis.range[0]);
  const xEnd = fromAxis(xAxis, xAxis.range[1]);
  const yStart = fromAxis(yAxis, yAxis.range[0]);
  const yEnd = fromAxis(yAxis, yAxis.range[1]);
  const xMin = Math.min(xStart, xEnd);
  const xMax = Math.max(xStart, xEnd);
  const yMin = Math.min(yStart, yEnd);
  const yMax = Math.max(yStart, yEnd);
  const yAt = (x: number) => slope * x + intercept;
  const xAt = (y: number) => (y - intercept) / slope;

  const start = { x: xMin, y: yAt(xMin) };
  const end = { x: xMax, y: yAt(xMax) };
  if ((start.y < yMin && end.y < yMin) || (start.y > yMax && end.y > yMax)) return [];

  // Clip first so samples on log axes stay in their strictly positive view.
  for (const point of [start, end]) {
    if (point.y < yMin || point.y > yMax) {
      point.y = Math.min(yMax, Math.max(yMin, point.y));
      point.x = xAt(point.y);
    }
  }
  if (!(start.x < end.x)) return [];

  const samples = [start, end];
  if (xAxis.type === "log") {
    samples.push(...logSamples(start.x, end.x).map((x) => ({ x, y: yAt(x) })));
  }
  if (yAxis.type === "log" && start.y !== end.y) {
    samples.push(...logSamples(start.y, end.y).map((y) => ({ x: xAt(y), y })));
  }

  return samples
    .sort((a, b) => a.x - b.x || Math.sign(slope) * (a.y - b.y))
    .map(({ x, y }) => ({ x: domainPosition(xAxis, x), y: domainPosition(yAxis, y) }))
    .filter(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))
    .map(({ x, y }) => ({ x: clampFraction(x), y: clampFraction(y) }));
}

function logSamples(start: number, end: number): number[] {
  const first = Math.log10(start);
  const span = Math.log10(end) - first;
  return Array.from(
    { length: LOG_STEPS - 1 },
    (_, index) => 10 ** (first + (span * (index + 1)) / LOG_STEPS),
  );
}

function fromAxis(axis: NumericAxis, value: number): number {
  return axis.type === "log" ? 10 ** value : value;
}

function domainPosition(axis: NumericAxis, value: number): number {
  const [start, end] = axis.range;
  const position = axis.type === "log" ? Math.log10(value) : value;
  return (position - start) / (end - start);
}

function clampFraction(value: number): number {
  return Math.min(1, Math.max(0, value));
}
