import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";

import { getOpenAPIError } from "@repo/api/shared/openapi-error";

import {
  beginLinkedLookup,
  visualizationDetailKey,
} from "../useExperimentVisualization/visualization-detail";
import {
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
  const listKey = orpc.experiments.listExperimentVisualizations.key({
    input: { id: props.experimentId },
  });

  return useMutation(
    orpc.experiments.deleteExperimentVisualization.mutationOptions({
      meta: { errorToast: !props.onError },
      onMutate: async ({ visualizationId }) => {
        // Cancel any outgoing refetches so they don't overwrite our optimistic update
        await queryClient.cancelQueries({ queryKey: listKey });

        const previousLists = queryClient.getQueriesData<ListRows>({
          queryKey: listKey,
        });
        queryClient.setQueriesData<ListRows>({ queryKey: listKey }, (list) =>
          list?.filter((visualization) => visualization.id !== visualizationId),
        );

        const finishDelete = beginLinkDelete(queryClient, props.experimentId, visualizationId);
        return { previousLists, finishDelete };
      },
      onError: (error, { visualizationId }, context) => {
        // Another editor may have removed the chart during our request.
        // Keep it out of every list even if the follow-up refresh fails.
        if (getOpenAPIError(error)?.status === 404) {
          context?.finishDelete(true);
          props.onNotFound?.();
          return;
        }
        // Other charts may have been deleted or edited while this request was pending.
        for (const [queryKey, previous] of context?.previousLists ?? []) {
          if (!previous) continue;
          const index = previous.findIndex((chart) => chart.id === visualizationId);
          if (index < 0) continue;
          queryClient.setQueryData<ListRows>(queryKey, (current) => {
            if (!current || current.some((chart) => chart.id === visualizationId)) return undefined;
            const restored = current.slice();
            restored.splice(index, 0, previous[index]);
            return restored;
          });
        }
        context?.finishDelete(false);
        props.onError?.(error);
      },
      onSettled: async () => {
        // Always refetch after error or success to make sure cache is in sync with server
        await queryClient.invalidateQueries({ queryKey: listKey });
      },
      onSuccess: (_data, _variables, context) => {
        context.finishDelete(true);
        props.onSuccess?.();
      },
    }),
  );
};
