import { orpc, orpcClient } from "@/lib/orpc";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useMemo } from "react";

import type {
  ExperimentVisualization,
  ExperimentVisualizationList,
} from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import { collectSummaries, retrySummaryQuery } from "../list-summaries";

const STALE_TIME = 2 * 60 * 1000;
const VISUALIZATION_PAGE_SIZE = 100;

export const DashboardVisualizationIds = createContext<string[] | undefined>(undefined);

export function visualizationDetailKey(experimentId: string, visualizationId: string) {
  return orpc.experiments.getExperimentVisualization.queryKey({
    input: { id: experimentId, visualizationId },
  });
}

function latestChart(chart: ExperimentVisualization, detail: ExperimentVisualization | undefined) {
  return detail && Date.parse(detail.updatedAt) >= Date.parse(chart.updatedAt) ? detail : chart;
}

export function experimentVisualizationIndexOptions(experimentId: string, ids?: string[]) {
  const input = { id: experimentId, limit: VISUALIZATION_PAGE_SIZE, offset: 0 };
  const list = orpc.experiments.listExperimentVisualizations;
  return queryOptions({
    queryKey: ids
      ? [...list.key({ input: { id: experimentId } }), "linked", ids]
      : list.queryKey({ input }),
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
      // Linked sets share a detail cache. A collaborator or a local save can
      // change that detail while another dashboard's batch is in flight.
      return charts.map((chart) => {
        const key = visualizationDetailKey(experimentId, chart.id);
        const detail = client.getQueryData(key);
        const latest = latestChart(chart, detail);
        if (detail && latest !== detail) client.setQueryData(key, latest);
        return latest;
      });
    },
  });
}

// Returning to a cached set can skip the fetch. Plan reads and freshness
// from the same versions the widgets now show, without renewing the batch.
export function useLinkedVisualizations(experimentId: string, ids: string[], enabled: boolean) {
  const client = useQueryClient();
  const { data } = useQuery({
    ...experimentVisualizationIndexOptions(experimentId, ids),
    enabled,
  });
  return useMemo(
    () =>
      data?.map((chart) =>
        latestChart(chart, client.getQueryData(visualizationDetailKey(experimentId, chart.id))),
      ),
    [client, data, experimentId],
  );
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
