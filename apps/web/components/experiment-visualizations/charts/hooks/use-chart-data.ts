"use client";

import { useMemo } from "react";

import {
  READING_SERIES,
  READING_TIME,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { ExperimentDataFilter } from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { ExperimentVisualization } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import { getColumnKind } from "@repo/api/transforms/column-type-utils";

import { useExperimentVisualizationData } from "../../../../hooks/experiment/useExperimentVisualizationData/useExperimentVisualizationData";
import type { VisualizationDataConfig } from "../../../../hooks/experiment/useExperimentVisualizationData/useExperimentVisualizationData";
import { useReadFilters } from "../../../experiment-dashboards/dashboard-filters-context";
import {
  SHARED_READ_PENDING,
  useDashboardSharedRead,
} from "../../../experiment-dashboards/dashboard-shared-reads-context";
import type { OwnRead } from "../../../experiment-dashboards/dashboard-shared-reads-context";
import { coerceCell } from "../data/cell-coercion";
import { dataSourcesByRole, readColumnsOf, timedListsOf } from "../data/data-sources";
import { isEpochTime, normalizeTimestamp } from "../data/reading-time";
import { sortRowsByColumn } from "../data/row-order";
import { useProvidedReadTruncation } from "../provided-read-context";

/** How much of a read the chart holds when the backend stopped it short. */
export interface ChartTruncation {
  shown: number;
  total: number;
  missingSeries?: string[];
  /** A timed read can hit the byte limit before any time is returned. */
  readingWindow?: { from: number; to: number } | null;
  keptFirst?: boolean;
  noReadings?: boolean;
}

export function truncationOf(
  data:
    | {
        columns?: { name: string; type_text: string }[];
        rows: Record<string, unknown>[];
        totalRows: number;
        truncated: boolean;
      }
    | undefined,
  sources: ExperimentVisualization["dataConfig"]["dataSources"] = [],
): ChartTruncation | undefined {
  if (!data?.truncated) return undefined;
  const counts = { shown: data.rows.length, total: data.totalRows };
  const lists = timedListsOf(sources);
  if (!lists) return counts;
  const x = sources.find((source) => source.role === "x")?.columnName;
  const kind = getColumnKind(data.columns?.find((column) => column.name === x)?.type_text);
  let keptFirst = false;
  let from = Infinity;
  let to = -Infinity;

  // The cap applies across series. A missing marker can also mean the list was
  // empty after filtering, so only report what is absent from the returned rows.
  const present = new Set<unknown>();
  for (const row of data.rows) {
    const tag = row[READING_SERIES];
    present.add(tag);
    const parent = tag === "";
    const value = coerceCell(parent && x ? row[x] : row[READING_TIME]);
    // Match the server's per-row ordering, independent of how the chart displays X.
    if (parent && kind !== "temporal") {
      if (kind !== "numeric") {
        keptFirst = true;
        continue;
      }
      if (value === "Infinity" || value === "-Infinity") {
        keptFirst = true;
        continue;
      }
      if (typeof value !== "number" || Number.isNaN(value)) continue;
      if (!isEpochTime(value)) {
        keptFirst = true;
        continue;
      }
    }
    const time = typeof value === "string" ? Date.parse(normalizeTimestamp(value) ?? "") : value;
    if (time !== null && Number.isFinite(time)) {
      from = Math.min(from, time);
      to = Math.max(to, time);
    }
  }
  const result: ChartTruncation = { ...counts, readingWindow: from <= to ? { from, to } : null };
  if (keptFirst) result.keptFirst = true;
  if (present.has("") && !lists.columns.some((column) => present.has(column))) {
    return { ...result, noReadings: true };
  }
  const missing = new Set<string>();
  for (const source of sources) {
    if (source.role !== "y" || !source.columnName) continue;
    if (!present.has(source.timedList ? source.columnName : "")) {
      missing.add(source.alias?.trim() ? source.alias : source.columnName);
    }
  }
  if (missing.size) result.missingSeries = [...missing];
  return result;
}

export interface UseChartDataResult {
  rows: Record<string, unknown>[];
  isLoading: boolean;
  isRefreshing: boolean;
  error: unknown;
  truncation?: ChartTruncation;
  /** The filters the read applied, the chart's own and a dashboard's together. */
  filters?: ExperimentDataFilter[];
}

// The data hook disables itself on an empty table name.
const NO_READ: VisualizationDataConfig = { tableName: "", columns: [] };

// Pass through providedData when available, otherwise fetch (TanStack dedupes).
export function useChartData(
  visualization: ExperimentVisualization,
  experimentId: string,
  providedData: Record<string, unknown>[] | undefined,
  options: { orderBy?: string; enabled?: boolean } = {},
): UseChartDataResult {
  const dataConfig = visualization.dataConfig;
  const columns = readColumnsOf(dataConfig.dataSources);
  const timedLists = timedListsOf(dataConfig.dataSources);

  // Keep color/facet columns through aggregation so the renderer can pivot.
  const colorColumn = dataSourcesByRole(dataConfig.dataSources, "color")[0]?.source.columnName;
  const facetColumn = dataSourcesByRole(dataConfig.dataSources, "facet")[0]?.source.columnName;
  const extraSplitColumns = [colorColumn, facetColumn].filter(
    (col): col is string => typeof col === "string" && col.length > 0,
  );
  const extraGroupByColumns = extraSplitColumns.length > 0 ? extraSplitColumns : undefined;

  // AND-merge dashboard filter widgets, none outside a dashboard; ChartFrame names any left out.
  const { filters: mergedFilters } = useReadFilters(dataConfig.tableName, dataConfig.filters);
  const providedTruncation = useProvidedReadTruncation();

  // On a dashboard, charts on the same table with the same filters read once
  // through a shared plan; the plan's input becomes the query key they share.
  const own: OwnRead = {
    tableName: dataConfig.tableName,
    join: dataConfig.join,
    timedLists,
    columns,
    filters: mergedFilters,
    aggregation: dataConfig.aggregation,
  };
  const sharedPlan = useDashboardSharedRead(visualization.id, own);
  const isPlanPending = sharedPlan === SHARED_READ_PENDING;
  const shared = isPlanPending ? undefined : sharedPlan;

  // Pre-flight check so an orphan cumsum config renders inline, not a global toast.
  const aggregationError = validateAggregation(dataConfig.aggregation, options.orderBy);
  const canFetch =
    providedData === undefined &&
    aggregationError === undefined &&
    options.enabled !== false &&
    !isPlanPending;
  const sharedRead = useExperimentVisualizationData(
    experimentId,
    shared
      ? {
          tableName: shared.tableName,
          columns: shared.columns,
          filters: shared.filters,
          orderBy: shared.orderBy,
          orderDirection: shared.orderBy ? "ASC" : undefined,
        }
      : NO_READ,
    canFetch && shared !== undefined,
    // A failed group sends its members to read alone, so each mount asking again only repeats it.
    { retryOnMount: false },
  );
  // One stale column in any member fails the whole group; that chart reads alone.
  const sharedFailed = shared !== undefined && Boolean(sharedRead.error);
  const isSharing = shared !== undefined && !sharedFailed;

  const ownRead = useExperimentVisualizationData(
    experimentId,
    {
      tableName: dataConfig.tableName,
      join: dataConfig.join,
      timedLists,
      columns,
      filters: mergedFilters,
      aggregation: dataConfig.aggregation,
      extraGroupByColumns,
      orderBy: options.orderBy,
      orderDirection: options.orderBy ? "ASC" : undefined,
    },
    canFetch && !isSharing,
  );

  const active = isSharing ? sharedRead : ownRead;
  const truncation = useMemo(
    () => truncationOf(active.data, dataConfig.dataSources),
    [active.data, dataConfig.dataSources],
  );

  // The group is ordered by one x; a member with another x sorts its own copy.
  const orderBy = options.orderBy;
  const ownOrderColumn =
    isSharing && orderBy !== undefined && orderBy !== shared.orderBy ? orderBy : undefined;
  const rows = useMemo(() => {
    const fetched = active.data?.rows ?? [];
    return ownOrderColumn === undefined ? fetched : sortRowsByColumn(fetched, ownOrderColumn);
  }, [active.data, ownOrderColumn]);

  if (providedData) {
    return {
      rows: providedData,
      isLoading: false,
      isRefreshing: false,
      error: undefined,
      truncation: providedTruncation,
      filters: mergedFilters,
    };
  }
  if (aggregationError) {
    return { rows: [], isLoading: false, isRefreshing: false, error: aggregationError };
  }
  return {
    rows,
    isLoading: active.isLoading || isPlanPending,
    isRefreshing: active.isRefreshing,
    error: active.error,
    truncation,
    filters: mergedFilters,
  };
}

// Diagnostic code surfaced when cumsum is configured without a groupBy or
// explicit orderBy. Stable identifier (not English prose) so any renderer
// that wants to display this maps it through i18n.
export const CUMSUM_NEEDS_X_COLUMN = "cumsum-needs-x-column" as const;

// cumsum needs either a groupBy column or an explicit orderBy.
function validateAggregation(
  aggregation: ExperimentVisualization["dataConfig"]["aggregation"],
  orderBy: string | undefined,
): Error | undefined {
  const fns = aggregation?.functions ?? [];
  const hasCumsum = fns.some((f) => f.function === "cumsum");
  if (!hasCumsum) {
    return undefined;
  }
  const hasGroupBy = (aggregation?.groupBy?.length ?? 0) > 0;
  const hasOrderBy = Boolean(orderBy && orderBy.length > 0);
  if (hasGroupBy || hasOrderBy) {
    return undefined;
  }
  return new Error(CUMSUM_NEEDS_X_COLUMN);
}
