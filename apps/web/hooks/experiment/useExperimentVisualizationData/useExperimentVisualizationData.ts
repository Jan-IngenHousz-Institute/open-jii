import { contributorDisplayName } from "@/components/experiment-visualizations/charts/data/contributor-cells";
import { deviceDisplayName } from "@/components/experiment-visualizations/charts/data/device-cells";
import { shouldRetryQuery } from "@/util/query-retry";
import { relativeFilterQueryOptions } from "@/util/relative-filter-query-options";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { orpc } from "~/lib/orpc";

import { aggregationOutputName } from "@repo/api/domains/experiment/data/aggregation-output";
import type { ExperimentDataAggregation } from "@repo/api/domains/experiment/data/experiment-data.schema";
import { WellKnownColumnTypes } from "@repo/api/domains/experiment/data/experiment-data.schema";
import { chartDataRequest } from "@repo/api/domains/experiment/visualizations/chart-data-request";
import type { ChartRead } from "@repo/api/domains/experiment/visualizations/chart-data-request";

const STALE_TIME = 2 * 60 * 1000;

// Maps groupBy aliases (`timestamp_hour`) back to source column.
// Function aliases stay verbatim, they're per-series keys the renderer reads directly.
function buildAliasMap(aggregation: ExperimentDataAggregation | undefined): Record<string, string> {
  const map: Record<string, string> = {};
  for (const item of aggregation?.groupBy ?? []) {
    map[aggregationOutputName(item)] = item.column;
  }
  return map;
}

// CONTRIBUTOR/DEVICE structs flatten to their display field so the chart layer sees plain strings.
function isDisplayStructColumn(column: { type_text: string }): boolean {
  return (
    column.type_text === WellKnownColumnTypes.CONTRIBUTOR ||
    column.type_text === WellKnownColumnTypes.DEVICE
  );
}

export const useExperimentVisualizationData = (
  experimentId: string,
  read: ChartRead,
  enabled = true,
  { retryOnMount = true }: { retryOnMount?: boolean } = {},
) => {
  const request = chartDataRequest(read);
  const body = request ?? { tableName: read.tableName };
  const { tableName, columns, join, filters, aggregation } = body;

  // Which columns a read returns, as opposed to which rows: a new filter or order keeps it.
  const readShape = JSON.stringify([experimentId, tableName, columns, aggregation, join]);
  const freshness = relativeFilterQueryOptions(filters, STALE_TIME);

  const { data, isLoading, isPlaceholderData, error } = useQuery(
    orpc.experiments.queryExperimentData.queryOptions({
      input: {
        params: { id: experimentId },
        body,
      },
      ...freshness,
      meta: { ...freshness.meta, readShape, secondaryTableName: join?.tableName },
      // A new filter is a new cache key. Without this the chart drops to its loading state and
      // Plotly rebuilds it from scratch when the rows land; the previous rows stay drawn instead.
      // Held only while the read's columns are unchanged, so a chart never draws columns it did
      // not ask for.
      placeholderData: (previous, previousQuery) =>
        previousQuery?.meta?.readShape === readShape ? previous : undefined,
      enabled: enabled && request !== null,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      retryOnMount,
      retry: shouldRetryQuery,
    }),
  );

  const tableData = data?.[0];

  const remappedData = useMemo(() => {
    if (!tableData?.data) {
      return undefined;
    }
    const aliasMap = buildAliasMap(aggregation);
    const renamed = Object.entries(aliasMap).filter(([alias, original]) => alias !== original);
    const structColumns = tableData.data.columns.filter(isDisplayStructColumn);
    if (renamed.length === 0 && structColumns.length === 0) {
      return tableData.data;
    }

    const rows = tableData.data.rows.map((row: Record<string, unknown>) => {
      const out: Record<string, unknown> = { ...row };
      for (const [alias, original] of renamed) {
        if (alias in row) {
          out[original] = row[alias];
          delete out[alias];
        }
      }
      for (const col of structColumns) {
        out[col.name] =
          col.type_text === WellKnownColumnTypes.DEVICE
            ? deviceDisplayName(row[col.name])
            : contributorDisplayName(row[col.name]);
      }
      return out;
    });
    const columns = tableData.data.columns.map((col) => ({
      ...col,
      name: aliasMap[col.name] ?? col.name,
    }));
    return { ...tableData.data, columns, rows };
  }, [tableData, aggregation]);

  return {
    data: remappedData,
    tableInfo: tableData
      ? {
          name: tableData.name,
          catalog_name: tableData.catalog_name,
          schema_name: tableData.schema_name,
          totalRows: tableData.totalRows,
        }
      : undefined,
    isLoading,
    isRefreshing: isPlaceholderData,
    error,
  };
};
