import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

/**
 * The only evidence a calibration is on the device rather than merely approved. Callers show a
 * failure where it happened, so the app-wide toast stays quiet.
 */
export const useReportDeviceCalibrationWrite = () => {
  const queryClient = useQueryClient();

  return useMutation(
    orpc.iot.reportDeviceCalibrationWrite.mutationOptions({
      meta: { errorToast: false },
      onSettled: async () => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.iot.getActiveDeviceCalibration.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.iot.getRunDeviceCalibration.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.iot.listCalibrationDefinitionRuns.key() }),
          queryClient.invalidateQueries({
            queryKey: orpc.iot.getCalibrationDefinitionRunChart.key(),
          }),
        ]);
      },
    }),
  );
};
