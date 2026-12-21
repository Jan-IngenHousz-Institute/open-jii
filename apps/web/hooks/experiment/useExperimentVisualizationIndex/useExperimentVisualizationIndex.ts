import { orpc, orpcClient } from "@/lib/orpc";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { createContext, useContext } from "react";

import type { ExperimentVisualizationList } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import { collectSummaries, retrySummaryQuery } from "../list-summaries";

const STALE_TIME = 2 * 60 * 1000;
const VISUALIZATION_PAGE_SIZE = 100;

export const DashboardVisualizationIds = createContext<string[] | undefined>(undefined);

export function experimentVisualizationIndexOptions(experimentId: string, ids?: string[]) {
  const input = { id: experimentId, limit: VISUALIZATION_PAGE_SIZE, offset: 0 };
  const list = orpc.experiments.listExperimentVisualizations;
  return queryOptions({
    queryKey: ids
      ? [...list.key({ input: { id: experimentId } }), "linked", ids]
      : list.queryKey({ input }),
    staleTime: STALE_TIME,
    queryFn: async ({ signal }) => {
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
      return charts;
    },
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
