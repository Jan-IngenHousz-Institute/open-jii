import { deviceOfSensor } from "~/features/connection/domain/sensor-registration";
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
  /**
   * Whether a calibration route answered for this account, the phone's only sign that calibration
   * is switched on for it; unknown until one has.
   */
  isCalibrationOn: boolean | undefined;
}

/**
 * An account calibration is not switched on for never hears of it. Offline the phone cannot tell
 * whether a sensor is registered, so any sensor says why it waits.
 */
export function calibrateGate({
  isSensor,
  registration,
  isOnline,
  calibratesOverTransport,
  canManage,
  isCalibrationOn,
}: CalibrateGateInput): CalibrateGate {
  if (!isSensor || isCalibrationOn === false) {
    return { kind: "hidden" };
  }
  if (isCalibrationOn === undefined) {
    return { kind: "checkingAccess" };
  }
  if (!calibratesOverTransport) {
    return { kind: "simulated" };
  }
  if (!isOnline) {
    return { kind: "offline" };
  }
  if (registration.kind === "registered" && registration.device === null) {
    return { kind: "ambiguous" };
  }

  const sensor = deviceOfSensor(registration);
  if (sensor === undefined) {
    return { kind: "hidden" };
  }
  if (canManage === undefined) {
    return { kind: "checkingAccess" };
  }
  return canManage ? { kind: "open", device: sensor } : { kind: "noEditAccess" };
}
