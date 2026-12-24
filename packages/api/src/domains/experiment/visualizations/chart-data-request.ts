import type { z } from "zod";

import { isDataJoinValid } from "../../../transforms/joined-columns.ts";
import { aggregationOutputName } from "../data/aggregation-output.ts";
import type {
  ExperimentAggregationFunction,
  ExperimentAggregationItem,
  ExperimentDataAggregation,
  ExperimentDataFilter,
  ExperimentDataJoin,
  zExperimentDataReadBody,
} from "../data/experiment-data.schema.ts";
import {
  acceptsEveryRow,
  aggregateKind,
  isWindowOnlyAggregation,
  takesWindow,
} from "../data/experiment-data.schema.ts";
import { correlationPairFunctions } from "./correlation-pairs.ts";
import { getRoleContract } from "./experiment-visualization-role-rules.ts";
import type {
  ExperimentDataSourceConfig,
  ExperimentVisualization,
} from "./experiment-visualizations.schema.ts";

/** What a chart needs from its table, before it is written as a request. */
export interface ChartRead {
  tableName: string;
  join?: ExperimentDataJoin;
  columns?: string[];
  filters?: ExperimentDataFilter[];
  aggregation?: ExperimentDataAggregation;
  extraGroupByColumns?: string[];
  orderBy?: string;
  orderDirection?: "ASC" | "DESC";
}

export function readColumnsOf(sources: ExperimentDataSourceConfig[]): string[] {
  return Array.from(
    new Set(
      sources
        .flatMap((source) => [source.columnName, source.errorColumn])
        .filter((name): name is string => typeof name === "string" && name.length > 0),
    ),
  );
}

/** The read a chart's renderer makes. */
export function chartReadOf({
  chartType,
  dataConfig,
}: Pick<ExperimentVisualization, "chartType" | "dataConfig">): ChartRead & { columns: string[] } {
  const { tableName, join, dataSources, filters } = dataConfig;
  const columnOf = (role: string) =>
    dataSources.find((source) => source.role === role)?.columnName ?? "";
  // A saved matrix can hold no pairs, or old ones, because only its editor writes them.
  const aggregation =
    chartType === "correlation-matrix"
      ? {
          functions: correlationPairFunctions(
            readColumnsOf(dataSources.filter(({ role }) => role === "y")),
          ),
        }
      : dataConfig.aggregation;
  const orderBy = getRoleContract(chartType)?.x?.ordersRows ? columnOf("x") : "";
  return {
    tableName,
    join,
    columns: readColumnsOf(dataSources),
    filters,
    aggregation,
    // Keep color/facet columns through aggregation so the renderer can pivot.
    extraGroupByColumns: [columnOf("color"), columnOf("facet")],
    orderBy: orderBy || undefined,
    orderDirection: orderBy ? "ASC" : undefined,
  };
}

/** Whether a running total has neither a group nor an order to run along. */
export function lacksRunningOrder({ aggregation, orderBy }: ChartRead): boolean {
  const runs = aggregation?.functions?.some((fn) => aggregateKind(fn.function) === "running");
  return Boolean(runs) && !aggregation?.groupBy?.length && !orderBy;
}

/** The request for a chart's rows, or null while the chart is not configured enough to read any. */
export function chartDataRequest(read: ChartRead): z.output<typeof zExperimentDataReadBody> | null {
  const { tableName, join } = read;
  const columns = read.columns?.filter((name) => name.length > 0) ?? [];
  const aggregation = withSplitColumns(compactAggregation(read.aggregation), read);
  if (!tableName || !isDataJoinValid(join) || (!aggregation && columns.length === 0)) return null;

  // Grouped reads return only their aggregates; a window-only read keeps raw rows, so it names
  // the columns the chart plots instead of returning the whole table.
  const sendsColumns = !aggregation || isWindowOnlyAggregation(aggregation);
  const orderBy = aggregation
    ? resolveOrderByForAggregation(read.orderBy, aggregation)
    : read.orderBy;
  return {
    tableName,
    columns: sendsColumns && columns.length > 0 ? columns.join(",") : undefined,
    join,
    filters: compactFilters(read.filters),
    aggregation,
    orderBy,
    orderDirection: orderBy ? read.orderDirection : undefined,
  };
}

/** Stable SQL alias for a series's aggregate, unique even when two series share column + function. */
export function aggregateAliasForSource(
  columnName: string,
  fn: ExperimentAggregationFunction,
  dsIndex: number,
): string {
  const base = columnName === "" || columnName === "*" ? "count" : columnName;
  return `${base}_${fn}_s${dsIndex}`;
}

/** Row key a renderer reads a data source's value under; matches the SQL projection scheme. */
export function rowKeyForSource(
  source: { columnName?: string; aggregate?: ExperimentAggregationFunction | undefined },
  dsIndex: number,
): string {
  if (source.aggregate) {
    return aggregateAliasForSource(source.columnName ?? "", source.aggregate, dsIndex);
  }
  return source.columnName ?? "";
}

// Materialise wire-format `functions[]` from per-source aggregates. Drops draft
// sources, schema-rejected `*` combos, and Y/size aggregates whose column is
// already in groupBy (would emit `AVG(<categorical-axis-col>)` and CAST-error).
export function materializeFunctions(
  dataSources: ExperimentDataSourceConfig[],
  groupByColumns: ReadonlySet<string> = new Set(),
): ExperimentAggregationItem[] {
  return dataSources
    .map((ds, dsIndex): ExperimentAggregationItem | null => {
      if (!ds.aggregate) return null;
      const rawColumn = ds.columnName;
      const column = rawColumn === "" ? "*" : rawColumn;
      if (column === "*" && !acceptsEveryRow(ds.aggregate)) return null;
      if (
        (ds.role === "y" || ds.role === "size") &&
        rawColumn.length > 0 &&
        groupByColumns.has(rawColumn)
      ) {
        return null;
      }
      return {
        column,
        function: ds.aggregate,
        alias: aggregateAliasForSource(rawColumn, ds.aggregate, dsIndex),
        ...(takesWindow(ds.aggregate)
          ? {
              partitionColumn: ds.partitionColumn === "" ? undefined : ds.partitionColumn,
              orderColumn: ds.orderColumn === "" ? undefined : ds.orderColumn,
            }
          : {}),
      };
    })
    .filter((x): x is ExperimentAggregationItem => x !== null);
}

// Drop draft rows the inspector keeps around mid-edit; the API rejects them.
export function compactFilters(
  filters: ExperimentDataFilter[] | undefined,
): ExperimentDataFilter[] | undefined {
  const compact = (filters ?? []).filter((f) => {
    if (!f.column || f.column.length === 0) {
      return false;
    }
    if (Array.isArray(f.value) || typeof f.value === "string") {
      return f.value.length > 0;
    }
    return true;
  });
  return compact.length > 0 ? compact : undefined;
}

// Undefined when both lists are empty; the schema rejects `{}`.
export function compactAggregation(
  agg: ExperimentDataAggregation | undefined,
): ExperimentDataAggregation | undefined {
  const groupBy = (agg?.groupBy ?? []).filter((g) => g.column && g.column.length > 0);
  const functions = (agg?.functions ?? []).filter((f) => f.column && f.column.length > 0);
  if (groupBy.length === 0 && functions.length === 0) {
    return undefined;
  }
  return {
    groupBy: groupBy.length > 0 ? groupBy : undefined,
    functions: functions.length > 0 ? functions : undefined,
  };
}

function withSplitColumns(
  aggregation: ExperimentDataAggregation | undefined,
  { extraGroupByColumns = [] }: ChartRead,
): ExperimentDataAggregation | undefined {
  // Row windows keep every row, so they cannot be grouped.
  const hasRowWindow = aggregation?.functions?.some(
    (fn) => aggregateKind(fn.function) === "rowWindow",
  );
  const groupBy = aggregation?.groupBy ?? [];
  const added = extraGroupByColumns.filter(
    (column) => column.length > 0 && !groupBy.some((g) => g.column === column),
  );
  if (!aggregation || hasRowWindow || added.length === 0) return aggregation;
  return { ...aggregation, groupBy: [...groupBy, ...added.map((column) => ({ column }))] };
}

// Resolves a user-facing orderBy column to its post-aggregation alias.
// Returns undefined to drop the order when the column isn't projected.
function resolveOrderByForAggregation(
  orderBy: string | undefined,
  aggregation: ExperimentDataAggregation,
): string | undefined {
  if (!orderBy) {
    return undefined;
  }

  const grouped = aggregation.groupBy?.find((g) => g.column === orderBy);
  if (grouped) {
    return aggregationOutputName(grouped);
  }

  // Window-only wrap is `SELECT *, <window>`, so raw columns stay in scope.
  if (isWindowOnlyAggregation(aggregation)) {
    return orderBy;
  }

  return undefined;
}
