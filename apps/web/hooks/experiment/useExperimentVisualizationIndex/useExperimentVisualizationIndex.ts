import { orpc, orpcClient } from "@/lib/orpc";
import { queryOptions, useQueries, useQuery } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { createContext, useContext, useMemo } from "react";

import type { ExperimentVisualizationList } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import { collectSummaries, retrySummaryQuery } from "../list-summaries";
import {
  cacheVisualization,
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

function removeMissingLinks(
  client: QueryClient,
  experimentId: string,
  ids: string[],
  charts: ExperimentVisualizationList,
) {
  const missing = new Set(ids);
  for (const chart of charts) missing.delete(chart.id);
  if (!missing.size) return;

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
      removeMissingLinks(client, experimentId, ids, charts);
      // Include charts below the fold. A different dashboard can load a
      // newer version before a widget mounts for the first time.
      return charts.map((chart) => cacheVisualization(client, experimentId, chart, "batch"));
    },
  });
}

export function useLinkedVisualizations(
  experimentId: string,
  ids: string[],
  purpose: "plan" | "freshness",
) {
  const { data, dataUpdatedAt } = useQuery({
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
  return useQueries({
    queries,
    combine: (details) => data?.map((chart, index) => details[index]?.data ?? chart),
  });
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
