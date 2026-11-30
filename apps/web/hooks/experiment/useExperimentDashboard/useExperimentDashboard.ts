import { usePrincipal } from "@/components/auth/principal-context";
import { waitForCurrentSession } from "@/hooks/auth/is-current-session";
import { withPrincipal } from "@/hooks/principal-query-key";
import { orpc, orpcClient } from "@/lib/orpc";
import type { QueryClient } from "@tanstack/react-query";
import { CancelledError, useQuery } from "@tanstack/react-query";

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
  // Read outside the query cache so a session switch can discard the response.
  const dashboard = await orpcClient.experiments.getExperimentDashboard({
    id: experimentId,
    dashboardId,
  });
  if (!(await isCurrent())) throw new CancelledError();

  queryClient.setQueryData(queryKey, dashboard);
  return dashboard;
}

export const useExperimentDashboard = (dashboardId: string, experimentId: string) => {
  const { userId, isPending } = usePrincipal();
  const query = useQuery({
    ...experimentDashboardQuery(dashboardId, experimentId, userId),
    enabled: !isPending,
  });

  return { ...query, isLoading: query.isPending };
};
