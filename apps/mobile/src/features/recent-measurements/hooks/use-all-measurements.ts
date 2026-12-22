import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import {
  countMeasurementsByStatus,
  getMeasurementsByStatus,
  getMeasurementsList,
} from "~/shared/db/measurements-storage";
import type { MeasurementCounts, MeasurementsCursor } from "~/shared/db/measurements-storage";

import { queryKeys, statusesForFilter } from "../services/measurement-list-cache";
import type { MeasurementFilter, MeasurementItem } from "../services/measurement-list-cache";

export type { MeasurementStatus } from "~/shared/db/measurements-storage";
export type { MeasurementFilter, MeasurementItem } from "../services/measurement-list-cache";

const PAGE_SIZE = 50;

const EMPTY_COUNTS: MeasurementCounts = {
  pending: 0,
  failed: 0,
  successful: 0,
};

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
      return rows.map((r) => ({ ...r, key: r.id }));
    },
    initialPageParam: undefined as MeasurementsCursor | undefined,
    getNextPageParam: (lastPage) => {
      if (!lastPage || lastPage.length < PAGE_SIZE) return undefined;
      const { status, timestamp, id } = lastPage[lastPage.length - 1];
      return { status, timestamp, id };
    },
    networkMode: "always",
    refetchOnMount: true,
  });

  // Memoize the flattened page list so referentially-stable consumers
  // (FlatList, memoized child rows) don't re-render every parent render.
  const measurements = useMemo(
    () => withoutRepeats(listQuery.data?.pages.flat() ?? []),
    [listQuery.data?.pages],
  );

  // Stable identity: row-action callbacks hang off this, and a new closure
  // per render would break the memo on every visible row.
  const invalidate = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.root });
  }, [queryClient]);

  return {
    measurements,
    fetchNextPage: listQuery.fetchNextPage,
    hasNextPage: listQuery.hasNextPage,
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
      return rows.map((r) => ({ ...r, key: r.id }));
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage, _allPages, lastPageParam) =>
      lastPage.length < PAGE_SIZE ? undefined : lastPageParam + PAGE_SIZE,
    networkMode: "always",
    refetchOnMount: true,
  });

  const measurements = useMemo(() => query.data?.pages.flat() ?? [], [query.data?.pages]);

  return {
    measurements,
    isLoading: query.isLoading,
    fetchNextPage: query.fetchNextPage,
    hasNextPage: query.hasNextPage,
    isFetchingNextPage: query.isFetchingNextPage,
  };
}

// Counts live in their own subscription, separate from the list query, so the
// components that show them (the toolbar badges) re-render on settle ticks
// WITHOUT dragging the heavy Recent list + FlashList subtree into every
// re-render. See OJD-1470.
export function useMeasurementCounts() {
  const { data: counts = EMPTY_COUNTS } = useQuery({
    queryKey: queryKeys.counts,
    queryFn: countMeasurementsByStatus,
    networkMode: "always",
    refetchOnMount: true,
  });
  return {
    counts,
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
