import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

interface MarkIotDeviceBenchReferenceProps {
  onSuccess?: () => void;
}

export const useMarkIotDeviceBenchReference = (props: MarkIotDeviceBenchReferenceProps = {}) => {
  const queryClient = useQueryClient();

  return useMutation(
    orpc.iot.markIotDeviceBenchReference.mutationOptions({
      onSettled: async () => {
        await queryClient.invalidateQueries({ queryKey: orpc.iot.listIotDevices.key() });
        await queryClient.invalidateQueries({ queryKey: orpc.iot.getIotDevice.key() });
      },
      onSuccess: () => {
        props.onSuccess?.();
      },
    }),
  );
};
