import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

export const useUpdateIotDevice = () => {
  const queryClient = useQueryClient();

  return useMutation(
    orpc.iot.updateIotDevice.mutationOptions({
      onSuccess: async () => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.iot.getIotDevice.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.iot.listIotDevices.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.iot.listIotDeviceGroupMembers.key() }),
          queryClient.invalidateQueries({
            queryKey: orpc.experiments.listExperimentDevices.key(),
          }),
        ]);
      },
    }),
  );
};
