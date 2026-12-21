import { orpc } from "@/lib/orpc";
import { useQuery } from "@tanstack/react-query";

import type { DeviceActionKind } from "@repo/api/domains/iot/device-action/iot-device-action.schema";

/** The newest page of a device's actions of one kind, from the device action record. */
export const useDeviceActions = (
  deviceId: string,
  kind: DeviceActionKind,
  options?: { enabled?: boolean },
) =>
  useQuery(
    orpc.iot.listDeviceActions.queryOptions({
      input: { deviceId, kind },
      enabled: options?.enabled ?? true,
    }),
  );
