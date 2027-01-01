import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo } from "react";
import {
  countMeasurementsByStatus,
  getMeasurementsByStatus,
  getMeasurementsList,
} from "~/shared/db/measurements-storage";
import type {
  MeasurementCounts,
  MeasurementListRow,
  MeasurementsCursor,
} from "~/shared/db/measurements-storage";

import { queryKeys, statusesForFilter } from "../services/measurement-list-cache";
import type {
  MeasurementFilter,
  MeasurementItem,
  MeasurementPage,
} from "../services/measurement-list-cache";
import { readState } from "../utils/read-state";

export type { MeasurementStatus } from "~/shared/db/measurements-storage";
export type { MeasurementFilter, MeasurementItem } from "../services/measurement-list-cache";

const PAGE_SIZE = 50;

const EMPTY_COUNTS: MeasurementCounts = {
  pending: 0,
  failed: 0,
  successful: 0,
};

function toPage<Next>(rows: MeasurementListRow[], next: () => Next): MeasurementPage<Next> {
  return {
    rows: rows.map((r) => ({ ...r, key: r.id })),
    next: rows.length < PAGE_SIZE ? undefined : next(),
  };
}

const nextOf = <Next>(page: MeasurementPage<Next>) => page.next;

/**
 * Reads everything about the readings again, and then the page that failed.
 * Loaded rows missed every settle since the error, so that page alone is not enough.
 */
function useRetry(query: { isFetchNextPageError: boolean; fetchNextPage: () => unknown }) {
  const queryClient = useQueryClient();
  const { isFetchNextPageError, fetchNextPage } = query;
  return useCallback(() => {
    void queryClient
      .invalidateQueries({ queryKey: queryKeys.root }, { throwOnError: true })
      .then(() => (isFetchNextPageError ? fetchNextPage() : undefined))
      .catch(() => undefined);
  }, [queryClient, isFetchNextPageError, fetchNextPage]);
}

// A row that settled after it was loaded comes back with the uploaded rows.
function withoutRepeats(rows: MeasurementItem[]): MeasurementItem[] {
  const seen = new Set<string>();
  const unique = rows.filter((row) => !seen.has(row.key) && seen.add(row.key));
  return unique.length === rows.length ? rows : unique;
}

export function useAllMeasurements(filter: MeasurementFilter = "all") {
  const queryClient = useQueryClient();

  // Paginated lean fetch — first page (~1 ms locally) renders immediately.
  // `refetchOnMount: true` is safe now that the queryFn no longer decompresses.
  const listQuery = useInfiniteQuery({
    queryKey: queryKeys.list(filter),
    queryFn: async ({ pageParam }) => {
      const rows = await getMeasurementsByStatus(statusesForFilter(filter), {
        limit: PAGE_SIZE,
        after: pageParam,
      });
      return toPage<MeasurementsCursor>(rows, () => {
        const { status, timestamp, id } = rows[rows.length - 1];
        return { status, timestamp, id };
      });
    },
    initialPageParam: undefined as MeasurementsCursor | undefined,
    getNextPageParam: nextOf,
    networkMode: "always",
    refetchOnMount: true,
  });

  // Memoize the flattened page list so referentially-stable consumers
  // (FlatList, memoized child rows) don't re-render every parent render.
  const measurements = useMemo(
    () => withoutRepeats(listQuery.data?.pages.flatMap((page) => page.rows) ?? []),
    [listQuery.data?.pages],
  );

  // Every loaded row can upload and leave the list while more wait behind them.
  // An empty list has no end to scroll to, so it goes on by itself.
  const { fetchNextPage, hasNextPage, isFetching } = listQuery;
  const { isLoading, isError } = readState(listQuery);
  const isEmptied = measurements.length === 0 && hasNextPage;
  useEffect(() => {
    if (isEmptied && !isFetching && !isError) void fetchNextPage();
  }, [isEmptied, isFetching, isError, fetchNextPage]);

  // Stable identity: row-action callbacks hang off this, and a new closure
  // per render would break the memo on every visible row.
  const invalidate = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.root });
  }, [queryClient]);

  return {
    measurements,
    isLoading: isLoading || isEmptied,
    isError,
    retry: useRetry(listQuery),
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage: listQuery.isFetchingNextPage,
    invalidate,
  };
}

/** Every reading of one experiment that is still on this phone, newest first. */
export function useExperimentMeasurementsOnPhone(experimentId: string) {
  const query = useInfiniteQuery({
    queryKey: queryKeys.experimentList(experimentId),
    queryFn: async ({ pageParam }) => {
      const rows = await getMeasurementsList(statusesForFilter("all"), {
        limit: PAGE_SIZE,
        offset: pageParam,
        experimentId,
      });
      return toPage(rows, () => pageParam + PAGE_SIZE);
    },
    initialPageParam: 0,
    getNextPageParam: nextOf,
    networkMode: "always",
    refetchOnMount: true,
  });

  const measurements = useMemo(
    () => query.data?.pages.flatMap((page) => page.rows) ?? [],
    [query.data?.pages],
  );

  return {
    measurements,
    ...readState(query),
    retry: useRetry(query),
    fetchNextPage: query.fetchNextPage,
    hasNextPage: query.hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
  };
}

export type ExperimentMeasurementsOnPhone = ReturnType<typeof useExperimentMeasurementsOnPhone>;

// Counts live in their own subscription, separate from the list query, so the
// components that show them (the toolbar badges) re-render on settle ticks
// WITHOUT dragging the heavy Recent list + FlashList subtree into every
// re-render. See OJD-1470.
export function useMeasurementCounts() {
  const query = useQuery({
    queryKey: queryKeys.counts,
    queryFn: countMeasurementsByStatus,
    networkMode: "always",
    refetchOnMount: true,
  });
  const counts = query.data ?? EMPTY_COUNTS;
  return {
    /** Undefined until they are read. The sums below are zero until then. */
    counts: query.data,
    isError: readState(query).isError,
    syncedCount: counts.successful,
    unsyncedCount: counts.pending + counts.failed,
    totalCount: counts.pending + counts.failed + counts.successful,
  };
}

// Boolean "is there anything at all" selector. `select` returns a primitive,
// so React Query only notifies when it FLIPS — pending→successful settles keep
// the total constant, so the subscriber never re-renders on a tick.
export function useHasAnyMeasurements(): boolean {
  return (
    useQuery({
      queryKey: queryKeys.counts,
      queryFn: countMeasurementsByStatus,
      select: (c) => c.pending + c.failed + c.successful > 0,
      networkMode: "always",
      refetchOnMount: true,
    }).data ?? false
  );
}

// One-shot lean fetch for callers that only need the first N rows (e.g. the
// home screen preview card). Avoids the full infinite query so the home
// screen doesn't pay for pagination or burst refetches. Shares the
// `["measurements"]` key root so invalidations still refresh it.
export function useTopMeasurements(n: number) {
  const query = useQuery({
    queryKey: queryKeys.top(n),
    queryFn: async () => {
      const rows = await getMeasurementsList(statusesForFilter("all"), {
        limit: n,
        offset: 0,
      });
      return rows.map((r) => ({ ...r, key: r.id }));
    },
    networkMode: "always",
    refetchOnMount: true,
  });

  return { measurements: query.data ?? [] };
}
