import { orpc, orpcClient } from "@/lib/orpc";
import { queryOptions, skipToken, useQueries, useQuery } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { createContext, useContext, useMemo } from "react";

import type { ExperimentVisualizationList } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import { collectSummaries, retrySummaryQuery } from "../list-summaries";
import {
  cacheVisualization,
  visualizationDetailKey,
  visualizationDetailOptions,
} from "../useExperimentVisualization/visualization-detail";

const STALE_TIME = 2 * 60 * 1000;
const VISUALIZATION_PAGE_SIZE = 100;

export const DashboardVisualizationIds = createContext<string[] | undefined>(undefined);

function linkedKey(experimentId: string) {
  return [
    ...orpc.experiments.listExperimentVisualizations.key({ input: { id: experimentId } }),
    "linked",
  ];
}

// An omission has no updatedAt. Order successful lookups by when they
// started, independently for each link shared by overlapping dashboards.
let nextLookup = 0;
interface LinkStatus {
  lookup: number;
  missing: boolean;
}

function linkStatusKey(experimentId: string, id: string | undefined) {
  return [
    ...orpc.experiments.getExperimentVisualization.key({ input: { id: experimentId } }),
    "dashboard-link",
    id,
  ] as const;
}

export function useMissingLink(experimentId: string, id: string | undefined) {
  return useQuery({
    queryKey: linkStatusKey(experimentId, id),
    queryFn: skipToken,
    // Notifying on the first positive match would mount individual charts
    // before the provider has received the complete set to plan their read.
    select: (status: LinkStatus) => status.missing || undefined,
  }).data;
}

function reconcileLinks(
  client: QueryClient,
  experimentId: string,
  ids: string[],
  charts: ExperimentVisualizationList,
  lookup: number,
) {
  const found = new Map(charts.map((chart) => [chart.id, chart]));
  const missing = new Set<string>();
  for (const id of ids) {
    const key = linkStatusKey(experimentId, id);
    const latest = client.getQueryData<LinkStatus>(key);
    if (latest && latest.lookup > lookup) {
      if (latest.missing) {
        found.delete(id);
      } else if (!found.has(id)) {
        const chart = client.getQueryData(visualizationDetailKey(experimentId, id));
        if (chart) found.set(id, chart);
      }
      continue;
    }
    const omitted = !found.has(id);
    if (omitted) missing.add(id);
    client.setQueryData<LinkStatus>(key, { lookup, missing: omitted });
  }
  if (missing.size) removeMissingLinks(client, experimentId, missing);
  // Include charts below the fold. A different dashboard can load a
  // newer version before a widget mounts for the first time.
  return Array.from(found.values(), (chart) =>
    cacheVisualization(client, experimentId, chart, "batch"),
  );
}

function removeMissingLinks(client: QueryClient, experimentId: string, missing: Set<string>) {
  // Going back to another cached dashboard must not resurrect a missing
  // chart or extend the freshness of the other charts on that dashboard.
  const batches = client.getQueryCache().findAll({ queryKey: linkedKey(experimentId) });
  for (const { queryKey, state } of batches) {
    client.setQueryData<ExperimentVisualizationList>(
      queryKey,
      (previous) => {
        if (!previous?.some((chart) => missing.has(chart.id))) return undefined;
        return previous.filter((chart) => !missing.has(chart.id));
      },
      { updatedAt: state.dataUpdatedAt },
    );
  }
}

export function experimentVisualizationIndexOptions(experimentId: string, ids?: string[]) {
  const input = { id: experimentId, limit: VISUALIZATION_PAGE_SIZE, offset: 0 };
  const list = orpc.experiments.listExperimentVisualizations;
  return queryOptions({
    queryKey: ids ? [...linkedKey(experimentId), ids] : list.queryKey({ input }),
    staleTime: STALE_TIME,
    queryFn: async ({ signal, client }) => {
      if (!ids) return orpcClient.experiments.listExperimentVisualizations(input, { signal });
      const lookup = ++nextLookup;
      const charts: ExperimentVisualizationList = [];
      for (let i = 0; i < ids.length; i += VISUALIZATION_PAGE_SIZE) {
        const batch = ids.slice(i, i + VISUALIZATION_PAGE_SIZE);
        const page = await orpcClient.experiments.listExperimentVisualizations(
          { ...input, ids: batch.join(",") },
          { signal },
        );
        charts.push(...page);
      }
      signal.throwIfAborted();
      return reconcileLinks(client, experimentId, ids, charts, lookup);
    },
  });
}

export function useLinkedVisualizations(
  experimentId: string,
  ids: string[],
  purpose: "plan" | "freshness",
) {
  const { data, dataUpdatedAt, isPlaceholderData } = useQuery({
    ...experimentVisualizationIndexOptions(experimentId, ids),
    enabled: purpose === "freshness" && ids.length > 0,
    // Keep planning for unchanged widgets while the new links load. The
    // widget observers still wait for the real result of the new batch.
    placeholderData: (previous) => {
      if (purpose !== "plan" || !previous) return undefined;
      const current = new Set(ids);
      const kept = previous.filter(
        (chart) => chart.experimentId === experimentId && current.has(chart.id),
      );
      return kept.length ? kept : undefined;
    },
  });
  // A widget can refresh its detail independently of the linked set.
  // Subscribe without triggering individual reads for offscreen charts.
  const queries = useMemo(
    () =>
      (data ?? []).map((chart) => ({
        ...visualizationDetailOptions(experimentId, chart.id),
        initialData: chart,
        initialDataUpdatedAt: dataUpdatedAt,
        enabled: false,
      })),
    [data, dataUpdatedAt, experimentId],
  );
  const charts = useQueries({
    queries,
    combine: (details) => data?.map((chart, index) => details[index]?.data ?? chart),
  });
  return { charts, isPlaceholderData };
}

export function allExperimentVisualizationsOptions(experimentId: string) {
  // Keep the full list separate from individual pages, but invalidate both on edits.
  const key = orpc.experiments.listExperimentVisualizations.key({ input: { id: experimentId } });
  return queryOptions({
    queryKey: [...key, "summaries"],
    staleTime: STALE_TIME,
    retry: retrySummaryQuery,
    queryFn: ({ signal }) =>
      collectSummaries(({ limit, afterId }) =>
        orpcClient.experiments.listExperimentVisualizationSummaries(
          { id: experimentId, limit, afterId },
          { signal },
        ),
      ),
  });
}

export function useExperimentVisualizationIndex(experimentId: string, enabled = true) {
  const ids = useContext(DashboardVisualizationIds);
  return useQuery({
    ...experimentVisualizationIndexOptions(experimentId, ids),
    enabled: enabled && ids?.length !== 0,
  });
}

export const useAllExperimentVisualizations = (experimentId: string) =>
  useQuery(allExperimentVisualizationsOptions(experimentId));
