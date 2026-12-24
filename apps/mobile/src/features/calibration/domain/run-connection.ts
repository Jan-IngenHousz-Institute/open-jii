import type { DeviceExecutorEntry } from "~/features/connection/stores/use-scanner-command-executor-store";
import type { Device } from "~/shared/types/device";

import type { DeviceIdentity } from "@repo/iot";

function isSameSensor(candidate: DeviceIdentity | undefined, sensor: DeviceIdentity | undefined) {
  return (
    candidate !== undefined &&
    candidate.family === sensor?.family &&
    candidate.deviceId === sensor.deviceId
  );
}

/**
 * The connection a run goes on over: the one it started on, or the one the same sensor came back
 * on, since Android may number a replugged USB port anew. Another sensor on the same port is not
 * the run's, and one the handshake has not named yet does not count.
 */
export function runConnection(
  executors: ReadonlyMap<string, DeviceExecutorEntry>,
  device: Device,
  identity: DeviceIdentity | undefined,
): DeviceExecutorEntry | undefined {
  const samePort = executors.get(device.id);
  if (isSameSensor(samePort?.identity, identity)) {
    return samePort;
  }

  // A sensor that reports no serial cannot be told from its neighbour on another port.
  if (identity?.deviceId === undefined) {
    return undefined;
  }
  return [...executors.values()].find(
    (entry) => entry.device.type === device.type && isSameSensor(entry.identity, identity),
  );
}
