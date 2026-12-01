"use client";

import { orpc } from "@/lib/orpc";
import { replaceEqualDeep, useQuery } from "@tanstack/react-query";

import { zScopedMetricsResponse } from "@repo/api/domains/metrics/metrics.schema";
import type { ScopedMetricsResponse } from "@repo/api/domains/metrics/metrics.schema";

const REFRESH_MS = 60_000;

// Hourly figures barely move, but asking again corrects an off that a flag read got wrong.
const HOURLY_REFRESH_MS = 5 * 60_000;

// The store's own microseconds, compared as text: parsed to a Date they would round to a tie.
function liveCountReadAt(reply: ScopedMetricsResponse): string | null {
  return reply.live === true ? reply.computedAt : null;
}

/**
 * Each backend task holds its own count, so a reply can be older than the figures shown. A count
 * that read the store later stands even when it is lower, as after a delete, and a reply that does
 * not say whether it is live, from an older backend, never replaces a live count.
 */
function keepLaterCount(shown: unknown, reply: unknown): unknown {
  const held = zScopedMetricsResponse.safeParse(shown);
  const next = zScopedMetricsResponse.safeParse(reply);
  const shownAt = held.success ? liveCountReadAt(held.data) : null;
  const replyAt = next.success ? liveCountReadAt(next.data) : null;
  const isNoLongerLive = next.success && next.data.live === false;
  const isOlderThanShown =
    shownAt !== null && !isNoLongerLive && (replyAt === null || replyAt < shownAt);
  return isOlderThanShown ? shown : replaceEqualDeep(shown, reply);
}

/**
 * One experiment's own measurement activity, gated by its read check. Asked for again every minute
 * while the tab is visible, and every five once a reply says the figures are the hourly ones; a
 * failed request waits for the next minute rather than retrying at once.
 */
export function useExperimentMetrics(experimentId: string) {
  return useQuery(
    orpc.metrics.getScopedMetrics.queryOptions({
      input: { scope: "experiment", experimentId },
      refetchInterval: (query) => {
        const isHourly = query.state.data?.live === false;
        return isHourly ? HOURLY_REFRESH_MS : REFRESH_MS;
      },
      retry: false,
      structuralSharing: keepLaterCount,
    }),
  );
}
