import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

/** The page, its Versions list, the library and the device picker all read what a release changes. */
export const useReleaseCalibrationDefinition = () => {
  const queryClient = useQueryClient();

  return useMutation(
    orpc.iot.releaseCalibrationDefinition.mutationOptions({
      onSettled: async (_data, _error, variables) => {
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: orpc.iot.getCalibrationDefinition.queryKey({
              input: { definitionId: variables.definitionId },
            }),
          }),
          queryClient.invalidateQueries({ queryKey: orpc.iot.listCalibrationDefinitions.key() }),
          queryClient.invalidateQueries({
            queryKey: orpc.iot.listCalibrationDefinitionVersions.queryKey({
              input: { definitionId: variables.definitionId },
            }),
          }),
        ]);
      },
    }),
  );
};
