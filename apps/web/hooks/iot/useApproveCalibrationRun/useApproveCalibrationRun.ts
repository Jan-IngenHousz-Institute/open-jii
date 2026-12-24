import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

/**
 * The route carries only the run id, so device-scoped calibration queries are invalidated by
 * prefix. Callers show a failure where it happened, so the app-wide toast stays quiet, and a call
 * made offline fails at once instead of being held until the network is back.
 */
export const useApproveCalibrationRun = () => {
  const queryClient = useQueryClient();

  return useMutation(
    orpc.iot.approveCalibrationRun.mutationOptions({
      networkMode: "always",
      meta: { errorToast: false },
      onSettled: async () => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.iot.getCalibrationRun.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.iot.listDeviceCalibrationRuns.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.iot.listCalibrationDefinitionRuns.key() }),
          queryClient.invalidateQueries({
            queryKey: orpc.iot.getCalibrationDefinitionRunChart.key(),
          }),
          queryClient.invalidateQueries({ queryKey: orpc.iot.getActiveDeviceCalibration.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.iot.getRunDeviceCalibration.key() }),
        ]);
      },
    }),
  );
};
