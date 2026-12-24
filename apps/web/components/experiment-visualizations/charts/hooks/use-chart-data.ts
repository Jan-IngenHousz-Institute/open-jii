"use client";

import { useMemo } from "react";

import type { ExperimentDataFilter } from "@repo/api/domains/experiment/data/experiment-data.schema";
import {
  chartReadOf,
  lacksRunningOrder,
} from "@repo/api/domains/experiment/visualizations/chart-data-request";
import type { ChartRead } from "@repo/api/domains/experiment/visualizations/chart-data-request";
import type { ExperimentVisualization } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import { useExperimentVisualizationData } from "../../../../hooks/experiment/useExperimentVisualizationData/useExperimentVisualizationData";
import { useReadFilters } from "../../../experiment-dashboards/dashboard-filters-context";
import {
  SHARED_READ_PENDING,
  useDashboardSharedRead,
} from "../../../experiment-dashboards/dashboard-shared-reads-context";
import { sortRowsByColumn } from "../data/row-order";
import { useProvidedReadTruncation } from "../provided-read-context";

/** How much of a read the chart holds when the backend stopped it short. */
export interface ChartTruncation {
  shown: number;
  total: number;
}

export function truncationOf(
  data: { rows: unknown[]; totalRows: number; truncated: boolean } | undefined,
): ChartTruncation | undefined {
  return data?.truncated ? { shown: data.rows.length, total: data.totalRows } : undefined;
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
const NO_READ: ChartRead = { tableName: "", columns: [] };

// Pass through providedData when available, otherwise fetch (TanStack dedupes).
export function useChartData(
  visualization: ExperimentVisualization,
  experimentId: string,
  providedData: Record<string, unknown>[] | undefined,
  options: { enabled?: boolean } = {},
): UseChartDataResult {
  const dataConfig = visualization.dataConfig;
  // AND-merge dashboard filter widgets, none outside a dashboard; ChartFrame names any left out.
  const { filters: mergedFilters } = useReadFilters(dataConfig.tableName, dataConfig.filters);
  const read = chartReadOf({
    chartType: visualization.chartType,
    dataConfig: { ...dataConfig, filters: mergedFilters },
  });
  const providedTruncation = useProvidedReadTruncation();

  // On a dashboard, charts on the same table with the same filters read once
  // through a shared plan; the plan's input becomes the query key they share.
  const sharedPlan = useDashboardSharedRead(visualization.id, read);
  const isPlanPending = sharedPlan === SHARED_READ_PENDING;
  const shared = isPlanPending ? undefined : sharedPlan;

  // Pre-flight check so an orphan cumsum config renders inline, not a global toast.
  const aggregationError = lacksRunningOrder(read) ? new Error(CUMSUM_NEEDS_X_COLUMN) : undefined;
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

  const ownRead = useExperimentVisualizationData(experimentId, read, canFetch && !isSharing);

  const active = isSharing ? sharedRead : ownRead;

  // The group is ordered by one x; a member with another x sorts its own copy.
  const orderBy = read.orderBy;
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
    truncation: truncationOf(active.data),
    filters: mergedFilters,
  };
}

// Diagnostic code surfaced when cumsum is configured without a groupBy or
// explicit orderBy. Stable identifier (not English prose) so any renderer
// that wants to display this maps it through i18n.
export const CUMSUM_NEEDS_X_COLUMN = "cumsum-needs-x-column" as const;
