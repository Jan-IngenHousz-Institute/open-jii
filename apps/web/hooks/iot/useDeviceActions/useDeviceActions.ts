import { orpc } from "@/lib/orpc";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import type { DeviceActionKind } from "@repo/api/domains/iot/device-action/iot-device-action.schema";

/** One page of a device's actions of one kind, newest first, from the device action record. */
export const useDeviceActions = (
  deviceId: string,
  kind: DeviceActionKind,
  page: number,
  options?: { enabled?: boolean },
) =>
  useQuery({
    ...orpc.iot.listDeviceActions.queryOptions({
      input: { deviceId, kind, page },
      enabled: options?.enabled ?? true,
    }),
    placeholderData: keepPreviousData,
  });
