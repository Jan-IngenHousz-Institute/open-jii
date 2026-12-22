import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useContext } from "react";

import {
  DashboardVisualizationIds,
  experimentVisualizationIndexOptions,
  useMissingLink,
} from "../useExperimentVisualizationIndex/useExperimentVisualizationIndex";
import { visualizationDetailOptions } from "./visualization-detail";

const STALE_TIME = 2 * 60 * 1000;

export const useExperimentVisualization = (visualizationId: string, experimentId: string) => {
  const queryClient = useQueryClient();
  const ids = useContext(DashboardVisualizationIds);
  const indexKey = experimentVisualizationIndexOptions(experimentId, ids).queryKey;
  const missing = useMissingLink(experimentId, visualizationId, "detail");

  return useQuery({
    ...visualizationDetailOptions(experimentId, visualizationId),
    // A dashboard has already listed the experiment's visualizations; start
    // from that row and let it age with the list instead of fetching again.
    initialData: () =>
      missing
        ? undefined
        : queryClient.getQueryData(indexKey)?.find((item) => item.id === visualizationId),
    initialDataUpdatedAt: () => queryClient.getQueryState(indexKey)?.dataUpdatedAt,
    // The inspector can finish a read started before another dashboard
    // established the chart was missing. Only a newer read can restore it.
    select: (chart) => (missing ? undefined : chart),
    staleTime: missing ? 0 : STALE_TIME,
  });
};
