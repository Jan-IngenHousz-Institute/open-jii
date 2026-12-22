import { orpc, orpcClient } from "@/lib/orpc";
import {
  queryOptions,
  skipToken,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { createContext, useContext, useMemo } from "react";

import type { ExperimentVisualizationList } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

import { collectSummaries, retrySummaryQuery } from "../list-summaries";
import {
  beginLinkedLookup,
  cacheVisualization,
  visualizationReadDenial,
  visualizationDetailKey,
  visualizationDetailOptions,
} from "../useExperimentVisualization/visualization-detail";
import { linkedKey, linkStatusKey, updateCachedLinks } from "./visualization-links";
import type { LinkStatus } from "./visualization-links";

const STALE_TIME = 2 * 60 * 1000;
const VISUALIZATION_PAGE_SIZE = 100;

export const DashboardVisualizationIds = createContext<string[] | undefined>(undefined);

export function useMissingLink(
  experimentId: string,
  id: string | undefined,
  consumer: "widget" | "detail",
) {
  return useQuery({
    queryKey: linkStatusKey(experimentId, id),
    queryFn: skipToken,
    // Hide a pending delete only on dashboards so the editor keeps its draft
    // and dialog. Leave positive matches undefined until the batch is ready.
    select: (status: LinkStatus) => {
      if (status.missing) return true;
      return consumer === "widget" ? status.deleting : undefined;
    },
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
  const recovered = new Set<string>();
  for (const id of ids) {
    const key = linkStatusKey(experimentId, id);
    const latest = client.getQueryData<LinkStatus>(key);
    const superseded = latest && latest.lookup > lookup;
    if (superseded && (latest.missing || latest.deleting)) {
      found.delete(id);
      continue;
    }
    // Cache even offscreen charts, but never offer an obsolete row as
    // initial data when an inspector has already confirmed it is missing.
    const row = found.get(id);
    const chart = row
      ? cacheVisualization(client, experimentId, row, { lookup })
      : superseded &&
        (client.getQueryData(visualizationDetailKey(experimentId, id)) ?? latest.detail);
    if (latest?.deleting) {
      // Remember what the server returned in case the delete rolls back.
      client.setQueryData<LinkStatus>(key, { lookup, missing: !chart, deleting: true });
      found.delete(id);
      continue;
    }
    if (chart) found.set(id, chart);
    else found.delete(id);
    if (superseded) continue;

    const omitted = !found.has(id);
    if (omitted) missing.add(id);
    else if (latest?.missing) recovered.add(id);
    client.setQueryData<LinkStatus>(key, { lookup, missing: omitted });
  }
  const current = Array.from(found.values());
  if (missing.size || recovered.size) {
    updateCachedLinks(
      client,
      experimentId,
      missing,
      current.filter((chart) => recovered.has(chart.id)),
    );
  }
  return current;
}

export function experimentVisualizationIndexOptions(experimentId: string, ids?: string[]) {
  const input = { id: experimentId, limit: VISUALIZATION_PAGE_SIZE, offset: 0 };
  const list = orpc.experiments.listExperimentVisualizations;
  return queryOptions({
    queryKey: ids ? [...linkedKey(experimentId), ids] : list.queryKey({ input }),
    staleTime: STALE_TIME,
    queryFn: async ({ signal, client }) => {
      if (!ids) return orpcClient.experiments.listExperimentVisualizations(input, { signal });
      const lookup = beginLinkedLookup();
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
  const client = useQueryClient();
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
    combine: (details) =>
      data?.flatMap((chart, index) => {
        const detail = details.at(index);
        if (detail?.error && visualizationReadDenial(client, experimentId, chart.id)) return [];
        return [detail?.data ?? chart];
      }),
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
