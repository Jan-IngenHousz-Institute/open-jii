import type { UseFormReturn } from "react-hook-form";

import type {
  ExperimentAggregationFunction,
  ExperimentAggregationItem,
  ExperimentDataAggregation,
  ExperimentGroupByItem,
  ExperimentTimeBucketUnit,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import {
  aggregateKind,
  requiresGroupBy,
  takesWindow,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import {
  compactAggregation,
  compactFilters,
  materializeFunctions,
} from "@repo/api/domains/experiment/visualizations/chart-data-request";

import type { ChartFormDataConfig, ChartFormValues } from "../chart-config";

// Per-source `aggregate` fields are the form's source of truth; the wire-format
// `aggregation.functions[]` is rebuilt from them at save time.

export function getColumnBucket(
  aggregation: ExperimentDataAggregation | undefined,
  column: string,
): ExperimentTimeBucketUnit | undefined {
  if (!column) return undefined;
  return aggregation?.groupBy?.find((g) => g.column === column)?.timeBucket;
}

export function getDataSourceAggregate(
  sources: ChartFormDataConfig["dataSources"],
  dsIndex: number,
): ExperimentAggregationFunction | undefined {
  return sources[dsIndex]?.aggregate;
}

export function forcesLinearAxis(fn: ExperimentAggregationFunction | undefined): boolean {
  return (
    fn === "count" ||
    fn === "count_distinct" ||
    fn === "row_number" ||
    fn === "change_from_previous"
  );
}

/** Row aggregates combine rows; running totals and row windows keep them. */
export function aggregateRequiresGroupBy(fn: ExperimentAggregationFunction): boolean {
  return requiresGroupBy(fn);
}

/** Strip draft / incomplete entries from the form snapshot before sending it to the API. */
export function sanitizeDataConfigForSave(dataConfig: ChartFormDataConfig): ChartFormDataConfig {
  const dataSources = dataConfig.dataSources.map((source) => ({
    ...source,
    partitionColumn: source.partitionColumn === "" ? undefined : source.partitionColumn,
    orderColumn: source.orderColumn === "" ? undefined : source.orderColumn,
  }));

  // Cartesian charts derive functions[] from per-source aggregates; pie and
  // other single-function shelves write directly to aggregation.functions
  // and need that path preserved when no per-source aggregates exist.
  const drafts = dataConfig.aggregation;
  const groupByColumnSet = new Set(drafts?.groupBy?.map((g) => g.column));
  const sourceFunctions = materializeFunctions(dataSources, groupByColumnSet);
  const functions = sourceFunctions.length > 0 ? sourceFunctions : drafts?.functions;

  return {
    ...dataConfig,
    dataSources,
    filters: compactFilters(dataConfig.filters),
    aggregation: compactAggregation({ groupBy: drafts?.groupBy, functions }),
  };
}

function writeAggregation(
  form: UseFormReturn<ChartFormValues>,
  groupBy: ExperimentGroupByItem[],
  functions: ExperimentAggregationItem[],
): void {
  form.setValue("dataConfig.aggregation", compactAggregation({ groupBy, functions }), {
    shouldDirty: true,
  });
}

/** Set (or clear) the time bucket for a column; `keepInGroupBy` keeps it as a group key. */
export function setColumnBucket(
  form: UseFormReturn<ChartFormValues>,
  column: string,
  bucket: ExperimentTimeBucketUnit | undefined,
  keepInGroupBy: boolean,
): void {
  if (!column) return;
  const aggregation = form.getValues("dataConfig.aggregation");
  const groupBy = [...(aggregation?.groupBy ?? [])];
  const functions = [...(aggregation?.functions ?? [])];
  const idx = groupBy.findIndex((g) => g.column === column);

  if (bucket !== undefined) {
    const entry = { column, timeBucket: bucket };
    if (idx >= 0) groupBy[idx] = entry;
    else groupBy.push(entry);
  } else if (keepInGroupBy) {
    const entry = { column };
    if (idx >= 0) groupBy[idx] = entry;
    else groupBy.push(entry);
  } else if (idx >= 0) {
    groupBy.splice(idx, 1);
  }

  writeAggregation(form, groupBy, functions);
}

/**
 * Set (or clear) the aggregate function for a specific data source, keeping
 * the axis-column groupBy bookkeeping in sync. `axisColumns` is the set of
 * columns that should sit in groupBy whenever a row aggregate is active.
 */
export function setDataSourceAggregate(
  form: UseFormReturn<ChartFormValues>,
  dsIndex: number,
  fn: ExperimentAggregationFunction | undefined,
  axisColumns: string | readonly string[],
): void {
  const axisColumnList = (typeof axisColumns === "string" ? [axisColumns] : axisColumns).filter(
    (c) => c && c.length > 0,
  );
  // cumsum (a window function) needs an axis column to define its running-total
  // ordering. Without one the SQL builder throws; refuse the change here so the
  // form never reaches that state, even if a caller bypasses the dropdown's UI guard.
  if (fn === "cumsum" && axisColumnList.length === 0) {
    return;
  }
  // Snapshot the pre-change state so we can detect "this is the first row
  // aggregate activating across the chart"; that's when sibling Y/size sources
  // without an aggregate need a default AVG, otherwise GROUP BY would drop
  // them and they'd render as nulls. Window aggregates (cumsum) don't impose
  // GROUP BY so they skip this default.
  const previousSources = form.getValues("dataConfig.dataSources");
  const previousAggregation = form.getValues("dataConfig.aggregation");
  const anyAxisWasBucketed = axisColumnList.some((col) =>
    Boolean(previousAggregation?.groupBy?.find((g) => g.column === col)?.timeBucket),
  );
  const wasAnyRowAggregateActive =
    anyAxisWasBucketed ||
    previousSources.some((ds) => ds.aggregate && aggregateRequiresGroupBy(ds.aggregate));

  // Keep cleared controls as empty strings so RHF does not restore their persisted defaults.
  const previousFn = previousSources[dsIndex]?.aggregate;
  if (
    fn === undefined ||
    previousFn === undefined ||
    aggregateKind(previousFn) !== "rowWindow" ||
    aggregateKind(fn) !== "rowWindow"
  ) {
    form.setValue(`dataConfig.dataSources.${dsIndex}.partitionColumn`, "", {
      shouldDirty: true,
    });
  }
  if (
    fn === undefined ||
    previousFn === undefined ||
    !takesWindow(previousFn) ||
    !takesWindow(fn)
  ) {
    form.setValue(`dataConfig.dataSources.${dsIndex}.orderColumn`, "", {
      shouldDirty: true,
    });
  }

  form.setValue(`dataConfig.dataSources.${dsIndex}.aggregate` as const, fn, {
    shouldDirty: true,
  });

  // Activation: the first row aggregate going on. Default sibling Y/size
  // sources to AVG so they survive GROUP BY. Skip sources whose `columnName`
  // is itself one of the `axisColumns`; those columns sit in `groupBy` as
  // positional axes (heatmap / contour) so they already survive GROUP BY
  // without their own aggregate, and `AVG(<axis>)` on a STRING column
  // produces a CAST error from Databricks.
  const axisColumnSet = new Set(axisColumnList);
  const isActivatingRowAggregate =
    !wasAnyRowAggregateActive && fn !== undefined && aggregateRequiresGroupBy(fn);
  if (isActivatingRowAggregate) {
    previousSources.forEach((ds, i) => {
      if (i === dsIndex) return;
      if (ds.aggregate) return;
      if (ds.role !== "y" && ds.role !== "size") return;
      if (!ds.columnName) return;
      if (axisColumnSet.has(ds.columnName)) return;
      form.setValue(`dataConfig.dataSources.${i}.aggregate` as const, "avg", {
        shouldDirty: true,
      });
    });
  }

  // Compute the post-update `groupBy` first; axis columns live there only when
  // at least one row aggregate is active. Window-only aggregations don't need
  // GROUP BY (the SQL builder emits `SELECT *, <window>` to keep raw rows).
  // We need this before materialising functions so the function-set can drop
  // stale `avg(<axis-col>)` entries against the right groupBy.
  const sources = form.getValues("dataConfig.dataSources");
  const aggregation = form.getValues("dataConfig.aggregation");
  const groupBy = [...(aggregation?.groupBy ?? [])];
  const anyRowAggregateActive = sources.some(
    (ds) => ds.aggregate && aggregateRequiresGroupBy(ds.aggregate),
  );

  for (const axisColumn of axisColumnList) {
    const idx = groupBy.findIndex((g) => g.column === axisColumn);
    const hasBucket = idx >= 0 && groupBy[idx].timeBucket !== undefined;
    if (anyRowAggregateActive && idx < 0) {
      groupBy.push({ column: axisColumn });
    } else if (!anyRowAggregateActive && idx >= 0 && !hasBucket) {
      groupBy.splice(idx, 1);
    }
  }

  // Rebuild the wire-format `functions[]` against the new groupBy so the live
  // preview's query hashes the updated aggregation and refetches.
  const groupByColumnSet = new Set(groupBy.map((g) => g.column));
  const functions = materializeFunctions(sources, groupByColumnSet);

  writeAggregation(form, groupBy, functions);
}
