import { orpc } from "@/lib/orpc";
import { useQuery } from "@tanstack/react-query";

import type { SensorFamily } from "@repo/api/domains/protocol/protocol.schema";

/** The device a unit is registered as, by the family and serial it reported, when the caller can see it. */
export const useIotDeviceLookup = (deviceType: SensorFamily, serialNumber: string | null) =>
  useQuery(
    orpc.iot.lookupIotDevice.queryOptions({
      input: { deviceType, serialNumber: serialNumber ?? "" },
      enabled: serialNumber !== null,
    }),
  );
