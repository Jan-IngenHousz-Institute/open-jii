import { orpc } from "@/lib/orpc";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { IotDevice } from "@repo/api/domains/iot/iot.schema";

interface RegisterIotDeviceProps {
  onSuccess?: (device: IotDevice) => void;
}

/**
 * A refusal is shown where the serial was typed, so the app-wide toast stays quiet. The answer is
 * the new unit's lookup, so it reads as its device at once; every list and lookup is read again
 * behind it, and nobody waits for one.
 */
export const useRegisterIotDevice = (props: RegisterIotDeviceProps = {}) => {
  const queryClient = useQueryClient();

  return useMutation(
    orpc.iot.registerIotDevice.mutationOptions({
      meta: { errorToast: false },
      onSettled: () => {
        void queryClient.invalidateQueries({ queryKey: orpc.iot.listIotDevices.key() });
        void queryClient.invalidateQueries({ queryKey: orpc.iot.lookupIotDevice.key() });
      },
      onSuccess: (device, { deviceType, serialNumber }) => {
        queryClient.setQueryData(
          orpc.iot.lookupIotDevice.queryKey({ input: { deviceType, serialNumber } }),
          { device },
        );
        props.onSuccess?.(device);
      },
    }),
  );
};
