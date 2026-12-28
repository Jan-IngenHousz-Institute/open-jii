import { getColumnKind } from "../../../transforms/column-type-utils.ts";
import { readColumnsOf } from "./chart-data-request.ts";
import type {
  ExperimentChartType,
  ExperimentRole,
  ExperimentSeriesTraceType,
  ExperimentVisualization,
} from "./experiment-visualizations.schema.ts";

type Chart = Pick<ExperimentVisualization, "chartType" | "dataConfig" | "config">;

export type AxisScale = "time" | "number";

/** The columns a bucketed read of a chart names. */
export interface BucketColumns {
  xColumn: string;
  yColumns: string[];
  splitColumns: string[];
  readColumns: string[];
}

// The bucket query aliases and groups by these names, so each must be a plain SQL identifier.
const PLAIN_COLUMN = /^[A-Za-z_][A-Za-z0-9_]*$/;

// The chart types whose series can come from buckets, by the trace each draws unless told otherwise.
const BUCKETABLE_TRACES: Partial<Record<ExperimentChartType, ExperimentSeriesTraceType>> = {
  line: "line",
  area: "area",
};

/**
 * What a bucketed read of the chart asks for, or nothing when the chart cannot be drawn from
 * buckets: only unaggregated, unstacked line and area series qualify, since the lowest and highest
 * value per bucket is only faithful for a line. Colour and facet cells are bucketed apart; facets
 * only when they share their x, so one window serves every cell.
 */
export function bucketColumnsOf(
  { dataConfig, config }: Pick<Chart, "dataConfig" | "config">,
  defaultTraceType: ExperimentSeriesTraceType,
): BucketColumns | undefined {
  if (dataConfig.join) return undefined;
  const byRole = (role: ExperimentRole) =>
    dataConfig.dataSources.filter((source) => source.role === role);
  const columnOf = (role: ExperimentRole): string | undefined => byRole(role)[0]?.columnName;
  const xColumn = columnOf("x");
  const ySources = byRole("y");
  const colorColumn = columnOf("color");
  const facetColumns = byRole("facet").map(({ columnName }) => columnName);

  const isAggregated =
    (dataConfig.aggregation?.groupBy?.length ?? 0) > 0 ||
    (dataConfig.aggregation?.functions?.length ?? 0) > 0 ||
    ySources.some((source) => source.aggregate !== undefined);
  const isStacked = (config?.stackMode ?? "none") !== "none";
  const hasUnsharedFacets = facetColumns.length > 0 && config?.facetSharedX === false;
  const hasSize = byRole("size").length > 0;
  const isLineOnly =
    ySources.length > 0 &&
    ySources.every((source, index) => {
      const traceType = index === 0 ? defaultTraceType : (source.traceType ?? defaultTraceType);
      return traceType === "line" || traceType === "area";
    });
  const splitColumns = [...(colorColumn ? [colorColumn] : []), ...facetColumns];
  const yColumns = ySources.map((source) => source.columnName);
  const namesArePlain = [xColumn ?? "", ...yColumns, ...splitColumns].every((name) =>
    PLAIN_COLUMN.test(name),
  );

  if (
    !xColumn ||
    isAggregated ||
    isStacked ||
    hasUnsharedFacets ||
    hasSize ||
    !isLineOnly ||
    !namesArePlain
  ) {
    return undefined;
  }

  return { xColumn, yColumns, splitColumns, readColumns: readColumnsOf(dataConfig.dataSources) };
}

/** `bucketColumnsOf` for a saved chart, which names its own type. */
export function chartBucketColumnsOf(chart: Chart): BucketColumns | undefined {
  const traceType = BUCKETABLE_TRACES[chart.chartType];
  return traceType && bucketColumnsOf(chart, traceType);
}

/** The x axis's scale from its column's type, or from its first value when the type is unknown. */
export function xScaleOf(
  columnType: string | undefined,
  rows: readonly Record<string, unknown>[],
  xColumn: string | undefined,
): AxisScale | undefined {
  const kind = getColumnKind(columnType);
  if (kind === "numeric") {
    return "number";
  }
  if (kind === "temporal") {
    return "time";
  }
  if (kind !== undefined || xColumn === undefined) {
    return undefined;
  }
  return scaleOfValue(rows.find((row) => row[xColumn] != null)?.[xColumn]);
}

function scaleOfValue(value: unknown): AxisScale | undefined {
  if (typeof value === "number") {
    return "number";
  }
  if (typeof value !== "string") {
    return undefined;
  }
  const isNumeric = value.trim() !== "" && Number.isFinite(Number(value));
  if (isNumeric) {
    return "number";
  }
  return Number.isFinite(Date.parse(value)) ? "time" : undefined;
}
