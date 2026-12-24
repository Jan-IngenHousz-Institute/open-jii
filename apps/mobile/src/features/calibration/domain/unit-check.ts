import { serialsMatch } from "@repo/api/domains/iot/calibration/iot-calibration.schema";
import { isComparableSerial } from "@repo/api/domains/iot/iot.schema";
import type { SensorFamily } from "@repo/api/domains/protocol/protocol.schema";

/**
 * The unit the phone holds against the device the coefficients belong to. Over Bluetooth a
 * MultispeQ is held by the full address the phone connected to; over USB only by the four bytes
 * it reports, which fit at one end of the registered address.
 */
export type UnitCheck =
  | { kind: "match"; reported: string }
  | { kind: "mismatch"; reported: string; registered: string }
  /** The device was registered under a serial nothing the unit says can be held against. */
  | { kind: "uncomparable"; reported: string }
  | { kind: "unnamed" };

export function checkUnit(
  reported: string | undefined,
  registered: string,
  family: SensorFamily,
): UnitCheck {
  if (reported === undefined || reported.trim() === "") {
    return { kind: "unnamed" };
  }
  if (!isComparableSerial(registered, family)) {
    return { kind: "uncomparable", reported };
  }
  return serialsMatch(reported, registered, family)
    ? { kind: "match", reported }
    : { kind: "mismatch", reported, registered };
}

/** Only a unit that is plainly another one is refused; the operator confirms the rest by name. */
export function mayWriteTo(unit: UnitCheck): boolean {
  return unit.kind !== "mismatch";
}
