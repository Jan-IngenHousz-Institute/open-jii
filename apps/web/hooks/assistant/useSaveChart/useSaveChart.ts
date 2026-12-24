import { useExperimentVisualizationCreate } from "@/hooks/experiment/useExperimentVisualizationCreate/useExperimentVisualizationCreate";
import { useMutationState, useQueryClient } from "@tanstack/react-query";
import type { MutationState } from "@tanstack/react-query";

import type { AssistantChartPart } from "@repo/api/domains/assistant/assistant.schema";
import type { ExperimentVisualization } from "@repo/api/domains/experiment/visualizations/experiment-visualizations.schema";

/** Saves a chart of an answer to its experiment, once. */
export function useSaveChart(turnId: string, part: AssistantChartPart) {
  const { experimentId } = part;
  const queryClient = useQueryClient();
  const mutationKey = ["assistant-chart", turnId, part];
  const filters = { mutationKey, exact: true };
  const { mutate } = useExperimentVisualizationCreate({ experimentId, keepAs: mutationKey });
  // Asked of the cache, because a card that comes back does not know what it sent before.
  const saves = useMutationState({
    filters,
    select: ({ state }) => state as MutationState<ExperimentVisualization>,
  });

  return {
    saved: saves.find(({ status }) => status === "success")?.data,
    isSaving: saves.some(({ status }) => status === "pending"),
    save: (chart: AssistantChartPart["chart"]) => {
      // A second click can come before the button is drawn as disabled.
      if (queryClient.isMutating(filters) === 0) mutate({ id: experimentId, ...chart });
    },
  };
}
