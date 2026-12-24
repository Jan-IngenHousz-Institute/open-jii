import { rowKeyForSource } from "@repo/api/domains/experiment/visualizations/chart-data-request";
import type { ExperimentDataSourceConfig } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import type { HeatmapSeriesData } from "@repo/ui/components/charts/heatmap";

import type { ChartFormConfig } from "../../chart-config";
import { resolveColorscale, sampleColorscale, steppedColorscale } from "../../colors/colorscales";
import { CATEGORY_PALETTE } from "../../colors/palettes";
import { dataSourcesByRole } from "../../data/data-sources";
import { prepareMatrixPivot } from "../../data/pivot-to-matrix";
import type { HeatmapColorMode, HeatmapValueRange } from "./options";
import { getHeatmapColorMode, orderedHeatmapThresholds } from "./options";

/**
 * Reasons the heatmap renders empty with a specific user-facing message
 * instead of the generic "no data" empty-state. The renderer maps each
 * to a translated explanation telling the user what's wrong with their
 * column picks.
 */
export type HeatmapDegenerateReason =
  | "sameColumnAxes"
  | "singleAxisValue"
  | "flatZ"
  | "sparseGrid"
  | "presenceCellLimit"
  | "discreteAxisLimit";

export interface HeatmapTransformResult {
  series: HeatmapSeriesData[];
  degenerateReason: HeatmapDegenerateReason | null;
  valueRange?: HeatmapValueRange;
}

interface HeatmapColorbarLabels {
  dataPresent: string;
  value: string;
  formatCutPoint: (cut: number) => string;
}

const DEFAULT_COLORBAR_LABELS: HeatmapColorbarLabels = {
  dataPresent: "Data present",
  value: "Value",
  formatCutPoint: String,
};

// Presence keeps a dense matrix for the colors and another for the original values.
const MAX_PRESENCE_CELLS = 1_000_000;
// Plotly's zero-gap fast path can use one canvas pixel per axis value.
const MAX_DISCRETE_AXIS_VALUES = 8_192;

/** Reshape rows into a Plotly heatmap or return the reason the grid cannot be drawn. */
export function transformHeatmapData(
  rows: Record<string, unknown>[],
  dataSources: ExperimentDataSourceConfig[],
  chartConfig: ChartFormConfig,
  colorbarLabels = DEFAULT_COLORBAR_LABELS,
): HeatmapTransformResult {
  const xColumn = dataSourcesByRole(dataSources, "x")[0]?.source.columnName;
  const yColumn = dataSourcesByRole(dataSources, "y")[0]?.source.columnName;
  const zEntry = dataSourcesByRole(dataSources, "z").at(0);
  if (!zEntry || !xColumn || !yColumn) {
    return { series: [], degenerateReason: null };
  }
  const zColumn = zEntry.source.columnName;
  if (!zColumn) {
    return { series: [], degenerateReason: null };
  }

  if (xColumn === yColumn) {
    return { series: [], degenerateReason: "sameColumnAxes" };
  }

  // Server-side aggregation: the SQL builder produces `<col>_<fn>_s<i>`
  // for each per-source aggregate (`aggregateAliasForSource`); read via
  // the same key. When no aggregate is set (raw rows), this collapses
  // to the column name.
  const zRowKey = rowKeyForSource(zEntry.source, zEntry.index);

  const mode = getHeatmapColorMode(chartConfig.heatmapColorMode);
  const { xCategories, yCategories, buildMatrix } = prepareMatrixPivot(
    rows,
    xColumn,
    yColumn,
    zRowKey,
    mode === "presence",
  );

  if (xCategories.length === 0 || yCategories.length === 0) {
    return { series: [], degenerateReason: null };
  }

  if (mode === "continuous" && (xCategories.length < 2 || yCategories.length < 2)) {
    return { series: [], degenerateReason: "singleAxisValue" };
  }

  if (
    mode !== "continuous" &&
    Math.max(xCategories.length, yCategories.length) > MAX_DISCRETE_AXIS_VALUES
  ) {
    return { series: [], degenerateReason: "discreteAxisLimit" };
  }
  const totalCells = xCategories.length * yCategories.length;
  if (mode === "presence" && totalCells > MAX_PRESENCE_CELLS) {
    return { series: [], degenerateReason: "presenceCellLimit" };
  }

  const z = buildMatrix();
  let minimum = Infinity;
  let maximum = -Infinity;
  let filledCells = 0;
  for (const row of z) {
    for (const v of row) {
      if (!Number.isFinite(v)) {
        continue;
      }
      filledCells += 1;
      minimum = Math.min(minimum, v);
      maximum = Math.max(maximum, v);
    }
  }
  if (mode === "continuous" && minimum >= maximum) {
    return { series: [], degenerateReason: "flatZ" };
  }
  if (mode !== "presence" && filledCells / totalCells < 0.1) {
    return { series: [], degenerateReason: "sparseGrid" };
  }
  const valueRange: HeatmapValueRange | undefined =
    filledCells > 0 ? [minimum, maximum] : undefined;

  // Plotly accepts `"false"` as a string disable on the form (matches its
  // own union including `false`); collapse "false" → false here.
  const zsmoothRaw = chartConfig.heatmapZsmooth;
  const zsmooth: false | "best" | "fast" =
    zsmoothRaw === "best" || zsmoothRaw === "fast" ? zsmoothRaw : false;

  const decimals = Math.max(0, Math.floor(chartConfig.heatmapTextDecimals ?? 2));
  const showText = Boolean(chartConfig.heatmapShowText);
  const text = showText
    ? z.map((rowVals) => rowVals.map((v) => (Number.isFinite(v) ? v.toFixed(decimals) : "")))
    : undefined;
  const colorbarTitle = chartConfig.heatmapColorbarTitle;
  const colorscaleName = chartConfig.heatmapColorscale ?? "Viridis";
  const colorEncoding =
    mode === "continuous"
      ? {
          z,
          colorscale: resolveColorscale(colorscaleName),
          reversescale: Boolean(chartConfig.heatmapReverseScale),
          zsmooth,
          colorbar: colorbarTitle?.length
            ? { title: { text: colorbarTitle, side: "right" as const } }
            : undefined,
        }
      : discreteColorEncoding(mode, z, chartConfig, colorbarLabels);

  return {
    series: [
      {
        x: xCategories,
        y: yCategories,
        ...colorEncoding,
        showscale: chartConfig.heatmapShowColorbar !== false,
        text,
        texttemplate: showText ? "%{text}" : undefined,
      },
    ],
    degenerateReason: null,
    valueRange,
  };
}

function discreteColorEncoding(
  mode: Exclude<HeatmapColorMode, "continuous">,
  values: number[][],
  config: ChartFormConfig,
  labels: HeatmapColorbarLabels,
): HeatmapSeriesData {
  const orderedCuts = orderedHeatmapThresholds(config.heatmapThresholds);
  const cuts = mode === "presence" ? [] : orderedCuts.length ? orderedCuts : [0];
  const tickvals = Array.from({ length: cuts.length + 1 }, (_, index) => index);
  const colors =
    mode === "presence"
      ? [CATEGORY_PALETTE[2]]
      : sampleColorscale(
          config.heatmapColorscale ?? "Viridis",
          tickvals.length,
          Boolean(config.heatmapReverseScale),
        );
  const ticktext =
    mode === "presence"
      ? [labels.dataPresent]
      : tickvals.map((index) => bandLabel(index, cuts, labels.formatCutPoint));
  const title = config.heatmapColorbarTitle?.length
    ? config.heatmapColorbarTitle
    : mode === "threshold"
      ? labels.value
      : undefined;

  return {
    z: values.map((row) =>
      row.map((value) => {
        if (!Number.isFinite(value)) return NaN;
        const band = cuts.findIndex((cut) => value < cut);
        return band === -1 ? cuts.length : band;
      }),
    ),
    colorscale: steppedColorscale(colors),
    zmin: -0.5,
    zmax: tickvals.length - 0.5,
    zauto: false,
    zsmooth: false,
    connectgaps: false,
    hoverongaps: false,
    // A one-pixel gap can erase every cell on a wide grid.
    xgap: 0,
    ygap: 0,
    customdata: values,
    hovertemplate: "x: %{x}<br>y: %{y}<br>z: %{customdata}<extra></extra>",
    colorbar: {
      title: title ? { text: title, side: "right" } : undefined,
      tickmode: "array",
      tickvals,
      ticktext,
    },
  };
}

function bandLabel(index: number, cuts: number[], format: (cut: number) => string): string {
  if (index === 0) return `< ${format(cuts[0])}`;
  if (index === cuts.length) return `≥ ${format(cuts[index - 1])}`;
  return `≥ ${format(cuts[index - 1])}, < ${format(cuts[index])}`;
}
