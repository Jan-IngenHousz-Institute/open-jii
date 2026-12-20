import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

interface UnmarkIotDeviceBenchReferenceProps {
  onSuccess?: () => void;
}

export const useUnmarkIotDeviceBenchReference = (
  props: UnmarkIotDeviceBenchReferenceProps = {},
) => {
  const queryClient = useQueryClient();

  return useMutation(
    orpc.iot.unmarkIotDeviceBenchReference.mutationOptions({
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
