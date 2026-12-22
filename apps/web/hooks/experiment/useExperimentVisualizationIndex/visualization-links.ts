import { orpc } from "@/lib/orpc";
import type { QueryClient } from "@tanstack/react-query";

import type {
  ExperimentVisualization,
  ExperimentVisualizationList,
} from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

export function linkedKey(experimentId: string) {
  return [
    ...orpc.experiments.listExperimentVisualizations.key({ input: { id: experimentId } }),
    "linked",
  ];
}

// An omission has no updatedAt. Order successful lookups by when they
// started, independently for each link shared by overlapping dashboards.
export interface LinkStatus {
  lookup: number;
  missing: boolean;
  deleting?: boolean;
  detail?: ExperimentVisualization;
}

export function linkStatusKey(experimentId: string, id: string | undefined) {
  return [
    ...orpc.experiments.getExperimentVisualization.key({ input: { id: experimentId } }),
    "dashboard-link",
    id,
  ] as const;
}

export function recordLinkedDetail(
  client: QueryClient,
  experimentId: string,
  chart: ExperimentVisualization,
  lookup: number,
) {
  const key = linkStatusKey(experimentId, chart.id);
  const latest = client.getQueryData<LinkStatus>(key);
  // An inspector can prove the chart is readable before the first
  // linked request finishes. Its older omission must not win.
  if (latest && (latest.deleting || latest.lookup >= lookup)) return;
  // The detail query publishes its data after its query function returns.
  // Make the result available to a batch finishing in the same turn.
  client.setQueryData<LinkStatus>(key, { lookup, missing: false, detail: chart });
  if (!latest?.missing) return;

  const restore = () => {
    if (client.getQueryData<LinkStatus>(key)?.lookup === lookup) {
      updateCachedLinks(client, experimentId, new Set(), [chart]);
    }
  };
  restore();
  // An omission can likewise be recorded just before its list is cached.
  for (const batch of client.getQueryCache().findAll({ queryKey: linkedKey(experimentId) })) {
    const ids = batch.queryKey.at(-1);
    if (batch.promise && Array.isArray(ids) && ids.includes(chart.id)) {
      void batch.promise.then(restore, () => undefined);
    }
  }
}

export function updateCachedLinks(
  client: QueryClient,
  experimentId: string,
  missing: Set<string>,
  recovered: ExperimentVisualizationList,
) {
  // Only restore a confirmed omission in lists that requested that ID.
  // A row could also be absent because a delete is still in progress.
  const batches = client.getQueryCache().findAll({ queryKey: linkedKey(experimentId) });
  for (const { queryKey, state } of batches) {
    const ids = queryKey.at(-1);
    if (!Array.isArray(ids) || !state.data) continue;
    client.setQueryData<ExperimentVisualizationList>(
      queryKey,
      (previous) => {
        if (!previous) return undefined;
        const restored = recovered.filter(
          (item) => ids.includes(item.id) && !previous.some((row) => row.id === item.id),
        );
        if (!restored.length && !previous.some((chart) => missing.has(chart.id))) return undefined;
        return [...previous.filter((chart) => !missing.has(chart.id)), ...restored];
      },
      { updatedAt: state.dataUpdatedAt },
    );
  }
}
