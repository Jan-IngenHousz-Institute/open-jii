import type { QueryUtils } from "@/lib/orpc";

export interface IotDeviceQueryOptions {
  refetchInterval?: number;
  /** Zero for a caller that has to see a change another tab makes as soon as this one is back. */
  staleTime?: number;
}

/** The device query, built the same way for the hook and for the server that prefetches it. */
export function iotDeviceQuery(utils: QueryUtils, deviceId: string, opts?: IotDeviceQueryOptions) {
  return utils.iot.getIotDevice.queryOptions({
    input: { deviceId },
    // Spread, since an option set to undefined replaces the client's own default.
    ...opts,
  });
}
