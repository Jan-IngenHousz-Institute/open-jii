import { serialsMatch } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import {
  isComparableSerial,
  isMultispeqAddressPart,
  mayHoldUncomparableSerial,
} from "@repo/api/domains/iot/iot.schema";
import type { SensorFamily } from "@repo/api/domains/protocol/protocol.schema";

interface RegisteredDevice {
  id: string;
  name: string | null;
  serialNumber: string;
  deviceType: string;
}

export type UnitOnPort<Device extends RegisteredDevice = RegisteredDevice> =
  | { kind: "waiting" }
  | { kind: "unnamed" }
  // A MultispeQ reports four bytes of its address, which no whole serial equals, so it is
  // held against the devices whose address starts or ends with them.
  | { kind: "partial"; reported: string; fits: Device[] }
  // The platform has not answered yet, so nothing is claimed about the unit.
  | { kind: "unchecked"; serial: string }
  | { kind: "failed"; serial: string }
  // No lookup finds a device registered under a serial no unit can be held against, so the
  // unit may still be one of `uncomparable`.
  | { kind: "unregistered"; serial: string; uncomparable: Device[] }
  | { kind: "registered"; serial: string; device: Device };

/** What the Register device dialog starts from for a unit nobody registered. */
export interface RegisterPrefill {
  serialNumber: string;
  /** The four bytes a MultispeQ reported, which the typed address has to hold. */
  reportedAddressPart?: string;
}

function isAddressPart(serial: string, family: SensorFamily) {
  return family === "multispeq" && isMultispeqAddressPart(serial);
}

/**
 * The serial a unit is looked up by: the one it reported, once it reported one the platform
 * could hold as a whole serial. Families that report none ask nothing.
 */
export function lookupSerial(reportedSerial: string | undefined, family: SensorFamily) {
  const serial = reportedSerial?.trim() ?? "";
  const isWhole = /[a-zA-Z0-9]/.test(serial) && !isAddressPart(serial, family);
  return isWhole ? serial : null;
}

export function unitOnPort<Device extends RegisteredDevice>(
  reportedSerial: string | undefined,
  family: SensorFamily,
  lookup: { device: Device | null } | undefined,
  fleet: Device[] | undefined,
  hasFailed = false,
): UnitOnPort<Device> {
  if (reportedSerial === undefined) {
    return { kind: "waiting" };
  }

  const serial = reportedSerial.trim();
  if (serial === "") {
    return { kind: "unnamed" };
  }

  if (isAddressPart(serial, family)) {
    if (fleet === undefined) {
      return hasFailed ? { kind: "failed", serial } : { kind: "unchecked", serial };
    }
    const fits = fleet.filter(
      (device) => device.deviceType === family && serialsMatch(serial, device.serialNumber, family),
    );
    return { kind: "partial", reported: serial, fits };
  }

  if (lookup === undefined) {
    return hasFailed ? { kind: "failed", serial } : { kind: "unchecked", serial };
  }

  if (lookup.device !== null) {
    return { kind: "registered", serial, device: lookup.device };
  }

  const isFleetNeeded = mayHoldUncomparableSerial(family);
  if (isFleetNeeded && fleet === undefined) {
    return hasFailed ? { kind: "failed", serial } : { kind: "unchecked", serial };
  }
  const uncomparable = (fleet ?? []).filter(
    (device) => device.deviceType === family && !isComparableSerial(device.serialNumber, family),
  );
  return { kind: "unregistered", serial, uncomparable };
}

/** A unit the lookup did not find that may be a device only the operator can name. */
export function mayBeUncomparableDevice(unit: UnitOnPort): boolean {
  return unit.kind === "unregistered" && unit.uncomparable.length > 0;
}

/**
 * A unit that may be one the operator can see is never offered Register. A family that reports
 * no serial cannot be looked up, so its operator decides.
 */
export function offersRegister(unit: UnitOnPort): boolean {
  switch (unit.kind) {
    case "unregistered":
    case "unnamed":
      return true;
    case "partial":
      return unit.fits.length === 0;
    default:
      return false;
  }
}

export function registerPrefill(unit: UnitOnPort): RegisterPrefill {
  switch (unit.kind) {
    case "unregistered":
      return { serialNumber: unit.serial };
    case "partial":
      return { serialNumber: "", reportedAddressPart: unit.reported };
    default:
      return { serialNumber: "" };
  }
}
