import {
  bucketColumnsOf,
  chartBucketColumnsOf,
} from "@repo/api/domains/experiment/visualizations/chart-buckets";
import type {
  AxisScale,
  BucketColumns,
} from "@repo/api/domains/experiment/visualizations/chart-buckets";
import type {
  ExperimentSeriesTraceType,
  ExperimentVisualization,
} from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import type { ChartFormDataConfig, RenderedChartConfig } from "../chart-config";

/** Buckets per window: one per pixel column on plots up to this many pixels wide. */
export const WINDOW_BUCKETS = 2_000;

/**
 * Above this many rows a series is drawn from buckets: the lowest and highest value of every pixel
 * column show all a plot can, so more rows only cost transfer.
 */
export const BUCKETED_ROWS = 2 * WINDOW_BUCKETS;

/** The columns a zoom read of a chart names, and the scale of its time or numeric x. */
export interface ZoomReadPlan extends BucketColumns {
  scale: AxisScale;
}

/** What a zoom read of the chart asks for, or nothing when it cannot be drawn from buckets. */
export function zoomReadPlanOf(
  dataConfig: ChartFormDataConfig,
  chartConfig: RenderedChartConfig,
  defaultTraceType: ExperimentSeriesTraceType,
  scale: AxisScale | undefined,
): ZoomReadPlan | undefined {
  const columns = bucketColumnsOf({ dataConfig, config: { ...chartConfig } }, defaultTraceType);

  return columns && scale ? { ...columns, scale } : undefined;
}

/**
 * Whether a saved chart is drawn from buckets, given its table's row count; undefined until that
 * count is known. Its x column's type is not checked here, so a chart over a categorical x counts
 * as bucketed and reads on its own.
 */
export function drawsFromBuckets(
  visualization: Pick<ExperimentVisualization, "chartType" | "dataConfig" | "config">,
  totalRows: number | undefined,
): boolean | undefined {
  if (!chartBucketColumnsOf(visualization)) {
    return false;
  }
  return totalRows === undefined ? undefined : totalRows > BUCKETED_ROWS;
}
