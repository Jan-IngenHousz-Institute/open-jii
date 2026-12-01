"use client";

import { useExperimentTableChanges } from "@/hooks/experiment/useExperimentTableChanges/useExperimentTableChanges";
import { experimentTablesListingQuery } from "@/hooks/experiment/useExperimentTables/experiment-tables-query";
import { useIsIdle } from "@/hooks/useIsIdle";
import { useIsVisible } from "@/hooks/useIsVisible";
import { orpc } from "@/lib/orpc";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { ExperimentTableName } from "@repo/api/domains/experiment/data/experiment-data.schema";
import type { ExperimentTableMetadata } from "@repo/api/domains/experiment/data/experiment-data.schema";

/**
 * One fetch per gap however busy the experiment, so overviews in several tabs behind one address
 * stay far inside the per-address request limit in front of the backend.
 */
const REFRESH_GAP_MS = 30_000;

/**
 * The backend serves figures for half a minute after counting them and counts again within a
 * minute, so a change is fetched once more this long after, which is sure to show it.
 */
const SETTLE_MS = 60_000;

/** While the store's change stream is refused or down. */
const POLL_MS = 60_000;

/** The measurements table's count and content, or null for a listing without one yet. */
function measurementsVersion(tables: ExperimentTableMetadata[]): string | null {
  const measurements = tables.find((table) => table.identifier === ExperimentTableName.RAW_DATA);
  return measurements === undefined
    ? null
    : `${measurements.totalRows}|${measurements.contentRevision ?? ""}`;
}

/**
 * One experiment's own measurement activity, gated by its read check. Where the store answers the
 * experiment's tables, the activity follows the store's change stream while the tab is visible and
 * in use, fetched again when the measurements table moves, or every minute while the stream is
 * refused. Figures the warehouse answers are hourly, so those are left as loaded.
 */
export function useExperimentMetrics(experimentId: string) {
  const queryClient = useQueryClient();
  const [isStreamOpen, setIsStreamOpen] = useState(false);

  const { data: listing } = useQuery(experimentTablesListingQuery(orpc, experimentId));
  const isStoreListing = listing?.headers["x-data-source"] === "store";
  const isVisible = useIsVisible();
  const isIdle = useIsIdle();
  const isListening = isStoreListing && isVisible && !isIdle;
  useExperimentTableChanges(experimentId, isListening, setIsStreamOpen);

  const isPolling = isListening && !isStreamOpen;
  const metrics = useQuery(
    orpc.metrics.getScopedMetrics.queryOptions({
      input: { scope: "experiment", experimentId },
      refetchInterval: isPolling ? POLL_MS : false,
    }),
  );
  const fetchedAt = metrics.dataUpdatedAt;

  const version = listing === undefined ? undefined : measurementsVersion(listing.body);
  // What the figures shown were fetched for, which a hidden or idle spell leaves in place.
  const fetchedFor = useRef(version);
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    // A listing without the measurements table is a version too, so its first rows move it.
    const isFirstListing = fetchedFor.current === undefined;
    if (isFirstListing) {
      fetchedFor.current = version;
    }
    const hasMoved = isListening && version !== fetchedFor.current;
    if (!hasMoved) {
      return;
    }

    const refetch = () =>
      void queryClient.invalidateQueries({
        queryKey: orpc.metrics.getScopedMetrics.key({
          input: { scope: "experiment", experimentId },
        }),
      });
    // A move inside the gap is held to its end, so a burst's last one lands.
    const timer = setTimeout(
      () => {
        fetchedFor.current = version;
        refetch();
        clearTimeout(settle.current);
        settle.current = setTimeout(refetch, SETTLE_MS);
      },
      Math.max(fetchedAt + REFRESH_GAP_MS - Date.now(), 0),
    );
    return () => clearTimeout(timer);
  }, [version, isListening, fetchedAt, experimentId, queryClient]);

  useEffect(() => () => clearTimeout(settle.current), []);

  return metrics;
}
