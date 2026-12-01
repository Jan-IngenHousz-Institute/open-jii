import { useMutation, useQueryClient } from "@tanstack/react-query";
import { orpc } from "~/lib/orpc";

import type { ExperimentDataResponse } from "@repo/api/domains/experiment/data/experiment-data.schema";

import { useExperimentAnnotationOptimisticUpdate } from "../useExperimentAnnotationOptimisticUpdate/useExperimentAnnotationOptimisticUpdate";

export const useExperimentAnnotationAddBulk = () => {
  const queryClient = useQueryClient();
  const { update } = useExperimentAnnotationOptimisticUpdate();

  const dataKey = orpc.experiments.queryExperimentData.key();

  return useMutation(
    orpc.experiments.addAnnotationsBulk.mutationOptions({
      onMutate: async (variables) => {
        await queryClient.cancelQueries({ queryKey: dataKey });

        const previousData = queryClient.getQueriesData<ExperimentDataResponse>({
          queryKey: dataKey,
        });

        queryClient.setQueriesData<ExperimentDataResponse>({ queryKey: dataKey }, (oldData) => {
          if (!oldData?.[0]?.data) return oldData;

          return update(oldData, variables.tableName, variables.rowIds, variables.annotation);
        });

        return { previousData };
      },
      onError: async (_err, _variables, context) => {
        if (context?.previousData) {
          context.previousData.forEach(([queryKey, data]) => {
            queryClient.setQueryData(queryKey, data);
          });
        }
        await queryClient.invalidateQueries({ queryKey: dataKey });
      },
    }),
  );
};
