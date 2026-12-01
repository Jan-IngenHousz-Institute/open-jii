import { useExperimentTableChanges } from "@/hooks/experiment/useExperimentTableChanges/useExperimentTableChanges";
import { useIsIdle } from "@/hooks/useIsIdle";
import { orpc } from "@/lib/orpc";
import { focusManager, useIsFetching, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Query, QueryClient, QueryFilters } from "@tanstack/react-query";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { z } from "zod";

import { zExperimentTableHeldVersion } from "@repo/api/domains/experiment/data/experiment-data.schema";
import type {
  ExperimentTableHeldVersion,
  ExperimentTableMetadata,
} from "@repo/api/domains/experiment/data/experiment-data.schema";

const POLL_MS = 30_000;
/** The backend holds a warehouse listing this long, so an earlier refetch gets the same answer. */
const BACKEND_CACHE_MS = 15_000;
const BEHIND_AFTER_MS = 2 * 60_000;
/** Keeps a page under steady ingest inside the backend's per-address request limit. */
const REFRESH_GAP_MS = 5_000;
/**
 * A read a server answered from a version other than the one the list holds is asked again at
 * most this many times: this long after the version was asked for, then after twice the last wait.
 */
const FOLLOW_UPS = 3;
const FOLLOW_UP_MS = 2_000;

export type DataFreshnessStatus = "live" | "paused" | "behind";

interface RefreshedTable {
  table: ExperimentTableMetadata;
  at: number;
  /** How many of the version's follow-ups have run. */
  followUps: number;
}

const zAnswered = z.object({ versions: z.array(zExperimentTableHeldVersion) });
const zPages = z.object({ pages: z.array(z.unknown()) });

function newestOf(
  tables: ExperimentTableMetadata[],
  tableNames: string[] | undefined,
): string | null {
  const times = tables
    .filter((table) => tableNames === undefined || tableNames.includes(table.identifier))
    .flatMap((table) => (table.latestRowAt ? [table.latestRowAt] : []));
  return times.length > 0 ? times.reduce((a, b) => (a > b ? a : b)) : null;
}

function versionOf(table: ExperimentTableHeldVersion): string {
  return `${table.totalRows}|${table.latestRowAt}|${table.schemaRevision}|${table.contentRevision ?? ""}`;
}

/** The versions a table read's answer came from, whether rows, a column list or pages of values. */
function answeredFrom(data: unknown): ExperimentTableHeldVersion[] {
  const pages = zPages.safeParse(data);
  const parts: unknown[] = Array.isArray(data) ? data : pages.success ? pages.data.pages : [data];
  return parts.flatMap((part) => zAnswered.safeParse(part).data?.versions ?? []);
}

/** The table's reads, settled since `since`, that a server answered from another version. */
function answeredElsewhere(
  experimentId: string,
  table: ExperimentTableMetadata,
  since: number,
): QueryFilters {
  const isElsewhere = (query: Query) =>
    query.state.fetchStatus === "idle" &&
    query.state.dataUpdatedAt >= since &&
    answeredFrom(query.state.data).some(
      (version) =>
        version.identifier === table.identifier && versionOf(version) !== versionOf(table),
    );
  return {
    queryKey: orpc.experiments.key({ input: { id: experimentId } }),
    type: "active",
    predicate: isElsewhere,
  };
}

/** Columns follow a new schema by their own key, so a change refreshes rows and values. */
function refreshTable(
  queryClient: QueryClient,
  experimentId: string,
  table: ExperimentTableMetadata,
): void {
  void queryClient.invalidateQueries({
    queryKey: orpc.experiments.getExperimentData.key({
      input: { id: experimentId, tableName: table.identifier },
    }),
  });

  void queryClient.invalidateQueries({
    queryKey: orpc.experiments.getExperimentData.key({ input: { id: experimentId } }),
    predicate: (query) => query.meta?.secondaryTableName === table.identifier,
  });

  void queryClient.invalidateQueries({
    queryKey: orpc.experiments.getDistinctColumnValues.key({
      input: { id: experimentId, tableName: table.identifier },
    }),
  });
}

/** Whether a read of a table's rows, its own or joined to another table's, is under way. */
function isReadingRows(queryClient: QueryClient, experimentId: string, tableName: string): boolean {
  const ownReads = queryClient.isFetching({
    queryKey: orpc.experiments.getExperimentData.key({ input: { id: experimentId, tableName } }),
  });
  const joinedReads = queryClient.isFetching({
    queryKey: orpc.experiments.getExperimentData.key({ input: { id: experimentId } }),
    predicate: (query) => query.meta?.secondaryTableName === tableName,
  });
  return ownReads + joinedReads > 0;
}

function retryFailedRows(queryClient: QueryClient, experimentId: string): void {
  void queryClient.refetchQueries({
    queryKey: orpc.experiments.getExperimentData.key({ input: { id: experimentId } }),
    type: "active",
    predicate: (query) => query.state.status === "error" && query.state.fetchStatus === "idle",
  });
}

function subscribeToFocus(onChange: () => void): () => void {
  return focusManager.subscribe(onChange);
}

function isFocused(): boolean {
  return focusManager.isFocused();
}

/**
 * Follows the experiment's table listing while the page is visible and in use, and
 * refetches a table's rows and charts only when its count, newest row, schema or
 * the store's content revision moves, and its columns only when its schema does, so an open page follows the
 * pipeline without resetting what the user is doing. A listing the store answered
 * is followed through the store's change stream, one from the warehouse by polling.
 * `tableNames` picks whose newest data to report; omitted, the whole experiment.
 */
export const useExperimentDataFreshness = (experimentId: string, tableNames?: string[]) => {
  const queryClient = useQueryClient();
  const [isPaused, setIsPaused] = useState(false);
  const [isStreamOpen, setIsStreamOpen] = useState(false);
  // What the page showed when paused, so the newest-row time matches the rows held still.
  const [heldTables, setHeldTables] = useState<ExperimentTableMetadata[] | undefined>();
  const [overdueAt, setOverdueAt] = useState(0);

  // An unattended page stops polling and catches up on the next input, since
  // re-enabling a query refetches stale data at once. A manual pause keeps the
  // query enabled so waking the page does not fetch behind it.
  const isIdle = useIsIdle();
  const isIdlePaused = isIdle && !isPaused;
  const isPolling = !isPaused && !isIdle;
  const isPollingListing = isPolling && !isStreamOpen;

  // A hidden tab stops polling, as refetchIntervalInBackground stays off, and closes the stream.
  const {
    data: listing,
    dataUpdatedAt,
    isFetching: isChecking,
    refetch,
  } = useQuery(
    orpc.experiments.getExperimentTables.queryOptions({
      input: { id: experimentId },
      enabled: !isIdlePaused,
      refetchInterval: isPollingListing ? POLL_MS : false,
      refetchOnWindowFocus: isPollingListing,
      staleTime: BACKEND_CACHE_MS,
    }),
  );
  const tables = listing?.body;

  const isVisible = useSyncExternalStore(subscribeToFocus, isFocused, () => true);
  const isStoreListing = listing?.headers["x-data-source"] === "store";
  const isListening = isPolling && isVisible && isStoreListing;
  const stream = useExperimentTableChanges(experimentId, isListening, setIsStreamOpen);

  // Other screens share the listing and may refetch it while this one is
  // paused, so a pause holds the rows still and resume applies what moved.
  const rowReadsUnderWay = useIsFetching({
    queryKey: orpc.experiments.getExperimentData.key({ input: { id: experimentId } }),
  });
  const isLoadingRows = rowReadsUnderWay > 0;

  const refreshed = useRef<Map<string, RefreshedTable> | null>(null);
  useEffect(() => {
    if (!tables || isPaused) {
      return;
    }
    const refreshedTables = refreshed.current;
    if (refreshedTables === null) {
      const loaded = (table: ExperimentTableMetadata) => ({ table, at: 0, followUps: FOLLOW_UPS });
      refreshed.current = new Map(tables.map((table) => [table.identifier, loaded(table)]));
      return;
    }

    // A version counts as refreshed once its reads answered from it, so at set times after it was
    // asked for, the reads a server answered from another version are asked again.
    const held: ReturnType<typeof setTimeout>[] = [];
    const followUp = (table: ExperimentTableMetadata, at: number, followUps: number) => {
      void queryClient.invalidateQueries(answeredElsewhere(experimentId, table, at));
      refreshedTables.set(table.identifier, { table, at, followUps });
    };
    const followUpLater = ({ table, at, followUps: done }: RefreshedTable) => {
      for (let followUps = done + 1; followUps <= FOLLOW_UPS; followUps++) {
        const waitMs = at + FOLLOW_UP_MS * (2 ** followUps - 1) - Date.now();
        held.push(setTimeout(() => followUp(table, at, followUps), waitMs));
      }
    };

    // A refresh would cancel a read under way, so a slow read could never finish. The table stays
    // moved instead, and is refreshed once more when this effect runs again as any read ends.
    const refresh = (table: ExperimentTableMetadata) => {
      if (isReadingRows(queryClient, experimentId, table.identifier)) {
        return;
      }
      refreshTable(queryClient, experimentId, table);
      const asked = { table, at: Date.now(), followUps: 0 };
      refreshedTables.set(table.identifier, asked);
      followUpLater(asked);
    };

    // A change inside the gap is held to its end rather than dropped, so a burst's last one lands.
    for (const table of tables) {
      const last = refreshedTables.get(table.identifier);
      const hasMoved = last === undefined || versionOf(last.table) !== versionOf(table);
      if (!hasMoved) {
        followUpLater(last);
        continue;
      }

      const waitMs = (last?.at ?? 0) + REFRESH_GAP_MS - Date.now();
      const isTooSoon = waitMs > 0;
      if (isTooSoon) {
        held.push(setTimeout(() => refresh(table), waitMs));
      } else {
        refresh(table);
      }
    }

    return () => held.forEach((timer) => clearTimeout(timer));
    // An unchanged listing keeps its reference, so each poll is told apart by its time.
  }, [tables, dataUpdatedAt, isPaused, rowReadsUnderWay, experimentId, queryClient]);

  // A failed read leaves no answer to compare, so rows whose refresh failed are retried
  // at every poll and stream event until they load, whether or not anything moved. This runs
  // apart from the refresh, which also runs as reads end, so a failing read is not retried in a
  // loop.
  useEffect(() => {
    if (!tables || isPaused) {
      return;
    }
    retryFailedRows(queryClient, experimentId);
  }, [tables, dataUpdatedAt, isPaused, experimentId, queryClient]);

  // A heartbeat moves nothing, so rows whose refresh failed are retried on it too.
  useEffect(() => {
    if (stream.heardAt > 0) {
      retryFailedRows(queryClient, experimentId);
    }
  }, [stream.heardAt, queryClient, experimentId]);

  const heardAt = Math.max(dataUpdatedAt, stream.heardAt);
  useEffect(() => {
    if (!isPolling || heardAt === 0) {
      return;
    }
    const timer = setTimeout(() => setOverdueAt(heardAt), heardAt + BEHIND_AFTER_MS - Date.now());
    return () => clearTimeout(timer);
  }, [heardAt, isPolling]);

  const togglePaused = () => {
    // Resuming catches up at once rather than on the next interval.
    if (isPaused) {
      void refetch();
    }
    setHeldTables(isPaused ? undefined : tables);
    setIsPaused(!isPaused);
  };

  const shownTables = isPaused ? (heldTables ?? tables) : tables;
  const isBehind = isPolling && heardAt > 0 && overdueAt === heardAt;
  const liveStatus: DataFreshnessStatus = isBehind ? "behind" : "live";
  const status: DataFreshnessStatus = isPolling ? liveStatus : "paused";

  return {
    hasLoaded: tables !== undefined,
    status,
    newestRowAt: shownTables ? newestOf(shownTables, tableNames) : null,
    refreshedAt: new Date(heardAt),
    isChecking,
    isLoadingRows,
    isPaused,
    togglePaused,
  };
};
