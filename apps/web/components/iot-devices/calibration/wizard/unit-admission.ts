import { allowsDeviceAction } from "@repo/api/domains/iot/device-actions";
import type { IotDeviceDetail, UnitIdentity } from "@repo/api/domains/iot/iot.schema";
import type { SensorFamily } from "@repo/api/domains/protocol/protocol.schema";

type DeviceOnRecord = Pick<
  IotDeviceDetail,
  "id" | "serialNumber" | "benchReferenceAt" | "capabilities"
>;

/** What the platform holds of the device the unit was matched to. */
export type DeviceRead =
  | { kind: "unmatched" }
  | { kind: "reading" }
  | { kind: "failed" }
  /** The platform answered that the operator may not open the device, so asking again changes nothing. */
  | { kind: "forbidden" }
  | { kind: "read"; device: DeviceOnRecord };

/** The unit as its port answered. */
export interface AnsweredUnit {
  /** Absent for a unit read in its bootloader, which is known by its chip and answers as no family. */
  family: SensorFamily | undefined;
  identity: UnitIdentity | undefined;
}

export type UnitRefusal =
  | { kind: "wrongFamily"; expected: SensorFamily; actual: SensorFamily }
  | { kind: "wrongUnit"; reported: string; expected: string }
  | { kind: "benchReference"; deviceId: string; deviceSerial: string; mayUnmark: boolean }
  | { kind: "noEditAccess" };

export type UnitAdmission =
  | { kind: "noUnit" }
  /** Something is on the port, and nobody has said which device it is. */
  | { kind: "unmatched" }
  | { kind: "reading" }
  | { kind: "unread" }
  | { kind: "refused"; refusal: UnitRefusal }
  | { kind: "admitted" };

/** Why the unit on the port cannot take a device's coefficients, or null when nothing it says forbids it. */
export function refuseWrite(
  expected: SensorFamily,
  unit: AnsweredUnit | undefined,
): UnitRefusal | null {
  if (unit === undefined) {
    return null;
  }
  // Another family's serial says nothing about this device, so the family is compared first.
  if (unit.family !== undefined && unit.family !== expected) {
    return { kind: "wrongFamily", expected, actual: unit.family };
  }
  if (unit.identity?.kind === "mismatch") {
    const { reported, expected: registered } = unit.identity;
    return { kind: "wrongUnit", reported, expected: registered };
  }
  return null;
}

/**
 * Whether the unit on the port may be measured, and why not. The server refuses the same runs;
 * asked here, a refusal costs the operator no capture.
 */
export function admitUnit(
  expected: SensorFamily,
  unit: AnsweredUnit | undefined,
  record: DeviceRead,
): UnitAdmission {
  const unitRefusal = refuseWrite(expected, unit);
  if (record.kind === "forbidden") {
    return { kind: "refused", refusal: unitRefusal ?? { kind: "noEditAccess" } };
  }
  const refusal = unitRefusal ?? refuseDevice(record);
  if (refusal !== null) {
    return { kind: "refused", refusal };
  }
  if (unit === undefined) {
    return { kind: "noUnit" };
  }

  switch (record.kind) {
    case "unmatched":
      return { kind: "unmatched" };
    case "reading":
      return { kind: "reading" };
    case "failed":
      return { kind: "unread" };
    case "read":
      return { kind: "admitted" };
  }
}

function refuseDevice(record: DeviceRead): UnitRefusal | null {
  if (record.kind !== "read") {
    return null;
  }

  const { id, serialNumber, benchReferenceAt, capabilities } = record.device;
  if (benchReferenceAt !== null) {
    return {
      kind: "benchReference",
      deviceId: id,
      deviceSerial: serialNumber,
      mayUnmark: allowsDeviceAction(capabilities, "markBenchReference"),
    };
  }
  return allowsDeviceAction(capabilities, "calibrate") ? null : { kind: "noEditAccess" };
}
