import { orpc } from "@/lib/orpc";
import { replaceEqualDeep } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

import { zExperimentVisualization } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";
import type { ExperimentVisualization } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

const version = zExperimentVisualization.pick({ updatedAt: true });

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
  return orpc.experiments.getExperimentVisualization.queryOptions({
    input: { id: experimentId, visualizationId },
    structuralSharing: keepLatestChart,
  });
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
  source: "batch" | "save",
) {
  const key = visualizationDetailKey(experimentId, chart.id);
  const current = client.getQueryData(key);
  if (current) {
    const difference = Date.parse(chart.updatedAt) - Date.parse(current.updatedAt);
    // An unchanged batch must not renew an older detail's freshness window.
    if (difference < 0 || (difference === 0 && source === "batch")) return current;
  }
  client.setQueryData(key, chart);
  return chart;
}
