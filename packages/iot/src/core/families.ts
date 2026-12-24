import type { AmbyteStorage } from "../driver/ambyte/interface.ts";

/**
 * Sensor families identifiable over a local (serial/BLE) connection. Kept in
 * sync by hand with `zSensorFamily` in @repo/api (schemas/protocol.schema.ts)
 * and the `sensor_family` pg enum in @repo/database; @repo/iot stays
 * dependency-free, so the list is duplicated rather than imported. An Ambyte is
 * identified by its console prompt and `identity` reply, and only for a caller
 * that asks for it (`recogniseAmbyte`). "mobile" is absent: phones
 * self-register over the network and are never identified over a local
 * transport.
 * This documents ownership, not driver enablement.
 */
export const SENSOR_FAMILIES = ["multispeq", "ambit", "minipar", "ambyte", "generic"] as const;

export type SensorFamily = (typeof SENSOR_FAMILIES)[number];

export function isSensorFamily(value: unknown): value is SensorFamily {
  return typeof value === "string" && (SENSOR_FAMILIES as readonly string[]).includes(value);
}

export interface DeviceIdentity {
  family: SensorFamily;
  /** A generic transport may be limited to Command cells by the device type. */
  commandsOnly?: boolean;
  name?: string;
  deviceId?: string;
  firmwareVersion?: string;
  /** The whole version the unit printed, where `firmwareVersion` keeps only its numeric core. */
  firmwareBuild?: string;
  /**
   * What an Ambyte's firmware declares about the measurements it keeps: null when it answered and
   * declares nothing, absent when it did not answer.
   */
  storage?: AmbyteStorage | null;
  batteryPercent?: number;
  /** Raw probe / device_info payload for display and debugging. */
  raw: Record<string, unknown>;
}
