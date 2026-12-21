import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { IotDevice } from "@repo/api/domains/iot/iot.schema";

interface RegisterIotDeviceProps {
  onSuccess?: (device: IotDevice) => void;
}

/**
 * The dialog says why a registration was refused, so the app-wide toast stays quiet. A unit
 * found by its serial on a port is looked up again, so it reads as the device it now is.
 */
export const useRegisterIotDevice = (props: RegisterIotDeviceProps = {}) => {
  const queryClient = useQueryClient();

  return useMutation(
    orpc.iot.registerIotDevice.mutationOptions({
      meta: { errorToast: false },
      onSettled: async () => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.iot.listIotDevices.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.iot.lookupIotDevice.key() }),
        ]);
      },
      onSuccess: (data) => {
        props.onSuccess?.(data);
      },
    }),
  );
};
