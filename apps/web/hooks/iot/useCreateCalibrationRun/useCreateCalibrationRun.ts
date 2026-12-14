import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

/**
 * The backend runs the sandbox synchronously and answers with the finished run; nothing polls.
 * The wizard shows a failure in its own words, so the app-wide toast stays quiet.
 */
export const useCreateCalibrationRun = () => {
  const queryClient = useQueryClient();

  return useMutation(
    orpc.iot.createCalibrationRun.mutationOptions({
      meta: { errorToast: false },
      onSettled: async (data, error, variables) => {
        await queryClient.invalidateQueries({
          queryKey: orpc.iot.listDeviceCalibrationRuns.queryKey({
            input: { deviceId: variables.deviceId },
          }),
        });
      },
    }),
  );
};
