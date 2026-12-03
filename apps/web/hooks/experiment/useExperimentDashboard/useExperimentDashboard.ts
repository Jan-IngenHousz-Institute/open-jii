import { usePrincipal } from "@/components/auth/principal-context";
import { waitForCurrentSession } from "@/hooks/auth/is-current-session";
import { withPrincipal } from "@/hooks/principal-query-key";
import { orpc, orpcClient } from "@/lib/orpc";
import type { QueryClient } from "@tanstack/react-query";
import { CancelledError, matchQuery, useQuery } from "@tanstack/react-query";

import type { ExperimentDashboard } from "@repo/api/domains/experiment/dashboards/experiment-dashboards.schema";

export function experimentDashboardQuery(
  dashboardId: string,
  experimentId: string,
  userId: string | undefined,
) {
  const input = { id: experimentId, dashboardId };
  const key = orpc.experiments.getExperimentDashboard.queryKey({ input });
  return orpc.experiments.getExperimentDashboard.queryOptions({
    input,
    queryKey: withPrincipal(key, userId),
  });
}

export async function reloadExperimentDashboard(
  queryClient: QueryClient,
  {
    dashboardId,
    experimentId,
    userId,
    sessionId,
  }: {
    dashboardId: string;
    experimentId: string;
    userId: string | undefined;
    sessionId: string | undefined;
  },
) {
  const { queryKey } = experimentDashboardQuery(dashboardId, experimentId, userId);
  const isCurrent = () => waitForCurrentSession(queryClient, userId, sessionId);
  if (!(await isCurrent())) throw new CancelledError();

  // A detail request started during the PATCH can still return the old widgets.
  await queryClient.cancelQueries({ queryKey, exact: true });
  let liveRead: { dashboard: ExperimentDashboard } | { error: unknown } | undefined;
  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || !matchQuery({ queryKey, exact: true }, event.query)) return;
    if (event.action.type === "error") liveRead = { error: event.action.error };
    if (event.action.type === "success" && !event.action.manual) {
      const dashboard = queryClient.getQueryData<ExperimentDashboard>(queryKey);
      if (dashboard) liveRead = { dashboard };
    }
  });

  // Read outside the query cache so a session switch can discard the response.
  try {
    const closeRead = await orpcClient.experiments
      .getExperimentDashboard({ id: experimentId, dashboardId })
      .then(
        (dashboard) => ({ dashboard }),
        (error: unknown) => ({ error }),
      );
    if (!(await isCurrent())) throw new CancelledError();

    const latest = liveRead ?? closeRead;
    if ("error" in latest) throw latest.error;
    if (!liveRead) queryClient.setQueryData(queryKey, latest.dashboard);
    return latest.dashboard;
  } finally {
    unsubscribe();
  }
}

export const useExperimentDashboard = (dashboardId: string, experimentId: string) => {
  const { userId, isPending } = usePrincipal();
  const query = useQuery({
    ...experimentDashboardQuery(dashboardId, experimentId, userId),
    enabled: !isPending,
  });

  return { ...query, isLoading: query.isPending };
};
