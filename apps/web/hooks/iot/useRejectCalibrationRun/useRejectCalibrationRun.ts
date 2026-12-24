import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

/** Callers show a failure where it happened, so the app-wide toast stays quiet. */
export const useRejectCalibrationRun = () => {
  const queryClient = useQueryClient();

  return useMutation(
    orpc.iot.rejectCalibrationRun.mutationOptions({
      meta: { errorToast: false },
      onSettled: async () => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.iot.getCalibrationRun.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.iot.listDeviceCalibrationRuns.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.iot.listCalibrationDefinitionRuns.key() }),
          queryClient.invalidateQueries({
            queryKey: orpc.iot.getCalibrationDefinitionRunChart.key(),
          }),
          queryClient.invalidateQueries({ queryKey: orpc.iot.getRunDeviceCalibration.key() }),
        ]);
      },
    }),
  );
};
