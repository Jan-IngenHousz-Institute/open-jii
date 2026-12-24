"use client";

import { shouldRetryQuery } from "@/util/query-retry";
import { relativeFilterQueryOptions } from "@/util/relative-filter-query-options";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { orpc } from "~/lib/orpc";

import { MAX_AGGREGATION_FUNCTIONS } from "@repo/api/domains/experiment/data/experiment-data.schema";
import type {
  ExperimentAggregationItem,
  ExperimentDataAggregation,
  ExperimentDataFilter,
  ExperimentDataResponse,
} from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { AxisScale } from "@repo/api/domains/experiment/visualizations/chart-buckets";

import { useExperimentVisualizationData } from "../../../../hooks/experiment/useExperimentVisualizationData/useExperimentVisualizationData";
import { axisPosition } from "../cartesian/series-reduction";
import type { AxisRange } from "../cartesian/series-reduction";
import { BUCKETED_ROWS, WINDOW_BUCKETS } from "../cartesian/zoom-read-plan";
import { truncationOf } from "./use-chart-data";
import type { ChartTruncation } from "./use-chart-data";

const STALE_TIME = 2 * 60 * 1000;

/** Series one bucket read holds: a low and a high each, beside x_from, x_to and rows. */
const SERIES_PER_READ = Math.floor((MAX_AGGREGATION_FUNCTIONS - 3) / 2);

/** A run of the chart's series, numbered from `offset` so each keeps its own aliases. */
interface SeriesChunk {
  offset: number;
  columns: string[];
}

export interface ZoomReadInput {
  experimentId: string;
  tableName: string;
  filters: ExperimentDataFilter[] | undefined;
  xColumn: string;
  scale: AxisScale;
  yColumns: string[];
  splitColumns: string[];
  readColumns: string[];
  window: AxisRange | undefined;
  enabled: boolean;
}

export interface ZoomRead {
  /** Rows to draw in place of the chart's own read, once the first answer is in. */
  rows: Record<string, unknown>[] | undefined;
  /** The extent found no x value to draw at, so no rows will come. */
  hasNoRange: boolean;
  /** How many table rows the drawing stands for. */
  total: number | undefined;
  isBucketed: boolean;
  /** Drawn from buckets the backend cut short; their counts are buckets, so none are given. */
  isPartial: boolean;
  /** How many of a window's rows a cut-short read of them holds. */
  truncation: ChartTruncation | undefined;
  error: unknown;
}

/**
 * Reads for a series with more rows than a plot has pixels. The visible window comes back as the
 * lowest and highest value per bucket, one bucket per pixel column, so the whole series draws
 * faithfully; once the window holds few enough rows to draw each one, its rows come back instead.
 */
export function useZoomRead(input: ZoomReadInput): ZoomRead {
  const { experimentId, tableName, filters, xColumn, scale, yColumns, splitColumns, enabled } =
    input;

  const extent = useQuery(
    orpc.experiments.queryExperimentData.queryOptions({
      input: {
        params: { id: experimentId },
        body: {
          tableName,
          filters: filtersParam(filters),
          aggregation: {
            functions: [
              { column: xColumn, function: "min", alias: "x_from" },
              { column: xColumn, function: "max", alias: "x_to" },
            ],
          },
        },
      },
      enabled,
      ...relativeFilterQueryOptions(filters, STALE_TIME),
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      retry: shouldRetryQuery,
    }),
  );

  const extentRow = extent.data?.[0]?.data?.rows[0];
  const fullRange = extentRow ? rangeOf(extentRow.x_from, extentRow.x_to) : undefined;
  const window = input.window ?? fullRange;
  const hasNoRange = extent.isSuccess && window === undefined;
  // Unzoomed, the extent's lower bound alone keeps rows with no x out; its millisecond upper bound
  // would cut finer timestamps at the top.
  const xFilter = input.window
    ? windowFilter(xColumn, scale, input.window)
    : fullRange && extentFilter(xColumn, scale, fullRange[0]);
  const windowFilters = xFilter ? [...(filters ?? []), xFilter] : [];

  const bucketInput = (chunk: SeriesChunk) => ({
    params: { id: experimentId },
    body: {
      tableName,
      filters: filtersParam(windowFilters),
      aggregation: window
        ? bucketAggregation(xColumn, scale, chunk, splitColumns, window)
        : undefined,
    },
  });
  // One query for every series, so a new window keeps the last drawing; more series than one
  // read's aggregates can hold are sent in runs over the same buckets and merged.
  const chunks = seriesChunks(yColumns);
  // Buckets name each series by its position, so a drawing stands in only for the same series.
  const seriesShape = JSON.stringify([
    experimentId,
    tableName,
    xColumn,
    scale,
    yColumns,
    splitColumns,
  ]);
  const freshness = relativeFilterQueryOptions(windowFilters, STALE_TIME);
  const bucketOptions = orpc.experiments.queryExperimentData.queryOptions({
    input: bucketInput({ offset: 0, columns: yColumns }),
    enabled: enabled && window !== undefined,
    ...freshness,
    meta: { ...freshness.meta, seriesShape },
    placeholderData: (previous, previousQuery) =>
      previousQuery?.meta?.seriesShape === seriesShape ? previous : undefined,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: shouldRetryQuery,
  });
  const readChunks = async ({ signal }: { signal: AbortSignal }) => {
    const read = (chunk: SeriesChunk) =>
      orpc.experiments.queryExperimentData.call(bucketInput(chunk), { signal });
    return mergedChunks(await Promise.all(chunks.map(read)), xColumn, splitColumns);
  };
  const buckets = useQuery({
    ...bucketOptions,
    ...(chunks.length > 1 ? { queryFn: readChunks } : {}),
  });

  const bucketRows = buckets.data?.[0]?.data?.rows;
  const total = bucketRows?.reduce((sum, row) => sum + Number(row.rows), 0);
  // While a new window's counts are loading, the previous window's stand in for the drawing, but
  // they say nothing about how many rows the new window holds.
  const fitsOneRead = !buckets.isPlaceholderData && total !== undefined && total <= BUCKETED_ROWS;
  const readsWindow = enabled && fitsOneRead;

  const windowRead = useExperimentVisualizationData(
    experimentId,
    {
      tableName,
      columns: input.readColumns,
      filters: windowFilters,
      orderBy: xColumn,
      orderDirection: "ASC",
    },
    readsWindow,
  );

  const drawnBuckets = useMemo(
    () => (bucketRows ? bucketsToRows(bucketRows, xColumn, yColumns, splitColumns) : undefined),
    [bucketRows, xColumn, yColumns, splitColumns],
  );

  const windowRows = fitsOneRead ? windowRead.data?.rows : undefined;
  const isBucketed = windowRows === undefined && drawnBuckets !== undefined;
  return {
    // A disabled bucket read still hands back the previous drawing as its placeholder.
    rows: hasNoRange ? undefined : (windowRows ?? drawnBuckets),
    hasNoRange,
    total,
    isBucketed,
    isPartial: isBucketed && buckets.data?.[0]?.data?.truncated === true,
    truncation: isBucketed ? undefined : truncationOf(windowRead.data),
    // A disabled read still reports the cached failure of whichever read shares its key.
    error: extent.error ?? buckets.error ?? (readsWindow ? windowRead.error : null),
  };
}

function filtersParam(
  filters: ExperimentDataFilter[] | undefined,
): ExperimentDataFilter[] | undefined {
  return filters && filters.length > 0 ? filters : undefined;
}

function rangeOf(from: unknown, to: unknown): AxisRange | undefined {
  const start = axisPosition(typeof from === "string" || typeof from === "number" ? from : null);
  const end = axisPosition(typeof to === "string" || typeof to === "number" ? to : null);
  return Number.isFinite(start) && Number.isFinite(end) && start <= end ? [start, end] : undefined;
}

function windowFilter(
  xColumn: string,
  scale: AxisScale,
  [from, to]: AxisRange,
): ExperimentDataFilter {
  const value =
    scale === "time" ? [new Date(from).toISOString(), new Date(to).toISOString()] : [from, to];
  return { column: xColumn, operator: "between", value };
}

function extentFilter(xColumn: string, scale: AxisScale, from: number): ExperimentDataFilter {
  const value = scale === "time" ? new Date(from).toISOString() : from;
  return { column: xColumn, operator: "greater_than_or_equal", value };
}

function seriesChunks(yColumns: string[]): SeriesChunk[] {
  const chunks: SeriesChunk[] = [];
  for (let offset = 0; offset < Math.max(yColumns.length, 1); offset += SERIES_PER_READ) {
    chunks.push({ offset, columns: yColumns.slice(offset, offset + SERIES_PER_READ) });
  }
  return chunks;
}

/** Every run's answer joined by bucket and split, as one read of all the series returns it. */
function mergedChunks(
  answers: ExperimentDataResponse[],
  xColumn: string,
  splitColumns: string[],
): ExperimentDataResponse {
  // Runs answered a moment apart can straddle new rows. Failing hands the read to the query's own
  // retry, and the last drawing stays until the runs agree.
  const snapshots = answers.map((answer) => bucketSnapshot(answer, xColumn, splitColumns));
  const isOneSnapshot = snapshots.every((snapshot) => snapshot === snapshots[0]);
  if (!isOneSnapshot) {
    throw new Error("The bucket read's runs answered from different rows");
  }

  const byBucket = new Map<string, Record<string, unknown>>();
  for (const row of answers.flatMap((answer) => answer[0]?.data?.rows ?? [])) {
    const key = bucketKey(row, xColumn, splitColumns);
    byBucket.set(key, { ...byBucket.get(key), ...row });
  }
  const isTruncated = answers.some((answer) => answer[0]?.data?.truncated === true);
  return answers[0].map((table) => ({
    ...table,
    data: table.data && { ...table.data, rows: [...byBucket.values()], truncated: isTruncated },
  }));
}

function bucketKey(row: Record<string, unknown>, xColumn: string, splitColumns: string[]) {
  return JSON.stringify([row[`${xColumn}_bucket`], ...splitColumns.map((column) => row[column])]);
}

/** What every run of one read shares: its buckets with their bounds and row counts, and totals. */
function bucketSnapshot(answer: ExperimentDataResponse, xColumn: string, splitColumns: string[]) {
  const buckets = (answer[0]?.data?.rows ?? []).map((row) =>
    JSON.stringify([bucketKey(row, xColumn, splitColumns), row.x_from, row.x_to, row.rows]),
  );
  return JSON.stringify([answer[0]?.data?.totalRows, answer[0]?.filterEvaluatedAt, buckets.sort()]);
}

function bucketAggregation(
  xColumn: string,
  scale: AxisScale,
  { offset, columns }: SeriesChunk,
  splitColumns: string[],
  [from, to]: AxisRange,
): ExperimentDataAggregation {
  // A window of one x value is one bucket at any width, and the API takes only positive widths.
  const width = to > from ? (to - from) / WINDOW_BUCKETS : 1;

  return {
    groupBy: [
      {
        column: xColumn,
        widthBucket: { origin: from, width, scale },
      },
      ...splitColumns.map((column) => ({ column })),
    ],
    functions: [
      { column: xColumn, function: "min", alias: "x_from" },
      { column: xColumn, function: "max", alias: "x_to" },
      ...columns.flatMap((column, index): ExperimentAggregationItem[] => [
        { column, function: "min", alias: `y${offset + index}_low` },
        { column, function: "max", alias: `y${offset + index}_high` },
      ]),
      { column: "*", function: "count", alias: "rows" },
    ],
  };
}

/**
 * Two rows per bucket in the chart's own column names: the lowest values where the bucket starts
 * and the highest where it ends, so a line through them covers every value the bucket held.
 */
function bucketsToRows(
  rows: Record<string, unknown>[],
  xColumn: string,
  yColumns: string[],
  splitColumns: string[],
): Record<string, unknown>[] {
  const ordered = [...rows].sort(
    (a, b) => axisPosition(cellOf(a.x_from)) - axisPosition(cellOf(b.x_from)),
  );

  return ordered.flatMap((row) => {
    const splits = Object.fromEntries(splitColumns.map((column) => [column, row[column]]));
    const low = Object.fromEntries(yColumns.map((column, i) => [column, row[`y${i}_low`]]));
    const high = Object.fromEntries(yColumns.map((column, i) => [column, row[`y${i}_high`]]));
    return [
      { ...splits, ...low, [xColumn]: row.x_from },
      { ...splits, ...high, [xColumn]: row.x_to },
    ];
  });
}

function cellOf(value: unknown): string | number | null {
  return typeof value === "string" || typeof value === "number" ? value : null;
}
