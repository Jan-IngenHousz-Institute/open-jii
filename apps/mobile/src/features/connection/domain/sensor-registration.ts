import {
  isMultispeqAddress,
  isAddressPart,
  multispeqAddressHolds,
} from "@repo/api/domains/iot/iot.schema";
import type { IotDevice, LookupIotDeviceResponse } from "@repo/api/domains/iot/iot.schema";
import type { SensorFamily } from "@repo/api/domains/protocol/protocol.schema";

export type RegisterableSensor = Extract<SensorFamily, "ambit" | "minipar" | "multispeq">;

const REGISTERABLE_SENSORS: readonly RegisterableSensor[] = ["ambit", "minipar", "multispeq"];

export function isRegisterableSensor(family: SensorFamily): family is RegisterableSensor {
  return REGISTERABLE_SENSORS.some((sensor) => sensor === family);
}

interface SerialKey {
  kind: "serial";
  family: RegisterableSensor;
  serial: string;
}

/**
 * What the phone asks the lookup with: a whole serial, or the four bytes a MultispeQ reports over
 * USB, which only say which registered MultispeQs they fit.
 */
export type SensorKey =
  | SerialKey
  | { kind: "addressPart"; family: "multispeq"; addressPart: string };

/**
 * A MultispeQ is keyed by the full Bluetooth address the phone connected to, never by the four
 * bytes it reports; without that address the four bytes only narrow the search.
 */
export function sensorKey(
  family: RegisterableSensor,
  reportedSerial: string | undefined,
  connectedAddress: string | undefined,
): SensorKey | undefined {
  if (family !== "multispeq") {
    return reportedSerial === undefined
      ? undefined
      : { kind: "serial", family, serial: reportedSerial };
  }

  if (connectedAddress !== undefined) {
    return { kind: "serial", family, serial: connectedAddress };
  }
  if (reportedSerial !== undefined && isAddressPart(reportedSerial, family)) {
    return { kind: "addressPart", family, addressPart: reportedSerial };
  }
  if (reportedSerial !== undefined && isMultispeqAddress(reportedSerial)) {
    return { kind: "serial", family, serial: reportedSerial };
  }
  return undefined;
}

/** What the sensor reported itself as: a whole serial, or the four bytes a MultispeQ gives over USB. */
export function reportedSerialOf(key: SensorKey): string {
  return key.kind === "serial" ? key.serial : key.addressPart;
}

/**
 * A registered sensor names its device, except a MultispeQ over USB whose four bytes fit more
 * than one: then only the full address it connects with over Bluetooth can tell which it is. One
 * that may be a device registered under a serial it cannot be held against is whichever of
 * `candidates` the operator chose, or none of them.
 */
export type SensorRegistration =
  | { kind: "unknown" }
  /** The lookup was asked and gave no answer, so it can be asked again. */
  | { kind: "lookupFailed"; key: SensorKey }
  | { kind: "registered"; key: SensorKey; device: IotDevice | null }
  | { kind: "mayBeRegistered"; key: SerialKey; candidates: IotDevice[]; chosen: IotDevice | null }
  | { kind: "unregistered"; key: SensorKey };

/**
 * Nothing is said about a sensor until the phone is online and the lookup has answered or failed. A
 * choice stands only while the lookup still answers its device as a candidate.
 */
export function sensorRegistration(
  key: SensorKey | undefined,
  answer: LookupIotDeviceResponse | undefined,
  isOnline: boolean,
  chosenDeviceId?: string,
  hasLookupFailed = false,
): SensorRegistration {
  if (key === undefined || !isOnline) {
    return { kind: "unknown" };
  }
  if (answer === undefined) {
    return hasLookupFailed ? { kind: "lookupFailed", key } : { kind: "unknown" };
  }

  if (key.kind === "addressPart") {
    const fits = answer.fits ?? [];
    return fits.length === 0
      ? { kind: "unregistered", key }
      : { kind: "registered", key, device: fits.length === 1 ? fits[0] : null };
  }

  if (answer.device !== null) {
    return { kind: "registered", key, device: answer.device };
  }

  const candidates = answer.uncomparable ?? [];
  if (candidates.length === 0) {
    return { kind: "unregistered", key };
  }
  const chosen = candidates.find((candidate) => candidate.id === chosenDeviceId) ?? null;
  return { kind: "mayBeRegistered", key, candidates, chosen };
}

/** The device a sensor's calibrations belong to, once the lookup or the operator has named it. */
export function deviceOfSensor(registration: SensorRegistration): IotDevice | undefined {
  switch (registration.kind) {
    case "registered":
      return registration.device ?? undefined;
    case "mayBeRegistered":
      return registration.chosen ?? undefined;
    default:
      return undefined;
  }
}

export type TypedAddress = "incomplete" | "otherUnit" | "holds";

// Six hexadecimal pairs, all joined by colons or with no separator at all.
const ADDRESS_SPELLING = /^(?:[0-9a-f]{2}(?::[0-9a-f]{2}){5}|[0-9a-f]{12})$/i;

/**
 * A typed address counts once it is spelled as six hexadecimal pairs, and only when it holds the
 * four bytes reported.
 */
export function typedAddress(typed: string, addressPart: string): TypedAddress {
  const address = typed.trim();
  if (!ADDRESS_SPELLING.test(address)) {
    return "incomplete";
  }
  return multispeqAddressHolds(address, addressPart) ? "holds" : "otherUnit";
}
