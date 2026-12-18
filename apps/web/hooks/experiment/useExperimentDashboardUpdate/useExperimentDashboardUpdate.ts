import { usePrincipalSession } from "@/components/auth/principal-context";
import { isCurrentSession } from "@/hooks/auth/is-current-session";
import { orpc, orpcClient } from "@/lib/orpc";
import { CancelledError, useMutation, useQueryClient } from "@tanstack/react-query";

import type { ExperimentDashboard } from "@repo/api/domains/experiment/dashboards/experiment-dashboards.schema";
import { getOpenAPIError } from "@repo/api/shared/openapi-error";

import { experimentAccessQueryKey } from "../useExperimentAccess/experiment-access-query";
import { experimentDashboardQuery } from "../useExperimentDashboard/useExperimentDashboard";

interface ExperimentDashboardUpdateProps {
  experimentId: string;
  onSuccess?: (dashboard: ExperimentDashboard) => void;
  verifyBeforeDispatch?: () => Promise<boolean> | undefined;
}

export const useExperimentDashboardUpdate = (props: ExperimentDashboardUpdateProps) => {
  const queryClient = useQueryClient();
  const { userId, sessionId } = usePrincipalSession();

  return useMutation(
    orpc.experiments.updateExperimentDashboard.mutationOptions({
      mutationFn: async (input) => {
        const verification = props.verifyBeforeDispatch?.();
        if (verification && !(await verification)) throw new CancelledError();
        return orpcClient.experiments.updateExperimentDashboard(input);
      },
      onSuccess: (data) => {
        queryClient.setQueryData(
          experimentDashboardQuery(data.id, props.experimentId, userId).queryKey,
          data,
        );
        props.onSuccess?.(data);
      },
      onError: async (error) => {
        if (getOpenAPIError(error)?.status !== 403 || !(await isCurrentSession(sessionId))) return;
        await queryClient.invalidateQueries({
          queryKey: experimentAccessQueryKey(userId, props.experimentId),
          exact: true,
        });
      },
      onSettled: async (_data, error) => {
        if (error instanceof CancelledError) return;
        await queryClient.invalidateQueries({
          queryKey: orpc.experiments.listExperimentDashboards.key({
            input: { id: props.experimentId },
          }),
        });
      },
    }),
  );
};
