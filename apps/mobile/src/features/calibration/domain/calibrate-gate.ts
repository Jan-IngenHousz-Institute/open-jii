import type { SensorRegistration } from "~/features/connection/domain/sensor-registration";

import type { IotDevice } from "@repo/api/domains/iot/iot.schema";

/**
 * What a registered sensor's row says about calibrating, before any run starts. Calibrating
 * needs a connection, since the server computes the fit, and Can edit on the device.
 */
export type CalibrateGate =
  | { kind: "hidden" }
  | { kind: "offline" }
  /** A transport whose readings are simulated, which coefficients must never come from. */
  | { kind: "simulated" }
  /** A MultispeQ over USB whose four bytes fit several registered ones. */
  | { kind: "ambiguous" }
  | { kind: "checkingAccess" }
  | { kind: "noEditAccess" }
  | { kind: "open"; device: IotDevice };

export interface CalibrateGateInput {
  /** A family the phone registers and calibrates, whether or not this one is registered yet. */
  isSensor: boolean;
  registration: SensorRegistration;
  isOnline: boolean;
  calibratesOverTransport: boolean;
  /** The caller's Can edit on the device, unknown until the device's detail has answered. */
  canManage: boolean | undefined;
}

/** Offline the phone cannot tell whether a sensor is registered, so any sensor says why it waits. */
export function calibrateGate({
  isSensor,
  registration,
  isOnline,
  calibratesOverTransport,
  canManage,
}: CalibrateGateInput): CalibrateGate {
  if (!isSensor || !calibratesOverTransport) {
    return isSensor ? { kind: "simulated" } : { kind: "hidden" };
  }
  if (!isOnline) {
    return { kind: "offline" };
  }
  if (registration.kind !== "registered") {
    return { kind: "hidden" };
  }
  if (registration.device === null) {
    return { kind: "ambiguous" };
  }
  if (canManage === undefined) {
    return { kind: "checkingAccess" };
  }
  return canManage ? { kind: "open", device: registration.device } : { kind: "noEditAccess" };
}
