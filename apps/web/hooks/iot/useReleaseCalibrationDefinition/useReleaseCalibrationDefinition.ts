import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

/** The page, the library and the device picker all read whether a calibration is a draft. */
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
        ]);
      },
    }),
  );
};
