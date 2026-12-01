import type { PlotlyChartProps } from "@repo/ui/components/charts/plotly-chart";

import { getCategoryColor } from "../../colors/palettes";
import type { TraceCurve } from "./transform";

const TRACE_COLOR = getCategoryColor(0);

interface Geometry {
  x: TraceCurve["x"];
  y: TraceCurve["y"];
  customdata: (number | null)[];
}

function append(
  geometry: Geometry,
  x: Geometry["x"][number],
  y: Geometry["y"][number],
  measurement: number | null,
) {
  geometry.x.push(x);
  geometry.y.push(y);
  geometry.customdata.push(measurement);
}

export function buildTracePlotData(
  curves: TraceCurve[],
  measurementLabel: string,
): PlotlyChartProps["data"] {
  const lines: Geometry = { x: [], y: [], customdata: [] };
  const markers: Geometry = { x: [], y: [], customdata: [] };
  for (const { x, y, rowIndex } of curves) {
    let previousLineSample: number | undefined;
    for (let index = 0; index < y.length; index++) {
      const value = y[index];
      if (value === null) continue;
      if (y[index - 1] == null && y[index + 1] == null) {
        append(markers, x[index], value, rowIndex + 1);
        continue;
      }
      if (lines.x.length > 0 && previousLineSample !== index - 1) {
        append(lines, null, null, null);
      }
      append(lines, x[index], value, rowIndex + 1);
      previousLineSample = index;
    }
  }

  const style = {
    type: "scattergl",
    opacity: 0.3,
    showlegend: false,
    connectgaps: false,
    hovertemplate: `(%{x}, %{y})<extra>${measurementLabel}</extra>`,
  } as const;
  const data: PlotlyChartProps["data"] = [];
  if (lines.x.length > 0) {
    data.push({ ...style, ...lines, mode: "lines", line: { color: TRACE_COLOR, width: 1.5 } });
  }
  if (markers.x.length > 0) {
    data.push({ ...style, ...markers, mode: "markers", marker: { color: TRACE_COLOR, size: 5 } });
  }
  return data;
}
