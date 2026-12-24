import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

/**
 * The backend runs the sandbox synchronously and answers with the finished run; nothing polls.
 * Callers show a failure where it happened, so the app-wide toast stays quiet, and a call made
 * offline fails at once instead of being held until the network is back.
 */
export const useCreateCalibrationRun = () => {
  const queryClient = useQueryClient();

  return useMutation(
    orpc.iot.createCalibrationRun.mutationOptions({
      networkMode: "always",
      meta: { errorToast: false },
      onSettled: async () => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.iot.listDeviceCalibrationRuns.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.iot.listCalibrationDefinitionRuns.key() }),
          queryClient.invalidateQueries({
            queryKey: orpc.iot.getCalibrationDefinitionRunChart.key(),
          }),
        ]);
      },
    }),
  );
};
