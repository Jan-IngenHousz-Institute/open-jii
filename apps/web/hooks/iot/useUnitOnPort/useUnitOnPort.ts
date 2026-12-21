import { useIotDeviceLookup } from "@/hooks/iot/useIotDeviceLookup/useIotDeviceLookup";
import { useIotDevices } from "@/hooks/iot/useIotDevices/useIotDevices";
import { lookupSerial, unitOnPort } from "~/components/iot-devices/calibration/wizard/unit-on-port";

import { mayHoldUncomparableSerial } from "@repo/api/domains/iot/iot.schema";
import type { SensorFamily } from "@repo/api/domains/protocol/protocol.schema";

/**
 * Which registered device the unit on a port is, by the family and serial it reported. The device
 * list is read only for what no lookup can match: a MultispeQ's four reported bytes, and the
 * devices a unit the lookup missed may be. `retry` asks again after the platform failed to answer.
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
  const mayBeUncomparable = lookup.data?.device === null && mayHoldUncomparableSerial(family);
  const fleet = useIotDevices({ enabled: isEnabled && (isAddressPart || mayBeUncomparable) });
  const hasFailed = lookup.isError || fleet.isError;

  // Only the query that failed is asked again; the other may be switched off.
  function retry() {
    void (fleet.isError ? fleet.refetch() : lookup.refetch());
  }

  return {
    unit: unitOnPort(reportedSerial, family, lookup.data, fleet.data, hasFailed),
    retry,
  };
}
