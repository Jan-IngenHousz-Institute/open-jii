import { orpc } from "@/lib/orpc";
import { matchQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { Query, QueryClient } from "@tanstack/react-query";

import { getOpenAPIError } from "@repo/api/shared/openapi-error";

import {
  beginLinkedLookup,
  visualizationDetailKey,
} from "../useExperimentVisualization/visualization-detail";
import {
  linkedKey,
  linkStatusKey,
  updateCachedLinks,
} from "../useExperimentVisualizationIndex/visualization-links";
import type { LinkStatus } from "../useExperimentVisualizationIndex/visualization-links";

// Both full pages and compact summaries share this invalidation key.
type ListRows = { id: string }[];

interface ExperimentVisualizationDeleteProps {
  experimentId: string;
  onSuccess?: () => void;
  onNotFound?: () => void;
  onError?: (error: unknown) => void;
}

const visualizationListKey = (id: string) =>
  orpc.experiments.listExperimentVisualizations.key({ input: { id } });

function hideFromLists(client: QueryClient, experimentId: string, id: string) {
  const queryKey = visualizationListKey(experimentId);
  const linked = { queryKey: linkedKey(experimentId) };
  const cache = client.getQueryCache();
  const removed = new Map<Query, { row: ListRows[number]; index: number }>();
  const hide = (hash: string) => {
    const query = cache.get(hash);
    if (!query) return;
    const rows = client.getQueryData<ListRows>(query.queryKey);
    if (!rows) return;
    const index = rows.findIndex((chart) => chart.id === id);
    if (index < 0) {
      // Linked batches intentionally hide a pending delete. Other successful
      // lists supersede the rollback row even when they no longer contain it.
      if (!matchQuery(linked, query)) removed.delete(query);
      return;
    }
    removed.set(query, { row: rows[index], index });
    client.setQueryData(
      query.queryKey,
      rows.filter((chart) => chart.id !== id),
      {
        updatedAt: query.state.dataUpdatedAt,
      },
    );
  };
  for (const query of cache.findAll({ queryKey })) hide(query.queryHash);

  // A sibling mutation can refetch while this delete is pending. Keep the
  // newest version of just this row in case the server rejects the delete.
  const unsubscribe = cache.subscribe((event) => {
    if (
      event.type === "updated" &&
      event.action.type === "success" &&
      !event.action.manual &&
      matchQuery({ queryKey }, event.query)
    ) {
      hide(event.query.queryHash);
    }
  });
  return (deleted: boolean) => {
    unsubscribe();
    if (deleted) {
      for (const query of cache.findAll({ queryKey })) hide(query.queryHash);
      removed.clear();
      return;
    }
    for (const [query, { row, index }] of removed) {
      if (cache.get(query.queryHash) !== query) continue;
      client.setQueryData<ListRows>(
        query.queryKey,
        (current) => {
          if (!current || current.some((chart) => chart.id === id)) return undefined;
          const restored = current.slice();
          restored.splice(index, 0, row);
          return restored;
        },
        { updatedAt: query.state.dataUpdatedAt },
      );
    }
    removed.clear();
  };
}

function beginLinkDelete(client: QueryClient, experimentId: string, id: string) {
  const key = linkStatusKey(experimentId, id);
  const previous = client.getQueryData<LinkStatus>(key);
  client.setQueryData<LinkStatus>(key, {
    lookup: beginLinkedLookup(),
    missing: previous?.missing ?? false,
    deleting: true,
  });

  return (deleted: boolean) => {
    // A dashboard can open after the mutation took its rollback snapshot.
    // Also supersede reads started before the delete finished.
    const missing = deleted || client.getQueryData<LinkStatus>(key)?.missing === true;
    client.setQueryData<LinkStatus>(key, { lookup: beginLinkedLookup(), missing });
    const chart = client.getQueryData(visualizationDetailKey(experimentId, id));
    if (missing) updateCachedLinks(client, experimentId, new Set([id]), []);
    else if (chart) updateCachedLinks(client, experimentId, new Set(), [chart]);
  };
}

export const useExperimentVisualizationDelete = (props: ExperimentVisualizationDeleteProps) => {
  const queryClient = useQueryClient();
  const listKey = visualizationListKey(props.experimentId);

  return useMutation(
    orpc.experiments.deleteExperimentVisualization.mutationOptions({
      meta: { errorToast: !props.onError },
      onMutate: async ({ visualizationId }) => {
        // Cancel any outgoing refetches so they don't overwrite our optimistic update
        await queryClient.cancelQueries({ queryKey: listKey });

        const finishLists = hideFromLists(queryClient, props.experimentId, visualizationId);
        const finishLink = beginLinkDelete(queryClient, props.experimentId, visualizationId);
        return {
          async finishDelete(deleted: boolean) {
            // Invalidation alone does not stop a prefetch started during the delete.
            if (deleted) await queryClient.cancelQueries({ queryKey: listKey });
            finishLists(deleted);
            finishLink(deleted);
          },
        };
      },
      onError: async (error, _variables, context) => {
        // Another editor may have removed the chart during our request.
        // Keep it out of every list even if the follow-up refresh fails.
        if (getOpenAPIError(error)?.status === 404) {
          await context?.finishDelete(true);
          props.onNotFound?.();
          return;
        }
        await context?.finishDelete(false);
        props.onError?.(error);
      },
      onSettled: async () => {
        // Always refetch after error or success to make sure cache is in sync with server
        await queryClient.invalidateQueries({ queryKey: listKey });
      },
      onSuccess: async (_data, _variables, context) => {
        await context.finishDelete(true);
        props.onSuccess?.();
      },
    }),
  );
};
