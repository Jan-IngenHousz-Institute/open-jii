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
 * After its first load, a page asks for the store's figures at most once in this long, counted
 * from its last request whether answered or failed, which keeps tabs behind one address far inside
 * the per-address request limit in front of the backend.
 */
const REFRESH_GAP_MS = 30_000;

/**
 * While its counts succeed, the backend answers figures that hold every row stored a minute before
 * the request, so a change is settled by an answer asked this long after it was heard and counted
 * later than the figures shown then.
 */
const SETTLE_MS = 60_000;

/** While the store's change stream is refused or down. */
const POLL_MS = 60_000;

/** What a request asked for, or an answer covered: the version, when, and the count it brought. */
interface Moment {
  at: number;
  version: string | null;
  computedAt: string | null;
}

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
 * in use: fetched again when the measurements table moves, once more when that change is settled,
 * and every minute while the stream is refused. Figures the warehouse answers are hourly, so those
 * are left as loaded.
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

  // The store's figures are asked for by the schedule below alone, so no retry, returning focus or
  // reconnect adds a request to it.
  const metrics = useQuery(
    orpc.metrics.getScopedMetrics.queryOptions({
      input: { scope: "experiment", experimentId },
      retry: isStoreListing ? false : undefined,
      refetchOnWindowFocus: !isStoreListing,
      refetchOnReconnect: !isStoreListing,
    }),
  );
  const { dataUpdatedAt, errorUpdatedAt } = metrics;
  const isFetching = metrics.fetchStatus === "fetching";
  const shownComputedAt = metrics.data?.computedAt ?? null;

  const version = listing === undefined ? undefined : measurementsVersion(listing.body);
  const heard = useRef<Moment | null>(null);
  const asked = useRef<Moment | null>(null);
  const answered = useRef<Moment | null>(null);
  const answeredUpdate = useRef(0);

  useEffect(() => {
    if (!isListening || version === undefined || isFetching) {
      return;
    }
    const now = Date.now();

    // A mount counts as a change heard, as figures held over from an earlier visit may miss one.
    const previous = heard.current;
    const change: Moment =
      previous?.version !== version
        ? { at: now, version, computedAt: previous === null ? null : shownComputedAt }
        : previous;
    heard.current = change;

    const isNewAnswer = dataUpdatedAt > 0 && dataUpdatedAt !== answeredUpdate.current;
    if (isNewAnswer) {
      answeredUpdate.current = dataUpdatedAt;
      const ask = asked.current;
      const moment = ask !== null && ask.at <= dataUpdatedAt ? ask : { at: dataUpdatedAt, version };
      answered.current = { ...moment, computedAt: shownComputedAt };
    }

    const answer = answered.current;
    const anchor = Math.max(asked.current?.at ?? 0, dataUpdatedAt, errorUpdatedAt);
    const gapEnd = anchor + REFRESH_GAP_MS;
    const isBehind = answer?.version !== version;
    // Held figures answered while the store's counts fail are as old as before the change.
    const answerCountedAt = answer === null ? null : answer.computedAt;
    const isCountedSince =
      answerCountedAt !== null &&
      (change.computedAt === null || answerCountedAt > change.computedAt);
    const isSettled = answer !== null && answer.at >= change.at + SETTLE_MS && isCountedSince;

    const dueAt = Math.min(
      isBehind ? gapEnd : Infinity,
      isSettled ? Infinity : Math.max(gapEnd, change.at + SETTLE_MS),
      isStreamOpen ? Infinity : anchor + POLL_MS,
    );
    if (dueAt === Infinity) {
      return;
    }

    const timer = setTimeout(
      () => {
        asked.current = { at: Date.now(), version, computedAt: null };
        void queryClient.invalidateQueries({
          queryKey: orpc.metrics.getScopedMetrics.key({
            input: { scope: "experiment", experimentId },
          }),
        });
      },
      Math.max(dueAt - now, 0),
    );
    return () => clearTimeout(timer);
  }, [
    isListening,
    version,
    isFetching,
    isStreamOpen,
    dataUpdatedAt,
    errorUpdatedAt,
    shownComputedAt,
    experimentId,
    queryClient,
  ]);

  return metrics;
}
