import { followStream } from "@/lib/follow-stream";
import { orpc, orpcClient } from "@/lib/orpc";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import type {
  ExperimentTableMetadata,
  ExperimentTablesEvent,
  ExperimentTablesListing,
  ExperimentTableVersion,
} from "@repo/api/domains/experiment/data/experiment-data.schema";

const RECONNECT_MS = 10_000;

/** Whether a listing holds the change's tables, each under the name the store gives it. */
function covers(tables: ExperimentTableMetadata[], versions: ExperimentTableVersion[]) {
  const names = new Map(tables.map((table) => [table.identifier, table.displayName]));
  return (
    versions.length === names.size &&
    versions.every(
      ({ identifier, displayName }) =>
        names.has(identifier) && (displayName === null || names.get(identifier) === displayName),
    )
  );
}

function withVersions(
  listing: ExperimentTablesListing,
  versions: ExperimentTableVersion[],
): ExperimentTablesListing {
  const byIdentifier = new Map(versions.map((version) => [version.identifier, version]));
  return {
    ...listing,
    body: listing.body.map((table) => {
      const version = byIdentifier.get(table.identifier);
      if (version === undefined) {
        return table;
      }
      const { totalRows, latestRowAt, schemaRevision, contentRevision } = version;
      return { ...table, totalRows, latestRowAt, schemaRevision, contentRevision };
    }),
  };
}

/**
 * Follows the store's change stream of an experiment's tables while `isListening`, and writes each
 * change into the shared tables listing. `onOpenChange` hears whether the stream is connected;
 * `heardAt` is when it last said anything, a heartbeat included.
 */
export const useExperimentTableChanges = (
  experimentId: string,
  isListening: boolean,
  onOpenChange: (isOpen: boolean) => void,
) => {
  const queryClient = useQueryClient();
  const [heardAt, setHeardAt] = useState(0);

  useEffect(() => {
    if (!isListening) {
      return;
    }

    const listingKey = orpc.experiments.getExperimentTables.queryKey({
      input: { id: experimentId },
    });

    const controller = new AbortController();
    let connectedAt = 0;
    let isAwaitingFirstChange = false;
    // The newest change until a listing covers it, since a listing read under way would overwrite it.
    let pending: ExperimentTableVersion[] | undefined;

    const handleConnect = () => {
      connectedAt = Date.now();
      isAwaitingFirstChange = true;
    };

    // Table names come only from the listing, so each stream's first change waits for a listing
    // read since the stream was asked for. Says whether nothing is left pending.
    const applyPending = (): boolean => {
      if (pending === undefined) {
        return true;
      }

      const listed = queryClient.getQueryData(listingKey);
      // A store change never goes into a listing the warehouse answered; polling keeps that one.
      const isWarehouseListing = listed?.headers["x-data-source"] === "warehouse";
      if (isWarehouseListing) {
        pending = undefined;
        return true;
      }

      const listingState = queryClient.getQueryState(listingKey);
      const isListedSinceConnect =
        listingState !== undefined && listingState.dataUpdatedAt >= connectedAt;
      const needsNames = isAwaitingFirstChange && !isListedSinceConnect;
      const isCovered = !needsNames && listed !== undefined && covers(listed.body, pending);
      if (!isCovered) {
        return false;
      }

      queryClient.setQueryData(listingKey, withVersions(listed, pending));
      pending = undefined;
      isAwaitingFirstChange = false;
      return true;
    };

    // A read already under way when the change came may predate it, so one that leaves the change
    // pending is followed by a fresh read. What a fresh read leaves waits for the next heartbeat.
    const readListing = async (isJoining: boolean) => {
      await queryClient.refetchQueries(
        { queryKey: listingKey, exact: true },
        { cancelRefetch: false },
      );
      if (controller.signal.aborted) {
        return;
      }

      const isSettled = applyPending();
      if (!isSettled && isJoining) {
        void readListing(false);
      }
    };

    const handleEvent = (event: ExperimentTablesEvent) => {
      setHeardAt(Date.now());
      onOpenChange(true);

      if (event.type === "changed") {
        pending = event.tables;
      }
      if (pending === undefined) {
        return;
      }

      const isReading = queryClient.getQueryState(listingKey)?.fetchStatus === "fetching";
      if (!isReading && applyPending()) {
        return;
      }
      void readListing(isReading);
    };

    void followStream(controller.signal, {
      open: (signal) =>
        orpcClient.experiments.watchExperimentTables({ id: experimentId }, { signal }),
      reconnectMs: RECONNECT_MS,
      onConnect: handleConnect,
      onEvent: handleEvent,
      onDrop: () => onOpenChange(false),
    });
    return () => {
      controller.abort();
      onOpenChange(false);
    };
  }, [isListening, experimentId, queryClient, onOpenChange]);

  return { heardAt };
};
