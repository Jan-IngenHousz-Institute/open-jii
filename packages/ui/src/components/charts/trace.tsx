"use client";

import { useMemo } from "react";

import { PlotlyChart } from "./plotly-chart.tsx";
import type { PlotlyChartProps } from "./plotly-chart.tsx";
import type { PlotlyChartConfig } from "./types.ts";
import { useChartThemeRefresh } from "./use-chart-theme-refresh.ts";
import { useChartSizing } from "./use-is-compact.ts";
import { createBaseLayout, createPlotlyConfig } from "./utils.ts";

export interface TraceCurve {
  x: (number | string | null)[];
  y: (number | null)[];
  rowIndex: number;
  utcTimes?: (string | undefined)[];
}

interface TracePlotProps {
  curves: TraceCurve[];
  measurementLabel: string;
  hasMixedTimes: boolean;
  color: string;
  config: PlotlyChartConfig;
}

export function TracePlot({
  curves,
  measurementLabel,
  hasMixedTimes,
  color,
  config,
}: TracePlotProps) {
  const [ref, sizing] = useChartSizing<HTMLDivElement>();
  const themeVersion = useChartThemeRefresh();
  const data = useMemo(
    () => buildTracePlotData(curves, measurementLabel, hasMixedTimes, color),
    [curves, measurementLabel, hasMixedTimes, color],
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Theme colors are read by createBaseLayout.
  const layout = useMemo(() => createBaseLayout(config, sizing), [config, sizing, themeVersion]);
  const plotlyConfig = useMemo(() => createPlotlyConfig(config, sizing), [config, sizing]);
  return (
    <div ref={ref} className="min-h-0 flex-1">
      <PlotlyChart data={data} layout={layout} config={plotlyConfig} />
    </div>
  );
}

interface Geometry {
  x: TraceCurve["x"];
  y: TraceCurve["y"];
  customdata: (number | null)[];
  text?: string[];
}

function append(
  geometry: Geometry,
  x: Geometry["x"][number],
  y: Geometry["y"][number],
  measurement: number | null,
  utcTime?: string,
) {
  geometry.x.push(x);
  geometry.y.push(y);
  geometry.customdata.push(measurement);
  geometry.text?.push(utcTime ?? String(x ?? ""));
}

function buildTracePlotData(
  curves: TraceCurve[],
  measurementLabel: string,
  hasMixedTimes: boolean,
  color: string,
): PlotlyChartProps["data"] {
  const lines: Geometry = { x: [], y: [], customdata: [], text: hasMixedTimes ? [] : undefined };
  const markers: Geometry = { x: [], y: [], customdata: [], text: hasMixedTimes ? [] : undefined };
  for (const { x, y, rowIndex, utcTimes } of curves) {
    let previousLineSample: number | undefined;
    for (let index = 0; index < y.length; index++) {
      const value = y[index];
      if (value == null) continue;
      const time = x[index] ?? null;
      if (y[index - 1] == null && y[index + 1] == null) {
        append(markers, time, value, rowIndex + 1, utcTimes?.[index]);
        continue;
      }
      if (lines.x.length > 0 && previousLineSample !== index - 1) {
        append(lines, null, null, null);
      }
      append(lines, time, value, rowIndex + 1, utcTimes?.[index]);
      previousLineSample = index;
    }
  }

  const xLabel = hasMixedTimes ? "%{text}" : "%{x}";
  const style = {
    type: "scattergl",
    opacity: 0.3,
    showlegend: false,
    connectgaps: false,
    hovertemplate: `(${xLabel}, %{y})<extra>${measurementLabel}</extra>`,
  } as const;
  const data: PlotlyChartProps["data"] = [];
  if (lines.x.length > 0) {
    data.push({ ...style, ...lines, mode: "lines", line: { color, width: 1.5 } });
  }
  if (markers.x.length > 0) {
    data.push({ ...style, ...markers, mode: "markers", marker: { color, size: 5 } });
  }
  return data;
}
