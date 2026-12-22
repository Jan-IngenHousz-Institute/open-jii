import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

/** Callers say what was refused beside the edit, so the app-wide toast stays quiet. */
export const useUpdateCalibrationDefinition = (definitionId: string) => {
  const queryClient = useQueryClient();

  return useMutation(
    orpc.iot.updateCalibrationDefinition.mutationOptions({
      meta: { errorToast: false },
      onSuccess: async () => {
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: orpc.iot.getCalibrationDefinition.key({ input: { definitionId } }),
          }),
          queryClient.invalidateQueries({ queryKey: orpc.iot.listCalibrationDefinitions.key() }),
        ]);
      },
    }),
  );
};
