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
  /** What the operator may do was asked and got no answer, so it can be asked again. */
  | { kind: "checkFailed" }
  | { kind: "noEditAccess" }
  /** Marked as a bench reference, which others are calibrated against and nothing is written to. */
  | { kind: "benchReference"; deviceSerial: string }
  /** An earlier write is still running on this sensor, whether or not its screen is still open. */
  | { kind: "beingWritten" }
  /** Another run holds the one session, and starting over it would drop what that run waits for. */
  | { kind: "runOpen" }
  | { kind: "open"; device: IotDevice };

export interface CalibrateGateInput {
  /** A family the phone registers and calibrates, whether or not this one is registered yet. */
  isSensor: boolean;
  registration: SensorRegistration;
  isOnline: boolean;
  calibratesOverTransport: boolean;
  /** The caller's Can edit on the device, unknown until the device's detail has answered. */
  canManage: boolean | undefined;
  /** Whether the device's detail, once it has answered, says it is marked as a bench reference. */
  isBenchReference: boolean;
  /**
   * Whether a calibration route answered for this account, the phone's only sign that calibration
   * is switched on for it; unknown until one has.
   */
  isCalibrationOn: boolean | undefined;
  /** Whether a request behind either of the two above failed, short of a refusal. */
  hasCheckFailed: boolean;
  /** Whether a write to this sensor has not settled yet. */
  isBeingWritten: boolean;
  /** Whether a run is on screen, under the Devices sheet it reconnects its sensor from. */
  isRunOpen: boolean;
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
  isBenchReference,
  isCalibrationOn,
  hasCheckFailed,
  isBeingWritten,
  isRunOpen,
}: CalibrateGateInput): CalibrateGate {
  if (!isSensor || isCalibrationOn === false) {
    return { kind: "hidden" };
  }

  const sensor = deviceOfSensor(registration);
  if (isCalibrationOn === undefined) {
    const isOnlyCheckMissing =
      hasCheckFailed && isOnline && calibratesOverTransport && sensor !== undefined;
    return { kind: isOnlyCheckMissing ? "checkFailed" : "checkingAccess" };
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
  if (sensor === undefined) {
    return { kind: "hidden" };
  }
  if (canManage === undefined) {
    return { kind: hasCheckFailed ? "checkFailed" : "checkingAccess" };
  }
  if (isBenchReference) {
    return { kind: "benchReference", deviceSerial: sensor.serialNumber };
  }
  if (!canManage) {
    return { kind: "noEditAccess" };
  }
  if (isBeingWritten) {
    return { kind: "beingWritten" };
  }
  return isRunOpen ? { kind: "runOpen" } : { kind: "open", device: sensor };
}
