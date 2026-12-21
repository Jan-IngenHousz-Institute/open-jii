import { serialsMatch } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import type { CalibrationFamily } from "@repo/api/domains/iot/calibration/iot-calibration.schema";

interface RegisteredDevice {
  id: string;
  name: string | null;
  serialNumber: string;
  deviceType: string;
}

export type UnitOnPort =
  | { kind: "waiting" }
  | { kind: "unnamed" }
  | { kind: "unregistered"; serial: string }
  /** More than one device fits a partial identifier, so none is picked for the operator. */
  | { kind: "ambiguous"; serial: string }
  | { kind: "registered"; serial: string; device: RegisteredDevice };

export function unitOnPort(
  reportedSerial: string | undefined,
  family: CalibrationFamily,
  fleet: RegisteredDevice[] | undefined,
): UnitOnPort {
  if (reportedSerial === undefined || reportedSerial.trim() === "") {
    return reportedSerial === undefined ? { kind: "waiting" } : { kind: "unnamed" };
  }

  // Family as well as serial: two families could print the same identifier, and a
  // procedure is only ever run against the family it was written for.
  const fitting = (fleet ?? []).filter(
    (candidate) =>
      candidate.deviceType === family &&
      serialsMatch(reportedSerial, candidate.serialNumber, family),
  );

  if (fitting.length > 1) {
    return { kind: "ambiguous", serial: reportedSerial };
  }

  const device = fitting.at(0);
  return device === undefined
    ? { kind: "unregistered", serial: reportedSerial }
    : { kind: "registered", serial: reportedSerial, device };
}
