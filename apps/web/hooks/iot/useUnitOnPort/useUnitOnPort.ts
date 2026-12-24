import { useIotDeviceLookup } from "@/hooks/iot/useIotDeviceLookup/useIotDeviceLookup";
import { lookupSerial, unitOnPort } from "~/components/iot-devices/calibration/wizard/unit-on-port";

import type { SensorFamily } from "@repo/api/domains/protocol/protocol.schema";

/**
 * Which registered device the unit on a port is, by the family and serial it reported. A unit the
 * platform cannot settle on one device for comes with the devices it may be, from the same answer.
 * `retry` asks again after the platform failed to answer.
 */
export function useUnitOnPort(
  reportedSerial: string | undefined,
  family: SensorFamily,
  options?: { enabled?: boolean },
) {
  const isEnabled = options?.enabled ?? true;
  const lookup = useIotDeviceLookup(family, isEnabled ? lookupSerial(reportedSerial) : null);

  function retry() {
    void lookup.refetch();
  }

  return { unit: unitOnPort(reportedSerial, lookup.data, lookup.isError), retry };
}
