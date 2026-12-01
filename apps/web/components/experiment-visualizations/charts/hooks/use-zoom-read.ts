"use client";

import { shouldRetryQuery } from "@/util/query-retry";
import { relativeFilterQueryOptions } from "@/util/relative-filter-query-options";
import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import type { UseQueryResult } from "@tanstack/react-query";
import { useMemo } from "react";
import { orpc } from "~/lib/orpc";

import { MAX_AGGREGATION_FUNCTIONS } from "@repo/api/domains/experiment/data/experiment-data.schema";
import type {
  ExperimentAggregationItem,
  ExperimentDataAggregation,
  ExperimentDataFilter,
  ExperimentDataResponse,
} from "@repo/api/domains/experiment/data/experiment-data.schema";

import { useExperimentVisualizationData } from "../../../../hooks/experiment/useExperimentVisualizationData/useExperimentVisualizationData";
import { axisPosition } from "../cartesian/series-reduction";
import type { AxisRange } from "../cartesian/series-reduction";
import { BUCKETED_ROWS, WINDOW_BUCKETS } from "../cartesian/zoom-read-plan";
import type { AxisScale } from "../cartesian/zoom-read-plan";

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
  /** How many table rows the drawing stands for. */
  total: number | undefined;
  isBucketed: boolean;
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
  const windowFilters = window ? [...(filters ?? []), windowFilter(xColumn, scale, window)] : [];

  // More series than one read's aggregates can hold are read in runs over the same buckets.
  const chunks = useMemo(() => seriesChunks(yColumns), [yColumns]);
  const buckets = useQueries({
    queries: chunks.map((chunk) =>
      orpc.experiments.queryExperimentData.queryOptions({
        input: {
          params: { id: experimentId },
          body: {
            tableName,
            filters: filtersParam(windowFilters),
            aggregation: window
              ? bucketAggregation(xColumn, scale, chunk, splitColumns, window)
              : undefined,
          },
        },
        enabled: enabled && window !== undefined,
        placeholderData: keepPreviousData,
        ...relativeFilterQueryOptions(windowFilters, STALE_TIME),
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        retry: shouldRetryQuery,
      }),
    ),
    combine: bucketAnswers,
  });

  const bucketRows = useMemo(
    () => mergedBuckets(buckets.answers, xColumn, splitColumns),
    [buckets.answers, xColumn, splitColumns],
  );
  const total = bucketRows?.reduce((sum, row) => sum + Number(row.rows), 0);
  // While a new window's counts are loading, the previous window's stand in for the drawing, but
  // they say nothing about how many rows the new window holds.
  const fitsOneRead = !buckets.isPlaceholderData && total !== undefined && total <= BUCKETED_ROWS;

  const windowRead = useExperimentVisualizationData(
    experimentId,
    {
      tableName,
      columns: input.readColumns,
      filters: windowFilters,
      orderBy: xColumn,
      orderDirection: "ASC",
    },
    enabled && fitsOneRead,
  );

  const drawnBuckets = useMemo(
    () => (bucketRows ? bucketsToRows(bucketRows, xColumn, yColumns, splitColumns) : undefined),
    [bucketRows, xColumn, yColumns, splitColumns],
  );

  const windowRows = fitsOneRead ? windowRead.data?.rows : undefined;
  return {
    rows: windowRows ?? drawnBuckets,
    total,
    isBucketed: windowRows === undefined && drawnBuckets !== undefined,
    error: extent.error ?? buckets.error ?? windowRead.error,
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
  return Number.isFinite(start) && Number.isFinite(end) && start < end ? [start, end] : undefined;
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

function seriesChunks(yColumns: string[]): SeriesChunk[] {
  const chunks: SeriesChunk[] = [];
  for (let offset = 0; offset < Math.max(yColumns.length, 1); offset += SERIES_PER_READ) {
    chunks.push({ offset, columns: yColumns.slice(offset, offset + SERIES_PER_READ) });
  }
  return chunks;
}

function bucketAnswers<TError>(results: UseQueryResult<ExperimentDataResponse, TError>[]) {
  return {
    answers: results.map((result) => result.data?.[0]?.data?.rows),
    isPlaceholderData: results.some((result) => result.isPlaceholderData),
    error: results.find((result) => result.error)?.error ?? null,
  };
}

/** Every run's answer joined by bucket and split, as one read of all the series returns it. */
function mergedBuckets(
  answers: (Record<string, unknown>[] | undefined)[],
  xColumn: string,
  splitColumns: string[],
): Record<string, unknown>[] | undefined {
  if (answers.length === 1) {
    return answers[0];
  }
  if (answers.some((rows) => rows === undefined)) {
    return undefined;
  }

  const byBucket = new Map<string, Record<string, unknown>>();
  for (const row of answers.flatMap((rows) => rows ?? [])) {
    const key = JSON.stringify([
      row[`${xColumn}_bucket`],
      ...splitColumns.map((column) => row[column]),
    ]);
    byBucket.set(key, { ...byBucket.get(key), ...row });
  }
  return [...byBucket.values()];
}

function bucketAggregation(
  xColumn: string,
  scale: AxisScale,
  { offset, columns }: SeriesChunk,
  splitColumns: string[],
  [from, to]: AxisRange,
): ExperimentDataAggregation {
  return {
    groupBy: [
      {
        column: xColumn,
        widthBucket: { origin: from, width: (to - from) / WINDOW_BUCKETS, scale },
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
