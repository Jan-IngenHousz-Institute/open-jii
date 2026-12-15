/**
 * Sensor families identifiable over a local (serial/BLE) connection. Kept in
 * sync by hand with `zSensorFamily` in @repo/api (schemas/protocol.schema.ts)
 * and the `sensor_family` pg enum in @repo/database; @repo/iot stays
 * dependency-free, so the list is duplicated rather than imported. "ambyte" is
 * absent because @repo/iot has no Ambyte identification handshake or driver
 * (it does have a DEVICE_TRANSPORT_SUPPORT entry). Ambyte uses YAML commands
 * through the generic connector. "mobile" is absent for
 * the same reason: phones self-register over the network and are never
 * identified over a local transport.
 * This documents ownership, not driver enablement.
 */
export const SENSOR_FAMILIES = ["multispeq", "ambit", "minipar", "generic"] as const;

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
  batteryPercent?: number;
  /** Raw probe / device_info payload for display and debugging. */
  raw: Record<string, unknown>;
}
