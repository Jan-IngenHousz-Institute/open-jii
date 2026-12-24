interface RegisteredDevice {
  id: string;
  name: string | null;
  serialNumber: string;
  deviceType: string;
}

/** The platform's answer about a unit: its device, or the devices it may be. */
export interface UnitLookup<Device> {
  device: Device | null;
  fits?: Device[];
  uncomparable?: Device[];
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

/** The serial a unit is looked up by. One without a letter or digit could match nothing. */
export function lookupSerial(reportedSerial: string | undefined): string | null {
  const serial = reportedSerial?.trim() ?? "";
  return /[a-zA-Z0-9]/.test(serial) ? serial : null;
}

export function unitOnPort<Device extends RegisteredDevice>(
  reportedSerial: string | undefined,
  lookup: UnitLookup<Device> | undefined,
  hasFailed = false,
): UnitOnPort<Device> {
  if (reportedSerial === undefined) {
    return { kind: "waiting" };
  }

  const serial = reportedSerial.trim();
  if (serial === "") {
    return { kind: "unnamed" };
  }

  if (lookup === undefined) {
    return hasFailed ? { kind: "failed", serial } : { kind: "unchecked", serial };
  }
  if (lookup.device !== null) {
    return { kind: "registered", serial, device: lookup.device };
  }
  if (lookup.fits !== undefined) {
    return { kind: "partial", reported: serial, fits: lookup.fits };
  }
  return { kind: "unregistered", serial, uncomparable: lookup.uncomparable ?? [] };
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
