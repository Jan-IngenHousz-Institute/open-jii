import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

interface DeleteIotDeviceProps {
  onSuccess?: () => void;
}

/** Callers show a failure where it happened, so the app-wide toast stays quiet. */
export const useDeleteIotDevice = (props: DeleteIotDeviceProps = {}) => {
  const queryClient = useQueryClient();

  return useMutation(
    orpc.iot.deleteIotDevice.mutationOptions({
      meta: { errorToast: false },
      onSettled: async () => {
        await queryClient.invalidateQueries({ queryKey: orpc.iot.listIotDevices.key() });
        await queryClient.invalidateQueries({ queryKey: orpc.iot.getIotDevice.key() });
        // Deleting a device cascades its experiment bindings away.
        await queryClient.invalidateQueries({
          queryKey: orpc.experiments.listExperimentDevices.key(),
        });
        await queryClient.invalidateQueries({ queryKey: orpc.iot.listDeviceExperiments.key() });
      },
      onSuccess: () => {
        props.onSuccess?.();
      },
    }),
  );
};
