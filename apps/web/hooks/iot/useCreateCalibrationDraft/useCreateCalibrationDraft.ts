import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

/** The page turns into the draft, and the library and device picker read the new number. */
export const useCreateCalibrationDraft = () => {
  const queryClient = useQueryClient();

  return useMutation(
    orpc.iot.createCalibrationDraft.mutationOptions({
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
