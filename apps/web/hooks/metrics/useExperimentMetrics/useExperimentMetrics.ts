"use client";

import { useExperimentTableChanges } from "@/hooks/experiment/useExperimentTableChanges/useExperimentTableChanges";
import { experimentTablesListingQuery } from "@/hooks/experiment/useExperimentTables/experiment-tables-query";
import { useIsIdle } from "@/hooks/useIsIdle";
import { orpc } from "@/lib/orpc";
import { focusManager, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useSyncExternalStore } from "react";

import { ExperimentTableName } from "@repo/api/domains/experiment/data/experiment-data.schema";

function subscribeToFocus(onChange: () => void): () => void {
  return focusManager.subscribe(onChange);
}

function isFocused(): boolean {
  return focusManager.isFocused();
}

const ignoreOpenChange = () => undefined;

/**
 * One experiment's own measurement activity, gated by its read check. Where the store answers the
 * experiment's tables, the store's change stream is followed while the page is visible and in use,
 * and the activity is fetched again whenever the measurements table moves. Figures the warehouse
 * answers are hourly, so those are left as loaded.
 */
export function useExperimentMetrics(experimentId: string) {
  const queryClient = useQueryClient();

  const { data: listing } = useQuery(experimentTablesListingQuery(orpc, experimentId));
  const isStoreListing = listing?.headers["x-data-source"] === "store";
  const isVisible = useSyncExternalStore(subscribeToFocus, isFocused, () => true);
  const isIdle = useIsIdle();
  const isListening = isStoreListing && isVisible && !isIdle;
  useExperimentTableChanges(experimentId, isListening, ignoreOpenChange);

  const measurements = listing?.body.find(
    (table) => table.identifier === ExperimentTableName.RAW_DATA,
  );
  const version =
    measurements === undefined
      ? undefined
      : `${measurements.totalRows}|${measurements.contentRevision ?? ""}`;

  const shownVersion = useRef(version);
  useEffect(() => {
    const hasMoved =
      isStoreListing && shownVersion.current !== undefined && version !== shownVersion.current;
    shownVersion.current = version;
    if (hasMoved) {
      void queryClient.invalidateQueries({
        queryKey: orpc.metrics.getScopedMetrics.key({
          input: { scope: "experiment", experimentId },
        }),
      });
    }
  }, [version, isStoreListing, experimentId, queryClient]);

  return useQuery(
    orpc.metrics.getScopedMetrics.queryOptions({
      input: { scope: "experiment", experimentId },
    }),
  );
}
