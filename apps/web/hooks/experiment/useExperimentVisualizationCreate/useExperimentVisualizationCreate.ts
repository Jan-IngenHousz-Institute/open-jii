import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { MutationKey } from "@tanstack/react-query";

import type { ExperimentVisualization } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

interface ExperimentVisualizationCreateProps {
  experimentId: string;
  /** Keeps what came of it in the cache under this key, until the page is reloaded. */
  keepAs?: MutationKey;
  onSuccess?: (visualization: ExperimentVisualization) => void;
}

export const useExperimentVisualizationCreate = (props: ExperimentVisualizationCreateProps) => {
  const queryClient = useQueryClient();

  return useMutation(
    orpc.experiments.createExperimentVisualization.mutationOptions({
      ...(props.keepAs && { mutationKey: props.keepAs, gcTime: Infinity }),
      onMutate: async () => {
        // Cancel any outgoing refetches so they don't overwrite our optimistic update
        await queryClient.cancelQueries({
          queryKey: orpc.experiments.listExperimentVisualizations.key({
            input: { id: props.experimentId },
          }),
        });
      },
      onSettled: async () => {
        // Always refetch after error or success to make sure cache is in sync with server
        await queryClient.invalidateQueries({
          queryKey: orpc.experiments.listExperimentVisualizations.key({
            input: { id: props.experimentId },
          }),
        });
      },
      onSuccess: (data) => {
        props.onSuccess?.(data);
      },
    }),
  );
};
