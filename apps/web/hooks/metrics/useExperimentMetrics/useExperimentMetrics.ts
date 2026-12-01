"use client";

import { orpc } from "@/lib/orpc";
import { replaceEqualDeep, useQuery } from "@tanstack/react-query";

import { zScopedMetricsResponse } from "@repo/api/domains/metrics/metrics.schema";

const STORE_REFRESH_MS = 60_000;

/**
 * Each backend task holds its own count, so a reply can be older than the figures shown. A later
 * count stands even when it is lower, as after a delete.
 */
function keepLaterCount(shown: unknown, reply: unknown): unknown {
  const held = zScopedMetricsResponse.safeParse(shown);
  const next = zScopedMetricsResponse.safeParse(reply);
  const isOlderStoreCount =
    held.success &&
    next.success &&
    held.data.source === "store" &&
    next.data.source === "store" &&
    held.data.computedAt !== null &&
    (next.data.computedAt === null ||
      Date.parse(next.data.computedAt) < Date.parse(held.data.computedAt));
  return isOlderStoreCount ? shown : replaceEqualDeep(shown, reply);
}

/**
 * One experiment's own measurement activity, gated by its read check. Figures the store answered
 * are asked for again every minute while the tab is visible; warehouse figures change hourly and
 * asking again would wake the warehouse, so those stay as loaded.
 */
export function useExperimentMetrics(experimentId: string) {
  return useQuery(
    orpc.metrics.getScopedMetrics.queryOptions({
      input: { scope: "experiment", experimentId },
      refetchInterval: (query) => {
        const isStoreAnswer = query.state.data?.source === "store";
        return isStoreAnswer ? STORE_REFRESH_MS : false;
      },
      structuralSharing: keepLaterCount,
    }),
  );
}
