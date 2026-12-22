import { isExperimentReadDenied } from "@/hooks/experiment/useExperimentAccess/experiment-access-query";
import { orpc } from "@/lib/orpc";
import { hashKey, replaceEqualDeep } from "@tanstack/react-query";
import type { Query, QueryClient, QueryFunctionContext } from "@tanstack/react-query";

import { zExperimentVisualization } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import type { ExperimentVisualization } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import { recordLinkedDetail } from "../useExperimentVisualizationIndex/visualization-links";

const version = zExperimentVisualization.pick({ updatedAt: true });

// A transient refetch failure replaces the error but keeps the chart.
// Only a successful write to that query supersedes a confirmed denial.
const deniedAt = new WeakMap<Query, { version: number; lookup: number }>();
let lastLookup = 0;

export function beginLinkedLookup() {
  return ++lastLookup;
}

export function visualizationReadDenial(client: QueryClient, experimentId: string, id: string) {
  const query = client.getQueryCache().get(hashKey(visualizationDetailKey(experimentId, id)));
  if (!query) return undefined;
  const denial = deniedAt.get(query);
  return denial?.version === query.state.dataUpdateCount ? denial : undefined;
}

// Compare at the point TanStack writes the response. A batch or save can
// finish after a detail request starts but before its response arrives.
function keepLatestChart(current: unknown, incoming: unknown) {
  const held = version.safeParse(current);
  const next = version.safeParse(incoming);
  if (
    held.success &&
    next.success &&
    Date.parse(held.data.updatedAt) > Date.parse(next.data.updatedAt)
  ) {
    return current;
  }
  return replaceEqualDeep(current, incoming);
}

export function visualizationDetailOptions(experimentId: string, visualizationId: string) {
  const options = orpc.experiments.getExperimentVisualization.queryOptions({
    input: { id: experimentId, visualizationId },
    structuralSharing: keepLatestChart,
  });
  return {
    ...options,
    async queryFn(context: QueryFunctionContext<typeof options.queryKey>) {
      const lookup = beginLinkedLookup();
      try {
        const chart = await options.queryFn(context);
        if (!context.signal.aborted) {
          recordLinkedDetail(context.client, experimentId, chart, lookup);
        }
        return chart;
      } catch (error) {
        if (!context.signal.aborted && isExperimentReadDenied(error)) {
          const query = context.client.getQueryCache().get(hashKey(context.queryKey));
          if (query) {
            deniedAt.set(query, { version: query.state.dataUpdateCount, lookup: lastLookup });
          }
        }
        throw error;
      }
    },
  };
}

export function visualizationDetailKey(experimentId: string, visualizationId: string) {
  return orpc.experiments.getExperimentVisualization.queryKey({
    input: { id: experimentId, visualizationId },
  });
}

export function cacheVisualization(
  client: QueryClient,
  experimentId: string,
  chart: ExperimentVisualization,
  source: { lookup: number } | "save",
) {
  const key = visualizationDetailKey(experimentId, chart.id);
  const current = client.getQueryData(key);
  const difference = current
    ? Date.parse(chart.updatedAt) - Date.parse(current.updatedAt)
    : undefined;
  if (difference !== undefined && difference < 0) return current;
  if (source !== "save") {
    // A detail read can fail before the first batch seeds the cache.
    // Only a lookup started after that denial can restore the chart.
    const denial = visualizationReadDenial(client, experimentId, chart.id);
    if (denial ? source.lookup <= denial.lookup : difference === 0) return current;
  }
  client.setQueryData(key, chart);
  return chart;
}
