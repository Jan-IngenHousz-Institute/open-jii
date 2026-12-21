import { useIotDeviceLookup } from "@/hooks/iot/useIotDeviceLookup/useIotDeviceLookup";
import { useIotDevices } from "@/hooks/iot/useIotDevices/useIotDevices";
import { lookupSerial, unitOnPort } from "~/components/iot-devices/calibration/wizard/unit-on-port";

import type { SensorFamily } from "@repo/api/domains/protocol/protocol.schema";

/**
 * Which registered device the unit on a port is, by the family and serial it reported. Only a
 * MultispeQ, whose four reported bytes no lookup can match, reads the device list.
 */
export function useUnitOnPort(
  reportedSerial: string | undefined,
  family: SensorFamily,
  options?: { enabled?: boolean },
) {
  const isEnabled = options?.enabled ?? true;
  const serial = lookupSerial(reportedSerial, family);
  const hasReported = (reportedSerial?.trim() ?? "") !== "";
  const isAddressPart = family === "multispeq" && hasReported && serial === null;
  const lookup = useIotDeviceLookup(family, isEnabled ? serial : null);
  const fleet = useIotDevices({ enabled: isEnabled && isAddressPart });

  return unitOnPort(reportedSerial, family, lookup.data, fleet.data);
}
