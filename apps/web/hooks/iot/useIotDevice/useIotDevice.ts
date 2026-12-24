import { orpc } from "@/lib/orpc";
import { useQuery } from "@tanstack/react-query";

import { iotDeviceQuery } from "./iot-device-query";
import type { IotDeviceQueryOptions } from "./iot-device-query";

/**
 * Fetch a single IoT device owned by the authenticated user, or nothing while no device is
 * known. The monitoring panel polls it for live connectivity via `refetchInterval`.
 */
export const useIotDevice = (deviceId: string | null, opts?: IotDeviceQueryOptions) => {
  return useQuery({
    ...iotDeviceQuery(orpc, deviceId ?? "", opts),
    enabled: deviceId !== null,
  });
};
